"""Garmin: conectar, sincronizar, importar arquivos, opções, desconectar, OAuth e webhook."""

import logging
import secrets
import threading
import time
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import RedirectResponse
from sqlalchemy.engine import Connection
from sqlalchemy.exc import IntegrityError

from app import cripto, garmin_sync
from app.auth import CurrentUser, get_current_user
from app.config import Settings, get_settings
from app.db.engine import get_engine, system_transaction, user_transaction
from app.deps import get_conn, get_tz
from app.integrations.garmin import (ChaveRecusada, ClientePersonalApi, FileImportSource, GarminErro,
                                     GarminIndisponivel, OAuthSource, pkce)
from app.repo import planos
from app.schemas import GarminConectarIn, GarminOpcoesIn
from app.telas import TIPOS

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/garmin", tags=["garmin"])
webhooks = APIRouter(tags=["garmin"])

MAX_ARQUIVOS = 20
MAX_BYTES = 30 * 1024 * 1024


def _http(e: GarminErro) -> HTTPException:
    if isinstance(e, garmin_sync.SemConexao):
        return HTTPException(404, str(e))
    if isinstance(e, ChaveRecusada):  # 422, não 401: o 401 derruba a sessão do app
        return HTTPException(422, str(e))
    if isinstance(e, GarminIndisponivel):
        return HTTPException(503, str(e))
    return HTTPException(502, str(e))


def _ou_404(v, oque: str):
    if not v:
        raise HTTPException(404, f"{oque} não encontrado")
    return v


# ---------------------------------------------------------------- Personal API

@router.post("/conectar")
def conectar(dados: GarminConectarIn, user: CurrentUser = Depends(get_current_user),
             settings: Settings = Depends(get_settings)):
    if dados.usar_chave_do_servidor:
        chave = settings.garmin_chave_do_servidor
        if not chave:
            raise HTTPException(422, "Este servidor não tem uma chave do Garmin no .env.")
    else:
        chave = dados.api_key
        if not cripto.disponivel():
            raise HTTPException(503, "O servidor não tem TOKEN_ENCRYPTION_KEY para guardar a chave com segurança.")

    cliente = ClientePersonalApi(chave)
    try:
        cliente.trocar_token()  # valida a chave antes de gravar
    except GarminErro as e:
        raise _http(e) from None

    guarda = cripto.disponivel()
    campos = {
        "method": "personal_api",
        "api_key_enc": None if dados.usar_chave_do_servidor else cripto.cifrar(chave),
        "access_token_enc": cripto.cifrar(cliente.token) if guarda else None,
        "token_expires_at": cliente.expira if guarda else None,
        "refresh_token_enc": None, "garmin_user_id": cliente.garmin_guid, "last_sync_status": None,
    }
    try:
        with user_transaction(get_engine(), user.claims) as conn:
            g = planos.salvar_conexao_garmin(conn, user.id, campos)
    except IntegrityError:
        raise HTTPException(409, "Esta conta Garmin já está ligada a outro usuário do app.") from None
    return {"conectado": True, "metodo": g["method"]}


@router.post("/sync")
def sincronizar(dias: int | None = Query(None, ge=1, le=365, description="buscar este período em vez do automático"),
                user: CurrentUser = Depends(get_current_user), tz: ZoneInfo = Depends(get_tz),
                settings: Settings = Depends(get_settings)):
    try:
        return garmin_sync.sincronizar(user, tz, settings, dias)
    except GarminErro as e:
        raise _http(e) from None


# ---------------------------------------------------------------- arquivos

ROTULO_STATUS = {"novo": "Importado", "juntado": "Juntado ao treino gravado no celular",
                 "repetido": "Já estava no app", "ignorado": "Não importado", "erro": "Não deu para ler"}


@router.post("/importar")
def importar(arquivos: list[UploadFile] = File(..., description="FIT, GPX, TCX ou ZIP"),
             user: CurrentUser = Depends(get_current_user), tz: ZoneInfo = Depends(get_tz)):
    if len(arquivos) > MAX_ARQUIVOS:
        raise HTTPException(422, f"Envie no máximo {MAX_ARQUIVOS} arquivos por vez.")
    lidos = []
    for f in arquivos:
        dados = f.file.read(MAX_BYTES + 1)
        nome = (f.filename or "arquivo")[:200]
        if len(dados) > MAX_BYTES:
            lidos.append((nome, None))
            continue
        lidos.append((nome, dados))

    # Ler os arquivos (CPU) fica fora da transação
    fonte = FileImportSource((n, d) for n, d in lidos if d is not None)
    grandes = [n for n, d in lidos if d is None]

    itens = [{"arquivo": n, "status": "erro", "rotulo": ROTULO_STATUS["erro"], "motivo": "Arquivo grande demais (máx. 30 MB)."}
             for n in grandes]
    with user_transaction(get_engine(), user.claims) as conn:
        fc_max = garmin_sync.fc_max_do_perfil(conn, user.id, tz)
        for lido in fonte.lidos:
            if lido.atividade is None:
                itens.append({"arquivo": lido.nome, "status": "erro", "rotulo": ROTULO_STATUS["erro"],
                              "motivo": lido.erro})
                continue
            r = garmin_sync.gravar_atividade(conn, user.id, lido.atividade, tz, fc_max)
            item = {"arquivo": lido.nome, "status": r.status, "rotulo": ROTULO_STATUS[r.status], "motivo": r.motivo}
            if r.run:
                km = f"{r.run['distance_m'] / 1000:.2f}".replace(".", ",")
                item |= {"run_id": r.run["id"], "texto": f"{r.run['title'] or TIPOS[r.run['run_type']]} · {km} km",
                         "quando": r.run["started_at"]}
            itens.append(item)
    novos = sum(1 for i in itens if i["status"] in ("novo", "juntado"))
    return {"importados": novos, "itens": itens}


