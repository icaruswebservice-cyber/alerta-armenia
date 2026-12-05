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


# ---------------------------------------------------------------- Navegación paso a paso
NAV_FIELDS = ",".join([
    "routes.distanceMeters", "routes.duration", "routes.staticDuration", "routes.polyline.encodedPolyline",
    "routes.description", "routes.warnings",
    "routes.legs.steps.distanceMeters", "routes.legs.steps.staticDuration",
    "routes.legs.steps.polyline.encodedPolyline", "routes.legs.steps.startLocation",
    "routes.legs.steps.endLocation", "routes.legs.steps.navigationInstructions",
])


def decode_polyline(encoded: str) -> list[tuple[float, float]]:
    """Algoritmo estándar de polilínea codificada de Google → [(lat, lon), ...]."""
    pts, idx, lat, lon = [], 0, 0, 0
    while idx < len(encoded):
        for which in (0, 1):
            shift = result = 0
            while True:
                b = ord(encoded[idx]) - 63
                idx += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if result & 1 else result >> 1
            if which == 0:
                lat += delta
            else:
                lon += delta
        pts.append((lat / 1e5, lon / 1e5))
    return pts


def _secs(v: str | None) -> int:
    return int(float((v or "0s").rstrip("s") or 0))


def _ll(loc: dict | None) -> dict | None:
    ll = (loc or {}).get("latLng")
    return {"lat": ll.get("latitude"), "lon": ll.get("longitude")} if ll else None


def compute_route(o_lat: float, o_lon: float, d_lat: float, d_lon: float, heading: float | None = None) -> dict:
    """Ruta en carro con indicaciones paso a paso (Google Routes API, computeRoutes)."""
    s = get_settings()
    if not s.google_maps_api_key:
        return {"available": False, "reason": "GOOGLE_MAPS_API_KEY no configurada en el servidor"}
    origin: dict = {"location": {"latLng": {"latitude": o_lat, "longitude": o_lon}}}
    if heading is not None and s.routes_traffic_aware:
        origin["location"]["heading"] = int(heading) % 360  # evita rutas que obligan a dar la vuelta
    body = {
        "origin": origin,
        "destination": {"location": {"latLng": {"latitude": d_lat, "longitude": d_lon}}},
        "travelMode": "DRIVE",
        "routingPreference": "TRAFFIC_AWARE" if s.routes_traffic_aware else "TRAFFIC_UNAWARE",
        "computeAlternativeRoutes": False,
        "languageCode": "es-419",
        "regionCode": "CO",
        "units": "METRIC",
    }
    try:
        r = httpx.post(URL, json=body, timeout=12, headers={"X-Goog-Api-Key": s.google_maps_api_key,
                                                             "X-Goog-FieldMask": NAV_FIELDS})
        r.raise_for_status()
        routes = r.json().get("routes") or []
    except Exception as e:
        log.warning("Routes API (navegación) falló: %s", e)
        return {"available": False, "reason": f"Routes API: {str(e)[:160]}"}
    if not routes:
        return {"available": True, "found": False, "reason": "No hay ruta en carro hasta ese punto"}
    rt = routes[0]
    steps = []
    for leg in rt.get("legs", []):
        for st in leg.get("steps", []):
            ni = st.get("navigationInstructions") or {}
            steps.append({
                "instruction": ni.get("instructions") or "Continúa",
                "maneuver": ni.get("maneuver") or "STRAIGHT",
                "distance_m": st.get("distanceMeters", 0),
                "duration_s": _secs(st.get("staticDuration")),
                "start": _ll(st.get("startLocation")),
                "end": _ll(st.get("endLocation")),
                "polyline": (st.get("polyline") or {}).get("encodedPolyline"),
            })
    return {
        "available": True, "found": True,
        "distance_m": rt.get("distanceMeters", 0),
        "duration_s": _secs(rt.get("duration")),
        "duration_no_traffic_s": _secs(rt.get("staticDuration")),
        "traffic_aware": s.routes_traffic_aware,
        "summary": rt.get("description"),
        "warnings": rt.get("warnings", []),
        "polyline": (rt.get("polyline") or {}).get("encodedPolyline"),
        "steps": steps,
    }
