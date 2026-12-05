"""Fontes de dados do Garmin, todas com a mesma interface (`FonteGarmin`).

- FileImportSource:  arquivos FIT, GPX, TCX ou ZIP enviados pelo app.
- PersonalApiSource: a "Personal API" da Garmin, com a chave pessoal (a que o getGarminData.py usa).
                     Traz as corridas (com o FIT de cada uma) e a saúde: VO₂máx, sono, FC de
                     repouso e HRV.
- OAuthSource:       o programa oficial de desenvolvedores (OAuth 2.0 com PKCE + webhook).
                     Por enquanto em modo mock: o login volta direto para o app e os dados
                     chegam pelo POST /webhooks/garmin.

Nenhuma fonte grava no banco: isso fica em app/garmin_sync.py.
"""

import base64
import hashlib
import io
import json
import logging
import secrets
import threading
import time
import zipfile
from collections.abc import Iterable, Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from typing import Protocol
from urllib.parse import urlencode

import jwt
import requests

from app.integrations.arquivos import Lido, ler_arquivo, ler_fit, titulo_util
from app.integrations.atividade import Atividade, DiaSaude

log = logging.getLogger(__name__)


class GarminErro(RuntimeError):
    """Falha ao falar com a Garmin. A mensagem já serve para mostrar no app."""


class ChaveRecusada(GarminErro):
    pass


class GarminIndisponivel(GarminErro):
    pass


class FonteGarmin(Protocol):
    metodo: str

    def atividades(self, desde: datetime, ja_importadas: set[int]) -> Iterator[Atividade]:
        """Corridas desde `desde`, menos as que já estão no banco (pelo id da atividade)."""
        ...

    def saude(self, desde: date, ate: date) -> list[DiaSaude]:
        ...


# ================================================================ arquivos

class FileImportSource:
    metodo = "file"

    def __init__(self, arquivos: Iterable[tuple[str, bytes]]):
        self.lidos: list[Lido] = [lido for nome, dados in arquivos for lido in ler_arquivo(nome, dados)]

    def atividades(self, desde: datetime | None = None, ja_importadas: set[int] = frozenset()) -> Iterator[Atividade]:
        for lido in self.lidos:
            a = lido.atividade
            if a and a.garmin_activity_id not in ja_importadas and (desde is None or a.started_at >= desde):
                yield a

    def saude(self, desde: date, ate: date) -> list[DiaSaude]:
        return []


# ================================================================ Personal API

BASE_PERSONAL = "https://personal.connectapi.garmin.com"

# Token em memória por chave (o hash dela): sem TOKEN_ENCRYPTION_KEY ele não vai para o banco
_tokens: dict[str, tuple[str, datetime]] = {}
_tokens_lock = threading.Lock()


def _hash(chave: str) -> str:
    return hashlib.sha256(chave.encode()).hexdigest()


