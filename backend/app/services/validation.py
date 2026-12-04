"""Validación de reportes: agrupación de duplicados, puntaje de confiabilidad, estados y caducidad."""
from datetime import datetime, timedelta, timezone

from geoalchemy2.functions import ST_DWithin, ST_MakePoint, ST_SetSRID
from geoalchemy2.shape import to_shape
from geoalchemy2 import Geography
from sqlalchemy import cast, func, select
from sqlalchemy.orm import Session

from ..models import LIVE_STATUSES, Incident, Report, Source, utcnow
from .ai.rules import norm

# Vida útil por categoría (minutos) sin nuevas confirmaciones
TTL_MIN = {"operativo": 90, "accidente": 120, "congestion": 45, "cierre": 360, "obra": 7 * 24 * 60,
           "vehiculo_detenido": 60, "peligro": 180, "otro": 60}
# Radio para considerar que dos reportes son el mismo evento (metros)
MERGE_RADIUS_M = {"operativo": 400, "accidente": 300, "congestion": 600, "cierre": 300, "obra": 300,
                  "vehiculo_detenido": 200, "peligro": 200, "otro": 300}
POINT_PRECISIONS = ("exacta", "referencia")
CONFIRMED_SOURCES = 3
POSSIBLY_ACTIVE_FRACTION = 0.6


def point(lat: float, lon: float):
    return ST_SetSRID(ST_MakePoint(lon, lat), 4326)


def latlon(geom) -> tuple[float, float] | None:
    if geom is None:
        return None
    p = to_shape(geom)
    return p.y, p.x


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def reliability_map(db: Session) -> dict[str, float]:
    return {sid: rel for sid, rel in db.execute(select(Source.id, Source.reliability))}


def compatible(a: str, b: str) -> bool:
    return a == b or "otro" in (a, b)


def find_duplicate(db: Session, category: str, lat: float | None, lon: float | None, road: str | None,
                   at: datetime, city_id: int | None) -> Incident | None:
    """Incidente vivo compatible: cerca en espacio (PostGIS) y en tiempo; o misma vía si no hay punto."""
    window_start = at - timedelta(minutes=TTL_MIN.get(category, 60))
    base = select(Incident).where(
        Incident.status.in_(LIVE_STATUSES + ("pendiente_revision",)),
        Incident.last_confirmed_at >= window_start,
    )
    if city_id:
        base = base.where(Incident.city_id == city_id)
    if lat is not None and lon is not None:
        radius = MERGE_RADIUS_M.get(category, 300)
        dist = func.ST_Distance(cast(Incident.location, Geography), cast(point(lat, lon), Geography))
        q = (base.where(Incident.location.is_not(None),
                        ST_DWithin(cast(Incident.location, Geography), cast(point(lat, lon), Geography), radius))
             .order_by(dist))
        for inc in db.scalars(q):
            if compatible(inc.category, category):
                return inc
        return None
    if road:
        q = base.where(Incident.location.is_(None))
        for inc in db.scalars(q):
            if inc.road and norm(inc.road) == norm(road) and compatible(inc.category, category):
                return inc
    return None


