"""Conexão com o banco nos dois modos.

- local:    SQLite em backend/data/justrun.db. As tabelas são criadas na primeira execução.
- supabase: Postgres do Supabase. Cada requisição abre uma transação com o papel
            `authenticated` e o JWT do usuário em `request.jwt.claims`, então o RLS
            das migrations vale também para o backend, e não só para o supabase-js.
"""

import json
from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path

import sqlalchemy as sa
from sqlalchemy.engine import Connection, Engine

from app.config import get_settings
from app.db.schema import metadata


def _sqlite_pragmas(dbapi_conn, _record):
    cur = dbapi_conn.cursor()
    cur.execute("PRAGMA foreign_keys = ON")  # ON DELETE CASCADE igual ao Postgres
    cur.execute("PRAGMA journal_mode = WAL")
    cur.close()


def create_db_engine(url: str) -> Engine:
    if url.startswith("sqlite"):
        if url.startswith("sqlite:///") and ":memory:" not in url:
            Path(url.removeprefix("sqlite:///")).parent.mkdir(parents=True, exist_ok=True)
        engine = sa.create_engine(url, connect_args={"check_same_thread": False})
        sa.event.listen(engine, "connect", _sqlite_pragmas)
        metadata.create_all(engine)
        return engine
    # prepare_threshold=None: o pooler do Supabase (modo transação) não aceita prepared statements
    return sa.create_engine(url, pool_pre_ping=True, connect_args={"prepare_threshold": None})


@lru_cache
def get_engine() -> Engine:
    return create_db_engine(get_settings().database_url)


@contextmanager
def user_transaction(engine: Engine, claims: dict) -> Iterator[Connection]:
    """Transação em nome do usuário. No Postgres, ativa o RLS com o JWT dele."""
    with engine.begin() as conn:
        if conn.dialect.name == "postgresql":
            conn.execute(sa.text("select set_config('request.jwt.claims', :c, true)"), {"c": json.dumps(claims)})
            conn.execute(sa.text("set local role authenticated"))
        yield conn
