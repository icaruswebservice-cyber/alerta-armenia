from ..models import Incident
from .validation import latlon


def incident_dict(inc: Incident) -> dict:
    ll = latlon(inc.location)
    return {
        "id": inc.id, "category": inc.category, "status": inc.status,
        "lat": ll[0] if ll else None, "lon": ll[1] if ll else None,
        "precision": inc.precision, "location_text": inc.location_text, "reference": inc.reference,
        "road": inc.road, "address": inc.address, "description": inc.description,
        "confidence": inc.confidence, "source_count": inc.source_count, "report_count": inc.report_count,
        "confirmations": inc.confirmations, "negations": inc.negations,
        "occurred_at": inc.occurred_at, "created_at": inc.created_at, "updated_at": inc.updated_at,
        "last_confirmed_at": inc.last_confirmed_at, "expires_at": inc.expires_at, "city_id": inc.city_id,
    }
