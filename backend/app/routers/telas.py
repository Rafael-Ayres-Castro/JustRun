"""Um endpoint por tela: devolve tudo o que ela mostra, já calculado."""

from datetime import date
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.engine import Connection

from app import social, telas
from app.auth import CurrentUser, get_current_user
from app.deps import get_conn, get_tz
from app.repo import _comum as c
from app.repo import notes as notes_repo
from app.repo import planos
from app.repo import profiles as profiles_repo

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
def anotar(run_id: str, planejado: str | None = None, ctx: telas.Ctx = Depends(get_ctx)):
    """`planejado`: lançar à mão um treino do plano (o formulário já vem preenchido com ele)."""
    i = None if run_id == "novo" else c.uid(run_id)
    d = telas.anotar(ctx, i, c.uid(planejado) if planejado else None) if run_id == "novo" or i else None
    if d is None:
        raise HTTPException(404, "Treino não encontrado")
    return d


@router.get("/evolucao")
def evolucao(periodo: Literal["3M", "6M", "1A"] = "3M", ctx: telas.Ctx = Depends(get_ctx)):
    return telas.evolucao(ctx, periodo)


@router.get("/plano")
def plano(semana: date | None = None, ctx: telas.Ctx = Depends(get_ctx)):
    return telas.plano(ctx, semana)


@router.get("/metas")
def metas(ctx: telas.Ctx = Depends(get_ctx)):
    return telas.metas(ctx)


@router.get("/garmin")
def garmin(ctx: telas.Ctx = Depends(get_ctx)):
    return telas.garmin(ctx)


@router.get("/prova")
def prova(ctx: telas.Ctx = Depends(get_ctx)):
    return telas.prova(ctx)


@router.get("/perfil")
def perfil(ctx: telas.Ctx = Depends(get_ctx)):
    sctx = social.Ctx(ctx.conn, ctx.user_id, ctx.tz)
    meta = planos.meta_ativa(ctx.conn, ctx.user_id, "weekly_distance")
    return social.meu_perfil(sctx, profiles_repo.get_or_create(ctx.conn, ctx.user_id),
                             notes_repo.listar_tenis(ctx.conn, ctx.user_id), telas.meta_semanal_km(ctx),
                             meta["id"] if meta else None)
