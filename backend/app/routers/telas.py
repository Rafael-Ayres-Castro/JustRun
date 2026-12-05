"""Um endpoint por tela: devolve tudo o que ela mostra, já calculado."""

from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.engine import Connection

from app import telas
from app.auth import CurrentUser, get_current_user
from app.deps import get_conn, get_tz
from app.repo import _comum as c

router = APIRouter(prefix="/api/telas", tags=["telas"])


def get_ctx(user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function"),
            tz: ZoneInfo = Depends(get_tz)) -> telas.Ctx:
    return telas.Ctx(conn, user.id, tz)


@router.get("/hoje")
def hoje(ctx: telas.Ctx = Depends(get_ctx)):
    return telas.hoje(ctx)


@router.get("/treinos")
def treinos(filtro: str = "todos", semanas: int = Query(4, ge=1, le=520), ctx: telas.Ctx = Depends(get_ctx)):
    return telas.treinos(ctx, filtro, semanas)


@router.get("/calendario")
def calendario(ano: int = Query(ge=2000, le=2100), mes: int = Query(ge=1, le=12), filtro: str = "todos",
               ctx: telas.Ctx = Depends(get_ctx)):
    return telas.calendario(ctx, ano, mes, filtro)


@router.get("/treino/{run_id}")
def treino(run_id: str, ctx: telas.Ctx = Depends(get_ctx)):
    i = c.uid(run_id)
    r = telas.treino(ctx, i) if i else None
    if r is None:
        raise HTTPException(404, "Treino não encontrado")
    return r


@router.get("/anotar/{run_id}")
def anotar(run_id: str, ctx: telas.Ctx = Depends(get_ctx)):
    i = None if run_id == "novo" else c.uid(run_id)
    d = telas.anotar(ctx, i) if run_id == "novo" or i else None
    if d is None:
        raise HTTPException(404, "Treino não encontrado")
    return d


@router.get("/evolucao")
def evolucao(periodo: Literal["3M", "6M", "1A"] = "3M", ctx: telas.Ctx = Depends(get_ctx)):
    return telas.evolucao(ctx, periodo)


@router.get("/garmin")
def garmin(ctx: telas.Ctx = Depends(get_ctx)):
    return telas.garmin(ctx)


@router.get("/corrida")
def corrida(ctx: telas.Ctx = Depends(get_ctx)):
    return telas.corrida(ctx)
