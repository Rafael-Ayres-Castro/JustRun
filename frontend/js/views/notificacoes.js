// Notificações (#/notificacoes): pedidos para seguir (aceitar/recusar), curtidas, comentários
// e novos seguidores. Abrir a tela marca tudo como visto.
import { api } from "../api.js";
import { icons } from "../icons.js";
import { avatar, botaoSeguir, ligarSeguir } from "../social.js";
import { toast } from "../ui.js";
import { esc, haQuanto } from "../util.js";

export async function notificacoes(root, ctx) {
  const d = await api("/api/social/notificacoes", { signal: ctx.signal });

  root.innerHTML = `
    <main class="screen sem-tabs">
      <nav class="nav-bar rise" style="--i:0">
        <button type="button" class="round-btn press" data-voltar aria-label="Voltar">${icons.back({ size: 22 })}</button>
        <span class="nav-titulo">Notificações</span>
        <span></span>
      </nav>
      ${d.pedidos.length ? `
        <div class="list-head rise" style="--i:1"><h2>Pedidos para seguir você</h2></div>
        <section class="card list-card rise" style="--i:1" data-pedidos><ul class="pessoas">${d.pedidos.map(pedido).join("")}</ul></section>` : ""}
      ${d.itens.length
        ? `<section class="card list-card rise" style="--i:2"><ul class="notifs">${d.itens.map(item).join("")}</ul></section>`
        : `<section class="card rise" style="--i:2;align-items:center;text-align:center">
            <span class="vazio-ic" aria-hidden="true">${icons.bell({ size: 26 })}</span>
            <h2>Nada por aqui ainda</h2>
            <p class="muted" style="margin:0">Curtidas, comentários e novos seguidores aparecem aqui.</p>
          </section>`}
    </main>`;

  root.querySelector("[data-voltar]").addEventListener("click", () => ctx.voltar("#/amigos"));
  ligarSeguir(root);

  root.querySelector("[data-pedidos]")?.addEventListener("click", async (ev) => {
    const b = ev.target.closest("[data-aceitar], [data-recusar]");
    if (!b) return;
    const li = b.closest("li");
    const handle = li.dataset.handle;
    const aceitar = b.hasAttribute("data-aceitar");
    li.querySelectorAll("button").forEach((x) => { x.disabled = true; });
    try {
      await api(aceitar ? `/api/social/seguidores/${encodeURIComponent(handle)}/aceitar` : `/api/social/seguidores/${encodeURIComponent(handle)}`,
        { method: aceitar ? "POST" : "DELETE" });
      li.dataset.saindo = "";
      setTimeout(() => {
        const ul = li.parentElement;
        li.remove();
        if (!ul.children.length) {
          const sec = ul.closest("section");
          sec.previousElementSibling?.remove(); // o título "Pedidos para seguir você"
          sec.remove();
        }
      }, 160);
      toast(aceitar ? `${li.dataset.nome} agora segue você.` : "Pedido recusado.");
    } catch {
      li.querySelectorAll("button").forEach((x) => { x.disabled = false; });
      toast("Não foi possível agora. Tente de novo.");
    }
  });

  // Marca como visto depois de mostrar: as novas ainda aparecem destacadas nesta visita
  if (d.itens.some((x) => x.nova) || d.pedidos.length) api("/api/social/notificacoes/vistas", { method: "POST" }).catch(() => {});
}

const pedido = (p) => `
  <li class="pessoa-row" data-handle="${esc(p.handle)}" data-nome="${esc(p.nome.split(" ")[0])}">
    <a href="#/pessoa/${encodeURIComponent(p.handle)}" class="pessoa-link press">
      ${avatar(p, 44)}
      <span class="stack" style="gap:1px;min-width:0"><b class="ellipsis">${esc(p.nome)}</b>
        <span class="muted ellipsis" style="font-size:13px">@${esc(p.handle)} · ${esc(haQuanto(p.created_at))}</span></span>
    </a>
    <div class="row" style="gap:6px">
      <button type="button" class="seguir press" data-aceitar aria-label="Aceitar ${esc(p.nome)}">Aceitar</button>
      <button type="button" class="sq-btn press" data-recusar aria-label="Recusar ${esc(p.nome)}">${icons.close({ size: 16 })}</button>
    </div>
  </li>`;

function item(n) {
  const nome = `<b>${esc(n.quem.nome)}</b>`;
  const treino = n.titulo ? ` <span class="forte">${esc(n.titulo)}</span>` : "";
  const texto = {
    curtida: `${nome} curtiu seu treino${treino}`,
    comentario: `${nome} comentou em${treino}: “${esc(n.texto)}”`,
    seguiu: `${nome} começou a seguir você`,
  }[n.tipo];
  const destino = n.run_id ? `#/treino/${esc(n.run_id)}` : `#/pessoa/${encodeURIComponent(n.quem.handle)}`;
  const icone = { curtida: icons.heart({ size: 12, width: 2.4 }), comentario: icons.comment({ size: 12, width: 2.4 }), seguiu: icons.userPlus({ size: 12, width: 2.4 }) }[n.tipo];
  return `
    <li class="notif${n.nova ? " nova" : ""}">
      <a href="${destino}" class="notif-link press">
        <span class="notif-av">${avatar(n.quem, 40)}<span class="notif-tipo" data-tipo="${n.tipo}" aria-hidden="true">${icone}</span></span>
        <span class="stack" style="gap:2px;min-width:0;flex:1">
          <span class="notif-txt">${texto}</span>
          <span class="muted" style="font-size:12px">${esc(haQuanto(n.created_at))}${n.nova ? '<span class="sr-only"> · nova</span>' : ""}</span>
        </span>
      </a>
      ${n.tipo === "seguiu" && !n.relacao ? botaoSeguir({ ...n.quem, relacao: n.relacao, me_segue: true }) : ""}
    </li>`;
}