class ClientePersonalApi:
    """HTTP da Personal API. O token dura 24 h; é renovado sozinho ao vencer ou num 401."""

    def __init__(self, api_key: str, token: str | None = None, expira: datetime | None = None,
                 sessao: requests.Session | None = None, timeout: float = 25):
        self.api_key = api_key.strip()
        self.sessao = sessao or requests.Session()
        self.timeout = timeout
        self.token, self.expira = token, expira
        if not self.token:
            with _tokens_lock:
                self.token, self.expira = _tokens.get(_hash(self.api_key), (None, None))
        self.garmin_guid: str | None = self._guid(self.token)

    @staticmethod
    def _guid(token: str | None) -> str | None:
        if not token:
            return None
        try:
            return jwt.decode(token, options={"verify_signature": False}).get("garmin_guid")
        except jwt.PyJWTError:
            return None

    def _valido(self) -> bool:
        return bool(self.token and self.expira and self.expira - timedelta(minutes=5) > datetime.now(timezone.utc))

    def trocar_token(self) -> str:
        try:
            r = self.sessao.post(f"{BASE_PERSONAL}/personalapitoken-service/personal-api/personal-api-key/token",
                                 headers={"Authorization": f"ApiKey {self.api_key}"}, timeout=self.timeout)
        except requests.RequestException as e:
            raise GarminIndisponivel("O Garmin não respondeu. Tente de novo em instantes.") from e
        if r.status_code in (400, 401, 403, 404):
            raise ChaveRecusada("O Garmin recusou a chave. Confira se ela foi copiada inteira ou gere outra.")
        self._erro_http(r)
        token = r.text.strip()
        try:
            claims = jwt.decode(token, options={"verify_signature": False})
            expira = datetime.fromtimestamp(claims["exp"], timezone.utc)
            self.garmin_guid = claims.get("garmin_guid")
        except (jwt.PyJWTError, KeyError, TypeError, ValueError):
            expira = datetime.now(timezone.utc) + timedelta(hours=23)
        self.token, self.expira = token, expira
        with _tokens_lock:
            _tokens[_hash(self.api_key)] = (token, expira)
        return token

    @staticmethod
    def _erro_http(r: requests.Response) -> None:
        if r.status_code == 429:
            raise GarminIndisponivel("O Garmin pediu uma pausa. Tente de novo daqui a alguns minutos.")
        if r.status_code >= 500:
            raise GarminIndisponivel("O Garmin está com problemas agora. Tente de novo mais tarde.")
        if r.status_code >= 400 and r.status_code not in (404,):
            raise GarminErro(f"O Garmin respondeu com erro {r.status_code}.")

    def _get(self, caminho: str, params: dict | None = None, accept: str = "application/json") -> requests.Response:
        if not self._valido():
            self.trocar_token()
        for tentativa in (1, 2):
            try:
                r = self.sessao.get(BASE_PERSONAL + caminho, params=params, timeout=self.timeout,
                                    headers={"Authorization": f"Bearer {self.token}", "Accept": accept})
            except requests.RequestException as e:
                raise GarminIndisponivel("O Garmin não respondeu. Tente de novo em instantes.") from e
            if r.status_code == 401 and tentativa == 1:
                self.trocar_token()
                continue
            if r.status_code in (401, 403):
                raise ChaveRecusada("O Garmin não aceitou mais a chave. Conecte de novo com uma chave nova.")
            self._erro_http(r)
            return r
        raise AssertionError("inalcançável")

    def _json(self, caminho: str, params: dict | None = None):
        r = self._get(caminho, params)
        if r.status_code in (204, 404) or not r.content:
            return None
        try:
            return r.json()
        except ValueError:
            return None

    # ------------------------------------------------------------ endpoints

    def atividades(self, inicio: date, fim: date, start: int = 0, limite: int = 100) -> list[dict]:
        j = self._json("/activitylist-service/activities/search/activities",
                       {"startDate": inicio.isoformat(), "endDate": fim.isoformat(), "start": start, "limit": limite})
        return j if isinstance(j, list) else []

    def resumo_diario(self, dia: date) -> dict | None:
        return self._json("/usersummary-service/usersummary/daily", {"calendarDate": dia.isoformat()})

    def sono(self, dia: date) -> dict | None:
        return self._json("/wellness-service/wellness/dailySleep", {"date": dia.isoformat()})

    def hrv(self, dia: date) -> dict | None:
        return self._json(f"/hrv-service/hrv/{dia.isoformat()}")

    def vo2max(self, inicio: date, fim: date) -> list[dict]:
        j = self._json(f"/metrics-service/metrics/maxmet/daily/{inicio.isoformat()}/{fim.isoformat()}")
        return j if isinstance(j, list) else []

    def fit(self, activity_id: int) -> bytes | None:
        """O arquivo original da atividade. Vem num ZIP e exige Accept genérico (JSON dá 406)."""
        r = self._get(f"/download-service/files/activity/{activity_id}", accept="*/*")
        if r.status_code == 404 or not r.content:
            return None
        if r.content[:4] != b"PK\x03\x04":
            return r.content
        with zipfile.ZipFile(io.BytesIO(r.content)) as z:
            nome = next((n for n in z.namelist() if n.lower().endswith(".fit")), None)
            return z.read(nome) if nome else None


