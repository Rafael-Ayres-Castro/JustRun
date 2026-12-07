import { api, configureApi, getPublicConfig } from "./api.js";
import { createAuth } from "./auth.js";
import { ligarBotaoCentral } from "./central.js";
import { esquecerDados, guardarCdn, iniciarPwa, quandoAssumir } from "./pwa.js";
import { fecharFolhas } from "./ui.js";
import { esc } from "./util.js";
import { amigos } from "./views/amigos.js";
import { anotar } from "./views/anotar.js";
import { atividade } from "./views/atividade.js";
import { buscar } from "./views/buscar.js";
import { evolucao } from "./views/evolucao.js";
import { garmin } from "./views/garmin.js";
import { hoje } from "./views/hoje.js";
import { metas } from "./views/metas.js";
import { renderLogin } from "./views/login.js";
import { notificacoes } from "./views/notificacoes.js";
import { perfil } from "./views/perfil.js";
import { pessoa } from "./views/pessoa.js";
import { plano } from "./views/plano.js";
import { prova } from "./views/prova.js";
import { treino } from "./views/treino.js";
import { treinos } from "./views/treinos.js";

// iOS só aplica :active em toques se a página tiver algum listener de touch
document.addEventListener("touchstart", () => {}, { passive: true });

const view = document.getElementById("view");
const tabbar = document.querySelector(".tabbar");
let central = null; // botão do meio da tab bar (js/central.js)

// #/nome/param → tela. `aba`: item destacado na tab bar; `tabs`: mostra a tab bar.
const ROUTES = {
  hoje: { view: hoje, aba: "hoje", tabs: true },
  treinos: { view: treinos, aba: "treinos", tabs: true },
  evolucao: { view: evolucao, aba: "evolucao", tabs: true },
  amigos: { view: amigos, aba: "amigos", tabs: true },
  garmin: { view: garmin, tabs: false },
  plano: { view: plano, tabs: false },
  metas: { view: metas, tabs: false },
  prova: { view: prova, tabs: false }, // plano de prova: configuração, testes e zonas
  perfil: { view: perfil, tabs: false },
  pessoa: { view: pessoa, tabs: false }, // #/pessoa/:handle
  atividade: { view: atividade, tabs: false }, // #/atividade/:id (treino de outra pessoa)
  buscar: { view: buscar, tabs: false },
  notificacoes: { view: notificacoes, tabs: false },
  treino: { view: treino, tabs: false }, // #/treino/:id
  anotar: { view: anotar, tabs: false }, // #/anotar/:id ou #/anotar/novo
};

// Pilha das telas visitadas nesta sessão, para o "voltar" das telas sem tab bar:
// com histórico, volta; aberto direto por link, vai para a tela de origem sem sair do app.
const pilha = [];
let substituindo = false;

const ctx = {
  auth: null,
  me: null,
  anterior: null,
  voltar(destino) {
    if (pilha.length > 1) history.back();
    else ctx.trocar(destino);
  },
  // Troca a tela atual sem criar entrada no histórico
  trocar(hash) {
    substituindo = true;
    location.replace(hash);
  },
  // O perfil mudou (nome, Garmin conectado): Hoje cumprimenta pelo nome novo e o botão central
  // da tab bar troca entre Sincronizar e Adicionar treino
  async atualizarMe() {
    ctx.me = await api("/api/me");
    central.atualizar(ctx.me);
  },
  // Monta a tela atual de novo (chegaram dados novos), sem perder a rolagem
  async recarregar() {
    const y = window.scrollY;
    await render();
    window.scrollTo(0, y);
  },
};

function registrar(hash) {
  if (substituindo) {
    substituindo = false;
    if (pilha.length) pilha[pilha.length - 1] = hash;
    else pilha.push(hash);
  } else if (pilha.length > 1 && pilha[pilha.length - 2] === hash) {
    pilha.pop();
  } else if (pilha.at(-1) !== hash) {
    pilha.push(hash);
  }
  ctx.anterior = pilha.at(-2) ?? null;
}

let limpar = null;
let versao = 0;
let controle = null;
let timerCarregando = 0;

// Só mostra que está carregando se demorar: em respostas rápidas, nenhum indicador pisca
function carregando(sim) {
  clearTimeout(timerCarregando);
  if (sim) timerCarregando = setTimeout(() => { document.body.dataset.carregando = ""; }, 250);
  else delete document.body.dataset.carregando;
}

