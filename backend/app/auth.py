"""Quem está chamando a API.

- local:    não há login; todas as requisições são do usuário fixo LOCAL_USER_ID.
- supabase: exige `Authorization: Bearer <access_token do supabase-js>` e valida o JWT.
"""

import uuid
from dataclasses import dataclass
from functools import lru_cache

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import LOCAL_USER_ID, Settings, get_settings

_bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class CurrentUser:
    id: uuid.UUID
    email: str | None
    claims: dict


@lru_cache
def _jwks_client(supabase_url: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(f"{supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json", cache_keys=True)


def decode_supabase_jwt(token: str, settings: Settings) -> dict:
    opts = {"require": ["exp", "sub"]}
    if settings.supabase_jwt_secret:
        return jwt.decode(token, settings.supabase_jwt_secret, algorithms=["HS256"],
                          audience="authenticated", options=opts)
    key = _jwks_client(settings.supabase_url).get_signing_key_from_jwt(token)
    return jwt.decode(token, key, algorithms=["ES256", "RS256"], audience="authenticated", options=opts)


def get_current_user(
    cred: HTTPAuthorizationCredentials | None = Depends(_bearer),
    settings: Settings = Depends(get_settings),
) -> CurrentUser:
    if settings.is_local:
        return CurrentUser(uuid.UUID(LOCAL_USER_ID), None, {"sub": LOCAL_USER_ID, "role": "authenticated"})

    nao_autorizado = HTTPException(status.HTTP_401_UNAUTHORIZED, "Sessão inválida ou expirada",
                                   headers={"WWW-Authenticate": "Bearer"})
    if cred is None:
        raise nao_autorizado
    try:
        claims = decode_supabase_jwt(cred.credentials, settings)
        user_id = uuid.UUID(claims["sub"])
    except (jwt.PyJWTError, ValueError, KeyError):
        raise nao_autorizado from None
    return CurrentUser(user_id, claims.get("email"), claims)
