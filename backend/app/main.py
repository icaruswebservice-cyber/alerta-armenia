import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .api import admin, auth, geo, incidents, news, reports, webhooks, ws
from .config import get_settings
from .db import SessionLocal, init_db
from .realtime import hub
from .seed import seed

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("api")


async def _embedded_worker():
    from .worker import run_once

    last: dict = {}
    while True:
        try:
            await asyncio.to_thread(run_once, last)
        except Exception:
            log.exception("worker embebido")
        await asyncio.sleep(get_settings().worker_interval_seconds)


@asynccontextmanager
async def lifespan(app: FastAPI):
    s = get_settings()
    if s.app_env == "production" and "CAMBIAR" in (s.jwt_secret + s.pseudonym_secret):
        raise RuntimeError("Configure JWT_SECRET y PSEUDONYM_SECRET antes de ejecutar en producción")
    init_db()
    with SessionLocal() as db:
        seed(db)
    hub.loop = asyncio.get_running_loop()
    tasks = [asyncio.create_task(hub.listen_redis())]
    if s.run_worker_in_api:
        tasks.append(asyncio.create_task(_embedded_worker()))
    yield
    for t in tasks:
        t.cancel()


app = FastAPI(title="Alerta Armenia API", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=get_settings().cors_list, allow_credentials=True,
                   allow_methods=["*"], allow_headers=["*"])
for r in (auth.router, incidents.router, reports.router, geo.router, news.router, webhooks.router, admin.router,
          ws.router):
    app.include_router(r)
media = Path(__file__).resolve().parents[1] / "media"
media.mkdir(exist_ok=True)
app.mount("/media", StaticFiles(directory=media), name="media")


@app.get("/health")
def health():
    return {"ok": True}
