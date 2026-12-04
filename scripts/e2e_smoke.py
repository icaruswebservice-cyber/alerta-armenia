"""Prueba de humo de extremo a extremo contra un backend en ejecución (API + worker).

Simula: un grupo de WhatsApp nuevo (webhook firmado) → aprobación de la fuente en el panel → mensajes →
IA → agrupación → consulta de la app → votos → estadísticas. Usa coordenadas SINTÉTICAS de prueba y al final
marca como rechazados todos los incidentes creados, para no dejar datos ficticios visibles.

Uso:  python scripts/e2e_smoke.py  (variables: API_URL, ADMIN_EMAIL, ADMIN_PASSWORD, WHATSAPP_APP_SECRET)"""
import hashlib
import hmac
import json
import os
import sys
import time
import uuid

import httpx

API = os.getenv("API_URL", "http://localhost:8000")
SECRET = os.environ["WHATSAPP_APP_SECRET"].encode()
c = httpx.Client(base_url=API, timeout=20)
ok = 0


def check(cond, msg):
    global ok
    print(("  ✓ " if cond else "  ✗ ") + msg)
    if not cond:
        sys.exit(1)
    ok += 1


def wa(group, sender, text=None, loc=None):
    mid = f"wamid.{uuid.uuid4().hex[:12]}"
    m = {"from": sender, "id": mid, "timestamp": str(int(time.time())), "group_id": group}
    if loc:
        m.update(type="location", location={"latitude": loc[0], "longitude": loc[1], "name": text})
    else:
        m.update(type="text", text={"body": text})
    body = json.dumps({"object": "whatsapp_business_account", "entry": [{"id": "x", "changes": [{"field": "messages",
            "value": {"messaging_product": "whatsapp", "metadata": {"phone_number_id": "E2E"}, "messages": [m]}}]}]}).encode()
    sig = "sha256=" + hmac.new(SECRET, body, hashlib.sha256).hexdigest()
    return c.post("/webhooks/whatsapp", content=body, headers={"X-Hub-Signature-256": sig, "Content-Type": "application/json"})


def wait_queue(admin, timeout=20):
    t0 = time.time()
    while time.time() - t0 < timeout:
        busy = [m for m in c.get("/admin/messages", headers=admin).json() if m["status"] in ("pending", "processing")]
        if not busy:
            return True
        time.sleep(0.5)
    return False


print("1. Salud y autenticación")
check(c.get("/health").json()["ok"], "API responde")
r = c.post("/auth/login", json={"email": os.environ["ADMIN_EMAIL"], "password": os.environ["ADMIN_PASSWORD"]})
admin = {"Authorization": f"Bearer {r.json()['access_token']}"}
check(r.status_code == 200, "login de administrador")

print("2. Fuente nueva de WhatsApp (grupo)")
group = f"E2E-{uuid.uuid4().hex[:6]}"
check(wa(group, "573000000001", "hola grupo").status_code == 200, "webhook firmado aceptado")
check(wa(group, "573000000001", "x").status_code == 200, "segundo mensaje aceptado")
bad = c.post("/webhooks/whatsapp", content=b"{}", headers={"X-Hub-Signature-256": "sha256=00"})
check(bad.status_code == 401, "firma inválida rechazada")
src = next(s for s in c.get("/admin/sources", headers=admin).json() if s["external_id"] == group)
check(not src["active"], "grupo desconocido queda inactivo hasta aprobarlo")
c.patch(f"/admin/sources/{src['id']}", json={"active": True, "name": "PRUEBA E2E (borrar)"}, headers=admin)

print("3. Mensajes → IA → incidentes")
P = (4.5450, -75.6650)  # punto sintético
for i, sender in enumerate(["573000000011", "573000000012", "573000000013"]):
    wa(group, sender, "retén de tránsito aquí", loc=(P[0] + i * 0.0003, P[1]))
wa(group, "573000000014", "Accidente por la 50")
wa(group, "573000000016", "Pilas por la 19")
wa(group, "573000000015", "¿hay tránsito por la bolivar?")
check(wait_queue(admin), "el worker vació la cola")
msgs = c.get("/admin/messages", params={"source_id": src["id"]}, headers=admin).json()
by = {}
for m in msgs:
    by[m["status"]] = by.get(m["status"], 0) + 1
print("    estados:", by)
check(by.get("report") == 3 and by.get("uncertain") == 1 and by.get("discarded") == 2,
      "3 reportes ubicados, 1 con ubicación incierta y 2 descartados (pregunta y aviso vago)")

print("4. Lo que ve la app")
near = c.get("/incidents", params={"lat": P[0] - 0.009, "lon": P[1], "radius_m": 3000}).json()
mine = [i for i in near if abs(i["lat"] - P[0]) < 0.002]
check(len(mine) == 1, "los 3 reportes se agruparon en 1 incidente")
inc = mine[0]
check(inc["status"] == "confirmado" and inc["source_count"] == 3, f"confirmado por 3 fuentes (confianza {inc['confidence']})")
check(900 < inc["distance_m"] < 1100, f"distancia calculada {inc['distance_m']} m")

print("5. Usuarios: votos y reportes")
email = f"e2e-{uuid.uuid4().hex[:6]}@alertaarmenia.co"
u = c.post("/auth/register", json={"email": email, "password": "clave-e2e-123", "display_name": "E2E", "accept_privacy": True}).json()
uh = {"Authorization": f"Bearer {u['access_token']}"}
v = c.post(f"/incidents/{inc['id']}/vote", json={"kind": "sigue_activo"}, headers=uh).json()
check(v["confirmations"] == 1, "voto 'sigue activo' registrado")
r = c.post("/reports", json={"category": "obra", "lat": P[0] + 0.01, "lon": P[1]}, headers=uh)
check(r.status_code == 201, "reporte manual desde la app")
created = [inc["id"], r.json()["incident"]["id"]]

print("6. Panel")
st = c.get("/admin/stats", headers=admin).json()
check(st["incidents_live"] >= 2 and st["messages_30d"] >= 5, f"estadísticas: {st['incidents_live']} activos, {st['messages_30d']} mensajes")

if os.getenv("E2E_KEEP_DATA") == "1":
    print(f"\nOK: {ok} verificaciones (datos de prueba conservados por E2E_KEEP_DATA=1)")
    sys.exit(0)
print("7. Limpieza (los datos de prueba no quedan visibles)")
for iid in created + [i["id"] for i in c.get("/admin/incidents", params={"status": "pendiente_revision"}, headers=admin).json()]:
    c.delete(f"/admin/incidents/{iid}", headers=admin)
c.patch(f"/admin/sources/{src['id']}", json={"active": False}, headers=admin)
users = c.get("/admin/users", params={"q": email}, headers=admin).json()
for x in users:
    c.patch(f"/admin/users/{x['id']}", json={"blocked": True}, headers=admin)
check(not [i for i in c.get("/incidents").json() if i["id"] in created], "incidentes de prueba retirados")
print(f"\nOK: {ok} verificaciones")
