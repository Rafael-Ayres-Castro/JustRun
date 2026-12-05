"""Comandos do banco local (SQLite).

    .venv/bin/python -m app.cli status   # mostra o modo, o banco e quantas linhas há em cada tabela
    .venv/bin/python -m app.cli reset    # apaga o arquivo do banco local e recria as tabelas vazias
    .venv/bin/python -m app.cli seed     # troca os dados do usuário local por um ano de treinos fictícios
    .venv/bin/python -m app.cli garmin-sync [dias]     # conecta com a GARMIN_API_KEY do .env e sincroniza
    .venv/bin/python -m app.cli importar ARQUIVO...    # importa FIT, GPX, TCX ou ZIP
    .venv/bin/python -m app.cli pwa      # atualiza a versão e a lista de arquivos do frontend/sw.js

Rode de dentro de backend/ (ou use --app-dir); reset e seed só funcionam no modo local.
Depois de mudar qualquer arquivo de frontend/, rode o `pwa` (o test_pwa.py cobra).
"""

import sys
from pathlib import Path

import sqlalchemy as sa

from app.config import LOCAL_USER_ID, get_settings
from app.db.engine import create_db_engine
from app.db.schema import metadata


def status() -> None:
    s = get_settings()
    engine = create_db_engine(s.database_url)
    print(f"modo: {s.justrun_mode}")
    print(f"banco: {engine.url.render_as_string(hide_password=True)}")
    with engine.connect() as conn:
        for t in metadata.sorted_tables:
            n = conn.execute(sa.select(sa.func.count()).select_from(t)).scalar_one()
            print(f"  {t.name:<20} {n}")


def reset() -> None:
    s = get_settings()
    if not s.is_local:
        sys.exit("reset só existe no modo local; no Supabase use as migrations")
    caminho = Path(s.database_url.removeprefix("sqlite:///"))
    for sufixo in ("", "-wal", "-shm"):
        Path(f"{caminho}{sufixo}").unlink(missing_ok=True)
    create_db_engine(s.database_url).dispose()
    print(f"banco local recriado em {caminho}")


def seed() -> None:
    import uuid
    from zoneinfo import ZoneInfo

    from app.seed import popular

    s = get_settings()
    if not s.is_local:
        sys.exit("seed só existe no modo local: ele apaga os dados do usuário antes de gravar")
    engine = create_db_engine(s.database_url)
    with engine.begin() as conn:
        n = popular(conn, uuid.UUID(LOCAL_USER_ID), ZoneInfo(s.default_timezone))
    print("dados fictícios gravados:")
    for t, q in n.items():
        print(f"  {t:<20} {q}")


def _usuario_local():
    import uuid

    from app.auth import CurrentUser

    if not get_settings().is_local:
        sys.exit("este comando só existe no modo local")
    return CurrentUser(uuid.UUID(LOCAL_USER_ID), None, {"sub": LOCAL_USER_ID, "role": "authenticated"})


def garmin_sync(dias: str | None = None) -> None:
    from zoneinfo import ZoneInfo

    from app import garmin_sync as gs
    from app.db.engine import get_engine, user_transaction
    from app.integrations.garmin import ClientePersonalApi, GarminErro
    from app.repo import planos

    s, user = get_settings(), _usuario_local()
    try:
        with user_transaction(get_engine(), user.claims) as conn:
            if planos.conexao_garmin(conn, user.id) is None:
                if not s.garmin_chave_do_servidor:
                    sys.exit("defina GARMIN_API_KEY no .env")
                cli = ClientePersonalApi(s.garmin_chave_do_servidor)
                cli.trocar_token()
                planos.salvar_conexao_garmin(conn, user.id, {"method": "personal_api",
                                                             "garmin_user_id": cli.garmin_guid})
                print("Garmin conectado com a chave do .env")
        r = gs.sincronizar(user, ZoneInfo(s.default_timezone), s, int(dias) if dias else None)
    except GarminErro as e:
        sys.exit(str(e))
    print(f"novas: {r['novos']}  juntadas: {r['juntados']}  repetidas: {r['repetidos']}  "
          f"ignoradas: {r['ignorados']}  dias de saúde: {r['dias_saude']}  faltam: {r['restantes']}")


def importar(*arquivos: str) -> None:
    from zoneinfo import ZoneInfo

    from app import garmin_sync as gs
    from app.db.engine import get_engine, user_transaction
    from app.integrations.garmin import FileImportSource

    if not arquivos:
        sys.exit("uso: python -m app.cli importar ARQUIVO...")
    s, user = get_settings(), _usuario_local()
    tz = ZoneInfo(s.default_timezone)
    fonte = FileImportSource((Path(a).name, Path(a).read_bytes()) for a in arquivos)
    with user_transaction(get_engine(), user.claims) as conn:
        fc_max = gs.fc_max_do_perfil(conn, user.id, tz)
        for lido in fonte.lidos:
            if lido.atividade is None:
                print(f"{lido.nome}: {lido.erro}")
                continue
            r = gs.gravar_atividade(conn, user.id, lido.atividade, tz, fc_max)
            print(f"{lido.nome}: {r.status}{f' ({r.motivo})' if r.motivo else ''}")


def pwa() -> None:
    from app import pwa as p

    texto = p.gerar_sw()
    if texto == p.SW.read_text(encoding="utf-8"):
        print("sw.js já estava em dia")
        return
    p.SW.write_text(texto, encoding="utf-8")
    nomes = p.arquivos()
    print(f"sw.js atualizado: versão {p.versao(nomes)}, {len(nomes)} arquivos")


if __name__ == "__main__":
    comandos = {"status": status, "reset": reset, "seed": seed, "garmin-sync": garmin_sync, "importar": importar,
                "pwa": pwa}
    if len(sys.argv) < 2 or sys.argv[1] not in comandos:
        sys.exit(f"uso: python -m app.cli [{'|'.join(comandos)}]")
    comandos[sys.argv[1]](*sys.argv[2:])
