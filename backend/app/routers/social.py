"""Feed, pessoas, seguir, curtidas, comentários e notificações.

Estas rotas leem dados de outras pessoas, por isso usam a system_transaction (no Supabase, sem
RLS) e conferem a visibilidade em repo/social.py. O usuário vem sempre do JWT (get_current_user),
nunca do corpo do pedido.
"""

import uuid
from collections.abc import Iterator
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.engine import Connection

from app import social
from app.auth import CurrentUser, get_current_user
from app.db.engine import get_engine, system_transaction
from app.deps import get_tz
from app.repo import _comum as c
from app.repo import social as s
from app.schemas import ComentarioIn, PerfilPublicoPatch

router = APIRouter(prefix="/api/social", tags=["social"])


def get_social_conn() -> Iterator[Connection]:
    with system_transaction(get_engine()) as conn:
        yield conn


def get_ctx(user: CurrentUser = Depends(get_current_user),
            conn: Connection = Depends(get_social_conn, scope="function"),
            tz: ZoneInfo = Depends(get_tz)) -> social.Ctx:
    return social.Ctx(conn, user.id, tz)


def _alvo(ctx: social.Ctx, handle: str) -> dict:
    p = s.por_handle(ctx.conn, handle)
    if p is None:
        raise HTTPException(404, "Pessoa não encontrada")
    return p


def _corrida(ctx: social.Ctx, run_id: str) -> dict:
    i = c.uid(run_id)
    r = s.corrida_visivel(ctx.conn, ctx.eu, i) if i else None
    if r is None:
        raise HTTPException(404, "Treino não encontrado")
    return r


# ---------------------------------------------------------------- feed e corridas

@router.get("/feed")
def feed(antes: str | None = None, ctx: social.Ctx = Depends(get_ctx)):
    return social.feed(ctx, social.depois_de(ctx, antes))


@router.get("/corridas/{run_id}")
def corrida(run_id: str, ctx: social.Ctx = Depends(get_ctx)):
    i = c.uid(run_id)
    r = social.corrida(ctx, i) if i else None
    if r is None:
        raise HTTPException(404, "Treino não encontrado")
    return r


def _resumo(ctx: social.Ctx, run_id: uuid.UUID) -> dict:
    return s.resumo_interacoes(ctx.conn, ctx.eu, [run_id])[run_id]


@router.post("/corridas/{run_id}/curtida")
def curtir(run_id: str, ctx: social.Ctx = Depends(get_ctx)):
    r = _corrida(ctx, run_id)
    s.curtir(ctx.conn, ctx.eu, r["id"])
    return _resumo(ctx, r["id"])


@router.delete("/corridas/{run_id}/curtida")
def descurtir(run_id: str, ctx: social.Ctx = Depends(get_ctx)):
    r = _corrida(ctx, run_id)
    s.descurtir(ctx.conn, ctx.eu, r["id"])
    return _resumo(ctx, r["id"])


@router.post("/corridas/{run_id}/comentarios", status_code=201)
def comentar(run_id: str, dados: ComentarioIn, ctx: social.Ctx = Depends(get_ctx)):
    r = _corrida(ctx, run_id)
    x = s.comentar(ctx.conn, ctx.eu, r["id"], dados.texto)
    return social.comentario(ctx, x, s.perfil_publico(ctx.conn, ctx.eu), r["user_id"])


@router.delete("/comentarios/{comment_id}", status_code=204)
def apagar_comentario(comment_id: str, ctx: social.Ctx = Depends(get_ctx)):
    i = c.uid(comment_id)
    x = s.obter_comentario(ctx.conn, i) if i else None
    # some também para quem não vê a corrida: 404 em vez de 403, para não revelar que existe
    if x is None or s.corrida_visivel(ctx.conn, ctx.eu, x["run_id"]) is None:
        raise HTTPException(404, "Comentário não encontrado")
    if ctx.eu not in (x["user_id"], x["dono_corrida"]):
        raise HTTPException(403, "Só quem escreveu ou o dono do treino apagam o comentário")
    s.apagar_comentario(ctx.conn, x["id"])


# ---------------------------------------------------------------- pessoas

@router.get("/pessoas")
def buscar(q: str = Query("", max_length=60), ctx: social.Ctx = Depends(get_ctx)):
    return social.busca(ctx, q)


@router.get("/pessoas/{handle}")
def pessoa(handle: str, ctx: social.Ctx = Depends(get_ctx)):
    return social.perfil_de(ctx, _alvo(ctx, handle))


@router.post("/pessoas/{handle}/seguir")
def seguir(handle: str, ctx: social.Ctx = Depends(get_ctx)):
    alvo = _alvo(ctx, handle)
    if alvo["user_id"] == ctx.eu:
        raise HTTPException(422, "Você não pode seguir a si mesmo")
    return {"relacao": s.seguir(ctx.conn, ctx.eu, alvo["user_id"])}


@router.delete("/pessoas/{handle}/seguir")
def deixar_de_seguir(handle: str, ctx: social.Ctx = Depends(get_ctx)):
    s.deixar_de_seguir(ctx.conn, ctx.eu, _alvo(ctx, handle)["user_id"])
    return {"relacao": None}


@router.post("/seguidores/{handle}/aceitar")
def aceitar(handle: str, ctx: social.Ctx = Depends(get_ctx)):
    if not s.aceitar(ctx.conn, ctx.eu, _alvo(ctx, handle)["user_id"]):
        raise HTTPException(404, "Pedido não encontrado")
    return {"ok": True}


@router.delete("/seguidores/{handle}", status_code=204)
def remover_seguidor(handle: str, ctx: social.Ctx = Depends(get_ctx)):
    """Recusa um pedido ou tira alguém dos seus seguidores."""
    s.deixar_de_seguir(ctx.conn, _alvo(ctx, handle)["user_id"], ctx.eu)


# ---------------------------------------------------------------- notificações e perfil

@router.get("/notificacoes")
def notificacoes(ctx: social.Ctx = Depends(get_ctx)):
    return social.notificacoes(ctx)


@router.post("/notificacoes/vistas", status_code=204)
def marcar_vistas(ctx: social.Ctx = Depends(get_ctx)):
    s.marcar_vistas(ctx.conn, ctx.eu)


@router.patch("/perfil")
def atualizar_perfil(dados: PerfilPublicoPatch, ctx: social.Ctx = Depends(get_ctx)):
    campos = dados.model_dump(exclude_unset=True)
    for k in ("handle", "default_visibility", "approve_followers", "hide_route_ends"):
        if campos.get(k, 0) is None:
            del campos[k]  # estes não ficam vazios
    try:
        p = s.atualizar_perfil_publico(ctx.conn, ctx.eu, campos)
    except s.HandleEmUso as e:
        raise HTTPException(409, str(e)) from None
    # Quem deixa de aprovar seguidores aceita os pedidos que estavam esperando
    if campos.get("approve_followers") is False:
        for ped in s.pedidos(ctx.conn, ctx.eu):
            s.aceitar(ctx.conn, ctx.eu, ped["follower_id"])
    return social.pessoa(p) | {k: p[k] for k in ("display_name", "bio", "city", "default_visibility",
                                                 "approve_followers", "hide_route_ends")}
