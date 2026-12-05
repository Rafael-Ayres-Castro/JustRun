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
from app.calc import agregados as ag
from app.calc import geo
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


def _meta_prova(ctx: Ctx, rs: list[dict]) -> dict | None:
    g = planos.meta_ativa(ctx.conn, ctx.user_id, "race_time")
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


def _meta_semanal_km(ctx: Ctx) -> float | None:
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
                              "target_pace_min_s", "target_pace_max_s", "location", "notes")} \
        | {"tipo_rotulo": TIPOS[p["run_type"]]}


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

    g = planos.meta_ativa(ctx.conn, ctx.user_id, "race_time")
    desde = min(ctx.agora, g["created_at"]) - JANELA_ESFORCOS if g else ctx.agora
    rs = _corridas_com_parciais(ctx, desde) if g else []

    return {
        "semana": {
            "km": sum(r["distance_m"] for r in da_semana) / 1000,
            "meta_km": _meta_semanal_km(ctx),
            "feitos": len(da_semana), "total": len(da_semana) + len(na_semana),
            "segmentos": [r["distance_m"] / 1000 for r in da_semana],
            "dias": dias,
        },
        "ultimo": resumo(ultimo) | {"percurso": ultimo["route_polyline"]} if ultimo else None,
        "proximo": planejado(pendentes[0]) if pendentes else None,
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

def anotar(ctx: Ctx, run_id: uuid.UUID | None) -> dict | None:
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
    }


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
    prev = None
    if meta:
        meses = [ag.soma_meses(ctx.hoje, -i) for i in range(5, -1, -1)]
        hist = [previsao(ctx, rs, meta["race_distance_m"], _fim_do_mes(ctx, mm))[0] for mm in meses]
        validos = [v for v in hist if v]
        prev = meta | {
            "historico": hist,
            "projecao": ag.projetar(validos) if len(validos) >= 2 else [],
            "meses": meses,
        }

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

    return {
        "periodo": periodo,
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


# ---------------------------------------------------------------- Corrida ao vivo

def corrida(ctx: Ctx) -> dict:
    """O planejado de hoje, se houver: dá o tipo, a distância e o ritmo alvo da corrida."""
    ps = planos.listar_planejados(ctx.conn, ctx.user_id, desde=ctx.dia(ctx.hoje),
                                  ate=ctx.dia(ctx.hoje + timedelta(days=1)), pendentes=True)
    return {"planejado": planejado(ps[0]) if ps else None}
