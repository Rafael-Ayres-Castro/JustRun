// Prova (#/prova): o plano de prova inteiro. Tempo alvo e ritmo de prova (de onde saem todos os
// ritmos), contagem regressiva e fases, os testes de 5K/10K/15K com a previsão para a prova,
// o volume das 27 semanas, as zonas de ritmo e as regras. Sem plano: criar a partir do modelo.
// "Gerar com IA" já tem tela e rota, mas está em construção (a rota responde 501).
import { api } from "../api.js";
import { reduzMovimento } from "../anim.js";
import { COR_FASE } from "../dominio.js";
import { LARGURA, ligarLeitura } from "../graficos.js";
import { icons } from "../icons.js";
import { abrirFolha, ligarSegmentado, segmentado, toast } from "../ui.js";
import {
  DIAS, DIAS_CURTOS, MESES, MESES_CURTOS, dataLocal, duracao, esc, isoDia, lerDuracao, lerNumero, num, plural, ritmo,
  somaDias,
} from "../util.js";
import { abrirSemana } from "./plano.js";

const MEIA_KM = 21.0975;
const dataCurta = (d) => `${DIAS_CURTOS[d.getDay()].toLowerCase()}, ${d.getDate()} ${MESES_CURTOS[d.getMonth()]}`;
const dataLongaProva = (d) => `${DIAS[d.getDay()].toLowerCase()}, ${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`;
const kmTxt = (v) => num(v, v % 1 ? 1 : 0);

export async function prova(root, ctx) {
  const d = await api("/api/telas/prova", { signal: ctx.signal });
  const p = d.plano;

  root.innerHTML = `
    <main class="screen sem-tabs">
      <nav class="nav-bar rise" style="--i:0">
        <button type="button" class="round-btn press" data-voltar aria-label="Voltar">${icons.back({ size: 22 })}</button>
        <h1 class="nav-titulo" style="margin:0">${p ? esc(p.title) : "Plano de prova"}</h1>
        <span aria-hidden="true"></span>
      </nav>
      ${p ? comPlano(p) : semPlano(d)}
      ${cartaoIa(p ? 9 : 3)}
    </main>`;

  root.querySelector("[data-voltar]").addEventListener("click", () => ctx.voltar("#/hoje"));
  root.querySelector("[data-ia]").addEventListener("click", () => folhaIa(p));
  const recarregar = () => ctx.recarregar();

  if (!p) {
    ligarCriar(root, d, recarregar);
    return;
  }

  // Testes: digitar o tempo ou aceitar a meta sugerida
  root.querySelector("[data-testes]").addEventListener("click", (e) => {
    const sug = e.target.closest("[data-sugestao]");
    if (sug) return mudarPlano(p, { target_time_s: Number(sug.dataset.sugestao) }, `Meta agora é ${duracao(Number(sug.dataset.sugestao))}. Os ritmos foram ajustados.`, recarregar, sug);
    const dig = e.target.closest("[data-digitar]");
    if (dig) folhaTeste(p, p.testes.find((t) => t.chave === dig.dataset.digitar), recarregar);
  });

  ligarVolume(root, p);

  root.querySelector("[data-alvo]").addEventListener("click", () => folhaAlvo(p, recarregar));
  root.querySelector("[data-data]").addEventListener("click", () => folhaData(p, recarregar));
  root.querySelector("[data-apagar]").addEventListener("click", () => folhaApagar(p, recarregar));
}

// ---------------------------------------------------------------- com plano

function comPlano(p) {
  return [heroi(p), previsao(p), testes(p), volume(p), zonas(p), regras(p), configuracao(p)].join("");
}

