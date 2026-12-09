"""Etapa 4: arquivos FIT/GPX/TCX, Personal API (com HTTP falso), junção com o GPS, OAuth mock e webhook.

Nenhum teste fala com a Garmin de verdade.
"""

import io
import uuid
import zipfile
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import jwt
import pytest
from cryptography.fernet import Fernet

from app import garmin_sync
from app.auth import CurrentUser
from app.config import LOCAL_USER_ID, Settings, get_settings
from app.db.engine import get_engine, user_transaction
from app.integrations import garmin as gm
from app.integrations.arquivos import ler_arquivo, ler_fit, ler_gpx, ler_tcx, nome_aparelho, titulo_util
from app.integrations.atividade import Atividade, DiaSaude
from app.repo import planos
from app.seed import popular
from tests.fit_sintetico import corrida

SP = ZoneInfo("America/Sao_Paulo")
H = {"X-Timezone": "America/Sao_Paulo"}
USER = CurrentUser(uuid.UUID(LOCAL_USER_ID), None, {"sub": LOCAL_USER_ID, "role": "authenticated"})
GRAU = 111_195.0


def _ontem(h=9) -> datetime:
    return (datetime.now(timezone.utc) - timedelta(days=1)).replace(hour=h, minute=0, second=0, microsecond=0)


def _gpx(inicio: datetime, segundos: int, ms=3.0, pausa_em=None, pausa_s=0, nome="Rio de Janeiro Corrida") -> bytes:
    pts, t = [], inicio
    for s in range(segundos + 1):
        if s == pausa_em:
            t += timedelta(seconds=pausa_s)
        lon = -43.2 + s * ms / GRAU
        pts.append(f'<trkpt lat="0.0" lon="{lon:.7f}"><ele>{10 + s * 0.01:.2f}</ele>'
                   f'<time>{t.strftime("%Y-%m-%dT%H:%M:%SZ")}</time><extensions><gpxtpx:TrackPointExtension>'
                   f'<gpxtpx:hr>{140 + s % 10}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>')
        t += timedelta(seconds=1)
    return (f'<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Garmin Connect" '
            f'xmlns="http://www.topografix.com/GPX/1/1" '
            f'xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"><trk><name>{nome}</name>'
            f'<type>running</type><trkseg>{"".join(pts)}</trkseg></trk></gpx>').encode()


def _tcx(inicio: datetime, segundos: int, ms=3.0) -> bytes:
    pts = "".join(
        f'<Trackpoint><Time>{(inicio + timedelta(seconds=s)).strftime("%Y-%m-%dT%H:%M:%S.000Z")}</Time>'
        f'<Position><LatitudeDegrees>0.0</LatitudeDegrees><LongitudeDegrees>{-43.2 + s * ms / GRAU:.7f}'
        f'</LongitudeDegrees></Position><DistanceMeters>{s * ms:.1f}</DistanceMeters>'
        f'<HeartRateBpm><Value>150</Value></HeartRateBpm></Trackpoint>' for s in range(segundos + 1))
    return (f'<?xml version="1.0"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">'
            f'<Activities><Activity Sport="Running"><Id>{inicio.strftime("%Y-%m-%dT%H:%M:%S.000Z")}</Id>'
            f'<Lap StartTime="{inicio.strftime("%Y-%m-%dT%H:%M:%S.000Z")}"><TotalTimeSeconds>{segundos}</TotalTimeSeconds>'
            f'<DistanceMeters>{segundos * ms}</DistanceMeters><Calories>300</Calories>'
            f'<MaximumHeartRateBpm><Value>171</Value></MaximumHeartRateBpm><Track>{pts}</Track></Lap>'
            f'</Activity></Activities></TrainingCenterDatabase>').encode()


# ---------------------------------------------------------------- arquivos

def test_fit_com_pausa():
    a = ler_fit(corrida(_ontem(), 1200, pausa_em=600, pausa_s=90), "12345678901_ACTIVITY.fit")
    assert a.garmin_activity_id == 12345678901 and a.started_at == _ontem()
    assert a.distance_m == pytest.approx(3600) and a.duration_s == 1200 and a.elapsed_s == 1290
    assert a.avg_hr == 150 and a.max_hr == 160 and a.e_corrida
    # a pausa separa os trechos e não entra no tempo de movimento
    assert [len(t) for t in a.trechos] == [600, 601] and a.serie[-1] == (pytest.approx(3600), 1200)


