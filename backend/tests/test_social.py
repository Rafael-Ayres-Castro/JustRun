"""Social: visibilidade, seguir com aprovação, curtidas, comentários, notificações, feed,
privacidade do percurso, e os cálculos de conquistas, sequência e desafio do mês."""

import uuid
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from app.calc import conquistas as cq
from app.calc import geo
from app.config import LOCAL_USER_ID
from app.db.engine import get_engine
from app.repo import runs as runs_repo
from app.repo import social as s
from app.seed import popular

SP = ZoneInfo("America/Sao_Paulo")
H = {"X-Timezone": "America/Sao_Paulo"}
EU = uuid.UUID(LOCAL_USER_ID)
OUTRO = uuid.UUID("00000000-0000-4000-8000-0000000009aa")

# 3 km em linha reta para o leste, na latitude 0 (1 grau ≈ 111,2 km)
LINHA = [(0.0, k / 1000 * 3 / 111.195) for k in range(1001)]


@pytest.fixture
def c(make_client):
    return make_client()


def _corrida(user_id, dias=1, **extra):
    quando = datetime.now(timezone.utc) - timedelta(days=dias)
    dados = {"started_at": quando, "distance_m": 3000.0, "duration_s": 900, "run_type": "leve", "source": "gps",
             "avg_hr": 150, "route_polyline": geo.encode_polyline(LINHA)} | extra
    with get_engine().begin() as conn:
        return runs_repo.criar(conn, user_id, dados)


def _perfil(user_id, **campos):
    with get_engine().begin() as conn:
        s.perfil_publico(conn, user_id, campos.pop("nome", None))
        return s.atualizar_perfil_publico(conn, user_id, campos)


# ---------------------------------------------------------------- visibilidade e seguir

def test_seguir_com_aprovacao_e_visibilidade(c):
    _perfil(OUTRO, handle="outra.pessoa", nome="Outra Pessoa")
    run = _corrida(OUTRO)
    url = f"/api/social/corridas/{run['id']}"

    assert c.get(url).status_code == 404                     # não segue: não existe para mim
    r = c.post("/api/social/pessoas/outra.pessoa/seguir")
    assert r.json() == {"relacao": "pending"}                # ela aprova seguidores
    assert c.get(url).status_code == 404

    with get_engine().begin() as conn:
        assert s.aceitar(conn, OUTRO, EU)
    d = c.get(url, headers=H).json()
    assert d["autor"]["handle"] == "outra.pessoa" and d["visibilidade"] == "followers"
    assert d["avg_hr"] is None                               # FC só para o dono
    # começo e fim escondidos: sobram ~2,6 km dos 3 km
    assert geo.comprimento(geo.decode_polyline(d["percurso"])) == pytest.approx(2600, abs=30)
    assert [i["id"] for i in c.get("/api/social/feed", headers=H).json()["itens"]] == [str(run["id"])]

    # privada: some de novo, inclusive do feed
    with get_engine().begin() as conn:
        runs_repo.atualizar(conn, OUTRO, run["id"], {"visibility": "private"})
    assert c.get(url).status_code == 404
    assert c.get("/api/social/feed", headers=H).json()["itens"] == []

    # pública: qualquer um vê, mesmo sem seguir
    with get_engine().begin() as conn:
        runs_repo.atualizar(conn, OUTRO, run["id"], {"visibility": "public"})
    c.delete("/api/social/pessoas/outra.pessoa/seguir")
    assert c.get(url).status_code == 200
    assert c.get("/api/social/feed", headers=H).json()["itens"] == []  # o feed é só de quem você segue


def test_seguir_sem_aprovacao_e_regras(c):
    _perfil(OUTRO, handle="aberta", approve_followers=False)
    assert c.post("/api/social/pessoas/aberta/seguir").json() == {"relacao": "accepted"}
    assert c.post("/api/social/pessoas/@ABERTA/seguir").json() == {"relacao": "accepted"}  # idempotente
    p = c.get("/api/social/pessoas/aberta", headers=H).json()
    assert p["relacao"] == "accepted" and p["seguidores"] == 1
    assert c.post("/api/social/pessoas/corredor.inexistente/seguir").status_code == 404

    meu = c.get("/api/telas/perfil", headers=H).json()["pessoa"]["handle"]
    assert c.post(f"/api/social/pessoas/{meu}/seguir").status_code == 422


