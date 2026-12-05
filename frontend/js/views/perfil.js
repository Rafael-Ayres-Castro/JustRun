// Perfil (#/perfil): quem você é para os outros, totais, sequência de semanas, desafio do mês,
// conquistas, tênis, privacidade e dados de treino. Também leva ao Garmin e ao "Sair".
import { api } from "../api.js";
import { icons } from "../icons.js";
import { VIS, avatar } from "../social.js";
import { abrirFolha, interruptor, ligarSegmentado, segmentado, toast } from "../ui.js";
import { MESES, dataLocal, esc, horas, lerNumero, num, plural } from "../util.js";

// Desenhos das medalhas (24×24, traço branco sobre o círculo azul)
const DESENHO = {
  passo: '<path d="M8 5.5v13l11-6.5z"/>',
  dist: '<path d="M6 21V4M6 4h11l-2 4 2 4H6"/>',
  raio: '<path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z"/>',
  soma: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  calendario: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  contagem: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
  chama: '<path d="M12 21a6.5 6.5 0 0 0 6.5-6.5c0-4.5-3.5-6-4-10.5-2.5 1.5-4 4-4 6.5-1-.5-1.8-1.5-2-2.5-1.8 1.6-3 4-3 6.5A6.5 6.5 0 0 0 12 21z"/>',
};
const desenho = (ic, tam) =>
  `<svg width="${tam}" height="${tam}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DESENHO[ic] ?? DESENHO.dist}</svg>`;

// 1293.8 → "1.294"
const milhar = (v) => Math.round(v).toLocaleString("pt-BR");

const dataCurta = (iso) => {
  const d = dataLocal(iso);
  return `${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`;
};

// Medalha pequena (usada também no perfil de outra pessoa): só as ganhas
export const medalhaMini = (m, i = 0) => `
  <span class="medalha ganha" style="--d:${i * 40}ms" title="${esc(m.titulo)}">
    <span class="medalha-disco">${desenho(m.icone, 22)}</span>
    <span class="medalha-nome">${esc(m.titulo)}</span>
  </span>`;

export async function perfil(root, ctx) {
  const d = await api("/api/telas/perfil", { signal: ctx.signal });
  const p = d.pessoa;

  root.innerHTML = `
    <main class="screen sem-tabs">
      <nav class="nav-bar rise" style="--i:0">
        <button type="button" class="round-btn press" data-voltar aria-label="Voltar">${icons.back({ size: 22 })}</button>
        <span class="nav-titulo">Perfil</span>
        <button type="button" class="round-btn press" data-editar aria-label="Editar perfil">${icons.pencil({ size: 19 })}</button>
      </nav>
      <section class="perfil-hero rise" style="--i:1">
        ${avatar(p, 76)}
        <div class="stack" style="gap:2px;align-items:center">
          <h1 class="perfil-nome">${esc(p.nome)}</h1>
          <span class="muted" style="font-size:14px">@${esc(p.handle)}${p.city ? ` · ${esc(p.city)}` : ""}</span>
        </div>
        ${p.bio ? `<p class="perfil-bio">${esc(p.bio)}</p>` : ""}
        <div class="contagens">
          <span><b class="num">${d.seguidores}</b> ${plural(d.seguidores, "seguidor", "seguidores")}</span>
          <span><b class="num">${d.seguindo}</b> seguindo</span>
          ${d.pedidos ? `<a href="#/notificacoes" class="link-btn press" style="min-height:0"><b class="num">${d.pedidos}</b>&nbsp;${plural(d.pedidos, "pedido", "pedidos")}</a>` : ""}
        </div>
      </section>
      ${totais(d)}
      ${sequencia(d.sequencia)}
      ${desafio(d.desafio)}
      ${conquistas(d.medalhas)}
      <section class="card rise" style="--i:6" aria-label="Tênis" data-tenis>${tenis(d.tenis)}</section>
      ${privacidade(d.publico)}
      ${dadosTreino(d.privado)}
      <section class="card card-lista rise" style="--i:9">
        <a href="#/garmin" class="lista-link press">${icons.watch({ size: 22 })}<span>Garmin</span>${icons.next({ size: 18 })}</a>
        ${ctx.auth?.mode === "supabase" ? `<button type="button" class="lista-link perigo press" data-sair>${icons.arrow({ size: 20 })}<span>Sair da conta</span><span class="muted ellipsis" style="font-size:13px">${esc(ctx.me?.email ?? "")}</span></button>` : ""}
      </section>
    </main>`;

  const $ = (s) => root.querySelector(s);
  $("[data-voltar]").addEventListener("click", () => ctx.voltar("#/hoje"));
  $("[data-editar]").addEventListener("click", () => editarPerfil(d.publico, ctx));
  $("[data-sair]")?.addEventListener("click", () => ctx.auth.signOut());

  root.querySelector("[data-medalhas]").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-medalha]");
    if (b) detalheMedalha(d.medalhas.find((m) => m.id === b.dataset.medalha));
  });

  ligarTenis(root, d.tenis);
  ligarPrivacidade(root, d.publico);
  ligarDadosTreino(root, d.privado, ctx);
}