function heroi(p) {
  const prova = dataLocal(p.race_date);
  const faltam = p.dias_para_prova;
  const segs = p.fases.map((f) => `<div class="pv-seg" style="flex:${f.ate - f.de + 1};--c:${COR_FASE[f.nome] ?? "var(--primary)"}"></div>`).join("");
  const n = Math.min(Math.max(p.semana_atual, 0), p.total_semanas);
  const pos = n ? ((n - 0.5) / p.total_semanas) * 100 : 0;
  const rotulo = p.semana_atual === 0 ? "O plano ainda não começou"
    : p.semana_atual > p.total_semanas ? "Plano concluído"
      : `Semana ${p.semana_atual} de ${p.total_semanas} · ${p.fase_atual}`;
  return `
    <section class="card pv-heroi rise" style="--i:1" aria-label="Prova">
      <span class="eyebrow">${esc(dataLongaProva(prova))}</span>
      <div class="row-between" style="align-items:flex-end">
        <div class="big-num">
          <span class="num" style="font-size:52px">${faltam > 0 ? faltam : faltam === 0 ? "Hoje" : "—"}</span>
          ${faltam > 0 ? `<span class="unit">${plural(faltam, "dia", "dias")}</span>` : ""}
        </div>
        <div class="stack" style="align-items:flex-end;gap:6px">
          <div class="pv-alvo"><span class="num">${duracao(p.target_time_s)}</span><span>tempo alvo</span></div>
          <div class="pv-alvo"><span class="num">${ritmo(p.ritmo_prova)}/km</span><span>ritmo de prova</span></div>
        </div>
      </div>
      <div class="pv-fases" role="img" aria-label="${esc(rotulo)}. Fases: ${p.fases.map((f) => `${f.nome}, semanas ${f.de} a ${f.ate}`).join("; ")}">
        <div class="pv-segs">${segs}</div>
        ${n && p.semana_atual <= p.total_semanas ? `<span class="pv-agora" style="left:${pos.toFixed(2)}%"></span>` : ""}
      </div>
      <div class="pv-legenda" aria-hidden="true">
        ${p.fases.map((f) => `<span><i style="--c:${COR_FASE[f.nome]}"></i>${esc(f.nome)}</span>`).join("")}
      </div>
      <div class="row-between muted" style="font-size:13px">
        <span><b style="color:var(--text)">${esc(rotulo)}</b></span>
        <span class="num">${p.feitos} de ${p.total_treinos} treinos feitos</span>
      </div>
    </section>`;
}

function previsao(p) {
  if (!p.previsao_s) {
    return `
      <section class="card rise" style="--i:2" aria-label="Previsão para a prova">
        <span class="eyebrow">Previsão para a prova</span>
        <p class="muted" style="margin:0;font-size:14px">Ainda sem corridas recentes para prever. O teste de 5K da semana 1 dá a primeira previsão.</p>
      </section>`;
  }
  const dif = p.previsao_s - p.target_time_s;
  const txt = Math.abs(dif) < 15 ? "no tempo alvo" : dif > 0 ? `${duracao(dif)} acima do alvo` : `${duracao(-dif)} abaixo do alvo`;
  const fonte = p.previsao_fonte === "garmin" ? "previsão do Garmin" : "pelos seus melhores trechos (Riegel)";
  return `
    <section class="card rise" style="--i:2;gap:8px" aria-label="Previsão para a prova">
      <span class="eyebrow">Previsão para a prova</span>
      <div class="row-between" style="align-items:flex-end">
        <span class="num" style="font-size:34px;font-weight:700;line-height:1">${duracao(p.previsao_s)}</span>
        <span class="pv-dif" data-bom="${dif <= 15}">${esc(txt)}</span>
      </div>
      <span class="muted" style="font-size:13px">${fonte} · ${ritmo(p.previsao_s / (p.race_distance_m / 1000))}/km</span>
    </section>`;
}

// ---------------------------------------------------------------- testes

const COMO_FAZER = {
  "5k": "Aquecer 2 km, 5 km no máximo, soltar 1 km.",
  "10k": "Aquecer 2 km, 10 km forte, soltar 1 km.",
  "15k": "Aquecer 2 km, 15 km forte, soltar 1 km. Simulado: teste roupa, tênis, gel e café da manhã.",
};

