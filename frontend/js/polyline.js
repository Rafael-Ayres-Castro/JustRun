// Percursos: polyline codificada (formato do Google, precisão 5) e cálculos sobre [lat, lng].

export function decode(str, precisao = 5) {
  const fator = 10 ** precisao;
  const pts = [];
  let i = 0, lat = 0, lng = 0;
  const proximo = () => {
    let res = 0, shift = 0, b;
    do {
      b = str.charCodeAt(i++) - 63;
      res |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return res & 1 ? ~(res >> 1) : res >> 1;
  };
  while (i < str.length) {
    lat += proximo();
    lng += proximo();
    pts.push([lat / fator, lng / fator]);
  }
  return pts;
}

const RAD = Math.PI / 180;

export function distancia(a, b) {
  const p1 = a[0] * RAD, p2 = b[0] * RAD;
  const dp = p2 - p1, dl = (b[1] - a[1]) * RAD;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

export function comprimento(pts) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += distancia(pts[i - 1], pts[i]);
  return total;
}

// Trecho do início até a fração f (0..1) do comprimento total
export function cortar(pts, f) {
  if (f >= 1) return pts.slice();
  const alvo = comprimento(pts) * Math.max(0, f);
  const out = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = distancia(pts[i - 1], pts[i]);
    if (acc + d >= alvo) {
      const t = d ? (alvo - acc) / d : 0;
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
      return out;
    }
    acc += d;
    out.push(pts[i]);
  }
  return out;
}

// Ponto na fração f do percurso
export const pontoEm = (pts, f) => cortar(pts, f).at(-1);

// Miniatura: o percurso como "d" de um path SVG, centralizado num quadrado de lado `lado`
export function svgPath(pts, lado = 36, margem = 5) {
  if (!pts?.length) return "";
  const k = Math.cos(pts[0][0] * RAD);
  const xy = pts.map(([la, ln]) => [ln * k, -la]);
  const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const escala = (lado - margem * 2) / Math.max(maxX - minX, maxY - minY, 1e-9);
  const ox = (lado - (maxX - minX) * escala) / 2, oy = (lado - (maxY - minY) * escala) / 2;
  return xy.map(([x, y], i) => `${i ? "L" : "M"}${(ox + (x - minX) * escala).toFixed(1)} ${(oy + (y - minY) * escala).toFixed(1)}`).join(" ");
}

// Miniatura num retângulo (cards do feed e imagem para compartilhar): mesma escala nos dois eixos,
// centralizada. Devolve os pontos já em coordenadas do retângulo.
export function projetar(pts, largura, altura, margem = 12) {
  if (!pts?.length) return [];
  const k = Math.cos(pts[0][0] * RAD);
  const xy = pts.map(([la, ln]) => [ln * k, -la]);
  const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const escala = Math.min((largura - margem * 2) / Math.max(maxX - minX, 1e-9), (altura - margem * 2) / Math.max(maxY - minY, 1e-9));
  const ox = (largura - (maxX - minX) * escala) / 2, oy = (altura - (maxY - minY) * escala) / 2;
  return xy.map(([x, y]) => [ox + (x - minX) * escala, oy + (y - minY) * escala]);
}

export const svgPathRet = (pts, largura, altura, margem) =>
  projetar(pts, largura, altura, margem).map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
