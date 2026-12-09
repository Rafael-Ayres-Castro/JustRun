"""Etapa 7: plano da semana, treino do dia, metas de evolução e balanço."""

import uuid
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from app.calc import balanco as bal
from app.calc import metas as mt
from app.config import LOCAL_USER_ID
from app.db.engine import get_engine
from app.seed import popular

SP = ZoneInfo("America/Sao_Paulo")
H = {"X-Timezone": "America/Sao_Paulo"}


@pytest.fixture
def c(make_client):
    return make_client()


@pytest.fixture
def semeado(make_client):
    cli = make_client()
    with get_engine().begin() as conn:
        popular(conn, uuid.UUID(LOCAL_USER_ID), SP)
    return cli


def _hoje() -> date:
    return datetime.now(SP).date()


def _as(d: date, h: int = 6) -> str:
    return datetime.combine(d, time(h, 0), SP).isoformat()


def _planejar(c, d: date, **extra):
    corpo = {"scheduled_for": _as(d), "title": "Rodagem", "run_type": "recovery", "target_distance_m": 8000} | extra
    r = c.post("/api/planned", json=corpo)
    assert r.status_code == 201, r.text
    return r.json()


def _correr(c, d: date, km: float = 8, pace: float = 330, tipo: str = "recovery", h: int = 7):
    corpo = {"started_at": _as(d, h), "distance_m": km * 1000, "duration_s": round(km * pace), "run_type": tipo}
    r = c.post("/api/runs", json=corpo, headers=H)
    assert r.status_code == 201, r.text
    return r.json()


# ---------------------------------------------------------------- plano

def test_plano_da_semana_status_e_resumo(c):
    hoje = _hoje()
    seg = hoje - timedelta(days=hoje.weekday())
    ontem = hoje - timedelta(days=1)
    anteontem = hoje - timedelta(days=2)
    amanha = hoje + timedelta(days=1)

    _planejar(c, anteontem, target_pace_min_s=320, target_pace_max_s=340)
    _planejar(c, ontem, title="Longão", run_type="longao", target_distance_m=16000)
    _planejar(c, hoje, title="Tempo", run_type="tempo")
    _planejar(c, amanha)
    # corrida lançada à mão anteontem, sem vínculo: o plano casa pelo dia
    _correr(c, anteontem, km=8.4, pace=300)

    for semana in {seg, seg - timedelta(days=7), seg + timedelta(days=7)}:
        p = c.get(f"/api/telas/plano?semana={semana.isoformat()}", headers=H).json()
        itens = {it["title"]: it for d in p["dias"] for it in d["itens"]}
        for nome, quando, esperado in (("Rodagem", anteontem, "feito"), ("Longão", ontem, "perdido"),
                                       ("Tempo", hoje, "hoje")):
            if seg_de(quando) == semana:
                assert itens[nome]["status"] == esperado, nome
        if semana == seg_de(anteontem):
            it = next(i for d in p["dias"] for i in d["itens"] if d["data"] == anteontem.isoformat())
            assert it["comparacao"]["ritmo"] == "rapido"
            assert it["comparacao"]["distancia"] == pytest.approx(8.4 / 8)

    p = c.get("/api/telas/plano", headers=H).json()
    assert p["semana"] == seg.isoformat() and len(p["dias"]) == 7
    assert sum(d["hoje"] for d in p["dias"]) == 1
    na_semana = [it for d in p["dias"] for it in d["itens"]]
    assert p["resumo"]["planejados"] == len(na_semana)
    assert p["resumo"]["feitos"] == sum(it["status"] == "feito" for it in na_semana)


def seg_de(d: date) -> date:
    return d - timedelta(days=d.weekday())


def test_corrida_sem_plano_aparece_como_extra(c):
    hoje = _hoje()
    _correr(c, hoje, h=6)
    p = c.get("/api/telas/plano", headers=H).json()
    dia = next(d for d in p["dias"] if d["hoje"])
    assert dia["itens"] == [] and len(dia["extras"]) == 1


