"""Perfil, tênis, metas, treinos planejados e opções do Garmin."""

import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.engine import Connection

from app.auth import CurrentUser, get_current_user
from app.db.schema import goals, planned_workouts
from app.deps import get_conn
from app.repo import _comum as c
from app.repo import notes as notes_repo
from app.repo import planos
from app.repo import profiles as profiles_repo
from app.schemas import (GarminOpcoesIn, GoalIn, GoalPatch, PlannedIn, PlannedPatch, ProfilePatch, ShoeIn,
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
    return profiles_repo.atualizar(conn, user.id, dados.model_dump(exclude_unset=True)) | {"email": user.email}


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
    return c.inserir(conn, goals, user.id, dados.model_dump())


@router.patch("/goals/{goal_id}", tags=["metas"])
def atualizar_meta(goal_id: str, dados: GoalPatch, user: CurrentUser = Depends(get_current_user),
                   conn: Connection = Depends(get_conn, scope="function")):
    return _ou_404(c.atualizar(conn, goals, user.id, _id(goal_id, "Meta"), dados.model_dump(exclude_unset=True)), "Meta")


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


@router.patch("/planned/{planned_id}", tags=["planejados"])
def atualizar_planejado(planned_id: str, dados: PlannedPatch, user: CurrentUser = Depends(get_current_user),
                        conn: Connection = Depends(get_conn, scope="function")):
    campos = dados.model_dump(exclude_unset=True)
    return _ou_404(c.atualizar(conn, planned_workouts, user.id, _id(planned_id, "Treino planejado"), campos),
                   "Treino planejado")


@router.delete("/planned/{planned_id}", status_code=204, tags=["planejados"])
def apagar_planejado(planned_id: str, user: CurrentUser = Depends(get_current_user),
                     conn: Connection = Depends(get_conn, scope="function")):
    _ou_404(c.apagar(conn, planned_workouts, user.id, _id(planned_id, "Treino planejado")), "Treino planejado")


# ---------------------------------------------------------------- Garmin (a sincronização chega na etapa 4)

@router.patch("/garmin/opcoes", tags=["garmin"])
def opcoes_garmin(dados: GarminOpcoesIn, user: CurrentUser = Depends(get_current_user),
                  conn: Connection = Depends(get_conn, scope="function")):
    g = planos.salvar_opcoes_garmin(conn, user.id, dados.opcoes)
    return _ou_404(g, "Conexão com o Garmin")["settings"]["opcoes"]


@router.delete("/garmin", status_code=204, tags=["garmin"])
def desconectar_garmin(user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    _ou_404(planos.desconectar_garmin(conn, user.id), "Conexão com o Garmin")


@router.post("/garmin/conectar", tags=["garmin"])
@router.post("/garmin/sync", tags=["garmin"])
def garmin_indisponivel(user: CurrentUser = Depends(get_current_user)):
    raise HTTPException(501, "A sincronização com o Garmin ainda não está disponível.")
