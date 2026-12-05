// Evolução: previsão da meia, volume, ritmo, VO₂máx, status de treino e recordes (3M/6M/1A).
import { desenharTraco } from "../anim.js";
import * as mock from "../mock.js";
import { ligarSegmentado, segmentado } from "../ui.js";
import { MESES, MESES_CURTOS, diaMes, duracao, esc, num, ritmo } from "../util.js";

const PERIODOS = [{ valor: "3M", texto: "3M" }, { valor: "6M", texto: "6M" }, { valor: "1A", texto: "1A" }];
const estado = { periodo: "3M" };

export async function evolucao(root) {
  const d = await mock.evolucao(estado.periodo);
  root.innerHTML = `
    <main class="screen">
      <header class="screen-header rise" style="--i:0;align-items:center">
        <h1 class="screen-title">Evolução</h1>
        ${segmentado({ rotulo: "Período", opcoes: PERIODOS, atual: estado.periodo, cls: "seg-sm" })}
      </header>
      ${previsao(d.previsao)}
      <section class="card rise" style="--i:2" data-volume aria-label="Volume">${volume(d.volume)}</section>
      <section class="card rise" style="--i:3;gap:12px" data-ritmo aria-label="Ritmo médio">${cartaoRitmo(d.ritmo)}</section>
      ${saude(d.saude)}
      ${recordes(d.recordes)}
    </main>`;

  desenharTraco(root.querySelector("[data-linha]"), { duracao: 1200, atraso: 200 });

  let pedido = 0;
  ligarSegmentado(root.querySelector(".seg"), async (periodo) => {
    estado.periodo = periodo;
    const meu = ++pedido;
    const nd = await mock.evolucao(periodo);
    if (meu !== pedido) return;
    atualizarVolume(root.querySelector("[data-volume]"), nd.volume);
    root.querySelector("[data-ritmo]").innerHTML = cartaoRitmo(nd.ritmo);
  });
}

// ---------------------------------------------------------------- previsão da meia

const mesRel = (i) => {
  const h = new Date();
  return new Date(h.getFullYear(), h.getMonth() - 5 + i, 1);
};

function previsao(p) {
  const serie = [...p.historico, ...p.projecao];
  const vmax = Math.max(...serie);
  const k = 114.8 / (vmax - p.target_time_s);
  const y = (v) => (17.6 + (vmax - v) * k).toFixed(1);
  const x = (i) => 10 + i * 27;
  const hist = p.historico.map((v, i) => `${x(i)} ${y(v)}`);
  const atual = p.historico.length - 1;
  const proj = [hist[atual], ...p.projecao.map((v, i) => `${x(atual + 1 + i)} ${y(v)}`)];
  const fimX = x(serie.length - 1), fimY = y(serie.at(-1));

  const rotulos = [0, 2, 5, 7, 9, 11].map((i) => {
    const m = mesRel(i);
    let t = MESES_CURTOS[m.getMonth()];
    t = t[0].toUpperCase() + t.slice(1);
    if (i === 11 && m.getFullYear() !== new Date().getFullYear()) t += ` ${String(m.getFullYear()).slice(2)}`;
    return `<span${i === 5 ? ' class="forte"' : ""}>${t}</span>`;
  }).join("");

  const bate = p.projecao.findIndex((v) => v <= p.target_time_s);
  const quando = bate >= 0 ? mesRel(atual + 1 + bate) : null;
  const inicio = mesRel(0);
  const ganho = p.historico[0] - p.previsao_s;
  const alvo = p.title.replace(/^Meia maratona/i, "meia");

  return `
    <section class="card rise" style="--i:1" aria-label="Previsão da meia maratona">
      <div class="row-between" style="align-items:flex-start">
        <div class="stack" style="gap:4px">
          <span class="eyebrow">Rumo à ${esc(alvo)}</span>
          <span class="num" style="font-size:40px;font-weight:700;line-height:1">${duracao(p.previsao_s)}</span>
          <span class="muted" style="font-size:13px">previsão hoje · era ${duracao(p.historico[0])} em ${MESES[inicio.getMonth()]}</span>
        </div>
        ${ganho > 0 ? `<span class="badge solid">−${duracao(ganho)}</span>` : ""}
      </div>
      <svg class="chart" viewBox="0 0 318 150" role="img" aria-label="Previsão da meia caindo de ${duracao(p.historico[0])} em ${MESES[inicio.getMonth()]} para ${duracao(p.previsao_s)} hoje, com projeção de ${duracao(serie.at(-1))} em ${MESES[mesRel(11).getMonth()]}">
        <path d="M0 ${y(p.target_time_s)} L318 ${y(p.target_time_s)}" stroke="#F97316" stroke-width="1.5" stroke-dasharray="4 4"/>
        <text x="318" y="${(+y(p.target_time_s) - 8.4).toFixed(1)}" text-anchor="end" class="chart-meta">Meta ${duracao(p.target_time_s)}</text>
        <path d="M${hist.join(" L")} L${x(atual)} 150 L10 150 Z" fill="rgba(37,99,235,0.10)"/>
        <path data-linha d="M${hist.join(" L")}" fill="none" stroke="#2563EB" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M${proj.join(" L")}" fill="none" stroke="#94A3B8" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round"/>
        <circle cx="${x(atual)}" cy="${y(p.previsao_s)}" r="6" fill="#2563EB" stroke="#fff" stroke-width="3"/>
        <circle cx="${fimX}" cy="${fimY}" r="4" fill="#fff" stroke="#94A3B8" stroke-width="2"/>
      </svg>
      <div class="chart-x" aria-hidden="true">${rotulos}</div>
      <p class="muted" style="margin:0;font-size:13px;line-height:1.45">${quando
        ? `No ritmo atual de melhora, você bate a meta em <b style="color:var(--text)">${MESES[quando.getMonth()]} de ${quando.getFullYear()}</b>. `
        : "No ritmo atual de melhora, a meta ainda não entra nos próximos 6 meses. "}Precisa sustentar ${ritmo(p.ritmo_alvo)}/km.</p>
    </section>`;
}