def test_treino_do_dia(c):
    hoje = _hoje()
    h = c.get("/api/telas/hoje", headers=H).json()["treino_do_dia"]
    assert h["estado"] == "descanso" and not h["tem_plano"] and h["proximo"] is None

    _planejar(c, hoje + timedelta(days=2), title="Longão", run_type="longao")
    h = c.get("/api/telas/hoje", headers=H).json()["treino_do_dia"]
    assert h["estado"] == "descanso" and h["tem_plano"] and h["proximo"]["title"] == "Longão"

    _planejar(c, hoje, title="Tempo", run_type="tempo", target_pace_min_s=285, target_pace_max_s=295)
    h = c.get("/api/telas/hoje", headers=H).json()["treino_do_dia"]
    assert h["estado"] == "hoje" and h["treino"]["title"] == "Tempo"

    # Só testa a corrida de hoje se ela não cair no futuro (antes das 6h a corrida das 6h ainda não aconteceu)
    if datetime.now(SP).hour >= 7:
        _correr(c, hoje, km=8, pace=290, tipo="tempo", h=6)
        h = c.get("/api/telas/hoje", headers=H).json()["treino_do_dia"]
        assert h["estado"] == "feito" and h["treino"]["comparacao"]["ritmo"] == "no_alvo"


def test_copiar_semana(c):
    hoje = _hoje()
    seg = seg_de(hoje)
    _planejar(c, seg + timedelta(days=1), title="Tempo", run_type="tempo")
    _planejar(c, seg + timedelta(days=6), title="Longão", run_type="longao")
    prox, depois = seg + timedelta(days=7), seg + timedelta(days=14)
    _planejar(c, prox + timedelta(days=6), title="Já tinha")

    r = c.post("/api/planned/copiar", json={"de": seg.isoformat(), "para": [prox.isoformat(), depois.isoformat()]})
    assert r.status_code == 200 and r.json()["criados"] == 3  # o domingo da próxima já tinha treino

    p = c.get(f"/api/telas/plano?semana={prox.isoformat()}", headers=H).json()
    titulos = {d["rotulo"]: [i["title"] for i in d["itens"]] for d in p["dias"]}
    assert titulos["Ter"] == ["Tempo"] and titulos["Dom"] == ["Já tinha"]
    assert datetime.fromisoformat(p["dias"][1]["itens"][0]["scheduled_for"]).astimezone(SP).hour == 6

    assert c.post("/api/planned/copiar", json={"de": seg.isoformat(), "para": [seg.isoformat()]}).status_code == 422
    assert c.post("/api/planned/copiar", json={"de": seg.isoformat(), "para": []}).status_code == 422


def test_planejado_editar_faixa_invertida(c):
    p = _planejar(c, _hoje())
    r = c.patch(f"/api/planned/{p['id']}", json={"target_pace_min_s": 300, "target_pace_max_s": 280})
    assert r.status_code == 422


# ---------------------------------------------------------------- metas

def test_metas_novas_validacao_e_uma_ativa_por_tipo(c):
    assert c.post("/api/goals", json={"kind": "pace"}).status_code == 422
    assert c.post("/api/goals", json={"kind": "long_run"}).status_code == 422
    assert c.post("/api/goals", json={"kind": "pace", "target_pace_s": 60}).status_code == 422
    a = c.post("/api/goals", json={"kind": "pace", "target_pace_s": 330}).json()
    b = c.post("/api/goals", json={"kind": "pace", "target_pace_s": 320}).json()
    metas = {g["id"]: g for g in c.get("/api/goals").json()}
    assert metas[b["id"]]["active"] and not metas[a["id"]]["active"]

    # reativar a antiga desativa a outra
    c.patch(f"/api/goals/{a['id']}", json={"active": True})
    metas = {g["id"]: g for g in c.get("/api/goals").json()}
    assert metas[a["id"]]["active"] and not metas[b["id"]]["active"]

    t = c.get("/api/telas/metas", headers=H).json()
    assert [g["kind"] for g in t["ativas"]] == ["pace"] and t["ativas"][0]["status"] == "sem_dados"
    assert [g["id"] for g in t["anteriores"]] == [b["id"]]


def test_meta_batida_grava_a_data_e_alvo_novo_limpa(c):
    hoje = _hoje()
    for i in range(1, 4):
        _correr(c, hoje - timedelta(days=i * 3), km=12)
    g = c.post("/api/goals", json={"kind": "long_run", "race_distance_m": 10000}).json()
    t = c.get("/api/telas/metas", headers=H).json()
    meta = t["ativas"][0]
    assert meta["status"] == "batida" and meta["achieved_at"] and meta["progresso"] == 1
    assert meta["title"] == "Correr 10 km"

    g2 = c.patch(f"/api/goals/{g['id']}", json={"race_distance_m": 21000}).json()
    assert g2["achieved_at"] is None
    meta = c.get("/api/telas/metas", headers=H).json()["ativas"][0]
    assert meta["status"] in ("atencao", "no_caminho") and meta["progresso"] == pytest.approx(12 / 21)


