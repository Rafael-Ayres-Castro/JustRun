// Peças das telas sociais: avatar, card de corrida do feed, curtir, seguir, comentários.
import { api } from "./api.js";
import { desenharTraco, reduzMovimento } from "./anim.js";
import { icons } from "./icons.js";
import { decode, svgPathRet } from "./polyline.js";
import { toast } from "./ui.js";
import { DIAS_CURTOS, diaMes, duracao, esc, haQuanto, hora, km, mesmoDia, plural, ritmo, somaDias } from "./util.js";

// ---------------------------------------------------------------- pessoas

// Mesma conta do backend (uuid.int % 6): a cor de cada pessoa é sempre a mesma
export function corDe(id) {
  try {
    return Number(BigInt(`0x${String(id).replace(/-/g, "")}`) % 6n);
  } catch {
    return 0;
  }
}

export function iniciais(nome) {
  const p = String(nome ?? "").replace(/[._]/g, " ").trim().split(/\s+/).filter(Boolean);
  if (!p.length) return "?";
  return (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p.at(-1)[0]).toUpperCase();
}

// Círculo com as iniciais. Decorativo: o nome sempre aparece ao lado ou no rótulo do link.
export const avatar = (p, tam = 40) =>
  `<span class="av" style="--s:${tam}px" data-cor="${p.cor ?? corDe(p.id)}" aria-hidden="true">${esc(p.iniciais ?? iniciais(p.nome))}</span>`;

export const linkPessoa = (p, minha = false) => (minha ? "#/perfil" : `#/pessoa/${encodeURIComponent(p.handle)}`);

export const VIS = {
  public: { texto: "Público", curto: "Todos", icone: icons.globe },
  followers: { texto: "Seguidores", curto: "Seguidores", icone: icons.users },
  private: { texto: "Só eu", curto: "Só eu", icone: icons.lock },
};

// "Hoje, 06:12", "Ontem, 18:40", "Qua, 3 dez"
export function quando(d) {
  const agora = new Date();
  if (mesmoDia(d, agora)) return `Hoje, ${hora(d)}`;
  if (mesmoDia(d, somaDias(agora, -1))) return `Ontem, ${hora(d)}`;
  return `${DIAS_CURTOS[d.getDay()]}, ${diaMes(d)}`;
}

// ---------------------------------------------------------------- card de corrida

const LARG = 320, ALT = 128;

export function cardCorrida(it, i = 0) {
  const destino = it.minha ? `#/treino/${esc(it.id)}` : `#/atividade/${esc(it.id)}`;
  const pts = it.percurso ? decode(it.percurso) : null;
  const vis = VIS[it.visibilidade];
  return `
    <article class="card feed-card rise" style="--i:${Math.min(i, 6)}" aria-label="${esc(`${it.autor.nome}: ${it.title}`)}">
      <a href="${linkPessoa(it.autor, it.minha)}" class="fc-autor press">
        ${avatar(it.autor, 40)}
        <span class="stack" style="gap:1px;min-width:0">
          <b class="fc-nome">${esc(it.minha ? "Você" : it.autor.nome)}</b>
          <span class="fc-meta">${esc(quando(it.started_at))} · ${esc(it.tipo_rotulo)}${it.minha && vis ? ` · <span class="fc-vis">${vis.icone({ size: 13, width: 2 })}${vis.curto}</span>` : ""}</span>
        </span>
      </a>
      <a href="${destino}" class="fc-corpo press">
        <span class="fc-titulo">${esc(it.title)}</span>
        <span class="fc-stats">
          <span><b class="num">${km(it.distance_m)}</b> km</span>
          <span><b class="num">${duracao(it.duration_s)}</b> tempo</span>
          <span><b class="num">${it.avg_pace_s_per_km ? ritmo(it.avg_pace_s_per_km) : "—"}</b> /km</span>
        </span>
        ${pts && pts.length > 1 ? `<svg class="fc-mapa" viewBox="0 0 ${LARG} ${ALT}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          <path d="${svgPathRet(pts, LARG, ALT, 14)}" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
          <path class="fc-rota" d="${svgPathRet(pts, LARG, ALT, 14)}" fill="none" stroke="#2563EB" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>` : ""}
      </a>
      <div class="fc-acoes">
        ${botaoCurtir(it)}
        <a href="${destino}${it.minha ? "" : "?comentar"}" class="acao press" aria-label="${it.comentarios ? `${it.comentarios} ${plural(it.comentarios, "comentário", "comentários")}. Comentar` : "Comentar"}">
          ${icons.comment({ size: 20 })}<span class="num">${it.comentarios || ""}</span></a>
      </div>
    </article>`;
}

// Desenha as rotas dos primeiros cards (o .route do design); os de baixo já aparecem prontos
export function desenharRotas(root, max = 3) {
  [...root.querySelectorAll(".fc-rota")].slice(0, max).forEach((p, i) => desenharTraco(p, { duracao: 900, atraso: 150 + i * 60 }));
}

