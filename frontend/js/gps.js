// Gravação da corrida pelo GPS do celular.
//
// Vive fora das telas: navegar pelo app não para a gravação. O estado fica no localStorage,
// então recarregar a página (ou o iOS matar o app) não perde a corrida: ao abrir de novo,
// ela continua de onde estava. Limite do iOS: com a tela travada o PWA não recebe GPS;
// o trecho sem pontos vira uma reta entre o último ponto e o primeiro depois de destravar.
//
// Tempos dos pontos são em segundos de movimento (as pausas já descontadas); a distância
// só soma dentro de cada trecho entre pausas. O backend refaz as contas a partir dos pontos.
import { distancia } from "./polyline.js";

const CHAVE = "justrun.corrida";
const CHAVE_POS = "justrun.ultimaPosicao";

export const PRECISAO_MAX_M = 25; // pontos com precisão pior que isto são descartados
const PASSO_MIN_M = 4;            // abaixo disto é ruído de quem está parado
const VELOCIDADE_MAX = 9;         // m/s; acima disto o ponto é um salto do GPS
const JANELA_RITMO_S = 30;        // ritmo atual: média dos últimos 30 s
export const DISTANCIA_MINIMA_M = 50;

let c = carregar();
let watchId = null;
let wakeLock = null;
let leitura = null;   // última leitura do GPS, gravando ou não: { lat, lon, acc, em }
let erroGps = null;   // "negado" | "indisponivel" | null
let salvoEm = 0;
const ouvintes = new Set();

function carregar() {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE));
    return v && Array.isArray(v.trechos) ? v : null;
  } catch {
    return null;
  }
}

function persistir(forcar = false) {
  if (!c) {
    localStorage.removeItem(CHAVE);
    return;
  }
  // Escrever ~100 KB de pontos a cada segundo pesa: grava a cada 5 s e nas mudanças de estado
  if (!forcar && Date.now() - salvoEm < 5000) return;
  salvoEm = Date.now();
  try {
    localStorage.setItem(CHAVE, JSON.stringify(c));
  } catch (e) {
    console.error("Não consegui guardar a corrida", e);
  }
}

const avisar = () => ouvintes.forEach((fn) => fn());

export function ouvir(fn) {
  ouvintes.add(fn);
  return () => ouvintes.delete(fn);
}

// ---------------------------------------------------------------- leitura do estado

export const corridaAtiva = () => c;
export const ultimaLeitura = () => leitura;
export const erroDoGps = () => erroGps;

export function ultimaPosicao() {
  if (leitura) return [leitura.lat, leitura.lon];
  try {
    return JSON.parse(localStorage.getItem(CHAVE_POS));
  } catch {
    return null;
  }
}

export const movimentoS = (x = c) => (x ? x.base_s + (x.desde ? (Date.now() - x.desde) / 1000 : 0) : 0);

export function resumoCorrida(x = c) {
  return { distancia_m: x?.distancia_m ?? 0, movimento_s: movimentoS(x) };
}

// Todos os pontos em sequência, para desenhar no mapa
export const percurso = (x = c) => (x ? x.trechos.flat().map((p) => [p[0], p[1]]) : []);

// Ritmo (s/km) dos últimos 30 s; null se a pessoa está parada ou ainda não há pontos
export function ritmoAtual() {
  if (!c || c.estado !== "correndo") return null;
  const t = c.trechos.at(-1);
  if (!t || t.length < 2) return null;
  const agora = movimentoS();
  if (agora - t.at(-1)[2] > 15) return null; // sem ponto novo há 15 s: parado ou sem sinal
  let d = 0;
  let i = t.length - 1;
  while (i > 0 && agora - t[i - 1][2] <= JANELA_RITMO_S) {
    d += distancia(t[i - 1], t[i]);
    i--;
  }
  const dt = t.at(-1)[2] - t[i][2];
  if (d < 20 || dt <= 0) return null;
  return dt / (d / 1000);
}

// ---------------------------------------------------------------- GPS

function aoLer(pos) {
  const { latitude: lat, longitude: lon, accuracy: acc } = pos.coords;
  leitura = { lat, lon, acc, em: Date.now() };
  erroGps = null;
  localStorage.setItem(CHAVE_POS, JSON.stringify([lat, lon]));
  if (c?.estado === "correndo" && acc <= PRECISAO_MAX_M) adicionar(lat, lon);
  avisar();
}

function aoFalhar(err) {
  erroGps = err.code === err.PERMISSION_DENIED ? "negado" : "indisponivel";
  avisar();
}

