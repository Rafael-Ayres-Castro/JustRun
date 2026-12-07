"""Metas, treinos planejados, métricas de saúde e conexão com o Garmin."""

import uuid
from datetime import date, datetime, timedelta

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from app.db.schema import garmin_connections, goals, health_metrics, planned_workouts, training_plans
from app.repo import _comum as c

# ---------------------------------------------------------------- metas


def listar_metas(conn: Connection, user_id: uuid.UUID) -> list[dict]:
    q = sa.select(goals).where(goals.c.user_id == user_id).order_by(goals.c.active.desc(), goals.c.created_at.desc())
    return c.linhas(conn.execute(q))


def meta_ativa(conn: Connection, user_id: uuid.UUID, kind: str) -> dict | None:
    q = (sa.select(goals).where(goals.c.user_id == user_id, goals.c.kind == kind, goals.c.active.is_(True))
         .order_by(goals.c.created_at.desc()).limit(1))
    return c.linha(conn.execute(q).first())


def desativar_metas(conn: Connection, user_id: uuid.UUID, kind: str, exceto: uuid.UUID | None = None) -> None:
    """Só uma meta ativa por tipo: a nova substitui a anterior, que vai para o histórico."""
    q = sa.update(goals).where(goals.c.user_id == user_id, goals.c.kind == kind, goals.c.active.is_(True))
    if exceto is not None:
        q = q.where(goals.c.id != exceto)
    conn.execute(q.values(active=False))


def marcar_meta_batida(conn: Connection, user_id: uuid.UUID, goal_id: uuid.UUID) -> None:
    conn.execute(sa.update(goals).where(goals.c.user_id == user_id, goals.c.id == goal_id,
                                        goals.c.achieved_at.is_(None)).values(achieved_at=c.agora()))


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


def planejado_da_corrida(conn: Connection, user_id: uuid.UUID, run_id: uuid.UUID) -> dict | None:
    q = sa.select(planned_workouts).where(planned_workouts.c.user_id == user_id,
                                          planned_workouts.c.completed_run_id == run_id)
    return c.linha(conn.execute(q).first())


def copiar_semana(conn: Connection, user_id: uuid.UUID, de: datetime, para: list[datetime], tz) -> int:
    """Copia os planejados da semana que começa em `de` para as semanas de `para` (mesmo dia da
    semana e horário local). Dia que já tem planejado fica como está. Devolve quantos criou."""
    origem = listar_planejados(conn, user_id, desde=de, ate=de + timedelta(days=7))
    n = 0
    for alvo in para:
        existentes = {p["scheduled_for"].astimezone(tz).date()
                      for p in listar_planejados(conn, user_id, desde=alvo, ate=alvo + timedelta(days=7))}
        for p in origem:
            # aritmética no horário local: 06:00 continua 06:00 mesmo se o fuso mudar no meio
            quando = p["scheduled_for"].astimezone(tz) + (alvo.date() - de.date())
            if quando.date() in existentes:
                continue
            campos = {k: p[k] for k in ("run_type", "title", "target_distance_m", "target_pace_min_s",
                                        "target_pace_max_s", "location", "notes", "pace_kind")}
            c.inserir(conn, planned_workouts, user_id, campos | {"scheduled_for": quando})
            n += 1
    return n


# ---------------------------------------------------------------- plano de prova

def plano_ativo(conn: Connection, user_id: uuid.UUID) -> dict | None:
    q = (sa.select(training_plans).where(training_plans.c.user_id == user_id, training_plans.c.active.is_(True))
         .order_by(training_plans.c.created_at.desc()).limit(1))
    return c.linha(conn.execute(q).first())


def obter_plano(conn: Connection, user_id: uuid.UUID, plan_id: uuid.UUID) -> dict | None:
    return c.obter(conn, training_plans, user_id, plan_id)


def inserir_plano(conn: Connection, user_id: uuid.UUID, campos: dict) -> dict:
    return c.inserir(conn, training_plans, user_id, campos | {"updated_at": c.agora()})


def atualizar_plano(conn: Connection, user_id: uuid.UUID, plan_id: uuid.UUID, campos: dict) -> dict | None:
    return c.atualizar(conn, training_plans, user_id, plan_id, campos | {"updated_at": c.agora()})


def apagar_plano(conn: Connection, user_id: uuid.UUID, plan_id: uuid.UUID) -> bool:
    # O SQLite de um banco antigo não tem a chave estrangeira com cascade (a coluna entrou por ALTER)
    conn.execute(sa.delete(planned_workouts).where(planned_workouts.c.user_id == user_id,
                                                   planned_workouts.c.plan_id == plan_id))
    return c.apagar(conn, training_plans, user_id, plan_id)


def treinos_do_plano(conn: Connection, user_id: uuid.UUID, plan_id: uuid.UUID) -> list[dict]:
    q = (sa.select(planned_workouts)
         .where(planned_workouts.c.user_id == user_id, planned_workouts.c.plan_id == plan_id)
         .order_by(planned_workouts.c.scheduled_for))
    return c.linhas(conn.execute(q))


