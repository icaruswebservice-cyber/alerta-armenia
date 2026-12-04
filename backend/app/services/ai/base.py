from typing import Literal, Protocol

from pydantic import BaseModel, Field

Category = Literal["operativo", "accidente", "congestion", "cierre", "obra", "vehiculo_detenido", "peligro", "otro"]
Precision = Literal["exacta", "referencia", "via", "zona", "desconocida"]


class Extraction(BaseModel):
    """Salida estructurada del análisis de un mensaje. Igual para reglas, OpenAI y Gemini."""

    is_traffic: bool = Field(description="El mensaje informa un hecho vial actual")
    is_question: bool = False
    is_clearance: bool = Field(False, description="Informa que un hecho ya terminó: 'ya se fueron', 'ya despejaron'")
    category: Category | None = None
    location_text: str | None = Field(None, description="Vía o lugar principal, tal como se geocodificaría")
    reference: str | None = Field(None, description="Punto de referencia: 'cerca del Parque de la Vida'")
    road: str | None = None
    direction: str | None = Field(None, description="Sentido: 'bajando hacia el aeropuerto'")
    city: str = "Armenia"
    department: str = "Quindío"
    precision: Precision = "desconocida"
    minutes_ago: int | None = Field(None, description="Antigüedad declarada en el mensaje, si la hay")
    possibly_old: bool = False
    possibly_fake: bool = False
    confidence: float = Field(0.5, ge=0, le=1)
    summary: str | None = None


class Usage(BaseModel):
    provider: str
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0.0


class Analyzer(Protocol):
    name: str

    def analyze(self, text: str) -> tuple[Extraction, Usage]: ...
