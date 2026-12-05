"""Corridas e parciais. Toda consulta filtra por user_id (no SQLite não há RLS)."""

import uuid
from collections.abc import Iterable, Sequence
from datetime import datetime, timedelta

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from app.calc.metricas import ritmo
from app.db.schema import run_splits, runs
from app.repo import _comum as c

# Colunas das listas (sem zonas e sem percurso, que pesam)
RESUMO = [runs.c.id, runs.c.started_at, runs.c.title, runs.c.run_type, runs.c.distance_m,
          runs.c.duration_s, runs.c.avg_pace_s_per_km, runs.c.avg_hr, runs.c.source, runs.c.created_at]


def listar(conn: Connection, user_id: uuid.UUID, *, desde: datetime | None = None, ate: datetime | None = None,
           tipo: str | None = None, fonte: str | None = None, limite: int | None = None,
           com_percurso: bool = False) -> list[dict]:
    """Da mais recente para a mais antiga. `desde` inclusive, `ate` exclusive."""
    cols = RESUMO + ([runs.c.route_polyline] if com_percurso else [])
    q = sa.select(*cols).where(runs.c.user_id == user_id)
    if desde is not None:
        q = q.where(runs.c.started_at >= c.para_utc(desde))
    if ate is not None:
        q = q.where(runs.c.started_at < c.para_utc(ate))
    if tipo:
        q = q.where(runs.c.run_type == tipo)
    if fonte:
        q = q.where(runs.c.source == fonte)
    q = q.order_by(runs.c.started_at.desc())
    if limite:
        q = q.limit(limite)
    return c.linhas(conn.execute(q))


def mais_antiga(conn: Connection, user_id: uuid.UUID) -> datetime | None:
    v = conn.execute(sa.select(sa.func.min(runs.c.started_at)).where(runs.c.user_id == user_id)).scalar()
    return c.de_banco(v)


def obter(conn: Connection, user_id: uuid.UUID, run_id: uuid.UUID) -> dict | None:
    return c.obter(conn, runs, user_id, run_id)


def por_garmin_id(conn: Connection, user_id: uuid.UUID, garmin_id: int) -> dict | None:
    q = sa.select(runs).where(runs.c.user_id == user_id, runs.c.garmin_activity_id == garmin_id)
    return c.linha(conn.execute(q).first())


def ids_garmin(conn: Connection, user_id: uuid.UUID, desde: datetime | None = None) -> set[int]:
    q = sa.select(runs.c.garmin_activity_id).where(runs.c.user_id == user_id, runs.c.garmin_activity_id.is_not(None))
    if desde is not None:
        q = q.where(runs.c.started_at >= c.para_utc(desde))
    return {int(v) for v in conn.execute(q).scalars()}


def perto_de(conn: Connection, user_id: uuid.UUID, quando: datetime, janela: timedelta) -> list[dict]:
    """Corridas que começaram perto de `quando` (para achar a mesma corrida vinda de outra fonte)."""
    q = (sa.select(runs).where(runs.c.user_id == user_id,
                               runs.c.started_at >= c.para_utc(quando - janela),
                               runs.c.started_at <= c.para_utc(quando + janela)))
    return c.linhas(conn.execute(q))


def _com_ritmo(dados: dict) -> dict:
    if "distance_m" in dados or "duration_s" in dados:
        dados["avg_pace_s_per_km"] = ritmo(dados.get("distance_m"), dados.get("duration_s"))
    return dados


def criar(conn: Connection, user_id: uuid.UUID, dados: dict, parciais: Sequence[dict] = ()) -> dict:
    r = c.inserir(conn, runs, user_id, _com_ritmo(dict(dados)))
    salvar_parciais(conn, user_id, r["id"], parciais)
    return r


def atualizar(conn: Connection, user_id: uuid.UUID, run_id: uuid.UUID, campos: dict) -> dict | None:
    atual = obter(conn, user_id, run_id)
    if atual is None:
        return None
    campos = dict(campos)
    if "distance_m" in campos or "duration_s" in campos:
        campos.setdefault("distance_m", atual["distance_m"])
        campos.setdefault("duration_s", atual["duration_s"])
        _com_ritmo(campos)
    campos["updated_at"] = c.agora()
    return c.atualizar(conn, runs, user_id, run_id, campos)


def apagar(conn: Connection, user_id: uuid.UUID, run_id: uuid.UUID) -> bool:
    return c.apagar(conn, runs, user_id, run_id)


# ---------------------------------------------------------------- parciais

def salvar_parciais(conn: Connection, user_id: uuid.UUID, run_id: uuid.UUID, parciais: Sequence[dict]) -> None:
    conn.execute(sa.delete(run_splits).where(run_splits.c.run_id == run_id, run_splits.c.user_id == user_id))
    if parciais:
        conn.execute(sa.insert(run_splits), [
            {"id": uuid.uuid4(), "run_id": run_id, "user_id": user_id, "split_index": p["split_index"],
             "distance_m": p["distance_m"], "duration_s": p["duration_s"], "avg_hr": p.get("avg_hr"),
             "elevation_change_m": p.get("elevation_change_m")}
            for p in parciais
        ])


def parciais(conn: Connection, user_id: uuid.UUID, run_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, list[dict]]:
    """Parciais de várias corridas de uma vez: {run_id: [parcial, ...]} em ordem."""
    ids = list(run_ids)
    out: dict[uuid.UUID, list[dict]] = {i: [] for i in ids}
    # em lotes, para não estourar o limite de parâmetros do SQLite
    for k in range(0, len(ids), 500):
        q = (sa.select(run_splits.c.run_id, run_splits.c.split_index, run_splits.c.distance_m,
                       run_splits.c.duration_s, run_splits.c.avg_hr)
             .where(run_splits.c.user_id == user_id, run_splits.c.run_id.in_(ids[k:k + 500]))
             .order_by(run_splits.c.run_id, run_splits.c.split_index))
        for row in conn.execute(q):
            d = dict(row._mapping)
            out[d.pop("run_id")].append(d)
    return out
