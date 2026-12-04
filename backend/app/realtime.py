"""Difusión en tiempo real de cambios de incidentes a los clientes WebSocket.

En un solo proceso basta la lista en memoria. Con varias réplicas (o el worker separado) los eventos
viajan por Redis pub/sub en el canal `incidents`."""
import asyncio
import json
import logging

from fastapi import WebSocket

from .config import get_settings

log = logging.getLogger(__name__)
CHANNEL = "incidents"


class Hub:
    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()
        self.loop: asyncio.AbstractEventLoop | None = None

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.clients.add(ws)

    def disconnect(self, ws: WebSocket):
        self.clients.discard(ws)

    async def _send_local(self, payload: str):
        dead = []
        for ws in list(self.clients):
            try:
                await ws.send_text(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)

    async def listen_redis(self):
        url = get_settings().redis_url
        if not url:
            return
        import redis.asyncio as aioredis

        while True:
            try:
                r = aioredis.Redis.from_url(url)
                ps = r.pubsub()
                await ps.subscribe(CHANNEL)
                async for msg in ps.listen():
                    if msg.get("type") == "message":
                        data = msg["data"]
                        await self._send_local(data.decode() if isinstance(data, bytes) else data)
            except asyncio.CancelledError:
                raise
            except Exception as e:  # reconexión
                log.warning("Redis pub/sub desconectado: %s", e)
                await asyncio.sleep(3)


hub = Hub()


def publish(event: str, data: dict) -> None:
    """Publica un evento desde código síncrono (API o worker)."""
    payload = json.dumps({"event": event, "data": data}, default=str)
    url = get_settings().redis_url
    if url:
        try:
            import redis

            redis.Redis.from_url(url).publish(CHANNEL, payload)
            return
        except Exception as e:
            log.warning("No se pudo publicar en Redis: %s", e)
    if hub.loop and hub.clients:
        asyncio.run_coroutine_threadsafe(hub._send_local(payload), hub.loop)