def test_telas_com_seed_plano_metas_e_evolucao(semeado):
    c = semeado
    t = c.get("/api/telas/metas", headers=H).json()
    assert [g["kind"] for g in t["ativas"]] == ["race_time", "weekly_distance", "pace", "long_run"]
    prova = t["ativas"][0]
    assert prova["title"] == "Meia maratona" and len(prova["serie"]) == 6  # a do plano de prova
    for g in t["ativas"][1:]:
        assert len(g["serie"]) == 12 and len(g["semanas"]) == 12
        assert g["status"] in ("batida", "no_caminho", "atencao", "sem_dados")
        assert 0 <= g["progresso"] <= 1
    assert any(g["achieved_at"] for g in t["anteriores"])
    assert t["sugestoes"]["weekly_km"] >= 10 and t["atuais"]["previsoes"]["21097"]

    p = c.get("/api/telas/plano", headers=H).json()
    assert p["resumo"]["planejados"] >= 3 and p["ritmos_sugeridos"]["recovery"][0] < p["ritmos_sugeridos"]["recovery"][1]

    ev = c.get("/api/telas/evolucao?periodo=3M", headers=H).json()
    assert len(ev["serie"]) == 12 and ev["meta_semanal_km"] == 37
    assert {t["run_type"] for t in ev["por_tipo"]} >= {"recovery", "longao", "tempo"}
    assert ev["corridas"] and all(x["ritmo"] for x in ev["corridas"])
    assert len(ev["plano"]) == 8 and sum(s["planejados"] for s in ev["plano"]) > 10
    assert any(s["perdidos"] for s in ev["plano"])
    assert ev["balanco"]["evoluiu"] or ev["balanco"]["melhorar"]
    assert len(ev["metas"]) == 4
    assert c.get("/api/telas/evolucao?periodo=1A", headers=H).json()["meta_semanal_km"] is None


# ---------------------------------------------------------------- cálculos

def _run(dia: date, km: float, pace: float, tipo: str = "recovery", hr: int | None = None) -> dict:
    return {"started_at": datetime.combine(dia, time(7), SP), "distance_m": km * 1000,
            "duration_s": km * pace, "run_type": tipo, "avg_hr": hr}


def test_meta_de_volume_tendencia_e_previsao():
    hoje = date(2026, 12, 9)  # quarta
    agora = datetime.combine(hoje, time(12), SP)
    runs = []
    for k in range(12, 0, -1):  # 12 semanas subindo 2 km por semana: 20, 22, ..., 42
        seg = hoje - timedelta(days=hoje.weekday()) - timedelta(weeks=k)
        runs.append(_run(seg + timedelta(days=1), 20 + 2 * (12 - k), 330))
    goal = {"kind": "weekly_distance", "weekly_km": 50.0, "target_pace_s": None, "race_distance_m": None,
            "created_at": agora - timedelta(weeks=8), "target_date": None}
    r = mt.avaliar(goal, runs, SP, agora)
    assert r["atual"] == pytest.approx((36 + 38 + 40 + 42) / 4)
    assert r["inicial"] == pytest.approx((20 + 22 + 24 + 26) / 4)
    assert r["progresso"] == pytest.approx(39 / 50)
    assert r["status"] == "no_caminho" and r["previsto_em"] > hoje
    # com prazo curto demais, a mesma tendência vira "atenção"
    assert mt.avaliar(goal | {"target_date": hoje + timedelta(days=7)}, runs, SP, agora)["status"] == "atencao"


def test_meta_de_ritmo_menor_e_melhor():
    assert mt.progresso("pace", 340, 330, 320) == pytest.approx(0.5)
    assert mt.progresso("pace", 340, 318, 320) == 1
    assert mt.progresso("pace", 310, 330, 320) == 0
    assert mt.batida("pace", 319, 320) and not mt.batida("weekly_distance", 30, 31)
    assert mt.inclinacao([1, None, 3]) is None and mt.inclinacao([1, 2, 3]) == pytest.approx(1)


