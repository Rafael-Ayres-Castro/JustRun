// Treinos: filtro por tipo, calendário do mês, totais de 30 dias e lista por semana.
import { api } from "../api.js";
import { icons } from "../icons.js";
import { ligarSegmentado, segmentado, toast } from "../ui.js";
import { MESES, MESES_CURTOS, dataLocal, esc, horas, inicioDaSemana, km, num, ritmo, somaDias } from "../util.js";
import { linhaTreino } from "./partes.js";

const FILTROS = [
  { valor: "todos", texto: "Todos" },
  { valor: "recovery", texto: "Recovery" },
  { valor: "longao", texto: "Longão" },
  { valor: "velocidade", texto: "Veloc." },
  { valor: "tempo", texto: "Tempo" },
];

// Fica entre visitas: voltar do detalhe mantém filtro, mês e quantas semanas estavam abertas
const hojeD = new Date();
const estado = { filtro: "todos", ano: hojeD.getFullYear(), mes: hojeD.getMonth(), semanas: 4 };

const pedirCalendario = (signal) =>
  api(`/api/telas/calendario?ano=${estado.ano}&mes=${estado.mes + 1}&filtro=${estado.filtro}`, { signal });
const pedirLista = (signal) => api(`/api/telas/treinos?filtro=${estado.filtro}&semanas=${estado.semanas}`, { signal });

export async function treinos(root, { signal }) {
  // Os dois pedidos saem juntos, antes de montar a tela
  const [cal0, lista0] = await Promise.all([pedirCalendario(signal), pedirLista(signal)]);

  root.innerHTML = `
    <main class="screen">
      <header class="screen-header rise" style="--i:0;align-items:center">
        <h1 class="screen-title">Treinos</h1>
        <div class="row" style="gap:8px">
          <a href="#/plano" class="pill press" style="height:44px">${icons.calendar({ size: 18 })}Plano</a>
          <a href="#/anotar/novo" class="round-btn press" aria-label="Adicionar treino manual">${icons.plus({ size: 22 })}</a>
        </div>
      </header>
      <div class="rise" style="--i:1">${segmentado({ rotulo: "Filtrar por tipo", opcoes: FILTROS, atual: estado.filtro })}</div>
      <div class="stack" style="gap:14px" data-corpo></div>
    </main>`;

  const corpo = root.querySelector("[data-corpo]");
  let pedido = 0;

  // `soCalendario`: troca de mês; `soLista`: "mostrar semanas anteriores"
  const desenhar = async ({ soCalendario = false, soLista = false } = {}) => {
    const meu = ++pedido;
    try {
      const [cal, lista] = await Promise.all([
        soLista ? null : pedirCalendario(signal),
        soCalendario ? null : pedirLista(signal),
      ]);
      if (meu !== pedido) return;
      if (soCalendario) corpo.querySelector("[data-cal]").outerHTML = calendario(cal, false);
      else if (soLista) corpo.querySelector("[data-lista]").innerHTML = semanas(lista, false);
      else corpo.innerHTML = conteudo(cal, lista, false);
    } catch (e) {
      if (e.name !== "AbortError") toast("Não foi possível atualizar. Tente de novo.");
    }
  };

  corpo.innerHTML = conteudo(cal0, lista0, true);

  ligarSegmentado(root.querySelector(".seg"), (valor) => {
    estado.filtro = valor;
    estado.semanas = 4;
    desenhar();
  });

  corpo.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-acao]");
    if (!b || b.disabled) return;
    if (b.dataset.acao === "mais") {
      estado.semanas += 4;
      b.disabled = true;
      b.textContent = "Carregando…";
      desenhar({ soLista: true });
      return;
    }
    const m = new Date(estado.ano, estado.mes + (b.dataset.acao === "prox" ? 1 : -1), 1);
    estado.ano = m.getFullYear();
    estado.mes = m.getMonth();
    desenhar({ soCalendario: true }).then(() => corpo.querySelector(`[data-acao="${b.dataset.acao}"]:not(:disabled)`)?.focus());
  });
}

const conteudo = (cal, lista, entrada) =>
  calendario(cal, entrada) + totais(lista.totais, entrada) + `<div class="stack" style="gap:14px" data-lista>${semanas(lista, entrada)}</div>`;

// "2025-11" → índice de mês comparável (ano·12 + mês)
const indiceMes = (txt) => {
  const [a, m] = txt.split("-").map(Number);
  return a * 12 + m - 1;
};

