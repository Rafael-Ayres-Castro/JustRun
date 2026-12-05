"""Comandos do banco local (SQLite).

    .venv/bin/python -m app.cli status   # mostra o modo, o banco e quantas linhas há em cada tabela
    .venv/bin/python -m app.cli reset    # apaga o arquivo do banco local e recria as tabelas vazias
    .venv/bin/python -m app.cli seed     # troca os dados do usuário local por um ano de treinos fictícios

Rode de dentro de backend/ (ou use --app-dir); reset e seed só funcionam no modo local.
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


if __name__ == "__main__":
    comandos = {"status": status, "reset": reset, "seed": seed}
    if len(sys.argv) != 2 or sys.argv[1] not in comandos:
        sys.exit(f"uso: python -m app.cli [{'|'.join(comandos)}]")
    comandos[sys.argv[1]]()
