from fastapi import APIRouter, Depends, Query, Request
from geoalchemy2 import Geography
from sqlalchemy import cast, func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..models import LIVE_STATUSES, City, Incident, User, utcnow
from ..ratelimit import client_ip, enforce
from ..security import optional_user
from ..services import geocoding, routing
from ..services.ingestion import default_city

router = APIRouter(prefix="/geo", tags=["geo"])


def _limit(kind: str, request: Request, user: User | None, per_user: int, per_ip: int):
    """Con cuenta: límite por usuario. Sin cuenta (uso opcional): límite más estricto por IP."""
    if user:
        enforce(f"{kind}:{user.id}", per_user, 3600)
    else:
        enforce(f"{kind}:ip:{client_ip(request)}", per_ip, 3600)


@router.get("/cities")
def cities(db: Session = Depends(get_db)):
    return [{"id": c.id, "slug": c.slug, "name": c.name, "department": c.department, "bbox": c.bbox}
            for c in db.scalars(select(City).where(City.active.is_(True)))]


@router.get("/config")
def public_config(db: Session = Depends(get_db)):
    """Capacidades disponibles según las claves configuradas (la app se adapta sin exponer claves)."""
    s = get_settings()
    c = default_city(db)
    return {
        "city": {"slug": c.slug, "name": c.name, "bbox": c.bbox} if c else None,
        "route_distance": bool(s.google_maps_api_key),
        "geocoder": "google" if s.google_maps_api_key else ("nominatim" if s.nominatim_enabled else None),
        "ai_provider": s.ai_provider,
        # Clave de navegador para Google Maps JavaScript API (pública por diseño: restríngela por API y referente).
        "google_maps_browser_key": s.google_maps_browser_key,
    }


@router.get("/reverse")
def reverse(lat: float, lon: float, request: Request, user: User | None = Depends(optional_user)):
    _limit("reverse", request, user, 240, 120)
    return geocoding.reverse(lat, lon) or {"road": None}


@router.get("/search")
def search(request: Request, q: str = Query(min_length=3, max_length=120),
           user: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    _limit("search", request, user, 60, 30)
    c = default_city(db)
    return geocoding.search(q, c.bbox) if c else []


@router.get("/route-distance")
def route_distance(o_lat: float, o_lon: float, d_lat: float, d_lon: float, request: Request,
                   user: User | None = Depends(optional_user)):
    _limit("route", request, user, 120, 60)
    return routing.route_distance(o_lat, o_lon, d_lat, d_lon)


@router.get("/route")
def navigation_route(o_lat: float, o_lon: float, d_lat: float, d_lon: float, request: Request,
                     heading: float | None = None, user: User | None = Depends(optional_user),
                     db: Session = Depends(get_db)):
    """Ruta paso a paso para navegar + reportes viales vivos que quedan sobre la ruta (a ≤ 60 m)."""
    _limit("nav", request, user, 90, 40)
    out = routing.compute_route(o_lat, o_lon, d_lat, d_lon, heading)
    out["incidents_on_route"] = []
    if out.get("found") and out.get("polyline"):
        pts = routing.decode_polyline(out["polyline"])
        if len(pts) >= 2:
            wkt = "LINESTRING(" + ",".join(f"{lon} {lat}" for lat, lon in pts) + ")"
            line = func.ST_GeogFromText(f"SRID=4326;{wkt}")
            geog = cast(Incident.location, Geography)
            rows = db.execute(
                select(Incident.id, Incident.category, Incident.status, Incident.location_text,
                       func.ST_Y(Incident.location), func.ST_X(Incident.location),
                       func.ST_LineLocatePoint(func.ST_GeomFromText(wkt, 4326), Incident.location))
                .where(Incident.status.in_(LIVE_STATUSES), Incident.expires_at > utcnow(),
                       Incident.location.is_not(None), func.ST_DWithin(geog, line, 60))
            ).all()
            total = out.get("distance_m") or 0
            out["incidents_on_route"] = sorted(
                ({"id": r[0], "category": r[1], "status": r[2], "location_text": r[3], "lat": r[4], "lon": r[5],
                  "along_m": round((r[6] or 0) * total)} for r in rows), key=lambda x: x["along_m"])
    return out
