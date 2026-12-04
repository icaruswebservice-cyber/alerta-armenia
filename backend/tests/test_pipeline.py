"""Fase 3: recepción → IA → geocodificación → validación → incidentes. Coordenadas de prueba sintéticas
dentro del bbox de la ciudad (solo para pruebas; nunca se muestran como datos reales)."""
import hashlib
import hmac
import json
from datetime import timedelta

import httpx
import respx
from sqlalchemy import select

from app.config import get_settings
from app.models import InboundMessage, Incident, Source, utcnow
from app.services.ingestion import enqueue, process_pending
from app.services.validation import expire_due, latlon

P = (4.5400, -75.6700)  # punto sintético de prueba dentro del bbox


def src(db, name="Grupo prueba", type_="webhook", ext=None, rel=0.6):
    s = Source(name=name, type=type_, external_id=ext or name, active=True, reliability=rel)
    db.add(s)
    db.commit()
    return s


def offset(lat, lon, north_m=0.0, east_m=0.0):
    return lat + north_m / 111_320, lon + east_m / 111_000


def test_shared_location_creates_located_incident(db):
    s = src(db)
    enqueue(db, s, text="accidente aquí, moto y carro", external_message_id="1", sender="573001", sent_at=None,
            lat=P[0], lon=P[1])
    assert process_pending(db) == 1
    inc = db.scalar(select(Incident))
    assert inc.category == "accidente" and inc.status == "activo" and inc.precision == "exacta"
    assert latlon(inc.location) == P


def test_uncertain_location_not_geocoded(db):
    s = src(db)
    enqueue(db, s, text="Pilas por la 19", external_message_id="1", sender="a", sent_at=None)
    enqueue(db, s, text="Hay tránsito por el centro", external_message_id="2", sender="b", sent_at=None)
    process_pending(db)
    incs = list(db.scalars(select(Incident)))
    assert incs and all(i.location is None and i.status == "pendiente_revision" for i in incs)
    msgs = list(db.scalars(select(InboundMessage)))
    assert {m.status for m in msgs} <= {"uncertain", "discarded"}


@respx.mock
def test_reference_geocoded_with_google(db, monkeypatch):
    monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "gk")
    get_settings.cache_clear()
    try:
        route = respx.get("https://maps.googleapis.com/maps/api/geocode/json").mock(return_value=httpx.Response(
            200, json={"status": "OK", "results": [{"types": ["park", "point_of_interest"],
                                                    "formatted_address": "Parque (prueba)",
                                                    "geometry": {"location": {"lat": P[0], "lng": P[1]}}}]}))
        s = src(db)
        enqueue(db, s, text="Muchachos, tránsito por la avenida Centenario, cerca del parque de la vida",
                external_message_id="1", sender="x", sent_at=None)
        process_pending(db)
        inc = db.scalar(select(Incident))
        assert inc.status == "activo" and inc.category == "operativo" and inc.precision == "referencia"
        assert inc.reference == "Parque de la Vida" and inc.road == "Avenida Centenario"
        assert "Parque de la Vida" in route.calls[0].request.url.params["address"]
    finally:
        monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "")
        get_settings.cache_clear()


@respx.mock
def test_geocoder_rejects_city_level_and_out_of_bbox(db, monkeypatch):
    monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "gk")
    get_settings.cache_clear()
    try:
        respx.get("https://maps.googleapis.com/maps/api/geocode/json").mock(return_value=httpx.Response(
            200, json={"status": "OK", "results": [
                {"types": ["locality", "political"], "geometry": {"location": {"lat": P[0], "lng": P[1]}}},
                {"types": ["route"], "geometry": {"location": {"lat": 6.25, "lng": -75.56}}}]}))
        s = src(db)
        enqueue(db, s, text="choque en la calle 21 con carrera 15", external_message_id="1", sender="x", sent_at=None)
        process_pending(db)
        inc = db.scalar(select(Incident))
        assert inc.location is None and inc.status == "pendiente_revision"  # no se inventa un punto
    finally:
        monkeypatch.setenv("GOOGLE_MAPS_API_KEY", "")
        get_settings.cache_clear()


