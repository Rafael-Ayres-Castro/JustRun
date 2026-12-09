// Evolução: previsão da prova, metas, balanço das 4 semanas, distância e ritmo (juntos ou
// separados), plano × realizado, ritmo por tipo, cada corrida, VO₂máx e recordes (3M/6M/1A).
import { api } from "../api.js";
import { desenharTraco, reduzMovimento } from "../anim.js";
import { COR_TIPO } from "../dominio.js";
import { LARGURA, caminho, escala, ligarLeitura, limitesRitmo, sparkline, tetoKm } from "../graficos.js";
import { icons } from "../icons.js";
import { ligarSegmentado, segmentado, toast } from "../ui.js";
import { MESES, MESES_CURTOS, dataLocal, diaMes, duracao, esc, num, plural, ritmo } from "../util.js";
import { frase } from "./metas.js";

const PERIODOS = [{ valor: "3M", texto: "3M" }, { valor: "6M", texto: "6M" }, { valor: "1A", texto: "1A" }];
const MODOS = [{ valor: "distancia", texto: "Distância" }, { valor: "ritmo", texto: "Ritmo" }, { valor: "juntos", texto: "Juntos" }];
const estado = { periodo: "3M", modo: "juntos" };

const pedir = (periodo, signal) => api(`/api/telas/evolucao?periodo=${periodo}`, { signal });

export async function evolucao(root, { signal }) {
  let d = await pedir(estado.periodo, signal);
  root.innerHTML = `
    <main class="screen">
      <header class="screen-header rise" style="--i:0;align-items:center">
        <h1 class="screen-title">Evolução</h1>
        ${segmentado({ rotulo: "Período", opcoes: PERIODOS, atual: estado.periodo, cls: "seg-sm" })}
      </header>
      ${d.previsao ? previsao(d.previsao) : ""}
      ${metasResumo(d.metas)}
      ${balanco(d.balanco)}
      <section class="card rise" style="--i:4;gap:12px" aria-label="Distância e ritmo" data-dr>
        <div class="row-between g-leitura" data-leitura aria-live="polite"></div>
        <div class="g-wrap" tabindex="0" role="group" aria-label="Gráfico de distância e ritmo. Use as setas para ler cada ponto." data-g></div>
        ${segmentado({ rotulo: "O que mostrar", opcoes: MODOS, atual: estado.modo, cls: "seg-sm seg-cheio" })}
      </section>
      ${d.plano.length ? `<section class="card rise" style="--i:5;gap:12px" aria-label="Plano e realizado" data-pr></section>` : ""}
      <div class="stack swap" style="gap:14px" data-periodo>${porPeriodo(d)}</div>
      ${d.saude ? saude(d.saude) : ""}
      ${recordes(d.recordes)}
    </main>`;

  desenharTraco(root.querySelector("[data-linha]"), { duracao: 1200, atraso: 200 });

  // Distância e ritmo: leitura por toque e troca de modo (sem repetir a entrada das barras)
  const card = root.querySelector("[data-dr]");
  const gEl = card.querySelector("[data-g]");
  const leituraEl = card.querySelector("[data-leitura]");
  let g = null;
  const desenharDR = (entrada) => {
    g = graficoSerie(d, estado.modo, entrada);
    gEl.innerHTML = g.html;
    leituraEl.innerHTML = g.leitura(null);
    if (entrada) desenharTraco(gEl.querySelector("[data-linha-g]"), { duracao: 900, atraso: 300 });
  };
  desenharDR(true);
  const leitura = ligarLeitura(gEl, {
    xs: () => g.xs,
    aoMudar: (i) => {
      leituraEl.innerHTML = g.leitura(i);
      g.marcar(gEl, i);
    },
  });
  ligarSegmentado(card.querySelector(".seg"), (modo) => {
    estado.modo = modo;
    trocar(gEl, () => { leitura.esquecer(); desenharDR(false); });
  });

  // Plano × realizado (8 semanas, não muda com o período)
  const pr = root.querySelector("[data-pr]");
  if (pr) {
    const gp = graficoPlano(d.plano);
    pr.innerHTML = gp.html;
    const lp = pr.querySelector("[data-leitura-p]");
    ligarLeitura(pr.querySelector("[data-g]"), {
      xs: gp.xs,
      aoMudar: (i) => { lp.innerHTML = gp.leitura(i); gp.marcar(pr, i); },
    });
  }

  let pedido = 0;
  ligarSegmentado(root.querySelector(".seg"), async (periodo) => {
    estado.periodo = periodo;
    const meu = ++pedido;
    let nd;
    try {
      nd = await pedir(periodo, signal);
    } catch (e) {
      if (e.name !== "AbortError") toast("Não foi possível atualizar. Tente de novo.");
      return;
    }
    if (meu !== pedido) return;
    d = nd;
    trocar(gEl, () => { leitura.esquecer(); desenharDR(false); });
    trocar(root.querySelector("[data-periodo]"), (el) => { el.innerHTML = porPeriodo(d, false); });
  });
}

