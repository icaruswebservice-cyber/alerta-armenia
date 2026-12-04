"""Límite de solicitudes por ventana deslizante. Usa Redis si está configurado (multi-réplica),
o memoria del proceso en desarrollo."""
import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request, status

from .config import get_settings

_lock = threading.Lock()
_mem: dict[str, deque] = defaultdict(deque)
_redis = None


def _get_redis():
    global _redis
    url = get_settings().redis_url
    if not url:
        return None
    if _redis is None:
        import redis

        _redis = redis.Redis.from_url(url)
    return _redis


def hit(key: str, limit: int, window_seconds: int) -> bool:
    """Registra un intento. Devuelve False si se superó el límite."""
    now = time.time()
    r = _get_redis()
    if r is not None:
        try:
            k = f"rl:{key}"
            pipe = r.pipeline()
            pipe.zremrangebyscore(k, 0, now - window_seconds)
            pipe.zcard(k)
            pipe.zadd(k, {f"{now}": now})
            pipe.expire(k, window_seconds)
            _, count, _, _ = pipe.execute()
            return count < limit
        except Exception:  # Redis caído: se degrada a memoria en vez de bloquear el servicio
            pass
    with _lock:
        q = _mem[key]
        while q and q[0] < now - window_seconds:
            q.popleft()
        if len(q) >= limit:
            return False
        q.append(now)
        return True


def enforce(key: str, limit: int, window_seconds: int, msg: str = "Demasiadas solicitudes, intenta más tarde"):
    if not hit(key, limit, window_seconds):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, msg)


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "unknown")


def reset_memory():
    with _lock:
        _mem.clear()
