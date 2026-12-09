"""Perfil, tênis, metas e treinos planejados. O Garmin fica em routers/garmin.py."""

import uuid
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.engine import Connection

from app.auth import CurrentUser, get_current_user
from app.db.schema import goals, planned_workouts
from app.deps import get_conn
from app.repo import _comum as c
from app.repo import notes as notes_repo
from app.repo import planos
from app.repo import profiles as profiles_repo
from app.repo import social as social_repo
from app.calc import agregados as ag
from app.deps import get_tz
from app import mover
from app.repo import runs as runs_repo
from app.schemas import (CopiarSemanaIn, GoalIn, GoalPatch, MoverIn, PlannedIn, PlannedPatch, ProfilePatch, ShoeIn,
                         ShoePatch)

router = APIRouter(prefix="/api")


def _id(v: str, oque: str) -> uuid.UUID:
    i = c.uid(v)
    if i is None:
        raise HTTPException(404, f"{oque} não encontrado")
    return i


def _ou_404(v, oque: str):
    if not v:
        raise HTTPException(404, f"{oque} não encontrado")
    return v


# ---------------------------------------------------------------- perfil

@router.patch("/me", tags=["perfil"])
def atualizar_perfil(dados: ProfilePatch, user: CurrentUser = Depends(get_current_user),
                     conn: Connection = Depends(get_conn, scope="function")):
    campos = dados.model_dump(exclude_unset=True)
    p = profiles_repo.atualizar(conn, user.id, campos)
    if "display_name" in campos:  # o nome do perfil público acompanha
        social_repo.atualizar_perfil_publico(conn, user.id, {"display_name": campos["display_name"]})
    return p | {"email": user.email}


# ---------------------------------------------------------------- tênis