// ---------------------------------------------------------------- curtir

const rotuloCurtir = (n, curti) => `${curti ? "Descurtir" : "Curtir"}${n ? ` · ${n} ${plural(n, "curtida", "curtidas")}` : ""}`;

export const botaoCurtir = (it) => `
  <button type="button" class="acao acao-curtir press" data-curtir="${esc(it.id)}" aria-pressed="${it.curti}"
    aria-label="${rotuloCurtir(it.curtidas, it.curti)}">${icons.heart({ size: 20 })}<span class="num swap" data-n>${it.curtidas || ""}</span></button>`;

// Um ouvinte para a tela toda. A mudança aparece na hora (otimista) e volta atrás se a API falhar.
export function ligarCurtidas(root, aoMudar) {
  root.addEventListener("click", async (ev) => {
    const b = ev.target.closest("[data-curtir]");
    if (!b || b.dataset.ocupado) return;
    const id = b.dataset.curtir;
    const curti = b.getAttribute("aria-pressed") !== "true";
    const nEl = b.querySelector("[data-n]");
    const antes = Number(nEl.textContent || 0);
    const mostrar = (n, c) => {
      b.setAttribute("aria-pressed", String(c));
      b.setAttribute("aria-label", rotuloCurtir(n, c));
      trocarNumero(nEl, n || "");
    };
    mostrar(antes + (curti ? 1 : -1), curti);
    if (curti) pulsar(b.querySelector("svg"));
    b.dataset.ocupado = "";
    try {
      const r = await api(`/api/social/corridas/${encodeURIComponent(id)}/curtida`, { method: curti ? "POST" : "DELETE" });
      mostrar(r.curtidas, r.curti);
      aoMudar?.(id, r);
    } catch {
      mostrar(antes, !curti);
      toast("Não foi possível curtir agora.");
    } finally {
      delete b.dataset.ocupado;
    }
  });
}

