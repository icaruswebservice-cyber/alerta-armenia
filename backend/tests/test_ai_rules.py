import pytest

from app.services.ai.rules import RulesAnalyzer

A = RulesAnalyzer()


@pytest.mark.parametrize("text,category,precision,loc", [
    ("Muchachos, tránsito por la avenida Centenario, cerca del parque de la vida", "operativo", "referencia",
     "Avenida Centenario"),
    ("Hay tránsito por el centro", "operativo", "zona", "Centro de Armenia"),
    ("Pilas por la 19", "otro", "via", "Calle o Carrera 19 (ambiguo)"),
    ("Retén bajando para el aeropuerto", "operativo", "via", "Vía al aeropuerto El Edén"),
    ("Accidente por la 50", "accidente", "via", "Calle o Carrera 50 (ambiguo)"),
    ("Movilidad lenta por el norte", "congestion", "zona", "Norte de Armenia"),
    ("Policía en la vía a Montenegro", "operativo", "via", "Vía Armenia - Montenegro"),
    ("choque en la calle 21 con carrera 15", "accidente", "exacta", "Calle 21 con Carrera 15"),
    ("trancón terrible en la avenida bolivar con calle 2", "congestion", "exacta", "Avenida Bolívar con Calle 2"),
    ("kra 19 nte varado un bus", "vehiculo_detenido", "via", None),
    ("hueco gigante en la cll 10", "peligro", "via", "Calle 10"),
])
def test_examples(text, category, precision, loc):
    e, _ = A.analyze(text)
    assert e.is_traffic
    assert e.category == category
    assert e.precision == precision
    if loc:
        assert e.location_text == loc


def test_reference_extracted():
    e, _ = A.analyze("Muchachos, tránsito por la avenida Centenario, cerca del parque de la vida")
    assert e.reference == "Parque de la Vida"
    assert e.road == "Avenida Centenario"


def test_direction():
    e, _ = A.analyze("Retén bajando para el aeropuerto")
    assert e.direction and "aeropuerto" in e.direction
    assert e.reference is None  # el aeropuerto es sentido, no el lugar del retén


@pytest.mark.parametrize("text", ["¿Hay tránsito por la 19?", "alguien sabe como esta la bolivar", "jajaja",
                                  "buenos dias", "ok", "feliz cumpleaños parcero"])
def test_not_reports(text):
    e, _ = A.analyze(text)
    assert not e.is_traffic


def test_clearance():
    e, _ = A.analyze("ya se fueron los de tránsito de la bolivar")
    assert e.is_clearance and e.road == "Avenida Bolívar"


def test_old_message_lowers_confidence():
    fresh, _ = A.analyze("accidente en la calle 21 con carrera 15")
    old, _ = A.analyze("ayer hubo accidente en la calle 21 con carrera 15")
    assert old.possibly_old and old.confidence < fresh.confidence


def test_minutes_ago():
    e, _ = A.analyze("hace 20 minutos retén en la avenida bolivar")
    assert e.minutes_ago == 20 and not e.possibly_old


def test_never_coordinates():
    e, _ = A.analyze("tránsito por la avenida Centenario")
    assert not hasattr(e, "lat")


def test_obra_con_carril_cerrado_es_obra():
    e, _ = A.analyze("obras en la carrera 19, un carril cerrado")
    assert e.category == "obra"
    e, _ = A.analyze("cerraron la avenida bolivar por una manifestación")
    assert e.category == "cierre"
