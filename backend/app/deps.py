from collections.abc import Iterator

from fastapi import Depends
from sqlalchemy.engine import Connection

from app.auth import CurrentUser, get_current_user
from app.db.engine import get_engine, user_transaction


def get_conn(user: CurrentUser = Depends(get_current_user)) -> Iterator[Connection]:
    """Uma transação por requisição, já no contexto do usuário (RLS no Postgres)."""
    with user_transaction(get_engine(), user.claims) as conn:
        yield conn
