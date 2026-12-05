// Garmin: status do relógio, sincronizar, opções, recebidos recentemente e desconectar.
import { icons } from "../icons.js";
import * as mock from "../mock.js";
import { abrirFolha, interruptor } from "../ui.js";
import { esc, haQuanto, hora, mesmoDia, num } from "../util.js";

const OPCOES = [
  ["auto", "Importar corridas automaticamente", "Assim que você salva no relógio"],
  ["health", "FC, sono e HRV", "Para prontidão e recuperação"],
  ["plans", "Enviar treinos planejados", "Aparecem no relógio com ritmo alvo"],
  ["live", "LiveTrack durante a corrida", "Compartilha posição em tempo real"],
  ["strava", "Repassar ao Strava", "Publica depois de anotar"],
];

const relogio = (km, ativo = true) => `
  <svg width="64" height="76" viewBox="0 0 64 76" role="img" aria-label="Relógio Garmin" style="flex-shrink:0">
    <rect x="18" y="0" width="28" height="18" rx="5" fill="#2B2B2B"/><rect x="18" y="58" width="28" height="18" rx="5" fill="#2B2B2B"/>
    <circle cx="32" cy="38" r="26" fill="#1A2233"/>
    <circle cx="32" cy="38" r="21" fill="#1E1E1E" stroke="${ativo ? "#2563EB" : "#5B6475"}" stroke-width="2.5" stroke-dasharray="90 200" transform="rotate(-90 32 38)"/>
    <text x="32" y="42" text-anchor="middle" font-family="Plus Jakarta Sans,system-ui" font-size="12" font-weight="800" fill="#fff">${km != null && ativo ? num(km, 2) : "--"}</text>
    <rect x="58" y="30" width="4" height="10" rx="2" fill="#2B2B2B"/>
  </svg>`;

function rotuloSync(g) {
  const quando = haQuanto(g.ultima_sync);
  const itens = g.itens_ultima_sync ? `${g.itens_ultima_sync} ${g.itens_ultima_sync === 1 ? "item" : "itens"}` : "nada novo";
  return `${quando[0].toUpperCase()}${quando.slice(1)} · ${itens}`;
}

const quandoCurto = (d) => (mesmoDia(d, new Date()) ? hora(d) : haQuanto(d));

export async function garmin(root, ctx) {
  const g = await mock.garmin();
  const conta = ctx.auth?.mode === "supabase"
    ? `<p class="account muted rise" style="--i:5">Conectado como <b>${esc(ctx.me?.email ?? "")}</b> · <button type="button" class="inline-link" data-sair>Sair</button></p>`
    : "";

  root.innerHTML = `
    <main class="screen">
      <header class="screen-header rise" style="--i:0;flex-direction:column;gap:4px">
        <h1 class="screen-title">Garmin</h1>
        <span class="muted" style="font-size:14px">Seus treinos chegam aqui segundos depois de salvos no relógio.</span>
      </header>
      ${g.conectado ? conectado(g) : desconectado()}
      ${conta}
    </main>`;

  root.querySelector("[data-sair]")?.addEventListener("click", () => ctx.auth.signOut());

  if (!g.conectado) {
    root.querySelector("[data-conectar]").addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      e.currentTarget.textContent = "Conectando…";
      await mock.garminConexao(true);
      garmin(root, ctx);
    });
    return;
  }

  // Sincronizar
  const botao = root.querySelector("[data-sync]");
  const status = root.querySelector("[data-sync-status]");
  botao.addEventListener("click", async () => {
    if (botao.getAttribute("aria-busy") === "true") return;
    botao.setAttribute("aria-busy", "true");
    botao.querySelector("svg").classList.add("spin");
    botao.querySelector("[data-txt]").textContent = "Sincronizando";
    status.textContent = "Buscando no Garmin Connect…";
    await mock.garminSincronizar();
    if (!botao.isConnected) return;
    botao.removeAttribute("aria-busy");
    botao.querySelector("svg").classList.remove("spin");
    botao.querySelector("[data-txt]").textContent = "Sincronizar";
    status.textContent = rotuloSync(await mock.garmin());
  });

  // Interruptores
  root.querySelector("[data-opcoes]").addEventListener("click", (e) => {
    const s = e.target.closest(".switch");
    if (!s) return;
    const ligado = s.getAttribute("aria-checked") !== "true";
    s.setAttribute("aria-checked", String(ligado));
    mock.garminOpcao(s.dataset.chave, ligado);
  });

  // Desconectar, com confirmação
  root.querySelector("[data-desconectar]").addEventListener("click", () => {
    const folha = abrirFolha({
      rotulo: "Desconectar o Garmin",
      html: `
        <h2>Desconectar o Garmin?</h2>
        <p>Os treinos já importados continuam aqui. As próximas corridas só chegam se você conectar de novo.</p>
        <button type="button" class="btn btn-danger press" data-sim>Desconectar</button>
        <button type="button" class="btn-link press" data-nao autofocus>Cancelar</button>`,
    });
    folha.el.querySelector("[data-nao]").addEventListener("click", () => folha.fechar());
    folha.el.querySelector("[data-sim]").addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      await mock.garminConexao(false);
      folha.fechar();
      garmin(root, ctx);
    });
  });
}

