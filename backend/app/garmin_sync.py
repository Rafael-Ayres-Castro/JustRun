"""Grava no banco o que as fontes do Garmin entregam (app/integrations/garmin.py).

Regras de duplicidade de uma atividade:
1. o mesmo id do Garmin já está no banco → "repetido";
2. há uma corrida começando até JANELA antes ou depois, com distância parecida:
   - gravada pelo GPS do celular ou à mão → "juntado": a corrida vira a do Garmin (dados do
     relógio), mas a anotação, o título e o tipo escolhidos no app continuam;
   - já veio do Garmin sem id (GPX/TCX) e agora chega com id → "juntado" também;
   - já veio do Garmin e a nova não tem id (o mesmo arquivo de novo) → "repetido";
3. senão → "novo", ligado ao treino planejado do dia, se houver.
"""

import logging
import unicodedata
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy.engine import Connection

from app import cripto
from app.auth import CurrentUser
from app.calc import agregados as ag
from app.calc import geo
from app.calc import metricas as m
from app.config import Settings
from app.db.engine import get_engine, user_transaction
from app.integrations.atividade import Atividade, DiaSaude
from app.integrations.garmin import ChaveRecusada, ClientePersonalApi, FonteGarmin, GarminErro, GarminIndisponivel, PersonalApiSource
from app.repo import planos
from app.repo import profiles as profiles_repo
from app.repo import runs as runs_repo

log = logging.getLogger(__name__)

JANELA = timedelta(minutes=10)
TOLERANCIA_PERCURSO_M = 3.0
DISTANCIA_MINIMA_M = 50.0
PRIMEIRA_SYNC = timedelta(days=30)
SAUDE_PRIMEIRA_SYNC = 14  # dias
SAUDE_MAXIMO = 30  # dias: são 3 pedidos por dia, e o Garmin limita quem pede demais
SOBREPOSICAO = timedelta(days=3)  # a lista do Garmin às vezes chega atrasada

# Palavras no título que dizem o tipo do treino (sem acento, minúsculas)
PALAVRAS_TIPO = (("regenerativ", "recovery"), ("recupera", "recovery"), ("recovery", "recovery"),
                 ("longao", "longao"), ("longo", "longao"), ("long run", "longao"),
                 ("interval", "velocidade"), ("tiro", "velocidade"), ("fartlek", "velocidade"),
                 ("velocidade", "velocidade"), ("speed", "velocidade"), ("tempo", "tempo"), ("limiar", "tempo"),
                 ("prova", "tempo"), ("race", "tempo"), ("leve", "recovery"), ("easy", "recovery"))


@dataclass
class Resultado:
    status: str  # novo | juntado | repetido | ignorado
    run: dict | None = None
    motivo: str | None = None
    planejado: dict | None = None  # o treino do plano que esta corrida cumpriu agora


