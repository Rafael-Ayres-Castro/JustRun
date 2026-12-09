"""Amigos fictícios para testar o feed no modo local: perfis, corridas, quem segue quem,
curtidas e comentários. Nomes e percursos são inventados (os percursos são os do seed).

Chamado por seed.popular; os ids são fixos, então rodar de novo troca os dados anteriores.
"""

import random
import uuid
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from app.db.schema import comments, follows, kudos, public_profiles, run_splits, runs
from app.repo._comum import para_utc


def _id(n: int) -> uuid.UUID:
    return uuid.UUID(f"00000000-0000-4000-8000-0000000001{n:02d}")


# id, @, nome, cidade, bio, ritmo base (s/km), km típico, aprova seguidores, visibilidade padrão
AMIGOS = [
    (_id(1), "ana.ribeiro", "Ana Ribeiro", "Rio de Janeiro", "Maratonista amadora. Lagoa às 6h, faça chuva ou sol.",
     312, 10, True, "followers"),
    (_id(2), "bruno.tavares", "Bruno Tavares", "Niterói", "Treinando para a primeira meia.", 365, 7, True, "followers"),
    (_id(3), "carla.menezes", "Carla Menezes", "Rio de Janeiro", "Longões de domingo e café depois.", 338, 12, True,
     "followers"),
    (_id(4), "diego.prado", "Diego Prado", "Rio de Janeiro", "5 km antes do trabalho, todo dia.", 288, 5.5, False,
     "public"),
    (_id(5), "elisa.moura", "Elisa Moura", "Rio de Janeiro", "Voltando a correr depois da lesão.", 390, 5, True,
     "followers"),
    (_id(6), "fabio.lins", "Fábio Lins", "Rio de Janeiro", "Pista às terças, Aterro aos sábados.", 300, 9, False,
     "public"),
]
IDS = [a[0] for a in AMIGOS]

ROTA_DO_TIPO = {"leve": "aterro", "longao": "longao", "regenerativo": "ipanema", "tempo": "lagoa",
                "intervalado": "lagoa"}

COMENTARIOS_MEUS = [
    (_id(1), "Que final forte! Esse último km foi de prova."),
    (_id(2), "Bora junto no longão de sábado?"),
    (_id(3), "Ritmo lindo. Hidrata bem que o calor tá pesado."),
]


def apagar(conn: Connection, eu: uuid.UUID) -> None:
    todos = [eu, *IDS]
    conn.execute(sa.delete(kudos).where(kudos.c.user_id.in_(todos)))
    conn.execute(sa.delete(comments).where(comments.c.user_id.in_(todos)))
    conn.execute(sa.delete(follows).where(sa.or_(follows.c.follower_id.in_(todos), follows.c.followee_id.in_(todos))))
    for t in (run_splits, runs):
        conn.execute(sa.delete(t).where(t.c.user_id.in_(IDS)))
    conn.execute(sa.delete(public_profiles).where(public_profiles.c.user_id.in_(todos)))