export function ligarGps() {
  if (watchId != null) return;
  if (!("geolocation" in navigator)) {
    erroGps = "indisponivel";
    return;
  }
  watchId = navigator.geolocation.watchPosition(aoLer, aoFalhar, {
    enableHighAccuracy: true, maximumAge: 0, timeout: 20000,
  });
}

export function desligarGps() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
}

function adicionar(lat, lon) {
  const t = Math.round(movimentoS() * 10) / 10;
  const trecho = c.trechos.at(-1);
  const ult = trecho.at(-1);
  if (ult) {
    const d = distancia(ult, [lat, lon]);
    const dt = t - ult[2];
    if (d < PASSO_MIN_M || dt <= 0 || d / dt > VELOCIDADE_MAX) return;
    const antes = c.distancia_m;
    c.distancia_m += d;
    // Fechou um km: interpola o instante exato da virada
    const km = Math.floor(c.distancia_m / 1000);
    if (km > Math.floor(antes / 1000)) {
      const virada = ult[2] + ((km * 1000 - antes) / d) * dt;
      c.km.push({ indice: km, ritmo: virada - c.inicio_km_s });
      c.inicio_km_s = virada;
    }
  }
  trecho.push([lat, lon, t]);
  persistir();
}

// ---------------------------------------------------------------- tela acesa

async function manterTelaAcesa() {
  if (!("wakeLock" in navigator) || wakeLock || document.visibilityState !== "visible") return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => { wakeLock = null; });
  } catch {
    wakeLock = null; // modo de economia de energia ou navegador sem suporte
  }
}

function liberarTela() {
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}

document.addEventListener("visibilitychange", () => {
  if (!c) return;
  if (document.visibilityState === "hidden") persistir(true);
  else if (c.estado === "correndo") manterTelaAcesa(); // o iOS solta o wake lock ao sair do app
});

// ---------------------------------------------------------------- ações

function novoId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // fora de HTTPS não há randomUUID; getRandomValues existe
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// cfg: { run_type, titulo, planned_id, planejado_m, alvo: [min, max] | null }
export function iniciar(cfg) {
  c = {
    id: novoId(), criado_em: Date.now(), ...cfg,
    estado: "correndo", trechos: [[]], base_s: 0, desde: Date.now(),
    distancia_m: 0, km: [], inicio_km_s: 0, voltas: [], fim_em: null,
  };
  if (leitura && leitura.acc <= PRECISAO_MAX_M && Date.now() - leitura.em < 10000) adicionar(leitura.lat, leitura.lon);
  ligarGps();
  manterTelaAcesa();
  persistir(true);
  avisar();
}

export function pausar() {
  if (c?.estado !== "correndo") return;
  c.base_s = movimentoS();
  c.desde = null;
  c.estado = "pausada";
  liberarTela();
  persistir(true);
  avisar();
}

export function retomar() {
  if (c?.estado !== "pausada") return;
  c.desde = Date.now();
  c.estado = "correndo";
  c.trechos.push([]); // a distância entre as pausas não conta
  ligarGps();
  manterTelaAcesa();
  persistir(true);
  avisar();
}

export function marcarVolta() {
  if (!c || c.estado === "finalizada") return 0;
  c.voltas.push(Math.round(movimentoS()));
  persistir(true);
  return c.voltas.length;
}

// Para de gravar; a corrida fica guardada até ser salva (ou descartada)
export function finalizar() {
  if (!c || c.estado === "finalizada") return;
  c.base_s = movimentoS();
  c.desde = null;
  c.estado = "finalizada";
  c.fim_em = Date.now();
  desligarGps();
  liberarTela();
  persistir(true);
  avisar();
}

export function descartar() {
  c = null;
  desligarGps();
  liberarTela();
  persistir(true);
  avisar();
}

// O corpo de POST /api/runs/gps
export function payload(x = c) {
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  return {
    id: x.id,
    started_at: new Date(x.criado_em).toISOString(),
    run_type: x.run_type,
    title: x.titulo || null,
    planned_workout_id: x.planned_id || null,
    trechos: x.trechos.filter((t) => t.length).map((t) => t.map(([la, lo, s]) => [r6(la), r6(lo), s])),
    duration_s: Math.max(1, Math.round(movimentoS(x))),
    elapsed_s: Math.max(1, Math.round(((x.fim_em ?? Date.now()) - x.criado_em) / 1000)),
  };
}

// Ao abrir o app com uma corrida gravando (página recarregada), volta a ouvir o GPS
export function continuarSeGravando() {
  if (c?.estado === "correndo") {
    ligarGps();
    manterTelaAcesa();
  }
}