@router.get("/shoes", tags=["tênis"])
def listar_tenis(user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    return notes_repo.listar_tenis(conn, user.id)


@router.post("/shoes", status_code=201, tags=["tênis"])
def criar_tenis(dados: ShoeIn, user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    return notes_repo.criar_tenis(conn, user.id, dados.model_dump())


@router.patch("/shoes/{shoe_id}", tags=["tênis"])
def atualizar_tenis(shoe_id: str, dados: ShoePatch, user: CurrentUser = Depends(get_current_user),
                    conn: Connection = Depends(get_conn, scope="function")):
    campos = {k: v for k, v in dados.model_dump(exclude_unset=True).items() if v is not None}
    return _ou_404(notes_repo.atualizar_tenis(conn, user.id, _id(shoe_id, "Tênis"), campos), "Tênis")


@router.delete("/shoes/{shoe_id}", status_code=204, tags=["tênis"])
def apagar_tenis(shoe_id: str, user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    _ou_404(notes_repo.apagar_tenis(conn, user.id, _id(shoe_id, "Tênis")), "Tênis")


# ---------------------------------------------------------------- metas

@router.get("/goals", tags=["metas"])
def listar_metas(user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    return planos.listar_metas(conn, user.id)


@router.post("/goals", status_code=201, tags=["metas"])
def criar_meta(dados: GoalIn, user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    if dados.active:
        planos.desativar_metas(conn, user.id, dados.kind)
    return c.inserir(conn, goals, user.id, dados.model_dump())


@router.patch("/goals/{goal_id}", tags=["metas"])
def atualizar_meta(goal_id: str, dados: GoalPatch, user: CurrentUser = Depends(get_current_user),
                   conn: Connection = Depends(get_conn, scope="function")):
    gid = _id(goal_id, "Meta")
    atual = _ou_404(c.obter(conn, goals, user.id, gid), "Meta")
    campos = dados.model_dump(exclude_unset=True)
    alvo = {"race_distance_m", "target_time_s", "weekly_km", "target_pace_s"}
    if alvo & campos.keys():
        campos["achieved_at"] = None  # alvo novo: vale de novo até ser batido
    if campos.get("active"):
        planos.desativar_metas(conn, user.id, atual["kind"], exceto=gid)
    return c.atualizar(conn, goals, user.id, gid, campos)


@router.delete("/goals/{goal_id}", status_code=204, tags=["metas"])
def apagar_meta(goal_id: str, user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    _ou_404(c.apagar(conn, goals, user.id, _id(goal_id, "Meta")), "Meta")


# ---------------------------------------------------------------- planejados

@router.get("/planned", tags=["planejados"])
def listar_planejados(pendentes: bool = False, user: CurrentUser = Depends(get_current_user),
                      conn: Connection = Depends(get_conn, scope="function")):
    return planos.listar_planejados(conn, user.id, pendentes=pendentes)


@router.post("/planned", status_code=201, tags=["planejados"])
def criar_planejado(dados: PlannedIn, user: CurrentUser = Depends(get_current_user),
                    conn: Connection = Depends(get_conn, scope="function")):
    return c.inserir(conn, planned_workouts, user.id, dados.model_dump())


@router.post("/planned/copiar", tags=["planejados"])
def copiar_semana(dados: CopiarSemanaIn, user: CurrentUser = Depends(get_current_user),
                  conn: Connection = Depends(get_conn, scope="function"), tz: ZoneInfo = Depends(get_tz)):
    de = ag.inicio_semana(dados.de)
    para = sorted({ag.inicio_semana(d) for d in dados.para} - {de})
    if not para:
        raise HTTPException(422, "Escolha uma semana diferente da de origem")
    n = planos.copiar_semana(conn, user.id, ag.meia_noite(de, tz), [ag.meia_noite(p, tz) for p in para], tz)
    return {"criados": n}


@router.post("/planned/mover", tags=["planejados"])
def mover_treino(dados: MoverIn, user: CurrentUser = Depends(get_current_user),
                 conn: Connection = Depends(get_conn, scope="function"), tz: ZoneInfo = Depends(get_tz)):
    """Arrastar no plano para outro dia. Uma corrida feita não vai para o futuro (422)."""
    run = None
    if dados.corrida:
        run = _ou_404(runs_repo.obter(conn, user.id, dados.corrida), "Treino")
    try:
        if dados.planejado:
            p = _ou_404(c.obter(conn, planned_workouts, user.id, dados.planejado), "Treino planejado")
            return {"planejado": mover.mover_planejado(conn, user.id, tz, p, dados.dia, run)}
        return {"corrida": mover.mover_corrida(conn, user.id, tz, run, dados.dia)}
    except mover.NaoPode as e:
        raise HTTPException(422, str(e)) from None


@router.patch("/planned/{planned_id}", tags=["planejados"])
def atualizar_planejado(planned_id: str, dados: PlannedPatch, user: CurrentUser = Depends(get_current_user),
                        conn: Connection = Depends(get_conn, scope="function")):
    pid = _id(planned_id, "Treino planejado")
    atual = _ou_404(c.obter(conn, planned_workouts, user.id, pid), "Treino planejado")
    campos = dados.model_dump(exclude_unset=True)
    ritmo = {k: campos[k] for k in ("target_pace_min_s", "target_pace_max_s") if k in campos}
    if atual["plan_id"] and any(atual[k] != v for k, v in ritmo.items()):
        # ritmo digitado à mão: deixa de acompanhar o tempo alvo do plano
        campos["pace_offset_s"] = None
        if atual["pace_kind"] == "ritmo_10k":
            campos["pace_kind"] = "alvo"
    return c.atualizar(conn, planned_workouts, user.id, pid, campos)


@router.delete("/planned/{planned_id}", status_code=204, tags=["planejados"])
def apagar_planejado(planned_id: str, user: CurrentUser = Depends(get_current_user),
                     conn: Connection = Depends(get_conn, scope="function")):
    _ou_404(c.apagar(conn, planned_workouts, user.id, _id(planned_id, "Treino planejado")), "Treino planejado")
