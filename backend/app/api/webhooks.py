"""Entradas de mensajes desde fuentes externas. Todas validan autenticidad antes de aceptar datos."""
import hmac
import json
import logging

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..integrations import telegram, whatsapp
from ..models import Source
from ..ratelimit import client_ip, enforce
from ..schemas import GenericWebhookIn
from ..security import hash_token
from ..services.ingestion import enqueue, get_or_register_source

router = APIRouter(prefix="/webhooks", tags=["webhooks"])
log = logging.getLogger(__name__)


@router.get("/whatsapp")
def whatsapp_verify(mode: str = Query(alias="hub.mode"), token: str = Query(alias="hub.verify_token"),
                    challenge: str = Query(alias="hub.challenge")):
    """Verificación del webhook en el panel de Meta (App → WhatsApp → Configuración)."""
    expected = get_settings().whatsapp_verify_token
    if mode == "subscribe" and expected and hmac.compare_digest(token, expected):
        return Response(content=challenge, media_type="text/plain")
    raise HTTPException(403, "Token de verificación inválido")


@router.post("/whatsapp")
async def whatsapp_receive(request: Request, db: Session = Depends(get_db),
                           x_hub_signature_256: str | None = Header(None)):
    body = await request.body()
    if not whatsapp.verify_signature(get_settings().whatsapp_app_secret, body, x_hub_signature_256):
        raise HTTPException(401, "Firma inválida")
    payload = json.loads(body or b"{}")
    accepted = 0
    for m in whatsapp.parse(payload):
        src = get_or_register_source(db, "whatsapp", m.external_id,
                                     name=f"WhatsApp {'grupo' if m.source_kind == 'group' else 'número'} "
                                          f"…{m.external_id[-6:]} (nueva)")
        if enqueue(db, src, text=m.text, external_message_id=m.message_id, sender=m.sender, sent_at=m.sent_at,
                   lat=m.lat, lon=m.lon):
            accepted += 1
    return {"ok": True, "accepted": accepted}  # Meta exige 200 rápido; el procesamiento es asíncrono


def _source_with_token(db: Session, source_id: str, token: str | None, type_: str) -> Source:
    src = db.get(Source, source_id)
    if not src or src.type != type_ or not src.token_hash or not token \
            or not hmac.compare_digest(src.token_hash, hash_token(token)):
        raise HTTPException(401, "Fuente o token inválido")
    return src


@router.post("/telegram/{source_id}")
async def telegram_receive(source_id: str, request: Request, db: Session = Depends(get_db),
                           x_telegram_bot_api_secret_token: str | None = Header(None)):
    """Una fuente 'telegram' = un bot. Cada chat/grupo en el que esté el bot se registra como sub-fuente."""
    bot_src = _source_with_token(db, source_id, x_telegram_bot_api_secret_token, "telegram")
    if not bot_src.active:
        return {"ok": True, "accepted": 0}
    m = telegram.parse(await request.json())
    if not m:
        return {"ok": True, "accepted": 0}
    src = bot_src if bot_src.external_id in (None, m.chat_id) else get_or_register_source(
        db, "telegram", m.chat_id, name=f"Telegram: {m.chat_title or m.chat_id} (nueva)")
    if src is bot_src and not bot_src.external_id:
        bot_src.external_id = m.chat_id
    msg = enqueue(db, src, text=m.text, external_message_id=m.message_id, sender=m.sender, sent_at=m.sent_at,
                  lat=m.lat, lon=m.lon)
    return {"ok": True, "accepted": 1 if msg else 0}


@router.post("/generic/{source_id}")
def generic_receive(source_id: str, body: GenericWebhookIn, request: Request, db: Session = Depends(get_db),
                    authorization: str | None = Header(None)):
    """Webhook genérico para integradores (Zapier, n8n, un proveedor autorizado de WhatsApp, etc.).
    Autenticación: `Authorization: Bearer <token de la fuente>`."""
    enforce(f"generic:{client_ip(request)}", 600, 60)
    token = authorization.split(" ", 1)[1] if authorization and authorization.lower().startswith("bearer ") else None
    src = _source_with_token(db, source_id, token, "webhook")
    if not src.active:
        raise HTTPException(409, "Fuente desactivada")
    msg = enqueue(db, src, text=body.text, external_message_id=body.external_id, sender=body.sender,
                  sent_at=body.sent_at, lat=body.lat, lon=body.lon)
    return {"ok": True, "accepted": 1 if msg else 0, "message_id": msg.id if msg else None}