def _data_gmt(txt: str | None) -> datetime | None:
    """"2026-12-03 21:10:42" (GMT) → datetime em UTC."""
    if not txt:
        return None
    try:
        return datetime.fromisoformat(txt.replace(" ", "T")).replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _int(v) -> int | None:
    return round(v) if isinstance(v, (int, float)) else None


def atividade_do_resumo(j: dict) -> Atividade | None:
    """Uma atividade da lista do Garmin Connect (só os totais, sem pontos)."""
    inicio = _data_gmt(j.get("startTimeGMT"))
    if inicio is None and j.get("beginTimestamp"):
        inicio = datetime.fromtimestamp(j["beginTimestamp"] / 1000, timezone.utc)
    if inicio is None or not j.get("activityId"):
        return None
    zonas = [j.get(f"hrTimeInZone_{i}") for i in range(1, 6)]
    return Atividade(
        started_at=inicio, distance_m=float(j.get("distance") or 0), duration_s=float(j.get("duration") or 0),
        elapsed_s=j.get("elapsedDuration"), garmin_activity_id=int(j["activityId"]),
        title=titulo_util(j.get("activityName"), j.get("locationName")),
        esporte=(j.get("activityType") or {}).get("typeKey"),
        prova=(j.get("eventType") or {}).get("typeKey") == "race",
        avg_hr=_int(j.get("averageHR")), max_hr=_int(j.get("maxHR")),
        avg_cadence=_int(j.get("averageRunningCadenceInStepsPerMinute")),
        elevation_gain_m=j.get("elevationGain"), calories=_int(j.get("calories")),
        zonas_garmin_s=[_int(z) or 0 for z in zonas] if any(zonas) else None, origem="resumo",
    )


def juntar(resumo: Atividade, do_fit: Atividade) -> Atividade:
    """Totais e título do resumo (o que o Garmin Connect mostra); pontos e aparelho do FIT."""
    resumo.trechos, resumo.serie = do_fit.trechos, do_fit.serie
    resumo.amostras_fc, resumo.amostras_alt = do_fit.amostras_fc, do_fit.amostras_alt
    resumo.aparelho = do_fit.aparelho
    for campo in ("avg_hr", "max_hr", "avg_cadence", "elevation_gain_m", "calories", "elapsed_s"):
        if getattr(resumo, campo) is None:
            setattr(resumo, campo, getattr(do_fit, campo))
    resumo.origem = "fit"
    return resumo


