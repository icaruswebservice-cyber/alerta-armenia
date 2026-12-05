from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..models import City, User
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