// Troca o conteúdo com um esmaecer rápido e desfoque leve (as duas versões não aparecem juntas)
function trocar(el, aplicar) {
  if (reduzMovimento()) return aplicar(el);
  el.classList.add("swap");
  el.dataset.trocando = "";
  setTimeout(() => {
    aplicar(el);
    el.getBoundingClientRect();
    delete el.dataset.trocando;
  }, 120);
}

// Cards que dependem do período
const porPeriodo = (d, entrada = true) => `${porTipo(d.por_tipo, entrada)}${dispersao(d, entrada)}`;

// ---------------------------------------------------------------- metas

function metasResumo(lista) {
  if (!lista.length) {
    return `
      <a href="#/metas" class="card press rise" style="--i:2" aria-label="Criar uma meta de evolução">
        <div class="row-between"><h2>Metas</h2>${icons.next({ size: 18 })}</div>
        <span class="muted" style="font-size:14px">Defina um tempo de prova, um volume por semana, um ritmo médio ou um longão, e acompanhe aqui quanto falta.</span>
      </a>`;
  }
  return `
    <section class="card rise" style="--i:2;gap:4px" aria-label="Metas">
      <div class="row-between" style="padding-bottom:6px"><h2>Metas</h2><a href="#/metas" class="link-btn press">Ver todas</a></div>
      ${lista.map((g) => `
        <a href="#/metas" class="meta-linha press">
          <span class="row-between"><span class="ellipsis" style="font-weight:700">${esc(g.title)}</span>
            <span class="num" style="font-size:13px;font-weight:700;color:${g.status === "batida" ? "var(--success-text)" : "var(--text-2)"}">${g.status === "batida" ? "Batida" : `${Math.round(g.progresso * 100)}%`}</span></span>
          <span class="progress fino"><span class="fill${g.status === "batida" ? " ok" : ""}" style="width:${(g.progresso * 100).toFixed(1)}%"></span></span>
          <span class="meta-frase" data-tom="${g.status === "atencao" ? "alerta" : g.status === "batida" ? "ok" : ""}">${esc(frase(g))}</span>
        </a>`).join("")}
    </section>`;
}

// ---------------------------------------------------------------- balanço

const ICONE_BAL = { volume: "trend", ritmo: "watch", longao: "flag", plano: "calendar", constancia: "flame", recorde: "trophy", alerta: "alert" };

function balanco(b) {
  const lista = (itens, tom) => `<ul class="bal-lista">${itens.map((x) => `
    <li><span class="bal-ic" data-tom="${tom}" aria-hidden="true">${icons[ICONE_BAL[x.icone]]({ size: 16, width: 2 })}</span>
      <span class="stack" style="gap:2px;min-width:0"><b>${esc(x.titulo)}</b><span class="muted">${esc(x.texto)}</span></span></li>`).join("")}</ul>`;
  return `
    <section class="card rise" style="--i:3;gap:10px" aria-label="Balanço das ${esc(b.janela)}">
      <div class="row-between" style="align-items:baseline"><h2>Balanço</h2><span class="muted" style="font-size:12px">${esc(b.janela)}</span></div>
      <h3 class="bal-h">Você evoluiu</h3>
      ${b.evoluiu.length ? lista(b.evoluiu, "ok") : '<p class="muted bal-vazio">Ainda sem evolução clara em relação às 4 semanas anteriores.</p>'}
      <h3 class="bal-h">Para melhorar</h3>
      ${b.melhorar.length ? lista(b.melhorar, "alerta") : '<p class="muted bal-vazio">Nada a ajustar agora. Continue assim.</p>'}
    </section>`;
}

// ---------------------------------------------------------------- distância e ritmo

const ALT = 150, TOPO = 16, BASE = 134;

const rotuloBalde = (d, s) => {
  const ini = dataLocal(s.inicio);
  return d.periodo === "3M" ? `Semana de ${diaMes(ini)}` : `${MESES[ini.getMonth()]} de ${ini.getFullYear()}`;
};
const porBalde = (d) => (d.periodo === "3M" ? "por semana" : "por mês");