// ---------------------------------------------------------------- números

function totais(d) {
  const t = d.totais;
  return `
    <section class="card rise" style="--i:2;gap:16px" aria-label="Totais">
      <div class="row-between" style="align-items:baseline"><h2>Desde o começo</h2>
        ${t.desde ? `<span class="muted" style="font-size:12px">${esc(MESES[t.desde.getMonth()])} de ${t.desde.getFullYear()}</span>` : ""}</div>
      <div class="stats stats-3">
        <div class="stat"><span class="num stat-v">${milhar(t.km)}</span><span class="stat-l">km</span></div>
        <div class="stat"><span class="num stat-v">${t.corridas}</span><span class="stat-l">${plural(t.corridas, "treino", "treinos")}</span></div>
        <div class="stat"><span class="num stat-v">${horas(t.duration_s)}</span><span class="stat-l">correndo</span></div>
      </div>
      <span class="muted" style="font-size:13px">Em ${d.ano.ano}: <b class="num" style="color:var(--text)">${milhar(d.ano.km)} km</b> em ${d.ano.corridas} ${plural(d.ano.corridas, "treino", "treinos")}</span>
    </section>`;
}

function sequencia(s) {
  const n = s.semanas;
  const msg = s.em_risco ? "Corra até domingo para manter a sequência."
    : n ? (s.recorde > n ? `Seu recorde é de ${s.recorde} semanas.` : "É o seu recorde.") : "Corra esta semana para começar uma sequência.";
  return `
    <section class="card rise" style="--i:3" aria-label="Sequência de semanas">
      <div class="row" style="gap:14px">
        <span class="seq-ic${n ? "" : " off"}" aria-hidden="true">${icons.flame({ size: 26, width: 2 })}</span>
        <div class="stack" style="gap:1px">
          <span class="row" style="gap:6px;align-items:baseline"><span class="num" style="font-size:30px;font-weight:700;line-height:1">${n}</span>
            <span style="font-weight:700">${plural(n, "semana seguida", "semanas seguidas")}</span></span>
          <span class="muted" style="font-size:13px">${msg}</span>
        </div>
      </div>
      <div class="seq-semanas" role="img" aria-label="Últimas 8 semanas: ${s.ultimas.filter(Boolean).length} com corrida">
        ${s.ultimas.map((ok, i) => `<span class="seq-dot${ok ? " on" : ""}${i === 7 ? " atual" : ""}" style="animation-delay:${200 + i * 40}ms"></span>`).join("")}
      </div>
    </section>`;
}

