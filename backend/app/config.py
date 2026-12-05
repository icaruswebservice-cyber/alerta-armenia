"""Configuración central. Todo valor sensible llega por variables de entorno (ver .env.example)."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: str = "development"
    database_url: str = "postgresql+psycopg://alerta:alerta@localhost:5432/alerta"
    redis_url: str | None = None
    cors_origins: str = "http://localhost:5173,app://panel"  # app://panel = app de escritorio

    # Seguridad
    jwt_secret: str = "CAMBIAR-EN-PRODUCCION"
    jwt_expire_minutes: int = 60 * 24 * 7
    pseudonym_secret: str = "CAMBIAR-EN-PRODUCCION"  # HMAC para seudonimizar remitentes
    initial_admin_email: str | None = None
    initial_admin_password: str | None = None

    # Límites anti-spam
    reports_per_user_per_hour: int = 10
    min_account_age_minutes_to_report: int = 0
    votes_per_user_per_hour: int = 60

    # Retención (Ley 1581/2012: conservar solo lo necesario)
    message_text_retention_days: int = 7
    incident_retention_days: int = 180

    # IA
    ai_provider: str = "rules"  # rules | openai | gemini
    openai_api_key: str | None = None
    openai_model: str = "gpt-5-mini"
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-3.5-flash-lite"
    ai_min_confidence: float = 0.45
    ai_prefilter: bool = True  # descarta sin IA mensajes sin vocabulario vial ni lugar reconocible

    # Google Maps Platform (solo servidor)
    google_maps_api_key: str | None = None
    google_maps_browser_key: str | None = None
    # Navegación: TRAFFIC_AWARE da tiempos con tráfico real pero se factura como "Compute Routes Pro".
    routes_traffic_aware: bool = True
    # Nominatim (OpenStreetMap) como respaldo gratuito. Política: máx. 1 req/s y User-Agent identificable.
    nominatim_enabled: bool = True
    nominatim_url: str = "https://nominatim.openstreetmap.org"
    nominatim_user_agent: str = "AlertaArmenia/0.1 (configure-un-contacto)"

    # WhatsApp Business Platform (Cloud API)
    whatsapp_verify_token: str | None = None
    whatsapp_app_secret: str | None = None
    whatsapp_access_token: str | None = None

    # Telegram
    telegram_bot_token: str | None = None

    # Waze Data Feed (requiere convenio Waze for Cities)
    waze_feed_url: str | None = None
    waze_poll_seconds: int = 120

    # Noticias de tránsito (RSS de medios). Formato: "Nombre|URL" separados por coma. Solo se leen titulares y
    # resúmenes públicos del feed, con enlace a la nota original; nada de scraping de páginas.
    news_feeds: str = "Crónica del Quindío|https://cronicadelquindio.com/feed/"
    news_poll_seconds: int = 600
    news_max_age_hours: int = 6  # una noticia más vieja no se convierte en alerta (sí se lista)
    news_retention_days: int = 7

    # Ciudad por defecto
    default_city_slug: str = "armenia"

    worker_interval_seconds: float = 3.0
    run_worker_in_api: bool = False

    @property
    def news_feed_list(self) -> list[tuple[str, str]]:
        out = []
        for part in self.news_feeds.split(","):
            if "|" in part:
                name, url = part.split("|", 1)
                if url.strip().startswith("https://"):
                    out.append((name.strip(), url.strip()))
        return out

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