def test_five_sources_same_event_grouped_and_confirmed(db):
    sources = [src(db, f"Grupo {i}") for i in range(5)]
    for i, s in enumerate(sources):
        lat, lon = offset(*P, north_m=40 * i, east_m=-25 * i)  # todos a <300 m
        enqueue(db, s, text="retén de tránsito aquí", external_message_id=f"m{i}", sender=f"57300{i}",
                sent_at=None, lat=lat, lon=lon)
    process_pending(db)
    incs = list(db.scalars(select(Incident)))
    assert len(incs) == 1
    inc = incs[0]
    assert inc.source_count == 5 and inc.report_count == 5 and inc.status == "confirmado"
    assert inc.confidence > 0.9


def test_same_sender_in_two_groups_counts_once(db):
    a, b = src(db, "A"), src(db, "B")
    enqueue(db, a, text="accidente aquí", external_message_id="1", sender="573009", sent_at=None, lat=P[0], lon=P[1])
    enqueue(db, b, text="accidente aquí", external_message_id="1", sender="573009", sent_at=None, lat=P[0], lon=P[1])
    process_pending(db)
    inc = db.scalar(select(Incident))
    assert inc.report_count == 2 and inc.source_count == 1


def test_far_or_different_category_not_merged(db):
    s = src(db)
    far = offset(*P, north_m=2000)
    enqueue(db, s, text="accidente aquí", external_message_id="1", sender="a", sent_at=None, lat=P[0], lon=P[1])
    enqueue(db, s, text="accidente aquí", external_message_id="2", sender="b", sent_at=None, lat=far[0], lon=far[1])
    enqueue(db, s, text="hay obras aquí", external_message_id="3", sender="c", sent_at=None, lat=P[0], lon=P[1])
    process_pending(db)
    assert len(list(db.scalars(select(Incident)))) == 3


def test_duplicate_message_id_ignored(db):
    s = src(db)
    assert enqueue(db, s, text="accidente", external_message_id="dup", sender="a", sent_at=None)
    assert enqueue(db, s, text="accidente", external_message_id="dup", sender="a", sent_at=None) is None


def test_discards_questions_old_and_noise(db):
    s = src(db)
    for i, t in enumerate(["¿hay tránsito por la bolivar?", "ayer hubo un choque en la calle 21 con carrera 15",
                           "buenos días", "jajaja"]):
        enqueue(db, s, text=t, external_message_id=str(i), sender="a", sent_at=None, lat=P[0], lon=P[1])
    process_pending(db)
    assert not list(db.scalars(select(Incident)))
    assert {m.status for m in db.scalars(select(InboundMessage))} == {"discarded"}


def test_expiry_and_possibly_active(db):
    s = src(db)
    enqueue(db, s, text="retén aquí", external_message_id="1", sender="a", sent_at=None, lat=P[0], lon=P[1])
    process_pending(db)
    inc = db.scalar(select(Incident))
    expire_due(db, utcnow() + timedelta(minutes=60))  # operativo: 90 min de vida, 60 % = 54 min
    db.refresh(inc)
    assert inc.status == "posiblemente_activo"
    expire_due(db, utcnow() + timedelta(minutes=95))
    db.refresh(inc)
    assert inc.status == "vencido"


def test_clearance_message_closes_incident(db):
    s = src(db)
    enqueue(db, s, text="tránsito en la avenida bolivar", external_message_id="1", sender="a", sent_at=None)
    process_pending(db)
    inc = db.scalar(select(Incident))
    assert inc.road == "Avenida Bolívar"
    enqueue(db, s, text="ya se fueron los de tránsito de la bolivar", external_message_id="2", sender="b",
            sent_at=None)
    enqueue(db, s, text="ya se fueron los de la bolivar", external_message_id="3", sender="c", sent_at=None)
    process_pending(db)
    db.refresh(inc)
    assert inc.negations == 2 and inc.status == "vencido"


def test_inactive_source_text_not_stored(db):
    s = Source(name="nueva", type="whatsapp", external_id="g1", active=False)
    db.add(s)
    db.commit()
    assert enqueue(db, s, text="accidente", external_message_id="1", sender="a", sent_at=None) is None
    assert not list(db.scalars(select(InboundMessage)))
    assert s.last_message_at is not None


