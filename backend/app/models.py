"""Modelo de datos. Geometrías en SRID 4326 (WGS84); las distancias se calculan como geography (metros)."""
import uuid
from datetime import datetime, timezone

from geoalchemy2 import Geometry
from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_id() -> str:
    return str(uuid.uuid4())


# Vocabulario controlado -------------------------------------------------------
CATEGORIES = (
    "operativo",          # operativo / control / retén de tránsito o policía
    "accidente",
    "congestion",
    "cierre",
    "obra",
    "vehiculo_detenido",
    "peligro",
    "otro",
)
INCIDENT_STATUSES = ("pendiente_revision", "activo", "confirmado", "posiblemente_activo", "vencido", "rechazado")
LIVE_STATUSES = ("activo", "confirmado", "posiblemente_activo")
PRECISIONS = ("exacta", "referencia", "via", "zona", "desconocida")
SOURCE_TYPES = ("whatsapp", "telegram", "webhook", "manual", "waze", "app")
ROLES = ("user", "moderator", "admin")
VOTE_KINDS = ("sigue_activo", "ya_no_esta", "incorrecto", "ubicacion_equivocada")


class City(Base):
    __tablename__ = "cities"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    slug: Mapped[str] = mapped_column(String(60), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    department: Mapped[str] = mapped_column(String(120))
    country: Mapped[str] = mapped_column(String(2), default="CO")
    # bbox: min_lon, min_lat, max_lon, max_lat (sesgo de geocodificación y validación geográfica)
    bbox: Mapped[list] = mapped_column(JSON)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(80))
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(20), default="user")
    blocked: Mapped[bool] = mapped_column(Boolean, default=False)
    reputation: Mapped[float] = mapped_column(Float, default=0.5)  # 0..1
    accepted_privacy_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    background_location_consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Source(Base):
    __tablename__ = "sources"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(120))
    type: Mapped[str] = mapped_column(String(20))
    # Identificador externo: phone_number_id o group_id de WhatsApp, chat_id de Telegram, etc.
    external_id: Mapped[str | None] = mapped_column(String(120), index=True)
    description: Mapped[str | None] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    reliability: Mapped[float] = mapped_column(Float, default=0.6)  # 0..1, ajustable por admin
    token_hash: Mapped[str | None] = mapped_column(String(128))  # para webhooks genéricos / telegram
    city_id: Mapped[int | None] = mapped_column(ForeignKey("cities.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_message_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(Text)
    last_error_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Si no llega nada en este tiempo, el panel marca la fuente como "silenciosa".
    expected_silence_minutes: Mapped[int] = mapped_column(Integer, default=24 * 60)
    messages_count: Mapped[int] = mapped_column(Integer, default=0)
    reports_count: Mapped[int] = mapped_column(Integer, default=0)
    __table_args__ = (UniqueConstraint("type", "external_id", name="uq_source_type_external"),)


class InboundMessage(Base):
    """Mensaje recibido de una fuente. Se guarda lo mínimo; el texto se purga tras la retención."""

    __tablename__ = "inbound_messages"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    source_id: Mapped[str] = mapped_column(ForeignKey("sources.id"), index=True)
    external_message_id: Mapped[str | None] = mapped_column(String(200))
    sender_pseudonym: Mapped[str | None] = mapped_column(String(64))  # HMAC, nunca el número
    text: Mapped[str | None] = mapped_column(Text)
    # Ubicación compartida explícitamente por el remitente (pin de WhatsApp/Telegram): dato real, no inferido
    shared_lat: Mapped[float | None] = mapped_column(Float)
    shared_lon: Mapped[float | None] = mapped_column(Float)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    # pending | processing | report | discarded | uncertain | error
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    ai_provider: Mapped[str | None] = mapped_column(String(30))
    ai_output: Mapped[dict | None] = mapped_column(JSON)
    ai_cost_usd: Mapped[float] = mapped_column(Float, default=0.0)
    ai_tokens: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(Text)
    flagged_wrong: Mapped[bool] = mapped_column(Boolean, default=False)  # admin marca error de interpretación
    report_id: Mapped[str | None] = mapped_column(String(36))
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    __table_args__ = (UniqueConstraint("source_id", "external_message_id", name="uq_msg_source_ext"),)


class Incident(Base):
    """Evento agrupado que se muestra en el mapa. Varios reportes pueden apoyar un mismo incidente."""

    __tablename__ = "incidents"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    city_id: Mapped[int | None] = mapped_column(ForeignKey("cities.id"))
    category: Mapped[str] = mapped_column(String(30), index=True)
    status: Mapped[str] = mapped_column(String(30), index=True, default="activo")
    location = mapped_column(Geometry("POINT", srid=4326), nullable=True)
    precision: Mapped[str] = mapped_column(String(20), default="desconocida")
    location_text: Mapped[str | None] = mapped_column(String(300))
    reference: Mapped[str | None] = mapped_column(String(300))
    road: Mapped[str | None] = mapped_column(String(200))
    address: Mapped[str | None] = mapped_column(String(300))
    description: Mapped[str | None] = mapped_column(Text)
    confidence: Mapped[float] = mapped_column(Float, default=0.5)
    source_count: Mapped[int] = mapped_column(Integer, default=1)  # fuentes distintas
    report_count: Mapped[int] = mapped_column(Integer, default=1)
    confirmations: Mapped[int] = mapped_column(Integer, default=0)
    negations: Mapped[int] = mapped_column(Integer, default=0)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)
    last_confirmed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    moderated_by: Mapped[str | None] = mapped_column(String(36))
    reports: Mapped[list["Report"]] = relationship(back_populates="incident", order_by="Report.created_at")
    __table_args__ = (Index("ix_incidents_location", "location", postgresql_using="gist"),)


class Report(Base):
    """Aporte individual: mensaje procesado, reporte de usuario, entrada de admin o evento de Waze."""

    __tablename__ = "reports"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    incident_id: Mapped[str | None] = mapped_column(ForeignKey("incidents.id"), index=True)
    origin: Mapped[str] = mapped_column(String(20))  # message | app | admin | waze
    source_id: Mapped[str | None] = mapped_column(ForeignKey("sources.id"))
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    message_id: Mapped[str | None] = mapped_column(String(36))
    # Clave de "fuente distinta" para contar coincidencias: grupo+remitente, usuario, etc.
    contributor_key: Mapped[str | None] = mapped_column(String(100))
    category: Mapped[str] = mapped_column(String(30))
    location = mapped_column(Geometry("POINT", srid=4326), nullable=True)
    precision: Mapped[str] = mapped_column(String(20), default="desconocida")
    location_text: Mapped[str | None] = mapped_column(String(300))
    description: Mapped[str | None] = mapped_column(Text)
    photo_path: Mapped[str | None] = mapped_column(String(300))
    confidence: Mapped[float] = mapped_column(Float, default=0.5)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    history: Mapped[list | None] = mapped_column(JSON, default=list)
    incident: Mapped[Incident | None] = relationship(back_populates="reports")


class Vote(Base):
    __tablename__ = "votes"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    incident_id: Mapped[str] = mapped_column(ForeignKey("incidents.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(30))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    __table_args__ = (UniqueConstraint("incident_id", "user_id", name="uq_vote_user_incident"),)


class NewsItem(Base):
    """Titular de un medio (RSS) relacionado con tránsito. Se guarda el enlace a la nota original."""

    __tablename__ = "news_items"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    source_id: Mapped[str] = mapped_column(ForeignKey("sources.id"), index=True)
    url: Mapped[str] = mapped_column(String(600), unique=True)
    title: Mapped[str] = mapped_column(String(400))
    summary: Mapped[str | None] = mapped_column(Text)
    published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    message_id: Mapped[str | None] = mapped_column(String(36))  # mensaje enviado a la IA (si era reciente)


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    actor_id: Mapped[str | None] = mapped_column(String(36))
    action: Mapped[str] = mapped_column(String(60))
    target_type: Mapped[str] = mapped_column(String(30))
    target_id: Mapped[str] = mapped_column(String(36))
    detail: Mapped[dict | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
