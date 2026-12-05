"""Criptografia dos segredos gravados no banco (chave e tokens da Garmin), com Fernet.

A chave vem de TOKEN_ENCRYPTION_KEY. Sem ela, nada secreto é gravado: no modo local o app
ainda funciona com a chave do .env (que fica só em memória); no Supabase, conectar falha.
"""

from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken

from app.config import get_settings


class CriptoIndisponivel(RuntimeError):
    pass


@lru_cache
def _fernet(chave: str) -> Fernet:
    try:
        return Fernet(chave.encode())
    except (ValueError, TypeError) as e:
        raise CriptoIndisponivel("TOKEN_ENCRYPTION_KEY inválida (gere uma com Fernet.generate_key())") from e


def disponivel() -> bool:
    return bool(get_settings().token_encryption_key.strip())


def _f() -> Fernet:
    chave = get_settings().token_encryption_key.strip()
    if not chave:
        raise CriptoIndisponivel("TOKEN_ENCRYPTION_KEY não configurada no servidor")
    return _fernet(chave)


def cifrar(texto: str) -> str:
    return _f().encrypt(texto.encode()).decode()


def decifrar(texto: str | None) -> str | None:
    """None se não houver texto ou se ele foi cifrado com outra chave."""
    if not texto:
        return None
    try:
        return _f().decrypt(texto.encode()).decode()
    except InvalidToken:
        return None


def decifrar_com_prazo(texto: str, ttl_s: int) -> str | None:
    """Decifra só se tiver sido cifrado há menos de `ttl_s` segundos (state do OAuth)."""
    try:
        return _f().decrypt(texto.encode(), ttl=ttl_s).decode()
    except InvalidToken:
        return None
