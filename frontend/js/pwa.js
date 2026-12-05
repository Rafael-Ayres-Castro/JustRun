// O app instalado: registra o service worker (sw.js), avisa quando há versão nova e mostra
// uma faixa no topo quando a tela está com dados guardados, sem conexão.
//
// A faixa aparece só nas telas com tab bar e tem três estados:
//   offline: "Sem conexão · dados de 14:32"   (tocar recarrega a tela)
//   voltou:  "Conexão de volta"               (tocar recarrega a tela)
//   versao:  "Nova versão do app"             (tocar ativa a versão nova e recarrega)

import { diaMes, hora, mesmoDia, somaDias } from "./util.js";

const CACHE_API = "justrun-api";
const CHECAR_VERSAO_MS = 30 * 60 * 1000;

let faixa = null;
let estado = null; // null | { tipo: "offline", em } | { tipo: "voltou" } | { tipo: "versao" }
let registro = null;
let recarregarTela = () => {};
let aplicando = false;
let checadoEm = Date.now();

export function iniciarPwa({ recarregar }) {
  recarregarTela = recarregar;
  if (!("serviceWorker" in navigator)) return; // fora de HTTPS (ex.: http://IP-DO-PC) não existe

  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data?.tipo === "api") aoResponderApi(e.data);
  });
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (aplicando) location.reload();
  });
  window.addEventListener("online", () => { if (estado?.tipo === "offline") mostrar({ tipo: "voltou" }); });

  // O iOS mantém o app aberto por dias: procura versão nova ao voltar para ele
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !registro || Date.now() - checadoEm < CHECAR_VERSAO_MS) return;
    checadoEm = Date.now();
    registro.update().catch(() => {});
  });

  navigator.serviceWorker.register("sw.js").then(vigiar, (e) => console.warn("Service worker não registrado", e));
}

// Na primeira visita o app abre antes de o service worker existir, e o que veio da rede
// não foi guardado. `fn` roda quando ele assume a página, para pedir tudo de novo por ele.
export function quandoAssumir(fn) {
  if (!("serviceWorker" in navigator) || navigator.serviceWorker.controller) return;
  navigator.serviceWorker.addEventListener("controllerchange", () => fn(), { once: true });
}

// O supabase-js e os módulos que ele importa, já baixados do jsDelivr
export async function guardarCdn() {
  const urls = performance.getEntriesByType("resource").map((x) => x.name)
    .filter((u) => u.startsWith("https://cdn.jsdelivr.net/"));
  await Promise.all(urls.map((u) => fetch(u).catch(() => {})));
}

// Ao sair da conta, os dados guardados da pessoa saem do aparelho
export async function esquecerDados() {
  if ("caches" in window) await caches.delete(CACHE_API).catch(() => {});
  if (estado?.tipo !== "versao") mostrar(null);
}

// ---------------------------------------------------------------- versão nova

function vigiar(reg) {
  registro = reg;
  // Sem controller é a primeira instalação: não há versão "antiga" a trocar
  const conferir = () => { if (reg.waiting && navigator.serviceWorker.controller) mostrar({ tipo: "versao" }); };
  conferir();
  reg.addEventListener("updatefound", () => {
    const novo = reg.installing;
    novo?.addEventListener("statechange", () => { if (novo.state === "installed") conferir(); });
  });
}

function aplicarVersao() {
  if (!registro?.waiting) return location.reload();
  aplicando = true;
  registro.waiting.postMessage({ tipo: "ativar" }); // o controllerchange recarrega a página
}

// ---------------------------------------------------------------- dados sem conexão

function aoResponderApi({ salvoEm, atrasado }) {
  if (salvoEm) mostrar({ tipo: "offline", em: salvoEm });
  else if (atrasado) { if (estado?.tipo === "offline") mostrar({ tipo: "voltou" }); }
  else if (estado?.tipo === "offline" || estado?.tipo === "voltou") mostrar(null);
}

function quando(ms) {
  const d = new Date(ms);
  const hoje = new Date();
  if (mesmoDia(d, hoje)) return hora(d);
  if (mesmoDia(d, somaDias(hoje, -1))) return `ontem, ${hora(d)}`;
  return `${diaMes(d)}, ${hora(d)}`;
}

// ---------------------------------------------------------------- faixa

function textos(e) {
  if (e.tipo === "offline") return [`Sem conexão · dados de ${quando(e.em)}`, "Recarregar"];
  if (e.tipo === "voltou") return ["Conexão de volta", "Atualizar"];
  return ["Nova versão do app", "Atualizar"];
}

function criarFaixa() {
  faixa = document.createElement("div");
  faixa.className = "faixa";
  faixa.setAttribute("role", "status");
  faixa.innerHTML = `<button type="button" class="faixa-btn press"><span class="faixa-dot" aria-hidden="true"></span>
    <span data-texto></span><span class="faixa-acao" data-acao></span></button>`;
  faixa.querySelector("button").addEventListener("click", () => {
    if (estado?.tipo === "versao") aplicarVersao();
    else recarregarTela();
  });
  document.body.append(faixa);
}

function mostrar(novo) {
  // O aviso de versão nova só sai quando ela é aplicada
  if (estado?.tipo === "versao" && novo?.tipo !== "versao") return;
  estado = novo;
  if (!faixa) criarFaixa();
  if (!novo) {
    delete faixa.dataset.open;
    delete document.body.dataset.faixa;
    return;
  }
  const [texto, acao] = textos(novo);
  faixa.dataset.tipo = novo.tipo;
  faixa.querySelector("[data-texto]").textContent = texto;
  faixa.querySelector("[data-acao]").textContent = acao;
  faixa.dataset.open = "";
  document.body.dataset.faixa = novo.tipo;
}