def test_handle_unico_e_valido(c):
    _perfil(OUTRO, handle="ocupado")
    c.get("/api/telas/perfil", headers=H)
    assert c.patch("/api/social/perfil", json={"handle": "ocupado"}).status_code == 409
    assert c.patch("/api/social/perfil", json={"handle": "com espaço"}).status_code == 422
    r = c.patch("/api/social/perfil", json={"handle": "@Livre_1", "display_name": "Rafa", "bio": ""})
    assert r.status_code == 200
    assert r.json()["handle"] == "livre_1" and r.json()["bio"] is None and r.json()["iniciais"] == "RA"
    assert c.get("/api/me").json()["display_name"] == "Rafa"  # o nome do perfil acompanha


def test_deixar_de_aprovar_aceita_pedidos_pendentes(c):
    c.get("/api/telas/perfil", headers=H)
    _perfil(OUTRO, handle="fa")
    with get_engine().begin() as conn:
        assert s.seguir(conn, OUTRO, EU) == "pending"
    assert c.get("/api/social/notificacoes", headers=H).json()["pedidos"][0]["handle"] == "fa"
    c.patch("/api/social/perfil", json={"approve_followers": False})
    with get_engine().begin() as conn:
        assert s.relacao(conn, OUTRO, EU) == "accepted"


# ---------------------------------------------------------------- curtidas, comentários e notificações

def test_curtidas_comentarios_e_notificacoes(c):
    _perfil(OUTRO, handle="amiga", approve_followers=False)
    c.post("/api/social/pessoas/amiga/seguir")
    meu = _corrida(EU, dias=2)
    dela = _corrida(OUTRO, dias=1)
    with get_engine().begin() as conn:
        s.seguir(conn, OUTRO, EU)
        s.aceitar(conn, EU, OUTRO)

    r = c.post(f"/api/social/corridas/{dela['id']}/curtida").json()
    assert r == {"curtidas": 1, "curti": True, "comentarios": 0}
    assert c.post(f"/api/social/corridas/{dela['id']}/curtida").json()["curtidas"] == 1  # não duplica
    assert c.delete(f"/api/social/corridas/{dela['id']}/curtida").json()["curti"] is False

    # ela curte e comenta a minha; eu apago o comentário dela (sou o dono do treino)
    with get_engine().begin() as conn:
        s.curtir(conn, OUTRO, meu["id"])
        com = s.comentar(conn, OUTRO, meu["id"], "Boa!")
    n = c.get("/api/social/notificacoes", headers=H).json()
    assert {(x["tipo"], x["nova"]) for x in n["itens"]} == {("curtida", True), ("comentario", True), ("seguiu", True)}
    assert c.get("/api/social/feed", headers=H).json()["notificacoes_novas"] == 3
    c.post("/api/social/notificacoes/vistas")
    assert c.get("/api/social/feed", headers=H).json()["notificacoes_novas"] == 0

    d = c.get(f"/api/social/corridas/{meu['id']}", headers=H).json()
    assert d["avg_hr"] == 150 and d["curtiram"][0]["handle"] == "amiga"
    assert d["comentarios"][0]["pode_apagar"] is True
    assert c.delete(f"/api/social/comentarios/{com['id']}").status_code == 204

    # no treino dela, o comentário dela não é meu para apagar
    with get_engine().begin() as conn:
        com2 = s.comentar(conn, OUTRO, dela["id"], "Treino meu")
    assert c.delete(f"/api/social/comentarios/{com2['id']}").status_code == 403
    novo = c.post(f"/api/social/corridas/{dela['id']}/comentarios", json={"texto": "  Show  "})
    assert novo.status_code == 201 and novo.json()["texto"] == "Show"
    assert c.post(f"/api/social/corridas/{dela['id']}/comentarios", json={"texto": ""}).status_code == 422