function linhaTeste(t, p) {
  const quando = t.data ? dataCurta(dataLocal(t.data)) : "";
  const icone = t.tempo_s ? icons.check({ size: 16 }) : t.status === "perdido" ? icons.alert({ size: 15 }) : icons.flag({ size: 15 });
  const estado = t.tempo_s ? "feito" : t.status;
  const meta10k = t.chave === "10k" && t.ritmo_alvo ? `Meta: ${duracao(t.ritmo_alvo * 10)} (${ritmo(t.ritmo_alvo)}/km).` : "";
  let corpo;
  if (t.tempo_s) {
    const fonte = t.fonte === "manual" ? "digitado" : "do Garmin";
    corpo = `
      <span class="pv-t-prev">Prevê a prova em <b class="num">${duracao(t.previsao_s)}</b>${t.previsao_s <= p.target_time_s + 30 ? " · dentro da meta" : ""}</span>
      ${t.sugestao_s ? `<button type="button" class="pv-sug press" data-sugestao="${t.sugestao_s}">Mudar a meta para ${duracao(t.sugestao_s)}</button>` : ""}
      <span class="muted" style="font-size:12px">${fonte}</span>`;
  } else if (t.status === "perdido") {
    corpo = `<span class="muted" style="font-size:13px">Não houve corrida nesse dia. Fez o teste em outro dia? Digite o tempo.</span>`;
  } else {
    corpo = `<span class="muted" style="font-size:13px">${esc(COMO_FAZER[t.chave] ?? "")} ${esc(meta10k)} O tempo entra sozinho quando a corrida chegar do Garmin.</span>`;
  }
  return `
    <li class="pv-teste" data-estado="${estado}">
      <span class="pv-t-ic" aria-hidden="true">${icone}</span>
      <div class="stack" style="gap:4px;flex:1;min-width:0">
        <div class="row-between" style="align-items:baseline;gap:8px">
          <span class="stack" style="gap:1px"><b>${esc(t.nome)}</b><span class="muted" style="font-size:12px">Semana ${t.semana}${quando ? ` · ${esc(quando)}` : ""}</span></span>
          <span class="num pv-t-tempo">${t.tempo_s ? duracao(t.tempo_s) : "—"}</span>
        </div>
        ${corpo}
      </div>
      <button type="button" class="round-btn sm press" data-digitar="${t.chave}" aria-label="Digitar o tempo do ${esc(t.nome)}">${icons.pencil({ size: 16 })}</button>
    </li>`;
}

function testes(p) {
  return `
    <section class="card rise" style="--i:3;gap:12px" aria-labelledby="pv-testes">
      <div class="stack" style="gap:2px">
        <h2 id="pv-testes" class="card-titulo">Testes</h2>
        <span class="muted" style="font-size:13px">Cada teste prevê a prova pela fórmula de Riegel. Se a previsão passar do alvo, ajuste a meta: os ritmos do plano acompanham.</span>
      </div>
      <ul class="pv-testes" data-testes>${p.testes.map((t) => linhaTeste(t, p)).join("")}</ul>
    </section>`;
}

// ---------------------------------------------------------------- volume das semanas

const H_VOL = 120, TOPO_VOL = 6;

