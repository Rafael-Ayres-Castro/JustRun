"""Etapa 10: quatro tipos de treino (recovery, longão, velocidade, tempo run)."""

import json
import sqlite3
import uuid

import sqlalchemy as sa
from sqlalchemy.schema import CreateTable

from app.db.engine import create_db_engine
from app.db.schema import RUN_TYPES, metadata, planned_workouts, runs

ANTIGOS = "'regenerativo', 'leve', 'longao', 'tempo', 'intervalado', 'prova'"


def _banco_antigo(caminho) -> None:
    """Um SQLite como o da etapa 9: CHECK com os seis tipos e sem planned_workouts.test_key."""
    novos = ", ".join(f"'{t}'" for t in RUN_TYPES)
    con = sqlite3.connect(caminho)
    for tabela in metadata.sorted_tables:
        sql = str(CreateTable(tabela).compile(dialect=sa.dialects.sqlite.dialect()))
        sql = sql.replace(novos, ANTIGOS).replace("DEFAULT 'recovery'", "DEFAULT 'leve'")
        if tabela.name == "planned_workouts":
            sql = "\n".join(linha for linha in sql.splitlines() if "test_key" not in linha)
        con.execute(sql)
    return con


def test_sqlite_antigo_converte_os_tipos_e_marca_os_testes(tmp_path):
    caminho = tmp_path / "antigo.db"
    con = _banco_antigo(caminho)
    u = uuid.uuid4().hex
    plano = uuid.uuid4().hex
    con.execute("insert into training_plans (id, user_id, title, template, race_distance_m, target_time_s, "
                "start_date, race_date, weeks, tests, active) values (?, ?, 'Meia', 'meia', 21097.5, 5400, "
                "'2026-01-05', '2026-07-12', ?, ?, 1)",
                (plano, u, json.dumps([{"n": i} for i in range(1, 28)]),
                 json.dumps({"5k": {"semana": 1}, "10k": {"semana": 12}})))
    for tipo in ("regenerativo", "leve", "longao", "tempo", "intervalado", "prova"):
        con.execute("insert into runs (id, user_id, started_at, run_type, distance_m, duration_s, source) "
                    "values (?, ?, '2026-01-01 10:00:00', ?, 5000, 1500, 'manual')", (uuid.uuid4().hex, u, tipo))
    planejados = {  # id: (tipo, semana, pace_kind)
        "teste5k": ("prova", 1, "maximo"), "teste10k": ("prova", 12, "ritmo_10k"), "prova": ("prova", 27, "alvo"),
        "tiros": ("intervalado", 2, "tiro"), "rec": ("regenerativo", 2, "limite"),
    }
    ids = {}
    for nome, (tipo, semana, kind) in planejados.items():
        ids[nome] = uuid.uuid4().hex
        con.execute("insert into planned_workouts (id, user_id, scheduled_for, run_type, title, plan_id, plan_week, "
                    "pace_kind) values (?, ?, '2026-01-07 03:00:00', ?, ?, ?, ?, ?)",
                    (ids[nome], u, tipo, nome, plano, semana, kind))
    con.commit()
    con.close()

    engine = create_db_engine(f"sqlite:///{caminho}")
    with engine.connect() as conn:
        # refazer runs e planned_workouts não pode levar as chaves estrangeiras para a tabela temporária
        assert not conn.execute(sa.text("select name from sqlite_master where sql like '%__antiga%'")).all()
        conn.execute(sa.text("select count(*) from run_notes")).scalar()
        tipos = sorted(r for (r,) in conn.execute(sa.select(runs.c.run_type)))
        assert tipos == sorted(["recovery", "recovery", "longao", "tempo", "velocidade", "tempo"])
        pw = {r.title: (r.run_type, r.test_key) for r in conn.execute(sa.select(planned_workouts))}
    assert pw == {"teste5k": ("velocidade", "5k"), "teste10k": ("tempo", "10k"), "prova": ("tempo", "prova"),
                  "tiros": ("velocidade", None), "rec": ("recovery", None)}
    # o CHECK novo vale: tipo antigo é recusado
    with engine.begin() as conn:
        try:
            conn.execute(sa.update(runs).values(run_type="leve"))
            assert False, "o CHECK antigo continuou"
        except sa.exc.IntegrityError:
            pass
    engine.dispose()


def test_plano_de_prova_marca_os_testes():
    from datetime import date

    from app import plano_modelo as pm

    g = pm.gerar("meia_27", date(2027, 6, 13), 5400)
    chaves = {t["test_key"]: t["run_type"] for t in g["treinos"] if t.get("test_key")}
    assert chaves == {"5k": "velocidade", "10k": "tempo", "15k": "tempo", "prova": "tempo"}
    assert {t["run_type"] for t in g["treinos"]} == set(RUN_TYPES)
