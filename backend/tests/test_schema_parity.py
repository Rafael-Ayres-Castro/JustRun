"""O SQLite local precisa ter exatamente as mesmas tabelas e colunas que o Supabase."""

import re
from pathlib import Path

from app.db.schema import metadata

MIGRATIONS = Path(__file__).resolve().parents[2] / "supabase" / "migrations"
_NAO_COLUNA = {"constraint", "unique", "primary", "foreign", "check", "exclude"}


def colunas_das_migrations() -> dict[str, set[str]]:
    tabelas: dict[str, set[str]] = {}
    sql = "\n".join(p.read_text(encoding="utf-8") for p in sorted(MIGRATIONS.glob("*.sql")))
    sql = re.sub(r"--[^\n]*", "", sql)
    for m in re.finditer(r"create table (?:public\.)?(\w+)\s*\((.*?)\n\);", sql, re.S | re.I):
        nome, corpo = m.group(1), m.group(2)
        cols = set()
        for linha in corpo.splitlines():
            palavra = linha.strip().split(" ", 1)[0].lower()
            if re.fullmatch(r"[a-z_][a-z0-9_]*", palavra) and palavra not in _NAO_COLUNA:
                cols.add(palavra)
        tabelas[nome] = cols
    for m in re.finditer(r"alter table (?:public\.)?(\w+)\s+add column (?:if not exists )?(\w+)", sql, re.I):
        tabelas.setdefault(m.group(1), set()).add(m.group(2))
    return tabelas


def test_mesmas_tabelas():
    assert set(colunas_das_migrations()) == set(metadata.tables)


def test_mesmas_colunas():
    migrations = colunas_das_migrations()
    for nome, tabela in metadata.tables.items():
        assert set(tabela.c.keys()) == migrations[nome], f"colunas diferentes em {nome}"


def test_toda_tabela_tem_rls():
    sql = "\n".join(p.read_text(encoding="utf-8") for p in sorted(MIGRATIONS.glob("*.sql")))
    for nome in metadata.tables:
        assert f"alter table public.{nome} enable row level security" in sql, nome
        assert re.search(rf"create policy .*? on public\.{nome}\b", sql), nome
