// Animações feitas em JS. As de CSS (.rise, .bar, .fill, .split, .cal-dot) ficam no CSS.

export const EASE_IN_OUT = "cubic-bezier(0.77, 0, 0.175, 1)";

export const reduzMovimento = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Desenha o traço de um <path> (stroke-dashoffset), como o .route do design.
// Usa o comprimento real em vez de pathLength="1", que o Safari trata mal em alguns casos,
// e tira o dasharray no fim para o traço não quebrar se o mapa mudar de zoom depois.
export function desenharTraco(path, { duracao = 1200, atraso = 200 } = {}) {
  if (!path || reduzMovimento()) return null;
  const len = path.getTotalLength();
  if (!len) return null;
  path.style.strokeDasharray = `${len} ${len}`;
  const a = path.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], {
    duration: duracao, delay: atraso, easing: EASE_IN_OUT, fill: "backwards",
  });
  a.finished.then(() => { path.style.strokeDasharray = ""; }, () => {});
  return a;
}