function telaDeErro(e) {
  // 503: a API sabe o motivo (ex.: o banco está sem a migration mais recente)
  const msg = e?.status === 0 ? "Sem conexão com o servidor."
    : e?.status === 503 && e.message ? e.message : "Algo deu errado ao abrir esta tela.";
  // O detalhe técnico, pequeno, para dizer o que aconteceu (erro da API ou do próprio app)
  const tecnico = e?.status === 0 || e?.status === 503 ? ""
    : e?.status ? `Erro ${e.status}: ${e.message}` : `${e?.name ?? "Erro"}: ${e?.message ?? e}`;
  view.innerHTML = `<main class="screen"><section class="card rise" role="alert">
      <h1 style="margin:0;font-size:22px;letter-spacing:-0.02em">Não deu para carregar</h1>
      <p class="muted" style="margin:0">${esc(msg)}</p>
      ${tecnico ? `<p class="muted" style="margin:0;font-size:12px;overflow-wrap:anywhere">${esc(tecnico)}</p>` : ""}
      <button type="button" class="btn press" data-tentar>Tentar de novo</button>
      <a class="btn-link press" href="#/hoje" style="align-self:center">Ir para Hoje</a></section></main>`;
  view.querySelector("[data-tentar]").addEventListener("click", render);
}

async function render() {
  // "?..." no fim do hash: avisos para a tela (ex.: #/garmin?erro=login na volta do OAuth)
  const [nome, ...params] = location.hash.replace(/^#\/?/, "").split("?")[0].split("/");
  const rota = ROUTES[nome] ?? ROUTES.hoje;
  registrar(ROUTES[nome] ? location.hash : "#/hoje");

  fecharFolhas();
  try { limpar?.(); } catch (e) { console.error(e); }
  limpar = null;

  // A tela anterior pode ainda estar esperando a API: cancela, para ela não escrever por cima
  controle?.abort();
  controle = new AbortController();
  const tela = Object.create(ctx, { signal: { value: controle.signal } });

  document.body.dataset.chrome = rota.tabs ? "tabs" : "none";
  tabbar.hidden = !rota.tabs;
  for (const a of tabbar.querySelectorAll("[data-tab]")) {
    if (a.dataset.tab === rota.aba) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }

  const minha = ++versao;
  carregando(true);
  try {
    const fim = await rota.view(view, tela, params.map(decodeURIComponent));
    if (minha === versao) limpar = typeof fim === "function" ? fim : null;
    else if (typeof fim === "function") fim();
  } catch (e) {
    if (e?.name === "AbortError" || minha !== versao) return;
    console.error(e);
    telaDeErro(e);
  } finally {
    if (minha === versao) carregando(false);
  }
  if (minha === versao) window.scrollTo(0, 0);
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
      central.atualizar(ctx.me);
      if (!location.hash || location.hash.startsWith("#access_token")) history.replaceState(null, "", "#/hoje");
      await render();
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
  iniciarPwa({ recarregar: () => (ctx.me ? ctx.recarregar() : location.reload()) });
  let cfg;
  try {
    cfg = await getPublicConfig();
  } catch {
    return showFatal("Não consegui falar com a API. Ela está rodando?");
  }
  ctx.auth = await createAuth(cfg);
  configureApi({ getToken: () => ctx.auth.getToken(), unauthorized: () => ctx.auth.signOut().then(showLogin) });

  central = ligarBotaoCentral(tabbar.querySelector(".tab-acao"), ctx);

  ctx.auth.onChange((event, session) => {
    if (event === "SIGNED_IN" && session && !ctx.me) enterApp();
    if (event === "SIGNED_OUT") {
      esquecerDados();
      showLogin();
    }
  });

  window.addEventListener("hashchange", () => { if (ctx.me) render(); });

  if (await ctx.auth.getSession()) await enterApp();
  else showLogin();
}

const iniciado = boot();

// Primeira visita: o service worker chegou depois do boot. Pede de novo, agora passando por ele,
// o que o app precisa para abrir sem internet.
quandoAssumir(async () => {
  await iniciado;
  await guardarCdn();
  await getPublicConfig().catch(() => {});
  if (ctx.me) await api("/api/me").catch(() => {});
});