class PersonalApiSource:
    metodo = "personal_api"
    # Quantos FIT baixar por sincronização (o resto vem na próxima)
    MAX_POR_SYNC = 40
    PARALELO = 4

    def __init__(self, cliente: ClientePersonalApi):
        self.cliente = cliente
        self.restantes = 0
        self.pendente_desde: datetime | None = None  # início da mais antiga que ficou para depois

    def atividades(self, desde: datetime, ja_importadas: set[int]) -> Iterator[Atividade]:
        fim = datetime.now(timezone.utc).date() + timedelta(days=1)
        resumos, start = [], 0
        while True:
            pagina = self.cliente.atividades(desde.date(), fim, start=start)
            resumos += pagina
            if len(pagina) < 100 or start > 2000:
                break
            start += 100

        novas = []
        for j in resumos:
            a = atividade_do_resumo(j)
            if a and a.e_corrida and a.started_at >= desde and a.garmin_activity_id not in ja_importadas:
                novas.append(a)
        novas.sort(key=lambda a: a.started_at)  # as mais antigas primeiro: o resto fica para a próxima
        self.restantes = max(0, len(novas) - self.MAX_POR_SYNC)
        self.pendente_desde = novas[self.MAX_POR_SYNC].started_at if self.restantes else None
        novas = novas[: self.MAX_POR_SYNC]

        def completar(a: Atividade) -> Atividade:
            try:
                dados = self.cliente.fit(a.garmin_activity_id)
                return juntar(a, ler_fit(dados)) if dados else a
            except GarminErro:
                raise
            except Exception:  # FIT estranho: fica só com o resumo
                log.warning("FIT da atividade %s não pôde ser lido", a.garmin_activity_id, exc_info=True)
                return a

        with ThreadPoolExecutor(self.PARALELO) as ex:
            yield from ex.map(completar, novas)

    def saude(self, desde: date, ate: date) -> list[DiaSaude]:
        dias = {desde + timedelta(days=i): DiaSaude(desde + timedelta(days=i)) for i in range((ate - desde).days + 1)}
        if not dias:
            return []

        for j in self.cliente.vo2max(desde, ate):
            g = j.get("generic") or {}
            d = _dia(g.get("calendarDate"))
            v = g.get("vo2MaxPreciseValue") or g.get("vo2MaxValue")
            if d in dias and v:
                dias[d].vo2max = float(v)

        def do_dia(d: date) -> None:
            s = self.cliente.resumo_diario(d) or {}
            dias[d].resting_hr = _int(s.get("restingHeartRate"))
            dias[d].sleep_seconds = _int(s.get("sleepingSeconds")) or None
            sono = self.cliente.sono(d) or {}
            if sono.get("sleepTimeSeconds"):
                dias[d].sleep_seconds = _int(sono["sleepTimeSeconds"])
            nota = ((sono.get("sleepScores") or {}).get("overall") or {}).get("value")
            dias[d].sleep_score = _int(nota)
            h = (self.cliente.hrv(d) or {}).get("hrvSummary") or {}
            if h.get("lastNightAvg"):
                dias[d].hrv_ms = float(h["lastNightAvg"])

        with ThreadPoolExecutor(self.PARALELO) as ex:
            list(ex.map(do_dia, list(dias)))
        return [d for d in dias.values() if d.valores()]


def _dia(txt) -> date | None:
    try:
        return date.fromisoformat(str(txt)[:10])
    except ValueError:
        return None


# ================================================================ OAuth (programa oficial) — mock

# Endereços do OAuth 2.0 com PKCE do Garmin Connect Developer Program. Conferir na
# documentação do programa ao trocar o mock pelas credenciais reais.
OAUTH_AUTORIZAR = "https://connect.garmin.com/oauth2Confirm"
OAUTH_TOKEN = "https://diauth.garmin.com/di-oauth2-service/oauth/token"
OAUTH_USUARIO = "https://apis.garmin.com/wellness-api/rest/user/id"


def pkce() -> tuple[str, str]:
    """(verifier, challenge S256)."""
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