function desafio(dz) {
  return `
    <section class="card rise" style="--i:4" aria-label="Desafio do mês">
      <div class="row-between">
        <span class="eyebrow">Desafio do mês</span>
        <span class="muted" style="font-size:12px">${dz.batido ? "Batido" : dz.dias_restantes ? `${dz.dias_restantes} ${plural(dz.dias_restantes, "dia", "dias")}` : "Último dia"}</span>
      </div>
      <div class="row-between" style="align-items:flex-end">
        <span style="font-size:20px;font-weight:700;letter-spacing:-0.02em">${esc(dz.titulo)}</span>
        <span class="num" style="font-weight:700">${num(dz.km)} <span class="muted" style="font-weight:600">/ ${dz.meta_km} km</span></span>
      </div>
      <div class="progress" role="progressbar" aria-label="Progresso do desafio" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(dz.progresso * 100)}">
        <div class="fill${dz.batido ? " ok" : ""}" style="width:${(dz.progresso * 100).toFixed(1)}%"></div>
      </div>
      <span class="muted" style="font-size:12px">A meta é 10% acima da sua média dos últimos 3 meses.</span>
    </section>`;
}

// ---------------------------------------------------------------- conquistas

function conquistas(ms) {
  const ganhas = ms.filter((m) => m.obtida_em).length;
  return `
    <section class="card rise" style="--i:5;gap:14px" aria-label="Conquistas">
      <div class="row-between" style="align-items:baseline"><h2>Conquistas</h2><span class="muted" style="font-size:12px">${ganhas} de ${ms.length}</span></div>
      <div class="medalhas" data-medalhas>
        ${ms.map((m, i) => `
          <button type="button" class="medalha press${m.obtida_em ? " ganha" : ""}" data-medalha="${esc(m.id)}" style="--d:${200 + Math.min(i, 12) * 30}ms"
            aria-label="${esc(m.titulo)}: ${m.obtida_em ? "conquistada" : esc(m.falta ?? "ainda não")}">
            <span class="medalha-disco" style="--p:${m.progresso}">${desenho(m.icone, 22)}</span>
            <span class="medalha-nome">${esc(m.titulo)}</span>
          </button>`).join("")}
      </div>
    </section>`;
}

function detalheMedalha(m) {
  if (!m) return;
  const f = abrirFolha({
    rotulo: m.titulo,
    html: `
      <span class="medalha medalha-grande${m.obtida_em ? " ganha" : ""}"><span class="medalha-disco" style="--p:${m.progresso}">${desenho(m.icone, 36)}</span></span>
      <h2>${esc(m.titulo)}</h2>
      <p>${esc(m.descricao)}</p>
      ${m.obtida_em
        ? `<span class="badge">Conquistada em ${esc(dataCurta(m.obtida_em))}</span>`
        : `<div class="progress" style="width:100%" aria-hidden="true"><div class="fill" style="width:${(m.progresso * 100).toFixed(1)}%"></div></div>
           <p style="font-size:13px">${esc(m.falta ?? "")}</p>`}
      <button type="button" class="btn press" data-ok autofocus>Fechar</button>`,
  });
  f.el.querySelector("[data-ok]").addEventListener("click", () => f.fechar());
}

// ---------------------------------------------------------------- tênis

function tenis(lista) {
  const ativos = lista.filter((t) => !t.retired);
  const aposentados = lista.filter((t) => t.retired);
  const linha = (t) => {
    const f = Math.min(1, t.km / t.limit_km);
    const alerta = !t.retired && f >= 0.85;
    return `
      <button type="button" class="tenis-row press" data-tenis-id="${esc(t.id)}" aria-label="${esc(t.name)}: ${Math.round(t.km)} de ${Math.round(t.limit_km)} km${t.retired ? ", aposentado" : ""}">
        <span class="shoe-ic" aria-hidden="true">${icons.shoe({ size: 22 })}</span>
        <span class="stack" style="gap:6px;flex:1;min-width:0">
          <span class="row-between"><b class="ellipsis">${esc(t.name)}</b>
            <span class="num muted" style="font-size:13px">${Math.round(t.km)} / ${Math.round(t.limit_km)} km</span></span>
          <span class="progress" style="height:6px" aria-hidden="true"><span class="fill${alerta ? " alerta" : ""}" style="width:${(f * 100).toFixed(1)}%"></span></span>
          ${alerta ? '<span class="tenis-aviso">Perto do fim da vida útil</span>' : ""}
        </span>
      </button>`;
  };
  return `
    <div class="row-between"><h2>Tênis</h2><button type="button" class="link-btn press" data-novo-tenis>${icons.plus({ size: 18 })}Adicionar</button></div>
    ${ativos.length ? `<div class="stack">${ativos.map(linha).join("")}</div>` : '<p class="muted" style="margin:0;font-size:14px">Cadastre seus tênis para acompanhar quantos km cada um já rodou.</p>'}
    ${aposentados.length ? `<details class="aposentados"><summary>${aposentados.length} ${plural(aposentados.length, "aposentado", "aposentados")}</summary><div class="stack">${aposentados.map(linha).join("")}</div></details>` : ""}`;
}

