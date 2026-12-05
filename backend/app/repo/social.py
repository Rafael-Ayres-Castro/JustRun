"""Perfil público, seguir, curtidas, comentários e notificações.

Estas consultas cruzam usuários (o feed mostra corridas de quem você segue). No Supabase elas
rodam numa system_transaction, sem RLS, então a regra de quem vê o quê fica aqui, num lugar só:

- a corrida é sua; ou
- a visibilidade dela (ou a padrão do perfil, se a dela for nula) é "public"; ou
- é "followers" e você segue a pessoa com o pedido já aceito.

"private" só o dono vê. Corrida que você não pode ver responde 404, como se não existisse.
"""

import re
import unicodedata
import uuid
from collections.abc import Iterable
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from app.db.schema import comments, follows, kudos, profiles, public_profiles, runs
from app.repo import _comum as c
from app.repo import profiles as profiles_repo

VIS_PADRAO = "followers"
HANDLE = re.compile(r"^[a-z0-9_.]{3,24}$")


class HandleEmUso(ValueError):
    pass


# ---------------------------------------------------------------- perfil público

def _slug(texto: str) -> str:
    t = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode().lower()
    t = re.sub(r"[^a-z0-9_.]+", "", t.replace(" ", "."))
    return t.strip(".")[:20]


def gerar_handle(conn: Connection, base: str | None) -> str:
    """@ livre a partir do nome (ou "corredor"), com número no fim se já existir."""
    raiz = _slug(base or "") or "corredor"
    if len(raiz) < 3:
        raiz = f"{raiz}.corre"
    usados = set(conn.execute(sa.select(public_profiles.c.handle)
                              .where(public_profiles.c.handle.like(f"{raiz}%"))).scalars())
    if raiz not in usados:
        return raiz
    n = 2
    while f"{raiz}{n}" in usados:
        n += 1
    return f"{raiz}{n}"


def perfil_publico(conn: Connection, user_id: uuid.UUID, nome: str | None = None) -> dict:
    """O perfil público do usuário; cria na primeira vez, com um @ tirado do nome."""
    q = sa.select(public_profiles).where(public_profiles.c.user_id == user_id)
    p = c.linha(conn.execute(q).first())
    if p is not None:
        return p
    if nome is None:
        nome = conn.execute(sa.select(profiles.c.display_name).where(profiles.c.id == user_id)).scalar()
    conn.execute(sa.insert(public_profiles).values(user_id=user_id, handle=gerar_handle(conn, nome),
                                                   display_name=nome))
    return c.linha(conn.execute(q).first())


def por_handle(conn: Connection, handle: str) -> dict | None:
    q = sa.select(public_profiles).where(public_profiles.c.handle == handle.lower().lstrip("@"))
    return c.linha(conn.execute(q).first())


def por_ids(conn: Connection, ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, dict]:
    ids = list(set(ids))
    if not ids:
        return {}
    q = sa.select(public_profiles).where(public_profiles.c.user_id.in_(ids))
    return {p["user_id"]: p for p in c.linhas(conn.execute(q))}


def atualizar_perfil_publico(conn: Connection, user_id: uuid.UUID, campos: dict) -> dict:
    perfil_publico(conn, user_id)
    if "handle" in campos:
        dono = por_handle(conn, campos["handle"])
        if dono and dono["user_id"] != user_id:
            raise HandleEmUso("Este @ já está em uso")
    if campos:
        # a unicidade já foi conferida acima; o índice único do banco segura uma corrida rara
        conn.execute(sa.update(public_profiles).where(public_profiles.c.user_id == user_id)
                     .values(**campos, updated_at=c.agora()))
        if "display_name" in campos:
            conn.execute(sa.update(profiles).where(profiles.c.id == user_id)
                         .values(display_name=campos["display_name"], updated_at=c.agora()))
    return perfil_publico(conn, user_id)


def buscar(conn: Connection, termo: str, excluir: uuid.UUID, limite: int = 20) -> list[dict]:
    t = termo.strip().lower().lstrip("@")
    if not t:
        return []
    q = (sa.select(public_profiles)
         .where(public_profiles.c.user_id != excluir,
                sa.or_(sa.func.lower(public_profiles.c.handle).contains(t, autoescape=True),
                       sa.func.lower(sa.func.coalesce(public_profiles.c.display_name, ""))
                       .contains(t, autoescape=True)))
         .order_by(public_profiles.c.handle).limit(limite))
    return c.linhas(conn.execute(q))


