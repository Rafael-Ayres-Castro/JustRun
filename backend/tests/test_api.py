"""API no modo local: CRUD, corrida do GPS, validação, telas e isolamento entre usuários."""

import uuid
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from app.config import LOCAL_USER_ID
from app.db.engine import get_engine
from app.repo import notes as notes_repo
from app.repo import runs as runs_repo
from app.seed import popular

SP = ZoneInfo("America/Sao_Paulo")
H = {"X-Timezone": "America/Sao_Paulo"}
GRAU = 111_195.0


@pytest.fixture
def c(make_client):
    return make_client()


@pytest.fixture
def semeado(make_client):
    cli = make_client()
    with get_engine().begin() as conn:
        popular(conn, uuid.UUID(LOCAL_USER_ID), SP)
    return cli


def _ontem(h=7):
    return (datetime.now(timezone.utc) - timedelta(days=1)).replace(hour=h, minute=0, second=0, microsecond=0)


def _manual(c, **extra):
    corpo = {"started_at": _ontem().isoformat(), "distance_m": 5000, "duration_s": 1500, "run_type": "recovery"} | extra
    return c.post("/api/runs", json=corpo, headers=H)


def _trecho(segundos, t0=0, lon0=0.0, ms=3.0):
    return [[0.0, lon0 + ms * s / GRAU, t0 + s] for s in range(segundos + 1)]


# ---------------------------------------------------------------- treino manual e anotação

def test_treino_manual_anotacao_e_tenis(c):
    r = _manual(c)
    assert r.status_code == 201
    run = r.json()
    assert run["source"] == "manual" and run["avg_pace_s_per_km"] == 300 and run["title"] is None

    shoe = c.post("/api/shoes", json={"name": "Tênis", "initial_km": 100}).json()
    n = c.put(f"/api/runs/{run['id']}/note", json={"effort": 6, "feel_tags": ["Calor", "Calor"], "shoe_id": shoe["id"]})
    assert n.status_code == 200
    assert n.json()["feel_tags"] == ["Calor"]
    # km do tênis = inicial + corridas anotadas com ele
    assert c.get("/api/shoes").json()[0]["km"] == pytest.approx(105)

    # tipo muda; o título continua vindo do tipo
    assert c.patch(f"/api/runs/{run['id']}", json={"run_type": "tempo"}).json()["run_type"] == "tempo"
    assert c.get(f"/api/telas/treino/{run['id']}", headers=H).json()["title"] == "Tempo run"

    # apagar a corrida leva a anotação junto (cascade) e o km do tênis volta
    assert c.delete(f"/api/runs/{run['id']}").status_code == 204
    assert c.get(f"/api/runs/{run['id']}").status_code == 404
    assert c.get("/api/shoes").json()[0]["km"] == pytest.approx(100)


@pytest.mark.parametrize("extra, trecho", [
    ({"started_at": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()}, "futuro"),
    ({"duration_s": 60}, "não batem"),
    ({"run_type": "corrida"}, "Input should be"),
    ({"started_at": "2026-12-01T07:00:00"}, "fuso"),
])
def test_validacao_do_treino_manual(c, extra, trecho):
    r = _manual(c, **extra)
    assert r.status_code == 422
    assert trecho in str(r.json()["detail"])


def test_anotacao_com_tenis_inexistente(c):
    run = _manual(c).json()
    r = c.put(f"/api/runs/{run['id']}/note", json={"shoe_id": str(uuid.uuid4())})
    assert r.status_code == 422


def test_ids_invalidos_viram_404(c):
    assert c.get("/api/runs/nao-e-uuid").status_code == 404
    assert c.get("/api/telas/treino/nao-e-uuid", headers=H).status_code == 404
    assert c.get(f"/api/telas/anotar/{uuid.uuid4()}", headers=H).status_code == 404


def test_distancia_de_treino_do_gps_nao_muda(c):
    corpo = {"id": str(uuid.uuid4()), "started_at": _ontem().isoformat(), "trechos": [_trecho(400)], "duration_s": 400}
    run = c.post("/api/runs/gps", json=corpo).json()
    assert c.patch(f"/api/runs/{run['id']}", json={"distance_m": 9000}).status_code == 422


# ---------------------------------------------------------------- corrida do GPS

