"""Worker asíncrono: procesa la cola de mensajes, caduca incidentes, purga datos y lee el feed de Waze.

Ejecutar:  python -m app.worker"""
import logging
import signal
import time
from datetime import timedelta

from sqlalchemy import delete, select, update

from . import realtime
from .config import get_settings
from .db import SessionLocal, init_db
from .integrations import waze
from .models import InboundMessage, Incident, Report, Source, utcnow
from .services.ingestion import default_city, get_or_register_source, process_pending
from .services.serializers import incident_dict
from .services.validation import attach_report, expire_due, point, reliability_map

log = logging.getLogger("worker")
_running = True


def purge(db) -> dict:
    """Retención mínima: borra el texto de los mensajes pasados N días y los incidentes antiguos."""
    s = get_settings()
    now = utcnow()
    r1 = db.execute(update(InboundMessage)
                    .where(InboundMessage.received_at < now - timedelta(days=s.message_text_retention_days),
                           InboundMessage.text.is_not(None))
                    .values(text=None, sender_pseudonym=None, shared_lat=None, shared_lon=None))
    old = select(Incident.id).where(Incident.updated_at < now - timedelta(days=s.incident_retention_days),
                                    Incident.status.in_(("vencido", "rechazado")))
    r2 = db.execute(delete(Report).where(Report.incident_id.in_(old)))
    r3 = db.execute(delete(Incident).where(Incident.id.in_(old)))
    db.commit()
    return {"messages_purged": r1.rowcount, "reports_deleted": r2.rowcount, "incidents_deleted": r3.rowcount}


def poll_waze(db) -> int:
    url = get_settings().waze_feed_url
    if not url:
        return 0
    src = get_or_register_source(db, "waze", "data-feed", name="Waze Data Feed")
    if not src.active:
        src.active = True
        src.reliability = 0.85
    try:
        alerts = waze.parse(waze.fetch(url))
    except Exception as e:
        src.last_error, src.last_error_at = f"{type(e).__name__}: {str(e)[:200]}", utcnow()
        db.commit()
        return 0
    src.last_message_at = utcnow()
    city = default_city(db)
    new = 0
    for a in alerts:
        key = f"waze:{a.uuid}"
        if db.scalar(select(Report.id).where(Report.contributor_key == key)):
            continue
        rep = Report(origin="waze", source_id=src.id, contributor_key=key, category=a.category,
                     location=point(a.lat, a.lon), precision="exacta", location_text=a.street,
                     description=a.description, confidence=a.confidence, occurred_at=a.published)
        inc, created = attach_report(db, rep, lat=a.lat, lon=a.lon, road=a.street, reference=None, address=None,
                                     location_text=a.street, city_id=city.id if city else None,
                                     reliability=reliability_map(db))
        src.reports_count += 1
        new += 1
        realtime.publish("incident.created" if created else "incident.updated", incident_dict(inc))
    db.commit()
    return new


def run_once(last: dict) -> None:
    s = get_settings()
    with SessionLocal() as db:
        n = process_pending(db)
        if n:
            log.info("Procesados %d mensajes", n)
        now = time.time()
        if now - last.get("expire", 0) > 30:
            for inc in expire_due(db):
                realtime.publish("incident.expired" if inc.status == "vencido" else "incident.updated",
                                 incident_dict(inc))
            last["expire"] = now
        if now - last.get("purge", 0) > 3600:
            log.info("Purga: %s", purge(db))
            last["purge"] = now
        if s.waze_feed_url and now - last.get("waze", 0) > s.waze_poll_seconds:
            log.info("Waze: %d nuevos", poll_waze(db))
            last["waze"] = now


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    init_db()

    def stop(*_):
        global _running
        _running = False

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    last: dict = {}
    log.info("Worker iniciado")
    while _running:
        try:
            run_once(last)
        except Exception:
            log.exception("Error en ciclo del worker")
        time.sleep(get_settings().worker_interval_seconds)


if __name__ == "__main__":
    main()