function volume(p) {
  const ss = p.semanas;
  const max = Math.max(...ss.map((s) => Math.max(s.km_plano, s.km_feito)), 10);
  const passo = LARGURA / ss.length;
  const bw = Math.max(4, passo - 3);
  const y = (v) => H_VOL - (v / max) * (H_VOL - TOPO_VOL);
  const barras = ss.map((s, i) => {
    const x = i * passo + (passo - bw) / 2;
    const cor = COR_FASE[s.fase] ?? "#2563EB";
    const plano = `<rect class="g-bar pv-plan" data-i="${i}" x="${x.toFixed(1)}" y="${y(s.km_plano).toFixed(1)}" width="${bw.toFixed(1)}" height="${(H_VOL - y(s.km_plano)).toFixed(1)}" rx="2.5" fill="${cor}" style="animation-delay:${i * 14}ms"/>`;
    const feito = s.km_feito ? `<rect class="g-bar" data-i="${i}" x="${x.toFixed(1)}" y="${y(s.km_feito).toFixed(1)}" width="${bw.toFixed(1)}" height="${(H_VOL - y(s.km_feito)).toFixed(1)}" rx="2.5" fill="${cor}" style="animation-delay:${i * 14 + 120}ms"/>` : "";
    const atual = s.atual ? `<path class="pv-atual" d="M${(x + bw / 2).toFixed(1)} ${(H_VOL + 4).toFixed(1)} l-4 6 h8 z"/>` : "";
    return plano + feito + atual;
  }).join("");
  const pico = ss.reduce((a, b) => (b.km_plano > a.km_plano ? b : a));
  return `
    <section class="card rise" style="--i:4;gap:10px" aria-label="Volume por semana">
      <div class="row-between g-leitura" data-leitura aria-live="polite">${resumoVolume(p, pico)}</div>
      <div class="g-wrap" tabindex="0" role="group" aria-label="Volume planejado de cada semana. Use as setas para ler cada semana." data-g>
        <svg class="chart" viewBox="0 0 ${LARGURA} ${H_VOL + 12}" aria-hidden="true">${barras}</svg>
      </div>
      <div class="g-legendas"><span class="g-leg"><i class="lg-plan"></i>planejado</span><span class="g-leg"><i class="lg-barra forte"></i>feito</span><span class="g-leg">▲ semana atual</span></div>
      <button type="button" class="btn-outline press" style="justify-content:center" data-abrir-semana>${icons.calendar({ size: 18 })}<span data-abrir-rot>Ver a semana ${Math.min(Math.max(p.semana_atual, 1), p.total_semanas)}</span></button>
    </section>`;
}

function cab(rot, valor, lado) {
  return `
    <span class="eyebrow ellipsis g-rot">${rot}</span>
    <span class="num g-valor">${valor}</span>
    <span class="muted g-lado">${lado}</span>`;
}

function resumoVolume(p, pico) {
  return cab("Volume por semana", `${kmTxt(p.km_plano)}<small> km</small>`,
    `em ${p.total_semanas} semanas<br>pico de <b>${kmTxt(pico.km_plano)} km</b> na semana ${pico.n}`);
}

function ligarVolume(root, p) {
  const sec = root.querySelector("[data-leitura]").closest("section");
  const leitura = sec.querySelector("[data-leitura]");
  const g = sec.querySelector("[data-g]");
  const rot = sec.querySelector("[data-abrir-rot]");
  const passo = LARGURA / p.semanas.length;
  const pico = p.semanas.reduce((a, b) => (b.km_plano > a.km_plano ? b : a));
  let escolhida = p.semanas.find((s) => s.atual) ?? p.semanas[0];

  ligarLeitura(g, {
    xs: p.semanas.map((_, i) => i * passo + passo / 2),
    aoMudar: (i) => {
      g.querySelectorAll(".g-bar[data-sel]").forEach((r) => r.removeAttribute("data-sel"));
      if (i == null) {
        leitura.innerHTML = resumoVolume(p, pico);
        return;
      }
      const s = p.semanas[i];
      escolhida = s;
      rot.textContent = `Ver a semana ${s.n}`;
      g.querySelectorAll(`.g-bar[data-i="${i}"]`).forEach((r) => r.setAttribute("data-sel", ""));
      const tipo = s.tipo === "Normal" ? "" : ` · ${s.tipo === "Descarga" ? "descarga" : s.tipo.toLowerCase()}`;
      leitura.innerHTML = cab(`Semana ${s.n} · ${s.fase}${tipo}`, `${kmTxt(s.km_plano)}<small> km</small>`,
        s.km_feito || s.feitos ? `feito <b>${kmTxt(s.km_feito)} km</b><br>${s.feitos} de ${s.treinos} treinos` : esc(dataCurta(dataLocal(s.inicio))));
    },
  });
  sec.querySelector("[data-abrir-semana]").addEventListener("click", () => abrirSemana(escolhida.inicio));
}

// ---------------------------------------------------------------- zonas e regras