# ---------------------------------------------------------------- opções e desconectar

@router.patch("/opcoes")
def opcoes(dados: GarminOpcoesIn, user: CurrentUser = Depends(get_current_user),
           conn: Connection = Depends(get_conn, scope="function")):
    g = planos.salvar_opcoes_garmin(conn, user.id, dados.opcoes)
    return _ou_404(g, "Conexão com o Garmin")["settings"]["opcoes"]


@router.delete("", status_code=204)
def desconectar(user: CurrentUser = Depends(get_current_user), conn: Connection = Depends(get_conn, scope="function")):
    _ou_404(planos.desconectar_garmin(conn, user.id), "Conexão com o Garmin")


# ---------------------------------------------------------------- OAuth oficial (mock por enquanto)

# state → (user_id, verifier, validade). Em memória: vale para um processo só, o que basta aqui.
_estados: dict[str, tuple[str, str, float]] = {}
_estados_lock = threading.Lock()
VALIDADE_STATE_S = 600


def _oauth(settings: Settings) -> OAuthSource:
    if not settings.garmin_oauth_disponivel:
        raise HTTPException(404, "O login pela Garmin não está configurado neste servidor.")
    redirect = settings.garmin_oauth_redirect_uri or "/api/garmin/oauth/callback"
    return OAuthSource(settings.garmin_oauth_client_id, settings.garmin_oauth_client_secret, redirect,
                       mock=settings.garmin_oauth_mock or not settings.garmin_oauth_client_id)


@router.post("/oauth/inicio")
def oauth_inicio(user: CurrentUser = Depends(get_current_user), settings: Settings = Depends(get_settings)):
    fonte = _oauth(settings)
    verifier, challenge = pkce()
    state = secrets.token_urlsafe(24)
    agora = time.time()
    with _estados_lock:
        for k in [k for k, v in _estados.items() if v[2] < agora]:
            del _estados[k]
        _estados[state] = (str(user.id), verifier, agora + VALIDADE_STATE_S)
    return {"url": fonte.url_de_autorizacao(state, challenge)}


@router.get("/oauth/callback", include_in_schema=False)
def oauth_callback(state: str, code: str | None = None, error: str | None = None,
                   settings: Settings = Depends(get_settings)):
    """O navegador volta aqui da Garmin (sem o token do app: quem é o usuário vem do state)."""
    volta = settings.frontend_url.rstrip("#") + "#/garmin"
    with _estados_lock:
        salvo = _estados.pop(state, None)
    if salvo is None or salvo[2] < time.time() or error or not code:
        return RedirectResponse(volta + "?erro=login", status_code=303)
    user_id, verifier, _ = salvo
    try:
        tok = _oauth(settings).trocar_codigo(code, verifier)
    except GarminErro:
        return RedirectResponse(volta + "?erro=login", status_code=303)

    guarda = cripto.disponivel()
    campos = {"method": "oauth", "api_key_enc": None,
              "access_token_enc": cripto.cifrar(tok["access_token"]) if guarda else None,
              "refresh_token_enc": cripto.cifrar(tok["refresh_token"]) if guarda and tok.get("refresh_token") else None,
              "token_expires_at": None, "garmin_user_id": tok["garmin_user_id"], "last_sync_status": None}
    try:
        with user_transaction(get_engine(), {"sub": user_id, "role": "authenticated"}) as conn:
            planos.salvar_conexao_garmin(conn, uuid.UUID(user_id), campos)
    except IntegrityError:
        return RedirectResponse(volta + "?erro=outra_conta", status_code=303)
    return RedirectResponse(volta, status_code=303)


@webhooks.post("/webhooks/garmin")
def webhook_garmin(payload: dict = Body(...), token: str = Query(""),
                   settings: Settings = Depends(get_settings), tz: ZoneInfo = Depends(get_tz)):
    """Dados empurrados pela Garmin (OAuth). A URL cadastrada lá leva ?token=GARMIN_WEBHOOK_SECRET."""
    segredo = settings.garmin_webhook_secret
    if not segredo or not secrets.compare_digest(token.encode(), segredo.encode()):
        raise HTTPException(404, "Not Found")

    por_conta: dict[str, dict[str, list]] = defaultdict(lambda: {"atividades": [], "saude": []})
    for gid, a in OAuthSource.atividades_do_webhook(payload):
        por_conta[gid]["atividades"].append(a)
    for gid, d in OAuthSource.saude_do_webhook(payload):
        por_conta[gid]["saude"].append(d)

    engine = get_engine()
    gravados = 0
    for gid, dados in por_conta.items():
        with system_transaction(engine) as conn:
            dono = planos.dono_da_conexao(conn, gid)
        if dono is None:
            log.info("webhook do Garmin para uma conta que não está ligada a ninguém")
            continue
        with user_transaction(engine, {"sub": str(dono), "role": "authenticated"}) as conn:
            fc_max = garmin_sync.fc_max_do_perfil(conn, dono, tz)
            rs = [garmin_sync.gravar_atividade(conn, dono, a, tz, fc_max) for a in dados["atividades"]]
            n = garmin_sync.gravar_saude(conn, dono, dados["saude"])
            r = garmin_sync.resumo(rs, n)
            planos.atualizar_conexao_garmin(conn, dono, {"last_sync_at": datetime.now(timezone.utc),
                                                         "last_sync_status": "ok"}, {"itens_ultima_sync": r["itens"]})
            gravados += r["itens"]
    return {"ok": True, "gravados": gravados}
