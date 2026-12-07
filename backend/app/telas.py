"""O que cada tela do app recebe. Junta os repositórios com os cálculos de app/calc.

Cada função devolve um dict pronto para virar JSON. Datas com hora saem em UTC (ISO 8601);
datas de calendário ("hoje", início da semana) saem como "AAAA-MM-DD" no fuso do usuário.
"""

import math
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy.engine import Connection

from app import cripto
from app import plano_modelo as pm
from app import prova as pv
from app.calc import agregados as ag
from app.calc import balanco as bal
from app.calc import geo
from app.calc import metas as mt
from app.calc import metricas as m
from app.config import get_settings
from app.repo import notes as notes_repo
from app.repo import planos
from app.repo import profiles as profiles_repo
from app.repo import runs as runs_repo

TIPOS = {"regenerativo": "Regenerativo", "leve": "Leve", "longao": "Longão",
         "tempo": "Tempo", "intervalado": "Intervalado", "prova": "Prova"}

# Chaves de race_predictions (Garmin) por distância
CHAVES_PROVA = {5000.0: "5k", 10000.0: "10k", m.MEIA_M: "meia", m.MARATONA_M: "maratona"}

# A previsão do Garmin vale por este tempo; depois, a estimativa vem dos treinos (Riegel)
VALIDADE_GARMIN = timedelta(days=45)
JANELA_ESFORCOS = timedelta(days=90)


@dataclass
class Ctx:
    conn: Connection
    user_id: uuid.UUID
    tz: ZoneInfo
    agora: datetime = field(init=False)
    hoje: date = field(init=False)
    cache: dict = field(init=False, default_factory=dict)  # leituras repetidas numa requisição

    def __post_init__(self):
        self.agora = datetime.now(self.tz)
        self.hoje = self.agora.date()

    def dia(self, d: date) -> datetime:
        return ag.meia_noite(d, self.tz)


def resumo(r: dict) -> dict:
    return {
        "id": r["id"], "title": r["title"] or TIPOS[r["run_type"]], "run_type": r["run_type"],
        "tipo_rotulo": TIPOS[r["run_type"]], "started_at": r["started_at"], "distance_m": r["distance_m"],
        "duration_s": r["duration_s"], "avg_pace_s_per_km": r["avg_pace_s_per_km"], "avg_hr": r["avg_hr"],
        "source": r["source"],
    }


def miniatura(poly: str | None, tolerancia_m: float = 12) -> str | None:
    """Percurso simplificado para as miniaturas das listas (bem menos bytes)."""
    if not poly:
        return None
    return geo.encode_polyline(geo.simplificar(geo.decode_polyline(poly), tolerancia_m))


# ---------------------------------------------------------------- previsões de prova

def _corridas_com_parciais(ctx: Ctx, desde: datetime | None = None) -> list[dict]:
    rs = runs_repo.listar(ctx.conn, ctx.user_id, desde=desde)
    ps = runs_repo.parciais(ctx.conn, ctx.user_id, [r["id"] for r in rs])
    for r in rs:
        r["parciais"] = m.parciais_ou_inteira(r, ps[r["id"]])
    return rs


def melhores_esforcos(rs: list[dict], distancias: tuple[float, ...], desde: datetime | None = None,
                      ate: datetime | None = None) -> dict[float, tuple[float, dict]]:
    """{distância: (melhor tempo, corrida)} entre as corridas de [desde, ate)."""
    out: dict[float, tuple[float, dict]] = {}
    for r in rs:
        if (desde and r["started_at"] < desde) or (ate and r["started_at"] >= ate):
            continue
        for d in distancias:
            t = m.melhor_trecho(r["parciais"], d)
            if t is not None and (d not in out or t < out[d][0]):
                out[d] = (t, r)
    return out


def previsao(ctx: Ctx, rs: list[dict], distancia_m: float, quando: datetime) -> tuple[float | None, str | None]:
    """Previsão para a distância em `quando`: a do Garmin se recente; senão, Riegel sobre os
    melhores trechos de 5 a 15 km dos 90 dias anteriores."""
    chave = CHAVES_PROVA.get(float(distancia_m))
    if chave:
        s = planos.saude_recente(ctx.conn, ctx.user_id, ate=quando.astimezone(ctx.tz).date(), com="race_predictions")
        if s and s["race_predictions"] and s["race_predictions"].get(chave) \
                and ctx.dia(s["day"]) > quando - VALIDADE_GARMIN:
            return float(s["race_predictions"][chave]), "garmin"
    esf = melhores_esforcos(rs, (5000.0, 10000.0, 15000.0), quando - JANELA_ESFORCOS, quando)
    p = m.prever({d: t for d, (t, _) in esf.items()}, distancia_m)
    return (p, "estimativa") if p else (None, None)


def _meta_prova(ctx: Ctx, rs: list[dict], g: dict | None = None) -> dict | None:
    g = g or planos.meta_ativa(ctx.conn, ctx.user_id, "race_time")
    if g is None:
        return None
    dist = g["race_distance_m"]
    atual, fonte = previsao(ctx, rs, dist, ctx.agora)
    inicial, _ = previsao(ctx, rs, dist, g["created_at"])
    return {
        "id": g["id"], "title": g["title"] or "Meta de prova", "race_distance_m": dist,
        "target_time_s": g["target_time_s"], "target_date": g["target_date"],
        "prazo_rotulo": ag.prazo_rotulo(g["target_date"]),
        "previsao_s": atual, "fonte": fonte, "previsao_inicial_s": inicial,
        "falta_s": atual - g["target_time_s"] if atual else None,
        "progresso": ag.progresso(inicial, atual, g["target_time_s"]),
        "ritmo_alvo": g["target_time_s"] / (dist / 1000),
        "ritmo_atual": atual / (dist / 1000) if atual else None,
    }


def meta_semanal_km(ctx: Ctx) -> float | None:
    g = planos.meta_ativa(ctx.conn, ctx.user_id, "weekly_distance")
    if g:
        return g["weekly_km"]
    return profiles_repo.get_or_create(ctx.conn, ctx.user_id).get("weekly_goal_km")