class OAuthSource:
    """No OAuth oficial a Garmin empurra os dados (webhook): sincronizar não busca nada."""

    metodo = "oauth"

    def __init__(self, client_id: str, client_secret: str, redirect_uri: str, mock: bool):
        self.client_id, self.client_secret = client_id, client_secret
        self.redirect_uri, self.mock = redirect_uri, mock

    def url_de_autorizacao(self, state: str, challenge: str) -> str:
        if self.mock:  # sem Garmin no meio: volta direto com um código falso
            return f"{self.redirect_uri}?{urlencode({'code': 'mock-' + secrets.token_hex(8), 'state': state})}"
        return f"{OAUTH_AUTORIZAR}?{urlencode({'response_type': 'code', 'client_id': self.client_id, 'code_challenge': challenge, 'code_challenge_method': 'S256', 'redirect_uri': self.redirect_uri, 'state': state})}"

    def trocar_codigo(self, code: str, verifier: str) -> dict:
        """→ {access_token, refresh_token, expires_in, garmin_user_id}"""
        if self.mock:
            return {"access_token": "mock-" + secrets.token_hex(16), "refresh_token": "mock-" + secrets.token_hex(16),
                    "expires_in": 86400, "garmin_user_id": "mock-" + hashlib.sha256(verifier.encode()).hexdigest()[:12]}
        try:
            r = requests.post(OAUTH_TOKEN, timeout=25, data={
                "grant_type": "authorization_code", "client_id": self.client_id, "client_secret": self.client_secret,
                "code": code, "code_verifier": verifier, "redirect_uri": self.redirect_uri})
            r.raise_for_status()
            tok = r.json()
            u = requests.get(OAUTH_USUARIO, headers={"Authorization": f"Bearer {tok['access_token']}"}, timeout=25)
            u.raise_for_status()
        except (requests.RequestException, KeyError, ValueError) as e:
            raise GarminErro("Não foi possível concluir o login na Garmin.") from e
        return tok | {"garmin_user_id": str(u.json().get("userId"))}

    def atividades(self, desde: datetime, ja_importadas: set[int]) -> Iterator[Atividade]:
        return iter(())

    def saude(self, desde: date, ate: date) -> list[DiaSaude]:
        return []

    # ------------------------------------------------------------ webhook (formato "push" da Garmin)

    @staticmethod
    def atividades_do_webhook(payload: dict) -> list[tuple[str, Atividade]]:
        out = []
        for j in payload.get("activities") or payload.get("activityDetails") or []:
            j = j.get("summary", {}) | j if "summary" in j else j
            if not j.get("userId") or not j.get("startTimeInSeconds"):
                continue
            tipo = str(j.get("activityType") or "").lower()
            a = Atividade(
                started_at=datetime.fromtimestamp(j["startTimeInSeconds"], timezone.utc),
                distance_m=float(j.get("distanceInMeters") or 0), duration_s=float(j.get("durationInSeconds") or 0),
                garmin_activity_id=_int(j.get("activityId") or j.get("summaryId")),
                title=titulo_util(j.get("activityName")), esporte=tipo or None,
                avg_hr=_int(j.get("averageHeartRateInBeatsPerMinute")),
                max_hr=_int(j.get("maxHeartRateInBeatsPerMinute")),
                avg_cadence=_int(j.get("averageRunCadenceInStepsPerMinute")),
                elevation_gain_m=j.get("totalElevationGainInMeters"), calories=_int(j.get("activeKilocalories")),
                aparelho=j.get("deviceName"), origem="resumo",
            )
            out.append((str(j["userId"]), a))
        return out

    @staticmethod
    def saude_do_webhook(payload: dict) -> list[tuple[str, DiaSaude]]:
        out = []
        for j in payload.get("dailies") or []:
            d = _dia(j.get("calendarDate"))
            if d and j.get("userId"):
                out.append((str(j["userId"]), DiaSaude(d, resting_hr=_int(j.get("restingHeartRateInBeatsPerMinute")))))
        for j in payload.get("sleeps") or []:
            d = _dia(j.get("calendarDate"))
            if d and j.get("userId"):
                nota = (j.get("overallSleepScore") or {}).get("value")
                out.append((str(j["userId"]), DiaSaude(d, sleep_seconds=_int(j.get("durationInSeconds")),
                                                       sleep_score=_int(nota))))
        for j in payload.get("hrv") or []:
            d = _dia(j.get("calendarDate"))
            if d and j.get("userId") and j.get("lastNightAvg"):
                out.append((str(j["userId"]), DiaSaude(d, hrv_ms=float(j["lastNightAvg"]))))
        for j in payload.get("userMetrics") or []:
            d = _dia(j.get("calendarDate"))
            if d and j.get("userId") and j.get("vo2Max"):
                out.append((str(j["userId"]), DiaSaude(d, vo2max=float(j["vo2Max"]))))
        return out


def estado_oauth(user_id: str, verifier: str) -> str:
    return json.dumps({"u": user_id, "v": verifier, "n": secrets.token_hex(4), "t": int(time.time())})
