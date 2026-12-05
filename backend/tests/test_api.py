from app.config import get_settings
from tests.conftest import register

P = (4.5400, -75.6700)  # punto sintético de prueba


def test_register_requires_privacy_consent(client):
    r = client.post("/auth/register", json={"email": "a@b.co", "password": "12345678", "display_name": "A",
                                            "accept_privacy": False})
    assert r.status_code in (400, 422)


def test_login_and_me(client, user_headers):
    r = client.get("/auth/me", headers=user_headers)
    assert r.status_code == 200 and r.json()["role"] == "user"
    assert client.post("/auth/login", json={"email": "u1@test.co", "password": "mala-clave"}).status_code == 401


def test_report_flow_nearby_and_votes(client, user_headers):
    r = client.post("/reports", json={"category": "accidente", "lat": P[0], "lon": P[1], "description": "moto"},
                    headers=user_headers)
    assert r.status_code == 201, r.text
    inc = r.json()["incident"]
    assert inc["status"] == "activo" and inc["origins"] == ["app"]

    near = client.get("/incidents", params={"lat": P[0] + 0.009, "lon": P[1], "radius_m": 3000}).json()
    assert len(near) == 1 and 900 < near[0]["distance_m"] < 1100
    assert client.get("/incidents", params={"lat": P[0] + 0.05, "lon": P[1], "radius_m": 3000}).json() == []

    other = register(client, "u2@test.co")
    r = client.post(f"/incidents/{inc['id']}/vote", json={"kind": "sigue_activo"}, headers=other)
    assert r.json()["confirmations"] == 1
    # cambiar el voto no duplica
    r = client.post(f"/incidents/{inc['id']}/vote", json={"kind": "ya_no_esta"}, headers=other)
    assert r.json()["confirmations"] == 0 and r.json()["negations"] == 1
    third = register(client, "u3@test.co")
    r = client.post(f"/incidents/{inc['id']}/vote", json={"kind": "ya_no_esta"}, headers=third)
    assert r.json()["status"] == "vencido"


def test_report_requires_auth_and_coverage(client, user_headers):
    assert client.post("/reports", json={"category": "accidente", "lat": P[0], "lon": P[1]}).status_code == 401
    r = client.post("/reports", json={"category": "accidente", "lat": 6.25, "lon": -75.56}, headers=user_headers)
    assert r.status_code == 422


def test_report_rate_limit(client, user_headers, monkeypatch):
    monkeypatch.setenv("REPORTS_PER_USER_PER_HOUR", "2")
    get_settings.cache_clear()
    try:
        cats = ["accidente", "obra", "peligro"]
        codes = [client.post("/reports", json={"category": c, "lat": P[0], "lon": P[1]},
                             headers=user_headers).status_code for c in cats]
        assert codes == [201, 201, 429]
    finally:
        monkeypatch.delenv("REPORTS_PER_USER_PER_HOUR")
        get_settings.cache_clear()


def test_admin_requires_role(client, user_headers, admin_headers):
    assert client.get("/admin/stats", headers=user_headers).status_code == 403
    r = client.get("/admin/stats", headers=admin_headers)
    assert r.status_code == 200 and r.json()["users_total"] == 2


def test_admin_moderation_and_users(client, user_headers, admin_headers):
    inc = client.post("/reports", json={"category": "peligro", "lat": P[0], "lon": P[1]},
                      headers=user_headers).json()["incident"]
    r = client.patch(f"/admin/incidents/{inc['id']}", json={"status": "confirmado"}, headers=admin_headers)
    assert r.json()["status"] == "confirmado"
    hist = client.get(f"/admin/incidents/{inc['id']}/history", headers=admin_headers).json()
    assert len(hist["reports"]) == 1 and hist["audit"][0]["action"] == "incident.update"
    assert client.delete(f"/admin/incidents/{inc['id']}", headers=admin_headers).status_code == 204
    me = client.get("/auth/me", headers=user_headers).json()
    assert me["reputation"] < 0.5  # reporte falso baja reputación
    users = client.get("/admin/users", headers=admin_headers).json()
    uid = next(u["id"] for u in users if u["email"] == "u1@test.co")
    client.patch(f"/admin/users/{uid}", json={"blocked": True}, headers=admin_headers)
    assert client.get("/auth/me", headers=user_headers).status_code == 403


def test_manual_message_and_messages_list(client, db, admin_headers):
    from app.services.ingestion import process_pending

    r = client.post("/admin/messages/manual", json={"text": "retén de tránsito", "lat": P[0], "lon": P[1]},
                    headers=admin_headers)
    assert r.status_code == 202
    process_pending(db)
    msgs = client.get("/admin/messages", headers=admin_headers).json()
    assert msgs[0]["status"] == "report" and msgs[0]["ai_output"]["category"] == "operativo"
    srcs = client.get("/admin/sources", headers=admin_headers).json()
    assert srcs[0]["reports_count"] == 1 and srcs[0]["connection_status"] == "activa"


def test_uncertain_incident_needs_location_to_be_approved(client, db, admin_headers):
    from app.services.ingestion import process_pending

    client.post("/admin/messages/manual", json={"text": "accidente por la 50"}, headers=admin_headers)
    process_pending(db)
    assert client.get("/incidents").json() == []
    inc = client.get("/admin/incidents", params={"status": "pendiente_revision"}, headers=admin_headers).json()[0]
    r = client.patch(f"/admin/incidents/{inc['id']}", json={"status": "activo"}, headers=admin_headers)
    assert r.json()["status"] == "pendiente_revision"  # sin punto no se activa
    r = client.patch(f"/admin/incidents/{inc['id']}", json={"status": "activo", "lat": P[0], "lon": P[1]},
                     headers=admin_headers)
    assert r.json()["status"] == "activo"
    assert len(client.get("/incidents").json()) == 1


def test_delete_account(client, user_headers):
    client.post("/reports", json={"category": "obra", "lat": P[0], "lon": P[1]}, headers=user_headers)
    assert client.delete("/auth/me", headers=user_headers).status_code == 204
    assert client.get("/auth/me", headers=user_headers).status_code == 401


def test_public_config_and_route_without_key(client, user_headers):
    cfg = client.get("/geo/config").json()
    assert cfg["city"]["slug"] == "armenia" and cfg["route_distance"] is False
    r = client.get("/geo/route-distance", params={"o_lat": P[0], "o_lon": P[1], "d_lat": P[0] + .01, "d_lon": P[1]},
                   headers=user_headers)
    assert r.json()["available"] is False
    assert "google_maps_browser_key" in cfg


def test_geo_works_without_account(client):
    # Iniciar sesión es opcional: ver el mapa, buscar y medir distancia por vía no exigen cuenta.
    r = client.get("/geo/route-distance", params={"o_lat": P[0], "o_lon": P[1], "d_lat": P[0] + .01, "d_lon": P[1]})
    assert r.status_code == 200 and r.json()["available"] is False
    assert client.get("/incidents", params={"lat": P[0], "lon": P[1]}).status_code == 200
    # Reportar y votar sí exigen cuenta
    assert client.post("/reports", json={"category": "obra", "lat": P[0], "lon": P[1]}).status_code == 401


def test_websocket_receives_events(client, user_headers):
    with client.websocket_connect("/ws/incidents") as ws:
        client.post("/reports", json={"category": "cierre", "lat": P[0], "lon": P[1]}, headers=user_headers)
        evt = ws.receive_json()
        assert evt["event"] == "incident.created" and evt["data"]["category"] == "cierre"
