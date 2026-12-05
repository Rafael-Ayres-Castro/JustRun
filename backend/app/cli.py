"""Comandos do banco local (SQLite).

    .venv/bin/python -m app.cli status   # mostra o modo, o banco e quantas linhas há em cada tabela
    .venv/bin/python -m app.cli reset    # apaga o arquivo do banco local e recria as tabelas vazias

Rode de dentro de backend/ (ou use --app-dir); o reset só funciona no modo local.
"""

import sys
from pathlib import Path

import sqlalchemy as sa

from app.config import get_settings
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


if __name__ == "__main__":
    comandos = {"status": status, "reset": reset}
    if len(sys.argv) != 2 or sys.argv[1] not in comandos:
        sys.exit(f"uso: python -m app.cli [{'|'.join(comandos)}]")
    comandos[sys.argv[1]]()
