"""O que as telas sociais recebem: feed, corrida de outra pessoa, perfil, ranking e notificações.

As consultas ficam em repo/social.py (com a regra de visibilidade). Aqui só se monta o JSON e
se protege o que é sensível: quem não é o dono não vê FC, anotações nem o começo e o fim do
percurso (se o dono pediu para esconder, o que vem ligado por padrão).
"""

import uuid
from dataclasses import dataclass, field
from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy.engine import Connection

from app.calc import agregados as ag
from app.calc import conquistas as cq
from app.calc import geo
from app.repo import runs as runs_repo
from app.repo import social as s
from app.telas import TIPOS

POR_PAGINA = 15
CORES = 6  # paleta dos avatares no frontend (js/social.js)


@dataclass
class Ctx:
    conn: Connection
    eu: uuid.UUID
    tz: ZoneInfo
    agora: datetime = field(init=False)
    hoje: date = field(init=False)

    def __post_init__(self):
        self.agora = datetime.now(self.tz)
        self.hoje = self.agora.date()


# ---------------------------------------------------------------- pessoas

def iniciais(nome: str) -> str:
    partes = [p for p in nome.replace(".", " ").replace("_", " ").split() if p]
    if not partes:
        return "?"
    if len(partes) == 1:
        return partes[0][:2].upper()
    return (partes[0][0] + partes[-1][0]).upper()


def pessoa(p: dict) -> dict:
    nome = p.get("display_name") or p["handle"]
    return {"id": p["user_id"], "handle": p["handle"], "nome": nome, "iniciais": iniciais(nome),
            "cor": p["user_id"].int % CORES}


def _pessoas(ctx: Ctx, ids) -> dict[uuid.UUID, dict]:
    ids = set(ids)
    perfis = s.por_ids(ctx.conn, ids)
    for i in ids - perfis.keys():  # quem nunca abriu o feed ganha o perfil público agora
        perfis[i] = s.perfil_publico(ctx.conn, i)
    return perfis


def _com_relacao(ctx: Ctx, perfis: list[dict]) -> list[dict]:
    rel = s.relacoes(ctx.conn, ctx.eu, [p["user_id"] for p in perfis])
    return [pessoa(p) | {"city": p["city"], "relacao": rel[p["user_id"]]["sigo"],
                         "me_segue": rel[p["user_id"]]["me_segue"]} for p in perfis]


# ---------------------------------------------------------------- corridas

def _percurso(r: dict, dono: dict, ctx: Ctx, tolerancia_m: float | None) -> str | None:
    poly = r.get("route_polyline")
    if not poly:
        return None
    pts = geo.decode_polyline(poly)
    if r["user_id"] != ctx.eu and dono["hide_route_ends"]:
        pts = geo.aparar_pontas(pts)
        if pts is None:
            return None
    if tolerancia_m:
        pts = geo.simplificar(pts, tolerancia_m)
    return geo.encode_polyline(pts)


def item(ctx: Ctx, r: dict, dono: dict, inter: dict, tolerancia_m: float | None = 8) -> dict:
    meu = r["user_id"] == ctx.eu
    return {
        "id": r["id"], "autor": pessoa(dono), "minha": meu,
        "title": r["title"] or TIPOS[r["run_type"]], "run_type": r["run_type"], "tipo_rotulo": TIPOS[r["run_type"]],
        "started_at": r["started_at"], "distance_m": r["distance_m"], "duration_s": r["duration_s"],
        "avg_pace_s_per_km": r["avg_pace_s_per_km"], "elevation_gain_m": r["elevation_gain_m"],
        # FC é dado de saúde: só o dono vê
        "avg_hr": r["avg_hr"] if meu else None,
        "visibilidade": r["vis_efetiva"], "visibilidade_propria": r["visibility"] if meu else None,
        "percurso": _percurso(r, dono, ctx, tolerancia_m),
        **inter,
    }


def feed(ctx: Ctx, antes: datetime | None) -> dict:
    autores = [ctx.eu, *s.seguindo(ctx.conn, ctx.eu)]
    rs = s.corridas_visiveis(ctx.conn, ctx.eu, autores=autores, antes=antes, limite=POR_PAGINA + 1)
    mais = len(rs) > POR_PAGINA
    rs = rs[:POR_PAGINA]
    perfis = _pessoas(ctx, [r["user_id"] for r in rs] + [ctx.eu])
    inter = s.resumo_interacoes(ctx.conn, ctx.eu, [r["id"] for r in rs])
    out = {
        "itens": [item(ctx, r, perfis[r["user_id"]], inter[r["id"]]) for r in rs],
        "proximo": rs[-1]["started_at"] if mais else None,
    }
    if antes is None:  # primeira página: o cabeçalho da tela vem junto
        cont = s.contagens(ctx.conn, ctx.eu)
        out |= {"eu": pessoa(perfis[ctx.eu]), "seguindo": cont["seguindo"], "pedidos": cont["pedidos"],
                "notificacoes_novas": notificacoes_novas(ctx), "ranking": ranking(ctx),
                "sugestoes": _com_relacao(ctx, list(_pessoas(ctx, s.sugestoes(ctx.conn, ctx.eu, 5)).values()))
                if cont["seguindo"] < 3 else []}
    return out


