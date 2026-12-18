"""FastAPI router for /api/estimation/* endpoints (34 routes)."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends, Response

from planohub.core.exceptions import PlatformError
from planohub.core.security import get_current_user, require_admin
from planohub.modules.estimation import service
from planohub.modules.estimation.excel_export import export_project_excel_bytes
from planohub.modules.estimation.schemas import (
    AddLineItemRequest,
    AdminEditPendingTemplateRequest,
    CreateEstimationProjectRequest,
    CreateItemRequest,
    CreateSectionRequest,
    CreateTemplateRequest,
    CustomLineItemRequest,
    FingerInAirRequest,
    UpdateLineItemRequest,
    UpdateSectionRequest,
    ValidatePlinthRequest,
)
from planohub.services.rate_engine.schemas import BatchComputeRequest, ComputeRateInput

router = APIRouter(prefix="/api/estimation", tags=["estimation"])


# ── SOR Reference (public, cacheable) ─────────────────────────────────────────
@router.get("/sor/resources")
async def get_resources(
    type: str | None = None,
    category: str | None = None,
    annexure: str | None = None,
    search: str | None = None,
):
    return await service.list_resources(
        type=type, category=category, annexure=annexure, search=search
    )


@router.get("/sor/templates")
async def get_templates(
    category: str | None = None,
    search: str | None = None,
    user: dict[str, Any] = Depends(get_current_user),
):
    return await service.list_templates(
        category=category, search=search, user_id=str(user["userId"])
    )


@router.get("/sor/templates/{template_id}")
async def get_template_by_id(
    template_id: str,
    user: dict[str, Any] = Depends(get_current_user),
):
    tmpl = await service.get_template_detail(template_id, str(user["userId"]))
    if not tmpl:
        raise PlatformError(404, "Template not found")
    return tmpl


@router.get("/sor/location-zones")
async def get_location_zones():
    return await service.list_location_zones()


@router.get("/sor/conveyance-slabs")
async def get_conveyance_slabs(terrain: str | None = None):
    return await service.list_conveyance_slabs(terrain)


@router.get("/sor/plinth-area-rates")
async def get_plinth_area_rates():
    return await service.list_plinth_area_rates()


# ── Template CRUD & Approvals ─────────────────────────────────────────────────
@router.post("/templates", status_code=201)
async def create_template(
    body: CreateTemplateRequest,
    _user: dict[str, Any] = Depends(get_current_user),
):
    return await service.create_template(body.model_dump())


@router.put("/templates/{template_id}")
async def update_template(
    template_id: str,
    body: dict[str, Any] = Body(...),
    _user: dict[str, Any] = Depends(get_current_user),
):
    tmpl = await service.update_template(template_id, body)
    if not tmpl:
        raise PlatformError(404, "Template not found")
    return tmpl


@router.delete("/templates/{template_id}")
async def delete_template(
    template_id: str,
    _user: dict[str, Any] = Depends(get_current_user),
):
    await service.delete_template(template_id)
    return {"success": True}


@router.post("/templates/custom-line-item-request", status_code=201)
async def create_custom_line_item_request(
    body: CustomLineItemRequest,
    user: dict[str, Any] = Depends(get_current_user),
):
    return await service.create_custom_line_item_template_request(
        str(user["userId"]), body.model_dump()
    )


@router.get("/templates/pending-approvals")
async def list_pending_approvals(
    _admin: dict[str, Any] = Depends(require_admin),
):
    return await service.list_pending_template_approvals()


@router.patch("/templates/pending-approvals/{template_id}")
async def admin_edit_pending_template(
    template_id: str,
    body: AdminEditPendingTemplateRequest,
    _admin: dict[str, Any] = Depends(require_admin),
):
    tmpl = await service.admin_edit_pending_template(
        template_id, body.model_dump(exclude_none=True)
    )
    if not tmpl:
        raise PlatformError(404, "Template not found")
    return tmpl


@router.post("/templates/pending-approvals/{template_id}/approve")
async def approve_pending_template(
    template_id: str,
    admin: dict[str, Any] = Depends(require_admin),
):
    approved = await service.approve_pending_template_for_global(
        template_id, str(admin["userId"])
    )
    if not approved:
        raise PlatformError(404, "Pending template not found")
    return approved


@router.post("/templates/{template_id}/line-items", status_code=201)
async def add_line_item(
    template_id: str,
    body: AddLineItemRequest,
    _user: dict[str, Any] = Depends(get_current_user),
):
    return await service.add_line_item(template_id, body.model_dump())


@router.put("/line-items/{item_id}")
async def update_line_item(
    item_id: str,
    body: UpdateLineItemRequest,
    _user: dict[str, Any] = Depends(get_current_user),
):
    item = await service.update_line_item(item_id, body.model_dump(exclude_none=True))
    if not item:
        raise PlatformError(404, "Line item not found")
    return item


@router.delete("/line-items/{item_id}")
async def delete_line_item(
    item_id: str,
    _user: dict[str, Any] = Depends(get_current_user),
):
    await service.delete_line_item(item_id)
    return {"success": True}


# ── Rate Computation ──────────────────────────────────────────────────────────
@router.post("/compute/rate")
async def compute_rate_endpoint(
    body: ComputeRateInput,
    _user: dict[str, Any] = Depends(get_current_user),
):
    return await service.compute_single_rate(body)


@router.post("/compute/batch")
async def compute_rate_batch_endpoint(
    body: BatchComputeRequest,
    _user: dict[str, Any] = Depends(get_current_user),
):
    if not isinstance(body.items, list):
        raise PlatformError(400, "items must be an array")
    return await service.compute_batch_rates(body.items)


# ── BOQ Projects ──────────────────────────────────────────────────────────────
@router.post("/projects", status_code=201)
async def create_project(
    body: CreateEstimationProjectRequest,
    user: dict[str, Any] = Depends(get_current_user),
):
    return await service.create_project(str(user["userId"]), body.model_dump())


@router.get("/projects")
async def list_projects(user: dict[str, Any] = Depends(get_current_user)):
    return await service.list_projects(str(user["userId"]))


@router.get("/projects/invited")
async def list_invited_projects(user: dict[str, Any] = Depends(get_current_user)):
    return await service.list_invited_projects(str(user["userId"]))


@router.get("/projects/{project_id}")
async def get_project(
    project_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    proj = await service.get_project(project_id, str(user["userId"]))
    if not proj:
        raise PlatformError(404, "Project not found")
    return proj


@router.put("/projects/{project_id}")
async def update_project(
    project_id: str,
    body: dict[str, Any] = Body(...),
    user: dict[str, Any] = Depends(get_current_user),
):
    proj = await service.update_project(project_id, str(user["userId"]), body)
    if not proj:
        raise PlatformError(404, "Project not found")
    return proj


@router.delete("/projects/{project_id}")
async def delete_project(
    project_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    if not await service.delete_project(project_id, str(user["userId"])):
        raise PlatformError(404, "Project not found")
    return {"success": True}


# ── BOQ Sections & Items ──────────────────────────────────────────────────────
@router.post("/projects/{project_id}/sections", status_code=201)
async def create_section(
    project_id: str,
    body: CreateSectionRequest,
    user: dict[str, Any] = Depends(get_current_user),
):
    sec = await service.create_section(
        project_id, str(user["userId"]), body.model_dump()
    )
    if not sec:
        raise PlatformError(404, "Project not found")
    return sec


@router.get("/projects/{project_id}/sections")
async def list_sections(
    project_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    return await service.list_sections(project_id, str(user["userId"]))


@router.put("/sections/{section_id}")
async def update_section(
    section_id: str,
    body: UpdateSectionRequest,
    _user: dict[str, Any] = Depends(get_current_user),
):
    sec = await service.update_section(section_id, body.model_dump(exclude_none=True))
    if not sec:
        raise PlatformError(404, "Section not found")
    return sec


@router.delete("/sections/{section_id}")
async def delete_section(
    section_id: str, _user: dict[str, Any] = Depends(get_current_user)
):
    if not await service.delete_section(section_id):
        raise PlatformError(404, "Section not found")
    return {"success": True}


@router.post("/items", status_code=201)
async def create_item(
    body: CreateItemRequest, _user: dict[str, Any] = Depends(get_current_user)
):
    return await service.create_item(body.model_dump())


@router.get("/projects/{project_id}/items")
async def list_items(
    project_id: str,
    section_id: str | None = None,
    user: dict[str, Any] = Depends(get_current_user),
):
    return await service.list_items(project_id, section_id, str(user["userId"]))


@router.put("/items/{item_id}")
async def update_item(
    item_id: str,
    body: dict[str, Any] = Body(...),
    _user: dict[str, Any] = Depends(get_current_user),
):
    item = await service.update_item(item_id, body)
    if not item:
        raise PlatformError(404, "Item not found")
    return item


@router.delete("/items/{item_id}")
async def delete_item(
    item_id: str, _user: dict[str, Any] = Depends(get_current_user)
):
    if not await service.delete_item(item_id):
        raise PlatformError(404, "Item not found")
    return {"success": True}


# ── Compute All, Summary, Export, Plinth & Quick Estimate ─────────────────────
@router.post("/projects/{project_id}/compute-all")
async def compute_all_items(
    project_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    res = await service.compute_all_project_items(project_id, str(user["userId"]))
    if res is None:
        raise PlatformError(404, "Project not found")
    return res


@router.get("/projects/{project_id}/summary")
async def get_project_summary(
    project_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    res = await service.get_project_summary(project_id, str(user["userId"]))
    if res is None:
        raise PlatformError(404, "Project not found")
    return res


@router.get("/projects/{project_id}/export")
async def export_project(
    project_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    xlsx_bytes, filename = await export_project_excel_bytes(
        project_id, str(user["userId"])
    )
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/projects/{project_id}/validate-plinth")
async def validate_plinth(
    project_id: str,
    body: ValidatePlinthRequest,
    user: dict[str, Any] = Depends(get_current_user),
):
    return await service.validate_plinth_area(
        project_id,
        str(user["userId"]),
        body.plinth_area_sqm,
        body.building_class,
        body.num_floors,
    )


@router.post("/quick/finger-in-air")
async def finger_in_air(body: FingerInAirRequest | None = None):
    return await service.get_finger_in_air_estimate(
        body.model_dump(exclude_none=True) if body else {}
    )
