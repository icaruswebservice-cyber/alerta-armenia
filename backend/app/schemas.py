from datetime import datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field

Category = Literal["operativo", "accidente", "congestion", "cierre", "obra", "vehiculo_detenido", "peligro", "otro"]
VoteKind = Literal["sigue_activo", "ya_no_esta", "incorrecto", "ubicacion_equivocada"]


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(min_length=2, max_length=80)
    accept_privacy: bool = Field(description="Aceptación explícita de la política de tratamiento de datos")


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class UserOut(BaseModel):
    id: str
    email: str
    display_name: str
    role: str
    blocked: bool
    reputation: float
    created_at: datetime
    last_seen_at: datetime | None = None
    background_location_consent_at: datetime | None = None

    model_config = {"from_attributes": True}


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class ConsentIn(BaseModel):
    background_location: bool


class IncidentOut(BaseModel):
    id: str
    category: str
    status: str
    lat: float | None
    lon: float | None
    precision: str
    location_text: str | None
    reference: str | None
    road: str | None
    address: str | None
    description: str | None
    confidence: float
    source_count: int
    report_count: int
    confirmations: int
    negations: int
    occurred_at: datetime
    created_at: datetime
    updated_at: datetime
    last_confirmed_at: datetime
    expires_at: datetime
    city_id: int | None
    distance_m: float | None = None
    origins: list[str] = []


class ReportIn(BaseModel):
    category: Category
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    description: str | None = Field(None, max_length=500)
    gps_accuracy_m: float | None = None


class VoteIn(BaseModel):
    kind: VoteKind


class SourceIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    type: Literal["whatsapp", "telegram", "webhook", "manual", "waze"]
    external_id: str | None = Field(None, max_length=120)
    description: str | None = None
    reliability: float = Field(0.6, ge=0, le=1)
    active: bool = True
    expected_silence_minutes: int = Field(24 * 60, ge=5)


class SourcePatch(BaseModel):
    name: str | None = None
    description: str | None = None
    reliability: float | None = Field(None, ge=0, le=1)
    active: bool | None = None
    expected_silence_minutes: int | None = Field(None, ge=5)


class SourceOut(BaseModel):
    id: str
    name: str
    type: str
    external_id: str | None
    description: str | None
    active: bool
    reliability: float
    created_at: datetime
    last_message_at: datetime | None
    last_error: str | None
    last_error_at: datetime | None
    expected_silence_minutes: int
    messages_count: int
    reports_count: int
    connection_status: str = "desconocido"
    webhook_token: str | None = None  # solo se devuelve una vez, al crear o rotar

    model_config = {"from_attributes": True}


class ManualMessageIn(BaseModel):
    text: str = Field(min_length=3, max_length=2000)
    source_id: str | None = None
    lat: float | None = None
    lon: float | None = None


class GenericWebhookIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    external_id: str | None = Field(None, max_length=200)
    sender: str | None = Field(None, max_length=200)
    sent_at: datetime | None = None
    lat: float | None = None
    lon: float | None = None


class IncidentPatch(BaseModel):
    category: Category | None = None
    status: Literal["activo", "confirmado", "vencido", "rechazado"] | None = None
    lat: float | None = None
    lon: float | None = None
    description: str | None = None
    location_text: str | None = None
    extend_minutes: int | None = Field(None, ge=1, le=7 * 24 * 60)


class UserPatch(BaseModel):
    role: Literal["user", "moderator", "admin"] | None = None
    blocked: bool | None = None
