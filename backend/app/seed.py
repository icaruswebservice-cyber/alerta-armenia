"""Datos iniciales: ciudad de Armenia y administrador inicial (desde variables de entorno).
NO crea reportes ni incidentes: la app nunca muestra datos ficticios.

Ejecutar:  python -m app.seed"""
from sqlalchemy import select

from .config import get_settings
from .db import SessionLocal, init_db
from .models import City, User
from .security import hash_password

# bbox aproximado del área urbana de Armenia + conurbación y aeropuerto El Edén (min_lon, min_lat, max_lon, max_lat).
# Ajústelo con datos oficiales de planeación si se requiere más precisión.
CITIES = [
    {"slug": "armenia", "name": "Armenia", "department": "Quindío", "bbox": [-75.80, 4.42, -75.60, 4.62]},
]


def seed(db) -> None:
    for c in CITIES:
        if not db.scalar(select(City).where(City.slug == c["slug"])):
            db.add(City(**c))
    s = get_settings()
    if s.initial_admin_email and s.initial_admin_password:
        email = s.initial_admin_email.lower()
        if not db.scalar(select(User).where(User.email == email)):
            db.add(User(email=email, display_name="Administrador", role="admin",
                        password_hash=hash_password(s.initial_admin_password)))
    db.commit()


if __name__ == "__main__":
    init_db()
    with SessionLocal() as db:
        seed(db)
    print("Seed completado")
