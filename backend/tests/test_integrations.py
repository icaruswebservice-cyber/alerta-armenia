import httpx
import respx
from sqlalchemy import select

from app.config import get_settings
from app.integrations import waze
from app.models import Incident, Source
from app.services import routing
from app.worker import poll_waze, purge

FEED = {"alerts": [
    {"uuid": "a1", "type": "ACCIDENT", "subtype": "ACCIDENT_MAJOR", "location": {"x": -75.67, "y": 4.54},
     "pubMillis": 1764800000000, "street": "Calle de prueba", "reliability": 8},
    {"uuid": "a2", "type": "HAZARD", "subtype": "HAZARD_ON_ROAD_CAR_STOPPED", "location": {"x": -75.66, "y": 4.55},
     "pubMillis": 1764800000000},
    {"uuid": "bad", "type": "JAM"},
]}


def test_waze_parse():
    alerts = waze.parse(FEED)
    assert [a.category for a in alerts] == ["accidente", "vehiculo_detenido"]
    assert alerts[0].confidence == 0.8


@respx.mock
def test_waze_poll_idempotent(db, monkeypatch):
    monkeypatch.setenv("WAZE_FEED_URL", "https://feed.example.org/waze.json")
    get_settings.cache_clear()
    try:
        respx.get("https://feed.example.org/waze.json").mock(return_value=httpx.Response(200, json=FEED))
        assert poll_waze(db) == 2
        assert poll_waze(db) == 0
        assert db.scalar(select(Source).where(Source.type == "waze")).reports_count == 2
        assert len(list(db.scalars(select(Incident)))) == 2
    finally:
        monkeypatch.delenv("WAZE_FEED_URL")
        get_settings.cache_clear()


@respx.mock
def test_route_distance_google(monkeypatch):
    monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "gk")
    get_settings.cache_clear()
    try:
        route = respx.post(routing.URL).mock(return_value=httpx.Response(
            200, json={"routes": [{"distanceMeters": 2380, "duration": "301s"}]}))
        out = routing.route_distance(4.53, -75.68, 4.54, -75.67)
        assert out == {"available": True, "distance_m": 2380, "duration_s": 301}
        assert route.calls[0].request.headers["x-goog-fieldmask"] == "routes.distanceMeters,routes.duration"
    finally:
        monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "")
        get_settings.cache_clear()


def test_purge_runs(db):
    assert set(purge(db)) == {"messages_purged", "reports_deleted", "incidents_deleted", "news_deleted"}
