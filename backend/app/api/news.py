"""Titulares de tránsito de medios locales (RSS), con enlace a la nota original."""
from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import InboundMessage, NewsItem, Report, Source, utcnow

router = APIRouter(prefix="/news", tags=["news"])


@router.get("")
def list_news(hours: int = Query(24, ge=1, le=168), db: Session = Depends(get_db)):
    rows = db.execute(
        select(NewsItem, Source.name, InboundMessage.status, Report.incident_id)
        .join(Source, Source.id == NewsItem.source_id)
        .outerjoin(InboundMessage, InboundMessage.id == NewsItem.message_id)
        .outerjoin(Report, Report.id == InboundMessage.report_id)
        .where(NewsItem.published_at >= utcnow() - timedelta(hours=hours))
        .order_by(NewsItem.published_at.desc()).limit(60)
    ).all()
    return [{
        "id": n.id, "title": n.title, "summary": n.summary, "url": n.url, "source": src,
        "published_at": n.published_at.isoformat(),
        # analysis: pendiente | en mapa | ubicación incierta | sin ubicación/no vial | antigua (solo lectura)
        "analysis": ("antigua" if not n.message_id else {"pending": "pendiente", "processing": "pendiente",
                     "report": "en_mapa", "uncertain": "ubicacion_incierta"}.get(status or "", "sin_alerta")),
        "incident_id": inc,
    } for n, src, status, inc in rows]
