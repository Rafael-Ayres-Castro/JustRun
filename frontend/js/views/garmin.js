// Garmin: status do relógio, sincronizar, opções, recebidos, importar arquivos e conectar/desconectar.
import { api } from "../api.js";
import { icons } from "../icons.js";
import { abrirFolha, interruptor, toast } from "../ui.js";
import { esc, haQuanto, hora, mesmoDia, num, plural } from "../util.js";

const OPCOES = [
  ["auto", "Importar corridas automaticamente", "Sempre que você abre o app"],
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
    <text x="32" y="42" text-anchor="middle" font-family="Plus Jakarta Sans,system-ui" font-size="12" font-weight="800" fill="#fff" data-km>${km != null && ativo ? num(km, 2) : "--"}</text>
    <rect x="58" y="30" width="4" height="10" rx="2" fill="#2B2B2B"/>
  </svg>`;

function rotuloSync(g) {
  if (!g.ultima_sync) return "Ainda não sincronizou";
  const quando = haQuanto(g.ultima_sync);
  const n = g.itens_ultima_sync;
  const itens = n == null ? "" : ` · ${n ? `${n} ${plural(n, "item", "itens")}` : "nada novo"}`;
  return `${quando[0].toUpperCase()}${quando.slice(1)}${itens}`;
}

const METODOS = { personal_api: "Conectado · chave pessoal", oauth: "Conectado · tempo real", file: "Importação por arquivo" };

const quandoCurto = (d) => (mesmoDia(d, new Date()) ? hora(d) : haQuanto(d));

// Troca um texto com um cruzamento rápido (o desfoque some com a troca das duas versões)
function trocarTexto(el, texto) {
  if (el.textContent === texto) return;
  el.dataset.trocando = "";
  setTimeout(() => {
    el.textContent = texto;
    delete el.dataset.trocando;
  }, 120);
}

// Resumo do que a sincronização trouxe, para o toast
function resumoSync(r) {
  const partes = [];
  if (r.novos) partes.push(`${r.novos} ${plural(r.novos, "corrida nova", "corridas novas")}`);
  if (r.juntados) partes.push(`${r.juntados} ${plural(r.juntados, "juntada", "juntadas")} ao treino do celular`);
  if (!partes.length) partes.push(r.dias_saude ? "Saúde atualizada" : "Nada novo no Garmin");
  if (r.restantes) partes.push(`faltam ${r.restantes}: sincronize de novo`);
  return partes.join(" · ");
}

export async function garmin(root, ctx, _params, { sincronizarAoAbrir = false } = {}) {
  const g = await api("/api/telas/garmin", { signal: ctx.signal });
  root.innerHTML = `
    <main class="screen sem-tabs">
      <nav class="nav-bar rise" style="--i:0">
        <button type="button" class="round-btn press" data-voltar aria-label="Voltar">${icons.back({ size: 22 })}</button>
        <span></span><span></span>
      </nav>
      <header class="screen-header rise" style="--i:0;flex-direction:column;gap:4px">
        <h1 class="screen-title">Garmin</h1>
        <span class="muted" style="font-size:14px">Seus treinos chegam aqui segundos depois de salvos no relógio.</span>
      </header>
      ${g.conectado ? conectado(g) : desconectado()}
      ${importar(g.conectado ? 4 : 2)}
      ${g.conectado ? '<button type="button" class="btn-ghost-danger press rise" style="--i:5" data-desconectar>Desconectar Garmin</button>' : ""}
    </main>`;

  root.querySelector("[data-voltar]").addEventListener("click", () => ctx.voltar("#/perfil"));
  ligarImportar(root, ctx);

  // Volta do login na Garmin (OAuth) com erro
  const erro = new URLSearchParams(location.hash.split("?")[1] ?? "").get("erro");
  if (erro) {
    toast(erro === "outra_conta" ? "Esta conta Garmin já está ligada a outro usuário." : "O login na Garmin não foi concluído.");
    history.replaceState(null, "", "#/garmin");
  }

  const reabrir = (opcoes) => garmin(root, ctx, _params, opcoes);

  if (!g.conectado) {
    root.querySelector("[data-conectar]").addEventListener("click", () => folhaConectar(g, reabrir, ctx));
    return;
  }

  root.querySelector("[data-reconectar]")?.addEventListener("click", () => folhaConectar(g, reabrir, ctx));

  // Sincronizar (não existe com a chave recusada: aí o botão é o de reconectar)
  const botao = root.querySelector("[data-sync]");
  const status = root.querySelector("[data-sync-status]");
  async function sincronizar() {
    if (botao.getAttribute("aria-busy") === "true") return;
    botao.setAttribute("aria-busy", "true");
    botao.querySelector("svg").classList.add("spin");
    trocarTexto(botao.querySelector("[data-txt]"), "Sincronizando");
    trocarTexto(status, "Buscando…"); // curto: numa linha só, o card não muda de altura
    let novo = g;
    try {
      const r = await api("/api/garmin/sync", { method: "POST" });
      novo = await api("/api/telas/garmin");
      if (botao.isConnected) toast(resumoSync(r));
    } catch (e) {
      if (botao.isConnected) toast(e.message);
      if (e.status === 422) return botao.isConnected && reabrir(); // chave recusada: mostra o aviso
    }
    if (!botao.isConnected) return;
    botao.removeAttribute("aria-busy");
    botao.querySelector("svg").classList.remove("spin");
    trocarTexto(botao.querySelector("[data-txt]"), "Sincronizar");
    trocarTexto(status, rotuloSync(novo));
    if (novo.conectado) {
      root.querySelector("[data-km]").textContent = novo.ultimo_km != null ? num(novo.ultimo_km, 2) : "--";
      trocarTexto(root.querySelector("[data-aparelho]"), novo.aparelho);
      atualizarRecebidos(root, g.recebidos, novo.recebidos);
    }
  }
  botao?.addEventListener("click", sincronizar);
  if (sincronizarAoAbrir && botao) sincronizar();

  // Interruptores
  root.querySelector("[data-opcoes]").addEventListener("click", (e) => {
    const s = e.target.closest(".switch");
    if (!s) return;
    // Muda na hora (o interruptor responde ao toque) e desfaz se a API recusar
    const ligado = s.getAttribute("aria-checked") !== "true";
    s.setAttribute("aria-checked", String(ligado));
    api("/api/garmin/opcoes", { method: "PATCH", body: { opcoes: { [s.dataset.chave]: ligado } } }).catch(() => {
      s.setAttribute("aria-checked", String(!ligado));
      toast("Não foi possível salvar a opção.");
    });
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
      const b = e.currentTarget;
      b.disabled = true;
      try {
        await api("/api/garmin", { method: "DELETE" });
        folha.fechar();
        ctx.atualizarMe().catch(() => {}); // o botão do meio volta a ser "Adicionar treino"
        reabrir();
      } catch {
        b.disabled = false;
        toast("Não foi possível desconectar. Tente de novo.");
      }
    });
  });
}

// ---------------------------------------------------------------- recebidos

const recebido = (r, i) => {
  const corpo = `<span style="font-weight:600">${esc(r.texto)}</span><span class="num muted" style="flex-shrink:0">${esc(quandoCurto(r.quando))}</span>`;
  const rise = i == null ? "" : ` rise" style="--i:${i}`;
  return r.run_id
    ? `<a class="recebido press${rise}" href="#/treino/${esc(r.run_id)}">${corpo}</a>`
    : `<div class="recebido${rise}">${corpo}</div>`;
};

const chave = (r) => `${r.texto}|${+r.quando}`;

// Só as linhas que chegaram agora entram com a animação; as que já estavam ficam paradas
function atualizarRecebidos(root, antes, depois) {
  const lista = root.querySelector("[data-recebidos]");
  if (!lista) return;
  const vistos = new Set(antes.map(chave));
  let n = 0;
  lista.innerHTML = depois.length
    ? depois.map((r) => recebido(r, vistos.has(chave(r)) ? null : n++)).join("")
    : '<span class="muted">Nada recebido ainda.</span>';
}

// ---------------------------------------------------------------- telas

function conectado(g) {
  const recusada = g.status === "chave_recusada";
  const linha = recusada
    ? `<span class="warn-line">${icons.alert({ size: 15 })}O Garmin recusou a chave</span>`
    : `<span class="live-line"><span class="live" aria-hidden="true"></span>${esc(METODOS[g.metodo] ?? "Conectado")}</span>`;
  return `
    <section class="card rise" style="--i:1;gap:18px" aria-label="Relógio">
      <div class="row" style="gap:16px">
        ${relogio(g.ultimo_km, !recusada)}
        <div class="stack" style="gap:4px;flex:1;min-width:0">
          <span class="swap" style="font-size:18px;font-weight:700;letter-spacing:-0.02em" data-aparelho>${esc(g.aparelho)}</span>
          ${linha}
          ${g.bateria != null ? `<span class="muted" style="font-size:13px">Bateria ${g.bateria}%</span>` : ""}
        </div>
      </div>
      ${recusada ? `<button type="button" class="btn press" data-reconectar>Conectar com uma chave nova</button>` : `
      <div class="flow" aria-label="Caminho dos dados: relógio, Garmin Connect, este app">
        <div>${icons.watch({ size: 22 })}Relógio</div>
        <span class="muted">${icons.arrow({ size: 18 })}</span>
        <div>${icons.cloud({ size: 22 })}Garmin Connect</div>
        <span class="muted">${icons.arrow({ size: 18 })}</span>
        <div><span class="flow-app">${icons.play({ size: 12 })}</span>Seu app</div>
      </div>
      <div class="row-between">
        <div class="stack" style="gap:2px;min-width:0"><span class="muted" style="font-size:13px">Última sincronização</span>
          <span class="swap" style="font-size:15px;font-weight:700" data-sync-status aria-live="polite">${esc(rotuloSync(g))}</span></div>
        <button type="button" class="btn-outline press" data-sync>${icons.refresh({ size: 18 })}<span class="swap" data-txt>Sincronizar</span></button>
      </div>`}
    </section>

    <section class="card list-card rise" style="--i:2;padding:4px 20px" data-opcoes aria-label="Opções">
      ${OPCOES.map(([chave, rotulo, dica]) => `
        <div class="opt-row">
          <div class="stack" style="gap:2px;flex:1"><span style="font-size:15px;font-weight:600">${rotulo}</span><span class="muted" style="font-size:12px">${dica}</span></div>
          ${interruptor({ rotulo, ligado: !!g.opcoes[chave], chave })}
        </div>`).join("")}
    </section>

    <section class="card rise" style="--i:3;gap:4px" aria-label="Recebido recentemente">
      <h2 style="margin-bottom:4px">Recebido recentemente</h2>
      <div class="stack" style="font-size:14px" data-recebidos>
        ${g.recebidos.length ? g.recebidos.map((r) => recebido(r)).join("") : '<span class="muted">Nada recebido ainda.</span>'}
      </div>
    </section>`;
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

// ---------------------------------------------------------------- conectar

function folhaConectar(g, reabrir, ctx) {
  const podeColar = g.guarda_chave;
  const folha = abrirFolha({
    rotulo: "Conectar o Garmin",
    html: `
      <h2>Conectar o Garmin</h2>
      <p>Pela API pessoal do Garmin Connect. O app busca suas corridas, o sono, a FC de repouso e o VO₂máx.</p>
      ${g.chave_no_servidor ? `
        <button type="button" class="btn press" data-servidor style="width:100%">Usar a chave do .env</button>
        ${podeColar ? '<span class="sheet-ou" aria-hidden="true">ou cole outra chave</span>' : ""}` : ""}
      ${podeColar ? `
        <form class="stack" style="gap:12px;width:100%;text-align:left" data-form novalidate>
          <label class="field">Chave da API pessoal
            <input type="password" name="chave" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" ${g.chave_no_servidor ? "" : "autofocus"}>
          </label>
          <p class="form-error" data-erro role="alert" hidden></p>
          <button type="submit" class="btn${g.chave_no_servidor ? "-outline" : ""} press" style="width:100%;justify-content:center">Conectar</button>
          <span class="muted" style="font-size:12px;text-align:center">A chave fica guardada criptografada.</span>
        </form>` : `
        <p class="form-error">Este servidor ainda não guarda chaves: configure a TOKEN_ENCRYPTION_KEY no .env.</p>`}
      ${g.oauth ? '<button type="button" class="btn-link press" data-oauth>Entrar com a conta Garmin</button>' : ""}
      <button type="button" class="btn-link press" data-nao>Cancelar</button>`,
  });
  const el = folha.el;
  el.querySelector("[data-nao]").addEventListener("click", () => folha.fechar());

  const erro = el.querySelector("[data-erro]");
  async function conectar(corpo, botao) {
    const texto = botao.textContent;
    el.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    botao.textContent = "Conferindo a chave…";
    if (erro) erro.hidden = true;
    try {
      await api("/api/garmin/conectar", { method: "POST", body: corpo });
      folha.fechar();
      ctx.atualizarMe().catch(() => {}); // o botão do meio vira "Sincronizar"
      toast("Garmin conectado. Buscando seus treinos…");
      reabrir({ sincronizarAoAbrir: true });
    } catch (e) {
      el.querySelectorAll("button").forEach((b) => { b.disabled = false; });
      botao.textContent = texto;
      if (erro) {
        erro.textContent = e.message;
        erro.hidden = false;
        el.querySelector("input")?.setAttribute("aria-invalid", "true");
      } else toast(e.message);
    }
  }

  el.querySelector("[data-servidor]")?.addEventListener("click", (e) =>
    conectar({ usar_chave_do_servidor: true }, e.currentTarget));
  el.querySelector("[data-form]")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = e.currentTarget.elements.chave;
    const valor = input.value.trim();
    if (!valor) {
      erro.textContent = "Cole a chave da API pessoal.";
      erro.hidden = false;
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    conectar({ api_key: valor }, e.currentTarget.querySelector("[type=submit]"));
  });
  el.querySelector("input")?.addEventListener("input", (e) => {
    e.currentTarget.removeAttribute("aria-invalid");
    if (erro) erro.hidden = true;
  });
  el.querySelector("[data-oauth]")?.addEventListener("click", async (e) => {
    e.currentTarget.disabled = true;
    try {
      const { url } = await api("/api/garmin/oauth/inicio", { method: "POST" });
      location.assign(url);
    } catch (err) {
      e.currentTarget.disabled = false;
      toast(err.message);
    }
  });
}

// ---------------------------------------------------------------- importar arquivo

const importar = (i) => `
  <section class="card rise" style="--i:${i};gap:14px" aria-label="Importar arquivo">
    <div class="row-between">
      <div class="stack" style="gap:2px;min-width:0">
        <h2>Importar arquivo</h2>
        <span class="muted" style="font-size:13px">FIT, GPX ou TCX exportado do Garmin Connect</span>
      </div>
      <button type="button" class="btn-outline press" data-escolher>${icons.upload({ size: 18 })}<span class="swap" data-txt>Escolher</span></button>
    </div>
    <!-- sem "accept": no iPhone, extensões sem tipo registrado (.fit) ficariam cinza no seletor -->
    <input type="file" multiple hidden data-arquivos>
    <div class="stack" style="font-size:14px" data-resultado aria-live="polite"></div>
  </section>`;

const ICONE_STATUS = { novo: "ok", juntado: "ok", repetido: "igual", ignorado: "erro", erro: "erro" };

function itemImportado(item, i) {
  const titulo = item.texto ?? item.arquivo;
  const motivo = item.motivo?.replace(/\.$/, "");
  const detalhe = motivo ? `${item.rotulo}: ${motivo[0].toLowerCase()}${motivo.slice(1)}` : item.rotulo;
  const corpo = `
    <span class="imp-ico" data-tipo="${ICONE_STATUS[item.status]}" aria-hidden="true">${item.status === "novo" || item.status === "juntado" ? icons.check({ size: 14 }) : item.status === "repetido" ? "=" : "!"}</span>
    <span class="stack" style="gap:1px;min-width:0;flex:1"><span class="imp-tit">${esc(titulo)}</span><span class="muted" style="font-size:12px">${esc(detalhe)}</span></span>`;
  return item.run_id
    ? `<a class="recebido imp press rise" style="--i:${i}" href="#/treino/${esc(item.run_id)}">${corpo}</a>`
    : `<div class="recebido imp rise" style="--i:${i}">${corpo}</div>`;
}

function ligarImportar(root) {
  const botao = root.querySelector("[data-escolher]");
  const input = root.querySelector("[data-arquivos]");
  const saida = root.querySelector("[data-resultado]");
  botao.addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const arquivos = [...input.files];
    input.value = "";
    if (!arquivos.length) return;
    const corpo = new FormData();
    arquivos.forEach((f) => corpo.append("arquivos", f, f.name));
    botao.disabled = true;
    botao.setAttribute("aria-busy", "true");
    trocarTexto(botao.querySelector("[data-txt]"), "Enviando");
    try {
      const r = await api("/api/garmin/importar", { method: "POST", body: corpo });
      if (!saida.isConnected) return;
      saida.innerHTML = r.itens.map(itemImportado).join("");
      toast(r.importados ? `${r.importados} ${plural(r.importados, "corrida importada", "corridas importadas")}` : "Nenhuma corrida nova nos arquivos");
    } catch (e) {
      if (saida.isConnected) toast(e.message);
    } finally {
      botao.disabled = false;
      botao.removeAttribute("aria-busy");
      trocarTexto(botao.querySelector("[data-txt]"), "Escolher");
    }
  });
}
