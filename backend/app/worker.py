"""Worker asíncrono: procesa la cola de mensajes, caduca incidentes, purga datos, lee el feed de Waze y
los feeds RSS de noticias de tránsito.

Ejecutar:  python -m app.worker"""
import logging
import signal
import time
from datetime import timedelta

from sqlalchemy import delete, select, update

from . import realtime
from .config import get_settings
from .db import SessionLocal, init_db
from .integrations import news, waze
from .models import InboundMessage, Incident, NewsItem, Report, Source, utcnow
from .services.ingestion import default_city, enqueue, get_or_register_source, process_pending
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
    r4 = db.execute(delete(NewsItem).where(NewsItem.published_at < now - timedelta(days=s.news_retention_days)))
    db.commit()
    return {"messages_purged": r1.rowcount, "reports_deleted": r2.rowcount, "incidents_deleted": r3.rowcount,
            "news_deleted": r4.rowcount}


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


def ingest_news(db, src: Source, entries: list) -> int:
    """Guarda los titulares de tránsito y envía a la IA solo los recientes. Devuelve cuántos son nuevos."""
    s = get_settings()
    new = 0
    for e in entries:
        if not news.is_traffic(e) or db.scalar(select(NewsItem.id).where(NewsItem.url == e.link[:600])):
            continue
        item = NewsItem(source_id=src.id, url=e.link[:600], title=e.title, summary=e.summary or None,
                        published_at=e.published)
        db.add(item)
        db.flush()
        if e.published >= utcnow() - timedelta(hours=s.news_max_age_hours):
            msg = enqueue(db, src, text=f"{e.title}. {e.summary}", external_message_id=e.guid[:200],
                          sender=None, sent_at=e.published)
            if msg:
                item.message_id = msg.id
        new += 1
    db.commit()
    return new


def poll_news(db) -> int:
    total = 0
    for name, url in get_settings().news_feed_list:
        src = db.scalar(select(Source).where(Source.type == "noticias", Source.external_id == url))
        if not src:
            # Feeds configurados por el administrador en el servidor: activos, con confiabilidad moderada
            # (una nota de prensa sola no "confirma" un incidente).
            src = Source(type="noticias", external_id=url, name=name, active=True, reliability=0.5,
                         description="Feed RSS público del medio", expected_silence_minutes=24 * 60)
            db.add(src)
            db.commit()
        if not src.active:
            continue
        try:
            entries = news.parse(news.fetch(url))
        except Exception as e:
            src.last_error, src.last_error_at = f"{type(e).__name__}: {str(e)[:200]}", utcnow()
            db.commit()
            continue
        src.last_error = None
        total += ingest_news(db, src, entries)
    return total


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
        if s.news_feed_list and now - last.get("news", 0) > s.news_poll_seconds:
            log.info("Noticias de tránsito: %d nuevas", poll_news(db))
            last["news"] = now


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