// O coração cresce de 0.85 a 1 (ease-out, rápido): confirma o toque sem chamar atenção demais
function pulsar(el) {
  if (!el?.animate || reduzMovimento()) return;
  el.animate([{ transform: "scale(0.8)" }, { transform: "scale(1)" }], { duration: 260, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
}

// Troca de número com o cruzamento rápido do .swap (desfoque de 2 px)
export function trocarNumero(el, valor) {
  const txt = String(valor);
  if (el.textContent === txt) return;
  el.dataset.trocando = "";
  setTimeout(() => {
    el.textContent = txt;
    delete el.dataset.trocando;
  }, 120);
}

// ---------------------------------------------------------------- seguir

const ROTULO_SEGUIR = { accepted: "Seguindo", pending: "Pedido enviado" };

export const botaoSeguir = (p, { grande = false } = {}) => `
  <button type="button" class="seguir press${grande ? " seguir-lg" : ""}" data-seguir="${esc(p.handle)}" data-relacao="${p.relacao ?? ""}" data-nome="${esc(p.nome)}"
    aria-label="${esc(rotuloSeguir(p.relacao, p.nome))}"><span class="swap" data-rot>${p.relacao ? ROTULO_SEGUIR[p.relacao] : p.me_segue ? "Seguir de volta" : "Seguir"}</span></button>`;

function rotuloSeguir(relacao, nome) {
  if (relacao === "accepted") return `Seguindo ${nome}. Toque para deixar de seguir`;
  if (relacao === "pending") return `Pedido enviado para ${nome}. Toque para cancelar`;
  return `Seguir ${nome}`;
}

export function ligarSeguir(root, aoMudar) {
  root.addEventListener("click", async (ev) => {
    const b = ev.target.closest("[data-seguir]");
    if (!b || b.dataset.ocupado) return;
    const handle = b.dataset.seguir;
    const atual = b.dataset.relacao || null;
    b.dataset.ocupado = "";
    try {
      const r = await api(`/api/social/pessoas/${encodeURIComponent(handle)}/seguir`, { method: atual ? "DELETE" : "POST" });
      b.dataset.relacao = r.relacao ?? "";
      const rot = b.querySelector("[data-rot]");
      b.setAttribute("aria-label", rotuloSeguir(r.relacao, b.dataset.nome));
      trocarTextoSwap(rot, r.relacao ? ROTULO_SEGUIR[r.relacao] : "Seguir");
      if (r.relacao === "pending") toast("Pedido enviado. A pessoa precisa aceitar.");
      aoMudar?.(handle, r.relacao);
    } catch {
      toast("Não foi possível agora. Tente de novo.");
    } finally {
      delete b.dataset.ocupado;
    }
  });
}

function trocarTextoSwap(el, texto) {
  if (el.textContent === texto) return;
  el.dataset.trocando = "";
  setTimeout(() => {
    el.textContent = texto;
    delete el.dataset.trocando;
  }, 120);
}

// ---------------------------------------------------------------- curtidas e comentários de um treino

export function secaoSocial(d, { focar = false } = {}) {
  const quem = d.curtiram.slice(0, 6);
  return `
    <section class="card" aria-label="Curtidas e comentários" data-social>
      <div class="row-between">
        <h2>Curtidas e comentários</h2>
        ${d.minha ? "" : botaoCurtir(d)}
      </div>
      <div class="curtiram" data-curtiram>${d.curtiram.length
        ? `<span class="av-pilha" aria-hidden="true">${quem.map((p) => avatar(p, 28)).join("")}</span>
           <span class="muted" style="font-size:13px">${esc(nomesCurtiram(d.curtiram))}</span>`
        : `<span class="muted" style="font-size:13px">${d.minha ? "Ninguém curtiu ainda." : "Seja o primeiro a curtir."}</span>`}</div>
      <ul class="coms" data-coms>${d.comentarios.map(comentario).join("")}</ul>
      <form class="com-form" data-comentar>
        <label class="sr-only" for="com-txt">Escreva um comentário</label>
        <input id="com-txt" name="texto" maxlength="500" autocomplete="off" enterkeyhint="send" placeholder="Escreva um comentário"${focar ? " autofocus" : ""}>
        <button type="submit" class="com-enviar press" aria-label="Enviar comentário" disabled>${icons.send({ size: 18 })}</button>
      </form>
    </section>`;
}

function nomesCurtiram(lista) {
  const nomes = lista.slice(0, 2).map((p) => (p.eu ? "Você" : p.nome.split(" ")[0]));
  const outros = lista.length - nomes.length;
  if (!outros) return `${nomes.join(" e ")} curti${lista.length > 1 ? "ram" : "u"}`;
  return `${nomes.join(", ")} e mais ${outros} curtiram`;
}

const comentario = (c) => `
  <li class="com" data-com="${esc(c.id)}">
    <a href="#/pessoa/${encodeURIComponent(c.autor.handle)}" class="press" aria-label="${esc(c.autor.nome)}">${avatar(c.autor, 32)}</a>
    <div class="com-corpo">
      <div class="row" style="gap:6px"><b>${esc(c.autor.nome)}</b><span class="muted">${esc(haQuanto(c.created_at))}</span></div>
      <p>${esc(c.texto)}</p>
    </div>
    ${c.pode_apagar ? `<button type="button" class="com-apagar press" data-apagar="${esc(c.id)}" aria-label="Apagar comentário">${icons.trash({ size: 16 })}</button>` : ""}
  </li>`;

export function ligarSecaoSocial(root, runId) {
  const sec = root.querySelector("[data-social]");
  if (!sec) return;
  const form = sec.querySelector("[data-comentar]");
  const input = form.elements.texto;
  const enviar = form.querySelector("button");
  const lista = sec.querySelector("[data-coms]");
  input.addEventListener("input", () => { enviar.disabled = !input.value.trim(); });
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const texto = input.value.trim();
    if (!texto) return;
    enviar.disabled = true;
    input.disabled = true;
    try {
      const c = await api(`/api/social/corridas/${encodeURIComponent(runId)}/comentarios`, { method: "POST", body: { texto } });
      lista.insertAdjacentHTML("beforeend", comentario(c));
      lista.lastElementChild.classList.add("rise");
      input.value = "";
    } catch (e) {
      toast(e.message || "Não foi possível comentar.");
    } finally {
      input.disabled = false;
      enviar.disabled = !input.value.trim();
      input.focus();
    }
  });
  lista.addEventListener("click", async (ev) => {
    const b = ev.target.closest("[data-apagar]");
    if (!b) return;
    const li = b.closest("[data-com]");
    li.dataset.saindo = "";
    try {
      await api(`/api/social/comentarios/${encodeURIComponent(b.dataset.apagar)}`, { method: "DELETE" });
      setTimeout(() => li.remove(), reduzMovimento() ? 0 : 160);
      toast("Comentário apagado.");
    } catch {
      delete li.dataset.saindo;
      toast("Não foi possível apagar.");
    }
  });
}

// Linha de pessoa (busca, sugestões, seguidores)
export const linhaPessoa = (p) => `
  <li class="pessoa-row">
    <a href="#/pessoa/${encodeURIComponent(p.handle)}" class="pessoa-link press">
      ${avatar(p, 44)}
      <span class="stack" style="gap:1px;min-width:0">
        <b class="ellipsis">${esc(p.nome)}</b>
        <span class="muted ellipsis" style="font-size:13px">@${esc(p.handle)}${p.city ? ` · ${esc(p.city)}` : ""}${p.me_segue ? " · segue você" : ""}</span>
      </span>
    </a>
    ${botaoSeguir(p)}
  </li>`;