def test_gpx_e_tcx():
    g = ler_gpx(_gpx(_ontem(), 1000, pausa_em=500, pausa_s=120))
    assert g.title is None  # "Rio de Janeiro Corrida" é o nome automático
    # o segundo entre o último ponto antes da pausa e o primeiro depois dela não conta
    assert g.duration_s == 999 and len(g.trechos) == 2 and g.distance_m == pytest.approx(2997, abs=5)
    assert 140 <= g.avg_hr <= 149 and g.max_hr == 149 and g.elevation_gain_m == pytest.approx(10, abs=3)
    assert ler_gpx(_gpx(_ontem(), 100, nome="Tempo run na Lagoa")).title == "Tempo run na Lagoa"

    t = ler_tcx(_tcx(_ontem(), 900))
    assert t.distance_m == pytest.approx(2700) and t.duration_s == 900 and t.calories == 300
    assert t.max_hr == 171 and t.avg_hr == 150 and t.esporte == "running" and len(t.serie) > 800


def test_zip_formato_e_erros():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("ACTIVITY.fit", corrida(_ontem(), 300))
    [lido] = ler_arquivo("12345678904.zip", buf.getvalue())
    assert lido.atividade.garmin_activity_id == 12345678904

    # extensão errada não engana: o conteúdo decide
    assert ler_arquivo("sem_extensao", corrida(_ontem(), 300))[0].atividade is not None
    assert "Formato" in ler_arquivo("foto.jpg", b"\xff\xd8\xff")[0].erro
    assert ler_arquivo("x.fit", b"lixo" * 10)[0].erro
    assert "rota" in ler_arquivo("rota.gpx", b'<gpx><trk><trkseg><trkpt lat="1" lon="1"/></trkseg></trk></gpx>')[0].erro


def test_nomes():
    assert titulo_util("Rio de Janeiro Corrida") is None
    assert titulo_util("Rio de Janeiro Corrida", "Rio de Janeiro") is None
    assert titulo_util("Corrida em esteira") is None
    assert titulo_util("Tempo run") == "Tempo run"
    assert titulo_util("Longão de domingo", "Rio de Janeiro") == "Longão de domingo"
    assert nome_aparelho("fr965_music") == "Forerunner 965 Music"
    assert nome_aparelho("fenix7s") == "fēnix 7S"
    assert nome_aparelho(None) is None and nome_aparelho("desconhecido") is None


def test_tipo_da_corrida():
    a = Atividade(started_at=_ontem(), distance_m=5000, duration_s=1500)
    assert garmin_sync.tipo_da_corrida(a, None) == "recovery"
    assert garmin_sync.tipo_da_corrida(a, {"run_type": "tempo"}) == "tempo"
    a.title = "Tiros 8x400"
    assert garmin_sync.tipo_da_corrida(a, {"run_type": "recovery"}) == "velocidade"
    a.title, a.prova = "Meia do Rio", True
    assert garmin_sync.tipo_da_corrida(a, None) == "tempo"


# ---------------------------------------------------------------- importar pelo app

def _subir(c, *arquivos):
    return c.post("/api/garmin/importar", headers=H,
                  files=[("arquivos", (nome, dados, "application/octet-stream")) for nome, dados in arquivos])


def test_importar_sem_duplicar(make_client):
    c = make_client()
    fit = corrida(_ontem(), 1500)
    r = _subir(c, ("12345678901_ACTIVITY.fit", fit))
    assert r.status_code == 200
    [item] = r.json()["itens"]
    assert item["status"] == "novo" and item["texto"].startswith("Recovery · 4,50")

    det = c.get(f"/api/telas/treino/{item['run_id']}", headers=H).json()
    assert det["source"] == "garmin" and len(det["splits"]) == 5 and det["splits"][0]["avg_hr"] == 150
    assert det["percurso"]

    # o mesmo FIT, o mesmo treino em GPX (sem id) e um arquivo ruim, de uma vez
    r = _subir(c, ("12345678901_ACTIVITY.fit", fit), ("treino.gpx", _gpx(_ontem(), 1500)), ("x.fit", b"nada"))
    assert [i["status"] for i in r.json()["itens"]] == ["repetido", "repetido", "erro"]
    assert r.json()["importados"] == 0
    assert len(c.get("/api/runs").json()) == 1


