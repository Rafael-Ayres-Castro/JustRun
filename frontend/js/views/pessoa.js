// Perfil de outra pessoa (#/pessoa/:handle): quem é, números do mês e do ano, sequência,
// conquistas e os treinos que você pode ver. O seu próprio perfil abre em #/perfil.
import { ApiError, api } from "../api.js";
import { icons } from "../icons.js";
import { avatar, botaoSeguir, cardCorrida, desenharRotas, ligarCurtidas, ligarSeguir } from "../social.js";
import { esc, num, plural } from "../util.js";
import { medalhaMini } from "./perfil.js";
import { naoEncontrado } from "./partes.js";

export async function pessoa(root, ctx, [handle]) {
  let d;
  try {
    d = await api(`/api/social/pessoas/${encodeURIComponent(handle)}`, { signal: ctx.signal });
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
    root.innerHTML = naoEncontrado("Não achamos ninguém com esse @.", "#/amigos");
    return;
  }
  if (d.eu) return ctx.trocar("#/perfil");
  const p = d.pessoa;
  const fechado = !d.visiveis && d.relacao !== "accepted";

  root.innerHTML = `
    <main class="screen sem-tabs">
      <nav class="nav-bar rise" style="--i:0">
        <button type="button" class="round-btn press" data-voltar aria-label="Voltar">${icons.back({ size: 22 })}</button>
        <span class="nav-titulo">@${esc(p.handle)}</span>
        <span></span>
      </nav>
      <section class="perfil-hero rise" style="--i:1">
        ${avatar(p, 76)}
        <div class="stack" style="gap:2px;align-items:center">
          <h1 class="perfil-nome">${esc(p.nome)}</h1>
          <span class="muted" style="font-size:14px">@${esc(p.handle)}${p.city ? ` · ${esc(p.city)}` : ""}</span>
        </div>
        ${p.bio ? `<p class="perfil-bio">${esc(p.bio)}</p>` : ""}
        <div class="contagens" role="list">
          <span role="listitem"><b class="num">${d.seguidores}</b> ${plural(d.seguidores, "seguidor", "seguidores")}</span>
          <span role="listitem"><b class="num">${d.seguindo}</b> seguindo</span>
          ${d.visiveis ? `<span role="listitem"><b class="num">${d.visiveis}</b> ${plural(d.visiveis, "treino", "treinos")}</span>` : ""}
        </div>
        <div class="row" style="gap:8px;justify-content:center">
          ${botaoSeguir({ handle: p.handle, nome: p.nome, relacao: d.relacao, me_segue: d.me_segue }, { grande: true })}
        </div>
        ${d.me_segue ? '<span class="badge">Segue você</span>' : ""}
      </section>
      ${fechado ? trancado(d) : aberto(d)}
    </main>`;

  root.querySelector("[data-voltar]").addEventListener("click", () => ctx.voltar("#/amigos"));
  ligarCurtidas(root);
  // Ao seguir uma conta aberta, os treinos passam a aparecer: remonta a tela
  ligarSeguir(root, (_h, relacao) => { if (relacao === "accepted" && fechado) ctx.recarregar(); });
  desenharRotas(root, 2);
}

function trancado(d) {
  return `
    <section class="card rise" style="--i:2;align-items:center;text-align:center">
      <span class="vazio-ic" aria-hidden="true">${icons.lock({ size: 26 })}</span>
      <h2>Os treinos são só para seguidores</h2>
      <p class="muted" style="margin:0">${d.relacao === "pending"
        ? "Seu pedido foi enviado. Quando for aceito, os treinos aparecem aqui."
        : d.aprova_seguidores ? "Peça para seguir. Os treinos aparecem quando o pedido for aceito." : "Siga para ver os treinos."}</p>
    </section>`;
}

function aberto(d) {
  return `
    <section class="grid-2 rise" style="--i:2" aria-label="Números">
      <div class="mini-card"><span class="mini-l">Este mês</span><span class="num mini-v">${num(d.mes.km)} km</span>
        <span class="muted" style="font-size:12px">${d.mes.corridas} ${plural(d.mes.corridas, "treino", "treinos")}</span></div>
      <div class="mini-card"><span class="mini-l">Sequência</span>
        <span class="row" style="gap:6px;align-items:baseline"><span class="num mini-v">${d.sequencia}</span><span class="muted" style="font-size:13px">${plural(d.sequencia, "semana", "semanas")}</span></span>
        <span class="muted" style="font-size:12px">${num(d.ano.km, 0)} km no ano</span></div>
    </section>
    ${d.medalhas.length ? `
      <section class="card rise" style="--i:3;gap:12px" aria-label="Conquistas">
        <h2>Conquistas</h2>
        <div class="medalhas-linha">${d.medalhas.map((m, i) => medalhaMini(m, i)).join("")}</div>
      </section>` : ""}
    ${d.corridas.length ? `<div class="list-head rise" style="--i:4"><h2>Treinos recentes</h2></div>
      <div class="stack" style="gap:14px">${d.corridas.map((it, i) => cardCorrida(it, i + 4)).join("")}</div>`
      : `<p class="placeholder rise" style="--i:4;text-align:center">Nenhum treino visível ainda.</p>`}`;
}