function ligarTenis(root, inicial) {
  const card = root.querySelector("[data-tenis]");
  let lista = inicial;
  const recarregar = async () => {
    lista = await api("/api/shoes");
    card.innerHTML = tenis(lista);
  };
  card.addEventListener("click", (ev) => {
    if (ev.target.closest("[data-novo-tenis]")) return formTenis(null, recarregar);
    const b = ev.target.closest("[data-tenis-id]");
    const t = b && lista.find((x) => String(x.id) === b.dataset.tenisId);
    if (t) formTenis(t, recarregar);
  });
}

function formTenis(t, depois) {
  const f = abrirFolha({
    rotulo: t ? "Editar tênis" : "Novo tênis",
    html: `
      <h2>${t ? "Editar tênis" : "Novo tênis"}</h2>
      <form class="sheet-form" novalidate>
        <label class="field">Nome<input name="name" maxlength="80" required value="${esc(t?.name ?? "")}" placeholder="Ex.: Tênis de ritmo" autocomplete="off"></label>
        <div class="grid-2">
          <label class="field">Km que já tinha<input name="initial_km" inputmode="decimal" value="${t ? num(t.initial_km, 0) : "0"}"></label>
          <label class="field">Vida útil (km)<input name="limit_km" inputmode="decimal" value="${t ? num(t.limit_km, 0) : "700"}"></label>
        </div>
        <p class="form-error" data-erro role="alert" hidden></p>
        <button type="submit" class="btn press">Salvar</button>
        ${t ? `<button type="button" class="btn-link press" data-aposentar>${t.retired ? "Voltar a usar" : "Aposentar"}</button>
               <button type="button" class="btn-ghost-danger press" data-apagar>Apagar tênis</button>` : ""}
      </form>`,
  });
  const form = f.el.querySelector("form");
  const erro = f.el.querySelector("[data-erro]");
  const falhar = (msg) => { erro.textContent = msg; erro.hidden = false; };
  const enviar = async (corpo, metodo = t ? "PATCH" : "POST") => {
    try {
      await api(t ? `/api/shoes/${t.id}` : "/api/shoes", { method: metodo, body: corpo });
      f.fechar();
      await depois();
      return true;
    } catch (e) {
      falhar(e.message);
      return false;
    }
  };
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const name = form.elements.name.value.trim();
    const inicial = lerNumero(form.elements.initial_km.value) ?? 0;
    const limite = lerNumero(form.elements.limit_km.value);
    if (!name) return falhar("Dê um nome ao tênis.");
    if (!limite || limite <= 0) return falhar("Informe a vida útil em km.");
    enviar({ name, initial_km: inicial, limit_km: limite });
  });
  f.el.querySelector("[data-aposentar]")?.addEventListener("click", async () => {
    if (await enviar({ retired: !t.retired })) toast(t.retired ? "Tênis de volta à ativa." : "Tênis aposentado.");
  });
  f.el.querySelector("[data-apagar]")?.addEventListener("click", async () => {
    try {
      await api(`/api/shoes/${t.id}`, { method: "DELETE" });
      f.fechar();
      await depois();
      toast("Tênis apagado. Os treinos continuam.");
    } catch (e) {
      falhar(e.message);
    }
  });
}

