"""Fábrica del analizador. Estrategia híbrida:
1. Prefiltro por reglas: descarta saludos/ruido sin gastar API.
2. LLM configurado (OpenAI o Gemini) para la extracción.
3. Si el LLM falla → respaldo con reglas (queda registrado en el mensaje).
4. La salida del LLM se enriquece con el diccionario local cuando omite la vía."""
import logging

from ...config import get_settings
from .base import Extraction, Usage
from .llm_providers import GeminiAnalyzer, OpenAIAnalyzer
from .rules import FILLER_ONLY, RulesAnalyzer, norm

log = logging.getLogger(__name__)


def get_llm():
    s = get_settings()
    if s.ai_provider == "openai" and s.openai_api_key:
        return OpenAIAnalyzer(s.openai_api_key, s.openai_model)
    if s.ai_provider == "gemini" and s.gemini_api_key:
        return GeminiAnalyzer(s.gemini_api_key, s.gemini_model)
    return None


def analyze(text: str) -> tuple[Extraction, Usage, str | None]:
    """Devuelve (extracción, uso, error_del_llm)."""
    rules = RulesAnalyzer()
    t = norm(text or "")
    if not t or len(t) < 4 or FILLER_ONLY.match(t):
        e, u = rules.analyze(text or "")
        return e, u, None
    llm = get_llm()
    if llm is not None and get_settings().ai_prefilter:
        pre, u0 = rules.analyze(text)
        if not pre.is_traffic and not pre.is_question and pre.precision == "desconocida" and not pre.category:
            # Sin vocabulario vial ni lugar reconocible: no se gasta una llamada de IA
            return pre, u0, None
    if llm is None:
        e, u = rules.analyze(text)
        return e, u, None
    try:
        e, u = llm.analyze(text)
    except Exception as exc:  # red, cuota, JSON inválido
        log.warning("LLM falló, usando reglas: %s", exc)
        e, u = rules.analyze(text)
        return e, u, f"{type(exc).__name__}: {str(exc)[:200]}"
    # Enriquecimiento: si el LLM no dio vía pero el diccionario sí la reconoce
    r, _ = rules.analyze(text)
    if not e.road and r.road:
        e.road = r.road
    if e.precision == "desconocida" and r.precision != "desconocida":
        e.precision, e.location_text, e.reference = r.precision, r.location_text, r.reference
    return e, u, None


__all__ = ["Extraction", "Usage", "analyze"]
