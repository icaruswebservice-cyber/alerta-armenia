"""Noticias de tránsito desde feeds RSS públicos de medios locales.

- Solo se lee el feed RSS que el propio medio publica (titular, resumen y enlace); no se descargan ni
  copian las páginas de las notas.
- Un titular se considera de tránsito si menciona vocabulario vial Y un lugar de Armenia/Quindío.
- Las notas recientes pasan por la misma IA que los mensajes (ubicación con la misma regla: sin dirección
  concreta no hay alerta). Siempre se conserva el enlace para que el usuario lea la fuente original.
"""
import html
import re
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import NamedTuple

import httpx
from defusedxml import ElementTree as ET

MAX_BYTES = 3_000_000
UA = "AlertaArmenia/0.1 (lector RSS de noticias de transito)"

TRAFFIC = re.compile(
    r"\b(tr[aá]nsito|tr[aá]fico|movilidad|v[ií]as?|carretera|autopista|accidente|choque|colisi[oó]n|"
    r"volc[oó]|volcamiento|atropell|motociclista|cierre|cerrad[ao]|desv[ií]o|trancón|congesti[oó]n|"
    r"derrumbe|deslizamiento|pérdida de banca|paso restringido|paso a un carril|obras? en la v[ií]a|"
    r"ret[eé]n|operativo|pico y placa|reten|semaforizaci[oó]n|sem[aá]foro|puente|glorieta|peaje|"
    r"manifestaci[oó]n|bloqueo|plant[oó]n)\w*", re.I)
PLACE = re.compile(
    r"\b(armenia|quind[ií]o|calarc[aá]|circasia|montenegro|la tebaida|filandia|salento|quimbaya|"
    r"pijao|g[eé]nova|c[oó]rdoba|buenavista|av(enida)?\.? bol[ií]var|av(enida)?\.? centenario|"
    r"av(enida)?\.? 19|carrera \d+|calle \d+|la l[ií]nea|el ed[eé]n|club campestre|"
    r"glorieta|barrio|kil[oó]metro|km ?\d+)\b", re.I)


class NewsEntry(NamedTuple):
    guid: str
    title: str
    link: str
    summary: str
    published: datetime


_TAG = re.compile(r"<[^>]+>")


def clean(text: str | None, limit: int = 600) -> str:
    t = html.unescape(_TAG.sub(" ", text or ""))
    return re.sub(r"\s+", " ", t).strip()[:limit]


def _date(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        d = parsedate_to_datetime(s)
    except (TypeError, ValueError):
        try:
            d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except ValueError:
            return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def parse(xml: bytes) -> list[NewsEntry]:
    """RSS 2.0 y Atom. defusedxml bloquea entidades externas y expansiones maliciosas."""
    root = ET.fromstring(xml)
    out: list[NewsEntry] = []
    atom = "{http://www.w3.org/2005/Atom}"
    for it in root.iter("item"):
        link = (it.findtext("link") or "").strip()
        pub = _date(it.findtext("pubDate")) or _date(it.findtext("{http://purl.org/dc/elements/1.1/}date"))
        if not link.startswith("http") or not pub:
            continue
        out.append(NewsEntry((it.findtext("guid") or link).strip(), clean(it.findtext("title"), 300), link,
                             clean(it.findtext("description")), pub))
    for e in root.iter(f"{atom}entry"):
        le = e.find(f"{atom}link")
        link = le.get("href", "") if le is not None else ""
        pub = _date(e.findtext(f"{atom}published") or e.findtext(f"{atom}updated"))
        if not link.startswith("http") or not pub:
            continue
        out.append(NewsEntry((e.findtext(f"{atom}id") or link).strip(), clean(e.findtext(f"{atom}title"), 300), link,
                             clean(e.findtext(f"{atom}summary")), pub))
    return out


def is_traffic(entry: NewsEntry) -> bool:
    text = f"{entry.title} {entry.summary}"
    return bool(TRAFFIC.search(text) and PLACE.search(text))


def fetch(url: str) -> bytes:
    with httpx.stream("GET", url, timeout=20, follow_redirects=True, headers={"User-Agent": UA}) as r:
        r.raise_for_status()
        buf = bytearray()
        for chunk in r.iter_bytes():
            buf += chunk
            if len(buf) > MAX_BYTES:
                raise ValueError("Feed demasiado grande")
        return bytes(buf)
