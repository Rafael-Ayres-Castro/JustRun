// Metas (#/metas): metas de evolução com progresso, histórico e quando você chega lá.
// Tipos: tempo de prova, volume semanal, ritmo médio e longão. Uma ativa por tipo.
import { api } from "../api.js";
import { desenharTraco } from "../anim.js";
import { caminho, escala, limitesRitmo, tetoKm } from "../graficos.js";
import { icons } from "../icons.js";
import { abrirFolha, toast } from "../ui.js";
import { MESES, MESES_CURTOS, dataLocal, diaMes, duracao, esc, isoDia, lerDuracao, lerNumero, lerRitmo, num, ritmo, ritmoCampo } from "../util.js";

export const NOMES_META = {
  race_time: "Tempo de prova", weekly_distance: "Volume semanal", pace: "Ritmo médio", long_run: "Longão",
};
const PROVAS = [
  { m: 5000, t: "5 km" }, { m: 10000, t: "10 km" }, { m: 21097.5, t: "Meia" }, { m: 42195, t: "Maratona" },
];

// Valor de uma meta no formato do tipo
export function valorMeta(kind, v) {
  if (v == null) return "—";
  if (kind === "race_time") return duracao(v);
  if (kind === "pace") return `${ritmo(v)}/km`;
  if (kind === "weekly_distance") return `${num(v)} km`;
  return `${num(v)} km`;
}

const mesAno = (d) => `${MESES[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ` de ${d.getFullYear()}` : ""}`;

// Uma frase sobre onde a meta está e para onde vai
export function frase(g) {
  const prev = g.previsto_em ? dataLocal(g.previsto_em) : null;
  const prazo = g.target_date ? dataLocal(g.target_date) : null;
  if (g.status === "batida") return g.achieved_at ? `Meta batida em ${diaMes(g.achieved_at)}.` : "Meta batida.";
  if (g.status === "sem_dados") return "Corra mais algumas vezes para medir.";
  if (g.status === "no_caminho") {
    return prev ? `No ritmo atual, você chega lá em ${mesAno(prev)}${prazo ? ", antes do prazo" : ""}.` : "No caminho.";
  }
  if (prev && prazo) return `No ritmo atual, chega lá em ${mesAno(prev)}, depois do prazo.`;
  if (prazo) return `No ritmo atual, não chega lá até ${mesAno(prazo)}.`;
  return "Sem tendência de melhora nas últimas semanas.";
}

const TOM = { batida: "ok", no_caminho: "", atencao: "alerta", sem_dados: "" };

export async function metas(root, ctx) {
  const d = await api("/api/telas/metas", { signal: ctx.signal });

  root.innerHTML = `
    <main class="screen sem-tabs">
      <nav class="nav-bar rise" style="--i:0">
        <button type="button" class="round-btn press" data-voltar aria-label="Voltar">${icons.back({ size: 22 })}</button>
        <h1 class="nav-titulo" style="margin:0">Metas de evolução</h1>
        <button type="button" class="round-btn press" data-nova aria-label="Nova meta">${icons.plus({ size: 22 })}</button>
      </nav>
      ${d.ativas.length ? d.ativas.map((g, i) => cartao(g, i)).join("") : vazio()}
      ${d.anteriores.length ? anteriores(d.anteriores, d.ativas.length) : ""}
    </main>`;

  root.querySelector("[data-voltar]").addEventListener("click", () => ctx.voltar("#/evolucao"));
  const nova = () => folhaMeta({ d, aoFim: () => ctx.recarregar() });
  root.querySelector("[data-nova]").addEventListener("click", nova);
  root.querySelector("[data-criar]")?.addEventListener("click", nova);
  root.querySelectorAll("[data-meta]").forEach((b) => b.addEventListener("click", () =>
    folhaMeta({ d, meta: d.ativas.find((g) => g.id === b.dataset.meta), aoFim: () => ctx.recarregar() })));
  root.querySelectorAll("[data-anterior]").forEach((b) => b.addEventListener("click", () =>
    folhaAnterior(d.anteriores.find((g) => g.id === b.dataset.anterior), () => ctx.recarregar())));

  root.querySelectorAll("[data-linha]").forEach((p) => desenharTraco(p, { duracao: 900, atraso: 250 }));
}

