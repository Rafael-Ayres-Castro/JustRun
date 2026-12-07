"""Plano de prova: criar a partir de um modelo, mudar tempo alvo ou data, ler os testes.

Os treinos do plano são planejados comuns (planned_workouts com plan_id). Cada um guarda o
tipo de ritmo (pace_kind) e o deslocamento sobre o ritmo de prova (pace_offset_s), então
mudar o tempo alvo só recalcula target_pace_min_s/max_s dos que ainda não aconteceram.
"""

import uuid
from datetime import date, timedelta
from zoneinfo import ZoneInfo

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from app import plano_modelo as pm
from app.calc import agregados as ag
from app.db.schema import goals, planned_workouts
from app.repo import _comum as c
from app.repo import planos


class PlanoExiste(Exception):
    pass


class DataInvalida(ValueError):
    pass


def ritmo_prova(plan: dict) -> float:
    return pm.ritmo_prova(plan["target_time_s"], plan["race_distance_m"])


def _faixa(p: dict, ritmo_s: float, distancia_m: float) -> dict:
    a, b = pm.faixa(p["pace_kind"], p["pace_offset_s"], ritmo_s, distancia_m)
    return {"target_pace_min_s": a, "target_pace_max_s": b}


def _recalculavel(p: dict) -> bool:
    """Ritmo que segue o tempo alvo (o que a pessoa digitou à mão fica como está)."""
    return p["pace_offset_s"] is not None or p["pace_kind"] == "ritmo_10k"


# ---------------------------------------------------------------- criar, mudar, apagar

def conflitos(conn: Connection, user_id: uuid.UUID, tz: ZoneInfo, de: date, ate: date) -> int:
    """Planejados avulsos por fazer entre as datas: saem quando o plano entra."""
    ps = planos.listar_planejados(conn, user_id, desde=ag.meia_noite(de, tz),
                                  ate=ag.meia_noite(ate + timedelta(days=1), tz), pendentes=True)
    return sum(1 for p in ps if p["plan_id"] is None)


def criar(conn: Connection, user_id: uuid.UUID, tz: ZoneInfo, *, modelo: str, race_date: date,
          target_time_s: int, substituir: bool = True) -> dict:
    if race_date.weekday() != 6:
        raise DataInvalida("A prova precisa cair num domingo.")
    if planos.plano_ativo(conn, user_id):
        raise PlanoExiste()
    g = pm.gerar(modelo, race_date, target_time_s)
    inicio, fim = g["start_date"], g["race_date"]
    if substituir:
        planos.apagar_planejados_avulsos(conn, user_id, ag.meia_noite(inicio, tz),
                                         ag.meia_noite(fim + timedelta(days=1), tz))

    # A meta de prova acompanha o plano (substitui a anterior do mesmo tipo)
    planos.desativar_metas(conn, user_id, "race_time")
    meta = c.inserir(conn, goals, user_id, {
        "kind": "race_time", "title": g["title"], "race_distance_m": g["race_distance_m"],
        "target_time_s": g["target_time_s"], "target_date": fim, "active": True,
    })
    plan = planos.inserir_plano(conn, user_id, {
        k: g[k] for k in ("title", "template", "race_distance_m", "target_time_s", "start_date",
                          "race_date", "weeks", "tests")
    } | {"goal_id": meta["id"], "active": True})

    ritmo_s = ritmo_prova(plan)
    linhas = []
    for t in g["treinos"]:
        linha = {k: t[k] for k in ("plan_week", "run_type", "title", "target_distance_m", "notes",
                                   "pace_kind", "pace_offset_s")}
        linhas.append(linha | _faixa(t, ritmo_s, plan["race_distance_m"]) | {
            "id": uuid.uuid4(), "user_id": user_id, "plan_id": plan["id"],
            "scheduled_for": c.para_utc(ag.meia_noite(t["dia"], tz)),
        })
    conn.execute(sa.insert(planned_workouts), linhas)
    return plan


def atualizar(conn: Connection, user_id: uuid.UUID, tz: ZoneInfo, plan: dict, *, hoje: date,
              target_time_s: int | None = None, race_date: date | None = None,
              testes: dict[str, int | None] | None = None) -> dict:
    campos: dict = {}
    if race_date is not None and race_date != plan["race_date"]:
        if race_date.weekday() != 6:
            raise DataInvalida("A prova precisa cair num domingo.")
        delta = race_date - plan["race_date"]
        # Todos os treinos andam junto (aritmética no horário local)
        for p in planos.treinos_do_plano(conn, user_id, plan["id"]):
            quando = p["scheduled_for"].astimezone(tz) + delta
            c.atualizar(conn, planned_workouts, user_id, p["id"], {"scheduled_for": quando})
        campos |= {"race_date": race_date, "start_date": plan["start_date"] + delta}
    if target_time_s is not None and target_time_s != plan["target_time_s"]:
        campos["target_time_s"] = int(target_time_s)
    if testes:
        ts = {k: dict(v) for k, v in (plan["tests"] or {}).items()}
        for chave, tempo in testes.items():
            if chave in ts:
                ts[chave]["tempo_s"] = int(tempo) if tempo else None
        campos["tests"] = ts
    if not campos:
        return plan

    novo = planos.atualizar_plano(conn, user_id, plan["id"], campos)
    if "target_time_s" in campos:
        ritmo_s = ritmo_prova(novo)
        corte = ag.meia_noite(hoje, tz)
        for p in planos.treinos_do_plano(conn, user_id, plan["id"]):
            if p["completed_run_id"] is None and p["scheduled_for"] >= corte and _recalculavel(p):
                c.atualizar(conn, planned_workouts, user_id, p["id"], _faixa(p, ritmo_s, novo["race_distance_m"]))
    if plan["goal_id"] and ({"target_time_s", "race_date"} & campos.keys()):
        c.atualizar(conn, goals, user_id, plan["goal_id"], {
            "target_time_s": novo["target_time_s"], "target_date": novo["race_date"], "achieved_at": None,
        })
    return novo


