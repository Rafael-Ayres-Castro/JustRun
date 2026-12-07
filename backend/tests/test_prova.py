"""Etapa 8: plano de prova (modelo da meia maratona em 27 semanas), testes e sincronização."""

import uuid
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest

from app import garmin_sync
from app import plano_modelo as pm
from app import prova as pv
from app.config import LOCAL_USER_ID
from app.db.engine import get_engine
from app.integrations.atividade import Atividade

SP = ZoneInfo("America/Sao_Paulo")
H = {"X-Timezone": "America/Sao_Paulo"}


@pytest.fixture
def c(make_client):
    return make_client()


def _hoje() -> date:
    return datetime.now(SP).date()


def _as(d: date, h: int = 7) -> str:
    return datetime.combine(d, time(h, 0), SP).isoformat()


def _criar(c, race_date: date, alvo: int = 5400, **extra):
    r = c.post("/api/planos", json={"race_date": race_date.isoformat(), "target_time_s": alvo} | extra, headers=H)
    assert r.status_code == 201, r.text
    return r.json()


def _semana(c, d: date) -> dict:
    return c.get(f"/api/telas/plano?semana={d.isoformat()}", headers=H).json()


def _itens(semana: dict) -> list[dict]:
    return [it for dia in semana["dias"] for it in dia["itens"]]


# ---------------------------------------------------------------- modelo

def test_modelo_igual_a_planilha():
    g = pm.gerar("meia_27", date(2027, 6, 13), 5400)
    assert g["start_date"] == date(2026, 12, 7)  # a segunda da planilha
    assert len(g["weeks"]) == 27 and len(g["treinos"]) == 108
    assert g["weeks"][0]["km"] == 34 and g["weeks"][18]["km"] == 55.5  # semana 1 e a de pico
    assert sum(w["km"] for w in g["weeks"]) == pytest.approx(1156.6)  # o "Total no plano" da planilha
    ultimo = g["treinos"][-1]
    assert ultimo["dia"] == date(2027, 6, 13) and ultimo["title"] == "Meia maratona"
    assert ultimo["target_distance_m"] == pytest.approx(21100)
    # quarta da semana 1 é o teste de 5K; domingo da 12 o de 10K
    assert g["treinos"][1]["title"] == "Teste 5K" and g["treinos"][1]["pace_kind"] == "maximo"
    assert g["treinos"][4 * 11 + 3]["pace_kind"] == "ritmo_10k"


def test_ritmos_como_na_planilha():
    p = pm.ritmo_prova(5400)
    assert p == pytest.approx(255.954, abs=0.01)  # 4:16/km
    assert pm.ritmo_10k(p) == pytest.approx(p * (10 / 21.0975) ** 0.06)
    assert pm.faixa("limite", 95, p) == (pytest.approx(round(p + 95, 1)), None)
    assert pm.faixa("tiro", -8, p) == (round(p - 8, 1), round(p - 8, 1))
    assert pm.faixa("maximo", None, p) == (None, None)
    assert pm.arredondar_meta(5555) == 5580
    assert pm.riegel(1230, 5000, pm.MEIA_M) == pytest.approx(1230 * (21.0975 / 5) ** 1.06)


# ---------------------------------------------------------------- criar e mudar

def test_criar_plano_cria_treinos_e_meta(c):
    hoje = _hoje()
    corrida = pv.data_sugerida(hoje)
    avulso = c.post("/api/planned", json={"scheduled_for": _as(hoje + timedelta(days=3)), "title": "Rodagem"}).json()
    t = c.get("/api/telas/prova", headers=H).json()
    assert t["plano"] is None and t["data_sugerida"] == corrida.isoformat() and t["conflitos"] == 1

    plano = _criar(c, corrida)
    assert plano["start_date"] == (hoje - timedelta(days=hoje.weekday())).isoformat()
    assert c.get(f"/api/planned/{avulso['id']}").status_code in (404, 405)
    assert all(p["id"] != avulso["id"] for p in c.get("/api/planned").json())  # o avulso saiu

    meta = next(g for g in c.get("/api/goals").json() if g["active"] and g["kind"] == "race_time")
    assert meta["target_time_s"] == 5400 and meta["id"] == plano["goal_id"]

    s = _semana(c, hoje)
    assert s["prova"]["semana"] == 1 and s["prova"]["fase"] == "Base" and s["prova"]["tipo"] == "Teste"
    itens = _itens(s)
    assert [i["title"] for i in itens] == ["Recovery", "Teste 5K", "Tempo run", "Longão"]
    rec = itens[0]
    assert rec["pace_kind"] == "limite" and rec["target_pace_min_s"] == pytest.approx(255.95 + 95, abs=0.1)
    assert rec["zona"]["nome"] == "Recovery"

    assert c.post("/api/planos", json={"race_date": corrida.isoformat(), "target_time_s": 5400}).status_code == 409
    td = c.get("/api/telas/hoje", headers=H).json()["treino_do_dia"]
    assert td["plano"]["semana"] == 1 and td["plano"]["dias_para_prova"] == (corrida - hoje).days


