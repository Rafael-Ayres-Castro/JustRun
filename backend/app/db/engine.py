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


def _completar_sqlite(engine: Engine) -> None:
    """create_all não mexe em tabela que já existe: colunas e índices novos entram aqui.

    As colunas que as migrations acrescentam (alter table ... add column) são todas anuláveis,
    então um ADD COLUMN simples basta. As restrições delas valem pelo Postgres e pelo backend.
    """
    with engine.begin() as conn:
        for tabela in metadata.tables.values():
            if _checks_mudaram(conn, tabela):
                _refazer_tabela(conn, tabela)
    insp = sa.inspect(engine)
    with engine.begin() as conn:
        for tabela in metadata.tables.values():
            existentes = {c["name"] for c in insp.get_columns(tabela.name)}
            for col in tabela.columns:
                if col.name not in existentes:
                    tipo = col.type.compile(dialect=engine.dialect)
                    conn.execute(sa.text(f'alter table "{tabela.name}" add column "{col.name}" {tipo}'))
    for tabela in metadata.tables.values():
        for indice in tabela.indexes:
            indice.create(engine, checkfirst=True)


def _sem_espacos(s: str) -> str:
    return "".join(s.split()).lower()


def _checks_mudaram(conn: Connection, tabela: sa.Table) -> bool:
    """Um CHECK do schema.py não aparece no CREATE TABLE guardado (ex.: tipo de meta novo)."""
    sql = conn.execute(sa.text("select sql from sqlite_master where type = 'table' and name = :n"),
                       {"n": tabela.name}).scalar()
    if not sql:
        return False
    guardado = _sem_espacos(sql)
    return any(_sem_espacos(str(c.sqltext)) not in guardado
               for c in tabela.constraints if isinstance(c, sa.CheckConstraint))


def _refazer_tabela(conn: Connection, tabela: sa.Table) -> None:
    """O SQLite não troca restrições: cria a tabela de novo e copia as linhas.

    legacy_alter_table impede que o RENAME reescreva as chaves estrangeiras das outras tabelas
    para o nome temporário; elas voltam a valer quando a tabela nova ganha o nome original.
    """
    antiga = f"{tabela.name}__antiga"
    cols = [r[1] for r in conn.execute(sa.text(f'pragma table_info("{tabela.name}")'))]
    comuns = ", ".join(f'"{c}"' for c in cols if c in tabela.c)
    conn.execute(sa.text("pragma legacy_alter_table = on"))
    conn.execute(sa.text(f'alter table "{tabela.name}" rename to "{antiga}"'))
    for (nome,) in conn.execute(sa.text("select name from sqlite_master where type = 'index' and tbl_name = :t "
                                        "and sql is not null"), {"t": antiga}).all():
        conn.execute(sa.text(f'drop index "{nome}"'))
    tabela.create(conn)
    conn.execute(sa.text(f'insert into "{tabela.name}" ({comuns}) select {comuns} from "{antiga}"'))
    conn.execute(sa.text(f'drop table "{antiga}"'))
    conn.execute(sa.text("pragma legacy_alter_table = off"))


def create_db_engine(url: str) -> Engine:
    if url.startswith("sqlite"):
        if url.startswith("sqlite:///") and ":memory:" not in url:
            Path(url.removeprefix("sqlite:///")).parent.mkdir(parents=True, exist_ok=True)
        engine = sa.create_engine(url, connect_args={"check_same_thread": False})
        sa.event.listen(engine, "connect", _sqlite_pragmas)
        metadata.create_all(engine)
        _completar_sqlite(engine)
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


@contextmanager
def system_transaction(engine: Engine) -> Iterator[Connection]:
    """Transação sem usuário. Só para o webhook do Garmin descobrir de quem é a conta Garmin
    (planos.dono_da_conexao); as gravações seguem em user_transaction, com o RLS do dono.

    No Supabase ela roda com o papel do pooler (dono das tabelas), que não passa pelo RLS.
    """
    with engine.begin() as conn:
        yield conn
