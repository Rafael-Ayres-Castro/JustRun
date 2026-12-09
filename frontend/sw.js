// Service worker do JustRun: o app abre e funciona sem internet.
//
// - App (os arquivos de frontend/): guardado inteiro na instalação e servido do cache.
//   Cada versão tem o seu cache. A VERSAO e a lista entre as marcas abaixo são geradas por
//   `python -m app.cli pwa`; o test_pwa.py falha se estiverem desatualizadas.
//   A versão nova fica esperando até a pessoa tocar em "Atualizar" (js/pwa.js).
// - supabase-js (jsDelivr, versão fixa e imutável): do cache, guardado na primeira vez.
// - Tiles do mapa: do cache enquanto valem (o max-age do servidor); sem rede, o que houver.
//   Só os tiles vistos: a política do OpenStreetMap proíbe baixar áreas de antemão.
// - API (GET): rede primeiro. Sem resposta em 3 s (sem sinal, ou o servidor acordando),
//   os dados da última vez. A tela é avisada por mensagem, para mostrar de quando são.
//   Pedidos que mudam dados (POST, PATCH, DELETE) vão direto à rede.

// <precache>
const VERSAO = "598d3bf56214";
const ARQUIVOS = [
  "css/app.css",
  "css/folhas.css",
  "css/plano.css",
  "css/social.css",
  "css/telas.css",
  "fonts/PlusJakartaSans-latin.woff2",
  "icones/app-192.png",
  "icones/app-512.png",
  "icones/app-mascaravel-512.png",
  "icones/app-quadrado.svg",
  "icones/app.svg",
  "icones/apple-touch-icon.png",
  "index.html",
  "js/anim.js",
  "js/api.js",
  "js/app.js",
  "js/arrastar.js",
  "js/auth.js",
  "js/cartao.js",
  "js/central.js",
  "js/config.js",
  "js/confirmar.js",
  "js/dominio.js",
  "js/garmin-auto.js",
  "js/graficos.js",
  "js/icons.js",
  "js/mapa.js",
  "js/polyline.js",
  "js/pwa.js",
  "js/social.js",
  "js/ui.js",
  "js/util.js",
  "js/views/amigos.js",
  "js/views/anotar.js",
  "js/views/atividade.js",
  "js/views/buscar.js",
  "js/views/evolucao.js",
  "js/views/garmin.js",
  "js/views/hoje.js",
  "js/views/login.js",
  "js/views/metas.js",
  "js/views/notificacoes.js",
  "js/views/partes.js",
  "js/views/perfil.js",
  "js/views/pessoa.js",
  "js/views/plano.js",
  "js/views/prova.js",
  "js/views/treino.js",
  "js/views/treinos.js",
  "manifest.json",
  "vendor/leaflet/leaflet.css",
  "vendor/leaflet/leaflet.js",
];
// </precache>

const APP = `justrun-app-${VERSAO}`;
const CDN = "justrun-cdn";
const TILES = "justrun-tiles";
const API = "justrun-api";

const MAX_TILES = 3000;          // ~60 MB
const TILE_VALIDADE_S = 86400;   // quando o servidor não diz o max-age
const ESPERA_API_MS = 3000;
const SALVO = "x-justrun-salvo"; // quando a resposta entrou no cache (ms)

const ESCOPO = new URL(self.registration.scope);
const noEscopo = (p) => new URL(p, ESCOPO).href;
const DO_APP = new Set(ARQUIVOS.map(noEscopo));
const INDEX = noEscopo("index.html");

// ---------------------------------------------------------------- ciclo de vida

