"""Geocodificación con validación estricta. Cadena: Google Geocoding → Nominatim (OSM) → sin punto.

Nunca se devuelve un punto si el resultado es solo "la ciudad" o cae fuera del bbox de la ciudad:
eso evita poner un marcador falso en el centro de Armenia para mensajes como "tránsito por el centro"."""
import logging
import threading
import time
from dataclasses import dataclass

import httpx

from ..config import get_settings
from . import cache

log = logging.getLogger(__name__)
COARSE_TYPES = {"locality", "political", "country", "administrative_area_level_1", "administrative_area_level_2",
                "administrative_area_level_3", "postal_code", "colloquial_area"}
_nominatim_lock = threading.Lock()
_nominatim_last = 0.0


@dataclass
class GeoResult:
    lat: float
    lon: float
    address: str
    provider: str


def in_bbox(lat: float, lon: float, bbox: list[float]) -> bool:
    min_lon, min_lat, max_lon, max_lat = bbox
    return min_lat <= lat <= max_lat and min_lon <= lon <= max_lon


def _google(query: str, bbox: list[float]) -> GeoResult | None:
    key = get_settings().google_maps_api_key
    if not key:
        return None
    min_lon, min_lat, max_lon, max_lat = bbox
    r = httpx.get(
        "https://maps.googleapis.com/maps/api/geocode/json",
        params={"address": query, "components": "country:CO", "bounds": f"{min_lat},{min_lon}|{max_lat},{max_lon}",
                "language": "es", "key": key},
        timeout=10,
    )
    r.raise_for_status()
    data = r.json()
    if data.get("status") != "OK":
        if data.get("status") not in ("ZERO_RESULTS",):
            log.warning("Google Geocoding: %s %s", data.get("status"), data.get("error_message"))
        return None
    for res in data["results"]:
        types = set(res.get("types", []))
        if types and types <= COARSE_TYPES:
            continue
        loc = res["geometry"]["location"]
        if in_bbox(loc["lat"], loc["lng"], bbox):
            return GeoResult(loc["lat"], loc["lng"], res.get("formatted_address", query), "google")
    return None


def _nominatim(query: str, bbox: list[float]) -> GeoResult | None:
    global _nominatim_last
    s = get_settings()
    if not s.nominatim_enabled:
        return None
    min_lon, min_lat, max_lon, max_lat = bbox
    with _nominatim_lock:  # política de uso: máximo 1 solicitud por segundo
        wait = 1.05 - (time.time() - _nominatim_last)
        if wait > 0:
            time.sleep(wait)
        _nominatim_last = time.time()
    r = httpx.get(
        f"{s.nominatim_url}/search",
        params={"q": query, "format": "jsonv2", "limit": 3, "countrycodes": "co", "bounded": 1,
                "viewbox": f"{min_lon},{max_lat},{max_lon},{min_lat}", "accept-language": "es"},
        headers={"User-Agent": s.nominatim_user_agent},
        timeout=10,
    )
    r.raise_for_status()
    for res in r.json():
        if res.get("category") == "boundary" or res.get("type") in ("city", "town", "administrative", "state"):
            continue
        lat, lon = float(res["lat"]), float(res["lon"])
        if in_bbox(lat, lon, bbox):
            return GeoResult(lat, lon, res.get("display_name", query), "nominatim")
    return None


def geocode(query: str, bbox: list[float]) -> GeoResult | None:
    ck = f"geo:{query.lower()}"
    hit = cache.get(ck)
    if hit is not None:
        return hit or None
    result = None
    for fn in (_google, _nominatim):
        try:
            result = fn(query, bbox)
        except Exception as e:
            log.warning("Geocodificador %s falló: %s", fn.__name__, e)
            result = None
        if result:
            break
    cache.set(ck, result or False, 24 * 3600)
    return result


def reverse(lat: float, lon: float) -> dict | None:
    """Vía/dirección en la que está el conductor (para el filtro de 'misma vía')."""
    key = get_settings().google_maps_api_key
    ck = f"rev:{round(lat, 4)}:{round(lon, 4)}"
    hit = cache.get(ck)
    if hit is not None:
        return hit or None
    out = None
    try:
        if key:
            r = httpx.get("https://maps.googleapis.com/maps/api/geocode/json",
                          params={"latlng": f"{lat},{lon}", "language": "es", "result_type": "route|street_address",
                                  "key": key}, timeout=10)
            r.raise_for_status()
            data = r.json()
            if data.get("status") == "OK":
                res = data["results"][0]
                route = next((c["long_name"] for c in res["address_components"] if "route" in c["types"]), None)
                hood = next((c["long_name"] for c in res["address_components"]
                             if "neighborhood" in c["types"] or "sublocality" in c["types"]), None)
                out = {"road": route, "neighborhood": hood, "address": res["formatted_address"], "provider": "google"}
        elif get_settings().nominatim_enabled:
            s = get_settings()
            r = httpx.get(f"{s.nominatim_url}/reverse", params={"lat": lat, "lon": lon, "format": "jsonv2", "zoom": 17},
                          headers={"User-Agent": s.nominatim_user_agent}, timeout=10)
            r.raise_for_status()
            a = r.json().get("address", {})
            out = {"road": a.get("road"), "neighborhood": a.get("neighbourhood") or a.get("suburb"),
                   "address": r.json().get("display_name"), "provider": "nominatim"}
    except Exception as e:
        log.warning("Reverse geocoding falló: %s", e)
    cache.set(ck, out or False, 3600)
    return out


def search(query: str, bbox: list[float]) -> list[dict]:
    """Buscador de calles y barrios de la app."""
    res = geocode(f"{query}, Armenia, Quindío", bbox)
    return [{"lat": res.lat, "lon": res.lon, "address": res.address, "provider": res.provider}] if res else []
