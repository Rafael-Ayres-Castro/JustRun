// Etapa 1: a casca de cada aba. As telas completas chegam na etapa 2.
import { icons } from "../icons.js";
import { dataLonga, esc, saudacao } from "../util.js";

const emBreve = (texto) => `
  <section class="card rise" style="animation-delay:40ms">
    <p class="placeholder">${esc(texto)}</p>
  </section>`;

export function hoje(root, { me, auth }) {
  const nome = me?.display_name ? `, ${me.display_name}` : "";
  root.innerHTML = `
    <main class="screen">
      <header class="screen-header rise">
        <div style="display:flex;flex-direction:column;gap:4px">
          <span style="font-size:14px;font-weight:500;color:var(--text-2)">${esc(dataLonga())}</span>
          <h1 class="screen-title" style="font-size:30px">${esc(saudacao())}${esc(nome)}</h1>
        </div>
        <a href="#/garmin" class="pill press"><span class="dot" aria-hidden="true"></span>Garmin</a>
      </header>
      ${emBreve("Semana, último treino, próximo treino e meta chegam na etapa 2.")}
      <section class="card rise" style="animation-delay:80ms">
        <span class="eyebrow">Conta</span>
        <p style="margin:0">${auth.mode === "local"
          ? "Modo local: dados num arquivo SQLite nesta máquina, sem login."
          : `Conectado como <b>${esc(me?.email ?? "")}</b>`}</p>
        ${auth.mode === "local" ? "" : '<button class="btn-link press" type="button" data-sair style="align-self:flex-start;padding-left:0;color:var(--danger-text)">Sair</button>'}
      </section>
    </main>`;
  root.querySelector("[data-sair]")?.addEventListener("click", () => auth.signOut());
}

export function treinos(root) {
  root.innerHTML = `
    <main class="screen">
      <header class="screen-header rise"><h1 class="screen-title">Treinos</h1></header>
      ${emBreve("Calendário do mês, totais de 30 dias e lista por semana chegam na etapa 2.")}
    </main>`;
}

export function evolucao(root) {
  root.innerHTML = `
    <main class="screen">
      <header class="screen-header rise"><h1 class="screen-title">Evolução</h1></header>
      ${emBreve("Volume, ritmo, previsão de prova, VO₂máx e recordes chegam na etapa 2.")}
    </main>`;
}

export function garmin(root) {
  root.innerHTML = `
    <main class="screen">
      <header class="screen-header rise" style="flex-direction:column;gap:4px">
        <h1 class="screen-title">Garmin</h1>
        <span style="font-size:14px;color:var(--text-2)">Seus treinos chegam aqui segundos depois de salvos no relógio.</span>
      </header>
      ${emBreve("Conexão, sincronização e importação de arquivos chegam nas etapas 2 e 4.")}
    </main>`;
}

export function corrida(root) {
  root.innerHTML = `
    <main class="screen" style="padding-bottom:calc(var(--safe-bottom) + 28px)">
      <header class="screen-header rise" style="align-items:center;justify-content:flex-start">
        <a href="#/hoje" class="pill press" aria-label="Voltar" style="width:44px;height:44px;padding:0;justify-content:center">${icons.back({ size: 22 })}</a>
        <h1 class="screen-title" style="font-size:24px">Corrida ao vivo</h1>
      </header>
      ${emBreve("GPS, tempo, distância e ritmo ao vivo chegam na etapa 3.")}
    </main>`;
}
