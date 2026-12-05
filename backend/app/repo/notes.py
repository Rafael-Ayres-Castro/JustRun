"""Anotações (1 por corrida) e tênis. O km do tênis não é coluna:
é initial_km + soma das corridas anotadas com ele."""

import uuid

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from app.db.schema import run_notes, runs, shoes
from app.repo import _comum as c

# ---------------------------------------------------------------- anotações


def obter(conn: Connection, user_id: uuid.UUID, run_id: uuid.UUID) -> dict | None:
    q = sa.select(run_notes).where(run_notes.c.run_id == run_id, run_notes.c.user_id == user_id)
    return c.linha(conn.execute(q).first())


def salvar(conn: Connection, user_id: uuid.UUID, run_id: uuid.UUID, dados: dict) -> dict:
    v = c.valores({**dados, "updated_at": c.agora()})
    if obter(conn, user_id, run_id) is None:
        conn.execute(sa.insert(run_notes).values(run_id=run_id, user_id=user_id, **v))
    else:
        conn.execute(sa.update(run_notes).where(run_notes.c.run_id == run_id, run_notes.c.user_id == user_id).values(**v))
    return obter(conn, user_id, run_id)


def apagar(conn: Connection, user_id: uuid.UUID, run_id: uuid.UUID) -> bool:
    r = conn.execute(sa.delete(run_notes).where(run_notes.c.run_id == run_id, run_notes.c.user_id == user_id))
    return r.rowcount > 0


def tenis_sugerido(conn: Connection, user_id: uuid.UUID, run_type: str | None) -> uuid.UUID | None:
    """O tênis da última corrida anotada do mesmo tipo; sem nenhuma, o da última anotada."""
    base = (sa.select(run_notes.c.shoe_id)
            .join(runs, runs.c.id == run_notes.c.run_id)
            .join(shoes, shoes.c.id == run_notes.c.shoe_id)
            .where(run_notes.c.user_id == user_id, runs.c.user_id == user_id, shoes.c.retired.is_(False))
            .order_by(runs.c.started_at.desc()).limit(1))
    if run_type:
        v = conn.execute(base.where(runs.c.run_type == run_type)).scalar()
        if v:
            return v
    return conn.execute(base).scalar()


# ---------------------------------------------------------------- tênis

def _km_rodados(user_id: uuid.UUID):
    """Subconsulta: metros por tênis, somando as corridas anotadas com ele."""
    return (sa.select(run_notes.c.shoe_id, sa.func.sum(runs.c.distance_m).label("m"))
            .join(runs, runs.c.id == run_notes.c.run_id)
            .where(run_notes.c.user_id == user_id, runs.c.user_id == user_id, run_notes.c.shoe_id.is_not(None))
            .group_by(run_notes.c.shoe_id).subquery())


def listar_tenis(conn: Connection, user_id: uuid.UUID, *, incluir_aposentados: bool = True) -> list[dict]:
    rod = _km_rodados(user_id)
    q = (sa.select(shoes, sa.func.coalesce(rod.c.m, 0).label("rodados_m"))
         .outerjoin(rod, rod.c.shoe_id == shoes.c.id)
         .where(shoes.c.user_id == user_id)
         .order_by(shoes.c.retired, shoes.c.created_at))
    if not incluir_aposentados:
        q = q.where(shoes.c.retired.is_(False))
    out = []
    for d in c.linhas(conn.execute(q)):
        d["km"] = d["initial_km"] + d.pop("rodados_m") / 1000
        out.append(d)
    return out


def obter_tenis(conn: Connection, user_id: uuid.UUID, shoe_id: uuid.UUID) -> dict | None:
    return next((s for s in listar_tenis(conn, user_id) if s["id"] == shoe_id), None)


def criar_tenis(conn: Connection, user_id: uuid.UUID, dados: dict) -> dict:
    s = c.inserir(conn, shoes, user_id, dados)
    return obter_tenis(conn, user_id, s["id"])


def atualizar_tenis(conn: Connection, user_id: uuid.UUID, shoe_id: uuid.UUID, campos: dict) -> dict | None:
    if c.atualizar(conn, shoes, user_id, shoe_id, campos) is None:
        return None
    return obter_tenis(conn, user_id, shoe_id)


def apagar_tenis(conn: Connection, user_id: uuid.UUID, shoe_id: uuid.UUID) -> bool:
    return c.apagar(conn, shoes, user_id, shoe_id)