function graficoSerie(d, modo, entrada) {
  const s = d.serie;
  const n = s.length;
  const gap = n > 8 ? 5 : 8;
  const bw = (LARGURA - gap * (n - 1)) / n;
  const xs = s.map((_, i) => i * (bw + gap) + bw / 2);
  const meta = d.meta_semanal_km;
  const teto = tetoKm(Math.max(...s.map((b) => b.km), meta || 0));
  const yk = escala([0, teto], [BASE, TOPO]);
  const [plo, phi] = limitesRitmo(s.map((b) => b.ritmo));
  const yp = escala([plo, phi], [TOPO, BASE]); // mais rápido fica em cima
  const barras = modo !== "ritmo";
  const linha = modo !== "distancia";

  const grade = [];
  const eixos = [];
  if (barras) {
    for (const v of [teto, teto / 2]) {
      grade.push(`<path d="M0 ${yk(v).toFixed(1)} H${LARGURA}" class="g-grade"/>`);
      eixos.push(`<text x="0" y="${(yk(v) - 4).toFixed(1)}" class="g-eixo">${num(v, 0)} km</text>`);
    }
  } else {
    for (const v of [plo, (plo + phi) / 2, phi]) grade.push(`<path d="M0 ${yp(v).toFixed(1)} H${LARGURA}" class="g-grade"/>`);
  }
  if (linha) {
    eixos.push(`<text x="${LARGURA}" y="${(yp(plo) - 4).toFixed(1)}" text-anchor="end" class="g-eixo">${ritmo(plo)}</text>`,
      `<text x="${LARGURA}" y="${(yp(phi) - 4).toFixed(1)}" text-anchor="end" class="g-eixo">${ritmo(phi)}</text>`);
  }

  const rects = barras ? s.map((b, i) => {
    const h = b.km ? Math.max(3, BASE - yk(b.km)) : 0;
    const atual = i === n - 1;
    const cor = modo === "juntos" ? (atual ? "#EAF1FE" : "#D3E1FC") : atual ? "#BFD3FB" : "#2563EB";
    return h ? `<rect class="g-bar" data-i="${i}" x="${(xs[i] - bw / 2).toFixed(1)}" y="${(BASE - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="5" fill="${cor}" style="animation-delay:${i * 30}ms"/>` : "";
  }).join("") : "";

  const pts = s.map((b, i) => (b.ritmo ? [xs[i], yp(b.ritmo)] : null));
  const cor = modo === "juntos" ? "#2563EB" : "#1A2233";
  const linhaSvg = linha ? `
    <path ${entrada ? "data-linha-g" : ""} d="${caminho(pts)}" fill="none" stroke="${cor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    ${pts.map((p) => (p ? `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3" fill="#fff" stroke="${cor}" stroke-width="2"/>` : "")).join("")}` : "";
  const metaSvg = barras && meta ? `
    <path d="M0 ${yk(meta).toFixed(1)} H${LARGURA}" stroke="#F97316" stroke-width="1.5" stroke-dasharray="4 4"/>
    <text x="${LARGURA}" y="${(yk(meta) - 5).toFixed(1)}" text-anchor="end" class="chart-meta">Meta ${num(meta, 0)} km</text>` : "";

  const rotulos = s.map((b) => `<span>${esc(b.rotulo)}</span>`).join("");
  const legenda = modo === "juntos"
    ? `<span class="g-leg"><i class="lg-barra"></i>km ${porBalde(d)}</span><span class="g-leg"><i class="lg-linha"></i>ritmo médio</span>`
    : modo === "ritmo" ? `<span class="g-leg">Mais alto = mais rápido. Sem os treinos de velocidade.</span>` : `<span class="g-leg">km ${porBalde(d)}; a última barra ainda está em andamento</span>`;

  const html = `
    <svg class="chart${entrada ? "" : " sem-entrada"}" viewBox="0 0 ${LARGURA} ${ALT}" aria-hidden="true">
      ${grade.join("")}${rects}${eixos.join("")}${metaSvg}${linhaSvg}
      <path data-guia d="" stroke="#1A2233" stroke-opacity="0.3" stroke-width="1.5" hidden/>
      <circle data-ponto r="5.5" fill="${cor}" stroke="#fff" stroke-width="2.5" hidden/>
    </svg>
    <div class="vol-labels" aria-hidden="true">${rotulos}</div>
    <div class="g-legendas">${legenda}</div>`;

  const total = s.reduce((a, b) => a + b.km, 0);
  const leitura = (i) => {
    const b = i == null ? null : s[i];
    if (!b) {
      const ganho = d.ritmo.ganho_s;
      const delta = ganho > 0 ? `<span class="g-bom">−${ganho} s/km</span> em ${esc(d.ritmo.janela)}` : ganho < 0 ? `<span class="g-ruim">+${-ganho} s/km</span> em ${esc(d.ritmo.janela)}` : `estável em ${esc(d.ritmo.janela)}`;
      if (modo === "distancia") {
        return cab(`Distância · ${esc(d.ritmo.janela)}`, `${num(total)}<small> km</small>`, `média <b class="num">${num(total / n)} km</b> ${porBalde(d)}`);
      }
      if (modo === "ritmo") return cab(`Ritmo médio · ${esc(d.ritmo.janela)}`, `${d.ritmo.medio ? ritmo(d.ritmo.medio) : "—"}<small>/km</small>`, delta);
      return cab(`Distância e ritmo · ${esc(d.ritmo.janela)}`, `${num(total, 0)}<small> km</small> <span class="g-sep">·</span> ${d.ritmo.medio ? ritmo(d.ritmo.medio) : "—"}<small>/km</small>`, delta);
    }
    const kmTxt = `${num(b.km)}<small> km</small>`;
    const rTxt = b.ritmo ? `${ritmo(b.ritmo)}<small>/km</small>` : "—";
    const treinos = `${b.treinos} ${plural(b.treinos, "treino", "treinos")}`;
    if (modo === "distancia") return cab(rotuloBalde(d, b), kmTxt, treinos);
    if (modo === "ritmo") return cab(rotuloBalde(d, b), rTxt, `${num(b.km)} km · ${treinos}`);
    return cab(rotuloBalde(d, b), `${kmTxt} <span class="g-sep">·</span> ${rTxt}`, treinos);
  };

  const marcar = (el, i) => {
    const guia = el.querySelector("[data-guia]");
    const ponto = el.querySelector("[data-ponto]");
    el.querySelectorAll(".g-bar[data-sel]").forEach((r) => r.removeAttribute("data-sel"));
    if (i == null) { guia.hidden = true; ponto.hidden = true; return; }
    guia.setAttribute("d", `M${xs[i].toFixed(1)} ${TOPO - 8} V${BASE}`);
    guia.hidden = false;
    el.querySelector(`.g-bar[data-i="${i}"]`)?.setAttribute("data-sel", "");
    const y = linha ? (s[i].ritmo ? yp(s[i].ritmo) : null) : s[i].km ? yk(s[i].km) : null;
    if (y == null || !linha) { ponto.hidden = true; return; }
    ponto.setAttribute("cx", xs[i].toFixed(1));
    ponto.setAttribute("cy", y.toFixed(1));
    ponto.hidden = false;
  };

  return { html, xs, leitura, marcar };
}

