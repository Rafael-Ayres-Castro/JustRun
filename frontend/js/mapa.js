// Mapas com Leaflet (window.L, carregado em index.html) e tiles do OpenStreetMap.
import { desenharTraco } from "./anim.js";
import { pontoEm } from "./polyline.js";

export const CAMADAS = {
  padrao: { url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", nome: "Padrão" },
  humanitario: { url: "https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png", nome: "Humanitário" },
};
const ATRIB = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

// crossOrigin: o tile vem com CORS, e o service worker consegue guardá-lo para usar sem internet
// (uma resposta opaca não diz se deu certo e ocupa muito mais espaço no cache)
const TILE = { maxZoom: 19, attribution: ATRIB, crossOrigin: true };

const AZUL = "#2563EB";

// interativo: arrastar e pinçar (corrida ao vivo).
// "pinca": só o zoom com dois dedos; um dedo continua rolando a página (detalhe do treino).
// false: imagem estática (cards).
export function criarMapa(el, { interativo = false } = {}) {
  const tudo = interativo === true;
  const map = L.map(el, {
    zoomControl: false,
    attributionControl: true,
    dragging: tudo,
    touchZoom: tudo ? true : interativo === "pinca" ? "center" : false,
    doubleClickZoom: tudo ? true : interativo === "pinca" ? "center" : false,
    scrollWheelZoom: false,
    boxZoom: false,
    keyboard: false,
    tap: false,
    zoomSnap: 0.25,
    fadeAnimation: true,
  });
  map.attributionControl.setPrefix(false);
  map.camada = L.tileLayer(CAMADAS.padrao.url, TILE).addTo(map);
  return map;
}

export function trocarCamada(map, chave) {
  map.removeLayer(map.camada);
  map.camada = L.tileLayer(CAMADAS[chave].url, TILE).addTo(map);
  map.camada.bringToBack();
}

// Traça o percurso com uma borda branca por baixo (legível sobre o mapa colorido)
// e anima o desenho, como o .route do design.
// `ajuste` vai para o fitBounds (padding, paddingTopLeft, paddingBottomRight); null não enquadra.
export function tracarRota(map, pts, { animar = true, ajuste = { padding: [24, 24] }, peso = 5, duracao = 1200, atraso = 200 } = {}) {
  if (ajuste) map.fitBounds(L.latLngBounds(pts), { ...ajuste, animate: false });
  const borda = L.polyline(pts, { color: "#fff", weight: peso + 4, opacity: 0.9, lineCap: "round", lineJoin: "round", interactive: false }).addTo(map);
  const linha = L.polyline(pts, { color: AZUL, weight: peso, lineCap: "round", lineJoin: "round", interactive: false }).addTo(map);
  const inicio = L.circleMarker(pts[0], { radius: 6, color: AZUL, weight: 3, fillColor: "#fff", fillOpacity: 1, interactive: false }).addTo(map);
  if (animar) {
    desenharTraco(borda.getElement(), { duracao, atraso });
    desenharTraco(linha.getElement(), { duracao, atraso });
  }
  return { borda, linha, inicio };
}

// Marcadores numerados a cada `passo` km. Cada um aparece quando o traço passa por ele.
export function marcadoresKm(map, pts, totalKm, { passo = 2, duracao = 1400, atraso = 150 } = {}) {
  for (let k = passo; k < totalKm; k += passo) {
    const f = k / totalKm;
    // posição aproximada no tempo do ease-in-out: basta para o marcador surgir junto do traço
    const t = f < 0.5 ? Math.cbrt(f / 4) : 1 - Math.cbrt((1 - f) / 4);
    L.marker(pontoEm(pts, f), {
      interactive: false, keyboard: false,
      icon: L.divIcon({
        className: "km-mark",
        html: `<span style="animation-delay:${Math.round(atraso + t * duracao)}ms">${k}</span>`,
        iconSize: [22, 22],
      }),
    }).addTo(map);
  }
}

// Posição atual na corrida ao vivo: ponto azul com seta e pulso
export function marcadorPosicao(pos) {
  return L.marker(pos, {
    interactive: false, keyboard: false, zIndexOffset: 1000,
    icon: L.divIcon({
      className: "pos-mark",
      html: '<span class="pos-halo"></span><span class="pos-pulse"></span><span class="pos-dot"><svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true"><path d="M7 1 L13.5 15 L7 11.5 L0.5 15 Z" fill="#fff"/></svg></span>',
      iconSize: [48, 48],
    }),
  });
}