function faixaZona(z) {
  if (z.chave === "recovery") return `${ritmo(z.ritmo_de)} ou mais lento`;
  return `${ritmo(Math.min(z.ritmo_de, z.ritmo_ate))}–${ritmo(Math.max(z.ritmo_de, z.ritmo_ate))}`;
}

function zonas(p) {
  return `
    <section class="card rise" style="--i:5;gap:4px" aria-labelledby="pv-zonas">
      <h2 id="pv-zonas" class="card-titulo">Zonas de ritmo</h2>
      <span class="muted" style="font-size:13px;margin-bottom:6px">Calculadas pelo ritmo de prova (${ritmo(p.ritmo_prova)}/km), em min/km.</span>
      <ul class="pv-zonas">
        ${p.zonas.map((z) => `
          <li>
            <div class="row-between" style="gap:8px;align-items:baseline">
              <span class="stack" style="gap:1px"><b>${esc(z.nome)}</b><span class="muted" style="font-size:12px">${esc(z.onde)}</span></span>
              <span class="num pv-z-faixa">${faixaZona(z)}</span>
            </div>
            <span class="pv-z-sens">${esc(z.sensacao)}</span>
          </li>`).join("")}
      </ul>
      <p class="muted" style="margin:6px 0 0;font-size:12px">Valores de referência para corredores amadores, não números exatos. Use junto com a sensação.</p>
    </section>`;
}

function regras(p) {
  return `
    <section class="card rise" style="--i:6;gap:8px" aria-labelledby="pv-regras">
      <h2 id="pv-regras" class="card-titulo">Como usar</h2>
      <ul class="pv-regras">${p.regras.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
    </section>`;
}

function configuracao(p) {
  return `
    <section class="card card-lista rise" style="--i:7" aria-label="Configuração do plano">
      <button type="button" class="lista-link press" data-alvo>${icons.flag({ size: 20 })}<span>Tempo alvo</span><b class="num">${duracao(p.target_time_s)}</b>${icons.next({ size: 18 })}</button>
      <button type="button" class="lista-link press" data-data>${icons.calendar({ size: 20 })}<span>Data da prova</span><b>${esc(dataCurta(dataLocal(p.race_date)))}</b>${icons.next({ size: 18 })}</button>
      <button type="button" class="lista-link press pv-apagar" data-apagar>${icons.trash({ size: 20 })}<span>Apagar o plano</span></button>
    </section>`;
}

// ---------------------------------------------------------------- mudar o plano

async function mudarPlano(p, corpo, msg, recarregar, botao) {
  if (botao) botao.disabled = true;
  try {
    await api(`/api/planos/${p.id}`, { method: "PATCH", body: corpo });
    toast(msg);
    recarregar();
    return true;
  } catch (e) {
    if (botao) botao.disabled = false;
    toast(e.message);
    return false;
  }
}

function folhaAlvo(p, recarregar) {
  const f = abrirFolha({
    rotulo: "Tempo alvo",
    html: `
      <h2>Tempo alvo</h2>
      <p>Todos os ritmos dos treinos que ainda vão acontecer são recalculados a partir dele.</p>
      <form class="sheet-form" novalidate>
        <label class="field">Tempo na prova (h:mm:ss)<input name="t" inputmode="numeric" value="${duracao(p.target_time_s)}" autocomplete="off"></label>
        <p class="muted" style="margin:0;font-size:14px" data-prev aria-live="polite"></p>
        <p class="form-error" role="alert" data-erro hidden></p>
        <button type="submit" class="btn press">Salvar</button>
      </form>`,
  });
  const form = f.el.querySelector("form");
  const prev = form.querySelector("[data-prev]");
  const mostrar = () => {
    const s = lerDuracao(form.elements.t.value);
    prev.textContent = s ? `Ritmo de prova: ${ritmo(s / (p.race_distance_m / 1000))}/km` : "";
  };
  form.elements.t.addEventListener("input", mostrar);
  mostrar();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const s = lerDuracao(form.elements.t.value);
    const erro = form.querySelector("[data-erro]");
    if (!s || s < 55 * 60 || s > 4 * 3600) {
      erro.textContent = "Use o formato 1:30:00.";
      erro.hidden = false;
      form.elements.t.setAttribute("aria-invalid", "true");
      return;
    }
    if (await mudarPlano(p, { target_time_s: s }, `Meta agora é ${duracao(s)}. Os ritmos foram ajustados.`, recarregar, form.querySelector("[type=submit]"))) f.fechar();
  });
}