def apagar_planejados_avulsos(conn: Connection, user_id: uuid.UUID, desde: datetime, ate: datetime) -> int:
    """Os planejados fora de plano e ainda por fazer entre as datas (o plano novo entra no lugar)."""
    r = conn.execute(sa.delete(planned_workouts).where(
        planned_workouts.c.user_id == user_id, planned_workouts.c.plan_id.is_(None),
        planned_workouts.c.completed_run_id.is_(None),
        planned_workouts.c.scheduled_for >= c.para_utc(desde), planned_workouts.c.scheduled_for < c.para_utc(ate)))
    return r.rowcount


# ---------------------------------------------------------------- saúde

def saude_recente(conn: Connection, user_id: uuid.UUID, ate: date | None = None,
                  com: str | None = None) -> dict | None:
    """A linha mais recente de health_metrics (até `ate`, inclusive).

    `com`: só linhas com esta coluna preenchida. O Garmin não manda tudo todo dia (o VO₂máx
    só muda depois de algumas corridas), então "o mais recente" depende do que se procura.
    """
    q = sa.select(health_metrics).where(health_metrics.c.user_id == user_id)
    if ate is not None:
        q = q.where(health_metrics.c.day <= ate)
    if com is not None:
        q = q.where(health_metrics.c[com].is_not(None))
    return c.linha(conn.execute(q.order_by(health_metrics.c.day.desc()).limit(1)).first())


def gravar_saude(conn: Connection, user_id: uuid.UUID, dias: list) -> int:
    """Grava ou completa um dia por linha. Campo que a fonte não trouxe não apaga o que já havia.

    Devolve quantos dias mudaram (reenviar o mesmo dia não conta como novidade).
    """
    n = 0
    for d in dias:
        campos = d.valores()
        if not campos:
            continue
        atual = c.linha(conn.execute(sa.select(health_metrics).where(
            health_metrics.c.user_id == user_id, health_metrics.c.day == d.day)).first())
        if atual is None:
            conn.execute(sa.insert(health_metrics).values(
                id=uuid.uuid4(), user_id=user_id, day=d.day, source="garmin", updated_at=c.agora(), **campos))
        elif any(atual[k] != v for k, v in campos.items()):
            conn.execute(sa.update(health_metrics).where(health_metrics.c.id == atual["id"])
                         .values(updated_at=c.agora(), **campos))
        else:
            continue
        n += 1
    return n


def serie_saude(conn: Connection, user_id: uuid.UUID, desde: date) -> list[dict]:
    q = (sa.select(health_metrics).where(health_metrics.c.user_id == user_id, health_metrics.c.day >= desde)
         .order_by(health_metrics.c.day))
    return c.linhas(conn.execute(q))


# ---------------------------------------------------------------- Garmin

def conexao_garmin(conn: Connection, user_id: uuid.UUID) -> dict | None:
    q = sa.select(garmin_connections).where(garmin_connections.c.user_id == user_id)
    return c.linha(conn.execute(q).first())


OPCOES_PADRAO = {"auto": True, "health": True, "plans": False, "live": False, "strava": False}


def salvar_conexao_garmin(conn: Connection, user_id: uuid.UUID, campos: dict) -> dict:
    """Cria ou substitui a conexão (as opções escolhidas antes continuam)."""
    atual = conexao_garmin(conn, user_id)
    campos = c.valores(campos) | {"updated_at": c.agora()}
    if atual is None:
        settings = {"opcoes": dict(OPCOES_PADRAO)} | campos.pop("settings", {})
        conn.execute(sa.insert(garmin_connections).values(user_id=user_id, settings=settings, **campos))
    else:
        antes = atual["settings"] or {}
        settings = {"opcoes": antes.get("opcoes", dict(OPCOES_PADRAO))}
        if "garmin_user_id" in campos and campos["garmin_user_id"] != atual["garmin_user_id"]:
            campos["last_sync_at"] = None  # outra conta: começa do zero
        elif antes.get("pendente_desde"):
            settings["pendente_desde"] = antes["pendente_desde"]
        settings |= campos.pop("settings", {})
        conn.execute(sa.update(garmin_connections).where(garmin_connections.c.user_id == user_id)
                     .values(settings=settings, **campos))
    return conexao_garmin(conn, user_id)


def atualizar_conexao_garmin(conn: Connection, user_id: uuid.UUID, campos: dict,
                             settings: dict | None = None) -> dict | None:
    """Atualiza colunas e mescla chaves em settings (sem mexer nas outras)."""
    atual = conexao_garmin(conn, user_id)
    if atual is None:
        return None
    v = c.valores(campos) | {"updated_at": c.agora()}
    if settings:
        v["settings"] = dict(atual["settings"] or {}) | settings
    conn.execute(sa.update(garmin_connections).where(garmin_connections.c.user_id == user_id).values(**v))
    return conexao_garmin(conn, user_id)


def dono_da_conexao(conn: Connection, garmin_user_id: str) -> uuid.UUID | None:
    """De quem é a conta Garmin. Só para o webhook, numa transação de sistema (sem RLS)."""
    q = sa.select(garmin_connections.c.user_id).where(garmin_connections.c.garmin_user_id == garmin_user_id)
    return conn.execute(q).scalar()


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
