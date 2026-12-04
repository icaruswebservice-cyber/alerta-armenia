from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..models import City, User
from ..ratelimit import enforce
from ..security import current_user
from ..services import geocoding, routing
from ..services.ingestion import default_city

router = APIRouter(prefix="/geo", tags=["geo"])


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
    }


@router.get("/reverse")
def reverse(lat: float, lon: float, user: User = Depends(current_user)):
    enforce(f"reverse:{user.id}", 240, 3600)
    return geocoding.reverse(lat, lon) or {"road": None}


@router.get("/search")
def search(q: str = Query(min_length=3, max_length=120), user: User = Depends(current_user),
           db: Session = Depends(get_db)):
    enforce(f"search:{user.id}", 60, 3600)
    c = default_city(db)
    return geocoding.search(q, c.bbox) if c else []


@router.get("/route-distance")
def route_distance(o_lat: float, o_lon: float, d_lat: float, d_lon: float, user: User = Depends(current_user)):
    enforce(f"route:{user.id}", 120, 3600)
    return routing.route_distance(o_lat, o_lon, d_lat, d_lon)