def test_corrida_do_gps_parciais_percurso_e_reenvio(c):
    rid = str(uuid.uuid4())
    corpo = {
        "id": rid, "started_at": _ontem().isoformat(), "run_type": "recovery",
        # 3 m/s por 400 s, pausa, mais 400 s; o "salto" entre os trechos não conta
        "trechos": [_trecho(400), _trecho(400, t0=401, lon0=0.05)],
        "duration_s": 801, "elapsed_s": 900,
    }
    r = c.post("/api/runs/gps", json=corpo)
    assert r.status_code == 201
    run = r.json()
    assert run["source"] == "gps" and run["route_polyline"]
    assert run["distance_m"] == pytest.approx(2400, abs=3)

    det = c.get(f"/api/runs/{rid}").json()
    assert [s["split_index"] for s in det["splits"]] == [1, 2, 3]
    assert det["splits"][0]["duration_s"] == pytest.approx(333.3, abs=1)
    assert det["splits"][-1]["distance_m"] == pytest.approx(400, abs=3)

    # reenvio da mesma corrida (resposta perdida): não duplica
    again = c.post("/api/runs/gps", json=corpo)
    assert again.status_code == 200 and again.json()["id"] == rid
    assert len(c.get("/api/runs").json()) == 1


def test_corrida_curta_demais(c):
    corpo = {"id": str(uuid.uuid4()), "started_at": _ontem().isoformat(), "trechos": [_trecho(5)], "duration_s": 5}
    assert c.post("/api/runs/gps", json=corpo).status_code == 422


def test_corrida_marca_o_planejado_do_dia(c):
    dia = _ontem(h=9)
    p = c.post("/api/planned", json={"scheduled_for": dia.isoformat(), "title": "Rodagem", "run_type": "recovery"}).json()
    corpo = {"id": str(uuid.uuid4()), "started_at": (dia + timedelta(minutes=10)).isoformat(),
             "trechos": [_trecho(400)], "duration_s": 400}
    run = c.post("/api/runs/gps", json=corpo, headers=H).json()
    plan = c.get("/api/planned").json()[0]
    assert plan["id"] == p["id"] and plan["completed_run_id"] == run["id"]


# ---------------------------------------------------------------- metas, planejados, perfil

def test_metas_e_perfil(c):
    assert c.post("/api/goals", json={"kind": "race_time"}).status_code == 422
    g = c.post("/api/goals", json={"kind": "weekly_distance", "weekly_km": 30}).json()
    assert c.patch(f"/api/goals/{g['id']}", json={"weekly_km": 35}).json()["weekly_km"] == 35
    assert c.get("/api/telas/hoje", headers=H).json()["semana"]["meta_km"] == 35
    assert c.patch("/api/me", json={"max_hr": 186}).json()["max_hr"] == 186
    assert c.delete(f"/api/goals/{g['id']}").status_code == 204


def test_planejado_com_faixa_invertida(c):
    r = c.post("/api/planned", json={"scheduled_for": _ontem().isoformat(), "title": "x",
                                     "target_pace_min_s": 300, "target_pace_max_s": 280})
    assert r.status_code == 422


# ---------------------------------------------------------------- telas

def test_telas_vazias_nao_quebram(c):
    for url in ("/api/telas/hoje", "/api/telas/treinos", "/api/telas/calendario?ano=2026&mes=2",
                "/api/telas/evolucao?periodo=1A", "/api/telas/garmin", "/api/telas/prova", "/api/telas/anotar/novo"):
        assert c.get(url, headers=H).status_code == 200, url
    h = c.get("/api/telas/hoje", headers=H).json()
    assert h["ultimo"] is None and h["meta"] is None and h["semana"]["km"] == 0