# ------------------------------------------------------------------ webhooks
def _wa_payload(group_id=None, text="accidente en la calle 21 con carrera 15", lat=None):
    msg = {"from": "573001112233", "id": "wamid.1", "timestamp": "1764800000", "type": "text", "text": {"body": text}}
    if lat:
        msg = {"from": "573001112233", "id": "wamid.2", "timestamp": "1764800000", "type": "location",
               "location": {"latitude": lat[0], "longitude": lat[1], "name": "accidente"}}
    if group_id:
        msg["group_id"] = group_id
    return {"object": "whatsapp_business_account", "entry": [{"id": "1", "changes": [{"field": "messages", "value": {
        "messaging_product": "whatsapp", "metadata": {"phone_number_id": "PNID123"}, "messages": [msg]}}]}]}


def _sign(body: bytes) -> str:
    return "sha256=" + hmac.new(b"test-app-secret", body, hashlib.sha256).hexdigest()


def test_whatsapp_verify(client):
    r = client.get("/webhooks/whatsapp", params={"hub.mode": "subscribe", "hub.verify_token": "verify-me",
                                                 "hub.challenge": "42"})
    assert r.status_code == 200 and r.text == "42"
    r = client.get("/webhooks/whatsapp", params={"hub.mode": "subscribe", "hub.verify_token": "no",
                                                 "hub.challenge": "42"})
    assert r.status_code == 403


def test_whatsapp_rejects_bad_signature(client):
    body = json.dumps(_wa_payload()).encode()
    r = client.post("/webhooks/whatsapp", content=body, headers={"X-Hub-Signature-256": "sha256=bad"})
    assert r.status_code == 401


def test_whatsapp_group_registers_pending_source_then_processes(client, db, admin_headers):
    body = json.dumps(_wa_payload(group_id="GRP1")).encode()
    r = client.post("/webhooks/whatsapp", content=body, headers={"X-Hub-Signature-256": _sign(body),
                                                                 "Content-Type": "application/json"})
    assert r.status_code == 200 and r.json()["accepted"] == 0
    s = db.scalar(select(Source).where(Source.external_id == "GRP1"))
    assert s and not s.active
    r = client.patch(f"/admin/sources/{s.id}", json={"active": True, "name": "Taxistas Armenia"},
                     headers=admin_headers)
    assert r.status_code == 200
    body = json.dumps(_wa_payload(group_id="GRP1", lat=P)).encode()
    r = client.post("/webhooks/whatsapp", content=body, headers={"X-Hub-Signature-256": _sign(body),
                                                                 "Content-Type": "application/json"})
    assert r.json()["accepted"] == 1
    process_pending(db)
    m = db.scalar(select(InboundMessage))
    assert m.sender_pseudonym and "573001112233" not in m.sender_pseudonym  # número seudonimizado
    assert db.scalar(select(Incident)).category == "accidente"


def test_generic_and_telegram_webhooks(client, db, admin_headers):
    r = client.post("/admin/sources", json={"name": "n8n", "type": "webhook"}, headers=admin_headers)
    sid, token = r.json()["id"], r.json()["webhook_token"]
    assert token
    assert client.post(f"/webhooks/generic/{sid}", json={"text": "x"},
                       headers={"Authorization": "Bearer malo"}).status_code == 401
    r = client.post(f"/webhooks/generic/{sid}", json={"text": "obra en la calle 10", "external_id": "e1"},
                    headers={"Authorization": f"Bearer {token}"})
    assert r.json()["accepted"] == 1

    r = client.post("/admin/sources", json={"name": "Bot TG", "type": "telegram"}, headers=admin_headers)
    tid, ttoken = r.json()["id"], r.json()["webhook_token"]
    upd = {"update_id": 1, "message": {"message_id": 5, "date": 1764800000, "chat": {"id": -100, "title": "Motos"},
                                       "from": {"id": 77}, "text": "accidente en la avenida bolivar"}}
    assert client.post(f"/webhooks/telegram/{tid}", json=upd).status_code == 401
    r = client.post(f"/webhooks/telegram/{tid}", json=upd, headers={"X-Telegram-Bot-Api-Secret-Token": ttoken})
    assert r.json()["accepted"] == 1
    assert process_pending(db) == 2