# ---------------------------------------------------------------- seguir

def relacao(conn: Connection, follower: uuid.UUID, followee: uuid.UUID) -> str | None:
    """None, "pending" ou "accepted"."""
    q = sa.select(follows.c.status).where(follows.c.follower_id == follower, follows.c.followee_id == followee)
    return conn.execute(q).scalar()


def relacoes(conn: Connection, viewer: uuid.UUID, outros: Iterable[uuid.UUID]) -> dict[uuid.UUID, dict]:
    """{outro: {"sigo": status | None, "me_segue": bool}} de uma vez."""
    outros = list(set(outros))
    out = {o: {"sigo": None, "me_segue": False} for o in outros}
    if not outros:
        return out
    q = sa.select(follows).where(sa.or_(
        sa.and_(follows.c.follower_id == viewer, follows.c.followee_id.in_(outros)),
        sa.and_(follows.c.followee_id == viewer, follows.c.follower_id.in_(outros))))
    for f in conn.execute(q).mappings():
        if f["follower_id"] == viewer:
            out[f["followee_id"]]["sigo"] = f["status"]
        elif f["status"] == "accepted":
            out[f["follower_id"]]["me_segue"] = True
    return out


def seguir(conn: Connection, follower: uuid.UUID, followee: uuid.UUID) -> str:
    """Pede para seguir. Aceito na hora se a pessoa não aprova seguidores."""
    atual = relacao(conn, follower, followee)
    if atual:
        return atual
    alvo = perfil_publico(conn, followee)
    status = "pending" if alvo["approve_followers"] else "accepted"
    conn.execute(sa.insert(follows).values(follower_id=follower, followee_id=followee, status=status,
                                           created_at=c.agora()))
    return status


def deixar_de_seguir(conn: Connection, follower: uuid.UUID, followee: uuid.UUID) -> bool:
    r = conn.execute(sa.delete(follows).where(follows.c.follower_id == follower, follows.c.followee_id == followee))
    return r.rowcount > 0


def aceitar(conn: Connection, followee: uuid.UUID, follower: uuid.UUID) -> bool:
    r = conn.execute(sa.update(follows)
                     .where(follows.c.follower_id == follower, follows.c.followee_id == followee,
                            follows.c.status == "pending")
                     .values(status="accepted", created_at=c.agora()))
    return r.rowcount > 0


def seguindo(conn: Connection, user_id: uuid.UUID) -> list[uuid.UUID]:
    q = sa.select(follows.c.followee_id).where(follows.c.follower_id == user_id, follows.c.status == "accepted")
    return list(conn.execute(q).scalars())


def seguidores(conn: Connection, user_id: uuid.UUID) -> list[uuid.UUID]:
    q = sa.select(follows.c.follower_id).where(follows.c.followee_id == user_id, follows.c.status == "accepted")
    return list(conn.execute(q).scalars())


def contagens(conn: Connection, user_id: uuid.UUID) -> dict:
    def n(*cond):
        return conn.execute(sa.select(sa.func.count()).select_from(follows).where(*cond)).scalar_one()
    return {
        "seguidores": n(follows.c.followee_id == user_id, follows.c.status == "accepted"),
        "seguindo": n(follows.c.follower_id == user_id, follows.c.status == "accepted"),
        "pedidos": n(follows.c.followee_id == user_id, follows.c.status == "pending"),
    }


def pedidos(conn: Connection, user_id: uuid.UUID) -> list[dict]:
    q = (sa.select(follows.c.follower_id, follows.c.created_at)
         .where(follows.c.followee_id == user_id, follows.c.status == "pending")
         .order_by(follows.c.created_at.desc()))
    return c.linhas(conn.execute(q))