function vazio() {
  return `
    <section class="card rise" style="--i:1;align-items:center;text-align:center">
      <span class="vazio-ic" aria-hidden="true">${icons.flag({ size: 26 })}</span>
      <h2>Que evolução você quer?</h2>
      <p class="muted" style="margin:0">Um tempo de prova, um volume por semana, um ritmo médio ou um longão. O app acompanha e diz quando você chega lá.</p>
      <button type="button" class="btn press" data-criar>Criar uma meta</button>
    </section>`;
}

// ---------------------------------------------------------------- cartão de cada meta

function desde(g) {
  if (g.atual == null || g.inicial == null) return "";
  const dif = g.atual - g.inicial;
  const menor = g.kind === "race_time" || g.kind === "pace";
  const melhor = menor ? dif < 0 : dif > 0;
  if (Math.abs(dif) < (g.kind === "race_time" ? 5 : g.kind === "pace" ? 2 : 0.3)) return "Igual a quando você criou a meta";
  const txt = g.kind === "race_time" ? duracao(Math.abs(dif)) : g.kind === "pace" ? `${Math.round(Math.abs(dif))} s/km` : `${num(Math.abs(dif))} km`;
  return `<span style="color:${melhor ? "var(--success-text)" : "var(--danger-text)"};font-weight:600">${dif < 0 ? "−" : "+"}${txt}</span> desde que você criou a meta`;
}

// O cartão todo é um botão (abre a edição): por dentro, só elementos inline (span, svg)
const inline = (html) => html.replace(/<div\b/g, "<span").replace(/<\/div>/g, "</span>");

function cartao(g, i) {
  const pct = Math.round(g.progresso * 100);
  const unidade = g.kind === "weekly_distance" ? " por semana" : "";
  return inline(`
    <button type="button" class="card meta-card press rise" style="--i:${i + 1}" data-meta="${esc(g.id)}">
      <div class="row-between">
        <span class="eyebrow">${esc(NOMES_META[g.kind])}</span>
        <span class="muted" style="font-size:12px">${g.target_date ? `até ${esc(diaMes(dataLocal(g.target_date)))}${dataLocal(g.target_date).getFullYear() !== new Date().getFullYear() ? ` ${dataLocal(g.target_date).getFullYear()}` : ""}` : "sem prazo"}</span>
      </div>
      <span class="meta-tit">${esc(g.title)}</span>
      <div class="row-between" style="align-items:flex-end">
        <div class="stack" style="gap:2px">
          <span class="num" style="font-size:30px;font-weight:700;line-height:1">${valorMeta(g.kind, g.atual)}</span>
          <span class="muted" style="font-size:12px">${g.kind === "race_time" ? (g.fonte === "garmin" ? "previsão do Garmin" : "previsão pelos treinos") : g.kind === "weekly_distance" ? "média das últimas 4 semanas" : g.kind === "pace" ? "últimos 28 dias, sem intervalados" : "mais longa em 28 dias"}</span>
        </div>
        <div class="stack" style="align-items:flex-end;gap:2px">
          <span class="num" style="font-size:17px;font-weight:700;color:var(--text-2)">${valorMeta(g.kind, g.alvo)}${unidade ? '<span style="font-size:12px;font-weight:600"> /sem</span>' : ""}</span>
          <span class="muted" style="font-size:12px">alvo</span>
        </div>
      </div>
      <div class="progress" role="progressbar" aria-label="Progresso" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
        <div class="fill${g.status === "batida" ? " ok" : ""}" style="width:${pct}%"></div>
      </div>
      ${grafico(g)}
      <span class="meta-frase" data-tom="${TOM[g.status]}">${esc(frase(g))}</span>
      ${desde(g) ? `<span class="muted" style="font-size:12px">${desde(g)}</span>` : ""}
      <span class="sr-only">Toque para editar.</span>
    </button>`);
}