function calendario(d, entrada) {
  const { ano, dias } = d;
  const mes = d.mes - 1; // a API conta os meses de 1 a 12
  const atual = ano * 12 + mes;
  const podeVoltar = atual > indiceMes(d.limites.min);
  const podeAvancar = atual < indiceMes(d.limites.max);
  const titulo = `${MESES[mes][0].toUpperCase()}${MESES[mes].slice(1)} ${ano}`;

  const celulas = dias.map((x, i) => {
    let dot = "";
    let cls = "cal-num";
    if (x.km) {
      const t = Math.min(40, Math.round(24 + x.km * 1.4));
      dot = `<span class="cal-dot feito${x.hoje ? " hoje" : ""}" style="--s:${t}px;animation-delay:${i * 12}ms"></span>`;
      cls += " on";
    } else if (x.planejado) {
      dot = `<span class="cal-dot plan" style="--s:38px;animation-delay:${i * 12}ms"></span>`;
    } else if (x.hoje) {
      dot = `<span class="cal-dot hoje" style="--s:36px;animation-delay:${i * 12}ms"></span>`;
    }
    if (!x.doMes) cls += " fora";
    else if (x.futuro && !x.hoje) cls += " futuro";
    if (x.hoje) cls += " forte";
    const num = `${dot}<span class="${cls} num">${x.n}</span>`;
    if (x.run_id) {
      return `<a class="cal-cell press" href="#/treino/${esc(x.run_id)}" aria-label="${x.n} de ${MESES[mes]}: ${km(x.km * 1000)} km">${num}</a>`;
    }
    const rot = x.planejado ? ` aria-label="${x.n} de ${MESES[mes]}: ${esc(x.planejado.title)} (planejado)"` : x.doMes ? "" : ' aria-hidden="true"';
    return `<div class="cal-cell"${rot}>${num}</div>`;
  }).join("");

  return `
    <section class="card${entrada ? " rise" : ""}" style="--i:2" data-cal aria-label="Calendário">
      <div class="row-between">
        <h2>${titulo}</h2>
        <div class="row" style="gap:4px">
          <button type="button" class="sq-btn press" data-acao="ant" aria-label="Mês anterior" ${podeVoltar ? "" : "disabled"}>${icons.back({ size: 18 })}</button>
          <button type="button" class="sq-btn press" data-acao="prox" aria-label="Próximo mês" ${podeAvancar ? "" : "disabled"}>${icons.next({ size: 18 })}</button>
        </div>
      </div>
      <div class="cal-grid cal-head" aria-hidden="true"><span>S</span><span>T</span><span>Q</span><span>Q</span><span>S</span><span>S</span><span>D</span></div>
      <div class="cal-grid">${celulas}</div>
      <div class="cal-legend">
        <span><span class="lg feito" aria-hidden="true"></span>Feito (tamanho = km)</span>
        <span><span class="lg plan" aria-hidden="true"></span>Planejado</span>
      </div>
    </section>`;
}

function totais(t, entrada) {
  const r = entrada ? " rise" : "";
  return `
    <section class="grid-2" aria-label="Últimos 30 dias">
      <div class="mini-card${r}" style="--i:3"><span class="mini-l">Últimos 30 dias</span><span class="num mini-v">${num(t.distance_m / 1000)} km</span></div>
      <div class="mini-card${r}" style="--i:3"><span class="mini-l">Treinos</span><span class="num mini-v">${t.treinos}</span></div>
      <div class="mini-card${r}" style="--i:4"><span class="mini-l">Tempo total</span><span class="num mini-v">${horas(t.duration_s)}</span></div>
      <div class="mini-card${r}" style="--i:4"><span class="mini-l">Ritmo médio</span><span class="num mini-v">${t.pace ? ritmo(t.pace) : "—"}</span></div>
    </section>`;
}

function tituloSemana(iso) {
  const inicio = dataLocal(iso);
  const esta = inicioDaSemana();
  if (+inicio === +esta) return "Esta semana";
  if (+inicio === +somaDias(esta, -7)) return "Semana passada";
  const fim = somaDias(inicio, 6);
  return inicio.getMonth() === fim.getMonth()
    ? `${inicio.getDate()} – ${fim.getDate()} ${MESES_CURTOS[fim.getMonth()]}`
    : `${inicio.getDate()} ${MESES_CURTOS[inicio.getMonth()]} – ${fim.getDate()} ${MESES_CURTOS[fim.getMonth()]}`;
}

function semanas(d, entrada) {
  if (!d.semanas.length) {
    return `<section class="card"><p class="placeholder">${estado.filtro === "todos" ? "Nenhum treino ainda." : "Nenhum treino deste tipo ainda."}</p></section>`;
  }
  return d.semanas.map((s, i) => `
    <div class="list-head${entrada && i < 2 ? " rise" : ""}" style="--i:${5 + i}">
      <h2>${tituloSemana(s.inicio)}</h2><span class="num muted" style="font-size:13px">${num(s.km)} km</span>
    </div>
    <section class="card list-card${entrada && i < 2 ? " rise" : ""}" style="--i:${5 + i}">
      ${s.runs.map(linhaTreino).join("")}
    </section>`).join("")
    + (d.tem_mais
      ? `<button type="button" class="btn-link press" data-acao="mais" style="align-self:center">Mostrar semanas anteriores</button>`
      : "");
}