def _sem_acento(t: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", t.lower()) if unicodedata.category(c) != "Mn")


def tipo_da_corrida(a: Atividade, planejado: dict | None) -> str:
    if a.prova:  # prova marcada no relógio: esforço sustentado
        return "tempo"
    if a.title:
        t = _sem_acento(a.title)
        for palavra, tipo in PALAVRAS_TIPO:
            if palavra in t:
                return tipo
    if planejado:
        return planejado["run_type"]
    return "recovery"


def percurso(trechos) -> str | None:
    pts = [(p[0], p[1]) for t in trechos for p in m.filtrar_saltos(t)]
    if len(pts) < 2:
        return None
    return geo.encode_polyline(geo.simplificar(pts, TOLERANCIA_PERCURSO_M))


def fc_max_do_perfil(conn: Connection, user_id: uuid.UUID, tz: ZoneInfo) -> int | None:
    """A FC máxima do perfil ou, sem ela, 220 − idade. Define as zonas de FC."""
    p = profiles_repo.get_or_create(conn, user_id)
    ano = datetime.now(tz).year
    return p.get("max_hr") or (220 - (ano - p["birth_year"]) if p.get("birth_year") else None)


def campos_da_atividade(a: Atividade, fc_max: int | None) -> tuple[dict, list[dict]]:
    """Colunas de runs e as parciais."""
    zonas = None
    if a.amostras_fc and fc_max:
        zonas = m.tempo_em_zonas(a.amostras_fc, m.limites_zonas(fc_max))
    elif a.zonas_garmin_s:
        zonas = a.zonas_garmin_s
    parciais = []
    if len(a.serie) >= 2:
        parciais = m.completar_parciais(m.parciais_de_serie(a.serie), a.serie[0][1], a.amostras_fc, a.amostras_alt)
    campos = {
        "started_at": a.started_at, "distance_m": round(a.distance_m, 1), "duration_s": round(a.duration_s),
        "elapsed_s": round(a.elapsed_s) if a.elapsed_s else None, "avg_hr": a.avg_hr, "max_hr": a.max_hr,
        "avg_cadence": a.avg_cadence,
        "elevation_gain_m": round(a.elevation_gain_m, 1) if a.elevation_gain_m is not None else None,
        "calories": a.calories, "route_polyline": percurso(a.trechos),
        "hr_zone_seconds": zonas if zonas and any(zonas) else None,
        "source": "garmin", "garmin_activity_id": a.garmin_activity_id,
    }
    return campos, parciais


def _validar(a: Atividade) -> str | None:
    if not a.e_corrida:
        return "Não é uma corrida"
    if a.distance_m < DISTANCIA_MINIMA_M or a.duration_s <= 0:
        return "Curta demais para salvar"
    p = m.ritmo(a.distance_m, a.duration_s)
    if p is not None and not 120 <= p <= 1800:
        return "Distância e tempo não batem"
    if a.started_at > datetime.now(timezone.utc) + timedelta(minutes=10):
        return "Data no futuro"
    return None


def gravar_atividade(conn: Connection, user_id: uuid.UUID, a: Atividade, tz: ZoneInfo,
                     fc_max: int | None = None) -> Resultado:
    motivo = _validar(a)
    if motivo:
        return Resultado("ignorado", motivo=motivo)

    if a.garmin_activity_id is not None:
        existente = runs_repo.por_garmin_id(conn, user_id, a.garmin_activity_id)
        if existente:
            return Resultado("repetido", existente)

    campos, parciais = campos_da_atividade(a, fc_max)

    for r in sorted(runs_repo.perto_de(conn, user_id, a.started_at, JANELA),
                    key=lambda r: abs((r["started_at"] - a.started_at).total_seconds())):
        if abs(r["distance_m"] - a.distance_m) > max(300.0, 0.15 * a.distance_m):
            continue
        if r["source"] == "garmin":
            if r["garmin_activity_id"] is not None and a.garmin_activity_id is not None:
                continue  # duas atividades diferentes no mesmo horário
            if a.garmin_activity_id is None:
                return Resultado("repetido", r)
        # Junta: os dados do relógio entram; título, tipo e anotação do app ficam
        if not r["title"] and a.title:
            campos["title"] = a.title
        run = runs_repo.atualizar(conn, user_id, r["id"], campos)
        if parciais or r["source"] != "garmin":
            runs_repo.salvar_parciais(conn, user_id, r["id"], parciais)
        p = None
        if not planos.planejado_da_corrida(conn, user_id, run["id"]):
            dia = ag.dia_local(run["started_at"], tz)
            p = planos.vincular_corrida(conn, user_id, run, ag.meia_noite(dia, tz),
                                        ag.meia_noite(dia + timedelta(days=1), tz))
        return Resultado("juntado", run, planejado=p)

    dia = ag.dia_local(a.started_at, tz)
    inicio, fim = ag.meia_noite(dia, tz), ag.meia_noite(dia + timedelta(days=1), tz)
    pendentes = planos.listar_planejados(conn, user_id, desde=inicio, ate=fim, pendentes=True)
    campos |= {"title": a.title, "run_type": tipo_da_corrida(a, pendentes[0] if pendentes else None)}
    run = runs_repo.criar(conn, user_id, campos, parciais)
    p = planos.vincular_corrida(conn, user_id, run, inicio, fim)
    return Resultado("novo", run, planejado=p)


def gravar_saude(conn: Connection, user_id: uuid.UUID, dias: list[DiaSaude]) -> int:
    return planos.gravar_saude(conn, user_id, dias)


# ================================================================ sincronizar (Personal API)

class SemConexao(GarminErro):
    pass


def cliente_da_conexao(g: dict, settings: Settings) -> ClientePersonalApi:
    if g["api_key_enc"]:
        chave = cripto.decifrar(g["api_key_enc"])
        if chave is None:
            raise ChaveRecusada("A chave guardada não pôde ser lida (a TOKEN_ENCRYPTION_KEY mudou?). Conecte de novo.")
    else:
        chave = settings.garmin_chave_do_servidor
        if not chave:
            raise ChaveRecusada("Não há chave do Garmin para usar. Conecte de novo.")
    token = cripto.decifrar(g["access_token_enc"]) if g["access_token_enc"] and cripto.disponivel() else None
    return ClientePersonalApi(chave, token, g["token_expires_at"] if token else None)


NOVAS_PARA_CONFIRMAR = 10


def _nova(r: Resultado) -> dict:
    from app.telas import miniatura, resumo as resumo_corrida  # telas importa este módulo indiretamente
    return resumo_corrida(r.run) | {"percurso": miniatura(r.run.get("route_polyline")),
                                    "planejado": r.planejado["title"] if r.planejado else None}


def resumo(resultados: list[Resultado], dias_saude: int = 0, restantes: int = 0) -> dict:
    conta = {s: sum(1 for r in resultados if r.status == s) for s in ("novo", "juntado", "repetido", "ignorado")}
    return {
        "novos": conta["novo"], "juntados": conta["juntado"], "repetidos": conta["repetido"],
        "ignorados": conta["ignorado"], "dias_saude": dias_saude, "restantes": restantes,
        "itens": conta["novo"] + conta["juntado"] + (1 if dias_saude else 0),
        "corridas": [{"id": r.run["id"], "status": r.status} for r in resultados
                     if r.run and r.status in ("novo", "juntado")],
        # corridas que entraram agora, para o app pedir a confirmação do dia e do tipo
        "novas": [_nova(r) for r in sorted((r for r in resultados if r.status == "novo" and r.run),
                                           key=lambda r: r.run["started_at"])][-NOVAS_PARA_CONFIRMAR:],
        # treinos do plano marcados como feitos nesta sincronização
        "cumpridos": [{"id": r.planejado["id"], "title": r.planejado["title"], "run_id": r.run["id"],
                       "scheduled_for": r.planejado["scheduled_for"]}
                      for r in resultados if r.planejado],
    }


def sincronizar(user: CurrentUser, tz: ZoneInfo, settings: Settings, dias: int | None = None,
                fonte: FonteGarmin | None = None) -> dict:
    """Busca o que há de novo e grava. As chamadas à Garmin ficam fora da transação do banco."""
    engine = get_engine()
    agora = datetime.now(timezone.utc)

    with user_transaction(engine, user.claims) as conn:
        g = planos.conexao_garmin(conn, user.id)
        if g is None:
            raise SemConexao("O Garmin não está conectado.")
        cfg = g["settings"] or {}
        # a conexão do seed finge ter acabado de sincronizar: a primeira busca real é completa
        ultima = None if cfg.get("ficticia") else g["last_sync_at"]
        if dias:
            desde = agora - timedelta(days=dias)
        elif ultima:
            desde = min(ultima - SOBREPOSICAO, agora - SOBREPOSICAO)
        else:
            desde = agora - PRIMEIRA_SYNC
        # corridas que passaram do limite da vez anterior: a busca volta até elas
        if cfg.get("pendente_desde"):
            desde = min(desde, datetime.fromisoformat(cfg["pendente_desde"]))
        ja = runs_repo.ids_garmin(conn, user.id, desde - timedelta(days=1))
        opcoes = (g["settings"] or {}).get("opcoes", {})
        fc_max = fc_max_do_perfil(conn, user.id, tz)

    if fonte is None:
        if g["method"] != "personal_api":
            # OAuth: os dados chegam pelo webhook; arquivo: não há o que buscar
            with user_transaction(engine, user.claims) as conn:
                planos.atualizar_conexao_garmin(conn, user.id, {"last_sync_at": agora, "last_sync_status": "ok"},
                                                {"itens_ultima_sync": 0, "restantes": 0})
            return resumo([])
        fonte = PersonalApiSource(cliente_da_conexao(g, settings))

    try:
        atividades = list(fonte.atividades(desde, ja))
        dias_saude: list[DiaSaude] = []
        if opcoes.get("health", True):
            hoje = agora.astimezone(tz).date()
            inicio = max(desde.astimezone(tz).date(), hoje - timedelta(days=min(dias or SAUDE_PRIMEIRA_SYNC, SAUDE_MAXIMO)))
            if ultima and not dias:
                inicio = max(inicio, ultima.astimezone(tz).date() - timedelta(days=2))
            try:
                dias_saude = fonte.saude(inicio, hoje)
            except GarminIndisponivel:  # as corridas já baixadas não se perdem por causa da saúde
                log.warning("saúde do Garmin indisponível nesta sincronização", exc_info=True)
    except ChaveRecusada:
        with user_transaction(engine, user.claims) as conn:
            planos.atualizar_conexao_garmin(conn, user.id, {"last_sync_status": "chave_recusada"})
        raise

    restantes = getattr(fonte, "restantes", 0)
    pendente = getattr(fonte, "pendente_desde", None)
    with user_transaction(engine, user.claims) as conn:
        resultados = [gravar_atividade(conn, user.id, a, tz, fc_max) for a in atividades]
        n_saude = gravar_saude(conn, user.id, dias_saude)
        campos = {"last_sync_at": agora, "last_sync_status": "ok"}
        cliente = getattr(fonte, "cliente", None)
        if cliente is not None and cliente.token and cripto.disponivel():
            campos |= {"access_token_enc": cripto.cifrar(cliente.token), "token_expires_at": cliente.expira}
        aparelho = next((a.aparelho for a in sorted(atividades, key=lambda a: a.started_at, reverse=True)
                         if a.aparelho), None)
        if aparelho:
            campos["device_name"] = aparelho
        r = resumo(resultados, n_saude, restantes)
        novos_settings = {"itens_ultima_sync": r["itens"], "restantes": restantes,
                          "pendente_desde": pendente.isoformat() if pendente else None}
        if cfg.get("ficticia"):
            novos_settings |= {"ficticia": False, "bateria": None}
        planos.atualizar_conexao_garmin(conn, user.id, campos, novos_settings)
    return r
