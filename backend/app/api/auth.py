from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Report, User, Vote, utcnow
from ..ratelimit import client_ip, enforce
from ..schemas import ConsentIn, LoginIn, RegisterIn, TokenOut, UserOut
from ..security import create_token, current_user, hash_password, verify_password

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=TokenOut, status_code=201)
def register(body: RegisterIn, request: Request, db: Session = Depends(get_db)):
    enforce(f"register:{client_ip(request)}", 5, 3600, "Demasiados registros desde esta red")
    if not body.accept_privacy:
        raise HTTPException(400, "Debes aceptar la política de tratamiento de datos personales")
    email = body.email.lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, "El correo ya está registrado")
    user = User(email=email, display_name=body.display_name.strip(), password_hash=hash_password(body.password),
                accepted_privacy_at=utcnow())
    db.add(user)
    db.commit()
    return TokenOut(access_token=create_token(user), user=UserOut.model_validate(user))


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
    enforce(f"login:{client_ip(request)}:{body.email.lower()}", 10, 900, "Demasiados intentos, espera 15 minutos")
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Correo o contraseña incorrectos")
    if user.blocked:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Cuenta bloqueada")
    user.last_seen_at = utcnow()
    db.commit()
    return TokenOut(access_token=create_token(user), user=UserOut.model_validate(user))


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(current_user)):
    return user


@router.post("/me/consent", response_model=UserOut)
def consent(body: ConsentIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Registro del consentimiento explícito para ubicación en segundo plano (Ley 1581/2012)."""
    user.background_location_consent_at = utcnow() if body.background_location else None
    db.commit()
    return user


@router.delete("/me", status_code=204)
def delete_me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Derecho de supresión: borra la cuenta y desvincula sus reportes (los hechos viales anonimizados se conservan
    hasta su retención)."""
    db.execute(update(Report).where(Report.user_id == user.id).values(user_id=None, contributor_key="eliminado"))
    db.query(Vote).filter(Vote.user_id == user.id).delete()
    db.delete(user)
    db.commit()
