"""WhatsApp Business Platform (Cloud API).

Qué SÍ permite (documentación oficial de Meta, verificada dic-2026):
- Recibir por webhook los mensajes que las personas envían/reenvían al número de empresa (1:1).
- Groups API: recibir mensajes de grupos CREADOS por el número de empresa vía API (requiere cuenta oficial OBA;
  los participantes entran solo por enlace de invitación).
Qué NO permite: leer grupos existentes creados por otras personas. No se implementa scraping ni sesiones
de WhatsApp Web (viola los términos de WhatsApp)."""
import hashlib
import hmac
from datetime import datetime, timezone
from typing import Iterator, NamedTuple


class WaMessage(NamedTuple):
    source_kind: str      # "group" | "number"
    external_id: str      # group_id o phone_number_id
    message_id: str
    sender: str | None
    text: str | None
    sent_at: datetime
    lat: float | None
    lon: float | None


def verify_signature(app_secret: str | None, body: bytes, header: str | None) -> bool:
    """Valida X-Hub-Signature-256 = sha256=HMAC(app_secret, body)."""
    if not app_secret:
        return False
    if not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(app_secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header.split("=", 1)[1])


def parse(payload: dict) -> Iterator[WaMessage]:
    for entry in payload.get("entry", []):
        for change in entry.get("changes", []):
            value = change.get("value", {})
            phone_id = value.get("metadata", {}).get("phone_number_id", "")
            for m in value.get("messages", []) or []:
                mtype = m.get("type")
                text = lat = lon = None
                if mtype == "text":
                    text = m.get("text", {}).get("body")
                elif mtype in ("image", "video", "document"):
                    text = m.get(mtype, {}).get("caption")  # solo el pie de foto; el archivo no se descarga
                elif mtype == "location":
                    loc = m.get("location", {})
                    lat, lon = loc.get("latitude"), loc.get("longitude")
                    text = " ".join(filter(None, [loc.get("name"), loc.get("address")]))
                else:
                    continue
                if not text and lat is None:
                    continue
                ts = datetime.fromtimestamp(int(m.get("timestamp", "0")), tz=timezone.utc)
                group = m.get("group_id")
                yield WaMessage("group" if group else "number", group or phone_id, m.get("id", ""),
                                m.get("from"), text, ts, lat, lon)