def test_telas_com_seed(semeado):
    c = semeado
    hoje = c.get("/api/telas/hoje", headers=H).json()
    assert hoje["semana"]["meta_km"] == 37
    assert len(hoje["semana"]["dias"]) == 7 and sum(d["hoje"] for d in hoje["semana"]["dias"]) == 1
    # a meta de prova nasce com o plano do seed (agora), então o progresso começa do zero
    assert hoje["meta"]["fonte"] == "garmin" and hoje["meta"]["target_time_s"] == 5400
    td = hoje["treino_do_dia"]
    assert td["tem_plano"] and td["estado"] in ("hoje", "feito", "descanso")
    assert td["plano"]["semana"] == 1 and td["plano"]["total"] == 27
    assert td["proximo"] is None or td["proximo"]["title"]

    lista = c.get("/api/telas/treinos?semanas=2", headers=H).json()
    assert len(lista["semanas"]) == 2 and lista["tem_mais"]
    assert lista["totais"]["treinos"] > 0

    rid = hoje["ultimo"]["id"]
    det = c.get(f"/api/telas/treino/{rid}", headers=H).json()
    assert [z["faixa"] for z in det["zonas"]] == ["<130", "130–145", "146–156", "157–167", "168+"]
    assert det["comparacao"] and det["note"]["effort"] == 7 and det["shoe"]["km"] == pytest.approx(412)

    for periodo in ("3M", "6M", "1A"):
        ev = c.get(f"/api/telas/evolucao?periodo={periodo}", headers=H).json()
        assert len(ev["volume"]["barras"]) == {"3M": 12, "6M": 6, "1A": 12}[periodo]
    assert len(ev["previsao"]["historico"]) == 6 and len(ev["previsao"]["projecao"]) == 6
    assert ev["recordes"][2]["time_s"] == pytest.approx(2892)  # a prova de 10 km

    g = c.get("/api/telas/garmin", headers=H).json()
    assert g["conectado"] and g["recebidos"]
    assert c.patch("/api/garmin/opcoes", json={"opcoes": {"live": True}}).json()["live"] is True
    assert c.patch("/api/garmin/opcoes", json={"opcoes": {"outra": True}}).status_code == 422
    # a conexão do seed usa a chave do .env, que nos testes não existe
    assert c.post("/api/garmin/sync").status_code == 422
    assert c.delete("/api/garmin").status_code == 204
    assert c.get("/api/telas/garmin", headers=H).json()["conectado"] is False


def test_fuso_do_aparelho_decide_o_dia(c):
    # 23h30 de domingo em São Paulo = 02h30 de segunda em UTC
    dom = datetime(2026, 11, 29, 23, 30, tzinfo=SP)
    _manual(c, started_at=dom.isoformat())
    sp = c.get("/api/telas/calendario?ano=2026&mes=11", headers=H).json()
    utc = c.get("/api/telas/calendario?ano=2026&mes=11", headers={"X-Timezone": "UTC"}).json()
    dia = lambda cal, n: next(d for d in cal["dias"] if d["doMes"] and d["n"] == n)  # noqa: E731
    assert dia(sp, 29)["km"] == 5 and dia(sp, 30)["km"] == 0
    assert dia(utc, 30)["km"] == 5
    # fuso inválido cai no padrão
    assert c.get("/api/telas/hoje", headers={"X-Timezone": "Lua/Base"}).status_code == 200


# ---------------------------------------------------------------- isolamento (o SQLite não tem RLS)

def test_repositorios_filtram_por_usuario(c):
    a, b = uuid.uuid4(), uuid.uuid4()
    with get_engine().begin() as conn:
        run = runs_repo.criar(conn, a, {"started_at": _ontem(), "distance_m": 5000, "duration_s": 1500})
        shoe = notes_repo.criar_tenis(conn, a, {"name": "do A"})
        notes_repo.salvar(conn, a, run["id"], {"effort": 5, "feel_tags": []})

        assert runs_repo.obter(conn, b, run["id"]) is None
        assert runs_repo.listar(conn, b) == []
        assert notes_repo.obter(conn, b, run["id"]) is None
        assert notes_repo.listar_tenis(conn, b) == []
        assert runs_repo.atualizar(conn, b, run["id"], {"title": "invadido"}) is None
        assert runs_repo.apagar(conn, b, run["id"]) is False
        assert notes_repo.apagar_tenis(conn, b, shoe["id"]) is False
        assert runs_repo.obter(conn, a, run["id"])["title"] is None


def test_banco_sem_migration_diz_o_motivo(make_client):
    """Deploy antes do SQL no Supabase: a tela recebe o motivo, não um 500 genérico."""
    from sqlalchemy.exc import ProgrammingError

    c = make_client()

    class SemTabela(Exception):
        sqlstate = "42P01"

    def falha():
        raise ProgrammingError("select", {}, SemTabela('relation "public.training_plans" does not exist'))

    c.app.add_api_route("/api/_sem_migration", falha)
    c.app.router.routes.insert(0, c.app.router.routes.pop())  # antes do frontend montado em "/"
    r = c.get("/api/_sem_migration")
    assert r.status_code == 503
    assert "migration" in r.json()["detail"] and "training_plans" in r.json()["detail"]