def _garmin_curto(ctx: Ctx) -> dict:
    g = planos.conexao_garmin(ctx.conn, ctx.user_id)
    if g is None:
        return {"conectado": False, "ultima_sync": None, "auto": False}
    # "auto": o app sincroniza sozinho ao abrir (a Personal API não avisa quando há corrida nova)
    auto = g["method"] == "personal_api" and (g["settings"] or {}).get("opcoes", {}).get("auto", True) \
        and g["last_sync_status"] != "chave_recusada"
    return {"conectado": True, "ultima_sync": g["last_sync_at"], "auto": bool(auto)}


def planejado(p: dict) -> dict:
    return {k: p[k] for k in ("id", "scheduled_for", "run_type", "title", "target_distance_m",
                              "target_pace_min_s", "target_pace_max_s", "location", "notes",
                              "plan_id", "plan_week", "pace_kind", "pace_offset_s")} \
        | {"tipo_rotulo": TIPOS[p["run_type"]]}


def casar_planejados(ctx: Ctx, ps: list[dict], rs: list[dict]) -> list[dict]:
    """Cada planejado com a corrida que o cumpriu e o status (feito, perdido, hoje, futuro).

    Vale a corrida vinculada (completed_run_id). Sem vínculo, serve uma corrida do mesmo dia
    (de preferência do mesmo tipo) que não cumpriu outro planejado: um treino lançado à mão
    ou importado depois também conta.
    """
    por_id = {r["id"]: r for r in rs}
    usadas = {p["completed_run_id"] for p in ps if p["completed_run_id"]}
    out = []
    for p in ps:
        dia = ag.dia_local(p["scheduled_for"], ctx.tz)
        run = None
        if p["completed_run_id"]:
            run = por_id.get(p["completed_run_id"]) or runs_repo.obter(ctx.conn, ctx.user_id, p["completed_run_id"])
        else:
            cands = [r for r in rs if r["id"] not in usadas and ag.dia_local(r["started_at"], ctx.tz) == dia]
            run = next((r for r in cands if r["run_type"] == p["run_type"]), cands[0] if cands else None)
            if run:
                usadas.add(run["id"])
        st = "feito" if run else "perdido" if dia < ctx.hoje else "hoje" if dia == ctx.hoje else "futuro"
        out.append({"p": p, "run": run, "status": st, "dia": dia})
    return out


def comparar_plano(p: dict, run: dict, trecho_ritmo: float | None = None) -> dict:
    """Real contra o planejado: fração da distância e como ficou o ritmo.

    O ritmo médio só diz algo quando o treino é todo no mesmo ritmo:
    - limite (recovery, longão leve): mais lento é ok; só avisa se passou do limite;
    - tiro e alvo (tiros, tempo run): a média inclui aquecimento e trotes, então não compara;
    - teste e prova: compara o melhor trecho da distância (`trecho_ritmo`) com o alvo;
    - planejado avulso (sem pace_kind): a faixa digitada, ±3 s.
    """
    out: dict = {"distancia": run["distance_m"] / p["target_distance_m"] if p["target_distance_m"] else None,
                 "ritmo": None}
    pace = run["avg_pace_s_per_km"]
    a, b = p["target_pace_min_s"], p["target_pace_max_s"]
    kind = p.get("pace_kind")
    if kind == "limite":
        if pace and a:
            out["ritmo"] = "rapido" if pace < a - 5 else "no_alvo"
    elif p["run_type"] == "prova" and kind in ("alvo", "ritmo_10k", "maximo"):
        if trecho_ritmo and a and kind != "maximo":
            out["ritmo"] = "rapido" if trecho_ritmo < a - 3 else "lento" if trecho_ritmo > a + 5 else "no_alvo"
    elif kind is None and pace and (a or b):
        lo, hi = a or b, b or a
        out["ritmo"] = "rapido" if pace < lo - 3 else "lento" if pace > hi + 3 else "no_alvo"
    return out


def _resultado_teste(ctx: Ctx, run: dict, distancia_m: float) -> float | None:
    """Tempo do melhor trecho contínuo da distância dentro da corrida (sem aquecimento)."""
    if run["distance_m"] < distancia_m * 0.98:
        return None
    ps = runs_repo.parciais(ctx.conn, ctx.user_id, [run["id"]])[run["id"]]
    t = m.melhor_trecho(m.parciais_ou_inteira(run, ps), distancia_m)
    if t is None and run["distance_m"] >= distancia_m:  # treino manual: a corrida inteira
        t = run["duration_s"] * distancia_m / run["distance_m"]
    return t


def item_plano(c: dict, ctx: Ctx | None = None) -> dict:
    p, run = c["p"], c["run"]
    out = planejado(p) | {"status": c["status"], "run": resumo(run) if run else None,
                          "zona": None, "blocos": None, "teste": None}
    trecho = None
    plan = pv.do_usuario(ctx.conn, ctx.user_id, ctx.cache) if ctx and p.get("plan_id") else None
    if plan and plan["id"] == p["plan_id"]:
        out["zona"] = pv.zona(p)
        semana_p = pv.treinos_da_semana(ctx.conn, ctx.user_id, plan, p["plan_week"], ctx.cache)
        out["blocos"] = pv.blocos(p, plan, semana_p)
        t = pv.teste_do_planejado(plan, p)
        if t:
            chave, defn = t
            auto = _resultado_teste(ctx, run, defn["distancia_m"]) if run else None
            manual = defn.get("tempo_s")
            tempo = manual or auto
            trecho = tempo / (defn["distancia_m"] / 1000) if tempo else None
            out["teste"] = {"chave": chave, "nome": defn["nome"], "distancia_m": defn["distancia_m"],
                            "tempo_s": tempo, "fonte": "manual" if manual else "garmin" if auto else None}
    out["comparacao"] = comparar_plano(p, run, trecho) if run else None
    return out


