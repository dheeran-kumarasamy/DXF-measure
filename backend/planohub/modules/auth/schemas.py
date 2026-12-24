"""Pydantic request/response models for authentication and invitations."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class LoginRequest(BaseModel):
    email: str = ""
    password: str = ""


class SendOtpRequest(BaseModel):
    email: str = ""


class DealerRegistrationData(BaseModel):
    model_config = ConfigDict(extra="allow")

    shopName: str = ""
    productCategoryId: str | None = None
    productCategoryIds: list[str] = Field(default_factory=list)
    location: str | None = None
    contactNumber: str | None = None
    city: str | None = None
    state: str | None = None


class BuilderRegistrationData(BaseModel):
    model_config = ConfigDict(extra="allow")

    companyName: str | None = None
    contactPhone: str | None = None
    serviceLocations: str | None = None
    specialties: str | None = None


class RegisterRequest(BaseModel):
    email: str = ""
    password: str = ""
    role: str = ""
    otp: str | None = None
    organizationName: str | None = None
    phoneNumber: str | None = None
    dealerData: DealerRegistrationData | None = None
    builderData: BuilderRegistrationData | None = None


class ResetPasswordRequest(BaseModel):
    email: str = ""
    newPassword: str = ""
    otp: str | None = None


class InviteOtpRequest(BaseModel):
    token: str = ""


class AcceptInviteRequest(BaseModel):
    token: str = ""
    password: str = ""
    otp: str | None = None


class CreateInviteRequest(BaseModel):
    email: str = ""
    role: str = "builder"
    projectId: str | None = None
    boqVersionNumber: Any = None


class UpdatePhoneRequest(BaseModel):
    phoneNumber: str = ""


class GoogleOAuthCallbackRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    credential: str | None = None
    idToken: str | None = None
    role: str | None = None
