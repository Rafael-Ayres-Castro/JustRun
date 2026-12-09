"""Dados fictícios para testar o app: um ano de treinos, anotações, tênis, metas,
treinos planejados, métricas de saúde, uma conexão com o Garmin e amigos (seed_social.py).

As datas são relativas a hoje, para a semana atual sempre ter treinos. O gerador usa
uma semente fixa: rodar de novo no mesmo dia dá os mesmos dados.

    .venv/bin/python -m app.cli seed
"""

import math
import random
import uuid
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from app.calc.metricas import MEIA_M
from app.db.schema import (garmin_connections, goals, health_metrics, planned_workouts, profiles, run_notes,
                           training_plans,
                           run_splits, runs, shoes)
from app.repo import planos as planos_repo
from app.repo._comum import para_utc
from app.seed_rotas import ROTAS

FC_MAX = 186
SENTIMENTOS = ["Pernas leves", "Pernas pesadas", "Com energia", "Cansado",
               "Calor", "Dor leve", "Bem hidratado", "Mal dormido"]

# As 7 mais recentes vêm do design (Hoje, Treinos e Detalhe)
RECENTES = [
    dict(d=1, h=6, m=12, title="Tempo run na Lagoa", run_type="tempo", km=8.21, dur=2398, hr=158, max=174, cad=176,
         elev=12, kcal=512, rota="lagoa",
         parciais=[(312, 141), (298, 152), (289, 157), (287, 159), (285, 161), (286, 162), (284, 164), (281, 168),
                   (278, 171)],
         zonas=[120, 360, 840, 960, 120]),
    dict(d=2, h=18, m=40, title="Regenerativo", run_type="regenerativo", km=5.2, pace=365, hr=132, rota="ipanema"),
    dict(d=4, h=6, m=20, title="Rodagem Aterro", run_type="leve", km=8.02, pace=331, hr=145, rota="aterro"),
    dict(d=6, h=6, m=2, title="Longão Aterro → Leme", run_type="longao", km=16.1, pace=328, hr=149, rota="longao"),
    dict(d=9, h=6, m=15, title="Intervalado 6×800 m", run_type="intervalado", km=8.04, pace=298, hr=156, rota="lagoa"),
    dict(d=11, h=6, m=10, title="Tempo run na Lagoa", run_type="tempo", km=6.1, pace=298, hr=161, rota="lagoa"),
    dict(d=12, h=19, m=5, title="Regenerativo", run_type="regenerativo", km=5.18, pace=370, hr=133, rota="ipanema"),
]

BASE = {
    "tempo": dict(km=7, pace=298, hr=160, rota="lagoa", titulos=["Tempo run na Lagoa"]),
    "intervalado": dict(km=8, pace=300, hr=157, rota="lagoa",
                        titulos=["Intervalado 6×800 m", "Intervalado 5×1 km", "Intervalado 8×400 m"]),
    "leve": dict(km=7.5, pace=330, hr=145, rota="aterro", titulos=["Rodagem Aterro"]),
    "longao": dict(km=15, pace=330, hr=148, rota="longao", titulos=["Longão Aterro → Leme"]),
    "regenerativo": dict(km=5.2, pace=368, hr=133, rota="ipanema", titulos=["Regenerativo"]),
}

# Previsão da meia (Garmin) no fim de cada um dos últimos 6 meses, do mais antigo ao atual
PREVISAO_MEIA = [6750, 6610, 6520, 6425, 6330, 6246]


