"""Recepción y procesamiento de mensajes: fuente → cola → IA → geocodificación → validación → incidente."""
import logging
from datetime import datetime, timedelta

from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import realtime
from ..config import get_settings
from ..models import LIVE_STATUSES, City, InboundMessage, Incident, Report, Source, utcnow
from ..security import pseudonymize
from . import ai, geocoding
from .ai.rules import gazetteer_query, norm
from .serializers import incident_dict
from .validation import POINT_PRECISIONS, apply_vote, attach_report, find_duplicate, recompute, reliability_map

log = logging.getLogger(__name__)
MAX_ATTEMPTS = 3


def default_city(db: Session) -> City | None:
    return db.scalar(select(City).where(City.slug == get_settings().default_city_slug))


def get_or_register_source(db: Session, type_: str, external_id: str, name: str | None = None) -> Source:
    """Fuentes desconocidas se registran INACTIVAS: un admin debe aprobarlas antes de procesar sus mensajes."""
    src = db.scalar(select(Source).where(Source.type == type_, Source.external_id == external_id))
    if src:
        return src
    src = Source(type=type_, external_id=external_id, active=False,
                 name=name or f"{type_} {external_id[-6:]} (nueva, pendiente de aprobación)")
    db.add(src)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        src = db.scalar(select(Source).where(Source.type == type_, Source.external_id == external_id))
    return src


def enqueue(db: Session, source: Source, *, text: str | None, external_message_id: str | None,
            sender: str | None, sent_at: datetime | None, lat: float | None = None,
            lon: float | None = None) -> InboundMessage | None:
    """Guarda el mensaje en la cola si la fuente está activa. Idempotente por (fuente, id externo)."""
    now = utcnow()
    source.last_message_at = now
    if not source.active:
        db.commit()  # solo se registra actividad; el texto de fuentes no aprobadas no se guarda
        return None
    if external_message_id:
        exists = db.scalar(select(InboundMessage.id).where(InboundMessage.source_id == source.id,
                                                           InboundMessage.external_message_id == external_message_id))
        if exists:
            return None
    msg = InboundMessage(source_id=source.id, external_message_id=external_message_id,
                         sender_pseudonym=pseudonymize(sender), text=(text or "")[:2000], sent_at=sent_at or now,
                         shared_lat=lat, shared_lon=lon)
    source.messages_count += 1
    db.add(msg)
    db.commit()
    return msg


def _claim_batch(db: Session, limit: int = 20) -> list[InboundMessage]:
    ids = db.execute(text(
        "SELECT id FROM inbound_messages WHERE status='pending' ORDER BY received_at LIMIT :n FOR UPDATE SKIP LOCKED"
    ), {"n": limit}).scalars().all()
    if not ids:
        db.commit()
        return []
    msgs = list(db.scalars(select(InboundMessage).where(InboundMessage.id.in_(ids))))
    for m in msgs:
        m.status = "processing"
        m.attempts += 1
    db.commit()
    return msgs


def _handle_clearance(db: Session, msg: InboundMessage, ex, city: City | None) -> int:
    """'Ya se fueron los de la Bolívar' → voto negativo sobre incidentes vivos de esa vía/punto."""
    q = select(Incident).where(Incident.status.in_(LIVE_STATUSES + ("pendiente_revision",)))
    if city:
        q = q.where(Incident.city_id == city.id)
    n = 0
    for inc in db.scalars(q):
        same_road = ex.road and inc.road and norm(ex.road) == norm(inc.road)
        same_ref = ex.reference and inc.reference and norm(ex.reference) == norm(inc.reference)
        if (same_road or same_ref) and (ex.category is None or ex.category == inc.category):
            apply_vote(inc, "ya_no_esta")
            recompute(inc, reliability=reliability_map(db))
            realtime.publish("incident.updated", incident_dict(inc))
            n += 1
    return n


