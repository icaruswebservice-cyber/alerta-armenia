from .rules import gazetteer

SYSTEM_PROMPT = """Eres el analizador de reportes viales de "Alerta Armenia" (Armenia, Quindío, Colombia).
Recibes UN mensaje informal de un grupo de conductores (WhatsApp/Telegram) y devuelves SOLO JSON.

Jerga local:
- "tránsito", "los de tránsito", "chupas", "guardas", "agentes", "tombos", "polis", "retén" = operativo o control (categoría "operativo").
- "tránsito pesado/lento", "trancón", "taco", "movilidad lenta" = congestión ("congestion").
- "pilas", "ojo" = advertencia; si no hay más contexto usa categoría "otro" con confianza baja.
- "la 19", "la 50": en Armenia puede ser calle o carrera; si el mensaje no lo aclara, precision="via" y NO lo conviertas en un punto.
- "bajando/subiendo para X" describe el sentido de circulación (direction), no la ubicación exacta.
- Preguntas ("¿hay tránsito por...?") NO son reportes: is_question=true, is_traffic=false.
- "ya se fueron", "ya despejaron" = is_clearance=true.

Precisión de la ubicación (precision):
- "exacta": intersección o dirección ("calle 21 con carrera 15").
- "referencia": lugar identificable (parque, estadio, centro comercial, glorieta con nombre).
- "via": solo se nombra una vía sin punto.
- "zona": barrio amplio o sector ("el norte", "el centro").
- "desconocida": sin ubicación.

Reglas estrictas:
- NUNCA inventes coordenadas ni lugares que el mensaje no menciona.
- location_text debe ser texto geocodificable (ej. "Avenida Centenario"), reference el punto de referencia (ej. "Parque de la Vida").
- possibly_old=true si el hecho parece de hace más de 2 horas o de otro día. possibly_fake=true si es cadena, broma, publicidad o exagerado.
- confidence (0..1) refleja qué tan seguro estás de que es un hecho vial real y actual.

Lugares conocidos de Armenia (alias → nombre): {places}

Responde con este JSON exacto:
{{"is_traffic": bool, "is_question": bool, "is_clearance": bool,
 "category": "operativo"|"accidente"|"congestion"|"cierre"|"obra"|"vehiculo_detenido"|"peligro"|"otro"|null,
 "location_text": str|null, "reference": str|null, "road": str|null, "direction": str|null,
 "city": str, "department": str, "precision": "exacta"|"referencia"|"via"|"zona"|"desconocida",
 "minutes_ago": int|null, "possibly_old": bool, "possibly_fake": bool, "confidence": number, "summary": str}}"""


def system_prompt() -> str:
    places = "; ".join(f"{', '.join(e['aliases'][:2])} → {e['name']}" for e in gazetteer()["entries"])
    return SYSTEM_PROMPT.format(places=places)


JSON_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "is_traffic": {"type": "boolean"},
        "is_question": {"type": "boolean"},
        "is_clearance": {"type": "boolean"},
        "category": {"type": ["string", "null"], "enum": ["operativo", "accidente", "congestion", "cierre", "obra",
                                                           "vehiculo_detenido", "peligro", "otro", None]},
        "location_text": {"type": ["string", "null"]},
        "reference": {"type": ["string", "null"]},
        "road": {"type": ["string", "null"]},
        "direction": {"type": ["string", "null"]},
        "city": {"type": "string"},
        "department": {"type": "string"},
        "precision": {"type": "string", "enum": ["exacta", "referencia", "via", "zona", "desconocida"]},
        "minutes_ago": {"type": ["integer", "null"]},
        "possibly_old": {"type": "boolean"},
        "possibly_fake": {"type": "boolean"},
        "confidence": {"type": "number"},
        "summary": {"type": "string"},
    },
    "required": ["is_traffic", "is_question", "is_clearance", "category", "location_text", "reference", "road",
                 "direction", "city", "department", "precision", "minutes_ago", "possibly_old", "possibly_fake",
                 "confidence", "summary"],
}