// Mini gráfico: barras por semana (volume, longão) ou linha (ritmo por semana, prova por mês)
function grafico(g) {
  const W = 318, H = 84, base = H - 4, topo = 14;
  const alvoTxt = valorMeta(g.kind, g.alvo);
  if (g.kind === "weekly_distance" || g.kind === "long_run") {
    const vs = g.serie.map((v) => v ?? 0);
    const teto = tetoKm(Math.max(...vs, g.alvo));
    const y = escala([0, teto], [base, topo]);
    const n = vs.length, gap = 5, bw = (W - gap * (n - 1)) / n;
    const barras = vs.map((v, i) => {
      const h = Math.max(v ? 3 : 0, base - y(v));
      const atual = i === n - 1;
      return h ? `<rect class="g-bar" x="${(i * (bw + gap)).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="${atual ? "#BFD3FB" : v >= g.alvo ? "#2563EB" : "#7FA6F5"}" style="animation-delay:${i * 25}ms"/>` : "";
    }).join("");
    const semanas = g.semanas.map(dataLocal);
    return `
      <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Últimas 12 semanas: ${vs.map((v) => `${num(v)} km`).join(", ")}. Alvo ${alvoTxt}">
        ${barras}
        <path d="M0 ${y(g.alvo).toFixed(1)} L${W} ${y(g.alvo).toFixed(1)}" stroke="#F97316" stroke-width="1.5" stroke-dasharray="4 4"/>
        <text x="${W}" y="${(y(g.alvo) - 5).toFixed(1)}" text-anchor="end" class="chart-meta">${esc(alvoTxt)}</text>
      </svg>
      <div class="chart-x" aria-hidden="true"><span>${diaMes(semanas[0])}</span><span>${g.kind === "long_run" ? "maior corrida de cada semana" : "km por semana"}</span><span>esta semana</span></div>`;
  }

  // ritmo (12 semanas) ou prova (6 meses + projeção): menor é melhor, então fica em cima
  const prova = g.kind === "race_time";
  const hist = g.serie;
  const proj = prova ? g.projecao ?? [] : [];
  const todos = [...hist, ...proj, g.alvo].filter((v) => v != null);
  if (hist.filter((v) => v != null).length < 2) return "";
  let [lo, hi] = prova ? [Math.min(...todos) - 60, Math.max(...todos) + 60] : limitesRitmo(todos);
  const y = escala([lo, hi], [topo, base]);
  const n = hist.length + proj.length;
  const x = escala([0, n - 1], [6, W - 6]);
  const pts = hist.map((v, i) => (v == null ? null : [x(i), y(v)]));
  const ultimo = hist.findLastIndex((v) => v != null);
  const projPts = proj.length && ultimo === hist.length - 1 ? [pts[ultimo], ...proj.map((v, i) => [x(hist.length + i), y(v)])] : [];
  const rotulos = prova
    ? (() => { const m0 = dataLocal(g.meses[0]); const mes = (k) => MESES_CURTOS[new Date(m0.getFullYear(), m0.getMonth() + k, 1).getMonth()]; return [mes(0), "hoje", proj.length ? mes(n - 1) : ""]; })()
    : [diaMes(dataLocal(g.semanas[0])), "ritmo por semana", "esta semana"];
  return `
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${prova ? "Previsão mês a mês" : "Ritmo por semana"}; alvo ${esc(alvoTxt)}">
      <path d="M0 ${y(g.alvo).toFixed(1)} L${W} ${y(g.alvo).toFixed(1)}" stroke="#F97316" stroke-width="1.5" stroke-dasharray="4 4"/>
      <text x="${W}" y="${(y(g.alvo) + (y(g.alvo) < 30 ? 14 : -5)).toFixed(1)}" text-anchor="end" class="chart-meta">${esc(alvoTxt)}</text>
      <path data-linha d="${caminho(pts)}" fill="none" stroke="#2563EB" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      ${projPts.length ? `<path d="${caminho(projPts)}" fill="none" stroke="#94A3B8" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round"/>` : ""}
      ${ultimo >= 0 ? `<circle cx="${x(ultimo).toFixed(1)}" cy="${y(hist[ultimo]).toFixed(1)}" r="4.5" fill="#2563EB" stroke="#fff" stroke-width="2"/>` : ""}
    </svg>
    <div class="chart-x" aria-hidden="true">${rotulos.map((r) => `<span>${esc(r)}</span>`).join("")}</div>`;
}

function anteriores(lista, n) {
  return `
    <div class="list-head rise" style="--i:${n + 1}"><h2>Anteriores</h2></div>
    <section class="card card-lista rise" style="--i:${n + 1}">
      ${lista.map((g) => `
        <button type="button" class="lista-link press" data-anterior="${esc(g.id)}">
          <span class="meta-ic${g.achieved_at ? " ok" : ""}" aria-hidden="true">${g.achieved_at ? icons.check({ size: 14 }) : icons.flag({ size: 14 })}</span>
          <span class="stack" style="gap:1px;flex:1;min-width:0"><span class="ellipsis" style="font-weight:600">${esc(g.title)}</span>
            <span class="muted" style="font-size:12px">${g.achieved_at ? `Batida em ${esc(diaMes(g.achieved_at))} ${g.achieved_at.getFullYear()}` : "Arquivada sem bater"}</span></span>
          ${icons.next({ size: 18 })}
        </button>`).join("")}
    </section>`;
}

// ---------------------------------------------------------------- folhas

export function folhaMeta({ d, meta = null, aoFim }) {
  let kind = meta?.kind ?? "weekly_distance";
  let prova = meta?.race_distance_m ?? 10000;
  const a = d.atuais, s = d.sugestoes;
  const chaveProva = (m) => String(Math.trunc(m));

  const dica = {
    race_time: () => { const p = a.previsoes[chaveProva(prova)]; return p ? `Sua previsão de hoje: ${duracao(p)}.` : "Ainda sem treinos para prever esta distância."; },
    weekly_distance: () => (a.weekly_distance != null ? `Sua média: ${num(a.weekly_distance)} km por semana (últimas 4 semanas).` : ""),
    pace: () => (a.pace ? `Seu ritmo médio: ${ritmo(a.pace)}/km (28 dias, sem intervalados).` : ""),
    long_run: () => (a.long_run ? `Mais longa nos últimos 28 dias: ${num(a.long_run)} km.` : ""),
  };
  const tempoIni = meta?.target_time_s ? duracao(meta.target_time_s) : "";
  const hoje = isoDia(new Date());

  const f = abrirFolha({
    rotulo: meta ? "Editar meta" : "Nova meta",
    html: `
      <h2>${meta ? "Editar meta" : "Nova meta"}</h2>
      <form class="sheet-form folha-alta" novalidate>
        ${meta ? "" : `<fieldset class="pl-campo"><legend>O que você quer melhorar</legend>
          <div class="chips" data-tipos>${Object.entries(NOMES_META).map(([v, t]) => `<button type="button" class="chip press" data-v="${v}" aria-pressed="${v === kind}">${t}</button>`).join("")}</div>
        </fieldset>`}
        <div data-k="race_time" class="stack" style="gap:14px">
          <fieldset class="pl-campo"><legend>Distância</legend>
            <div class="chips" data-provas>${PROVAS.map((p) => `<button type="button" class="chip press" data-v="${p.m}" aria-pressed="${p.m === prova}">${p.t}</button>`).join("")}</div>
          </fieldset>
          <label class="field">Tempo alvo<input name="tempo" inputmode="numeric" value="${tempoIni}" placeholder="45:00 ou 1:40:00"></label>
        </div>
        <label class="field" data-k="weekly_distance">Km por semana<input name="semana" inputmode="decimal" value="${meta?.weekly_km ? num(meta.weekly_km, meta.weekly_km % 1 ? 1 : 0) : s.weekly_km}"></label>
        <label class="field" data-k="pace">Ritmo médio alvo (min/km)<input name="ritmo" inputmode="numeric" value="${ritmoCampo(meta?.target_pace_s ?? s.target_pace_s)}" placeholder="5:15"></label>
        <label class="field" data-k="long_run">Distância numa corrida (km)<input name="longao" inputmode="decimal" value="${meta?.race_distance_m && meta.kind === "long_run" ? num(meta.race_distance_m / 1000, 0) : s.long_run_km}"></label>
        <p class="muted meta-dica" data-dica></p>
        <label class="field">Prazo<input name="prazo" type="date" min="${hoje}" value="${meta?.target_date ?? ""}"></label>
        <p class="form-error" data-erro role="alert" hidden></p>
        <button type="submit" class="btn press">${meta ? "Salvar" : "Criar meta"}</button>
        ${meta ? '<button type="button" class="btn-ghost-danger press" data-arquivar>Arquivar meta</button>' : ""}
      </form>`,
  });

  const form = f.el.querySelector("form");
  const el = form.elements;
  const erro = form.querySelector("[data-erro]");
  const mostrar = () => {
    form.querySelectorAll("[data-k]").forEach((x) => { x.hidden = x.dataset.k !== kind; });
    form.querySelector("[data-dica]").textContent = dica[kind]();
  };
  mostrar();
  const marcar = (grupo, v) => { for (const c of grupo.children) c.setAttribute("aria-pressed", String(c.dataset.v === String(v))); };
  form.querySelector("[data-tipos]")?.addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b) return;
    marcar(b.parentElement, (kind = b.dataset.v));
    mostrar();
  });
  form.querySelector("[data-provas]").addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b) return;
    marcar(b.parentElement, (prova = Number(b.dataset.v)));
    mostrar();
  });

  const falhar = (msg, campo) => {
    erro.textContent = msg;
    erro.hidden = false;
    if (campo) { campo.setAttribute("aria-invalid", "true"); campo.focus(); }
  };

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    form.querySelectorAll("[aria-invalid]").forEach((x) => x.removeAttribute("aria-invalid"));
    const corpo = { target_date: el.prazo.value || null };
    if (kind === "race_time") {
      const t = lerDuracao(el.tempo.value.includes(":") ? el.tempo.value : `${el.tempo.value}:00`);
      if (!t || t < 600) return falhar("Escreva o tempo como 45:00 ou 1:40:00.", el.tempo);
      Object.assign(corpo, { race_distance_m: prova, target_time_s: t });
    } else if (kind === "weekly_distance") {
      const v = lerNumero(el.semana.value);
      if (!(v >= 1 && v <= 500)) return falhar("Use um valor entre 1 e 500 km.", el.semana);
      corpo.weekly_km = v;
    } else if (kind === "pace") {
      const v = lerRitmo(el.ritmo.value);
      if (!(v >= 120 && v <= 900)) return falhar("Escreva o ritmo como 5:15 (min:seg por km).", el.ritmo);
      corpo.target_pace_s = v;
    } else {
      const v = lerNumero(el.longao.value);
      if (!(v >= 1 && v <= 300)) return falhar("Use uma distância entre 1 e 300 km.", el.longao);
      corpo.race_distance_m = Math.round(v * 1000);
    }
    const botao = form.querySelector("[type=submit]");
    botao.disabled = true;
    try {
      if (meta) {
        // o título padrão acompanha o alvo novo; um título escrito à mão fica
        await api(`/api/goals/${meta.id}`, { method: "PATCH", body: corpo });
      } else {
        await api("/api/goals", { method: "POST", body: { kind, ...corpo } });
      }
      f.fechar();
      toast(meta ? "Meta atualizada." : "Meta criada.");
      aoFim();
    } catch (er) {
      botao.disabled = false;
      falhar(er.message);
    }
  });

  form.querySelector("[data-arquivar]")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      await api(`/api/goals/${meta.id}`, { method: "PATCH", body: { active: false } });
      f.fechar();
      toast("Meta arquivada.");
      aoFim();
    } catch (er) {
      b.disabled = false;
      falhar(er.message);
    }
  });
}

function folhaAnterior(g, aoFim) {
  const f = abrirFolha({
    rotulo: g.title,
    html: `
      <h2>${esc(g.title)}</h2>
      <p>${g.achieved_at ? `Batida em ${esc(diaMes(g.achieved_at))} de ${g.achieved_at.getFullYear()}.` : "Arquivada sem bater."} Reativar substitui a meta ativa do mesmo tipo.</p>
      <button type="button" class="btn press" data-reativar>Reativar meta</button>
      <button type="button" class="btn-ghost-danger press" data-apagar style="width:100%">Apagar do histórico</button>`,
  });
  const agir = (botao, req, msg) => botao.addEventListener("click", async () => {
    botao.disabled = true;
    try {
      await req();
      f.fechar();
      toast(msg);
      aoFim();
    } catch (e) {
      botao.disabled = false;
      toast(e.message);
    }
  });
  agir(f.el.querySelector("[data-reativar]"), () => api(`/api/goals/${g.id}`, { method: "PATCH", body: { active: true } }), "Meta reativada.");
  agir(f.el.querySelector("[data-apagar]"), () => api(`/api/goals/${g.id}`, { method: "DELETE" }), "Meta apagada.");
}