// Cabeçalho do gráfico: título numa linha; valor e texto do lado na de baixo (o texto desce se não couber)
function cab(rot, valor, lado) {
  return `
    <span class="eyebrow ellipsis g-rot">${rot}</span>
    <span class="num g-valor">${valor}</span>
    <span class="muted g-lado">${lado}</span>`;
}

// ---------------------------------------------------------------- plano × realizado

function graficoPlano(semanas) {
  const n = semanas.length;
  const H = 110, T = 10, B = 92, gap = 8;
  const bw = (LARGURA - gap * (n - 1)) / n;
  const xs = semanas.map((_, i) => i * (bw + gap) + bw / 2);
  const teto = tetoKm(Math.max(...semanas.map((s) => Math.max(s.planejado_km, s.feito_km))));
  const y = escala([0, teto], [B, T]);
  const passados = semanas.reduce((a, s) => a + s.feitos + s.perdidos, 0);
  const feitos = semanas.reduce((a, s) => a + s.feitos, 0);
  const perdidos = semanas.reduce((a, s) => a + s.perdidos, 0);
  const adesao = passados ? Math.round((feitos / passados) * 100) : null;

  const grupos = semanas.map((s, i) => {
    const x0 = xs[i] - bw / 2;
    const hp = s.planejado_km ? B - y(s.planejado_km) : 0;
    const hf = s.feito_km ? Math.max(3, B - y(s.feito_km)) : 0;
    const atual = i === n - 1;
    return `
      ${hp ? `<rect x="${(x0 + 1).toFixed(1)}" y="${(B - hp + 1).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${(hp - 1).toFixed(1)}" rx="6" fill="none" stroke="#93B4F5" stroke-width="2" stroke-dasharray="4 3"/>` : ""}
      ${hf ? `<rect class="g-bar" data-i="${i}" x="${(x0 + 5).toFixed(1)}" y="${(B - hf).toFixed(1)}" width="${(bw - 10).toFixed(1)}" height="${hf.toFixed(1)}" rx="4" fill="${atual ? "#BFD3FB" : "#2563EB"}" style="animation-delay:${i * 40}ms"/>` : ""}`;
  }).join("");
  const rotulos = semanas.map((s) => { const d = dataLocal(s.inicio); return `<span>${d.getDate()}/${d.getMonth() + 1}</span>`; }).join("");

  const html = `
    <div class="row-between g-leitura" data-leitura-p aria-live="polite"></div>
    <div class="g-wrap" tabindex="0" role="group" aria-label="Plano e realizado nas últimas 8 semanas. Use as setas para ler cada semana." data-g>
      <svg class="chart" viewBox="0 0 ${LARGURA} ${H}" aria-hidden="true">
        ${grupos}
        <path data-guia d="" stroke="#1A2233" stroke-opacity="0.3" stroke-width="1.5" hidden/>
      </svg>
      <div class="vol-labels" aria-hidden="true">${rotulos}</div>
    </div>
    <div class="g-legendas"><span class="g-leg"><i class="lg-plan"></i>planejado</span><span class="g-leg"><i class="lg-barra forte"></i>feito</span></div>`;

  const leitura = (i) => {
    if (i == null) {
      return cab("Plano × realizado · 8 semanas", adesao == null ? "—" : `${adesao}<small>%</small>`,
        adesao == null ? "nenhum treino planejado passou ainda" : `${feitos} de ${passados} treinos feitos${perdidos ? `<br>${perdidos} ${plural(perdidos, "perdido", "perdidos")}` : ""}`);
    }
    const s = semanas[i];
    const ini = dataLocal(s.inicio);
    return cab(`Semana de ${diaMes(ini)}`, `${num(s.feito_km)}<small> de ${num(s.planejado_km, 0)} km</small>`,
      `${s.feitos} de ${s.planejados} ${plural(s.planejados, "treino", "treinos")}${s.perdidos ? `<br>${s.perdidos} ${plural(s.perdidos, "perdido", "perdidos")}` : ""}`);
  };
  const marcar = (el, i) => {
    const guia = el.querySelector("[data-guia]");
    el.querySelectorAll(".g-bar[data-sel]").forEach((r) => r.removeAttribute("data-sel"));
    if (i == null) { guia.hidden = true; return; }
    guia.setAttribute("d", `M${xs[i].toFixed(1)} 2 V${B}`);
    guia.hidden = false;
    el.querySelector(`.g-bar[data-i="${i}"]`)?.setAttribute("data-sel", "");
  };
  // primeira leitura: o resumo
  return { html: html.replace('data-leitura-p aria-live="polite">', `data-leitura-p aria-live="polite">${leitura(null)}`), xs, leitura, marcar };
}

