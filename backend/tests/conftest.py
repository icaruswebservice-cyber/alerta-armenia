import os

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://alerta:alerta@localhost:5432/alerta_test")
os.environ["AI_PROVIDER"] = "rules"
os.environ["JWT_SECRET"] = "test-secret-de-al-menos-32-bytes-xxxxxxxx"
os.environ["GOOGLE_MAPS_API_KEY"] = ""
os.environ["NOMINATIM_ENABLED"] = "false"
os.environ["NEWS_FEEDS"] = ""
os.environ["REDIS_URL"] = ""
os.environ["WHATSAPP_APP_SECRET"] = "test-app-secret"
os.environ["WHATSAPP_VERIFY_TOKEN"] = "verify-me"
os.environ["INITIAL_ADMIN_EMAIL"] = "admin@test.co"
os.environ["INITIAL_ADMIN_PASSWORD"] = "admin-pass-123"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app import ratelimit  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.db import Base, SessionLocal, get_engine, init_db  # noqa: E402
from app.services import cache  # noqa: E402

get_settings.cache_clear()


@pytest.fixture(scope="session", autouse=True)
def _schema():
    engine = get_engine()
    from app import models  # noqa: F401

    with engine.begin() as c:
        c.execute(text("CREATE EXTENSION IF NOT EXISTS postgis"))
    Base.metadata.drop_all(engine)
    init_db()
    yield


@pytest.fixture(autouse=True)
def _clean():
    with get_engine().begin() as c:
        c.execute(text("TRUNCATE votes, reports, incidents, inbound_messages, sources, audit_log, users, cities "
                       "RESTART IDENTITY CASCADE"))
    ratelimit.reset_memory()
    cache._store.clear()
    from app.seed import seed

    with SessionLocal() as db:
        seed(db)
    yield


@pytest.fixture
def db():
    s = SessionLocal()
    yield s
    s.close()


@pytest.fixture
def client():
    from app.main import app

    with TestClient(app) as c:
        yield c


def register(client, email="u1@test.co", name="Conductor"):
    r = client.post("/auth/register", json={"email": email, "password": "clave-segura-1", "display_name": name,
                                            "accept_privacy": True})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def user_headers(client):
    return register(client)


@pytest.fixture
def admin_headers(client):
    r = client.post("/auth/login", json={"email": "admin@test.co", "password": "admin-pass-123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}