def test_prova_precisa_ser_domingo(c):
    sabado = pv.data_sugerida(_hoje()) - timedelta(days=1)
    r = c.post("/api/planos", json={"race_date": sabado.isoformat(), "target_time_s": 5400})
    assert r.status_code == 422


def test_mudar_tempo_alvo_recalcula_so_o_que_falta(c):
    hoje = _hoje()
    # plano começado 3 semanas atrás: as semanas 1 a 3 já passaram
    corrida = pv.data_sugerida(hoje) - timedelta(weeks=3)
    plano = _criar(c, corrida)
    passado = _itens(_semana(c, hoje - timedelta(weeks=2)))[0]
    futuro = _itens(_semana(c, hoje + timedelta(weeks=1)))[0]

    r = c.patch(f"/api/planos/{plano['id']}", json={"target_time_s": 5580}, headers=H)  # 1:33:00
    assert r.status_code == 200
    novo_ritmo = 5580 / 21.0975
    depois_p = _itens(_semana(c, hoje - timedelta(weeks=2)))[0]
    depois_f = _itens(_semana(c, hoje + timedelta(weeks=1)))[0]
    assert depois_p["target_pace_min_s"] == passado["target_pace_min_s"]
    assert depois_f["target_pace_min_s"] == pytest.approx(novo_ritmo + 95, abs=0.1) != futuro["target_pace_min_s"]
    meta = next(g for g in c.get("/api/goals").json() if g["id"] == plano["goal_id"])
    assert meta["target_time_s"] == 5580

    # ritmo digitado à mão deixa de seguir o tempo alvo
    c.patch(f"/api/planned/{depois_f['id']}", json={"target_pace_min_s": 400})
    c.patch(f"/api/planos/{plano['id']}", json={"target_time_s": 5400}, headers=H)
    assert _itens(_semana(c, hoje + timedelta(weeks=1)))[0]["target_pace_min_s"] == 400


def test_mudar_data_da_prova_leva_os_treinos(c):
    hoje = _hoje()
    corrida = pv.data_sugerida(hoje)
    plano = _criar(c, corrida)
    r = c.patch(f"/api/planos/{plano['id']}", json={"race_date": (corrida + timedelta(weeks=2)).isoformat()}, headers=H)
    assert r.status_code == 200 and r.json()["start_date"] == (date.fromisoformat(plano["start_date"])
                                                               + timedelta(weeks=2)).isoformat()
    assert not _itens(_semana(c, hoje))
    assert [i["title"] for i in _itens(_semana(c, hoje + timedelta(weeks=2)))][0] == "Recovery"
    assert c.patch(f"/api/planos/{plano['id']}", json={"race_date": (corrida + timedelta(days=15)).isoformat()},
                   headers=H).status_code == 422


def test_apagar_plano_e_gerar_em_construcao(c):
    plano = _criar(c, pv.data_sugerida(_hoje()))
    assert c.post("/api/planos/gerar", json={"distancia": "meia", "race_date": "2027-06-13"}).status_code == 501
    assert c.delete(f"/api/planos/{plano['id']}").status_code == 204
    assert not c.get("/api/planned").json()
    assert c.get("/api/telas/prova", headers=H).json()["plano"] is None


# ---------------------------------------------------------------- testes e comparação