def _ritmos_sugeridos(ctx: Ctx) -> dict[str, list[float]]:
    """Faixa de ritmo para cada tipo, pela mediana dos últimos 90 dias (±10 s, de 5 em 5 s)."""
    rs = runs_repo.listar(ctx.conn, ctx.user_id, desde=ctx.agora - timedelta(days=90))
    out = {}
    for t in TIPOS:
        ps = sorted(r["avg_pace_s_per_km"] for r in rs if r["run_type"] == t and r["avg_pace_s_per_km"])
        if ps:
            med = ps[len(ps) // 2]
            out[t] = [5 * round((med - 10) / 5), 5 * round((med + 10) / 5)]
    return out


# ---------------------------------------------------------------- Hoje

def hoje(ctx: Ctx) -> dict:
    seg = ag.inicio_semana(ctx.hoje)
    fim = seg + timedelta(days=7)
    da_semana = sorted(runs_repo.listar(ctx.conn, ctx.user_id, desde=ctx.dia(seg), ate=ctx.dia(fim)),
                       key=lambda r: r["started_at"])
    pendentes = planos.listar_planejados(ctx.conn, ctx.user_id, desde=ctx.dia(ctx.hoje), pendentes=True)
    na_semana = [p for p in pendentes if p["scheduled_for"] < ctx.dia(fim)]
    km_dia = ag.km_por_dia(da_semana, ctx.tz)

    dias = []
    for i in range(7):
        d = seg + timedelta(days=i)
        p = next((x for x in na_semana if ag.dia_local(x["scheduled_for"], ctx.tz) == d), None)
        dias.append({
            "data": d, "rotulo": ag.DIAS_CURTOS[i], "km": km_dia.get(d, 0.0),
            "planejado_km": (p["target_distance_m"] or 0) / 1000 if p and not km_dia.get(d) else 0.0,
            "hoje": d == ctx.hoje,
        })

    ultimos = runs_repo.listar(ctx.conn, ctx.user_id, limite=1, com_percurso=True)
    ultimo = ultimos[0] if ultimos else None

    # Treino do dia: o planejado de hoje (por fazer ou feito) ou descanso, mais o próximo
    de_hoje = planos.listar_planejados(ctx.conn, ctx.user_id, desde=ctx.dia(ctx.hoje),
                                       ate=ctx.dia(ctx.hoje + timedelta(days=1)))
    corridas_hoje = [r for r in da_semana if ag.dia_local(r["started_at"], ctx.tz) == ctx.hoje]
    casados = casar_planejados(ctx, de_hoje, corridas_hoje)
    por_fazer = [c for c in casados if c["status"] == "hoje"]
    feitos = [c for c in casados if c["status"] == "feito"]
    depois = next((p for p in pendentes if ag.dia_local(p["scheduled_for"], ctx.tz) > ctx.hoje), None)
    if por_fazer:
        do_dia = {"estado": "hoje", "treino": item_plano(por_fazer[0], ctx)}
    elif feitos:
        do_dia = {"estado": "feito", "treino": item_plano(feitos[0], ctx)}
    else:
        do_dia = {"estado": "descanso", "treino": None, "correu_hoje": bool(corridas_hoje)}
    do_dia["proximo"] = planejado(depois) if depois else None
    do_dia["tem_plano"] = bool(pendentes or de_hoje)
    plan = pv.do_usuario(ctx.conn, ctx.user_id, ctx.cache)
    do_dia["plano"] = pv.contexto(plan, ctx.hoje, ctx.hoje) if plan else None

    g = planos.meta_ativa(ctx.conn, ctx.user_id, "race_time")
    desde = min(ctx.agora, g["created_at"]) - JANELA_ESFORCOS if g else ctx.agora
    rs = _corridas_com_parciais(ctx, desde) if g else []

    return {
        "semana": {
            "km": sum(r["distance_m"] for r in da_semana) / 1000,
            "meta_km": meta_semanal_km(ctx),
            "feitos": len(da_semana), "total": len(da_semana) + len(na_semana),
            "segmentos": [r["distance_m"] / 1000 for r in da_semana],
            "dias": dias,
        },
        "ultimo": resumo(ultimo) | {"percurso": ultimo["route_polyline"]} if ultimo else None,
        "treino_do_dia": do_dia,
        "meta": _meta_prova(ctx, rs),
        "garmin": _garmin_curto(ctx),
    }


# ---------------------------------------------------------------- Treinos

def treinos(ctx: Ctx, filtro: str | None, semanas: int) -> dict:
    tipo = filtro if filtro in TIPOS else None
    todos = runs_repo.listar(ctx.conn, ctx.user_id, tipo=tipo)
    grupos = ag.agrupar_semanas(todos, ctx.tz)
    visiveis = grupos[:semanas]

    ids = {r["id"] for s in visiveis for r in s["runs"]}
    if visiveis:
        ultima = visiveis[-1]["inicio"]
        com_poly = runs_repo.listar(ctx.conn, ctx.user_id, tipo=tipo, desde=ctx.dia(ultima), com_percurso=True)
        polys = {r["id"]: r["route_polyline"] for r in com_poly if r["id"] in ids}
    else:
        polys = {}

    ult30 = [r for r in todos if r["started_at"] >= ctx.agora - timedelta(days=30)]
    return {
        "totais": ag.totais(ult30),
        "semanas": [{"inicio": s["inicio"], "km": s["km"],
                     "runs": [resumo(r) | {"percurso": miniatura(polys.get(r["id"]))} for r in s["runs"]]}
                    for s in visiveis],
        "tem_mais": len(grupos) > len(visiveis),
        "esta_semana": ag.inicio_semana(ctx.hoje),
    }


def calendario(ctx: Ctx, ano: int, mes: int, filtro: str | None) -> dict:
    tipo = filtro if filtro in TIPOS else None
    primeiro = date(ano, mes, 1)
    inicio = ag.inicio_semana(primeiro)
    ultimo_dia = ag.soma_meses(primeiro, 1) - timedelta(days=1)
    n = math.ceil(((ultimo_dia - inicio).days + 1) / 7) * 7
    fim = inicio + timedelta(days=n)

    rs = runs_repo.listar(ctx.conn, ctx.user_id, tipo=tipo, desde=ctx.dia(inicio), ate=ctx.dia(fim))
    por_dia: dict[date, list[dict]] = {}
    for r in rs:
        por_dia.setdefault(ag.dia_local(r["started_at"], ctx.tz), []).append(r)
    planos_mes = [p for p in planos.listar_planejados(ctx.conn, ctx.user_id, desde=ctx.dia(max(inicio, ctx.hoje)),
                                                      ate=ctx.dia(fim), pendentes=True)
                  if not tipo or p["run_type"] == tipo]

    dias = []
    for i in range(n):
        d = inicio + timedelta(days=i)
        do_mes = d.month == mes
        doDia = por_dia.get(d, []) if do_mes else []
        plan = None
        if do_mes and not doDia:
            plan = next((p for p in planos_mes if ag.dia_local(p["scheduled_for"], ctx.tz) == d), None)
        dias.append({
            "data": d, "n": d.day, "doMes": do_mes, "hoje": d == ctx.hoje, "futuro": d > ctx.hoje,
            "km": sum(r["distance_m"] for r in doDia) / 1000,
            # o dia abre a corrida mais longa dele
            "run_id": max(doDia, key=lambda r: r["distance_m"])["id"] if doDia else None,
            "planejado": {"title": plan["title"]} if plan else None,
        })

    antiga = runs_repo.mais_antiga(ctx.conn, ctx.user_id)
    minimo = antiga.astimezone(ctx.tz).date() if antiga else ctx.hoje
    maximo = ag.soma_meses(ctx.hoje, 1)
    return {
        "ano": ano, "mes": mes, "dias": dias,
        "limites": {"min": f"{minimo.year}-{minimo.month:02d}", "max": f"{maximo.year}-{maximo.month:02d}"},
    }


# ---------------------------------------------------------------- Detalhe do treino

def _limites_zonas(ctx: Ctx) -> list[dict] | None:
    p = profiles_repo.get_or_create(ctx.conn, ctx.user_id)
    fc_max = p.get("max_hr") or (220 - (ctx.hoje.year - p["birth_year"]) if p.get("birth_year") else None)
    return m.limites_zonas(fc_max) if fc_max else None


def treino(ctx: Ctx, run_id: uuid.UUID) -> dict | None:
    r = runs_repo.obter(ctx.conn, ctx.user_id, run_id)
    if r is None:
        return None
    splits = runs_repo.parciais(ctx.conn, ctx.user_id, [r["id"]])[r["id"]]

    zonas = None
    if r["hr_zone_seconds"] and any(r["hr_zone_seconds"]):
        lim = _limites_zonas(ctx) or [{"nome": n, "rotulo": rot, "faixa": ""} for n, rot in m.NOMES_ZONAS]
        zonas = [{"nome": z["nome"], "rotulo": z["rotulo"], "faixa": z["faixa"], "segundos": s}
                 for z, s in zip(lim, r["hr_zone_seconds"])]

    comparacao = None
    if r["avg_pace_s_per_km"]:
        anteriores = runs_repo.listar(ctx.conn, ctx.user_id, tipo=r["run_type"], ate=r["started_at"], limite=30)
        parecido = m.treino_parecido(r, anteriores)
        if parecido:
            comparacao = m.comparar(r, parecido) | {"tipo_rotulo": TIPOS[r["run_type"]].lower()}

    note = notes_repo.obter(ctx.conn, ctx.user_id, r["id"])
    shoe = notes_repo.obter_tenis(ctx.conn, ctx.user_id, note["shoe_id"]) if note and note["shoe_id"] else None

    return resumo(r) | {
        "max_hr": r["max_hr"], "avg_cadence": r["avg_cadence"], "elevation_gain_m": r["elevation_gain_m"],
        "calories": r["calories"], "percurso": r["route_polyline"], "splits": splits, "zonas": zonas,
        "comparacao": comparacao, "note": note,
        "shoe": {"id": shoe["id"], "name": shoe["name"], "km": shoe["km"], "limit_km": shoe["limit_km"]} if shoe else None,
        "sincronizado_em": r["created_at"] if r["source"] == "garmin" else None,
    }


# ---------------------------------------------------------------- Anotar

def anotar(ctx: Ctx, run_id: uuid.UUID | None, planned_id: uuid.UUID | None = None) -> dict | None:
    r = None
    if run_id is not None:
        r = runs_repo.obter(ctx.conn, ctx.user_id, run_id)
        if r is None:
            return None
    note = notes_repo.obter(ctx.conn, ctx.user_id, r["id"]) if r else None
    tenis = [s for s in notes_repo.listar_tenis(ctx.conn, ctx.user_id)
             if not s["retired"] or (note and note["shoe_id"] == s["id"])]
    local = None
    if r:
        ps = planos.listar_planejados(ctx.conn, ctx.user_id)
        local = next((p["location"] for p in ps if p["completed_run_id"] == r["id"]), None)
    return {
        "run": resumo(r) | {"local": local} if r else None,
        "note": note,
        "shoes": [{"id": s["id"], "name": s["name"], "km": s["km"], "limit_km": s["limit_km"]} for s in tenis],
        # treino novo abre como "leve" no formulário
        "tenis_sugerido": notes_repo.tenis_sugerido(ctx.conn, ctx.user_id, r["run_type"] if r else "leve"),
        "planejado": _planejado_por_fazer(ctx, planned_id) if planned_id and r is None else None,
    }


def _planejado_por_fazer(ctx: Ctx, planned_id: uuid.UUID) -> dict | None:
    ps = [p for p in planos.listar_planejados(ctx.conn, ctx.user_id, pendentes=True) if p["id"] == planned_id]
    return planejado(ps[0]) if ps else None


# ---------------------------------------------------------------- Evolução

RECORDES = ((1000.0, "1 km"), (5000.0, "5 km"), (10000.0, "10 km"), (16000.0, "16 km"), (m.MEIA_M, "21,1 km"))
COM_PREVISAO = (5000.0, 10000.0, m.MEIA_M)


def _fim_do_mes(ctx: Ctx, primeiro: date) -> datetime:
    return min(ctx.agora, ctx.dia(ag.soma_meses(primeiro, 1)) - timedelta(seconds=1))


def evolucao(ctx: Ctx, periodo: str) -> dict:
    rs = _corridas_com_parciais(ctx)
    intervalos = ag.baldes(periodo, ctx.hoje)
    pontos = ag.volume_e_ritmo(rs, intervalos, ctx.tz)
    d_tot = sum(p["d"] for p in pontos)
    t_tot = sum(p["t"] for p in pontos)
    janela = {"3M": "3 meses", "6M": "6 meses", "1A": "12 meses"}[periodo]
    primeiro_ritmo = next((p["ritmo"] for p in pontos if p["ritmo"]), None)

    # Previsão da meta: fim de cada um dos últimos 6 meses (o atual vai até agora) + projeção
    meta = _meta_prova(ctx, rs)
    prev = _historico_prova(ctx, rs, meta) if meta else None

    # Saúde (Garmin)
    s = planos.saude_recente(ctx.conn, ctx.user_id)
    saude = None
    if s:
        vo2 = planos.saude_recente(ctx.conn, ctx.user_id, com="vo2max")
        antes = planos.saude_recente(ctx.conn, ctx.user_id, ate=ctx.hoje - timedelta(days=182), com="vo2max")
        saude = {
            "vo2max": vo2["vo2max"] if vo2 else None, "vo2max_6m_antes": antes["vo2max"] if antes else None,
            "training_status": s["training_status"], "acute_load": s["acute_load"],
            "recovery_hours": s["recovery_hours"], "day": s["day"],
        }

    # Recordes: melhor trecho contínuo de sempre; previsão do Garmin ou de Riegel
    esf = melhores_esforcos(rs, tuple(d for d, _ in RECORDES))
    recordes = []
    for d, rot in RECORDES:
        t, run = esf.get(d, (None, None))
        recordes.append({
            "dist": rot, "distance_m": d, "time_s": t,
            "run_id": run["id"] if run else None,
            "tipo_rotulo": TIPOS[run["run_type"]] if run else None,
            "started_at": run["started_at"] if run else None,
            "previsao_s": previsao(ctx, rs, d, ctx.agora)[0] if d in COM_PREVISAO else None,
            "meta_s": meta["target_time_s"] if meta and abs(meta["race_distance_m"] - d) < 1 else None,
        })

    # Corridas do período e de cada balde (para os gráficos novos)
    ini_periodo = intervalos[0][0]
    no_periodo = [r for r in rs if ag.dia_local(r["started_at"], ctx.tz) >= ini_periodo]
    serie = [{"rotulo": rot, "inicio": ini, "fim": fim - timedelta(days=1), "km": p["km"],
              "ritmo": m.ritmo(p["d"], p["t"]),
              "treinos": sum(1 for r in no_periodo if ini <= ag.dia_local(r["started_at"], ctx.tz) < fim)}
             for (ini, fim, rot), p in zip(intervalos, pontos)]

    recentes = [rot for d, rot in RECORDES if d in esf and esf[d][1]["started_at"] >= ctx.agora - timedelta(days=28)]
    plano_semanas, passados = _plano_vs_realizado(ctx)
    return {
        "periodo": periodo,
        "serie": serie,
        "meta_semanal_km": meta_semanal_km(ctx) if periodo == "3M" else None,
        "por_tipo": _ritmo_por_tipo(ctx, no_periodo, intervalos),
        "corridas": [{"id": r["id"], "km": r["distance_m"] / 1000, "ritmo": r["avg_pace_s_per_km"],
                      "run_type": r["run_type"], "started_at": r["started_at"]}
                     for r in sorted(no_periodo, key=lambda r: r["started_at"]) if r["avg_pace_s_per_km"]],
        "plano": plano_semanas,
        "balanco": bal.balanco(rs, ctx.tz, ctx.agora, meta_semanal_km=meta_semanal_km(ctx),
                               planejados=passados, recordes_recentes=recentes),
        "metas": [_meta_curta(x) for x in _avaliar_metas(ctx, rs)],
        "volume": {
            "titulo": "Volume semanal · 12 semanas" if periodo == "3M" else f"Volume mensal · {janela}",
            "barras": [{"rotulo": p["rotulo"], "km": p["km"]} for p in pontos],
        },
        "ritmo": {
            "medio": m.ritmo(d_tot, t_tot),
            "serie": [p["ritmo"] for p in pontos],
            "ganho_s": round(primeiro_ritmo - pontos[-1]["ritmo"]) if primeiro_ritmo and pontos[-1]["ritmo"] else 0,
            "janela": janela,
        },
        "previsao": prev,
        "saude": saude,
        "recordes": recordes,
    }


def _historico_prova(ctx: Ctx, rs: list[dict], meta: dict) -> dict:
    meses = [ag.soma_meses(ctx.hoje, -i) for i in range(5, -1, -1)]
    hist = [previsao(ctx, rs, meta["race_distance_m"], _fim_do_mes(ctx, mm))[0] for mm in meses]
    validos = [v for v in hist if v]
    return meta | {
        "historico": hist,
        "projecao": ag.projetar(validos) if len(validos) >= 2 else [],
        "meses": meses,
    }


ORDEM_TIPOS = ("leve", "longao", "tempo", "intervalado", "regenerativo")


def _ritmo_por_tipo(ctx: Ctx, rs: list[dict], intervalos) -> list[dict]:
    """Ritmo de cada tipo de treino: no começo do período, agora (últimos 28 dias) e por balde."""
    out = []
    inicio = ctx.dia(intervalos[0][0])
    for t in ORDEM_TIPOS:
        dot = [r for r in rs if r["run_type"] == t]
        if len(dot) < 2:
            continue
        def rit(xs):
            return m.ritmo(sum(r["distance_m"] for r in xs), sum(r["duration_s"] for r in xs))
        antes = rit([r for r in dot if r["started_at"] < inicio + mt.JANELA])
        atual = rit([r for r in dot if r["started_at"] >= ctx.agora - mt.JANELA])
        serie = [rit([r for r in dot if ini <= ag.dia_local(r["started_at"], ctx.tz) < fim]) for ini, fim, _ in intervalos]
        out.append({"run_type": t, "tipo_rotulo": TIPOS[t], "antes": antes, "atual": atual,
                    "ganho_s": round(antes - atual) if antes and atual else None, "serie": serie,
                    "treinos": len(dot)})
    return out


def _plano_vs_realizado(ctx: Ctx, n: int = 8) -> tuple[list[dict], list[dict]]:
    """Últimas `n` semanas: km e treinos planejados contra o que foi feito. Vazio sem plano.

    Devolve também os planejados que já passaram nas últimas 4 semanas, para o balanço."""
    seg = ag.inicio_semana(ctx.hoje)
    ini = seg - timedelta(weeks=n - 1)
    ps = planos.listar_planejados(ctx.conn, ctx.user_id, desde=ctx.dia(ini), ate=ctx.dia(seg + timedelta(days=7)))
    if not ps:
        return [], []
    rs = runs_repo.listar(ctx.conn, ctx.user_id, desde=ctx.dia(ini), ate=ctx.dia(seg + timedelta(days=7)))
    casados = casar_planejados(ctx, ps, rs)
    semanas = []
    for k in range(n):
        s0 = ini + timedelta(weeks=k)
        s1 = s0 + timedelta(days=7)
        cs = [c for c in casados if s0 <= c["dia"] < s1]
        semanas.append({
            "inicio": s0,
            "planejado_km": sum(c["p"]["target_distance_m"] or 0 for c in cs) / 1000,
            "feito_km": sum(r["distance_m"] for r in rs if s0 <= ag.dia_local(r["started_at"], ctx.tz) < s1) / 1000,
            "planejados": len(cs),
            "feitos": sum(1 for c in cs if c["status"] == "feito"),
            "perdidos": sum(1 for c in cs if c["status"] == "perdido"),
        })
    limite = ctx.hoje - timedelta(days=27)
    passados = [{"run_type": c["p"]["run_type"], "feito": c["status"] == "feito"}
                for c in casados if c["status"] in ("feito", "perdido") and c["dia"] >= limite]
    return semanas, passados


# ---------------------------------------------------------------- Plano da semana

def plano(ctx: Ctx, semana: date | None) -> dict:
    seg = ag.inicio_semana(semana or ctx.hoje)
    fim = seg + timedelta(days=7)
    ps = planos.listar_planejados(ctx.conn, ctx.user_id, desde=ctx.dia(seg), ate=ctx.dia(fim))
    rs = runs_repo.listar(ctx.conn, ctx.user_id, desde=ctx.dia(seg), ate=ctx.dia(fim))
    casados = casar_planejados(ctx, ps, rs)
    usadas = {c["run"]["id"] for c in casados if c["run"]}

    dias = []
    for i in range(7):
        d = seg + timedelta(days=i)
        dias.append({
            "data": d, "rotulo": ag.DIAS_CURTOS[i], "hoje": d == ctx.hoje, "passado": d < ctx.hoje,
            "itens": [item_plano(c, ctx) for c in casados if c["dia"] == d],
            "extras": [resumo(r) for r in sorted(rs, key=lambda r: r["started_at"])
                       if r["id"] not in usadas and ag.dia_local(r["started_at"], ctx.tz) == d],
        })

    anterior = planos.listar_planejados(ctx.conn, ctx.user_id, desde=ctx.dia(seg - timedelta(days=7)),
                                        ate=ctx.dia(seg))
    return {
        "semana": seg, "hoje": ctx.hoje, "dias": dias,
        "resumo": {
            "planejado_km": sum(p["target_distance_m"] or 0 for p in ps) / 1000,
            "feito_km": sum(r["distance_m"] for r in rs) / 1000,
            "planejados": len(ps),
            "feitos": sum(1 for c in casados if c["status"] == "feito"),
            "perdidos": sum(1 for c in casados if c["status"] == "perdido"),
        },
        "meta_semanal_km": meta_semanal_km(ctx),
        "anterior_tem_plano": bool(anterior),
        "ritmos_sugeridos": _ritmos_sugeridos(ctx),
        "prova": _prova_da_semana(ctx, seg),
    }


def _prova_da_semana(ctx: Ctx, seg: date) -> dict | None:
    plan = pv.do_usuario(ctx.conn, ctx.user_id, ctx.cache)
    if plan is None:
        return None
    out = pv.contexto(plan, seg, ctx.hoje)
    if out is None:
        # fora das semanas do plano: só o aviso de quando começa ou que terminou
        return {"id": plan["id"], "title": plan["title"], "semana": None,
                "antes": seg < plan["start_date"], "start_date": plan["start_date"], "race_date": plan["race_date"]}
    return out


# ---------------------------------------------------------------- Prova (plano de prova)

def _fases(plan: dict) -> list[dict]:
    out: list[dict] = []
    for w in plan["weeks"]:
        if out and out[-1]["nome"] == w["fase"]:
            out[-1]["ate"] = w["n"]
        else:
            out.append({"nome": w["fase"], "de": w["n"], "ate": w["n"]})
    return out


def _testes(ctx: Ctx, plan: dict, casados: list[dict]) -> list[dict]:
    out = []
    dist = plan["race_distance_m"]
    for chave, t in (plan["tests"] or {}).items():
        c = next((x for x in casados if x["p"]["plan_week"] == t["semana"] and x["p"]["run_type"] == "prova"), None)
        run = c["run"] if c else None
        auto = _resultado_teste(ctx, run, t["distancia_m"]) if run else None
        tempo = t.get("tempo_s") or auto
        prev = pm.riegel(tempo, t["distancia_m"], dist) if tempo else None
        sugestao = None
        if prev and prev > plan["target_time_s"] + 30:
            sugestao = pm.arredondar_meta(prev)
        out.append({
            "chave": chave, "nome": t["nome"], "semana": t["semana"], "distancia_m": t["distancia_m"],
            "data": c["dia"] if c else None, "status": c["status"] if c else "futuro",
            "planned_id": c["p"]["id"] if c else None, "run_id": run["id"] if run else None,
            "tempo_s": tempo, "fonte": "manual" if t.get("tempo_s") else "garmin" if auto else None,
            "auto_s": auto, "previsao_s": prev, "sugestao_s": sugestao,
            "ritmo_alvo": c["p"]["target_pace_min_s"] if c else None,
        })
    return out


def prova(ctx: Ctx) -> dict:
    """A tela do plano de prova: configuração, testes, fases, volume por semana e zonas.
    Sem plano: os modelos para criar um e a data sugerida."""
    plan = pv.do_usuario(ctx.conn, ctx.user_id, ctx.cache)
    modelos = [{"chave": k} | v for k, v in pm.MODELOS.items()]
    if plan is None:
        sugerida = pv.data_sugerida(ctx.hoje)
        inicio = pm.inicio_do_plano(sugerida)
        return {"plano": None, "modelos": modelos, "hoje": ctx.hoje, "data_sugerida": sugerida,
                "conflitos": pv.conflitos(ctx.conn, ctx.user_id, ctx.tz, max(inicio, ctx.hoje), sugerida),
                "meta_atual": _meta_prova(ctx, [])}

    ps = planos.treinos_do_plano(ctx.conn, ctx.user_id, plan["id"])
    fim = plan["race_date"] + timedelta(days=1)
    rs = runs_repo.listar(ctx.conn, ctx.user_id, desde=ctx.dia(plan["start_date"]), ate=ctx.dia(fim))
    casados = casar_planejados(ctx, ps, rs)
    n_atual = pv.numero_da_semana(plan, ctx.hoje)

    semanas = []
    for w in plan["weeks"]:
        ini = plan["start_date"] + timedelta(weeks=w["n"] - 1)
        cs = [c for c in casados if c["p"]["plan_week"] == w["n"]]
        semanas.append({
            "n": w["n"], "inicio": ini, "fase": w["fase"], "tipo": w["tipo"], "obs": w.get("obs"),
            "km_plano": sum(c["p"]["target_distance_m"] or 0 for c in cs) / 1000,
            "km_feito": sum(r["distance_m"] for r in rs
                            if ini <= ag.dia_local(r["started_at"], ctx.tz) < ini + timedelta(days=7)) / 1000,
            "treinos": len(cs), "feitos": sum(1 for c in cs if c["status"] == "feito"),
            "perdidos": sum(1 for c in cs if c["status"] == "perdido"),
            "atual": w["n"] == n_atual,
        })

    rs_prev = _corridas_com_parciais(ctx, ctx.agora - JANELA_ESFORCOS)
    previsto, fonte = previsao(ctx, rs_prev, plan["race_distance_m"], ctx.agora)
    ritmo_s = pv.ritmo_prova(plan)
    passados = [c for c in casados if c["status"] in ("feito", "perdido")]
    return {
        "plano": {
            "id": plan["id"], "title": plan["title"], "template": plan["template"],
            "race_distance_m": plan["race_distance_m"], "target_time_s": plan["target_time_s"],
            "start_date": plan["start_date"], "race_date": plan["race_date"],
            "dias_para_prova": (plan["race_date"] - ctx.hoje).days,
            "semana_atual": n_atual, "total_semanas": len(plan["weeks"]),
            "fase_atual": next((w["fase"] for w in plan["weeks"] if w["n"] == n_atual), None),
            "ritmo_prova": ritmo_s, "ritmo_10k": pm.ritmo_10k(ritmo_s, plan["race_distance_m"]),
            "fases": _fases(plan), "semanas": semanas, "testes": _testes(ctx, plan, casados),
            "zonas": pv.zonas(plan), "regras": list(pm.REGRAS),
            "feitos": sum(1 for c in passados if c["status"] == "feito"), "passados": len(passados),
            "total_treinos": len(ps),
            "km_plano": sum(s["km_plano"] for s in semanas),
            "previsao_s": previsto, "previsao_fonte": fonte,
        },
        "modelos": modelos, "hoje": ctx.hoje,
    }


# ---------------------------------------------------------------- Metas

NOMES_PROVA = {5000.0: "5 km", 10000.0: "10 km", 15000.0: "15 km", m.MEIA_M: "Meia maratona", m.MARATONA_M: "Maratona"}
ORDEM_METAS = ("race_time", "weekly_distance", "pace", "long_run")


def _fmt_km(v: float) -> str:
    return f"{v:.1f}".rstrip("0").rstrip(".").replace(".", ",")


def _fmt_tempo(s: float) -> str:
    t = round(s)
    h, mi, se = t // 3600, t % 3600 // 60, t % 60
    return f"{h}:{mi:02d}:{se:02d}" if h else f"{mi}:{se:02d}"


def titulo_meta(g: dict) -> str:
    if g["title"]:
        return g["title"]
    k = g["kind"]
    if k == "race_time":
        dist = NOMES_PROVA.get(float(g["race_distance_m"]), f"{_fmt_km(g['race_distance_m'] / 1000)} km")
        return f"{dist} em {_fmt_tempo(g['target_time_s'])}"
    if k == "weekly_distance":
        return f"{_fmt_km(g['weekly_km'])} km por semana"
    if k == "pace":
        t = round(g["target_pace_s"])
        return f"Ritmo médio de {t // 60}'{t % 60:02d}\"/km"
    return f"Correr {_fmt_km(g['race_distance_m'] / 1000)} km"


def _avaliar_metas(ctx: Ctx, rs: list[dict]) -> list[dict]:
    """As metas ativas com progresso, da de prova para a de longão. Grava achieved_at na
    primeira vez que uma meta aparece batida."""
    semanas = mt.serie_semanal(rs, ctx.tz, ctx.hoje)
    ativas = sorted((g for g in planos.listar_metas(ctx.conn, ctx.user_id) if g["active"]),
                    key=lambda g: ORDEM_METAS.index(g["kind"]))
    out = []
    for g in ativas:
        base = {"id": g["id"], "kind": g["kind"], "title": titulo_meta(g), "target_date": g["target_date"],
                "prazo_rotulo": ag.prazo_rotulo(g["target_date"]), "created_at": g["created_at"],
                "achieved_at": g["achieved_at"], "race_distance_m": g["race_distance_m"],
                "target_time_s": g["target_time_s"], "weekly_km": g["weekly_km"], "target_pace_s": g["target_pace_s"]}
        if g["kind"] == "race_time":
            p = _historico_prova(ctx, rs, _meta_prova(ctx, rs, g))
            alvo, atual = g["target_time_s"], p["previsao_s"]
            hit = next((i for i, v in enumerate(p["projecao"]) if v <= alvo), None)
            previsto = ag.soma_meses(ctx.hoje, hit + 1) if hit is not None else None
            st = mt.status("race_time", atual, alvo, previsto, g["target_date"])
            item = base | {
                "alvo": alvo, "atual": atual, "inicial": p["previsao_inicial_s"], "progresso": p["progresso"],
                "previsto_em": previsto, "status": st, "serie": p["historico"], "projecao": p["projecao"],
                "meses": p["meses"], "fonte": p["fonte"], "ritmo_alvo": p["ritmo_alvo"], "ritmo_atual": p["ritmo_atual"],
            }
        else:
            item = base | mt.avaliar(g, rs, ctx.tz, ctx.agora, semanas) | {"semanas": [s["inicio"] for s in semanas]}
        if item["status"] == "batida" and not g["achieved_at"]:
            planos.marcar_meta_batida(ctx.conn, ctx.user_id, g["id"])
            item["achieved_at"] = ctx.agora
        out.append(item)
    return out


def _meta_curta(x: dict) -> dict:
    return {k: x[k] for k in ("id", "kind", "title", "alvo", "atual", "progresso", "status", "previsto_em",
                              "target_date", "achieved_at")}


def metas(ctx: Ctx) -> dict:
    rs = _corridas_com_parciais(ctx)
    ativas = _avaliar_metas(ctx, rs)
    anteriores = [{"id": g["id"], "kind": g["kind"], "title": titulo_meta(g), "created_at": g["created_at"],
                   "achieved_at": g["achieved_at"]}
                  for g in planos.listar_metas(ctx.conn, ctx.user_id) if not g["active"]]

    # Valores de partida para a folha "Nova meta"
    semanas = mt.serie_semanal(rs, ctx.tz, ctx.hoje)
    vol = mt.valor_em("weekly_distance", rs, ctx.tz, ctx.agora)
    rit = mt.valor_em("pace", rs, ctx.tz, ctx.agora)
    longo = mt.valor_em("long_run", rs, ctx.tz, ctx.agora)
    prev = {str(int(d)): previsao(ctx, rs, d, ctx.agora)[0] for d in (5000.0, 10000.0, m.MEIA_M, m.MARATONA_M)}
    return {
        "ativas": ativas,
        "anteriores": anteriores,
        "atuais": {"weekly_distance": vol, "pace": rit, "long_run": longo, "previsoes": prev,
                   "semana_km": semanas[-1]["km"]},
        "sugestoes": {
            "weekly_km": max(10, 5 * math.ceil((vol or 0) * 1.1 / 5)),
            "target_pace_s": 5 * math.floor(((rit or 360) - 10) / 5),
            "long_run_km": max(10, 2 * math.ceil(((longo or 8) + 3) / 2)),
        },
    }


# ---------------------------------------------------------------- Garmin

def garmin(ctx: Ctx) -> dict:
    g = planos.conexao_garmin(ctx.conn, ctx.user_id)
    ultimos = runs_repo.listar(ctx.conn, ctx.user_id, limite=1)
    ultimo_km = ultimos[0]["distance_m"] / 1000 if ultimos else None
    config = get_settings()
    # o que a folha "Conectar" oferece (também para reconectar com outra chave)
    folha = {"chave_no_servidor": bool(config.garmin_chave_do_servidor), "guarda_chave": cripto.disponivel(),
             "oauth": config.garmin_oauth_disponivel}
    if g is None:
        return {"conectado": False, "ultimo_km": ultimo_km} | folha

    cfg = g["settings"] or {}
    recebidos = []
    for r in runs_repo.listar(ctx.conn, ctx.user_id, fonte="garmin", limite=3):
        km = f"{r['distance_m'] / 1000:.2f}".replace(".", ",")
        recebidos.append({"texto": f"{r['title'] or TIPOS[r['run_type']]} · {km} km", "quando": r["started_at"],
                          "run_id": r["id"]})
    s = planos.saude_recente(ctx.conn, ctx.user_id, com="sleep_seconds")
    if s:
        recebidos.append({"texto": "Sono e HRV da noite" if s["hrv_ms"] else "Sono da noite", "quando": s["updated_at"]})
    for p in planos.listar_planejados(ctx.conn, ctx.user_id, desde=ctx.agora - timedelta(days=7)):
        if p["sent_to_watch_at"]:
            recebidos.append({"texto": f"{p['title']} → enviado ao relógio", "quando": p["sent_to_watch_at"]})
    recebidos.sort(key=lambda x: x["quando"], reverse=True)

    return {
        "conectado": True, "metodo": g["method"], "aparelho": g["device_name"] or "Garmin",
        "bateria": cfg.get("bateria"), "ultima_sync": g["last_sync_at"],
        "itens_ultima_sync": cfg.get("itens_ultima_sync"), "status": g["last_sync_status"],
        "opcoes": cfg.get("opcoes", {}), "recebidos": recebidos[:4], "ultimo_km": ultimo_km,
        "restantes": cfg.get("restantes") or 0,
    } | folha
