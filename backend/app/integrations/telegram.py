"""Telegram Bot API. El bot debe estar en el grupo y tener el 'modo privacidad' desactivado
(BotFather → /setprivacy → Disable) o ser administrador, para recibir todos los mensajes del grupo.
El webhook se registra con setWebhook usando secret_token; Telegram lo envía en
X-Telegram-Bot-Api-Secret-Token."""
from datetime import datetime, timezone
from typing import NamedTuple

import httpx


class TgMessage(NamedTuple):
    chat_id: str
    chat_title: str | None
    message_id: str
    sender: str | None
    text: str | None
    sent_at: datetime
    lat: float | None
    lon: float | None


def parse(update: dict) -> TgMessage | None:
    m = update.get("message") or update.get("channel_post") or update.get("edited_message")
    if not m:
        return None
    text = m.get("text") or m.get("caption")
    lat = lon = None
    if "location" in m:
        lat, lon = m["location"].get("latitude"), m["location"].get("longitude")
    if not text and lat is None:
        return None
    chat = m.get("chat", {})
    sender = str(m.get("from", {}).get("id")) if m.get("from") else None
    return TgMessage(str(chat.get("id")), chat.get("title"), str(m.get("message_id")), sender, text,
                     datetime.fromtimestamp(m.get("date", 0), tz=timezone.utc), lat, lon)


def set_webhook(bot_token: str, url: str, secret: str) -> dict:
    r = httpx.post(f"https://api.telegram.org/bot{bot_token}/setWebhook",
                   json={"url": url, "secret_token": secret, "allowed_updates": ["message", "channel_post"]},
                   timeout=15)
    return r.json()