def popular(conn: Connection, eu: uuid.UUID, tz: ZoneInfo, hoje: date, minhas: list[dict]) -> dict:
    """`minhas`: minhas corridas mais recentes (recebem curtidas e comentários dos amigos)."""
    from app.seed import _nova_run  # aqui dentro: app.seed importa este módulo

    rnd = random.Random(7)
    apagar(conn, eu)

    conn.execute(sa.insert(public_profiles), [
        {"user_id": eu, "handle": "corredor", "display_name": None, "bio": "Correndo rumo à meia sub 1:40.",
         "city": "Rio de Janeiro", "default_visibility": "followers", "approve_followers": True,
         "hide_route_ends": True},
        *({"user_id": i, "handle": h, "display_name": n, "city": cid, "bio": bio, "default_visibility": vis,
           "approve_followers": aprova, "hide_route_ends": True}
          for i, h, n, cid, bio, _, _, aprova, vis in AMIGOS),
    ])

    # Corridas das últimas 3 semanas
    tipos = ["leve", "tempo", "leve", "regenerativo", "intervalado", "leve", "longao"]
    corridas: dict[uuid.UUID, list[dict]] = {}
    n_runs = n_splits = 0
    for i, _h, nome, *_resto in AMIGOS:
        ritmo, km_tipico = _resto[2], _resto[3]
        corridas[i] = []
        for d in range(0, 22):
            if rnd.random() < (0.35 if i != _id(4) else 0.7):
                continue
            tipo = tipos[(d + i.int) % len(tipos)]
            fator = {"longao": 1.7, "regenerativo": 0.6, "intervalado": 0.95, "tempo": 0.9}.get(tipo, 1.0)
            pace = ritmo * {"tempo": 0.93, "intervalado": 0.95, "regenerativo": 1.12, "longao": 1.04}.get(tipo, 1.0)
            h = 6 if rnd.random() < 0.7 else 18
            quando = datetime.combine(hoje - timedelta(days=d), time(h, rnd.randrange(50)), tz)
            if quando > datetime.now(tz) - timedelta(hours=1):
                continue
            titulo = None if rnd.random() < 0.5 else {"longao": "Longão de domingo", "tempo": "Tempo run",
                                                      "intervalado": "Tiros na pista", "leve": "Rodagem",
                                                      "regenerativo": "Soltando as pernas"}[tipo]
            run, ps = _nova_run(dict(title=titulo, run_type=tipo, rota=ROTA_DO_TIPO[tipo],
                                     km=round(km_tipico * fator * (0.9 + rnd.random() * 0.2), 2),
                                     pace=pace * (0.97 + rnd.random() * 0.06), hr=150), quando, rnd)
            run["user_id"] = i
            # Carla deixa os recovery só para ela
            run["visibility"] = "private" if i == _id(3) and run["run_type"] == "recovery" else None
            corridas[i].append(run)
            conn.execute(sa.insert(runs).values(**{k: para_utc(v) for k, v in run.items()}))
            conn.execute(sa.insert(run_splits), [{"id": uuid.uuid4(), "run_id": run["id"], "user_id": i, **p}
                                                 for p in ps])
            n_runs += 1
            n_splits += len(ps)

    agora = datetime.now(timezone.utc)

    def antes(dias: float) -> datetime:
        return agora - timedelta(days=dias)

    # Quem segue quem: eu sigo Ana, Bruno, Carla e Diego; Elisa pediu para me seguir;
    # Fábio é seguido por Ana e Carla (aparece nas sugestões)
    seg = [(eu, _id(1), "accepted", 90), (eu, _id(2), "accepted", 60), (eu, _id(3), "accepted", 45),
           (eu, _id(4), "accepted", 30), (_id(1), eu, "accepted", 90), (_id(2), eu, "accepted", 59),
           (_id(3), eu, "accepted", 44), (_id(4), eu, "accepted", 2.2), (_id(5), eu, "pending", 0.3),
           (_id(1), _id(6), "accepted", 120), (_id(3), _id(6), "accepted", 80), (_id(1), _id(3), "accepted", 200)]
    conn.execute(sa.insert(follows), [{"follower_id": a, "followee_id": b, "status": st, "created_at": antes(d)}
                                      for a, b, st, d in seg])

    # Curtidas e comentários nas minhas corridas recentes; as minhas nas dos amigos
    curt, coms = [], []
    for k, r in enumerate(minhas[:4]):
        fim = r["started_at"] + timedelta(seconds=r["duration_s"])
        for j, amigo in enumerate(IDS[:4]):
            if (k + j) % 3 != 2:
                curt.append({"run_id": r["id"], "user_id": amigo,
                             "created_at": para_utc(min(agora, fim + timedelta(minutes=40 + 25 * j)))})
    for (amigo, texto), r in zip(COMENTARIOS_MEUS, [minhas[0], minhas[0], minhas[1]]):
        fim = r["started_at"] + timedelta(seconds=r["duration_s"])
        coms.append({"id": uuid.uuid4(), "run_id": r["id"], "user_id": amigo, "body": texto,
                     "created_at": para_utc(min(agora, fim + timedelta(hours=1 + len(coms))))})
    for amigo in IDS[:4]:
        for r in corridas[amigo][:3]:
            if r["visibility"] != "private" and rnd.random() < 0.6:
                curt.append({"run_id": r["id"], "user_id": eu,
                             "created_at": para_utc(r["started_at"] + timedelta(hours=2))})
        for r in corridas[amigo][:2]:
            for outro in IDS[:4]:
                if outro != amigo and rnd.random() < 0.5:
                    curt.append({"run_id": r["id"], "user_id": outro,
                                 "created_at": para_utc(r["started_at"] + timedelta(hours=3))})
    r_ana = corridas[_id(1)][0] if corridas[_id(1)] else None
    if r_ana:
        coms.append({"id": uuid.uuid4(), "run_id": r_ana["id"], "user_id": _id(3), "body": "Monstra! Domingo tem mais.",
                     "created_at": para_utc(r_ana["started_at"] + timedelta(hours=4))})
    if curt:
        conn.execute(sa.insert(kudos), curt)
    if coms:
        conn.execute(sa.insert(comments), coms)

    return {"public_profiles": len(AMIGOS) + 1, "follows": len(seg), "runs (amigos)": n_runs,
            "kudos": len(curt), "comments": len(coms)}
