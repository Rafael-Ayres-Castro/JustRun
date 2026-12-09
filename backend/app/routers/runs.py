"""Corridas (manuais e do GPS), parciais e anotações."""

import uuid
from datetime import timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.engine import Connection
from sqlalchemy.exc import IntegrityError

from app import mover
from app.auth import CurrentUser, get_current_user
from app.calc import agregados as ag
from app.calc import geo
from app.calc import metricas as m
from app.deps import get_conn, get_tz
from app.repo import _comum as c
from app.repo import notes as notes_repo
from app.repo import planos
from app.repo import runs as runs_repo
from app.schemas import GpsRunIn, NoteIn, RunIn, RunPatch
from app.telas import TIPOS

router = APIRouter(prefix="/api/runs", tags=["corridas"])

# Tolerância da simplificação do percurso guardado (as parciais usam os pontos completos)
TOLERANCIA_PERCURSO_M = 3.0
DISTANCIA_MINIMA_M = 50.0


def _id(v: str) -> uuid.UUID:
    i = c.uid(v)
    if i is None:
        raise HTTPException(404, "Treino não encontrado")
    return i


def _corrida(conn: Connection, user: CurrentUser, run_id: str) -> dict:
    r = runs_repo.obter(conn, user.id, _id(run_id))
    if r is None:
        raise HTTPException(404, "Treino não encontrado")
    return r


def _vincular(conn: Connection, user: CurrentUser, tz: ZoneInfo, run: dict, planned_id: uuid.UUID | None):
    dia = ag.dia_local(run["started_at"], tz)
    planos.vincular_corrida(conn, user.id, run, ag.meia_noite(dia, tz), ag.meia_noite(dia + timedelta(days=1), tz),
                            planned_id)


@router.get("")
def listar(tipo: Literal[tuple(TIPOS)] | None = None, limite: int = Query(50, ge=1, le=500),
           user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    return runs_repo.listar(conn, user.id, tipo=tipo, limite=limite)


@router.post("", status_code=201)
def criar_manual(dados: RunIn, user: CurrentUser = Depends(get_current_user),
                 conn: Connection = Depends(get_conn, scope="function"), tz: ZoneInfo = Depends(get_tz)):
    campos = dados.model_dump(exclude={"planned_workout_id"})
    campos["source"] = "manual"
    r = runs_repo.criar(conn, user.id, campos)
    _vincular(conn, user, tz, r, dados.planned_workout_id)
    return r


@router.post("/gps", status_code=201)
def criar_gps(dados: GpsRunIn, response: Response, user: CurrentUser = Depends(get_current_user),
              conn: Connection = Depends(get_conn, scope="function"), tz: ZoneInfo = Depends(get_tz)):
    existente = runs_repo.obter(conn, user.id, dados.id)
    if existente is not None:  # reenvio da mesma corrida
        response.status_code = 200
        return existente

    serie = m.serie_de_trechos(dados.trechos)
    distancia = serie[-1][0] if serie else 0.0
    if distancia < DISTANCIA_MINIMA_M:
        raise HTTPException(422, "Corrida curta demais para salvar")

    pts = [(p[0], p[1]) for t in dados.trechos for p in m.filtrar_saltos(t)]
    campos = {
        "id": dados.id, "started_at": dados.started_at, "run_type": dados.run_type,
        "title": dados.title, "distance_m": round(distancia, 1),
        "duration_s": dados.duration_s, "elapsed_s": dados.elapsed_s, "source": "gps",
        "route_polyline": geo.encode_polyline(geo.simplificar(pts, TOLERANCIA_PERCURSO_M)),
    }
    try:
        r = runs_repo.criar(conn, user.id, campos, m.parciais_de_serie(serie))
    except IntegrityError:
        raise HTTPException(409, "Este id de corrida já existe") from None
    _vincular(conn, user, tz, r, dados.planned_workout_id)
    return r


@router.get("/{run_id}")
def obter(run_id: str, user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    r = _corrida(conn, user, run_id)
    return r | {"splits": runs_repo.parciais(conn, user.id, [r["id"]])[r["id"]],
                "note": notes_repo.obter(conn, user.id, r["id"])}


@router.patch("/{run_id}")
def atualizar(run_id: str, dados: RunPatch, user: CurrentUser = Depends(get_current_user),
              conn: Connection = Depends(get_conn, scope="function"), tz: ZoneInfo = Depends(get_tz)):
    r = _corrida(conn, user, run_id)
    # title nulo = o app mostra o nome do tipo, que acompanha se o tipo mudar
    campos = dados.model_dump(exclude_unset=True)
    novo = {**r, **campos}
    if novo["source"] != "manual" and ({"distance_m", "duration_s"} & campos.keys()):
        raise HTTPException(422, "Distância e tempo só mudam em treinos lançados à mão")
    p = m.ritmo(novo["distance_m"], novo["duration_s"])
    if p is not None and not 120 <= p <= 1200:
        raise HTTPException(422, "Distância e tempo não batem")
    run = runs_repo.atualizar(conn, user.id, r["id"], campos)
    # outro dia: sai do planejado antigo e cumpre o pendente do dia novo, se houver
    if "started_at" in campos and ag.dia_local(r["started_at"], tz) != ag.dia_local(run["started_at"], tz):
        mover.revincular(conn, user.id, tz, run)
    return run


@router.delete("/{run_id}", status_code=204)
def apagar(run_id: str, user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    if not runs_repo.apagar(conn, user.id, _id(run_id)):
        raise HTTPException(404, "Treino não encontrado")


# ---------------------------------------------------------------- anotação

@router.get("/{run_id}/note")
def obter_nota(run_id: str, user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    r = _corrida(conn, user, run_id)
    return notes_repo.obter(conn, user.id, r["id"])


@router.put("/{run_id}/note")
def salvar_nota(run_id: str, dados: NoteIn, user: CurrentUser = Depends(get_current_user),
                conn: Connection = Depends(get_conn, scope="function")):
    r = _corrida(conn, user, run_id)
    if dados.shoe_id and notes_repo.obter_tenis(conn, user.id, dados.shoe_id) is None:
        raise HTTPException(422, "Tênis não encontrado")
    return notes_repo.salvar(conn, user.id, r["id"], dados.model_dump())


@router.delete("/{run_id}/note", status_code=204)
def apagar_nota(run_id: str, user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    r = _corrida(conn, user, run_id)
    if not notes_repo.apagar(conn, user.id, r["id"]):
        raise HTTPException(404, "Este treino não tem anotação")