// ---------------------------------------------------------------- ritmo por tipo

function porTipo(lista, entrada) {
  if (!lista.length) return "";
  const linha = (t) => {
    const g = t.ganho_s;
    const delta = g == null ? "" : Math.abs(g) < 2 ? '<span class="muted">estável</span>'
      : g > 0 ? `<span class="g-bom">−${g} s/km</span>` : `<span class="g-ruim">+${-g} s/km</span>`;
    // com menos de 3 pontos a linha não diz nada
    const sp = t.serie.filter((v) => v != null).length >= 3 ? sparkline(t.serie, { w: 76, h: 26, inverter: true }) : "";
    return `
      <li class="tipo-row">
        <span class="pl-cor" style="--c:${COR_TIPO[t.run_type]}" aria-hidden="true"></span>
        <span class="stack" style="gap:1px;min-width:0"><b>${esc(t.tipo_rotulo)}</b><span class="muted" style="font-size:12px">${t.treinos} ${plural(t.treinos, "treino", "treinos")}</span></span>
        <svg width="76" height="26" viewBox="0 0 76 26" aria-hidden="true">${sp ? `<path d="${sp}" fill="none" stroke="${COR_TIPO[t.run_type]}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>` : ""}</svg>
        <span class="stack" style="gap:1px;align-items:flex-end"><b class="num">${t.atual ? `${ritmo(t.atual)}/km` : "—"}</b><span style="font-size:12px;font-weight:600">${delta}</span></span>
      </li>`;
  };
  return `
    <section class="card${entrada ? " rise" : ""}" style="--i:6;gap:6px" aria-label="Ritmo por tipo de treino">
      <div class="stack" style="gap:2px;padding-bottom:4px"><h2>Ritmo por tipo de treino</h2>
        <span class="muted" style="font-size:12px">Últimos 28 dias e a diferença para o começo do período</span></div>
      <ul class="tipo-lista">${lista.map(linha).join("")}</ul>
    </section>`;
}

// ---------------------------------------------------------------- cada corrida (distância × ritmo)

function dispersao(d, entrada) {
  const cs = d.corridas;
  if (cs.length < 3) return "";
  const H = 190, T = 10, B = 168, E = 6, D = LARGURA - 6;
  const limite = Date.now() - 28 * 864e5;
  const recente = (c) => c.started_at.getTime() >= limite;
  const teto = tetoKm(Math.max(...cs.map((c) => c.km)));
  const x = escala([0, teto], [E, D]);
  const [lo, hi] = limitesRitmo(cs.map((c) => c.ritmo).filter((r) => r < 600));
  const y = escala([lo, hi], [T, B]);
  const cy = (r) => Math.min(B, Math.max(T, y(r)));

  const media = (xs) => (xs.length ? [xs.reduce((a, c) => a + c.km, 0) / xs.length,
    xs.reduce((a, c) => a + c.km * 1000, 0) / xs.reduce((a, c) => a + (c.km * 1000) / c.ritmo, 0)] : null);
  const novas = cs.filter(recente);
  const antigas = cs.filter((c) => !recente(c));
  const mN = media(novas), mA = media(antigas);

  const pontos = [...antigas, ...novas].map((c) =>
    `<circle cx="${x(c.km).toFixed(1)}" cy="${cy(c.ritmo).toFixed(1)}" r="${recente(c) ? 4 : 3.5}" fill="${recente(c) ? "#2563EB" : "#BFD3FB"}" fill-opacity="${recente(c) ? 0.9 : 1}"/>`).join("");
  const seta = mN && mA ? `
    <defs><marker id="ponta" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#1A2233"/></marker></defs>
    <path d="M${x(mA[0]).toFixed(1)} ${cy(mA[1]).toFixed(1)} L${x(mN[0]).toFixed(1)} ${cy(mN[1]).toFixed(1)}" stroke="#1A2233" stroke-width="2" marker-end="url(#ponta)"/>
    <circle cx="${x(mA[0]).toFixed(1)}" cy="${cy(mA[1]).toFixed(1)}" r="6" fill="#fff" stroke="#1A2233" stroke-width="2"/>` : "";
  const eixos = `
    <path d="M${E} ${B} H${D}" class="g-grade"/>
    <text x="${E}" y="${T + 8}" class="g-eixo">${ritmo(lo)}/km</text>
    <text x="${E}" y="${B - 5}" class="g-eixo">${ritmo(hi)}/km</text>`;

  const texto = mN && mA
    ? `Nas últimas 4 semanas: <b>${num(mN[0])} km</b> por corrida a <b>${ritmo(mN[1])}/km</b>, contra ${num(mA[0])} km a ${ritmo(mA[1])}/km antes.`
    : "";
  const resumoAria = mN && mA ? texto.replace(/<[^>]+>/g, "") : `${cs.length} corridas no período`;
  return `
    <section class="card${entrada ? " rise" : ""}" style="--i:7;gap:10px" aria-label="Cada corrida: distância e ritmo">
      <div class="stack" style="gap:2px"><h2>Cada corrida</h2>
        <span class="muted" style="font-size:12px">Mais para cima: mais rápido. Mais para a direita: mais longa.</span></div>
      <svg class="chart" viewBox="0 0 ${LARGURA} ${H}" role="img" aria-label="${esc(resumoAria)}">${eixos}${pontos}${seta}</svg>
      <div class="chart-x" aria-hidden="true"><span>0 km</span><span>${num(teto / 2, 0)} km</span><span>${num(teto, 0)} km</span></div>
      <div class="g-legendas"><span class="g-leg"><i class="lg-ponto"></i>últimas 4 semanas</span><span class="g-leg"><i class="lg-ponto claro"></i>antes</span>${mN && mA ? '<span class="g-leg"><i class="lg-seta"></i>média antes → agora</span>' : ""}</div>
      ${texto ? `<p class="muted" style="margin:0;font-size:13px;line-height:1.45">${texto}</p>` : ""}
    </section>`;
}

// ---------------------------------------------------------------- previsão da meia

function previsao(p) {
  // 6 meses de histórico (o último é hoje) + até 6 de projeção; meses sem dado ficam de fora
  const meses = p.meses.map(dataLocal);
  const mesRel = (i) => new Date(meses[0].getFullYear(), meses[0].getMonth() + i, 1);
  const atual = p.historico.length - 1;
  const serie = [...p.historico, ...p.projecao].filter((v) => v != null);
  if (!serie.length) return "";
  const hi = Math.max(...serie);
  const lo = hi > p.target_time_s ? p.target_time_s : Math.min(...serie) - 60;
  const k = 114.8 / (hi - lo || 1);
  const y = (v) => Math.min(146, Math.max(4, 17.6 + (hi - v) * k)).toFixed(1);
  const x = (i) => 10 + i * 27;
  const hist = p.historico.map((v, i) => (v == null ? null : `${x(i)} ${y(v)}`)).filter(Boolean);
  const temAtual = p.historico[atual] != null;
  const proj = temAtual && p.projecao.length ? [hist.at(-1), ...p.projecao.map((v, i) => `${x(atual + 1 + i)} ${y(v)}`)] : [];
  const iFim = atual + p.projecao.length;
  const primeiroI = p.historico.findIndex((v) => v != null);
  const ultimoI = p.historico.findLastIndex((v) => v != null);
  const primeiro = p.historico[primeiroI];

  const rotulos = [0, 2, 5, 7, 9, 11].map((i) => {
    const m = mesRel(i);
    let t = MESES_CURTOS[m.getMonth()];
    t = t[0].toUpperCase() + t.slice(1);
    if (i === 11 && m.getFullYear() !== new Date().getFullYear()) t += ` ${String(m.getFullYear()).slice(2)}`;
    return `<span${i === 5 ? ' class="forte"' : ""}>${t}</span>`;
  }).join("");

  const bate = p.projecao.findIndex((v) => v <= p.target_time_s);
  const quando = bate >= 0 ? mesRel(atual + 1 + bate) : null;
  const inicio = mesRel(primeiroI);
  const ganho = p.previsao_s ? primeiro - p.previsao_s : 0;
  const alvo = p.title.replace(/^Meia maratona/i, "meia");
  const fonte = p.fonte === "garmin" ? "previsão do Garmin" : "previsão pelos seus treinos";
  const batida = p.previsao_s && p.previsao_s <= p.target_time_s;

  return `
    <section class="card rise" style="--i:1" aria-label="Previsão: ${esc(p.title)}">
      <div class="row-between" style="align-items:flex-start">
        <div class="stack" style="gap:4px">
          <span class="eyebrow">Rumo à ${esc(alvo)}</span>
          <span class="num" style="font-size:40px;font-weight:700;line-height:1">${p.previsao_s ? duracao(p.previsao_s) : "—"}</span>
          <span class="muted" style="font-size:13px">${fonte}${primeiroI < atual ? ` · era ${duracao(primeiro)} em ${MESES[inicio.getMonth()]}` : ""}</span>
        </div>
        ${ganho > 0 ? `<span class="badge solid">−${duracao(ganho)}</span>` : ""}
      </div>
      <svg class="chart" viewBox="0 0 318 150" role="img" aria-label="Previsão ${p.previsao_s ? `de ${duracao(p.previsao_s)} hoje` : "ainda sem dados"}${p.projecao.length ? `, com projeção de ${duracao(p.projecao.at(-1))} em ${MESES[mesRel(iFim).getMonth()]}` : ""}">
        <path d="M0 ${y(p.target_time_s)} L318 ${y(p.target_time_s)}" stroke="#F97316" stroke-width="1.5" stroke-dasharray="4 4"/>
        <text x="318" y="${(+y(p.target_time_s) - 8.4).toFixed(1)}" text-anchor="end" class="chart-meta">Meta ${duracao(p.target_time_s)}</text>
        ${hist.length > 1 ? `<path d="M${hist.join(" L")} L${x(ultimoI)} 150 L${x(primeiroI)} 150 Z" fill="rgba(37,99,235,0.10)"/>
        <path data-linha d="M${hist.join(" L")}" fill="none" stroke="#2563EB" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` : ""}
        ${proj.length ? `<path d="M${proj.join(" L")}" fill="none" stroke="#94A3B8" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round"/>
        <circle cx="${x(iFim)}" cy="${y(p.projecao.at(-1))}" r="4" fill="#fff" stroke="#94A3B8" stroke-width="2"/>` : ""}
        ${temAtual ? `<circle cx="${x(atual)}" cy="${y(p.historico[atual])}" r="6" fill="#2563EB" stroke="#fff" stroke-width="3"/>` : ""}
      </svg>
      <div class="chart-x" aria-hidden="true">${rotulos}</div>
      <p class="muted" style="margin:0;font-size:13px;line-height:1.45">${batida
        ? "A previsão de hoje já bate a meta. "
        : quando
          ? `No ritmo atual de melhora, você bate a meta em <b style="color:var(--text)">${MESES[quando.getMonth()]} de ${quando.getFullYear()}</b>. `
          : "No ritmo atual de melhora, a meta ainda não entra nos próximos 6 meses. "}Precisa sustentar ${ritmo(p.ritmo_alvo)}/km.</p>
    </section>`;
}

// ---------------------------------------------------------------- VO₂máx e status

// Faixa geral de VO₂máx para adultos (sem considerar idade e sexo, que o app não sabe)
const faixaVo2 = (v) => (v >= 52 ? "Superior" : v >= 47 ? "Excelente" : v >= 42 ? "Bom" : v >= 37 ? "Regular" : "Abaixo da média");

function saude(s) {
  const ganho = s.vo2max != null && s.vo2max_6m_antes != null ? Math.round(s.vo2max - s.vo2max_6m_antes) : 0;
  const extras = [
    s.acute_load != null ? `Carga aguda <b class="num" style="color:var(--text)">${Math.round(s.acute_load)}</b>` : "",
    s.recovery_hours != null ? `Recuperação: <b style="color:var(--text)">${Math.round(s.recovery_hours)} h</b>` : "",
  ].filter(Boolean).map((t) => `<span class="muted" style="font-size:12px">${t}</span>`).join("");
  return `
    <section class="grid-2" aria-label="Condicionamento">
      ${s.vo2max != null ? `<div class="mini-card rise" style="--i:8;gap:6px">
        <span class="mini-l">VO₂máx (Garmin)</span>
        <div class="row" style="align-items:baseline;gap:6px"><span class="num" style="font-size:32px;font-weight:700;line-height:1">${Math.round(s.vo2max)}</span>
          ${ganho ? `<span style="font-size:13px;font-weight:600;color:${ganho > 0 ? "var(--success-text)" : "var(--danger-text)"}">${ganho > 0 ? "+" : ""}${ganho} em 6 meses</span>` : ""}</div>
        <div class="vo2-scale" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
        <span class="muted" style="font-size:12px">Faixa ${faixaVo2(s.vo2max).toLowerCase()}</span>
      </div>` : ""}
      ${s.training_status || extras ? `<div class="mini-card rise" style="--i:8;gap:6px">
        <span class="mini-l">Status de treino</span>
        <span style="font-size:22px;font-weight:700;letter-spacing:-0.02em;line-height:1.1">${esc(s.training_status ?? "—")}</span>
        ${extras}
      </div>` : ""}
    </section>`;
}

// ---------------------------------------------------------------- recordes

function recordes(lista) {
  const linha = (p) => {
    const tempo = !p.time_s ? "Ainda não" : p.distance_m === 1000 ? ritmo(p.time_s) : duracao(p.time_s);
    const quando = p.time_s ? `${p.tipo_rotulo} · ${diaMes(p.started_at)}` : p.meta_s ? `Meta: ${duracao(p.meta_s)}` : "Sem trecho tão longo";
    const corpo = `
      <span style="font-size:15px;font-weight:700">${esc(p.dist)}</span>
      <span class="stack" style="gap:1px"><span class="num" style="font-size:17px;font-weight:700">${esc(tempo)}</span><span class="muted" style="font-size:12px">${esc(quando)}</span></span>
      <span class="num muted" style="font-size:13px;font-weight:600">${p.previsao_s ? duracao(p.previsao_s) : "—"}</span>`;
    return p.run_id
      ? `<a class="pr-row press" href="#/treino/${esc(p.run_id)}">${corpo}</a>`
      : `<div class="pr-row">${corpo}</div>`;
  };
  return `
    <section class="card rise" style="--i:9;gap:4px" aria-label="Recordes pessoais">
      <div class="row-between" style="align-items:baseline;padding-bottom:8px"><h2>Recordes pessoais</h2><span class="muted" style="font-size:12px">previsão</span></div>
      ${lista.map(linha).join("")}
    </section>`;
}
