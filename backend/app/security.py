import hashlib
import hmac
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .models import User, utcnow

_bearer = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt(rounds=12)).decode()


def verify_password(password: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), hashed.encode())
    except ValueError:
        return False


def create_token(user: User) -> str:
    s = get_settings()
    payload = {
        "sub": user.id,
        "role": user.role,
        "exp": datetime.now(timezone.utc) + timedelta(minutes=s.jwt_expire_minutes),
    }
    return jwt.encode(payload, s.jwt_secret, algorithm="HS256")


def hash_token(token: str) -> str:
    """Hash para tokens de webhooks (se guardan solo hasheados)."""
    return hashlib.sha256(token.encode()).hexdigest()


def pseudonymize(value: str | None) -> str | None:
    """Seudonimiza identificadores de remitentes (teléfonos) con HMAC: permite contar fuentes distintas
    sin almacenar el número."""
    if not value:
        return None
    key = get_settings().pseudonym_secret.encode()
    return hmac.new(key, value.encode(), hashlib.sha256).hexdigest()[:32]


def _user_from_token(token: str, db: Session) -> User:
    s = get_settings()
    try:
        payload = jwt.decode(token, s.jwt_secret, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Token inválido o vencido")
    user = db.get(User, payload.get("sub"))
    if not user:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Usuario no existe")
    if user.blocked:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Cuenta bloqueada")
    return user


def current_user(
    cred: HTTPAuthorizationCredentials | None = Depends(_bearer), db: Session = Depends(get_db)
) -> User:
    if not cred:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Se requiere autenticación")
    user = _user_from_token(cred.credentials, db)
    user.last_seen_at = utcnow()
    db.commit()
    return user


def optional_user(
    cred: HTTPAuthorizationCredentials | None = Depends(_bearer), db: Session = Depends(get_db)
) -> User | None:
    if not cred:
        return None
    return _user_from_token(cred.credentials, db)


def require_role(*roles: str):
    def dep(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Permisos insuficientes")
        return user

    return dep


require_admin = require_role("admin")
require_moderator = require_role("admin", "moderator")
