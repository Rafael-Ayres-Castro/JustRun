// Gráficos em SVG: escalas, caminhos com lacunas e a leitura por toque.
//
// Leitura: arrastar o dedo sobre o gráfico escolhe o ponto mais próximo e o cabeçalho do card
// mostra os números dele, como no app Saúde. Ela segue o dedo sem animação (acontece dezenas de
// vezes por gesto; qualquer atraso parece lentidão). Ao soltar, o cabeçalho volta ao resumo.
// Pelo teclado: o gráfico recebe foco e as setas andam entre os pontos.

export const LARGURA = 318;

// Mapeia [d0, d1] em [r0, r1]; com domínio vazio, tudo cai no meio
export function escala([d0, d1], [r0, r1]) {
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
  return (v) => (d1 === d0 ? (r0 + r1) / 2 : r0 + (v - d0) * k);
}

// Linha que pula os pontos nulos (cada trecho contínuo vira um "M ... L ...")
export function caminho(pontos) {
  let d = "";
  let aberto = false;
  for (const p of pontos) {
    if (!p) { aberto = false; continue; }
    d += `${aberto ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)} `;
    aberto = true;
  }
  return d.trim();
}

// Limites "redondos" para o eixo de ritmo (de 15 em 15 s), com folga
export function limitesRitmo(valores) {
  const vs = valores.filter((v) => v != null);
  if (!vs.length) return [270, 360];
  const lo = Math.floor((Math.min(...vs) - 5) / 15) * 15;
  const hi = Math.ceil((Math.max(...vs) + 5) / 15) * 15;
  return [lo, hi === lo ? lo + 15 : hi];
}

// Teto "redondo" para o eixo de km
export function tetoKm(max) {
  if (max <= 0) return 10;
  const passo = max > 60 ? 20 : max > 25 ? 10 : 5;
  return Math.ceil((max * 1.08) / passo) * passo;
}

// Sparkline: caminho dentro de w×h; `inverter` põe os valores menores em cima (ritmo)
export function sparkline(valores, { w = 80, h = 24, inverter = false, pad = 3 } = {}) {
  const vs = valores.filter((v) => v != null);
  if (vs.length < 2) return "";
  const lo = Math.min(...vs), hi = Math.max(...vs);
  const x = escala([0, valores.length - 1], [pad, w - pad]);
  const y = escala(inverter ? [lo, hi] : [hi, lo], [pad, h - pad]);
  return caminho(valores.map((v, i) => (v == null ? null : [x(i), y(v)])));
}

/**
 * Liga a leitura por toque/teclado a um gráfico.
 * @param {HTMLElement} el  elemento que recebe o gesto (contém o <svg>)
 * @param {object} o
 * @param {number[] | (() => number[])} o.xs  posição x de cada ponto, no sistema do viewBox
 *   (uma função quando o gráfico é redesenhado com outro número de pontos)
 * @param {number} [o.largura]  largura do viewBox
 * @param {(i: number|null, origem: "toque"|"teclado") => void} o.aoMudar
 */
export function ligarLeitura(el, { xs: pontos, largura = LARGURA, aoMudar }) {
  const lista = () => (typeof pontos === "function" ? pontos() : pontos);
  let atual = null;
  let ativo = null; // pointerId do dedo que está lendo

  const escolher = (i, origem) => {
    if (i === atual) return;
    atual = i;
    aoMudar(i, origem);
  };

  const indice = (clientX) => {
    const r = el.getBoundingClientRect();
    const vx = ((clientX - r.left) / r.width) * largura;
    const xs = lista();
    let melhor = 0;
    xs.forEach((x, i) => { if (Math.abs(x - vx) < Math.abs(xs[melhor] - vx)) melhor = i; });
    return melhor;
  };

  el.addEventListener("pointerdown", (e) => {
    if (ativo !== null || (e.pointerType === "mouse" && e.button !== 0)) return; // um dedo só
    ativo = e.pointerId;
    el.setPointerCapture(e.pointerId);
    escolher(indice(e.clientX), "toque");
  });
  el.addEventListener("pointermove", (e) => {
    if (e.pointerId === ativo) escolher(indice(e.clientX), "toque");
  });
  const soltar = (e) => {
    if (e.pointerId !== ativo) return;
    ativo = null;
    escolher(null, "toque");
  };
  el.addEventListener("pointerup", soltar);
  el.addEventListener("pointercancel", soltar); // o gesto virou rolagem vertical

  el.addEventListener("keydown", (e) => {
    const ultimo = lista().length - 1;
    const base = atual ?? ultimo + 1;
    const alvo = { ArrowRight: Math.min(ultimo, (atual ?? -1) + 1), ArrowLeft: Math.max(0, base - 1), Home: 0, End: ultimo }[e.key];
    if (e.key === "Escape") return escolher(null, "teclado");
    if (alvo === undefined) return;
    e.preventDefault();
    escolher(alvo, "teclado");
  });
  el.addEventListener("blur", () => escolher(null, "teclado"));
  // O gráfico foi redesenhado: a leitura recomeça do resumo
  return { esquecer() { atual = null; } };
}
