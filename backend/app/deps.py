from collections.abc import Iterator
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import Depends, Header
from sqlalchemy.engine import Connection

from app.auth import CurrentUser, get_current_user
from app.config import Settings, get_settings
from app.db.engine import get_engine, user_transaction


def get_conn(user: CurrentUser = Depends(get_current_user)) -> Iterator[Connection]:
    """Uma transação por requisição, já no contexto do usuário (RLS no Postgres).

    Use com Depends(get_conn, scope="function"): o commit acontece antes da resposta sair.
    Com o escopo padrão ("request") ele só roda depois, e o app, ao mandar o pedido seguinte
    logo em seguida (criar o treino e depois a anotação), ainda não enxergava a gravação.
    """
    with user_transaction(get_engine(), user.claims) as conn:
        yield conn


def get_tz(x_timezone: str | None = Header(default=None),
           settings: Settings = Depends(get_settings)) -> ZoneInfo:
    """Fuso do aparelho (cabeçalho X-Timezone, nome IANA). "Hoje" e "semana" dependem dele."""
    for nome in (x_timezone, settings.default_timezone):
        if not nome:
            continue
        try:
            return ZoneInfo(nome)
        except (ZoneInfoNotFoundError, ValueError):
            continue
    return ZoneInfo("UTC")