function folhaData(p, recarregar) {
  const f = abrirFolha({
    rotulo: "Data da prova",
    html: `
      <h2>Data da prova</h2>
      <p>A prova é no domingo da última semana. Todos os treinos andam junto com a data.</p>
      <form class="sheet-form" novalidate>
        <label class="field">Domingo da prova<input name="d" type="date" value="${p.race_date}"></label>
        <p class="form-error" role="alert" data-erro hidden></p>
        <button type="submit" class="btn press">Mudar a data</button>
      </form>`,
  });
  const form = f.el.querySelector("form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = form.elements.d.value;
    const erro = form.querySelector("[data-erro]");
    if (!v || dataLocal(v).getDay() !== 0) {
      erro.textContent = "Escolha um domingo.";
      erro.hidden = false;
      return;
    }
    if (await mudarPlano(p, { race_date: v }, "Data da prova mudada. Os treinos foram junto.", recarregar, form.querySelector("[type=submit]"))) f.fechar();
  });
}

function folhaTeste(p, t, recarregar) {
  const f = abrirFolha({
    rotulo: t.nome,
    html: `
      <h2>${esc(t.nome)}</h2>
      <p>O tempo dos ${num(t.distancia_m / 1000, 0)} km, sem o aquecimento. ${t.auto_s ? `Da corrida do Garmin: <b class="num">${duracao(t.auto_s)}</b>.` : ""}</p>
      <form class="sheet-form" novalidate>
        <label class="field">Tempo (mm:ss ou h:mm:ss)<input name="t" inputmode="numeric" value="${t.fonte === "manual" ? duracao(t.tempo_s) : ""}" placeholder="${t.chave === "5k" ? "20:30" : t.chave === "10k" ? "42:00" : "1:05:00"}" autocomplete="off"></label>
        <p class="form-error" role="alert" data-erro hidden></p>
        <button type="submit" class="btn press">Salvar</button>
        ${t.fonte === "manual" ? `<button type="button" class="btn-link press" data-limpar>${t.auto_s ? "Usar o tempo do Garmin" : "Apagar o tempo digitado"}</button>` : ""}
      </form>`,
  });
  const form = f.el.querySelector("form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const s = lerDuracao(form.elements.t.value);
    const erro = form.querySelector("[data-erro]");
    if (!s || s < 6 * 60 || s > 3 * 3600) {
      erro.textContent = "Use o formato 20:30.";
      erro.hidden = false;
      form.elements.t.setAttribute("aria-invalid", "true");
      return;
    }
    if (await mudarPlano(p, { testes: { [t.chave]: s } }, "Tempo do teste salvo.", recarregar, form.querySelector("[type=submit]"))) f.fechar();
  });
  form.querySelector("[data-limpar]")?.addEventListener("click", async (e) => {
    if (await mudarPlano(p, { testes: { [t.chave]: null } }, "Tempo digitado apagado.", recarregar, e.currentTarget)) f.fechar();
  });
}

function folhaApagar(p, recarregar) {
  const f = abrirFolha({
    rotulo: "Apagar o plano",
    html: `
      <h2>Apagar o plano?</h2>
      <p>Os ${p.total_treinos} treinos planejados saem do app. As corridas feitas continuam no histórico, e a meta de prova continua em Metas.</p>
      <button type="button" class="btn btn-danger press" data-sim>Apagar o plano</button>
      <button type="button" class="btn-link press" data-nao autofocus>Cancelar</button>`,
  });
  f.el.querySelector("[data-nao]").addEventListener("click", () => f.fechar());
  f.el.querySelector("[data-sim]").addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      await api(`/api/planos/${p.id}`, { method: "DELETE" });
      f.fechar();
      toast("Plano apagado.");
      recarregar();
    } catch (er) {
      b.disabled = false;
      toast(er.message);
    }
  });
}

