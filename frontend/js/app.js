import { api, configureApi, getPublicConfig } from "./api.js";
import { createAuth } from "./auth.js";
import { renderLogin } from "./views/login.js";
import * as tabs from "./views/tabs.js";

// iOS só aplica :active em toques se a página tiver algum listener de touch
document.addEventListener("touchstart", () => {}, { passive: true });

const view = document.getElementById("view");
const tabbar = document.querySelector(".tabbar");

// rota → [função de render, aba destacada, mostra a tab bar?]
const ROUTES = {
  hoje: [tabs.hoje, "hoje", true],
  treinos: [tabs.treinos, "treinos", true],
  evolucao: [tabs.evolucao, "evolucao", true],
  garmin: [tabs.garmin, "garmin", true],
  corrida: [tabs.corrida, null, false],
};

const ctx = { auth: null, me: null };

function currentRoute() {
  const nome = location.hash.replace(/^#\/?/, "").split("/")[0];
  return ROUTES[nome] ? nome : "hoje";
}

function render() {
  const [fn, aba, chrome] = ROUTES[currentRoute()];
  document.body.dataset.chrome = chrome ? "tabs" : "none";
  tabbar.hidden = !chrome;
  for (const a of tabbar.querySelectorAll("[data-tab]")) {
    if (a.dataset.tab === aba) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  fn(view, ctx);
  window.scrollTo(0, 0);
}

function showLogin() {
  ctx.me = null;
  tabbar.hidden = true;
  document.body.dataset.chrome = "none";
  renderLogin(view, ctx.auth);
}

let entering = null;
function enterApp() {
  // getSession() e o evento SIGNED_IN podem chegar juntos: entra uma vez só
  entering ??= (async () => {
    try {
      ctx.me = await api("/api/me");
      if (!location.hash || location.hash.startsWith("#access_token")) history.replaceState(null, "", "#/hoje");
      render();
    } finally {
      entering = null;
    }
  })();
  return entering;
}

function showFatal(msg) {
  tabbar.hidden = true;
  view.innerHTML = `<main class="auth"><div class="auth-brand"><h1>Sem conexão</h1>
    <p>${msg}</p></div><button class="btn press" type="button" onclick="location.reload()">Tentar de novo</button></main>`;
}

async function boot() {
  let cfg;
  try {
    cfg = await getPublicConfig();
  } catch {
    return showFatal("Não consegui falar com a API. Ela está rodando?");
  }
  ctx.auth = await createAuth(cfg);
  configureApi({ getToken: () => ctx.auth.getToken(), unauthorized: () => ctx.auth.signOut().then(showLogin) });

  ctx.auth.onChange((event, session) => {
    if (event === "SIGNED_IN" && session && !ctx.me) enterApp();
    if (event === "SIGNED_OUT") showLogin();
  });

  window.addEventListener("hashchange", () => { if (ctx.me) render(); });

  if (await ctx.auth.getSession()) await enterApp();
  else showLogin();
}

boot();