function conectado(g) {
  return `
    <section class="card rise" style="--i:1;gap:18px" aria-label="Relógio">
      <div class="row" style="gap:16px">
        ${relogio(g.ultimo_km)}
        <div class="stack" style="gap:4px;flex:1">
          <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em">${esc(g.aparelho)}</span>
          <span class="live-line"><span class="live" aria-hidden="true"></span>Conectado · tempo real</span>
          <span class="muted" style="font-size:13px">Bateria ${g.bateria}% · firmware atualizado</span>
        </div>
      </div>
      <div class="flow" aria-label="Caminho dos dados: relógio, Garmin Connect, este app">
        <div>${icons.watch({ size: 22 })}Relógio</div>
        <span class="muted">${icons.arrow({ size: 18 })}</span>
        <div>${icons.cloud({ size: 22 })}Garmin Connect</div>
        <span class="muted">${icons.arrow({ size: 18 })}</span>
        <div><span class="flow-app">${icons.play({ size: 12 })}</span>Seu app</div>
      </div>
      <div class="row-between">
        <div class="stack" style="gap:2px"><span class="muted" style="font-size:13px">Última sincronização</span>
          <span style="font-size:15px;font-weight:700" data-sync-status aria-live="polite">${esc(rotuloSync(g))}</span></div>
        <button type="button" class="btn-outline press" data-sync>${icons.refresh({ size: 18 })}<span data-txt>Sincronizar</span></button>
      </div>
    </section>

    <section class="card list-card rise" style="--i:2;padding:4px 20px" data-opcoes aria-label="Opções">
      ${OPCOES.map(([chave, rotulo, dica]) => `
        <div class="opt-row">
          <div class="stack" style="gap:2px;flex:1"><span style="font-size:15px;font-weight:600">${rotulo}</span><span class="muted" style="font-size:12px">${dica}</span></div>
          ${interruptor({ rotulo, ligado: !!g.opcoes[chave], chave })}
        </div>`).join("")}
    </section>

    <section class="card rise" style="--i:3;gap:12px" aria-label="Recebido recentemente">
      <h2>Recebido recentemente</h2>
      <div class="stack" style="gap:12px;font-size:14px">
        ${g.recebidos.map((r) => `<div class="row-between" style="gap:12px"><span style="font-weight:600">${esc(r.texto)}</span><span class="num muted" style="flex-shrink:0">${esc(quandoCurto(r.quando))}</span></div>`).join("")}
      </div>
    </section>

    <button type="button" class="btn-ghost-danger press rise" style="--i:4" data-desconectar>Desconectar Garmin</button>`;
}

function desconectado() {
  return `
    <section class="card rise" style="--i:1;gap:18px" aria-label="Relógio">
      <div class="row" style="gap:16px">
        ${relogio(null, false)}
        <div class="stack" style="gap:4px;flex:1">
          <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em">Garmin desconectado</span>
          <span class="muted" style="font-size:13px">Conecte para importar corridas, sono e HRV sem fazer nada.</span>
        </div>
      </div>
      <button type="button" class="btn press" data-conectar>Conectar Garmin</button>
    </section>`;
}
