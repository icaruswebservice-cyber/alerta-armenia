"""Proveedores LLM vía REST (sin SDK, para controlar timeouts y costos).

Precios: se calculan con AI_PRICE_INPUT_PER_M / AI_PRICE_OUTPUT_PER_M (USD por millón de tokens),
configurables porque cambian con frecuencia. Verifíquelos en la página de precios del proveedor."""
import json
import os

import httpx

from .base import Extraction, Usage
from .prompt import JSON_SCHEMA, system_prompt

TIMEOUT = httpx.Timeout(30.0, connect=10.0)


def _cost(inp: int, out: int) -> float:
    pin = float(os.getenv("AI_PRICE_INPUT_PER_M", "0") or 0)
    pout = float(os.getenv("AI_PRICE_OUTPUT_PER_M", "0") or 0)
    return round(inp / 1e6 * pin + out / 1e6 * pout, 6)


class OpenAIAnalyzer:
    name = "openai"
    URL = "https://api.openai.com/v1/chat/completions"

    def __init__(self, api_key: str, model: str):
        self.api_key, self.model = api_key, model

    def analyze(self, text: str) -> tuple[Extraction, Usage]:
        body = {
            "model": self.model,
            "messages": [{"role": "system", "content": system_prompt()}, {"role": "user", "content": text[:2000]}],
            "response_format": {"type": "json_schema",
                                "json_schema": {"name": "reporte_vial", "strict": True, "schema": JSON_SCHEMA}},
        }
        r = httpx.post(self.URL, json=body, headers={"Authorization": f"Bearer {self.api_key}"}, timeout=TIMEOUT)
        r.raise_for_status()
        data = r.json()
        content = data["choices"][0]["message"]["content"]
        u = data.get("usage", {})
        inp, out = u.get("prompt_tokens", 0), u.get("completion_tokens", 0)
        return Extraction.model_validate(json.loads(content)), Usage(
            provider=f"openai:{self.model}", input_tokens=inp, output_tokens=out, cost_usd=_cost(inp, out))


class GeminiAnalyzer:
    name = "gemini"

    def __init__(self, api_key: str, model: str):
        self.api_key, self.model = api_key, model

    def analyze(self, text: str) -> tuple[Extraction, Usage]:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent"
        body = {
            "systemInstruction": {"parts": [{"text": system_prompt()}]},
            "contents": [{"role": "user", "parts": [{"text": text[:2000]}]}],
            "generationConfig": {"responseMimeType": "application/json"},
        }
        r = httpx.post(url, json=body, headers={"x-goog-api-key": self.api_key}, timeout=TIMEOUT)
        r.raise_for_status()
        data = r.json()
        content = data["candidates"][0]["content"]["parts"][0]["text"]
        u = data.get("usageMetadata", {})
        inp, out = u.get("promptTokenCount", 0), u.get("candidatesTokenCount", 0)
        return Extraction.model_validate(json.loads(content)), Usage(
            provider=f"gemini:{self.model}", input_tokens=inp, output_tokens=out, cost_usd=_cost(inp, out))
