import json

import httpx
import respx

from app.config import get_settings
from app.services import ai
from app.services.ai.llm_providers import GeminiAnalyzer, OpenAIAnalyzer

SAMPLE = {"is_traffic": True, "is_question": False, "is_clearance": False, "category": "operativo",
          "location_text": "Avenida Centenario", "reference": "Parque de la Vida", "road": "Avenida Centenario",
          "direction": None, "city": "Armenia", "department": "Quindío", "precision": "referencia",
          "minutes_ago": None, "possibly_old": False, "possibly_fake": False, "confidence": 0.82,
          "summary": "Operativo de tránsito en la Avenida Centenario"}


@respx.mock
def test_openai_structured_output(monkeypatch):
    monkeypatch.setenv("AI_PRICE_INPUT_PER_M", "1")
    monkeypatch.setenv("AI_PRICE_OUTPUT_PER_M", "2")
    route = respx.post("https://api.openai.com/v1/chat/completions").mock(return_value=httpx.Response(200, json={
        "choices": [{"message": {"content": json.dumps(SAMPLE)}}],
        "usage": {"prompt_tokens": 1000, "completion_tokens": 100}}))
    e, u = OpenAIAnalyzer("k", "gpt-5-mini").analyze("tránsito por la centenario cerca del parque de la vida")
    assert e.category == "operativo" and e.reference == "Parque de la Vida"
    body = json.loads(route.calls[0].request.content)
    assert body["response_format"]["type"] == "json_schema"
    assert route.calls[0].request.headers["authorization"] == "Bearer k"
    assert u.cost_usd == round(1000 / 1e6 * 1 + 100 / 1e6 * 2, 6)


@respx.mock
def test_gemini_structured_output():
    route = respx.post(url__regex=r"https://generativelanguage\.googleapis\.com/v1beta/models/.+:generateContent").mock(
        return_value=httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": json.dumps(SAMPLE)}]}}],
                                               "usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 5}}))
    e, u = GeminiAnalyzer("g", "gemini-3.5-flash-lite").analyze("x")
    assert e.precision == "referencia"
    assert route.calls[0].request.headers["x-goog-api-key"] == "g"
    assert u.input_tokens == 10


@respx.mock
def test_fallback_to_rules_when_llm_fails(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "k")
    get_settings.cache_clear()
    try:
        respx.post("https://api.openai.com/v1/chat/completions").mock(return_value=httpx.Response(500))
        e, u, err = ai.analyze("accidente en la calle 21 con carrera 15")
        assert u.provider == "rules" and err and e.category == "accidente"
    finally:
        monkeypatch.setenv("AI_PROVIDER", "rules")
        get_settings.cache_clear()


def test_prefilter_skips_llm(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "k")
    get_settings.cache_clear()
    try:
        with respx.mock(assert_all_called=False) as m:
            r = m.post("https://api.openai.com/v1/chat/completions")
            e, u, _ = ai.analyze("jajaja")
            assert not r.called and not e.is_traffic
    finally:
        monkeypatch.setenv("AI_PROVIDER", "rules")
        get_settings.cache_clear()
