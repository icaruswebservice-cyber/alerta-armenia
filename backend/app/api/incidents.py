from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from geoalchemy2.functions import ST_DWithin
from geoalchemy2 import Geography
from sqlalchemy import cast, func, select
from sqlalchemy.orm import Session

from .. import realtime
from ..config import get_settings
from ..db import get_db
from ..models import LIVE_STATUSES, Incident, User, Vote, utcnow
from ..ratelimit import client_ip, enforce
from ..schemas import IncidentOut, VoteIn
from ..security import current_user, optional_user
from ..services import routing
from ..services.serializers import incident_dict
from ..services.validation import apply_vote, latlon, point, recompute, reliability_map

router = APIRouter(prefix="/incidents", tags=["incidents"])


def _out(inc: Incident, distance: float | None = None) -> IncidentOut:
    d = incident_dict(inc)
    d["distance_m"] = round(distance, 1) if distance is not None else None
    d["origins"] = sorted({r.origin for r in inc.reports})
    return IncidentOut(**d)


@router.get("", response_model=list[IncidentOut])
def list_incidents(
    lat: float | None = None, lon: float | None = None,
    radius_m: float = Query(15000, le=100000),
    include_uncertain: bool = False,
    db: Session = Depends(get_db),
):
    """Incidentes vivos. Con lat/lon devuelve los cercanos ordenados por distancia (PostGIS)."""
    statuses = list(LIVE_STATUSES) + (["pendiente_revision"] if include_uncertain else [])
    q = select(Incident).where(Incident.status.in_(statuses), Incident.expires_at > utcnow() - timedelta(minutes=1))
    if lat is not None and lon is not None:
        here = cast(point(lat, lon), Geography)
        dist = func.ST_Distance(cast(Incident.location, Geography), here)
        located = q.where(Incident.location.is_not(None), ST_DWithin(cast(Incident.location, Geography), here,
                                                                     radius_m))
        rows = db.execute(located.add_columns(dist).order_by(dist).limit(300)).all()
        out = [_out(inc, d) for inc, d in rows]
        if include_uncertain:
            out += [_out(i) for i in db.scalars(q.where(Incident.location.is_(None)).limit(100))]
        return out
    return [_out(i) for i in db.scalars(q.order_by(Incident.created_at.desc()).limit(500))]


@router.get("/{incident_id}", response_model=IncidentOut)
def get_incident(incident_id: str, db: Session = Depends(get_db)):
    inc = db.get(Incident, incident_id)
    if not inc:
        raise HTTPException(404, "Incidente no encontrado")
    return _out(inc)


@router.post("/{incident_id}/vote", response_model=IncidentOut)
def vote(incident_id: str, body: VoteIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Confirmación comunitaria: sigue activo / ya no está / incorrecto / ubicación equivocada."""
    enforce(f"vote:{user.id}", get_settings().votes_per_user_per_hour, 3600)
    inc = db.get(Incident, incident_id)
    if not inc:
        raise HTTPException(404, "Incidente no encontrado")
    existing = db.scalar(select(Vote).where(Vote.incident_id == inc.id, Vote.user_id == user.id))
    previous = existing.kind if existing else None
    apply_vote(inc, body.kind, previous)
    if existing:
        existing.kind, existing.created_at = body.kind, utcnow()
    else:
        db.add(Vote(incident_id=inc.id, user_id=user.id, kind=body.kind))
    wrong = db.scalar(select(func.count()).select_from(Vote).where(
        Vote.incident_id == inc.id, Vote.kind.in_(("incorrecto", "ubicacion_equivocada")))) or 0
    if body.kind in ("incorrecto", "ubicacion_equivocada"):
        wrong += 0 if previous == body.kind else 1
    recompute(inc, reliability=reliability_map(db))
    if wrong >= 3 and inc.status not in ("vencido",):
        inc.status = "pendiente_revision"  # tres usuarios dicen que está mal → vuelve a revisión, sin alertas
    db.commit()
    realtime.publish("incident.updated", incident_dict(inc))
    return _out(inc)


@router.get("/{incident_id}/route-distance")
def route_distance(incident_id: str, lat: float, lon: float, request: Request,
                   user: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    enforce(f"route:{user.id}" if user else f"route:ip:{client_ip(request)}", 120 if user else 60, 3600)
    inc = db.get(Incident, incident_id)
    if not inc or inc.location is None:
        raise HTTPException(404, "Incidente sin ubicación")
    ilat, ilon = latlon(inc.location)
    return routing.route_distance(lat, lon, ilat, ilon)