def test_visibilidade_pelo_patch_do_treino(c):
    run = _corrida(EU)
    assert c.patch(f"/api/runs/{run['id']}", json={"visibility": "private"}).json()["visibility"] == "private"
    assert c.patch(f"/api/runs/{run['id']}", json={"visibility": "todos"}).status_code == 422
    d = c.get(f"/api/social/corridas/{run['id']}", headers=H).json()
    assert d["visibilidade"] == "private" and d["visibilidade_propria"] == "private"
    # o dono vê o percurso inteiro
    assert geo.comprimento(geo.decode_polyline(d["percurso"])) == pytest.approx(3000, abs=10)


def test_seed_social(make_client):
    cli = make_client()
    with get_engine().begin() as conn:
        n = popular(conn, EU, SP)
    assert n["follows"] and n["runs (amigos)"]
    f = cli.get("/api/social/feed", headers=H).json()
    assert len(f["itens"]) == 15 and f["proximo"] and f["pedidos"] == 1
    assert f["ranking"]["itens"] and any(i["eu"] for i in f["ranking"]["itens"])
    # os regenerativos da Carla são privados: não aparecem
    vistos = []
    antes = None
    while True:
        pg = cli.get("/api/social/feed", params={"antes": antes} if antes else {}, headers=H).json()
        vistos += pg["itens"]
        antes = pg["proximo"]
        if not antes:
            break
    assert not [i for i in vistos if i["autor"]["handle"] == "carla.menezes" and i["run_type"] == "regenerativo"]
    assert len({i["id"] for i in vistos}) == len(vistos)
    assert [p["handle"] for p in cli.get("/api/social/pessoas", headers=H).json()["sugestoes"]] == ["fabio.lins"]
    # rodar o seed de novo não duplica
    with get_engine().begin() as conn:
        assert popular(conn, EU, SP)["follows"] == n["follows"]


# ---------------------------------------------------------------- cálculos

def test_aparar_pontas():
    pts = geo.aparar_pontas(LINHA, 200)
    assert geo.comprimento(pts) == pytest.approx(2600, abs=5)
    assert geo.haversine(pts[0], LINHA[0]) == pytest.approx(200, abs=1)
    assert geo.aparar_pontas(LINHA[:200], 200) is None  # 600 m: não sobra nada útil


def _r(dia: date, km: float, h: int = 7):
    return {"started_at": datetime(dia.year, dia.month, dia.day, h, tzinfo=SP), "distance_m": km * 1000,
            "duration_s": int(km * 330)}


def test_sequencia_de_semanas():
    hoje = date(2026, 12, 3)  # quinta
    seg = hoje - timedelta(days=3)
    rs = [_r(seg - timedelta(days=7 * k), 5) for k in range(1, 5)]  # 4 semanas antes desta
    q = cq.sequencia(rs, SP, hoje)
    assert q["semanas"] == 4 and q["em_risco"] and not q["esta_semana"]
    q = cq.sequencia([*rs, _r(hoje, 5)], SP, hoje)
    assert q["semanas"] == 5 and not q["em_risco"] and q["ultimas"][-5:] == [True] * 5
    # um buraco zera a sequência atual, mas o recorde fica
    q = cq.sequencia([_r(seg - timedelta(days=21 + 7 * k), 5) for k in range(6)], SP, hoje)
    assert q["semanas"] == 0 and q["recorde"] == 6


def test_medalhas_e_desafio():
    hoje = date(2026, 12, 20)
    rs = [_r(date(2026, 12, 1), 5.2), _r(date(2026, 12, 2), 10.5, h=6), _r(date(2026, 11, 3), 30)]
    ms = {m["id"]: m for m in cq.medalhas(rs, SP, hoje)}
    assert ms["primeira"]["obtida_em"] == date(2026, 11, 3)
    assert ms["10k"]["obtida_em"] == date(2026, 11, 3)
    assert ms["meia"]["obtida_em"] == date(2026, 11, 3)
    assert ms["maratona"]["obtida_em"] is None and ms["maratona"]["falta"] == "faltam 12,2 km"
    assert ms["100km"]["progresso"] == pytest.approx(0.457)
    assert ms["madrugador"]["falta"] == "faltam 9"

    d = cq.desafio_do_mes(rs, SP, hoje)
    assert d["meta_km"] == 40 and d["km"] == pytest.approx(15.7) and d["dias_restantes"] == 11
