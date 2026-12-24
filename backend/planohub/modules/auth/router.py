"""FastAPI router for /auth/* endpoints."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from planohub.core.db import query_one
from planohub.core.exceptions import PlatformError
from planohub.core.security import extract_bearer_token, get_current_user
from planohub.modules.auth import oauth, service
from planohub.modules.auth.schemas import (
    AcceptInviteRequest,
    CreateInviteRequest,
    GoogleOAuthCallbackRequest,
    InviteOtpRequest,
    LoginRequest,
    RegisterRequest,
    ResetPasswordRequest,
    SendOtpRequest,
    UpdatePhoneRequest,
)

router = APIRouter(prefix="/auth", tags=["auth"])


async def _resolve_org_id(user: dict[str, Any]) -> str | None:
    if user.get("organizationId"):
        return str(user["organizationId"])
    uid = user.get("userId")
    if not uid:
        return None
    row = await query_one("SELECT organization_id FROM users WHERE id = %s LIMIT 1", (uid,))
    return str(row["organization_id"]) if row and row.get("organization_id") else None


async def _get_requester_profile(user: dict[str, Any]) -> dict[str, Any] | None:
    uid = user.get("userId")
    if not uid:
        return None
    return await query_one(
        "SELECT id, email, role, organization_id, org_role FROM users WHERE id = %s LIMIT 1",
        (uid,),
    )


@router.post("/login")
async def login(body: LoginRequest):
    if not body.email or not body.password:
        raise PlatformError(400, "Email and password are required")
    return await service.login_user(body.email, body.password)


@router.post("/otp/send")
async def send_otp(body: SendOtpRequest):
    if not body.email or not isinstance(body.email, str):
        raise PlatformError(400, "email is required")
    return await service.send_registration_otp(body.email.strip().lower())


@router.post("/register", status_code=201)
async def register(body: RegisterRequest):
    return await service.register_user(body)


@router.post("/password-reset/otp/send")
async def send_password_reset_otp(body: SendOtpRequest):
    if not body.email or not isinstance(body.email, str):
        raise PlatformError(400, "email is required")
    return await service.send_password_reset_otp(body.email.strip().lower())


@router.post("/reset-password")
async def reset_password(body: ResetPasswordRequest):
    return await service.reset_password(body.email, body.newPassword, body.otp)


@router.get("/invite-info")
async def get_invite_info(token: str = ""):
    return await service.get_invite_info(token)


@router.post("/invite-otp/send")
async def send_invite_otp(body: InviteOtpRequest):
    if not body.token or not isinstance(body.token, str):
        raise PlatformError(400, "token is required")
    return await service.send_invite_otp(body.token.strip())


@router.post("/accept-invite")
async def accept_invite(body: AcceptInviteRequest):
    return await service.accept_invite(body.token, body.password, body.otp)


@router.post("/invite")
async def invite_user(
    body: CreateInviteRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
):
    if not body.email:
        raise PlatformError(400, "email is required")

    org_id = await _resolve_org_id(user)
    if not org_id:
        raise PlatformError(403, "Missing organization context")

    requester = await _get_requester_profile(user)
    if not requester or str(requester.get("role") or "").lower() != "architect":
        raise PlatformError(403, "Only architect users can send invites")

    normalized_role = str(body.role or "").strip().lower()
    if normalized_role not in {"builder", "architect"}:
        raise PlatformError(400, "Invite role must be either builder or architect")

    parsed_boq_version: int | None = None
    if body.boqVersionNumber not in (None, ""):
        try:
            parsed_boq_version = int(str(body.boqVersionNumber))
        except ValueError as exc:
            raise PlatformError(400, "boqVersionNumber must be a positive integer") from exc
        if parsed_boq_version <= 0:
            raise PlatformError(400, "boqVersionNumber must be a positive integer")

    if parsed_boq_version is not None:
        if not body.projectId:
            raise PlatformError(400, "projectId is required when boqVersionNumber is specified")
        ver_exists = await query_one(
            "SELECT 1 FROM boqs WHERE project_id = %s AND version_number = %s LIMIT 1",
            (body.projectId, parsed_boq_version),
        )
        if not ver_exists:
            raise PlatformError(
                404, f"BOQ version v{parsed_boq_version} not found for this project"
            )

    referer = request.headers.get("referer")
    if normalized_role == "builder":
        if not body.projectId:
            raise PlatformError(400, "projectId is required for builder project invites")
        proj_access = await query_one(
            """
            SELECT p.id
            FROM projects p
            JOIN users architect_user ON architect_user.id = p.architect_id
            WHERE p.id = %s AND architect_user.organization_id = %s
            LIMIT 1
            """,
            (body.projectId, org_id),
        )
        if not proj_access:
            raise PlatformError(
                403,
                "You can invite builders only for projects in your architect organization",
            )
        from planohub.modules.boq.service import ensure_boq_validation_schema

        await ensure_boq_validation_schema()
        if parsed_boq_version is not None:
            boq_check = await query_one(
                "SELECT id, version_number, COALESCE(validation_status, 'validated') AS validation_status FROM boqs WHERE project_id = %s AND version_number = %s LIMIT 1",
                (body.projectId, parsed_boq_version),
            )
            if not boq_check:
                raise PlatformError(
                    404, f"BOQ version v{parsed_boq_version} not found for this project"
                )
            if str(boq_check.get("validation_status") or "").lower() != "validated":
                raise PlatformError(
                    400,
                    f"BOQ v{parsed_boq_version} must be validated by the architect before sending to builders",
                )
        else:
            latest_boq = await query_one(
                "SELECT id, version_number, COALESCE(validation_status, 'validated') AS validation_status FROM boqs WHERE project_id = %s ORDER BY version_number DESC LIMIT 1",
                (body.projectId,),
            )
            if not latest_boq:
                raise PlatformError(
                    400,
                    "Generate and validate a BOQ from DXF takeoff before sending to builders",
                )
            if str(latest_boq.get("validation_status") or "").lower() != "validated":
                raise PlatformError(
                    400,
                    f"BOQ v{latest_boq['version_number']} must be validated by the architect before sending to builders",
                )
        return await service.create_invite(
            email=body.email,
            role="builder",
            organization_id=org_id,
            project_id=body.projectId,
            org_role=None,
            referer=referer,
            invited_by_email=requester.get("email"),
            boq_version_number=parsed_boq_version,
        )

    if str(requester.get("org_role") or "").lower() != "head":
        raise PlatformError(403, "Only Architect Head can invite architect team members")

    if body.projectId:
        proj_access = await query_one(
            """
            SELECT p.id
            FROM projects p
            JOIN users architect_user ON architect_user.id = p.architect_id
            WHERE p.id = %s AND architect_user.organization_id = %s
            LIMIT 1
            """,
            (body.projectId, org_id),
        )
        if not proj_access:
            raise PlatformError(
                403, "You can only assign projects from your architect organization"
            )

    return await service.create_invite(
        email=body.email,
        role="architect",
        organization_id=org_id,
        project_id=body.projectId or None,
        org_role="member",
        referer=referer,
        invited_by_email=requester.get("email"),
        boq_version_number=parsed_boq_version,
    )


@router.get("/invites")
async def get_invites(
    request: Request,
    role: str | None = None,
    projectId: str | None = None,
    status: str | None = None,
    user: dict[str, Any] = Depends(get_current_user),
):
    org_id = await _resolve_org_id(user)
    if not org_id:
        raise PlatformError(403, "Missing organization context")

    valid_status = status if status in {"open", "accepted", "expired", "canceled"} else None
    return await service.list_invites(
        org_id,
        role=role or None,
        project_id=projectId or None,
        status=valid_status,
        referer=request.headers.get("referer"),
    )


@router.post("/invites/{invite_id}/resend")
async def resend_invite(
    invite_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
):
    if not invite_id.strip():
        raise PlatformError(400, "inviteId is required")
    org_id = await _resolve_org_id(user)
    if not org_id:
        raise PlatformError(403, "Missing organization context")
    requester = await _get_requester_profile(user)
    if not requester or str(requester.get("role") or "").lower() != "architect":
        raise PlatformError(403, "Only architect users can resend invites")
    return await service.resend_invite(
        invite_id.strip(),
        org_id,
        referer=request.headers.get("referer"),
        invited_by_email=requester.get("email"),
    )


@router.delete("/invites/{invite_id}")
async def cancel_invite(
    invite_id: str,
    user: dict[str, Any] = Depends(get_current_user),
):
    if not invite_id.strip():
        raise PlatformError(400, "inviteId is required")
    org_id = await _resolve_org_id(user)
    if not org_id:
        raise PlatformError(403, "Missing organization context")
    requester = await _get_requester_profile(user)
    if not requester or str(requester.get("role") or "").lower() != "architect":
        raise PlatformError(403, "Only architect users can cancel invites")
    return await service.cancel_invite(invite_id.strip(), org_id)


@router.get("/me")
@router.get("/platform-me")
async def get_my_profile(user: dict[str, Any] = Depends(get_current_user)):
    uid = user.get("userId")
    if not uid:
        raise PlatformError(401, "Unauthorized")
    return await service.get_my_profile(str(uid))


@router.patch("/me/phone")
async def update_my_phone(
    body: UpdatePhoneRequest,
    user: dict[str, Any] = Depends(get_current_user),
):
    uid = user.get("userId")
    if not uid:
        raise PlatformError(401, "Unauthorized")
    return await service.update_my_phone_number(str(uid), body.phoneNumber)


@router.post("/oauth/google-callback")
async def google_oauth_callback(body: GoogleOAuthCallbackRequest):
    id_token_str = str(body.credential or body.idToken or "").strip()
    if not id_token_str:
        raise PlatformError(
            400,
            "Signed Google credential token is required; unverified profile payloads are rejected",
        )
    if body.role not in {"architect", "builder", "dealer"}:
        raise PlatformError(400, "role must be architect, builder, or dealer")
    return await oauth.handle_google_oauth_callback(id_token_str, body.role)


@router.post("/oauth/validate-token")
async def validate_token(request: Request):
    token = extract_bearer_token(request)
    if not token:
        return JSONResponse(status_code=401, content={"error": "No token provided"})
    decoded = oauth.validate_bearer_jwt(token)
    return {"valid": True, "decoded": decoded}