# ---------------------------------------------------------------- leitura

def numero_da_semana(plan: dict, d: date) -> int:
    """1 na semana que começa em start_date; 0 antes; total + 1 depois da prova."""
    n = (d - plan["start_date"]).days // 7 + 1
    return max(0, min(n, len(plan["weeks"]) + 1))


def semana(plan: dict, n: int) -> dict | None:
    return next((w for w in plan["weeks"] if w["n"] == n), None)


def contexto(plan: dict, d: date, hoje: date) -> dict | None:
    """O plano visto de um dia: semana n de N, fase, tipo, observação. None fora do plano."""
    n = numero_da_semana(plan, d)
    w = semana(plan, n)
    if w is None:
        return None
    return {
        "id": plan["id"], "title": plan["title"], "semana": n, "total": len(plan["weeks"]),
        "fase": w["fase"], "tipo": w["tipo"], "obs": w.get("obs"), "km": w.get("km"),
        "inicio": plan["start_date"] + timedelta(weeks=n - 1),
        "race_date": plan["race_date"], "dias_para_prova": (plan["race_date"] - hoje).days,
        "target_time_s": plan["target_time_s"], "ritmo_prova": ritmo_prova(plan),
    }


def teste_do_planejado(plan: dict, p: dict) -> tuple[str, dict] | None:
    """(chave, definição) se o planejado é um dos testes do plano ou a própria prova."""
    if p.get("plan_id") != plan["id"] or p["run_type"] != "prova":
        return None
    for chave, t in (plan["tests"] or {}).items():
        if t["semana"] == p["plan_week"]:
            return chave, t
    if p["plan_week"] == len(plan["weeks"]):
        return "prova", {"semana": p["plan_week"], "distancia_m": plan["race_distance_m"], "nome": plan["title"]}
    return None


def blocos(p: dict, plan: dict, da_semana: list[dict]) -> dict | None:
    """Trechos dentro do treino em outro ritmo ("últimos 3 km em pace de tempo", "2×4 km em
    pace de prova"): o ritmo deles, que o treino em si (limite do longão) não mostra."""
    notas = (p.get("notes") or "").lower()
    if p["run_type"] == "tempo" or p["pace_kind"] in (None, "maximo"):
        return None
    if "pace de prova" in notas and p["run_type"] != "prova":
        return {"rotulo": "Blocos em pace de prova", "ritmo": round(ritmo_prova(plan), 1)}
    if "pace de tempo" in notas:
        sexta = next((x for x in da_semana if x["run_type"] == "tempo" and x["target_pace_min_s"]), None)
        if sexta:
            return {"rotulo": "Blocos em pace de tempo", "ritmo": sexta["target_pace_min_s"]}
    return None


def zona(p: dict) -> dict | None:
    z = pm.zona(p)
    info = next((x for x in pm.ZONAS if x["chave"] == z), None)
    return {"nome": info["nome"], "sensacao": info["sensacao"]} if info else None


def zonas(plan: dict) -> list[dict]:
    ritmo_s = ritmo_prova(plan)
    return [z | {"ritmo_de": ritmo_s + z["de"], "ritmo_ate": ritmo_s + z["ate"]} for z in pm.ZONAS]


def apagar(conn: Connection, user_id: uuid.UUID, plan: dict) -> None:
    planos.apagar_plano(conn, user_id, plan["id"])


def data_sugerida(hoje: date, semanas: int = 27) -> date:
    """Domingo da prova para começar o plano nesta semana (a semana 1 é a atual)."""
    return ag.inicio_semana(hoje) + timedelta(days=7 * (semanas - 1) + 6)


def do_usuario(conn: Connection, user_id: uuid.UUID, cache: dict | None = None) -> dict | None:
    """O plano ativo, lido uma vez por requisição quando há `cache`."""
    if cache is None:
        return planos.plano_ativo(conn, user_id)
    if "plano" not in cache:
        cache["plano"] = planos.plano_ativo(conn, user_id)
    return cache["plano"]


def treinos_da_semana(conn: Connection, user_id: uuid.UUID, plan: dict, n: int, cache: dict) -> list[dict]:
    chave = ("semana", n)
    if chave not in cache:
        q = sa.select(planned_workouts).where(planned_workouts.c.user_id == user_id,
                                              planned_workouts.c.plan_id == plan["id"],
                                              planned_workouts.c.plan_week == n)
        cache[chave] = c.linhas(conn.execute(q))
    return cache[chave]


