"""Lector del Waze Data Feed (programa Waze for Cities).

Acceso: solo entidades de gobierno u operadores viales pueden inscribirse (verificado dic-2026). El feed
(JSON GeoRSS, se actualiza cada 2 min) se obtiene en Partner Hub → Toolbox → Waze Data Feed.
Cuando la Secretaría de Tránsito (u otra entidad con convenio) comparta la URL, basta con WAZE_FEED_URL.
Atribución obligatoria: mostrar "Datos de Waze" en la app para incidentes con origen waze."""
from datetime import datetime, timezone
from typing import NamedTuple

import httpx

TYPE_MAP = {"ACCIDENT": "accidente", "JAM": "congestion", "ROAD_CLOSED": "cierre", "POLICE": "operativo",
            "HAZARD": "peligro", "WEATHERHAZARD": "peligro", "CONSTRUCTION": "obra"}
SUBTYPE_MAP = {"HAZARD_ON_ROAD_CAR_STOPPED": "vehiculo_detenido", "HAZARD_ON_SHOULDER_CAR_STOPPED": "vehiculo_detenido",
               "HAZARD_ON_ROAD_CONSTRUCTION": "obra", "ROAD_CLOSED_CONSTRUCTION": "obra"}


class WazeAlert(NamedTuple):
    uuid: str
    category: str
    lat: float
    lon: float
    street: str | None
    published: datetime
    confidence: float
    description: str | None


def parse(feed: dict) -> list[WazeAlert]:
    out = []
    for a in feed.get("alerts", []) or []:
        loc = a.get("location") or {}
        if "x" not in loc or "y" not in loc:
            continue
        cat = SUBTYPE_MAP.get(a.get("subtype") or "") or TYPE_MAP.get(a.get("type") or "", "otro")
        rel = a.get("reliability")  # 0..10 en el feed
        conf = 0.6 if rel is None else max(0.3, min(0.95, float(rel) / 10))
        out.append(WazeAlert(str(a.get("uuid")), cat, float(loc["y"]), float(loc["x"]), a.get("street"),
                             datetime.fromtimestamp(int(a.get("pubMillis", 0)) / 1000, tz=timezone.utc), conf,
                             a.get("reportDescription")))
    return out


def fetch(url: str) -> dict:
    r = httpx.get(url, timeout=20)
    r.raise_for_status()
    return r.json()