self.addEventListener("install", (e) => {
  // cache: "reload" ignora o cache HTTP: a versão guardada é a que está no servidor agora
  e.waitUntil(caches.open(APP).then((c) => c.addAll(ARQUIVOS.map((p) => new Request(noEscopo(p), { cache: "reload" })))));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const nome of await caches.keys()) {
      if (nome.startsWith("justrun-app-") && nome !== APP) await caches.delete(nome);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("message", (e) => {
  const m = e.data ?? {};
  if (m.tipo === "ativar") self.skipWaiting();
});

// ---------------------------------------------------------------- pedidos

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  const doApp = u.origin === ESCOPO.origin;

  if (req.mode === "navigate") {
    // O app usa rotas no hash: abrir o app é sempre abrir o index.html
    if (doApp && (u.href.split(/[?#]/)[0] === ESCOPO.href || u.origin + u.pathname === INDEX)) {
      e.respondWith(doCache(APP, INDEX, req));
    }
    return; // outras navegações (ex.: a volta do OAuth em /api/...) vão à rede
  }
  if (doApp && DO_APP.has(u.origin + u.pathname)) return e.respondWith(doCache(APP, u.origin + u.pathname, req));
  if (u.hostname === "cdn.jsdelivr.net") return e.respondWith(cdn(req));
  if (/(^|\.)tile\.openstreetmap\.(org|fr)$/.test(u.hostname)) return e.respondWith(tile(req));
  if (u.pathname.startsWith("/api/")) return e.respondWith(api(e));
});

async function doCache(nome, chave, req) {
  return (await (await caches.open(nome)).match(chave)) ?? fetch(req);
}

// Copia a resposta com a hora em que entrou no cache (os cabeçalhos de uma resposta
// de outra origem nem sempre são legíveis; este é nosso)
async function carimbar(res) {
  const h = new Headers(res.headers);
  h.set(SALVO, String(Date.now()));
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: h });
}

async function cdn(req) {
  const cache = await caches.open(CDN);
  const salvo = await cache.match(req);
  if (salvo) return salvo;
  const res = await fetch(req);
  if (res.ok) await cache.put(req, res.clone());
  return res;
}

// ---------------------------------------------------------------- tiles

let novosTiles = 0;

function tileValido(res) {
  const idade = (Date.now() - Number(res.headers.get(SALVO) || 0)) / 1000;
  const cc = res.headers.get("cache-control") ?? "";
  const maxAge = /no-cache|no-store/.test(cc) ? 0 : Number(cc.match(/max-age=(\d+)/)?.[1] ?? TILE_VALIDADE_S);
  return idade < maxAge;
}

async function tile(req) {
  const cache = await caches.open(TILES);
  const salvo = await cache.match(req);
  if (salvo && tileValido(salvo)) return salvo;
  let res;
  try {
    res = await fetch(req);
  } catch (err) {
    if (salvo) return salvo; // sem rede: um tile vencido é melhor que um buraco no mapa
    throw err;
  }
  // Resposta opaca (img sem crossorigin) tem status 0 e não entra: ocuparia espaço demais
  if (!res.ok) return salvo ?? res;
  await cache.put(req, await carimbar(res.clone()));
  if (++novosTiles % 100 === 0) aparar(cache);
  return res;
}

// As chaves saem na ordem de entrada: apaga os tiles mais antigos
async function aparar(cache) {
  const chaves = await cache.keys();
  const sobra = chaves.length - MAX_TILES;
  if (sobra > 0) await Promise.all(chaves.slice(0, sobra + MAX_TILES / 10).map((k) => cache.delete(k)));
}

// ---------------------------------------------------------------- API

async function avisar(clienteId, msg) {
  if (!clienteId) return;
  const cliente = await self.clients.get(clienteId);
  cliente?.postMessage({ tipo: "api", ...msg });
}

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function api(e) {
  const req = e.request;
  const cache = await caches.open(API);
  const rede = fetch(req).then(async (res) => {
    if (res.status === 200) await cache.put(req, await carimbar(res.clone()));
    return res;
  });
  const salvo = await cache.match(req, { ignoreVary: true });

  if (!salvo) {
    const res = await rede; // sem dados guardados: espera a rede o quanto for preciso
    avisar(e.clientId, { salvoEm: null });
    return res;
  }
  // Erro de rede, 5xx ou demora: usa o que está guardado
  const aTempo = await Promise.race([
    rede.then((r) => (r.status >= 500 ? null : r), () => null),
    esperar(ESPERA_API_MS).then(() => null),
  ]);
  if (aTempo) {
    avisar(e.clientId, { salvoEm: null });
    return aTempo;
  }
  // A rede pode responder depois (o servidor estava acordando): avisa que há dados novos
  const depois = rede.then((r) => { if (r.ok) return avisar(e.clientId, { atrasado: true }); }, () => {});
  try { e.waitUntil(depois); } catch {} // navegador que não aceita waitUntil a esta altura
  avisar(e.clientId, { salvoEm: Number(salvo.headers.get(SALVO)) || null });
  return salvo;
}