def corrida(ctx: Ctx, run_id: uuid.UUID) -> dict | None:
    r = s.corrida_visivel(ctx.conn, ctx.eu, run_id)
    if r is None:
        return None
    curtiram = s.quem_curtiu(ctx.conn, r["id"])
    coms = s.listar_comentarios(ctx.conn, r["id"])
    perfis = _pessoas(ctx, [r["user_id"], *curtiram, *(x["user_id"] for x in coms)])
    inter = s.resumo_interacoes(ctx.conn, ctx.eu, [r["id"]])[r["id"]]
    # parciais: só o ritmo de cada km (sem FC para quem não é o dono)
    meu = r["user_id"] == ctx.eu
    splits = [{"split_index": p["split_index"], "distance_m": p["distance_m"], "duration_s": p["duration_s"],
               "avg_hr": p["avg_hr"] if meu else None}
              for p in runs_repo.parciais(ctx.conn, r["user_id"], [r["id"]])[r["id"]]]
    return item(ctx, r, perfis[r["user_id"]], inter, tolerancia_m=None) | {
        "splits": splits,
        # quem curtiu, com você primeiro ("Você e Ana curtiram")
        "curtiram": sorted(({**pessoa(perfis[u]), "eu": u == ctx.eu} for u in curtiram), key=lambda p: not p["eu"]),
        "comentarios": [comentario(ctx, x, perfis[x["user_id"]], r["user_id"]) for x in coms],
    }


def comentario(ctx: Ctx, x: dict, autor: dict, dono_corrida: uuid.UUID) -> dict:
    return {"id": x["id"], "autor": pessoa(autor), "texto": x["body"], "created_at": x["created_at"],
            "pode_apagar": x["user_id"] == ctx.eu or dono_corrida == ctx.eu}


# ---------------------------------------------------------------- ranking da semana

def ranking(ctx: Ctx) -> dict:
    """Km da semana entre você e quem você segue, só com as corridas que você pode ver."""
    seg = ag.inicio_semana(ctx.hoje)
    pessoas_ids = [ctx.eu, *s.seguindo(ctx.conn, ctx.eu)]
    rs = s.corridas_visiveis(ctx.conn, ctx.eu, autores=pessoas_ids, desde=ag.meia_noite(seg, ctx.tz),
                             com_percurso=False)
    km: dict[uuid.UUID, float] = {i: 0.0 for i in pessoas_ids}
    n: dict[uuid.UUID, int] = {i: 0 for i in pessoas_ids}
    for r in rs:
        km[r["user_id"]] += r["distance_m"] / 1000
        n[r["user_id"]] += 1
    perfis = _pessoas(ctx, pessoas_ids)
    ordem = sorted(pessoas_ids, key=lambda i: (-km[i], i != ctx.eu))
    return {
        "inicio": seg, "dias_restantes": 6 - ctx.hoje.weekday(),
        "itens": [pessoa(perfis[i]) | {"km": km[i], "corridas": n[i], "eu": i == ctx.eu, "posicao": k + 1}
                  for k, i in enumerate(ordem)],
    }


# ---------------------------------------------------------------- perfil de uma pessoa

def perfil_de(ctx: Ctx, alvo: dict) -> dict:
    uid = alvo["user_id"]
    rel = s.relacoes(ctx.conn, ctx.eu, [uid])[uid]
    cont = s.contagens(ctx.conn, uid)
    vis = s.corridas_visiveis(ctx.conn, ctx.eu, autores=[uid], com_percurso=False)
    recentes = s.corridas_visiveis(ctx.conn, ctx.eu, autores=[uid], limite=10)
    inter = s.resumo_interacoes(ctx.conn, ctx.eu, [r["id"] for r in recentes])

    inicio_mes = ctx.hoje.replace(day=1)
    do_mes = [r for r in vis if ag.dia_local(r["started_at"], ctx.tz) >= inicio_mes]
    do_ano = [r for r in vis if ag.dia_local(r["started_at"], ctx.tz).year == ctx.hoje.year]
    medalhas = [m for m in cq.medalhas(vis, ctx.tz, ctx.hoje) if m["obtida_em"]]
    return {
        "pessoa": pessoa(alvo) | {"bio": alvo["bio"], "city": alvo["city"]},
        "eu": uid == ctx.eu, "relacao": rel["sigo"], "me_segue": rel["me_segue"],
        "aprova_seguidores": alvo["approve_followers"],
        "seguidores": cont["seguidores"], "seguindo": cont["seguindo"],
        "visiveis": len(vis),
        "mes": {"km": sum(r["distance_m"] for r in do_mes) / 1000, "corridas": len(do_mes)},
        "ano": {"km": sum(r["distance_m"] for r in do_ano) / 1000, "corridas": len(do_ano)},
        "sequencia": cq.sequencia(vis, ctx.tz, ctx.hoje)["semanas"] if vis else 0,
        "medalhas": [{k: m[k] for k in ("id", "titulo", "icone", "obtida_em")} for m in medalhas[:8]],
        "corridas": [item(ctx, r, alvo, inter[r["id"]]) for r in recentes],
    }