// ---------------------------------------------------------------- privacidade

function privacidade(pub) {
  const opcoes = ["public", "followers", "private"].map((v) => ({ valor: v, texto: VIS[v].texto }));
  return `
    <section class="card rise" style="--i:7;gap:6px" aria-label="Privacidade">
      <h2>Privacidade</h2>
      <div class="stack" style="gap:8px;padding:8px 0 10px">
        <span style="font-size:14px;font-weight:600">Quem vê seus treinos novos</span>
        ${segmentado({ rotulo: "Quem vê seus treinos", opcoes, atual: pub.default_visibility })}
        <span class="muted" style="font-size:12px" data-vis-dica>${dicaVis(pub.default_visibility)}</span>
      </div>
      <div class="opt-row"><div class="stack" style="flex:1"><span style="font-weight:600">Aprovar seguidores</span>
        <span class="muted" style="font-size:12px">Quem quiser seguir você manda um pedido</span></div>
        ${interruptor({ rotulo: "Aprovar seguidores", ligado: pub.approve_followers, chave: "approve_followers" })}</div>
      <div class="opt-row"><div class="stack" style="flex:1"><span style="font-weight:600">Esconder início e fim</span>
        <span class="muted" style="font-size:12px">Os outros não veem os primeiros e os últimos 200 m do percurso</span></div>
        ${interruptor({ rotulo: "Esconder início e fim do percurso", ligado: pub.hide_route_ends, chave: "hide_route_ends" })}</div>
    </section>`;
}

const dicaVis = (v) => ({
  public: "Qualquer pessoa do app vê seus treinos, mesmo sem seguir você.",
  followers: "Só quem segue você vê seus treinos.",
  private: "Ninguém além de você vê seus treinos.",
}[v]);

function ligarPrivacidade(root, pub) {
  const salvar = async (campos, desfazer) => {
    try {
      await api("/api/social/perfil", { method: "PATCH", body: campos });
    } catch {
      desfazer();
      toast("Não foi possível salvar. Tente de novo.");
    }
  };
  const seg = root.querySelector("[aria-label='Privacidade'] .seg");
  ligarSegmentado(seg, (v) => {
    const antes = pub.default_visibility;
    pub.default_visibility = v;
    root.querySelector("[data-vis-dica]").textContent = dicaVis(v);
    salvar({ default_visibility: v }, () => { pub.default_visibility = antes; });
  });
  root.querySelectorAll("[aria-label='Privacidade'] [role=switch]").forEach((sw) => sw.addEventListener("click", () => {
    const ligado = sw.getAttribute("aria-checked") !== "true";
    sw.setAttribute("aria-checked", String(ligado));
    salvar({ [sw.dataset.chave]: ligado }, () => sw.setAttribute("aria-checked", String(!ligado)));
    if (sw.dataset.chave === "approve_followers" && !ligado) toast("Pedidos que estavam esperando foram aceitos.");
  }));
}

// ---------------------------------------------------------------- dados de treino

function dadosTreino(pv) {
  return `
    <section class="card card-lista rise" style="--i:8" aria-label="Dados de treino">
      <h2 style="padding:4px 0 6px">Dados de treino</h2>
      <button type="button" class="lista-link press" data-dado="max_hr">${icons.heart({ size: 20 })}<span>FC máxima</span>
        <span class="num muted">${pv.max_hr ? `${pv.max_hr} bpm` : "Definir"}</span>${icons.next({ size: 18 })}</button>
      <button type="button" class="lista-link press" data-dado="meta">${icons.calendar({ size: 20 })}<span>Meta semanal</span>
        <span class="num muted">${pv.meta_semanal_km ? `${num(pv.meta_semanal_km, 0)} km` : "Definir"}</span>${icons.next({ size: 18 })}</button>
    </section>`;
}