// ---------------------------------------------------------------- volume

const ALTURA = 124;

function barras(v) {
  const max = Math.max(...v.barras.map((b) => b.km), 1);
  return v.barras.map((b, i) => ({
    h: Math.max(6, Math.round((b.km / max) * ALTURA)),
    atual: i === v.barras.length - 1,
    rotulo: b.rotulo,
    km: b.km,
  }));
}

function resumoVolume(v) {
  const total = v.barras.reduce((a, b) => a + b.km, 0);
  return { total: `${num(total)} km`, media: `${num(total / v.barras.length)} km` };
}

const descricao = (v) => v.barras.map((b, i) => `${b.rotulo || `${i + 1}ª`}: ${num(b.km)} km`).join("; ");

function volume(v) {
  const r = resumoVolume(v);
  const bs = barras(v);
  return `
    <div class="row-between" style="align-items:flex-end">
      <div class="stack" style="gap:2px"><span class="eyebrow" data-v-titulo>${esc(v.titulo)}</span><span class="num" style="font-size:28px;font-weight:700" data-v-total>${r.total}</span></div>
      <span class="muted" style="font-size:13px">média <b class="num" style="color:var(--text)" data-v-media>${r.media}</b></span>
    </div>
    <div class="vol-chart" role="img" aria-label="${esc(descricao(v))}" data-v-barras>
      ${bs.map((b, i) => `<div class="bar vol-bar${b.atual ? " atual" : ""}" style="height:${b.h}px;animation-delay:${i * 30}ms"></div>`).join("")}
    </div>
    <div class="vol-labels" aria-hidden="true" data-v-rotulos>${bs.map((b) => `<span>${esc(b.rotulo)}</span>`).join("")}</div>`;
}

// Mesmo número de barras: as alturas se transformam (ease-in-out). Senão, entram de novo.
function atualizarVolume(card, v) {
  const el = card.querySelector("[data-v-barras]");
  const atuais = [...el.children];
  const bs = barras(v);
  if (atuais.length !== bs.length) {
    card.innerHTML = volume(v);
    return;
  }
  const r = resumoVolume(v);
  card.querySelector("[data-v-titulo]").textContent = v.titulo;
  card.querySelector("[data-v-total]").textContent = r.total;
  card.querySelector("[data-v-media]").textContent = r.media;
  el.setAttribute("aria-label", descricao(v));
  bs.forEach((b, i) => {
    atuais[i].style.animation = "none"; // a entrada já passou; agora só a altura muda
    atuais[i].style.height = `${b.h}px`;
  });
  card.querySelector("[data-v-rotulos]").innerHTML = bs.map((b) => `<span>${esc(b.rotulo)}</span>`).join("");
}

// ---------------------------------------------------------------- ritmo