def test_teste_de_5k_vem_da_corrida_e_preve_a_meia(c):
    hoje = _hoje()
    corrida = pv.data_sugerida(hoje) - timedelta(weeks=5)  # a semana 1 foi há 5 semanas
    plano = _criar(c, corrida)
    quarta = date.fromisoformat(plano["start_date"]) + timedelta(days=2)
    # treino manual de 8 km em 40 min: 5 km em 25:00 pela proporção
    r = c.post("/api/runs", json={"started_at": _as(quarta), "distance_m": 8000, "duration_s": 2400,
                                  "run_type": "prova"}, headers=H)
    assert r.status_code == 201

    t = c.get("/api/telas/prova", headers=H).json()["plano"]
    t5 = next(x for x in t["testes"] if x["chave"] == "5k")
    assert t5["status"] == "feito" and t5["fonte"] == "garmin" and t5["tempo_s"] == pytest.approx(1500)
    prev = 1500 * (21.0975 / 5) ** 1.06
    assert t5["previsao_s"] == pytest.approx(prev)
    assert t5["sugestao_s"] == pm.arredondar_meta(prev)  # bem acima de 1:30: sugere mudar
    assert t["semana_atual"] == 6 and t["fase_atual"] == "Base" and t["total_semanas"] == 27
    assert len(t["fases"]) == 4 and t["fases"][0] == {"nome": "Base", "de": 1, "ate": 6}

    item = next(i for i in _itens(_semana(c, quarta)) if i["title"] == "Teste 5K")
    assert item["status"] == "feito" and item["teste"]["tempo_s"] == pytest.approx(1500)

    # resultado digitado vale sobre o da corrida
    c.patch(f"/api/planos/{plano['id']}", json={"testes": {"5k": 1140}}, headers=H)
    t5 = next(x for x in c.get("/api/telas/prova", headers=H).json()["plano"]["testes"] if x["chave"] == "5k")
    assert t5["tempo_s"] == 1140 and t5["fonte"] == "manual" and t5["sugestao_s"] is None


def test_recovery_rapido_demais_e_tiros_sem_comparar_media(c):
    hoje = _hoje()
    plano = _criar(c, pv.data_sugerida(hoje) - timedelta(weeks=1))
    seg = date.fromisoformat(plano["start_date"])
    lim = 5400 / 21.0975 + 95
    c.post("/api/runs", json={"started_at": _as(seg + timedelta(days=1)), "distance_m": 5000,
                              "duration_s": round(5 * (lim - 20)), "run_type": "regenerativo"}, headers=H)
    c.post("/api/runs", json={"started_at": _as(seg + timedelta(days=4)), "distance_m": 7000,
                              "duration_s": 7 * 330, "run_type": "tempo"}, headers=H)
    its = {i["title"]: i for i in _itens(_semana(c, seg))}
    assert its["Recovery"]["status"] == "feito" and its["Recovery"]["comparacao"]["ritmo"] == "rapido"
    assert its["Tempo run"]["status"] == "feito" and its["Tempo run"]["comparacao"]["ritmo"] is None
    assert its["Teste 5K"]["status"] == "perdido"


def test_sincronizar_diz_quais_treinos_do_plano_foram_cumpridos(c):
    hoje = _hoje()
    plano = _criar(c, pv.data_sugerida(hoje) - timedelta(weeks=1))
    terca = date.fromisoformat(plano["start_date"]) + timedelta(days=1)
    uid = uuid.UUID(LOCAL_USER_ID)
    a = Atividade(started_at=datetime.combine(terca, time(6, 30), SP), distance_m=5100, duration_s=1900,
                  garmin_activity_id=987654321)
    with get_engine().begin() as conn:
        r = garmin_sync.gravar_atividade(conn, uid, a, SP)
    assert r.status == "novo" and r.run["run_type"] == "regenerativo"
    resumo = garmin_sync.resumo([r])
    assert [x["title"] for x in resumo["cumpridos"]] == ["Recovery"]
    assert resumo["cumpridos"][0]["run_id"] == r.run["id"]


def test_me_diz_se_o_garmin_sincroniza(c):
    assert c.get("/api/me").json()["garmin_conectado"] is False
