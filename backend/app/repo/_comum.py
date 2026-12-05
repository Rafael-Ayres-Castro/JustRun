"""Ajudas comuns dos repositórios.

Datas e horas: tudo é gravado em UTC. O SQLite não guarda fuso (o SQLAlchemy descarta o
tzinfo ao gravar), então convertemos para UTC antes de gravar e marcamos UTC ao ler.
Assim as comparações por texto do SQLite e as do Postgres dão o mesmo resultado.
"""

import uuid
from datetime import datetime, timezone

import sqlalchemy as sa
from sqlalchemy.engine import Connection


def para_utc(v):
    if isinstance(v, datetime):
        return v.replace(tzinfo=timezone.utc) if v.tzinfo is None else v.astimezone(timezone.utc)
    return v


def de_banco(v):
    if isinstance(v, datetime) and v.tzinfo is None:
        return v.replace(tzinfo=timezone.utc)
    return v


def linha(row) -> dict | None:
    if row is None:
        return None
    return {k: de_banco(v) for k, v in row._mapping.items()}


def linhas(result) -> list[dict]:
    return [linha(r) for r in result]


def valores(d: dict) -> dict:
    return {k: para_utc(v) for k, v in d.items()}


def uid(v) -> uuid.UUID | None:
    """Texto → UUID; None se não for um UUID válido (a rota responde 404)."""
    if isinstance(v, uuid.UUID):
        return v
    try:
        return uuid.UUID(str(v))
    except (ValueError, TypeError):
        return None


def agora() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------- CRUD das tabelas com (id, user_id)

def obter(conn: Connection, tabela: sa.Table, user_id: uuid.UUID, id_: uuid.UUID) -> dict | None:
    q = sa.select(tabela).where(tabela.c.id == id_, tabela.c.user_id == user_id)
    return linha(conn.execute(q).first())


def inserir(conn: Connection, tabela: sa.Table, user_id: uuid.UUID, dados: dict) -> dict:
    v = valores(dados)
    v.setdefault("id", uuid.uuid4())
    v["user_id"] = user_id
    conn.execute(sa.insert(tabela).values(**v))
    return obter(conn, tabela, user_id, v["id"])


def atualizar(conn: Connection, tabela: sa.Table, user_id: uuid.UUID, id_: uuid.UUID, campos: dict) -> dict | None:
    if campos:
        conn.execute(sa.update(tabela).where(tabela.c.id == id_, tabela.c.user_id == user_id)
                     .values(**valores(campos)))
    return obter(conn, tabela, user_id, id_)


def apagar(conn: Connection, tabela: sa.Table, user_id: uuid.UUID, id_: uuid.UUID) -> bool:
    r = conn.execute(sa.delete(tabela).where(tabela.c.id == id_, tabela.c.user_id == user_id))
    return r.rowcount > 0
