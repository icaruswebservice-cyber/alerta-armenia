import uuid
from datetime import timedelta
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import realtime
from ..config import get_settings
from ..db import get_db
from ..models import Report, User, utcnow
from ..ratelimit import enforce
from ..schemas import ReportIn
from ..security import current_user
from ..services.geocoding import in_bbox, reverse
from ..services.ingestion import default_city
from ..services.serializers import incident_dict
from ..services.validation import attach_report, point, reliability_map
from .incidents import _out

router = APIRouter(prefix="/reports", tags=["reports"])
MEDIA_DIR = Path(__file__).resolve().parents[2] / "media"
MAX_PHOTO = 5 * 1024 * 1024


@router.post("", status_code=201)
def create_report(body: ReportIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = get_settings()
    age = utcnow() - (user.created_at if user.created_at.tzinfo else user.created_at.replace(tzinfo=utcnow().tzinfo))
    if age < timedelta(minutes=s.min_account_age_minutes_to_report):
        raise HTTPException(403, "Tu cuenta es muy nueva para reportar; intenta más tarde")
    enforce(f"report:{user.id}", s.reports_per_user_per_hour, 3600, "Límite de reportes por hora alcanzado")
    city = default_city(db)
    if city and not in_bbox(body.lat, body.lon, city.bbox):
        raise HTTPException(422, "La ubicación está fuera del área de cobertura")
    if body.gps_accuracy_m and body.gps_accuracy_m > 300:
        raise HTTPException(422, "Precisión GPS insuficiente; ajusta el punto en el mapa")
    # Mismo usuario, misma zona y categoría en 10 minutos: no cuenta como fuente adicional
    recent = db.scalar(select(func.count()).select_from(Report).where(
        Report.user_id == user.id, Report.created_at > utcnow() - timedelta(minutes=10),
        Report.category == body.category))
    if recent and recent >= 3:
        raise HTTPException(429, "Ya reportaste esto varias veces")
    rev = reverse(body.lat, body.lon)
    road = rev.get("road") if rev else None
    report = Report(origin="app", user_id=user.id, contributor_key=f"u:{user.id}", category=body.category,
                    location=point(body.lat, body.lon), precision="exacta", description=body.description,
                    location_text=road, confidence=round(0.4 + 0.5 * user.reputation, 3), occurred_at=utcnow())
    inc, created = attach_report(db, report, lat=body.lat, lon=body.lon, road=road, reference=None,
                                 address=rev.get("address") if rev else None, location_text=road,
                                 city_id=city.id if city else None, reliability=reliability_map(db))
    db.commit()
    realtime.publish("incident.created" if created else "incident.updated", incident_dict(inc))
    return {"report_id": report.id, "incident": _out(inc)}


@router.post("/{report_id}/photo", status_code=204)
async def upload_photo(report_id: str, file: UploadFile = File(...), user: User = Depends(current_user),
                       db: Session = Depends(get_db)):
    rep = db.get(Report, report_id)
    if not rep or rep.user_id != user.id:
        raise HTTPException(404, "Reporte no encontrado")
    if file.content_type not in ("image/jpeg", "image/png", "image/webp"):
        raise HTTPException(415, "Formato no permitido")
    data = await file.read(MAX_PHOTO + 1)
    if len(data) > MAX_PHOTO:
        raise HTTPException(413, "La foto supera 5 MB")
    MEDIA_DIR.mkdir(exist_ok=True)
    ext = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}[file.content_type]
    name = f"{uuid.uuid4()}{ext}"
    (MEDIA_DIR / name).write_bytes(data)
    rep.photo_path = name
    db.commit()


@router.get("/mine")
def my_reports(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Report).where(Report.user_id == user.id).order_by(Report.created_at.desc()).limit(50))
    return [{"id": r.id, "incident_id": r.incident_id, "category": r.category, "created_at": r.created_at,
             "status": r.incident.status if r.incident else None} for r in rows]
