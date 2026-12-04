import threading
import time
from typing import Any

_lock = threading.Lock()
_store: dict[str, tuple[float, Any]] = {}


def get(key: str):
    with _lock:
        v = _store.get(key)
        if not v:
            return None
        if v[0] < time.time():
            _store.pop(key, None)
            return None
        return v[1]


def set(key: str, value: Any, ttl: int):  # noqa: A001
    with _lock:
        if len(_store) > 20000:
            _store.clear()
        _store[key] = (time.time() + ttl, value)
