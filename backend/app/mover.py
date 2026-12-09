"""Mudar um treino de dia: o planejado, a corrida feita ou os dois juntos.

O horário local fica (06:00 continua 06:00 no dia novo). Uma corrida não vai para o futuro.
Depois de mover uma corrida, o vínculo com o plano é refeito: sai do planejado de outro dia e,
se houver um pendente no dia novo, cumpre esse.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy.engine import Connection

from app.calc import agregados as ag
from app.db.schema import planned_workouts
from app.repo import _comum as c
from app.repo import planos
from app.repo import runs as runs_repo


class NaoPode(ValueError):
    pass


def no_dia(dt: datetime, dia: date, tz: ZoneInfo) -> datetime:
    """O mesmo horário local de `dt`, no dia `dia` (em UTC)."""
    local = dt.astimezone(tz)
    return datetime.combine(dia, local.time(), tz).astimezone(timezone.utc)


def revincular(conn: Connection, user_id: uuid.UUID, tz: ZoneInfo, run: dict) -> dict | None:
    """Acerta o vínculo da corrida com o plano depois que a data dela mudou."""
    dia = ag.dia_local(run["started_at"], tz)
    p = planos.planejado_da_corrida(conn, user_id, run["id"])
    if p and ag.dia_local(p["scheduled_for"], tz) == dia:
        return p
    if p:
        c.atualizar(conn, planned_workouts, user_id, p["id"], {"completed_run_id": None})
    return planos.vincular_corrida(conn, user_id, run, ag.meia_noite(dia, tz),
                                   ag.meia_noite(dia + timedelta(days=1), tz))


def inicio_no_dia(run: dict, dia: date, tz: ZoneInfo, agora: datetime | None = None) -> datetime:
    agora = agora or datetime.now(timezone.utc)
    if dia > agora.astimezone(tz).date():
        raise NaoPode("Uma corrida feita não pode ir para um dia que ainda não chegou")
    novo = no_dia(run["started_at"], dia, tz)
    # hoje, num horário que ainda não chegou: termina agora
    return min(novo, agora - timedelta(seconds=run["duration_s"] or 0))


def mover_corrida(conn: Connection, user_id: uuid.UUID, tz: ZoneInfo, run: dict, dia: date) -> dict:
    run = runs_repo.atualizar(conn, user_id, run["id"], {"started_at": inicio_no_dia(run, dia, tz)})
    revincular(conn, user_id, tz, run)
    return run


def mover_planejado(conn: Connection, user_id: uuid.UUID, tz: ZoneInfo, p: dict, dia: date,
                    run: dict | None = None) -> dict:
    """Move o planejado. Feito (vinculado ou com `run`, a corrida do mesmo dia), a corrida vai junto."""
    if run is None and p["completed_run_id"]:
        run = runs_repo.obter(conn, user_id, p["completed_run_id"])
    inicio = inicio_no_dia(run, dia, tz) if run else None  # valida antes de gravar qualquer coisa
    campos = {"scheduled_for": no_dia(p["scheduled_for"], dia, tz)}
    if run:
        outro = planos.planejado_da_corrida(conn, user_id, run["id"])
        if outro and outro["id"] != p["id"]:
            c.atualizar(conn, planned_workouts, user_id, outro["id"], {"completed_run_id": None})
        runs_repo.atualizar(conn, user_id, run["id"], {"started_at": inicio})
        campos["completed_run_id"] = run["id"]
    return c.atualizar(conn, planned_workouts, user_id, p["id"], campos)
