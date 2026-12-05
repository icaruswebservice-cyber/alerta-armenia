"""Noticias RSS de tránsito y navegación paso a paso. Los titulares y rutas son de prueba (no reales)."""
from datetime import timedelta
from email.utils import format_datetime

import httpx
import respx
from sqlalchemy import select

from app.config import get_settings
from app.integrations import news
from app.models import Incident, InboundMessage, NewsItem, Source, utcnow
from app.services import routing
from app.services.ingestion import process_pending
from app.worker import poll_news

FEED_URL = "https://medio.example.org/feed/"


def rss(items):
    body = "".join(
        f"<item><title>{t}</title><link>https://medio.example.org/{i}</link><guid>g{i}</guid>"
        f"<pubDate>{format_datetime(d)}</pubDate><description><![CDATA[<p>{s}</p>]]></description></item>"
        for i, (t, s, d) in enumerate(items))
    return f'<?xml version="1.0"?><rss version="2.0"><channel><title>Medio</title>{body}</channel></rss>'.encode()


def test_parse_and_filter():
    now = utcnow()
    entries = news.parse(rss([
        ("Accidente en la avenida Bolívar con calle 21 de Armenia", "Un choque entre moto y carro.", now),
        ("Feria del café 2026 con orquestas", "Programación cultural en Armenia.", now),
        ("Derrumbe en la vía La Línea", "Paso restringido.", now),
    ]))
    assert len(entries) == 3 and entries[0].summary == "Un choque entre moto y carro."
    assert [news.is_traffic(e) for e in entries] == [True, False, True]


def test_parse_rejects_entity_bombs():
    bomb = b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><rss><channel><item><title>&b;</title></item></channel></rss>'
    try:
        news.parse(bomb)
        assert False, "defusedxml debía rechazar entidades"
    except Exception as e:
        assert "Entities" in type(e).__name__ or "DTD" in type(e).__name__ or "forbidden" in str(e).lower()


@respx.mock
def test_poll_news_creates_items_and_messages(db, monkeypatch):
    monkeypatch.setenv("NEWS_FEEDS", f"Medio de prueba|{FEED_URL}")
    get_settings.cache_clear()
    try:
        now = utcnow()
        respx.get(FEED_URL).mock(return_value=httpx.Response(200, content=rss([
            ("Choque en la avenida Bolívar con calle 21 en Armenia", "Precaución en la zona.", now - timedelta(minutes=20)),
            ("Cierre en la carrera 19 de Armenia por obras", "Desde ayer.", now - timedelta(days=2)),
            ("Concierto en el parque", "Evento cultural en Armenia.", now),
        ])))
        assert poll_news(db) == 2           # 2 titulares viales (el concierto no)
        assert poll_news(db) == 0           # idempotente por URL
        src = db.scalar(select(Source).where(Source.type == "noticias"))
        assert src.active and src.reliability == 0.5
        items = list(db.scalars(select(NewsItem).order_by(NewsItem.published_at)))
        assert items[0].message_id is None  # nota vieja: solo se lista, no genera alerta
        assert items[1].message_id is not None
        assert db.scalar(select(InboundMessage).where(InboundMessage.id == items[1].message_id)).text.startswith("Choque")
        process_pending(db)
        msg = db.get(InboundMessage, items[1].message_id)
        assert msg.status in ("report", "uncertain", "discarded")
    finally:
        monkeypatch.delenv("NEWS_FEEDS")
        get_settings.cache_clear()


def test_news_endpoint(client, db):
    s = Source(name="Medio X", type="noticias", external_id="https://x.example.org/feed", active=True)
    db.add(s)
    db.commit()
    db.add(NewsItem(source_id=s.id, url="https://x.example.org/a", title="Accidente en Armenia",
                    published_at=utcnow() - timedelta(hours=1)))
    db.commit()
    r = client.get("/news").json()
    assert r[0]["source"] == "Medio X" and r[0]["url"] == "https://x.example.org/a" and r[0]["analysis"] == "antigua"


def test_decode_polyline():
    # Ejemplo oficial de la documentación de Google
    assert routing.decode_polyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@") == [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]


def test_route_without_key(client):
    r = client.get("/geo/route", params={"o_lat": 4.53, "o_lon": -75.68, "d_lat": 4.54, "d_lon": -75.67}).json()
    assert r["available"] is False and r["incidents_on_route"] == []


@respx.mock
def test_route_with_steps_and_incident_on_route(client, user_headers, monkeypatch):
    monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "gk")
    get_settings.cache_clear()
    try:
        # Ruta sintética recta hacia el norte; un reporte sobre la vía y otro a 500 m
        a, b = (4.5300, -75.6800), (4.5400, -75.6800)
        enc = _encode([a, b])
        client.post("/reports", json={"category": "accidente", "lat": 4.5350, "lon": -75.6800}, headers=user_headers)
        client.post("/reports", json={"category": "obra", "lat": 4.5350, "lon": -75.6750}, headers=user_headers)
        route = respx.post(routing.URL).mock(return_value=httpx.Response(200, json={"routes": [{
            "distanceMeters": 1112, "duration": "180s", "staticDuration": "150s",
            "polyline": {"encodedPolyline": enc},
            "legs": [{"steps": [
                {"distanceMeters": 1112, "staticDuration": "150s", "polyline": {"encodedPolyline": enc},
                 "startLocation": {"latLng": {"latitude": a[0], "longitude": a[1]}},
                 "endLocation": {"latLng": {"latitude": b[0], "longitude": b[1]}},
                 "navigationInstructions": {"maneuver": "DEPART", "instructions": "Dirígete al norte"}},
            ]}]}]}))
        r = client.get("/geo/route", params={"o_lat": a[0], "o_lon": a[1], "d_lat": b[0], "d_lon": b[1], "heading": 5}).json()
        sent = route.calls[0].request
        assert b"TRAFFIC_AWARE" in sent.content and "navigationInstructions" in sent.headers["X-Goog-FieldMask"]
        assert r["found"] and r["duration_s"] == 180 and r["steps"][0]["instruction"] == "Dirígete al norte"
        cats = [i["category"] for i in r["incidents_on_route"]]
        assert cats == ["accidente"] and 450 < r["incidents_on_route"][0]["along_m"] < 650
    finally:
        monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "")
        get_settings.cache_clear()


def _encode(pts):
    out, plat, plon = [], 0, 0
    for lat, lon in pts:
        for v, prev in ((round(lat * 1e5), plat), (round(lon * 1e5), plon)):
            d = v - prev
            d = ~(d << 1) if d < 0 else d << 1
            while d >= 0x20:
                out.append(chr((0x20 | (d & 0x1F)) + 63))
                d >>= 5
            out.append(chr(d + 63))
        plat, plon = round(lat * 1e5), round(lon * 1e5)
    return "".join(out)