def sugestoes(conn: Connection, user_id: uuid.UUID, limite: int = 8) -> list[uuid.UUID]:
    """Quem segue você e você ainda não segue; depois, quem as pessoas que você segue seguem."""
    meus = set(seguindo(conn, user_id)) | {user_id}
    pendentes = set(conn.execute(sa.select(follows.c.followee_id).where(follows.c.follower_id == user_id)).scalars())
    out: list[uuid.UUID] = [s for s in seguidores(conn, user_id) if s not in meus and s not in pendentes]
    if len(out) < limite and meus - {user_id}:
        q = (sa.select(follows.c.followee_id, sa.func.count().label("n"))
             .where(follows.c.follower_id.in_(meus - {user_id}), follows.c.status == "accepted")
             .group_by(follows.c.followee_id).order_by(sa.desc("n")))
        for oid, _ in conn.execute(q):
            if oid not in meus and oid not in pendentes and oid not in out:
                out.append(oid)
    return out[:limite]


# ---------------------------------------------------------------- visibilidade

def _vis():
    return sa.func.coalesce(runs.c.visibility, public_profiles.c.default_visibility, VIS_PADRAO)


def _visiveis_para(viewer: uuid.UUID):
    """Condição SQL: corridas que `viewer` pode ver (precisa do join com public_profiles)."""
    meus_seguidos = (sa.select(follows.c.followee_id)
                     .where(follows.c.follower_id == viewer, follows.c.status == "accepted"))
    return sa.or_(runs.c.user_id == viewer, _vis() == "public",
                  sa.and_(_vis() == "followers", runs.c.user_id.in_(meus_seguidos)))


COLUNAS = [runs.c.id, runs.c.user_id, runs.c.started_at, runs.c.title, runs.c.run_type, runs.c.distance_m,
           runs.c.duration_s, runs.c.avg_pace_s_per_km, runs.c.avg_hr, runs.c.elevation_gain_m, runs.c.source,
           runs.c.route_polyline, runs.c.visibility]


def corridas_visiveis(conn: Connection, viewer: uuid.UUID, *, autores: Iterable[uuid.UUID] | None = None,
                      antes: datetime | None = None, desde: datetime | None = None,
                      limite: int | None = None, com_percurso: bool = True) -> list[dict]:
    """Da mais recente para a mais antiga. `antes` exclusive (cursor do feed), `desde` inclusive."""
    cols = [col for col in COLUNAS if com_percurso or col is not runs.c.route_polyline]
    q = (sa.select(*cols, _vis().label("vis_efetiva"))
         .select_from(runs.outerjoin(public_profiles, public_profiles.c.user_id == runs.c.user_id))
         .where(_visiveis_para(viewer)))
    if autores is not None:
        q = q.where(runs.c.user_id.in_(list(autores)))
    if antes is not None:
        q = q.where(runs.c.started_at < c.para_utc(antes))
    if desde is not None:
        q = q.where(runs.c.started_at >= c.para_utc(desde))
    q = q.order_by(runs.c.started_at.desc(), runs.c.id)
    if limite:
        q = q.limit(limite)
    return c.linhas(conn.execute(q))


def corrida_visivel(conn: Connection, viewer: uuid.UUID, run_id: uuid.UUID) -> dict | None:
    q = (sa.select(runs, _vis().label("vis_efetiva"))
         .select_from(runs.outerjoin(public_profiles, public_profiles.c.user_id == runs.c.user_id))
         .where(runs.c.id == run_id, _visiveis_para(viewer)))
    return c.linha(conn.execute(q).first())


# ---------------------------------------------------------------- curtidas e comentários

def curtir(conn: Connection, user_id: uuid.UUID, run_id: uuid.UUID) -> None:
    existe = conn.execute(sa.select(kudos.c.run_id).where(kudos.c.run_id == run_id, kudos.c.user_id == user_id)).first()
    if not existe:
        conn.execute(sa.insert(kudos).values(run_id=run_id, user_id=user_id, created_at=c.agora()))


def descurtir(conn: Connection, user_id: uuid.UUID, run_id: uuid.UUID) -> None:
    conn.execute(sa.delete(kudos).where(kudos.c.run_id == run_id, kudos.c.user_id == user_id))


