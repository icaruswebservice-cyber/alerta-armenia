"""Analizador por reglas: entiende jerga colombiana y referencias de Armenia sin llamar a ninguna API.

Se usa (1) como proveedor principal si no hay clave de IA, (2) como respaldo si la IA falla y
(3) para enriquecer la salida de la IA con el diccionario local (gazetteer)."""
import json
import re
import unicodedata
from functools import lru_cache
from pathlib import Path

from .base import Extraction, Usage

DATA = Path(__file__).resolve().parents[2] / "data" / "gazetteer_armenia.json"


def norm(text: str) -> str:
    t = unicodedata.normalize("NFD", text.lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    t = re.sub(r"[^\w\s#?¿\-]", " ", t)
    return re.sub(r"\s+", " ", t).strip()


# Orden importa: las reglas más específicas primero. Patrones sobre texto normalizado (sin tildes).
CATEGORY_PATTERNS: list[tuple[str, list[str]]] = [
    ("congestion", [r"\btransito (pesado|lento|lenta|denso|trancado)", r"\btrancon", r"\btaco\b", r"\bcongesti",
                    r"movilidad (lenta|pesada|complicada)", r"\bembotell", r"no se mueve", r"\brepresad",
                    r"\btrafico (pesado|lento)", r"\bmuy lento\b", r"\bpaso lento\b", r"\bpesadisimo\b"]),
    ("accidente", [r"\baccidente", r"\bchoque", r"\bchocar(on)?\b", r"\bestrell", r"\bvolc(o|ado|amiento)",
                   r"\batropell", r"\bse cayo (un|una) mot", r"\bmotociclista (herido|caido)", r"\bherid[oa]s?\b",
                   r"\bcolision"]),
    ("cierre", [r"\bcerrad[ao]\b", r"\bcierre\b", r"\bcerraron\b", r"\bbloque(ad[oa]|o|aron)\b", r"no hay paso",
                r"paso restringido", r"\bmanifestaci", r"\bprotesta", r"\bparo\b", r"\bdesvio\b"]),
    ("obra", [r"\bobras?\b", r"trabajos en la via", r"\breparcheo", r"\bpavimenta", r"\bmaquinaria\b",
              r"\barreglando la via"]),
    ("vehiculo_detenido", [r"\bvarad[oa]s?\b", r"\bpinchad[oa]\b", r"carro detenido", r"bus detenido",
                           r"detenid[oa] en la via", r"\bse vara?o\b"]),
    ("peligro", [r"\bhueco", r"\bderrumbe", r"\baceite\b", r"arbol caido", r"\binundaci", r"\bpiso mojado",
                 r"animal(es)? en la via", r"semaforo(s)? (danado|apagado|malo)", r"\bsin semaforo", r"\bdeslizamiento",
                 r"\bpeligro\b", r"\bcuidado con\b"]),
    ("operativo", [r"\btransito\b", r"\breten\b", r"\bpolicia", r"\bpolis\b", r"\btombos?\b", r"\bchupas?\b",
                   r"\boperativo", r"\bcontrol(es)?\b", r"\bagentes?\b", r"\bguardas?\b", r"\balcoholimetr",
                   r"\bpidiendo papeles", r"\bcomparend", r"\bgrua", r"\bpatrulla", r"\bmovilidad\b"]),
]

CLEARANCE = [r"\bya (se fueron|se fue|no esta|no hay|quitaron|levantaron|despejaron|pasaron|abrieron)",
             r"\bya (esta|quedo) (libre|despejad)", r"\bdespejad[oa]\b", r"\bya habilitaron"]
OLD = [r"\bayer\b", r"\bantier\b", r"hace (\d+|un par de|varias) (horas|dias)", r"\besta manana\b"]
QUESTION_START = [r"^¿", r"^(alguien sabe|saben|sera que|como esta|como estara|hay algo|que paso)\b"]
FILLER_ONLY = re.compile(r"^((ja)+j?|(je)+|(ji)+|ok|gracias|buenas|buenos dias|buenas noches|listo|dale|si|no|amen)\W*$")

ORDINAL_ROAD = re.compile(
    r"\b(calle|cll|cl|carrera|cra|kra|kr|cr|avenida|av)\.?\s*(\d{1,3}\s?[a-z]?)(\s*(norte|sur|bis))?\b"
)
INTERSECTION = re.compile(
    r"\b(calle|cll|cl|carrera|cra|kra|kr|cr)\.?\s*(\d{1,3}\s?[a-z]?)\s*(con|#|x|y)\s*(calle|cll|cl|carrera|cra|kra|kr|cr)?\.?\s*(\d{1,3}\s?[a-z]?)\b"
)
LA_NUMBER = re.compile(r"\b(por|en|de|sobre|bajando|subiendo|a)\s+la\s+(\d{1,3})\b")
MINUTES_AGO = re.compile(r"hace\s+(\d+|un|una|media)\s*(min|minutos|hora|horas|h)\b")

ROAD_WORD = {"calle": "Calle", "cll": "Calle", "cl": "Calle", "carrera": "Carrera", "cra": "Carrera", "kra": "Carrera",
             "kr": "Carrera", "cr": "Carrera", "avenida": "Avenida", "av": "Avenida"}


@lru_cache
def gazetteer() -> dict:
    data = json.loads(DATA.read_text(encoding="utf-8"))
    compiled = []
    for e in data["entries"]:
        pats = [re.compile(r"\b" + re.escape(norm(a)) + r"\b") for a in e["aliases"]]
        compiled.append((e, pats))
    data["_compiled"] = compiled
    return data


def _match_any(patterns: list[str], text: str) -> bool:
    return any(re.search(p, text) for p in patterns)


def detect_category(t: str) -> tuple[str | None, int]:
    for cat, pats in CATEGORY_PATTERNS:
        hits = sum(1 for p in pats if re.search(p, t))
        if hits:
            return cat, hits
    return None, 0


def _minutes_ago(t: str) -> int | None:
    m = MINUTES_AGO.search(t)
    if not m:
        return None
    n, unit = m.group(1), m.group(2)
    val = {"un": 1, "una": 1, "media": 0.5}.get(n)
    val = float(n) if val is None else val
    if unit.startswith("h"):
        val *= 60
    elif n == "media":
        val = 30
    return int(val)


def extract_location(t: str) -> dict:
    """Devuelve location_text, reference, road, direction, precision. Nunca coordenadas."""
    out: dict = {"location_text": None, "reference": None, "road": None, "direction": None, "precision": "desconocida"}

    m = INTERSECTION.search(t)
    if m:
        a = ROAD_WORD[m.group(1)]
        b_word = m.group(4)
        b = ROAD_WORD[b_word] if b_word else ("Carrera" if a == "Calle" else "Calle")
        n1, n2 = m.group(2).replace(" ", "").upper(), m.group(5).replace(" ", "").upper()
        out.update(location_text=f"{a} {n1} con {b} {n2}", road=f"{a} {n1}", precision="exacta")
    else:
        m = ORDINAL_ROAD.search(t)
        if m:
            road = f"{ROAD_WORD[m.group(1)]} {m.group(2).replace(' ', '').upper()}"
            if m.group(4):
                road += f" {m.group(4).capitalize()}"
            out.update(location_text=road, road=road, precision="via")

    g = gazetteer()
    found_ref = found_via = found_zone = None
    for entry, pats in g["_compiled"]:
        if any(p.search(t) for p in pats):
            k = entry["kind"]
            if k == "referencia" and not found_ref:
                found_ref = entry
            elif k in ("via", "via_intermunicipal") and not found_via:
                found_via = entry
            elif k == "zona" and not found_zone:
                found_zone = entry

    if found_via and out["precision"] != "exacta":
        cross = re.search(r"\b(con|#|x)\s*(calle|cll|cl|carrera|cra|kra|kr|cr)\.?\s*(\d{1,3}\s?[a-z]?)\b", t)
        if cross:
            other = f"{ROAD_WORD[cross.group(2)]} {cross.group(3).replace(' ', '').upper()}"
            out.update(road=found_via["name"], location_text=f"{found_via['name']} con {other}", precision="exacta")
        elif not out["road"]:
            out.update(road=found_via["name"], location_text=found_via["name"], precision="via")
    if found_ref:
        # "Avenida Centenario cerca del Parque de la Vida" → punto de referencia geocodificable
        if found_via and found_via["kind"] == "via_intermunicipal" and found_ref["name"].startswith("Aeropuerto"):
            pass  # "bajando para el aeropuerto" es sentido/vía, no el punto del aeropuerto
        else:
            out["reference"] = found_ref["name"]
            if out["precision"] != "exacta":
                out["precision"] = "referencia"
                if not out["location_text"]:
                    out["location_text"] = found_ref["name"]
    if found_zone and out["precision"] == "desconocida":
        out.update(location_text=found_zone["name"], precision="zona")

    if not out["road"] and out["precision"] in ("desconocida", "zona"):
        lm = LA_NUMBER.search(t)
        if lm:
            # "por la 19": en Armenia puede ser calle o carrera → vía ambigua, nunca un punto
            out.update(location_text=f"Calle o Carrera {lm.group(2)} (ambiguo)", road=f"la {lm.group(2)}",
                       precision="via")

    dm = re.search(r"\b(bajando|subiendo|saliendo|entrando|llegando)\s+(para|hacia|a|al|por)\s+([\w\s]{3,40})", t)
    if dm:
        out["direction"] = dm.group(0).strip()
    return out


def gazetteer_query(name: str | None) -> str | None:
    """Texto de búsqueda para el geocodificador a partir del nombre canónico."""
    if not name:
        return None
    for entry, _ in gazetteer()["_compiled"]:
        if entry["name"] == name:
            return entry["query"]
    return None


class RulesAnalyzer:
    name = "rules"

    def analyze(self, text: str) -> tuple[Extraction, Usage]:
        t = norm(text)
        usage = Usage(provider=self.name)
        if not t or FILLER_ONLY.match(t) or len(t) < 4:
            return Extraction(is_traffic=False, confidence=0.9, summary="Mensaje sin contenido vial"), usage

        is_q = text.strip().endswith("?") or _match_any(QUESTION_START, t)
        cat, hits = detect_category(t)
        loc = extract_location(t)
        if cat is None and loc["precision"] != "desconocida" and re.search(r"\b(pilas|ojo|cuidado|atentos)\b", t):
            # "Pilas por la 19": advertencia genérica, típicamente un control; se marca 'otro' con baja confianza
            cat, hits = "otro", 0
        clearance = _match_any(CLEARANCE, t)
        mins = _minutes_ago(t)
        old = _match_any(OLD, t) or (mins is not None and mins > 120)

        is_traffic = cat is not None and not is_q
        conf = 0.0
        if is_traffic:
            conf = 0.45 + min(hits, 3) * 0.08 if hits else 0.35
            conf += {"exacta": 0.15, "referencia": 0.12, "via": 0.05}.get(loc["precision"], 0)
            if old:
                conf -= 0.25
            conf = max(0.05, min(conf, 0.9))
        summary = None
        if is_traffic:
            summary = f"{cat} en {loc['location_text'] or 'ubicación no identificada'}"
        return (
            Extraction(
                is_traffic=is_traffic or (clearance and loc["precision"] != "desconocida"),
                is_question=is_q,
                is_clearance=clearance,
                category=cat,
                minutes_ago=mins,
                possibly_old=old,
                confidence=round(conf if is_traffic else 0.6, 2),
                summary=summary,
                **loc,
            ),
            usage,
        )