def test_juntar_com_a_corrida_do_gps(make_client):
    c = make_client()
    # Gravada pelo celular, anotada e com título
    trecho = [[0.0, -43.2 + 3.0 * s / GRAU, s] for s in range(1501)]
    gps = c.post("/api/runs/gps", headers=H, json={
        "id": str(uuid.uuid4()), "started_at": (_ontem() + timedelta(seconds=40)).isoformat(),
        "run_type": "tempo", "title": "Treino da Lagoa", "trechos": [trecho], "duration_s": 1500}).json()
    c.put(f"/api/runs/{gps['id']}/note", json={"effort": 8})

    r = _subir(c, ("12345678901_ACTIVITY.fit", corrida(_ontem(), 1500, fc=155)))
    [item] = r.json()["itens"]
    assert item["status"] == "juntado" and item["run_id"] == gps["id"]
    det = c.get(f"/api/telas/treino/{gps['id']}", headers=H).json()
    assert det["source"] == "garmin" and det["avg_hr"] == 155 and det["started_at"].startswith(_ontem().isoformat()[:16])
    assert det["title"] == "Treino da Lagoa" and det["run_type"] == "tempo" and det["note"]["effort"] == 8
    assert len(c.get("/api/runs").json()) == 1


def test_planejado_do_dia_da_o_tipo_e_fica_feito(make_client):
    c = make_client()
    c.post("/api/planned", json={"scheduled_for": _ontem(7).isoformat(), "run_type": "longao", "title": "Longão"})
    [item] = _subir(c, ("a.fit", corrida(_ontem(), 1500))).json()["itens"]
    assert c.get(f"/api/runs/{item['run_id']}").json()["run_type"] == "longao"
    assert c.get("/api/planned").json()[0]["completed_run_id"] == item["run_id"]


# ---------------------------------------------------------------- Personal API

def _token(exp_h=24, guid="guid-123"):
    agora = datetime.now(timezone.utc)
    return jwt.encode({"exp": int((agora + timedelta(hours=exp_h)).timestamp()), "garmin_guid": guid}, "x", "HS256")


class _Resp:
    def __init__(self, status=200, json=None, text="", content=b""):
        self.status_code, self._json, self.text = status, json, text
        self.content = content or (text.encode() if text else (b"{}" if json is not None else b""))

    def json(self):
        return self._json


class SessaoFalsa:
    """Responde como a Personal API, com uma corrida e um dia de saúde."""

    def __init__(self, inicio: datetime, chave_ok=True, expira_401=False):
        self.inicio, self.chave_ok, self.expira_401 = inicio, chave_ok, expira_401
        self.chamadas: list[str] = []
        self.tokens = 0

    def post(self, url, headers=None, timeout=None):
        self.chamadas.append("token")
        self.tokens += 1
        return _Resp(200, text=_token()) if self.chave_ok else _Resp(401, text="no")

    def get(self, url, params=None, headers=None, timeout=None):
        caminho = url.split(".com", 1)[1]
        self.chamadas.append(caminho.split("?")[0])
        if self.expira_401 and self.tokens == 1:
            return _Resp(401)
        if "activities/search" in caminho:
            base = {"activityId": 12345678901, "activityName": "Rio de Janeiro Corrida", "locationName": "Rio de Janeiro",
                    "startTimeGMT": self.inicio.strftime("%Y-%m-%d %H:%M:%S"), "distance": 4500.0, "duration": 1500.0,
                    "elapsedDuration": 1600.0, "averageHR": 150.0, "maxHR": 160.0,
                    "averageRunningCadenceInStepsPerMinute": 170.0, "elevationGain": 12.0, "calories": 320,
                    "activityType": {"typeKey": "running"}, "eventType": {"typeKey": "uncategorized"},
                    "hrTimeInZone_1": 100, "hrTimeInZone_2": 1400}
            bike = base | {"activityId": 12345678902, "activityType": {"typeKey": "road_biking"}}
            return _Resp(200, json=[base, bike] if (params or {}).get("start", 0) == 0 else [])
        if "download-service" in caminho:
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as z:
                z.writestr("12345678901_ACTIVITY.fit", corrida(self.inicio, 1500))
            return _Resp(200, content=buf.getvalue())
        if "usersummary" in caminho:
            return _Resp(200, json={"restingHeartRate": 48, "sleepingSeconds": 25200})
        if "maxmet" in caminho:
            return _Resp(200, json=[{"generic": {"calendarDate": self.inicio.date().isoformat(), "vo2MaxPreciseValue": 52.3}}])
        if "hrv-service" in caminho:
            return _Resp(200, json={"hrvSummary": {"lastNightAvg": 61}})
        return _Resp(404, json={"error": "x"})