function cartaoRitmo(rt) {
  const serie = rt.serie.map((p, i, a) => p ?? a.find((x) => x) ?? 0);
  const pmin = Math.min(...serie), pmax = Math.max(...serie);
  const n = serie.length;
  const pts = serie.map((p, i) => [Math.round(6 + i * (306 / (n - 1))), Math.round(10 + ((pmax - p) / (pmax - pmin || 1)) * 70)]);
  const delta = rt.ganho_s > 0 ? `−${rt.ganho_s} s/km em ${rt.janela}` : rt.ganho_s < 0 ? `+${-rt.ganho_s} s/km em ${rt.janela}` : `estável em ${rt.janela}`;
  return `
    <div class="row-between" style="align-items:flex-end">
      <div class="stack" style="gap:2px"><span class="eyebrow">Ritmo médio</span>
        <span class="num" style="font-size:28px;font-weight:700">${rt.medio ? ritmo(rt.medio) : "—"}<span style="font-size:15px;font-weight:600;color:var(--text-2)">/km</span></span></div>
      <span style="font-size:13px;font-weight:600;color:${rt.ganho_s >= 0 ? "var(--success-text)" : "var(--danger-text)"}">${delta}</span>
    </div>
    <svg class="chart" viewBox="0 0 318 90" role="img" aria-label="Ritmo médio no período: ${rt.ganho_s > 0 ? "ficando mais rápido" : "sem melhora"}">
      <path d="M0 10 L318 10 M0 45 L318 45 M0 80 L318 80" stroke="#F0F4FB" stroke-width="1"/>
      <path d="M${pts.map((p) => p.join(" ")).join(" L")}" fill="none" stroke="#1A2233" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="${pts.at(-1)[0]}" cy="${pts.at(-1)[1]}" r="5" fill="#2563EB" stroke="#fff" stroke-width="2"/>
    </svg>
    <span class="muted" style="font-size:12px">Mais baixo = mais rápido. Média de todos os treinos, exceto intervalados.</span>`;
}

// ---------------------------------------------------------------- VO₂máx e status

function saude(s) {
  const ganho = s.vo2max - s.vo2max_6m_antes;
  return `
    <section class="grid-2" aria-label="Condicionamento">
      <div class="mini-card rise" style="--i:4;gap:6px">
        <span class="mini-l">VO₂máx (Garmin)</span>
        <div class="row" style="align-items:baseline;gap:6px"><span class="num" style="font-size:32px;font-weight:700;line-height:1">${s.vo2max}</span>
          ${ganho ? `<span style="font-size:13px;font-weight:600;color:${ganho > 0 ? "var(--success-text)" : "var(--danger-text)"}">${ganho > 0 ? "+" : ""}${ganho} em 6 meses</span>` : ""}</div>
        <div class="vo2-scale" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
        <span class="muted" style="font-size:12px">Excelente para a idade</span>
      </div>
      <div class="mini-card rise" style="--i:4;gap:6px">
        <span class="mini-l">Status de treino</span>
        <span style="font-size:22px;font-weight:700;letter-spacing:-0.02em;line-height:1.1">${esc(s.training_status)}</span>
        <span class="muted" style="font-size:12px">Carga aguda <b class="num" style="color:var(--text)">${s.acute_load}</b> · ideal ${s.acute_load_ideal[0]}–${s.acute_load_ideal[1]}</span>
        <span class="muted" style="font-size:12px">Recuperação: <b style="color:var(--text)">${s.recovery_hours} h</b></span>
      </div>
    </section>`;
}

// ---------------------------------------------------------------- recordes

function recordes(lista) {
  const linha = (p) => {
    const tempo = p.time_s ? duracao(p.time_s) : "Ainda não";
    const quando = p.time_s ? `${p.tipo_rotulo} · ${diaMes(p.started_at)}` : `Meta: ${duracao(p.meta_s)}`;
    const corpo = `
      <span style="font-size:15px;font-weight:700">${esc(p.dist)}</span>
      <span class="stack" style="gap:1px"><span class="num" style="font-size:17px;font-weight:700">${esc(p.dist === "1 km" ? ritmo(p.time_s) : tempo)}</span><span class="muted" style="font-size:12px">${esc(quando)}</span></span>
      <span class="num muted" style="font-size:13px;font-weight:600">${p.previsao_s ? duracao(p.previsao_s) : "—"}</span>`;
    return p.run_id
      ? `<a class="pr-row press" href="#/treino/${esc(p.run_id)}">${corpo}</a>`
      : `<div class="pr-row">${corpo}</div>`;
  };
  return `
    <section class="card rise" style="--i:5;gap:4px" aria-label="Recordes pessoais">
      <div class="row-between" style="align-items:baseline;padding-bottom:8px"><h2>Recordes pessoais</h2><span class="muted" style="font-size:12px">previsão</span></div>
      ${lista.map(linha).join("")}
    </section>`;
}
