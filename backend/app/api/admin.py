"""Panel administrativo: resumen, fuentes, mensajes/IA, incidentes y usuarios."""
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import realtime
from ..db import get_db
from ..models import LIVE_STATUSES, AuditLog, InboundMessage, Incident, Report, Source, User, utcnow
from ..schemas import (IncidentPatch, ManualMessageIn, SourceIn, SourceOut, SourcePatch, UserOut,
                       UserPatch)
from ..security import hash_token, require_admin, require_moderator
from ..services.ingestion import enqueue, get_or_register_source
from ..services.serializers import incident_dict
from ..services.validation import TTL_MIN, latlon, point, recompute, reliability_map
from .incidents import _out

router = APIRouter(prefix="/admin", tags=["admin"])


def _aware(dt: datetime | None) -> datetime | None:
    return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def connection_status(s: Source, now: datetime | None = None) -> str:
    now = now or utcnow()
    if not s.active:
        return "inactiva"
    last, err = _aware(s.last_message_at), _aware(s.last_error_at)
    if err and (not last or err > last):
        return "error"
    if s.type == "manual":
        return "activa"
    if not last:
        return "sin_datos"
    if now - last > timedelta(minutes=s.expected_silence_minutes):
        return "silenciosa"
    return "activa"


def _source_out(s: Source, token: str | None = None) -> SourceOut:
    o = SourceOut.model_validate(s)
    o.connection_status = connection_status(s)
    o.webhook_token = token
    return o


def audit(db: Session, actor: User, action: str, target_type: str, target_id: str, detail: dict | None = None):
    db.add(AuditLog(actor_id=actor.id, action=action, target_type=target_type, target_id=target_id, detail=detail))


# ---------------------------------------------------------------- Resumen
@router.get("/stats")
def stats(_: User = Depends(require_moderator), db: Session = Depends(get_db)):
    now = utcnow()
    day = now - timedelta(hours=24)

    def count(model, *where):
        return db.scalar(select(func.count()).select_from(model).where(*where)) or 0

    ai_rows = db.execute(select(InboundMessage.status, func.count(), func.coalesce(func.sum(InboundMessage.ai_cost_usd), 0))
                         .where(InboundMessage.received_at >= now - timedelta(days=30))
                         .group_by(InboundMessage.status)).all()
    by_status = {s: c for s, c, _ in ai_rows}
    by_cat = dict(db.execute(select(Incident.category, func.count()).where(Incident.status.in_(LIVE_STATUSES))
                             .group_by(Incident.category)).all())
    sources = list(db.scalars(select(Source)))
    return {
        "users_total": count(User),
        "users_active_24h": count(User, User.last_seen_at >= day),
        "reports_today": count(Report, Report.created_at >= day),
        "incidents_live": count(Incident, Incident.status.in_(LIVE_STATUSES)),
        "incidents_uncertain": count(Incident, Incident.status == "pendiente_revision"),
        "incidents_expired_24h": count(Incident, Incident.status == "vencido", Incident.updated_at >= day),
        "incidents_live_by_category": by_cat,
        "sources_total": len(sources),
        "sources_connected": sum(1 for s in sources if connection_status(s, now) == "activa"),
        "sources_with_problems": sum(1 for s in sources if connection_status(s, now) in ("error", "silenciosa")),
        "messages_30d": sum(by_status.values()),
        "messages_30d_by_status": by_status,
        "ai_cost_usd_30d": round(sum(float(c) for _, _, c in ai_rows), 4),
        "ai_flagged_wrong_30d": count(InboundMessage, InboundMessage.flagged_wrong.is_(True),
                                      InboundMessage.received_at >= now - timedelta(days=30)),
        # Fallos técnicos (cola agotada o caída del proveedor de IA con respaldo por reglas), no descartes normales
        "ai_errors_30d": count(InboundMessage, InboundMessage.received_at >= now - timedelta(days=30),
                               (InboundMessage.status == "error") | InboundMessage.error.like("%Error:%")
                               | InboundMessage.error.like("%Exception:%")),
        "avg_confidence_live": round(float(db.scalar(select(func.avg(Incident.confidence))
                                                     .where(Incident.status.in_(LIVE_STATUSES))) or 0), 3),
    }


# ---------------------------------------------------------------- Fuentes
@router.get("/sources", response_model=list[SourceOut])
def list_sources(_: User = Depends(require_moderator), db: Session = Depends(get_db)):
    return [_source_out(s) for s in db.scalars(select(Source).order_by(Source.created_at))]