def _fonte(sessao) -> gm.PersonalApiSource:
    return gm.PersonalApiSource(gm.ClientePersonalApi("chave-de-teste", sessao=sessao))


def _conectar_local(c, monkeypatch, sessao):
    monkeypatch.setattr(gm.requests, "Session", lambda: sessao)
    return c.post("/api/garmin/conectar", json={"usar_chave_do_servidor": True})


def test_personal_api_sincroniza_corrida_e_saude(make_client, monkeypatch):
    gm._tokens.clear()
    c = make_client(GARMIN_API_KEY="chave-de-teste", TOKEN_ENCRYPTION_KEY=Fernet.generate_key().decode())
    sessao = SessaoFalsa(_ontem())
    assert _conectar_local(c, monkeypatch, sessao).status_code == 200

    r = c.post("/api/garmin/sync", headers=H)
    assert r.status_code == 200, r.text
    j = r.json()
    assert (j["novos"], j["dias_saude"] >= 1, j["itens"] >= 2) == (1, True, True)
    run = c.get(f"/api/runs/{j['corridas'][0]['id']}").json()
    # a corrida nova volta resumida, para o app pedir a confirmação do dia e do tipo
    assert [n["id"] for n in j["novas"]] == [run["id"]] and j["novas"][0]["percurso"]
    assert j["novas"][0]["title"] == "Recovery" and j["novas"][0]["run_type"] == "recovery"
    # totais do resumo (o que o Garmin Connect mostra) + pontos do FIT
    assert run["title"] is None and run["avg_cadence"] == 170 and run["elevation_gain_m"] == 12
    assert run["garmin_activity_id"] == 12345678901 and run["route_polyline"] and len(run["splits"]) == 5

    g = c.get("/api/telas/garmin", headers=H).json()
    assert g["status"] == "ok" and g["itens_ultima_sync"] == j["itens"] and g["recebidos"]
    assert c.get("/api/telas/hoje", headers=H).json()["garmin"]["auto"] is True
    ev = c.get("/api/telas/evolucao?periodo=3M", headers=H).json()
    assert ev["saude"]["vo2max"] == pytest.approx(52.3)

    # De novo: nada baixado outra vez, nada novo, e o token guardado é reaproveitado
    sessao.chamadas.clear()
    j2 = c.post("/api/garmin/sync", headers=H).json()
    assert j2["novos"] == 0 and j2["itens"] == 0 and j2["novas"] == []
    assert "token" not in sessao.chamadas and not any("download" in x for x in sessao.chamadas)

    with get_engine().begin() as conn:
        g = planos.conexao_garmin(conn, USER.id)
    assert g["api_key_enc"] is None and g["access_token_enc"] and g["garmin_user_id"] == "guid-123"


def test_token_renovado_no_401():
    gm._tokens.clear()
    sessao = SessaoFalsa(_ontem(), expira_401=True)
    cli = gm.ClientePersonalApi("chave-de-teste", sessao=sessao)
    assert cli.resumo_diario(date.today())["restingHeartRate"] == 48
    assert sessao.chamadas.count("token") == 2


def test_chave_recusada(make_client, monkeypatch):
    gm._tokens.clear()
    c = make_client(GARMIN_API_KEY="chave-de-teste")
    r = _conectar_local(c, monkeypatch, SessaoFalsa(_ontem(), chave_ok=False))
    assert r.status_code == 422 and "recusou" in r.json()["detail"]
    assert c.get("/api/telas/garmin", headers=H).json()["conectado"] is False

    # Conectada, e depois a chave é revogada: o sync avisa e o app para de sincronizar sozinho
    assert _conectar_local(c, monkeypatch, SessaoFalsa(_ontem())).status_code == 200
    gm._tokens.clear()
    monkeypatch.setattr(gm.requests, "Session", lambda: SessaoFalsa(_ontem(), chave_ok=False))
    r = c.post("/api/garmin/sync", headers=H)
    assert r.status_code == 422
    assert c.get("/api/telas/garmin", headers=H).json()["status"] == "chave_recusada"
    assert c.get("/api/telas/hoje", headers=H).json()["garmin"]["auto"] is False