def process_message(db: Session, msg: InboundMessage) -> str:
    s = get_settings()
    source = db.get(Source, msg.source_id)
    city = db.get(City, source.city_id) if source and source.city_id else default_city(db)
    extraction, usage, llm_error = ai.analyze(msg.text or "")
    msg.ai_provider = usage.provider
    msg.ai_output = extraction.model_dump()
    msg.ai_cost_usd = usage.cost_usd
    msg.ai_tokens = usage.input_tokens + usage.output_tokens
    msg.error = llm_error
    msg.processed_at = utcnow()
    ex = extraction

    if ex.is_clearance:
        n = _handle_clearance(db, msg, ex, city)
        msg.status = "report" if n else "discarded"
        msg.error = msg.error or (None if n else "Aviso de despeje sin incidente coincidente")
        return msg.status
    if not ex.is_traffic or ex.is_question or not ex.category:
        msg.status = "discarded"
        return msg.status
    if ex.possibly_fake or ex.possibly_old:
        msg.status = "discarded"
        msg.error = "Descartado: posiblemente falso" if ex.possibly_fake else "Descartado: posiblemente antiguo"
        return msg.status
    if ex.confidence < s.ai_min_confidence and msg.shared_lat is None:
        msg.status = "discarded"
        msg.error = f"Confianza {ex.confidence:.2f} menor al mínimo {s.ai_min_confidence}"
        return msg.status

    lat = lon = None
    address = None
    precision = ex.precision
    bbox = city.bbox if city else None
    if msg.shared_lat is not None and bbox and geocoding.in_bbox(msg.shared_lat, msg.shared_lon, bbox):
        lat, lon, precision = msg.shared_lat, msg.shared_lon, "exacta"
    elif precision in POINT_PRECISIONS and bbox:
        query = None
        if precision == "referencia" and ex.reference:
            query = gazetteer_query(ex.reference) or f"{ex.reference}, {ex.city}, {ex.department}"
        elif ex.location_text:
            query = f"{ex.location_text.replace(' con ', ' & ')}, {ex.city}, {ex.department}, Colombia"
        geo = geocoding.geocode(query, bbox) if query else None
        if geo:
            lat, lon, address = geo.lat, geo.lon, geo.address
        else:
            precision = "via" if ex.road else "zona"  # no se pudo ubicar: queda como ubicación incierta

    occurred = (msg.sent_at or msg.received_at) - timedelta(minutes=ex.minutes_ago or 0)
    if msg.sender_pseudonym:
        contributor = f"p:{msg.sender_pseudonym}"
    elif source and source.type == "noticias":
        contributor = f"s:{msg.source_id}"  # varias notas del mismo medio cuentan como una sola fuente
    else:
        contributor = f"s:{msg.source_id}:{msg.id}"
    report = Report(origin="message", source_id=msg.source_id, message_id=msg.id, contributor_key=contributor,
                    category=ex.category, precision=precision, location_text=ex.location_text,
                    description=ex.summary, confidence=ex.confidence, occurred_at=occurred,
                    location=None)
    if lat is not None:
        from .validation import point
        report.location = point(lat, lon)
    inc, created = attach_report(db, report, lat=lat, lon=lon, road=ex.road, reference=ex.reference,
                                 address=address, location_text=ex.location_text,
                                 city_id=city.id if city else None, reliability=reliability_map(db))
    if ex.direction and not inc.description:
        inc.description = ex.direction
    msg.report_id = report.id
    if source:
        source.reports_count += 1
    msg.status = "report" if inc.status != "pendiente_revision" else "uncertain"
    realtime.publish("incident.created" if created else "incident.updated", incident_dict(inc))
    return msg.status


def process_pending(db: Session, limit: int = 20) -> int:
    msgs = _claim_batch(db, limit)
    for m in msgs:
        try:
            process_message(db, m)
            db.commit()
        except Exception as e:  # un mensaje defectuoso no detiene la cola
            db.rollback()
            log.exception("Error procesando mensaje %s", m.id)
            m = db.get(InboundMessage, m.id)
            m.error = f"{type(e).__name__}: {str(e)[:300]}"
            m.status = "pending" if m.attempts < MAX_ATTEMPTS else "error"
            src = db.get(Source, m.source_id)
            if src:
                src.last_error, src.last_error_at = m.error, utcnow()
            db.commit()
    return len(msgs)


def find_live_duplicate(db: Session, category: str, lat: float, lon: float, city_id: int | None):
    return find_duplicate(db, category, lat, lon, None, utcnow(), city_id)