@router.post("/sources", response_model=SourceOut, status_code=201)
def create_source(body: SourceIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    if body.external_id and db.scalar(select(Source).where(Source.type == body.type,
                                                           Source.external_id == body.external_id)):
        raise HTTPException(409, "Ya existe una fuente con ese identificador")
    token = secrets.token_urlsafe(32) if body.type in ("webhook", "telegram") else None
    s = Source(**body.model_dump(), token_hash=hash_token(token) if token else None)
    db.add(s)
    db.flush()
    audit(db, admin, "source.create", "source", s.id, {"name": s.name, "type": s.type})
    db.commit()
    return _source_out(s, token)


@router.patch("/sources/{source_id}", response_model=SourceOut)
def patch_source(source_id: str, body: SourcePatch, admin: User = Depends(require_admin),
                 db: Session = Depends(get_db)):
    s = db.get(Source, source_id)
    if not s:
        raise HTTPException(404, "Fuente no encontrada")
    changes = body.model_dump(exclude_unset=True)
    for k, v in changes.items():
        setattr(s, k, v)
    if changes.get("active"):
        s.last_error = None
    audit(db, admin, "source.update", "source", s.id, changes)
    db.commit()
    return _source_out(s)


@router.post("/sources/{source_id}/rotate-token", response_model=SourceOut)
def rotate_token(source_id: str, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    s = db.get(Source, source_id)
    if not s or s.type not in ("webhook", "telegram"):
        raise HTTPException(404, "Fuente no encontrada o sin token")
    token = secrets.token_urlsafe(32)
    s.token_hash = hash_token(token)
    audit(db, admin, "source.rotate_token", "source", s.id)
    db.commit()
    return _source_out(s, token)


@router.delete("/sources/{source_id}", status_code=204)
def delete_source(source_id: str, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Desactiva (no borra) para conservar el historial de reportes generados."""
    s = db.get(Source, source_id)
    if not s:
        raise HTTPException(404, "Fuente no encontrada")
    s.active = False
    audit(db, admin, "source.disable", "source", s.id)
    db.commit()


# ---------------------------------------------------------------- Mensajes / IA
@router.get("/messages")
def list_messages(source_id: str | None = None, status: str | None = None, flagged: bool | None = None,
                  limit: int = Query(100, le=500), offset: int = 0,
                  _: User = Depends(require_moderator), db: Session = Depends(get_db)):
    q = select(InboundMessage, Source.name).join(Source, Source.id == InboundMessage.source_id)
    if source_id:
        q = q.where(InboundMessage.source_id == source_id)
    if status:
        q = q.where(InboundMessage.status == status)
    if flagged is not None:
        q = q.where(InboundMessage.flagged_wrong.is_(flagged))
    rows = db.execute(q.order_by(InboundMessage.received_at.desc()).limit(limit).offset(offset)).all()
    return [{
        "id": m.id, "source_id": m.source_id, "source_name": name, "text": m.text, "status": m.status,
        "received_at": m.received_at, "sent_at": m.sent_at, "ai_provider": m.ai_provider, "ai_output": m.ai_output,
        "ai_cost_usd": m.ai_cost_usd, "error": m.error, "flagged_wrong": m.flagged_wrong, "report_id": m.report_id,
        "has_shared_location": m.shared_lat is not None,
    } for m, name in rows]


@router.post("/messages/{message_id}/flag", status_code=204)
def flag_message(message_id: str, wrong: bool = True, admin: User = Depends(require_moderator),
                 db: Session = Depends(get_db)):
    m = db.get(InboundMessage, message_id)
    if not m:
        raise HTTPException(404, "Mensaje no encontrado")
    m.flagged_wrong = wrong
    audit(db, admin, "message.flag", "message", m.id, {"wrong": wrong})
    db.commit()


@router.post("/messages/{message_id}/reprocess", status_code=202)
def reprocess(message_id: str, admin: User = Depends(require_moderator), db: Session = Depends(get_db)):
    m = db.get(InboundMessage, message_id)
    if not m or m.text is None:
        raise HTTPException(404, "Mensaje no encontrado o ya purgado")
    m.status, m.attempts, m.error = "pending", 0, None
    audit(db, admin, "message.reprocess", "message", m.id)
    db.commit()
    return {"ok": True}


@router.post("/messages/manual", status_code=202)
def manual_message(body: ManualMessageIn, admin: User = Depends(require_moderator), db: Session = Depends(get_db)):
    """Un administrador pega un mensaje (por ejemplo, copiado de un grupo al que pertenece) para que pase
    por la IA y la validación igual que el resto."""
    src = db.get(Source, body.source_id) if body.source_id else get_or_register_source(db, "manual", "panel")
    if src.type == "manual" and not src.active and src.external_id == "panel":
        src.active, src.name = True, "Entrada manual (panel)"
    msg = enqueue(db, src, text=body.text, external_message_id=None, sender=f"admin:{admin.id}", sent_at=None,
                  lat=body.lat, lon=body.lon)
    if not msg:
        raise HTTPException(409, "Fuente inactiva")
    audit(db, admin, "message.manual", "message", msg.id)
    db.commit()
    return {"message_id": msg.id}


# ---------------------------------------------------------------- Incidentes / reportes
@router.get("/incidents")
def admin_incidents(status: str | None = None, category: str | None = None, limit: int = Query(200, le=1000),
                    _: User = Depends(require_moderator), db: Session = Depends(get_db)):
    q = select(Incident)
    if status:
        q = q.where(Incident.status == status)
    if category:
        q = q.where(Incident.category == category)
    return [_out(i) for i in db.scalars(q.order_by(Incident.updated_at.desc()).limit(limit))]


@router.get("/incidents/{incident_id}/history")
def incident_history(incident_id: str, _: User = Depends(require_moderator), db: Session = Depends(get_db)):
    inc = db.get(Incident, incident_id)
    if not inc:
        raise HTTPException(404, "Incidente no encontrado")
    reports = []
    for r in inc.reports:
        ll = latlon(r.location)
        msg = db.get(InboundMessage, r.message_id) if r.message_id else None
        src = db.get(Source, r.source_id) if r.source_id else None
        reports.append({"id": r.id, "origin": r.origin, "source": src.name if src else None,
                        "category": r.category, "precision": r.precision, "confidence": r.confidence,
                        "lat": ll[0] if ll else None, "lon": ll[1] if ll else None,
                        "location_text": r.location_text, "description": r.description,
                        "message_text": msg.text if msg else None, "created_at": r.created_at,
                        "history": r.history, "photo": r.photo_path})
    logs = db.scalars(select(AuditLog).where(AuditLog.target_id == inc.id).order_by(AuditLog.created_at))
    return {"incident": _out(inc), "reports": reports,
            "audit": [{"action": a.action, "actor_id": a.actor_id, "detail": a.detail, "at": a.created_at}
                      for a in logs]}


@router.patch("/incidents/{incident_id}")
def patch_incident(incident_id: str, body: IncidentPatch, admin: User = Depends(require_moderator),
                   db: Session = Depends(get_db)):
    inc = db.get(Incident, incident_id)
    if not inc:
        raise HTTPException(404, "Incidente no encontrado")
    ch = body.model_dump(exclude_unset=True)
    if "category" in ch:
        inc.category = ch["category"]
    if "description" in ch:
        inc.description = ch["description"]
    if "location_text" in ch:
        inc.location_text = ch["location_text"]
    if body.lat is not None and body.lon is not None:
        inc.location, inc.precision = point(body.lat, body.lon), "exacta"
    if body.extend_minutes:
        inc.last_confirmed_at = utcnow() + timedelta(minutes=body.extend_minutes) - timedelta(
            minutes=TTL_MIN.get(inc.category, 60))
    inc.moderated_by = admin.id
    if body.status in ("vencido", "rechazado"):
        inc.status = body.status
        inc.expires_at = utcnow()
    else:
        if body.status in ("activo", "confirmado") and inc.status in ("pendiente_revision", "vencido", "rechazado"):
            inc.status = "activo"  # aprobado por moderador: se reactiva desde ahora
            inc.last_confirmed_at = max(_aware(inc.last_confirmed_at), utcnow())
        recompute(inc, reliability=reliability_map(db))
        if body.status == "confirmado" and inc.status in ("activo", "posiblemente_activo"):
            inc.status = "confirmado"
    audit(db, admin, "incident.update", "incident", inc.id, {k: v for k, v in ch.items()})
    db.commit()
    realtime.publish("incident.updated", incident_dict(inc))
    return _out(inc)


@router.delete("/incidents/{incident_id}", status_code=204)
def delete_incident(incident_id: str, admin: User = Depends(require_moderator), db: Session = Depends(get_db)):
    """Elimina un reporte falso: se marca 'rechazado' (no se muestra) y se baja la reputación de los usuarios
    que lo crearon desde la app."""
    inc = db.get(Incident, incident_id)
    if not inc:
        raise HTTPException(404, "Incidente no encontrado")
    inc.status, inc.expires_at, inc.moderated_by = "rechazado", utcnow(), admin.id
    for r in inc.reports:
        if r.user_id:
            u = db.get(User, r.user_id)
            if u:
                u.reputation = max(0.0, round(u.reputation - 0.1, 3))
    audit(db, admin, "incident.reject", "incident", inc.id)
    db.commit()
    realtime.publish("incident.updated", incident_dict(inc))


# ---------------------------------------------------------------- Usuarios
@router.get("/users", response_model=list[UserOut])
def list_users(q: str | None = None, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    query = select(User)
    if q:
        query = query.where(User.email.ilike(f"%{q}%") | User.display_name.ilike(f"%{q}%"))
    return list(db.scalars(query.order_by(User.created_at.desc()).limit(500)))


@router.get("/users/{user_id}/activity")
def user_activity(user_id: str, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    reps = db.scalars(select(Report).where(Report.user_id == user_id).order_by(Report.created_at.desc()).limit(100))
    return [{"id": r.id, "category": r.category, "created_at": r.created_at, "incident_id": r.incident_id,
             "incident_status": r.incident.status if r.incident else None} for r in reps]


@router.patch("/users/{user_id}", response_model=UserOut)
def patch_user(user_id: str, body: UserPatch, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    u = db.get(User, user_id)
    if not u:
        raise HTTPException(404, "Usuario no encontrado")
    if u.id == admin.id and (body.blocked or (body.role and body.role != "admin")):
        raise HTTPException(400, "No puedes bloquearte ni quitarte el rol de administrador")
    ch = body.model_dump(exclude_unset=True)
    for k, v in ch.items():
        setattr(u, k, v)
    audit(db, admin, "user.update", "user", u.id, ch)
    db.commit()
    return u