def _parciais(run: dict, rnd: random.Random, dadas=None) -> list[dict]:
    dist = run["distance_m"]
    inteiros = int(dist // 1000)
    resto = dist - inteiros * 1000
    ds = [1000.0] * inteiros + ([resto] if resto >= 50 else [])
    n = len(ds)
    if dadas:
        brutos = [p * d / 1000 for (p, _), d in zip(dadas, ds)]
        hrs = [hr for _, hr in dadas]
    else:
        tipo = run["run_type"]
        fatores = []
        for i in range(n):
            t = i / (n - 1) if n > 1 else 0
            f = 1.0
            if tipo == "tempo":
                f = 1.05 - 0.08 * t
            elif tipo == "velocidade":
                f = 1.12 if i in (0, n - 1) else 0.93 if i % 2 else 1.05
            elif tipo == "longao":
                f = 1.01 + 0.02 * math.sin(t * 3.5)
            fatores.append(f * (1 + (rnd.random() - 0.5) * 0.03))
        brutos = [run["avg_pace_s_per_km"] * f * d / 1000 for f, d in zip(fatores, ds)]
        subida = 18 if tipo == "tempo" else 9
        hrs = [round(run["avg_hr"] - subida / 2 + subida * (i / (n - 1) if n > 1 else 0) + (rnd.random() - 0.5) * 3)
               if run["avg_hr"] else None for i in range(n)]
    escala = run["duration_s"] / sum(brutos)
    return [{"split_index": i + 1, "distance_m": d, "duration_s": b * escala, "avg_hr": hrs[i]}
            for i, (d, b) in enumerate(zip(ds, brutos))]


def _zonas(run: dict) -> list[int] | None:
    if not run["avg_hr"]:
        return None
    centros = [122, 138, 151, 162, 171]
    pesos = [math.exp(-(((c - run["avg_hr"]) / 9) ** 2)) + 0.03 for c in centros]
    soma = sum(pesos)
    return [round(p / soma * run["duration_s"]) for p in pesos]


# Os perfis de treino do seed (leve, regenerativo, intervalado, prova) caem nos quatro tipos do app
TIPO_DO_PERFIL = {"regenerativo": "recovery", "leve": "recovery", "intervalado": "velocidade", "prova": "tempo"}


def _nova_run(o: dict, quando: datetime, rnd: random.Random) -> tuple[dict, list[dict]]:
    distance_m = round(o["km"] * 1000)
    duration_s = round(o.get("dur") or o["pace"] * distance_m / 1000)
    pace = duration_s / (distance_m / 1000)
    run = {
        "id": uuid.uuid4(), "started_at": quando, "title": o["title"],
        "run_type": TIPO_DO_PERFIL.get(o["run_type"], o["run_type"]),
        "distance_m": float(distance_m), "duration_s": duration_s, "elapsed_s": duration_s + rnd.randint(20, 240),
        "avg_pace_s_per_km": pace, "avg_hr": o["hr"], "max_hr": o.get("max") or o["hr"] + 12,
        "avg_cadence": o.get("cad") or round(166 + (330 - o.get("pace", 300)) / 6),
        "elevation_gain_m": float(o.get("elev") or round(8 + rnd.random() * 20)),
        "calories": o.get("kcal") or round(o["km"] * 63),
        "route_polyline": ROTAS[o["rota"]], "source": "garmin",
        "garmin_activity_id": 25_000_000_000 + rnd.randint(0, 999_999_999),
        # chega ao app ~16 min depois do fim da corrida
        "created_at": quando + timedelta(seconds=duration_s + 16 * 60),
    }
    run["hr_zone_seconds"] = o.get("zonas") or _zonas(run)
    return run, _parciais(run, rnd, o.get("parciais"))


def apagar_dados(conn: Connection, user_id: uuid.UUID) -> None:
    for t in (run_notes, run_splits, planned_workouts, training_plans, runs, shoes, goals, health_metrics,
              garmin_connections):
        conn.execute(sa.delete(t).where(t.c.user_id == user_id))


def popular(conn: Connection, user_id: uuid.UUID, tz: ZoneInfo, hoje: date | None = None) -> dict:
    """Apaga os dados do usuário e grava o conjunto fictício. Devolve quantas linhas de cada."""
    rnd = random.Random(42)
    hoje = hoje or datetime.now(tz).date()
    agora = datetime.now(timezone.utc)

    def quando(dias_atras: int, h: int, mi: int) -> datetime:
        return datetime.combine(hoje - timedelta(days=dias_atras), time(h, mi), tz)

    apagar_dados(conn, user_id)

    # perfil
    if conn.execute(sa.select(profiles.c.id).where(profiles.c.id == user_id)).first() is None:
        conn.execute(sa.insert(profiles).values(id=user_id))
    conn.execute(sa.update(profiles).where(profiles.c.id == user_id)
                 .values(max_hr=FC_MAX, resting_hr=52, weekly_goal_km=37))

    # corridas
    lista: list[tuple[dict, list[dict]]] = [_nova_run(o, quando(o["d"], o["h"], o["m"]), rnd) for o in RECENTES]
    lista.append(_nova_run(dict(title="Prova 10 km", run_type="prova", km=10, dur=2892, hr=168, max=181, rota="lagoa"),
                           quando(48, 7, 0), rnd))
    for d in range(13, 401):
        if d == 48:
            continue
        dia = hoje - timedelta(days=d)
        sem = d // 7
        wd = dia.weekday()  # 0 = segunda
        tipo = None
        if wd == 1:
            tipo = "tempo" if sem % 2 else "intervalado"
        elif wd == 3:
            tipo = "leve"
        elif wd == 6:
            tipo = "longao"
        elif wd == 0 and rnd.random() < 0.55:
            tipo = "regenerativo"
        elif wd == 5 and rnd.random() < 0.3:
            tipo = "leve"
        if not tipo or rnd.random() < 0.08:
            continue
        b = BASE[tipo]
        passado = d / 400
        volume = (1 - 0.5 * passado) * (0.65 if sem % 4 == 3 else 1) * (0.92 + rnd.random() * 0.16)
        noite = tipo == "regenerativo" and rnd.random() < 0.6
        lista.append(_nova_run(dict(
            title=rnd.choice(b["titulos"]), run_type=tipo, rota=b["rota"],
            km=max(4, round(b["km"] * volume, 2)),
            pace=b["pace"] + passado * 50 + (rnd.random() - 0.5) * 12,
            hr=round(b["hr"] + passado * 4 + (rnd.random() - 0.5) * 6),
        ), quando(d, 18 if noite else 6, 40 if noite else rnd.randrange(30)), rnd))
    lista.sort(key=lambda x: x[0]["started_at"], reverse=True)

    for run, ps in lista:
        conn.execute(sa.insert(runs).values(user_id=user_id, **{k: para_utc(v) for k, v in run.items()}))
        conn.execute(sa.insert(run_splits), [{"id": uuid.uuid4(), "run_id": run["id"], "user_id": user_id, **p}
                                             for p in ps])

    # tênis: initial_km fica de modo que o total bata com o design (288 e 412 km)
    treino_id, ritmo_id = uuid.uuid4(), uuid.uuid4()
    notas = []
    r1 = lista[0][0]
    notas.append(dict(run_id=r1["id"], effort=7, feel_tags=["Pernas pesadas"], sleep_hours=6.0, temperature_c=27.0,
                      notes="Começo travado nos 2 primeiros km, depois soltou. Último km bem forte, ainda com fôlego. "
                            "Hidratar melhor antes do longão de sábado.",
                      shoe_id=ritmo_id))
    for run, _ in lista[1:]:
        if (agora - run["started_at"]).days > 60 or rnd.random() < 0.4:
            continue
        forte = run["run_type"] in ("tempo", "velocidade")
        notas.append(dict(run_id=run["id"], effort=7 + rnd.randrange(2) if forte else 3 + rnd.randrange(3),
                          feel_tags=[rnd.choice(SENTIMENTOS)], sleep_hours=6 + rnd.randrange(9) / 2,
                          temperature_c=float(22 + rnd.randrange(9)), notes="",
                          shoe_id=ritmo_id if forte else treino_id))
    dist = {run["id"]: run["distance_m"] for run, _ in lista}
    rodado = {treino_id: 0.0, ritmo_id: 0.0}
    for n in notas:
        rodado[n["shoe_id"]] += dist[n["run_id"]] / 1000
    conn.execute(sa.insert(shoes), [
        {"id": treino_id, "user_id": user_id, "name": "Tênis de treino", "limit_km": 700,
         "initial_km": max(0.0, 288 - rodado[treino_id]), "created_at": para_utc(quando(300, 12, 0))},
        {"id": ritmo_id, "user_id": user_id, "name": "Tênis de ritmo", "limit_km": 700,
         "initial_km": max(0.0, 412 - rodado[ritmo_id]), "created_at": para_utc(quando(200, 12, 0))},
    ])
    conn.execute(sa.insert(run_notes), [{"user_id": user_id, **n} for n in notas])

    # metas
    conn.execute(sa.insert(goals).values(
        id=uuid.uuid4(), user_id=user_id, kind="weekly_distance", weekly_km=37.0,
        created_at=para_utc(quando(200, 12, 0))))
    conn.execute(sa.insert(goals).values(
        id=uuid.uuid4(), user_id=user_id, kind="race_time", title="Meia maratona sub 1:40",
        race_distance_m=MEIA_M, target_time_s=6000, target_date=hoje + timedelta(days=207),
        created_at=para_utc(quando(170, 12, 0))))
    conn.execute(sa.insert(goals).values(
        id=uuid.uuid4(), user_id=user_id, kind="pace", target_pace_s=315.0,
        created_at=para_utc(quando(60, 12, 0))))
    conn.execute(sa.insert(goals).values(
        id=uuid.uuid4(), user_id=user_id, kind="long_run", race_distance_m=21000.0,
        target_date=hoje + timedelta(days=150), created_at=para_utc(quando(90, 12, 0))))
    # uma meta antiga, já batida e substituída pela de 37 km
    conn.execute(sa.insert(goals).values(
        id=uuid.uuid4(), user_id=user_id, kind="weekly_distance", weekly_km=30.0, active=False,
        achieved_at=para_utc(quando(215, 8, 0)), created_at=para_utc(quando(300, 12, 0))))

    # planejados: um modelo de semana (ter, qui, sáb alternado, dom) nas 8 semanas passadas.
    # Os que já passaram ficam ligados à corrida do dia; dia sem corrida é treino perdido.
    # Desta semana em diante vale o plano de prova (a meia maratona em 27 semanas).
    def modelo(semana: int, wd: int):
        if wd == 1:
            return (("tempo", "Tempo run 8 km", 8000, 285, 295, "Lagoa") if semana % 2
                    else ("intervalado", "Intervalado 6×800 m", 8000, 290, 305, "Lagoa"))
        if wd == 3:
            return ("leve", "Rodagem 8 km", 8000, 325, 340, "Aterro do Flamengo")
        if wd == 5 and semana % 2 == 0:
            return ("leve", "Rodagem 6 km", 6000, 330, 345, "Aterro do Flamengo")
        if wd == 6:
            return ("longao", "Longão 16 km", 16000, 320, 335, "Aterro do Flamengo")
        return None

    por_dia: dict[date, list[dict]] = {}
    for run, _ in lista:
        por_dia.setdefault(run["started_at"].astimezone(tz).date(), []).append(run)
    seg0 = hoje - timedelta(days=hoje.weekday()) - timedelta(weeks=8)
    linhas, avisado = [], False
    for w in range(8):
        for wd in range(7):
            mk = modelo(w, wd)
            dia = seg0 + timedelta(weeks=w, days=wd)
            if mk is None:
                continue
            t, tit, dm, a, b, loc = mk
            t = TIPO_DO_PERFIL.get(t, t)
            feito = None
            if dia < hoje:
                cands = por_dia.get(dia, [])
                feito = next((r for r in cands if r["run_type"] == t), cands[0] if cands else None)
            enviar = dia > hoje and not avisado
            avisado = avisado or enviar
            linhas.append({
                "id": uuid.uuid4(), "user_id": user_id, "scheduled_for": para_utc(datetime.combine(dia, time(6, 0), tz)),
                "run_type": t, "title": tit, "target_distance_m": float(dm), "target_pace_min_s": float(a),
                "target_pace_max_s": float(b), "location": loc, "completed_run_id": feito["id"] if feito else None,
                "sent_to_watch_at": para_utc(quando(1, 21, 30)) if enviar else None,
                "created_at": para_utc(datetime.combine(seg0 - timedelta(days=1), time(20, 0), tz)),
            })
    conn.execute(sa.insert(planned_workouts), linhas)
    from app import prova
    plano = prova.criar(conn, user_id, tz, modelo="meia_27", race_date=prova.data_sugerida(hoje),
                        target_time_s=5400, substituir=False)
    n_plano = len(planos_repo.treinos_do_plano(conn, user_id, plano["id"]))

    # saúde: um registro por dia nos últimos 200 dias
    def previsao_meia(dia: date) -> float:
        # meses atrás desde o fim do mês de `dia` até o mês atual (0 = mês atual)
        k = (hoje.year - dia.year) * 12 + hoje.month - dia.month
        i = len(PREVISAO_MEIA) - 1 - k
        if i <= 0:
            return PREVISAO_MEIA[0] + 120 * (-i) / 6
        return PREVISAO_MEIA[i]

    saude = []
    for d in range(200, -1, -1):
        dia = hoje - timedelta(days=d)
        meia = previsao_meia(dia)
        saude.append({
            "id": uuid.uuid4(), "user_id": user_id, "day": dia,
            "vo2max": float(round(51 - 3 * min(d, 182) / 182)),
            "hrv_ms": float(round(58 + rnd.random() * 12)), "sleep_seconds": int((6 + rnd.random() * 2.2) * 3600),
            "sleep_score": 60 + rnd.randrange(30), "resting_hr": 50 + rnd.randrange(5),
            "training_status": "Produtivo", "acute_load": 612.0 if d == 0 else float(480 + rnd.randrange(200)),
            "recovery_hours": 18.0 if d == 0 else float(rnd.randrange(36)),
            "race_predictions": {"5k": round(meia * 1338 / 6246), "10k": round(meia * 2800 / 6246),
                                 "meia": meia, "maratona": round(meia * 2.1)},
            "source": "garmin",
            "updated_at": para_utc(datetime.combine(dia, time(7, 10), tz)),
        })
    conn.execute(sa.insert(health_metrics), saude)

    conn.execute(sa.insert(garmin_connections).values(
        user_id=user_id, method="personal_api", device_name="Forerunner",
        settings={"opcoes": {"auto": True, "health": True, "plans": True, "live": False, "strava": False},
                  "bateria": 68, "itens_ultima_sync": 3, "ficticia": True},
        last_sync_at=agora - timedelta(minutes=2), last_sync_status="ok",
    ))

    # amigos fictícios, para o feed
    from app import seed_social
    social = seed_social.popular(conn, user_id, tz, hoje, [run for run, _ in lista[:5]])

    return {"runs": len(lista), "run_splits": sum(len(p) for _, p in lista), "run_notes": len(notas),
            "shoes": 2, "goals": 6, "training_plans": 1, "planned_workouts": len(linhas) + n_plano,
            "health_metrics": len(saude),
            "garmin_connections": 1, **social}