def recompute(inc: Incident, now: datetime | None = None, reliability: dict[str, float] | None = None) -> Incident:
    """Recalcula confianza, número de fuentes, estado y vencimiento a partir de sus reportes y votos."""
    now = now or utcnow()
    best: dict[str, float] = {}
    for r in inc.reports:
        key = r.contributor_key or r.id
        rel = (reliability or {}).get(r.source_id or "", 0.75) if r.origin == "message" else 0.8
        best[key] = max(best.get(key, 0), min(0.85, r.confidence * (0.5 + rel / 2)))
    miss = 1.0
    for v in best.values():
        miss *= 1 - v
    conf = 1 - miss
    conf += min(inc.confirmations, 5) * 0.05
    conf -= inc.negations * 0.12
    inc.confidence = round(max(0.02, min(conf, 0.99)), 3)
    inc.source_count = max(1, len(best))
    inc.report_count = len(inc.reports)
    if inc.moderated_by and inc.status in ("rechazado",):
        return inc
    ttl = timedelta(minutes=TTL_MIN.get(inc.category, 60))
    inc.expires_at = _aware(inc.last_confirmed_at) + ttl
    if inc.status in ("vencido", "rechazado"):
        return inc
    if inc.negations >= max(2, inc.confirmations + 1):
        inc.status = "vencido"
        inc.expires_at = now
        return inc
    if now >= _aware(inc.expires_at):
        inc.status = "vencido"
        return inc
    if inc.location is None or inc.precision not in POINT_PRECISIONS:
        inc.status = "pendiente_revision"
        return inc
    if inc.source_count >= CONFIRMED_SOURCES or (inc.moderated_by and inc.status == "confirmado"):
        inc.status = "confirmado"
    elif now - _aware(inc.last_confirmed_at) > ttl * POSSIBLY_ACTIVE_FRACTION:
        inc.status = "posiblemente_activo"
    else:
        inc.status = "activo"
    return inc


def attach_report(db: Session, report: Report, *, lat: float | None, lon: float | None, road: str | None,
                  reference: str | None, address: str | None, location_text: str | None, city_id: int | None,
                  reliability: dict[str, float] | None = None) -> tuple[Incident, bool]:
    """Asigna el reporte a un incidente existente (duplicado) o crea uno nuevo. Devuelve (incidente, creado)."""
    now = utcnow()
    dup = find_duplicate(db, report.category, lat, lon, road, report.occurred_at, city_id)
    created = dup is None
    if dup is None:
        inc = Incident(
            city_id=city_id, category=report.category, precision=report.precision,
            location=point(lat, lon) if lat is not None else None,
            location_text=location_text, reference=reference, road=road, address=address,
            description=report.description, occurred_at=report.occurred_at, last_confirmed_at=now,
            expires_at=now + timedelta(minutes=TTL_MIN.get(report.category, 60)), status="activo",
        )
        db.add(inc)
        db.flush()
    else:
        inc = dup
        inc.last_confirmed_at = now
        if inc.category == "otro" and report.category != "otro":
            inc.category = report.category  # un reporte más específico precisa la categoría
        if inc.location is None and lat is not None:
            inc.location, inc.precision = point(lat, lon), report.precision
            inc.address = address or inc.address
    report.incident_id = inc.id
    report.history = (report.history or []) + [{"at": now.isoformat(), "event": "agrupado" if dup else "creado",
                                                "incident_id": inc.id}]
    db.add(report)
    db.flush()
    db.refresh(inc)
    recompute(inc, now, reliability)
    return inc, created


def apply_vote(inc: Incident, kind: str, previous: str | None = None, now: datetime | None = None) -> Incident:
    now = now or utcnow()
    if previous == kind:
        return inc
    if previous == "sigue_activo":
        inc.confirmations = max(0, inc.confirmations - 1)
    elif previous in ("ya_no_esta", "incorrecto", "ubicacion_equivocada"):
        inc.negations = max(0, inc.negations - 1)
    if kind == "sigue_activo":
        inc.confirmations += 1
        inc.last_confirmed_at = now
        if inc.status == "posiblemente_activo":
            inc.status = "activo"
    else:
        inc.negations += 1
    return inc


def expire_due(db: Session, now: datetime | None = None) -> list[Incident]:
    """Pasa por todos los incidentes vivos y actualiza su estado. Devuelve los que cambiaron."""
    now = now or utcnow()
    changed = []
    reliability = reliability_map(db)
    q = select(Incident).where(Incident.status.in_(LIVE_STATUSES + ("pendiente_revision",)))
    for inc in db.scalars(q):
        before = inc.status
        recompute(inc, now, reliability)
        if inc.status != before:
            changed.append(inc)
    db.commit()
    return changed
