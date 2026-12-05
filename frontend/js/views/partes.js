// Pedaços de HTML usados por mais de uma tela.
import { decode, svgPath } from "../polyline.js";
import { DIAS_CURTOS, diaMes, esc, hora, km, ritmo } from "../util.js";

// Ícone colorido + valor + rótulo (cards de treino)
export const stat = (icone, valor, rotulo) =>
  `<div class="stat">${icone}<span class="num stat-v">${esc(valor)}</span><span class="stat-l">${esc(rotulo)}</span></div>`;

// Linha da lista de treinos, com a miniatura do percurso em SVG
export function linhaTreino(r) {
  const quando = `${DIAS_CURTOS[r.started_at.getDay()]}, ${diaMes(r.started_at)} · ${hora(r.started_at)} · ${r.tipo_rotulo}`;
  const d = r.percurso ? svgPath(decode(r.percurso), 36, 5) : "";
  return `
    <a href="#/treino/${esc(r.id)}" class="run-row press">
      <span class="run-thumb" aria-hidden="true">${d
        ? `<svg width="36" height="36" viewBox="0 0 36 36" fill="none"><path d="${d}" stroke="#2563EB" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`
        : `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#2563EB" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 12h16M4 6h16M4 18h10"/></svg>`}</span>
      <span class="run-main">
        <span class="run-title">${esc(r.title)}</span>
        <span class="run-when">${esc(quando)}</span>
      </span>
      <span class="run-nums">
        <span class="num run-km">${km(r.distance_m)} km</span>
        <span class="num run-pace">${ritmo(r.avg_pace_s_per_km)}/km</span>
      </span>
    </a>`;
}

// Botão redondo translúcido sobre o mapa
export const botaoMapa = ({ rotulo, icone, href, attrs = "" }) => href
  ? `<a href="${href}" class="map-btn press" aria-label="${esc(rotulo)}" ${attrs}>${icone}</a>`
  : `<button type="button" class="map-btn press" aria-label="${esc(rotulo)}" ${attrs}>${icone}</button>`;

// Tela não encontrada (id inválido)
export const naoEncontrado = (texto, voltar = "#/treinos") => `
  <main class="screen">
    <section class="card rise">
      <h1 style="margin:0;font-size:22px;letter-spacing:-0.02em">Não encontrado</h1>
      <p class="muted" style="margin:0">${esc(texto)}</p>
      <a class="btn press" href="${voltar}">Voltar</a>
    </section>
  </main>`;
