"""Plano de prova: criar a partir de um modelo, mudar o tempo alvo, a data ou os testes, apagar.

POST /api/planos/gerar é o lugar do plano montado por IA: o formato do pedido já existe
(GerarPlanoIn), mas a rota responde 501 até a geração ficar pronta.
"""

from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.engine import Connection

from app import prova as pv
from app.auth import CurrentUser, get_current_user
from app.calc import agregados as ag
from app.deps import get_conn, get_tz
from app.repo import _comum as c
from app.repo import planos
from app.schemas import GerarPlanoIn, PlanoIn, PlanoPatch

router = APIRouter(prefix="/api/planos", tags=["plano de prova"])


def _resposta(plan: dict) -> dict:
    return {k: plan[k] for k in ("id", "title", "template", "race_distance_m", "target_time_s", "start_date",
                                 "race_date", "goal_id", "tests", "active")}


def _do_usuario(plan_id: str, user: CurrentUser, conn: Connection) -> dict:
    i = c.uid(plan_id)
    plan = planos.obter_plano(conn, user.id, i) if i else None
    if plan is None:
        raise HTTPException(404, "Plano não encontrado")
    return plan


@router.post("", status_code=201)
def criar(dados: PlanoIn, user: CurrentUser = Depends(get_current_user),
          conn: Connection = Depends(get_conn, scope="function"), tz: ZoneInfo = Depends(get_tz)):
    try:
        plan = pv.criar(conn, user.id, tz, modelo=dados.modelo, race_date=dados.race_date,
                        target_time_s=dados.target_time_s, substituir=dados.substituir)
    except pv.PlanoExiste:
        raise HTTPException(409, "Você já tem um plano de prova. Apague o atual para começar outro.")
    except pv.DataInvalida as e:
        raise HTTPException(422, str(e))
    return _resposta(plan)


@router.post("/gerar", status_code=501)
def gerar(dados: GerarPlanoIn, user: CurrentUser = Depends(get_current_user)):
    raise HTTPException(501, "Gerar plano com IA ainda está em construção.")


@router.patch("/{plan_id}")
def atualizar(plan_id: str, dados: PlanoPatch, user: CurrentUser = Depends(get_current_user),
              conn: Connection = Depends(get_conn, scope="function"), tz: ZoneInfo = Depends(get_tz)):
    plan = _do_usuario(plan_id, user, conn)
    hoje = ag.dia_local(c.agora(), tz)
    try:
        plan = pv.atualizar(conn, user.id, tz, plan, hoje=hoje, target_time_s=dados.target_time_s,
                            race_date=dados.race_date, testes=dados.testes)
    except pv.DataInvalida as e:
        raise HTTPException(422, str(e))
    return _resposta(plan)


@router.delete("/{plan_id}", status_code=204)
def apagar(plan_id: str, user: CurrentUser = Depends(get_current_user),
           conn: Connection = Depends(get_conn, scope="function")):
    pv.apagar(conn, user.id, _do_usuario(plan_id, user, conn))