// ---------------------------------------------------------------- sem plano: criar

function semPlano(d) {
  const m = d.modelos[0];
  const alvo = d.meta_atual && Math.abs(d.meta_atual.race_distance_m - 21097.5) < 1 ? d.meta_atual.target_time_s : 5400;
  return `
    <section class="card rise" style="--i:1;gap:14px" aria-labelledby="pv-modelo">
      <div class="stack" style="gap:4px">
        <span class="eyebrow">Modelo</span>
        <h2 id="pv-modelo" class="card-titulo" style="font-size:22px">${esc(m.nome)} · ${m.semanas} semanas</h2>
        <span class="muted" style="font-size:14px">${esc(m.descricao)} Os ritmos saem do seu tempo alvo e se ajustam se ele mudar. Testes de 5K, 10K e 15K ao longo do caminho.</span>
      </div>
      <ul class="pv-semana-tipo" aria-label="Uma semana do plano">
        <li style="--c:#94A3B8"><b>Ter</b><span>Recovery</span></li>
        <li style="--c:#F97316"><b>Qua</b><span>Tiros</span></li>
        <li style="--c:#A855F7"><b>Sex</b><span>Tempo run</span></li>
        <li style="--c:#2563EB"><b>Dom</b><span>Longão</span></li>
      </ul>
      <form class="stack" style="gap:12px" data-criar novalidate>
        <div class="grid-2">
          <label class="field">Data da prova<input name="data" type="date" value="${d.data_sugerida}" min="${d.hoje}"></label>
          <label class="field">Tempo alvo<input name="alvo" inputmode="numeric" value="${duracao(alvo)}" autocomplete="off"></label>
        </div>
        <p class="pv-previa" data-previa aria-live="polite"></p>
        ${d.conflitos ? `<p class="muted" style="margin:0;font-size:13px">Você tem ${d.conflitos} ${plural(d.conflitos, "treino planejado", "treinos planejados")} nessas datas. ${plural(d.conflitos, "Ele sai", "Eles saem")} e o plano entra no lugar.</p>` : ""}
        <p class="form-error" role="alert" data-erro hidden></p>
        <button type="submit" class="btn press">Criar o plano</button>
      </form>
    </section>`;
}

function ligarCriar(root, d, recarregar) {
  const form = root.querySelector("[data-criar]");
  const el = form.elements;
  const previa = form.querySelector("[data-previa]");
  const erro = form.querySelector("[data-erro]");
  const ler = () => {
    const prova = el.data.value ? dataLocal(el.data.value) : null;
    const s = lerDuracao(el.alvo.value);
    return { prova, s, inicio: prova ? somaDias(prova, -(7 * 26 + 6)) : null };
  };
  const mostrar = () => {
    const { prova, s, inicio } = ler();
    const partes = [];
    if (prova && prova.getDay() !== 0) partes.push("A prova precisa cair num domingo.");
    else if (inicio) partes.push(`Semana 1 começa ${dataCurta(inicio)}.`);
    if (s) partes.push(`Ritmo de prova ${ritmo(s / MEIA_KM)}/km.`);
    previa.textContent = partes.join(" ");
  };
  el.data.addEventListener("input", mostrar);
  el.alvo.addEventListener("input", mostrar);
  mostrar();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    erro.hidden = true;
    form.querySelectorAll("[aria-invalid]").forEach((x) => x.removeAttribute("aria-invalid"));
    const { prova, s } = ler();
    const falhar = (msg, campo) => {
      erro.textContent = msg;
      erro.hidden = false;
      campo.setAttribute("aria-invalid", "true");
      campo.focus();
    };
    if (!prova || prova.getDay() !== 0) return falhar("Escolha um domingo para a prova.", el.data);
    if (!s || s < 55 * 60 || s > 4 * 3600) return falhar("Tempo alvo no formato 1:30:00.", el.alvo);
    const b = form.querySelector("[type=submit]");
    b.disabled = true;
    b.textContent = "Criando…";
    try {
      await api("/api/planos", { method: "POST", body: { modelo: "meia_27", race_date: isoDia(prova), target_time_s: s } });
      toast("Plano criado: 27 semanas, 108 treinos.");
      recarregar();
    } catch (er) {
      b.disabled = false;
      b.textContent = "Criar o plano";
      erro.textContent = er.message;
      erro.hidden = false;
    }
  });
}