def test_balanco_evoluiu_e_melhorar():
    hoje = date(2026, 12, 7)
    agora = datetime.combine(hoje, time(20), SP)
    runs = []
    for i in range(56):
        d = hoje - timedelta(days=i)
        recente = i < 28
        if d.weekday() in (1, 3, 6):
            tipo = "longao" if d.weekday() == 6 else "recovery"
            km = (14 if recente else 11) if tipo == "longao" else (8 if recente else 6)
            runs.append(_run(d, km, 320 if recente else 330, tipo, hr=145))
    r = bal.balanco(runs, SP, agora, meta_semanal_km=60,
                    planejados=[{"run_type": "longao", "feito": False}] * 3 + [{"run_type": "recovery", "feito": True}],
                    recordes_recentes=["5 km"])
    ev = {i["icone"] for i in r["evoluiu"]}
    me = " ".join(i["titulo"] for i in r["melhorar"])
    assert {"recorde", "volume"} <= ev or {"recorde", "ritmo"} <= ev
    assert "Abaixo da meta semanal" in me or "1 de 4 treinos do plano" in me
    assert any("treinos do plano" in i["titulo"] and "longões" in i["texto"]
               for i in bal.balanco(runs, SP, agora, planejados=[{"run_type": "longao", "feito": False}] * 3
                                    + [{"run_type": "recovery", "feito": True}])["melhorar"])
    assert len(r["evoluiu"]) <= bal.MAXIMO and len(r["melhorar"]) <= bal.MAXIMO

    vazio = bal.balanco([], SP, agora)
    assert vazio["evoluiu"] == [] and vazio["melhorar"][0]["icone"] == "alerta"


# ---------------------------------------------------------------- mover de dia (arrastar no plano)

def _plano_itens(c, semana: date) -> dict:
    d = c.get(f"/api/telas/plano?semana={semana}", headers=H).json()
    return {x["data"]: x for x in d["dias"]}


def test_mover_planejado_mantem_horario(c):
    hoje = _hoje()
    seg = hoje - timedelta(days=hoje.weekday())
    alvo = seg + timedelta(days=6)
    p = _planejar(c, seg + timedelta(days=5), scheduled_for=datetime.combine(seg + timedelta(days=5), time(18, 30), SP).isoformat())
    r = c.post("/api/planned/mover", json={"planejado": p["id"], "dia": str(alvo)}, headers=H)
    assert r.status_code == 200, r.text
    quando = datetime.fromisoformat(r.json()["planejado"]["scheduled_for"]).astimezone(SP)
    assert (quando.date(), quando.hour, quando.minute) == (alvo, 18, 30)
    assert [i["id"] for i in _plano_itens(c, seg)[str(alvo)]["itens"]] == [p["id"]]


def test_mover_feito_leva_a_corrida_e_recusa_o_futuro(c):
    hoje = _hoje()
    ontem, anteontem = hoje - timedelta(days=1), hoje - timedelta(days=2)
    p = _planejar(c, anteontem)
    run = _correr(c, anteontem)
    assert c.get(f"/api/planned?pendentes=true").json() == []  # a corrida cumpriu o planejado
    r = c.post("/api/planned/mover", json={"planejado": p["id"], "corrida": run["id"], "dia": str(ontem)}, headers=H)
    assert r.status_code == 200, r.text
    run2 = c.get(f"/api/runs/{run['id']}").json()
    inicio = datetime.fromisoformat(run2["started_at"]).astimezone(SP)
    assert (inicio.date(), inicio.hour) == (ontem, 7)
    assert r.json()["planejado"]["completed_run_id"] == run["id"]

    futuro = hoje + timedelta(days=2)
    r = c.post("/api/planned/mover", json={"planejado": p["id"], "dia": str(futuro)}, headers=H)
    assert r.status_code == 422
    # nada mudou com a recusa
    assert datetime.fromisoformat(c.get(f"/api/runs/{run['id']}").json()["started_at"]).astimezone(SP).date() == ontem


def test_mover_corrida_refaz_o_vinculo(c):
    hoje = _hoje()
    d1, d2 = hoje - timedelta(days=3), hoje - timedelta(days=1)
    p1 = _planejar(c, d1)
    p2 = _planejar(c, d2, title="Tempo", run_type="tempo")
    run = _correr(c, d1)
    r = c.post("/api/planned/mover", json={"corrida": run["id"], "dia": str(d2)}, headers=H)
    assert r.status_code == 200, r.text
    ps = {p["id"]: p for p in c.get("/api/planned").json()}
    assert ps[p1["id"]]["completed_run_id"] is None and ps[p2["id"]]["completed_run_id"] == run["id"]


def test_patch_da_data_da_corrida_refaz_o_vinculo(c):
    hoje = _hoje()
    d1, d2 = hoje - timedelta(days=4), hoje - timedelta(days=2)
    p1, p2 = _planejar(c, d1), _planejar(c, d2)
    run = _correr(c, d1)
    r = c.patch(f"/api/runs/{run['id']}", json={"started_at": _as(d2, 7), "run_type": "longao"}, headers=H)
    assert r.status_code == 200, r.text
    ps = {p["id"]: p for p in c.get("/api/planned").json()}
    assert ps[p1["id"]]["completed_run_id"] is None and ps[p2["id"]]["completed_run_id"] == run["id"]