def resumo_interacoes(conn: Connection, viewer: uuid.UUID, run_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, dict]:
    """{run_id: {"curtidas": n, "curti": bool, "comentarios": n}}"""
    ids = list(run_ids)
    out = {i: {"curtidas": 0, "curti": False, "comentarios": 0} for i in ids}
    if not ids:
        return out
    for rid, n in conn.execute(sa.select(kudos.c.run_id, sa.func.count()).where(kudos.c.run_id.in_(ids))
                               .group_by(kudos.c.run_id)):
        out[rid]["curtidas"] = n
    for rid in conn.execute(sa.select(kudos.c.run_id).where(kudos.c.run_id.in_(ids), kudos.c.user_id == viewer)).scalars():
        out[rid]["curti"] = True
    for rid, n in conn.execute(sa.select(comments.c.run_id, sa.func.count()).where(comments.c.run_id.in_(ids))
                               .group_by(comments.c.run_id)):
        out[rid]["comentarios"] = n
    return out


def quem_curtiu(conn: Connection, run_id: uuid.UUID) -> list[uuid.UUID]:
    q = sa.select(kudos.c.user_id).where(kudos.c.run_id == run_id).order_by(kudos.c.created_at.desc())
    return list(conn.execute(q).scalars())


def listar_comentarios(conn: Connection, run_id: uuid.UUID) -> list[dict]:
    q = sa.select(comments).where(comments.c.run_id == run_id).order_by(comments.c.created_at)
    return c.linhas(conn.execute(q))


def comentar(conn: Connection, user_id: uuid.UUID, run_id: uuid.UUID, texto: str) -> dict:
    i = uuid.uuid4()
    conn.execute(sa.insert(comments).values(id=i, run_id=run_id, user_id=user_id, body=texto, created_at=c.agora()))
    return c.linha(conn.execute(sa.select(comments).where(comments.c.id == i)).first())


def obter_comentario(conn: Connection, comment_id: uuid.UUID) -> dict | None:
    q = (sa.select(comments, runs.c.user_id.label("dono_corrida"))
         .join(runs, runs.c.id == comments.c.run_id).where(comments.c.id == comment_id))
    return c.linha(conn.execute(q).first())


def apagar_comentario(conn: Connection, comment_id: uuid.UUID) -> None:
    conn.execute(sa.delete(comments).where(comments.c.id == comment_id))


# ---------------------------------------------------------------- notificações

def notificacoes(conn: Connection, user_id: uuid.UUID, limite: int = 40) -> list[dict]:
    """Curtidas e comentários de outras pessoas nas suas corridas, e quem passou a seguir você."""
    titulo = sa.func.coalesce(runs.c.title, runs.c.run_type)
    cur = (sa.select(sa.literal("curtida").label("tipo"), kudos.c.user_id.label("quem"), kudos.c.run_id,
                     titulo.label("titulo"), kudos.c.created_at, sa.null().label("texto"))
           .join(runs, runs.c.id == kudos.c.run_id)
           .where(runs.c.user_id == user_id, kudos.c.user_id != user_id))
    com = (sa.select(sa.literal("comentario").label("tipo"), comments.c.user_id.label("quem"), comments.c.run_id,
                     titulo.label("titulo"), comments.c.created_at, comments.c.body.label("texto"))
           .join(runs, runs.c.id == comments.c.run_id)
           .where(runs.c.user_id == user_id, comments.c.user_id != user_id))
    seg = (sa.select(sa.case((follows.c.status == "accepted", "seguiu"), else_="pedido").label("tipo"),
                     follows.c.follower_id.label("quem"), sa.null().label("run_id"), sa.null().label("titulo"),
                     follows.c.created_at, sa.null().label("texto"))
           .where(follows.c.followee_id == user_id))
    tudo = sa.union_all(cur, com, seg).subquery()
    q = sa.select(tudo).order_by(tudo.c.created_at.desc()).limit(limite)
    out = []
    for n in c.linhas(conn.execute(q)):
        n["created_at"] = c.de_banco(n["created_at"]) if isinstance(n["created_at"], datetime) \
            else c.de_banco(datetime.fromisoformat(str(n["created_at"])))
        n["run_id"] = c.uid(n["run_id"]) if n["run_id"] else None
        n["quem"] = c.uid(n["quem"])
        out.append(n)
    return out


def vistas_em(conn: Connection, user_id: uuid.UUID) -> datetime | None:
    v = conn.execute(sa.select(profiles.c.notifications_seen_at).where(profiles.c.id == user_id)).scalar()
    return c.de_banco(v)


def marcar_vistas(conn: Connection, user_id: uuid.UUID) -> None:
    profiles_repo.atualizar(conn, user_id, {"notifications_seen_at": c.agora()})