function ligarDadosTreino(root, pv, ctx) {
  root.querySelector("[aria-label='Dados de treino']").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-dado]");
    if (!b) return;
    const fc = b.dataset.dado === "max_hr";
    const f = abrirFolha({
      rotulo: fc ? "FC máxima" : "Meta semanal",
      html: `
        <h2>${fc ? "FC máxima" : "Meta semanal"}</h2>
        <p>${fc ? "Define as zonas de frequência dos seus treinos." : "Os km que você quer correr por semana. Aparece em Hoje."}</p>
        <form class="sheet-form" novalidate>
          <label class="field">${fc ? "Batimentos por minuto" : "Km por semana"}
            <input name="v" inputmode="${fc ? "numeric" : "decimal"}" value="${fc ? pv.max_hr ?? "" : pv.meta_semanal_km ? num(pv.meta_semanal_km, 0) : ""}" autofocus></label>
          <p class="form-error" data-erro role="alert" hidden></p>
          <button type="submit" class="btn press">Salvar</button>
        </form>`,
    });
    const form = f.el.querySelector("form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = lerNumero(form.elements.v.value);
      const erro = form.querySelector("[data-erro]");
      const ok = fc ? v && v >= 100 && v <= 240 : v && v > 0 && v <= 500;
      if (!ok) {
        erro.textContent = fc ? "Use um valor entre 100 e 240 bpm." : "Use um valor entre 1 e 500 km.";
        erro.hidden = false;
        return;
      }
      try {
        if (fc) await api("/api/me", { method: "PATCH", body: { max_hr: Math.round(v) } });
        else if (pv.meta_semanal_id) await api(`/api/goals/${pv.meta_semanal_id}`, { method: "PATCH", body: { weekly_km: v } });
        else await api("/api/me", { method: "PATCH", body: { weekly_goal_km: v } });
        f.fechar();
        ctx.recarregar();
      } catch (er) {
        erro.textContent = er.message;
        erro.hidden = false;
      }
    });
  });
}

// ---------------------------------------------------------------- editar perfil

function editarPerfil(pub, ctx) {
  const f = abrirFolha({
    rotulo: "Editar perfil",
    html: `
      <h2>Editar perfil</h2>
      <form class="sheet-form" novalidate>
        <label class="field">Nome<input name="display_name" maxlength="60" value="${esc(pub.display_name ?? "")}" autocomplete="name"></label>
        <label class="field">Seu @<span class="campo-arroba"><span aria-hidden="true">@</span><input name="handle" maxlength="24" value="${esc(pub.handle)}"
          autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="username" aria-describedby="dica-arroba"></span></label>
        <span class="muted" id="dica-arroba" style="font-size:12px;margin-top:-6px">Letras sem acento, números, ponto ou _</span>
        <label class="field">Cidade<input name="city" maxlength="60" value="${esc(pub.city ?? "")}" autocomplete="address-level2"></label>
        <label class="field">Sobre você<textarea name="bio" maxlength="160" rows="3">${esc(pub.bio ?? "")}</textarea></label>
        <p class="form-error" data-erro role="alert" hidden></p>
        <button type="submit" class="btn press">Salvar</button>
      </form>`,
  });
  const form = f.el.querySelector("form");
  const erro = form.querySelector("[data-erro]");
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const v = (n) => form.elements[n].value.trim();
    const handle = v("handle").toLowerCase().replace(/^@/, "");
    if (!/^[a-z0-9_.]{3,24}$/.test(handle)) {
      erro.textContent = "O @ precisa ter de 3 a 24 caracteres: letras sem acento, números, ponto ou _.";
      erro.hidden = false;
      form.elements.handle.setAttribute("aria-invalid", "true");
      form.elements.handle.focus();
      return;
    }
    const botao = form.querySelector("[type=submit]");
    botao.disabled = true;
    try {
      await api("/api/social/perfil", { method: "PATCH", body: { handle, display_name: v("display_name"), city: v("city"), bio: v("bio") } });
      await ctx.atualizarMe();
      f.fechar();
      ctx.recarregar();
    } catch (e) {
      erro.textContent = e.status === 409 ? "Este @ já é de outra pessoa." : e.message;
      erro.hidden = false;
      botao.disabled = false;
    }
  });
}