// ---------------------------------------------------------------- IA (em construção)

function cartaoIa(i) {
  return `
    <section class="card pv-ia rise" style="--i:${i}" aria-labelledby="pv-ia">
      <div class="row-between" style="align-items:flex-start;gap:10px">
        <div class="stack" style="gap:4px">
          <h2 id="pv-ia" class="card-titulo">Gerar plano com IA</h2>
          <span class="muted" style="font-size:14px">Conte a prova, o tempo que você quer e quantos dias corre por semana: a IA monta as semanas, os testes e os ritmos.</span>
        </div>
        <span class="pv-obra">Em construção</span>
      </div>
      <button type="button" class="btn-outline press" style="justify-content:center" data-ia>Ver como vai funcionar</button>
    </section>`;
}

function folhaIa(p) {
  const DIST = [{ valor: "5k", texto: "5K" }, { valor: "10k", texto: "10K" }, { valor: "meia", texto: "Meia" }, { valor: "maratona", texto: "Maratona" }];
  let distancia = "meia";
  const f = abrirFolha({
    rotulo: "Gerar plano com IA",
    html: `
      <h2>Gerar plano com IA <span class="pv-obra">Em construção</span></h2>
      <p>Ainda não gera o plano. Os dados abaixo são o que a IA vai usar.</p>
      <form class="sheet-form folha-alta" novalidate>
        ${segmentado({ rotulo: "Distância", opcoes: DIST, atual: distancia, cls: "seg-cheio" })}
        <div class="grid-2">
          <label class="field">Data da prova<input name="data" type="date" value="${p ? p.race_date : ""}"></label>
          <label class="field">Tempo alvo<input name="alvo" inputmode="numeric" placeholder="1:30:00" value="${p ? duracao(p.target_time_s) : ""}" autocomplete="off"></label>
        </div>
        <div class="grid-2">
          <label class="field">Dias por semana<input name="dias" inputmode="numeric" value="4" autocomplete="off"></label>
          <label class="field">Km por semana hoje<input name="km" inputmode="decimal" placeholder="30" autocomplete="off"></label>
        </div>
        <label class="field">Observações<textarea name="obs" rows="2" maxlength="2000" placeholder="Ex.: não corro às segundas; joelho sensível em descidas"></textarea></label>
        <p class="pv-ia-msg" role="status" data-msg hidden></p>
        <button type="submit" class="btn press">Gerar plano</button>
      </form>`,
  });
  ligarSegmentado(f.el.querySelector(".seg"), (v) => { distancia = v; });
  const form = f.el.querySelector("form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const el = form.elements;
    const msg = form.querySelector("[data-msg]");
    const b = form.querySelector("[type=submit]");
    b.disabled = true;
    try {
      await api("/api/planos/gerar", {
        method: "POST",
        body: {
          distancia, race_date: el.data.value || isoDia(somaDias(new Date(), 180)),
          target_time_s: lerDuracao(el.alvo.value), dias_por_semana: Math.min(7, Math.max(2, Number(el.dias.value) || 4)),
          km_semana_atual: lerNumero(el.km.value), observacoes: el.obs.value.trim() || null,
        },
      });
    } catch (er) {
      msg.textContent = er.status === 501
        ? "Em construção: quando ficar pronto, a IA monta o plano com esses dados. Por enquanto, use o modelo da meia maratona."
        : er.message;
      msg.hidden = false;
      if (!reduzMovimento()) msg.animate([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
    } finally {
      b.disabled = false;
    }
  });
}
