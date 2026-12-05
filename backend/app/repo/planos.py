"""Metas, treinos planejados, métricas de saúde e conexão com o Garmin."""

import uuid
from datetime import date, datetime

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from app.db.schema import garmin_connections, goals, health_metrics, planned_workouts
from app.repo import _comum as c

# ---------------------------------------------------------------- metas


def listar_metas(conn: Connection, user_id: uuid.UUID) -> list[dict]:
    q = sa.select(goals).where(goals.c.user_id == user_id).order_by(goals.c.active.desc(), goals.c.created_at.desc())
    return c.linhas(conn.execute(q))


def meta_ativa(conn: Connection, user_id: uuid.UUID, kind: str) -> dict | None:
    q = (sa.select(goals).where(goals.c.user_id == user_id, goals.c.kind == kind, goals.c.active.is_(True))
         .order_by(goals.c.created_at.desc()).limit(1))
    return c.linha(conn.execute(q).first())


# ---------------------------------------------------------------- planejados

def listar_planejados(conn: Connection, user_id: uuid.UUID, *, desde: datetime | None = None,
                      ate: datetime | None = None, pendentes: bool = False) -> list[dict]:
    """Em ordem de data. `pendentes`: só os que ainda não viraram corrida."""
    q = sa.select(planned_workouts).where(planned_workouts.c.user_id == user_id)
    if desde is not None:
        q = q.where(planned_workouts.c.scheduled_for >= c.para_utc(desde))
    if ate is not None:
        q = q.where(planned_workouts.c.scheduled_for < c.para_utc(ate))
    if pendentes:
        q = q.where(planned_workouts.c.completed_run_id.is_(None))
    return c.linhas(conn.execute(q.order_by(planned_workouts.c.scheduled_for)))


def vincular_corrida(conn: Connection, user_id: uuid.UUID, run: dict, desde: datetime, ate: datetime,
                     planned_id: uuid.UUID | None = None) -> dict | None:
    """Marca como feito o planejado indicado ou, sem indicação, o pendente do mesmo dia."""
    if planned_id is not None:
        p = c.obter(conn, planned_workouts, user_id, planned_id)
        if p is None or p["completed_run_id"] is not None:
            p = None
    else:
        ps = listar_planejados(conn, user_id, desde=desde, ate=ate, pendentes=True)
        p = next((x for x in ps if x["run_type"] == run["run_type"]), ps[0] if ps else None)
    if p is None:
        return None
    return c.atualizar(conn, planned_workouts, user_id, p["id"], {"completed_run_id": run["id"]})


# ---------------------------------------------------------------- saúde

def saude_recente(conn: Connection, user_id: uuid.UUID, ate: date | None = None) -> dict | None:
    """A linha mais recente de health_metrics (até `ate`, inclusive)."""
    q = sa.select(health_metrics).where(health_metrics.c.user_id == user_id)
    if ate is not None:
        q = q.where(health_metrics.c.day <= ate)
    return c.linha(conn.execute(q.order_by(health_metrics.c.day.desc()).limit(1)).first())


def serie_saude(conn: Connection, user_id: uuid.UUID, desde: date) -> list[dict]:
    q = (sa.select(health_metrics).where(health_metrics.c.user_id == user_id, health_metrics.c.day >= desde)
         .order_by(health_metrics.c.day))
    return c.linhas(conn.execute(q))


# ---------------------------------------------------------------- Garmin

def conexao_garmin(conn: Connection, user_id: uuid.UUID) -> dict | None:
    q = sa.select(garmin_connections).where(garmin_connections.c.user_id == user_id)
    return c.linha(conn.execute(q).first())


def salvar_opcoes_garmin(conn: Connection, user_id: uuid.UUID, opcoes: dict) -> dict | None:
    atual = conexao_garmin(conn, user_id)
    if atual is None:
        return None
    settings = dict(atual["settings"] or {})
    settings["opcoes"] = {**settings.get("opcoes", {}), **opcoes}
    conn.execute(sa.update(garmin_connections).where(garmin_connections.c.user_id == user_id)
                 .values(settings=settings, updated_at=c.agora()))
    return conexao_garmin(conn, user_id)


def desconectar_garmin(conn: Connection, user_id: uuid.UUID) -> bool:
    r = conn.execute(sa.delete(garmin_connections).where(garmin_connections.c.user_id == user_id))
    return r.rowcount > 0