def test_chave_colada_exige_criptografia(make_client, monkeypatch):
    gm._tokens.clear()
    c = make_client()
    corpo = {"api_key": "uma-chave-pessoal"}
    assert _conectar_local(c, monkeypatch, SessaoFalsa(_ontem())).status_code == 422  # sem chave no .env
    r = c.post("/api/garmin/conectar", json=corpo)
    assert r.status_code == 503 and "TOKEN_ENCRYPTION_KEY" in r.json()["detail"]

    chave_fernet = Fernet.generate_key().decode()
    c = make_client(TOKEN_ENCRYPTION_KEY=chave_fernet)
    assert c.post("/api/garmin/conectar", json=corpo).status_code == 200
    with get_engine().begin() as conn:
        g = planos.conexao_garmin(conn, USER.id)
    assert g["api_key_enc"] and "uma-chave" not in g["api_key_enc"]
    assert Fernet(chave_fernet.encode()).decrypt(g["api_key_enc"].encode()).decode() == "uma-chave-pessoal"


def test_chave_do_servidor_so_no_modo_local():
    assert Settings(justrun_mode="local", garmin_api_key="abc").garmin_chave_do_servidor == "abc"
    assert Settings(justrun_mode="local", garmin_api_key="coloque_sua_chave_aqui").garmin_chave_do_servidor == ""
    s = Settings(justrun_mode="supabase", database_url="postgresql://x/y", supabase_url="https://x.supabase.co",
                 supabase_anon_key="k", garmin_api_key="abc")
    assert s.garmin_chave_do_servidor == ""


# ---------------------------------------------------------------- saúde e fonte genérica

def test_saude_completa_sem_apagar(make_client):
    make_client()
    dia = date.today() - timedelta(days=1)
    with user_transaction(get_engine(), USER.claims) as conn:
        assert planos.gravar_saude(conn, USER.id, [DiaSaude(dia, vo2max=50.0, sleep_seconds=25000)]) == 1
        assert planos.gravar_saude(conn, USER.id, [DiaSaude(dia, resting_hr=47)]) == 1
        assert planos.gravar_saude(conn, USER.id, [DiaSaude(dia, resting_hr=47)]) == 0  # igual: não conta
        s = planos.saude_recente(conn, USER.id)
    assert (s["vo2max"], s["sleep_seconds"], s["resting_hr"]) == (50.0, 25000, 47)


def test_sincronizar_com_qualquer_fonte(make_client):
    """A interface é a mesma: o sync aceita qualquer FonteGarmin."""
    make_client()
    with user_transaction(get_engine(), USER.claims) as conn:
        planos.salvar_conexao_garmin(conn, USER.id, {"method": "file"})
    fonte = gm.FileImportSource([("a.fit", corrida(_ontem(), 600)), ("b.fit", corrida(_ontem(15), 900))])
    r = garmin_sync.sincronizar(USER, SP, get_settings(), fonte=fonte)
    assert r["novos"] == 2


# ---------------------------------------------------------------- OAuth (mock) e webhook