# ---------------------------------------------------------------- notificações

def notificacoes_novas(ctx: Ctx) -> int:
    vistas = s.vistas_em(ctx.conn, ctx.eu)
    return sum(1 for n in s.notificacoes(ctx.conn, ctx.eu, limite=50) if vistas is None or n["created_at"] > vistas)


def notificacoes(ctx: Ctx) -> dict:
    vistas = s.vistas_em(ctx.conn, ctx.eu)
    ns = s.notificacoes(ctx.conn, ctx.eu)
    perfis = _pessoas(ctx, [n["quem"] for n in ns])
    pedidos = s.pedidos(ctx.conn, ctx.eu)
    perfis_ped = _pessoas(ctx, [p["follower_id"] for p in pedidos])
    rel = s.relacoes(ctx.conn, ctx.eu, perfis.keys())
    itens = []
    for n in ns:
        if n["tipo"] == "pedido":
            continue  # os pedidos têm a lista própria, com Aceitar e Recusar
        titulo = n["titulo"]
        itens.append({
            "tipo": n["tipo"], "quem": pessoa(perfis[n["quem"]]), "run_id": n["run_id"],
            "titulo": TIPOS.get(titulo, titulo) if titulo else None, "texto": n["texto"],
            "created_at": n["created_at"], "nova": vistas is None or n["created_at"] > vistas,
            "relacao": rel[n["quem"]]["sigo"],
        })
    return {
        "itens": itens,
        "pedidos": [pessoa(perfis_ped[p["follower_id"]]) | {"created_at": p["created_at"]} for p in pedidos],
    }


def busca(ctx: Ctx, termo: str) -> dict:
    if termo.strip():
        return {"termo": termo, "pessoas": _com_relacao(ctx, s.buscar(ctx.conn, termo, ctx.eu)), "sugestoes": []}
    sug = list(_pessoas(ctx, s.sugestoes(ctx.conn, ctx.eu, 10)).values())
    return {"termo": "", "pessoas": [], "sugestoes": _com_relacao(ctx, sug)}


# ---------------------------------------------------------------- minha tela de perfil

def meu_perfil(ctx: Ctx, privado: dict, tenis: list[dict], meta_semanal_km: float | None,
               meta_semanal_id: uuid.UUID | None = None) -> dict:
    """A tela Perfil: totais, sequência, conquistas, desafio, tênis e ajustes."""
    pub = s.perfil_publico(ctx.conn, ctx.eu)
    todas = runs_repo.listar(ctx.conn, ctx.eu)
    cont = s.contagens(ctx.conn, ctx.eu)
    do_ano = [r for r in todas if ag.dia_local(r["started_at"], ctx.tz).year == ctx.hoje.year]
    tot, ano = ag.totais(todas), ag.totais(do_ano)
    return {
        "pessoa": pessoa(pub) | {"bio": pub["bio"], "city": pub["city"]},
        "publico": {k: pub[k] for k in ("handle", "display_name", "bio", "city", "default_visibility",
                                        "approve_followers", "hide_route_ends")},
        "privado": {k: privado.get(k) for k in ("max_hr", "resting_hr", "birth_year", "weekly_goal_km")}
        | {"meta_semanal_km": meta_semanal_km, "meta_semanal_id": meta_semanal_id},
        "seguidores": cont["seguidores"], "seguindo": cont["seguindo"], "pedidos": cont["pedidos"],
        "totais": {"km": tot["distance_m"] / 1000, "corridas": tot["treinos"], "duration_s": tot["duration_s"],
                   "desde": min((r["started_at"] for r in todas), default=None)},
        "ano": {"km": ano["distance_m"] / 1000, "corridas": ano["treinos"], "duration_s": ano["duration_s"],
                "ano": ctx.hoje.year},
        "sequencia": cq.sequencia(todas, ctx.tz, ctx.hoje),
        "medalhas": cq.medalhas(todas, ctx.tz, ctx.hoje),
        "desafio": cq.desafio_do_mes(todas, ctx.tz, ctx.hoje),
        "tenis": [{k: t[k] for k in ("id", "name", "km", "limit_km", "retired")} for t in tenis],
    }


def depois_de(ctx: Ctx, cursor: str | None) -> datetime | None:
    if not cursor:
        return None
    try:
        d = datetime.fromisoformat(cursor.replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=ctx.tz)

