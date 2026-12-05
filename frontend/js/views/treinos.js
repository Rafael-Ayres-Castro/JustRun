// Treinos: filtro por tipo, calendário do mês, totais de 30 dias e lista por semana.
import { icons } from "../icons.js";
import * as mock from "../mock.js";
import { ligarSegmentado, segmentado } from "../ui.js";
import { MESES, MESES_CURTOS, esc, horas, inicioDaSemana, km, num, ritmo, somaDias } from "../util.js";
import { linhaTreino } from "./partes.js";

const FILTROS = [
  { valor: "todos", texto: "Todos" },
  { valor: "longao", texto: "Longão" },
  { valor: "tempo", texto: "Tempo" },
  { valor: "intervalado", texto: "Intervalado" },
];

// Fica entre visitas: voltar do detalhe mantém filtro, mês e quantas semanas estavam abertas
const hojeD = new Date();
const estado = { filtro: "todos", ano: hojeD.getFullYear(), mes: hojeD.getMonth(), semanas: 4 };

export async function treinos(root) {
  root.innerHTML = `
    <main class="screen">
      <header class="screen-header rise" style="--i:0;align-items:center">
        <h1 class="screen-title">Treinos</h1>
        <a href="#/anotar/novo" class="round-btn press" aria-label="Adicionar treino manual">${icons.plus({ size: 22 })}</a>
      </header>
      <div class="rise" style="--i:1">${segmentado({ rotulo: "Filtrar por tipo", opcoes: FILTROS, atual: estado.filtro })}</div>
      <div class="stack" style="gap:14px" data-corpo></div>
    </main>`;

  const corpo = root.querySelector("[data-corpo]");
  let pedido = 0;

  const desenhar = async ({ entrada = false, soCalendario = false } = {}) => {
    const meu = ++pedido;
    const d = await mock.treinos(estado);
    if (meu !== pedido) return;
    if (soCalendario) {
      corpo.querySelector("[data-cal]").outerHTML = calendario(d, entrada);
    } else {
      corpo.innerHTML = calendario(d, entrada) + totais(d.totais, entrada) + semanas(d.semanas, entrada);
    }
  };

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
      desenhar();
      return;
    }
    const m = new Date(estado.ano, estado.mes + (b.dataset.acao === "prox" ? 1 : -1), 1);
    estado.ano = m.getFullYear();
    estado.mes = m.getMonth();
    desenhar({ soCalendario: true }).then(() => corpo.querySelector(`[data-acao="${b.dataset.acao}"]:not(:disabled)`)?.focus());
  });

  await desenhar({ entrada: true });
}

function calendario(d, entrada) {
  const { ano, mes, dias } = d.calendario;
  const atual = new Date(ano, mes, 1);
  const podeVoltar = atual > d.limites.min;
  const podeAvancar = new Date(ano, mes + 1, 1) <= d.limites.max;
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

function tituloSemana(inicio) {
  const esta = inicioDaSemana();
  if (+inicio === +esta) return "Esta semana";
  if (+inicio === +somaDias(esta, -7)) return "Semana passada";
  const fim = somaDias(inicio, 6);
  return inicio.getMonth() === fim.getMonth()
    ? `${inicio.getDate()} – ${fim.getDate()} ${MESES_CURTOS[fim.getMonth()]}`
    : `${inicio.getDate()} ${MESES_CURTOS[inicio.getMonth()]} – ${fim.getDate()} ${MESES_CURTOS[fim.getMonth()]}`;
}

function semanas(lista, entrada) {
  if (!lista.length) {
    return `<section class="card"><p class="placeholder">Nenhum treino deste tipo ainda.</p></section>`;
  }
  const visiveis = lista.slice(0, estado.semanas);
  return visiveis.map((s, i) => `
    <div class="list-head${entrada && i < 2 ? " rise" : ""}" style="--i:${5 + i}">
      <h2>${tituloSemana(s.inicio)}</h2><span class="num muted" style="font-size:13px">${num(s.km)} km</span>
    </div>
    <section class="card list-card${entrada && i < 2 ? " rise" : ""}" style="--i:${5 + i}">
      ${s.runs.map(linhaTreino).join("")}
    </section>`).join("")
    + (lista.length > visiveis.length
      ? `<button type="button" class="btn-link press" data-acao="mais" style="align-self:center">Mostrar semanas anteriores</button>`
      : "");
}

