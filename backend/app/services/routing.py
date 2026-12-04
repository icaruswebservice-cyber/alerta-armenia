"""Distancia por carretera con Google Routes API (computeRoutes). La clave nunca sale del servidor.
Sin clave, el endpoint responde available=false y la app usa línea recta + filtro de rumbo y vía."""
import logging

import httpx

from ..config import get_settings
from . import cache

log = logging.getLogger(__name__)
URL = "https://routes.googleapis.com/directions/v2:computeRoutes"


def route_distance(o_lat: float, o_lon: float, d_lat: float, d_lon: float) -> dict:
    key = get_settings().google_maps_api_key
    if not key:
        return {"available": False, "reason": "GOOGLE_MAPS_API_KEY no configurada"}
    # Redondeo ~50 m para reutilizar resultados y controlar costos
    ck = f"route:{round(o_lat, 3)}:{round(o_lon, 3)}:{round(d_lat, 4)}:{round(d_lon, 4)}"
    hit = cache.get(ck)
    if hit:
        return hit
    body = {
        "origin": {"location": {"latLng": {"latitude": o_lat, "longitude": o_lon}}},
        "destination": {"location": {"latLng": {"latitude": d_lat, "longitude": d_lon}}},
        "travelMode": "DRIVE",
        "routingPreference": "TRAFFIC_UNAWARE",  # Essentials; TRAFFIC_AWARE factura como Pro
        "languageCode": "es-419",
    }
    try:
        r = httpx.post(URL, json=body, timeout=10, headers={
            "X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.distanceMeters,routes.duration"})
        r.raise_for_status()
        routes = r.json().get("routes") or []
        if not routes:
            out = {"available": True, "distance_m": None, "reason": "sin ruta"}
        else:
            dur = routes[0].get("duration", "0s").rstrip("s")
            out = {"available": True, "distance_m": routes[0].get("distanceMeters", 0),
                   "duration_s": int(float(dur or 0))}
    except Exception as e:
        log.warning("Routes API falló: %s", e)
        return {"available": False, "reason": str(e)[:120]}
    cache.set(ck, out, 120)
    return out