def test_oauth_mock_e_webhook(make_client):
    c = make_client(GARMIN_OAUTH_MOCK="true", GARMIN_WEBHOOK_SECRET="segredo-do-webhook")
    assert c.get("/api/telas/garmin", headers=H).json()["oauth"] is True
    url = c.post("/api/garmin/oauth/inicio").json()["url"]
    r = c.get(url, follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/#/garmin"
    assert c.get(url, follow_redirects=False).headers["location"].endswith("erro=login")  # state é de uso único
    g = c.get("/api/telas/garmin", headers=H).json()
    assert g["conectado"] and g["metodo"] == "oauth"
    assert c.post("/api/garmin/sync", headers=H).json()["novos"] == 0  # no OAuth, os dados vêm pelo webhook

    with get_engine().begin() as conn:
        gid = planos.conexao_garmin(conn, USER.id)["garmin_user_id"]
    corpo = {
        "activities": [{"userId": gid, "summaryId": "x", "activityId": 12345678903, "activityName": "Longão",
                        "activityType": "RUNNING", "startTimeInSeconds": int(_ontem().timestamp()),
                        "durationInSeconds": 3600, "distanceInMeters": 12000, "averageHeartRateInBeatsPerMinute": 148},
                       {"userId": "conta-de-outra-pessoa", "activityId": 1, "startTimeInSeconds": 1,
                        "durationInSeconds": 3600, "distanceInMeters": 12000}],
        "sleeps": [{"userId": gid, "calendarDate": _ontem().date().isoformat(), "durationInSeconds": 27000,
                    "overallSleepScore": {"value": 81}}],
    }
    assert c.post("/webhooks/garmin", json=corpo).status_code == 404
    assert c.post("/webhooks/garmin?token=errado", json=corpo).status_code == 404
    r = c.post("/webhooks/garmin?token=segredo-do-webhook", json=corpo)
    assert r.status_code == 200 and r.json()["gravados"] == 2
    [run] = c.get("/api/runs").json()
    assert run["title"] == "Longão" and run["run_type"] == "longao" and run["source"] == "garmin"
    # o mesmo push de novo não duplica
    c.post("/webhooks/garmin?token=segredo-do-webhook", json=corpo)
    assert len(c.get("/api/runs").json()) == 1


def test_oauth_desligado(make_client):
    c = make_client()
    assert c.post("/api/garmin/oauth/inicio").status_code == 404
    assert c.post("/webhooks/garmin?token=", json={}).status_code == 404


# ---------------------------------------------------------------- janelas da sincronização

def test_o_que_passa_do_limite_vem_na_proxima(make_client, monkeypatch):
    gm._tokens.clear()
    c = make_client(GARMIN_API_KEY="chave-de-teste")

    class Varias(SessaoFalsa):
        def get(self, url, params=None, headers=None, timeout=None):
            if "activities/search" in url:
                base = super().get(url, params, headers, timeout).json()
                if not base:
                    return _Resp(200, json=[])
                dias = (20, 15, 10)  # todas mais antigas que a folga de 3 dias
                return _Resp(200, json=[base[0] | {"activityId": 100000000 + d, "startTimeGMT":
                             (self.inicio - timedelta(days=d)).strftime("%Y-%m-%d %H:%M:%S")} for d in dias])
            if "download-service" in url:
                return _Resp(404)
            return super().get(url, params, headers, timeout)

    monkeypatch.setattr(gm.PersonalApiSource, "MAX_POR_SYNC", 2)
    assert _conectar_local(c, monkeypatch, Varias(_ontem())).status_code == 200
    a = c.post("/api/garmin/sync", headers=H).json()
    assert (a["novos"], a["restantes"]) == (2, 1)
    b = c.post("/api/garmin/sync", headers=H).json()
    assert (b["novos"], b["restantes"]) == (1, 0)


def test_primeira_sincronizacao_depois_do_seed_e_completa(make_client):
    make_client()
    with get_engine().begin() as conn:
        popular(conn, USER.id, SP)
    desde = []

    class Espia(gm.FileImportSource):
        def atividades(self, quando, ja):
            desde.append(quando)
            return iter(())

    for _ in range(2):
        garmin_sync.sincronizar(USER, SP, get_settings(), fonte=Espia([]))
    agora = datetime.now(timezone.utc)
    assert (agora - desde[0]).days == 30 and (agora - desde[1]).days == 3


def test_falha_na_saude_nao_perde_as_corridas(make_client):
    make_client()
    with user_transaction(get_engine(), USER.claims) as conn:
        planos.salvar_conexao_garmin(conn, USER.id, {"method": "file"})
    pedidos = []

    class SemSaude(gm.FileImportSource):
        def saude(self, desde, ate):
            pedidos.append((ate - desde).days)
            raise gm.GarminIndisponivel("pausa")

    r = garmin_sync.sincronizar(USER, SP, get_settings(), dias=90, fonte=SemSaude([("a.fit", corrida(_ontem(), 600))]))
    assert r["novos"] == 1 and r["dias_saude"] == 0 and pedidos == [garmin_sync.SAUDE_MAXIMO]
