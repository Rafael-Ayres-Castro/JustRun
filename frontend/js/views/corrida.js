// Corrida ao vivo com o GPS do celular (watchPosition), tela acesa (Wake Lock) e estado no
// localStorage (js/gps.js). Estados da tela: pronta → correndo ⇄ pausada → finalizada → salva.
// "finalizada" só dura até a API confirmar; se o envio falhar, a corrida espera aqui.
import { ApiError, api } from "../api.js";
import { reduzMovimento } from "../anim.js";
import { TIPOS } from "../dominio.js";
import * as gps from "../gps.js";
import { icons } from "../icons.js";
import { CAMADAS, criarMapa, marcadorPosicao, tracarRota, trocarCamada } from "../mapa.js";
import { abrirFolha, fecharFolhas, toast } from "../ui.js";
import { duracao, esc, km, ritmo } from "../util.js";
import { alternarVoz, prepararVoz, vozDisponivel, vozLigada } from "../voz.js";
import { botaoMapa } from "./partes.js";

// Sem nenhuma posição conhecida, o mapa abre mostrando o Brasil inteiro
const SEM_POSICAO = { centro: [-14.2, -51.9], zoom: 4 };

const ICONE_MAIN = {
  pronta: () => icons.play({ size: 32 }),
  correndo: () => icons.pause({ size: 30 }),
  pausada: () => icons.play({ size: 32 }),
  finalizada: () => icons.check({ size: 32 }),
};
const ROTULO_MAIN = { pronta: "Começar corrida", correndo: "Pausar", pausada: "Retomar", finalizada: "Salvar corrida" };

export async function corrida(root, ctx) {
  // Sem corrida em andamento: o planejado de hoje (se houver) define tipo, distância e ritmo alvo
  let plano = null;
  if (!gps.corridaAtiva()) {
    try {
      plano = (await api("/api/telas/corrida", { signal: ctx.signal })).planejado;
    } catch (e) {
      if (e.name === "AbortError") throw e; // sem API dá para correr do mesmo jeito
    }
  }
  const cfg = () => gps.corridaAtiva() ?? {
    run_type: plano?.run_type ?? "leve",
    titulo: plano?.title ?? null,
    planned_id: plano?.id ?? null,
    planejado_m: plano?.target_distance_m ?? null,
    alvo: plano?.target_pace_min_s && plano?.target_pace_max_s ? [plano.target_pace_min_s, plano.target_pace_max_s] : null,
  };
  const estado = () => gps.corridaAtiva()?.estado ?? "pronta";

  root.innerHTML = `
    <main class="run" data-estado="${estado()}">
      <div class="run-map" data-mapa role="img" aria-label="Mapa com a sua posição e o percurso até agora"></div>
      <div class="map-top">
        ${botaoMapa({ rotulo: "Voltar", icone: icons.back({ size: 22 }), attrs: "data-voltar" })}
        <div class="map-pill" data-gps role="status"><span class="dot" aria-hidden="true"></span><span data-gps-txt>Procurando GPS</span></div>
        <div class="row" style="gap:8px">
          ${vozDisponivel() ? botaoMapa({ rotulo: "Avisos de voz a cada km", icone: vozLigada() ? icons.sound({ size: 22 }) : icons.soundOff({ size: 22 }), attrs: `data-voz aria-pressed="${vozLigada()}"` }) : ""}
          ${botaoMapa({ rotulo: "Camadas do mapa", icone: icons.layers({ size: 22 }), attrs: 'data-camadas aria-pressed="false"' })}
        </div>
      </div>

      <section class="run-sheet" aria-label="Corrida">
        <div class="grabber" aria-hidden="true"></div>
        <div class="row run-status">
          <span class="badge">${esc(TIPOS[cfg().run_type])}</span>
          <span data-status></span>
        </div>
        <div class="run-timer">
          <span class="num" data-tempo>0:00</span>
          <span class="muted">Tempo em movimento</span>
        </div>
        <div class="run-stats">
          <div><span class="num" data-km>0,00</span><span>km</span></div>
          <div><span class="num" data-ritmo>—</span><span>ritmo /km</span></div>
          <div><span class="num" aria-label="sem dado">—</span><span>bpm</span></div>
        </div>
        <div class="run-strip" aria-live="polite" data-faixa></div>
        <div class="run-ctrls">
          <button type="button" class="ctrl-sm side press" data-volta>${icons.flag({ size: 20 })}Volta</button>
          <button type="button" class="ctrl-main press" data-main></button>
          <button type="button" class="ctrl-sm side hold press" data-fim aria-label="Finalizar treino" aria-describedby="dica-fim">
            <span class="hold-face">${icons.stop({ size: 18 })}<span>Segure</span></span>
            <span class="hold-face hold-fill" aria-hidden="true">${icons.stop({ size: 18 })}<span>Segure</span></span></button>
        </div>
        <span class="muted run-hint" id="dica-fim" data-dica></span>
      </section>
    </main>`;

  const $ = (s) => root.querySelector(s);
  const main = $(".run");
  const botaoMain = $("[data-main]");

  // ---------------------------------------------------------------- mapa
  const sheet = $(".run-sheet");
  const ajustarAltura = () => main.style.setProperty("--sheet-h", `${sheet.offsetHeight}px`);
  ajustarAltura();
  const map = criarMapa($("[data-mapa]"), { interativo: true });
  const inicial = gps.percurso();
  const pos0 = inicial.at(-1) ?? gps.ultimaPosicao();
  if (pos0) map.setView(pos0, 16, { animate: false });
  else map.setView(SEM_POSICAO.centro, SEM_POSICAO.zoom, { animate: false });

  let rota = inicial.length ? tracarRota(map, inicial, { ajuste: null, duracao: 1400, atraso: 0 }) : null;
  let posicao = pos0 && gps.ultimaLeitura() ? marcadorPosicao(pos0).addTo(map) : null;
  let centrou = !!gps.ultimaLeitura();

  const ro = new ResizeObserver(() => { ajustarAltura(); map.invalidateSize(); });
  ro.observe(sheet);

  // Segue o corredor, a menos que a pessoa tenha arrastado o mapa há pouco
  let arrastouEm = 0;
  map.on("dragstart", () => { arrastouEm = Date.now(); });

  $("[data-voz]")?.addEventListener("click", (ev) => {
    const ligada = alternarVoz();
    ev.currentTarget.setAttribute("aria-pressed", String(ligada));
    ev.currentTarget.innerHTML = ligada ? icons.sound({ size: 22 }) : icons.soundOff({ size: 22 });
    toast(ligada ? "Avisos de voz ligados" : "Avisos de voz desligados");
  });

  let camada = "padrao";
  $("[data-camadas]").addEventListener("click", (ev) => {
    camada = camada === "padrao" ? "humanitario" : "padrao";
    trocarCamada(map, camada);
    ev.currentTarget.setAttribute("aria-pressed", String(camada !== "padrao"));
    toast(`Mapa: ${CAMADAS[camada].nome.toLowerCase()}`);
  });

  const desenharMapa = () => {
    const l = gps.ultimaLeitura();
    if (l) {
      const pos = [l.lat, l.lon];
      if (!posicao) posicao = marcadorPosicao(pos).addTo(map);
      else posicao.setLatLng(pos);
      if (!centrou) {
        centrou = true;
        map.setView(pos, 16, { animate: !reduzMovimento() });
      } else if (Date.now() - arrastouEm > 10000 && !map.getBounds().pad(-0.3).contains(pos)) {
        map.panTo(pos, { animate: !reduzMovimento(), duration: 0.6 });
      }
    }
    const pts = gps.percurso();
    if (!pts.length) return;
    if (!rota) rota = tracarRota(map, pts, { animar: false, ajuste: null });
    else {
      rota.linha.setLatLngs(pts);
      rota.borda.setLatLngs(pts);
    }
  };

  // ---------------------------------------------------------------- GPS e textos
  const pill = $("[data-gps]");
  const desenharGps = () => {
    const erro = gps.erroDoGps();
    const l = gps.ultimaLeitura();
    let txt = "Procurando GPS", nivel = "busca";
    if (erro === "negado") [txt, nivel] = ["GPS bloqueado", "ruim"];
    else if (erro === "indisponivel" && !l) [txt, nivel] = ["Sem GPS", "ruim"];
    else if (l && Date.now() - l.em > 15000) [txt, nivel] = ["Sinal perdido", "ruim"];
    else if (l) {
      if (l.acc <= 10) [txt, nivel] = ["GPS forte", "bom"];
      else if (l.acc <= gps.PRECISAO_MAX_M) [txt, nivel] = ["GPS bom", "bom"];
      else [txt, nivel] = ["GPS fraco", "fraco"];
    }
    pill.dataset.nivel = nivel;
    $("[data-gps-txt]").textContent = txt;
  };

  const faixa = $("[data-faixa]");
  let avisoAte = 0;
  const desenharFaixa = () => {
    if (Date.now() < avisoAte) return;
    const c = gps.corridaAtiva();
    const k = cfg();
    const alvoTxt = k.alvo ? `alvo ${ritmo(k.alvo[0])}–${ritmo(k.alvo[1])}` : "";
    if (!c) {
      faixa.innerHTML = `<span class="muted">${esc(k.titulo ?? "Corrida livre")}</span><span class="muted num">${alvoTxt}</span>`;
      return;
    }
    const u = c.km.at(-1);
    if (!u) {
      faixa.innerHTML = `<span class="muted">Km 1 em andamento</span><span class="muted num">${alvoTxt}</span>`;
      return;
    }
    let aviso = `<span class="muted num">${alvoTxt}</span>`;
    if (k.alvo) {
      const dentro = u.ritmo >= k.alvo[0] - 5 && u.ritmo <= k.alvo[1];
      aviso = `<span class="${dentro ? "ok" : "warn"}">${dentro ? "Dentro do ritmo alvo" : u.ritmo < k.alvo[0] ? "Acima do ritmo alvo" : "Abaixo do ritmo alvo"}</span>`;
    }
    faixa.innerHTML = `<span class="muted">Km ${u.indice} · <b class="num">${ritmo(u.ritmo)}</b></span>${aviso}`;
  };

  const STATUS = {
    pronta: () => (cfg().planejado_m ? `Pronto · ${Math.round(cfg().planejado_m / 1000)} km planejados` : "Pronto para começar"),
    correndo: () => (cfg().planejado_m ? `Gravando · ${Math.round(cfg().planejado_m / 1000)} km planejados` : "Gravando"),
    pausada: () => "Pausado",
    finalizada: () => "Finalizada · ainda não salva",
  };
  const DICAS = {
    pronta: "Toque no play quando o GPS estiver forte",
    correndo: "Segure o quadrado para finalizar",
    pausada: "Segure o quadrado para finalizar",
    finalizada: "Toque no botão azul para salvar no histórico",
  };

  // Troca de ícone do botão principal: o novo surge com fade, leve escala e desfoque
  const trocarIcone = (e) => {
    botaoMain.innerHTML = ICONE_MAIN[e]();
    botaoMain.setAttribute("aria-label", ROTULO_MAIN[e]);
    const svg = botaoMain.firstElementChild;
    if (!svg?.animate) return;
    const quadros = reduzMovimento()
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ opacity: 0, transform: "scale(0.8)", filter: "blur(2px)" }, { opacity: 1, transform: "none", filter: "none" }];
    svg.animate(quadros, { duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
  };

  let estadoDesenhado = null;
  const desenharEstado = () => {
    const e = estado();
    if (e === estadoDesenhado) return;
    const primeiraVez = estadoDesenhado === null;
    estadoDesenhado = e;
    main.dataset.estado = e;
    $("[data-status]").textContent = STATUS[e]();
    $("[data-dica]").textContent = DICAS[e];
    if (primeiraVez) {
      botaoMain.innerHTML = ICONE_MAIN[e]();
      botaoMain.setAttribute("aria-label", ROTULO_MAIN[e]);
    } else trocarIcone(e);
    const ativa = e === "correndo" || e === "pausada";
    for (const b of root.querySelectorAll(".side")) b.disabled = !ativa;
    desenharFaixa();
  };

  const desenharNumeros = () => {
    const c = gps.corridaAtiva();
    $("[data-tempo]").textContent = duracao(gps.movimentoS(c));
    $("[data-km]").textContent = km(c?.distancia_m ?? 0);
    const r = gps.ritmoAtual();
    $("[data-ritmo]").textContent = r ? ritmo(r) : "—";
  };

  const desenharTudo = () => {
    desenharEstado();
    desenharGps();
    desenharNumeros();
    desenharMapa();
  };

  let kmMostrados = gps.corridaAtiva()?.km.length ?? 0;
  const parar = gps.ouvir(() => {
    desenharTudo();
    const n = gps.corridaAtiva()?.km.length ?? 0;
    if (n !== kmMostrados) {
      kmMostrados = n;
      desenharFaixa();
    }
  });
  gps.ligarGps();
  desenharTudo();
  const relogio = setInterval(() => { desenharNumeros(); desenharGps(); }, 1000);

  // ---------------------------------------------------------------- botões
  botaoMain.addEventListener("click", () => {
    const e = estado();
    if (e === "pronta") {
      if (gps.erroDoGps() === "negado") {
        toast("Permita o acesso à localização para gravar a corrida.");
        return;
      }
      prepararVoz(); // o iOS só libera a fala depois de um toque
      gps.iniciar(cfg());
    } else if (e === "correndo") gps.pausar();
    else if (e === "pausada") gps.retomar();
    else salvar();
  });

  $("[data-volta]").addEventListener("click", () => {
    const n = gps.marcarVolta();
    if (!n) return;
    avisoAte = Date.now() + 2500;
    faixa.innerHTML = `<span class="muted">Volta <b class="num">${n}</b> marcada</span><span class="num muted">${duracao(gps.movimentoS())}</span>`;
    setTimeout(desenharFaixa, 2600);
  });

  $("[data-voltar]").addEventListener("click", () => ctx.voltar("#/hoje"));

  // ---------------------------------------------------------------- segurar 1,5 s para finalizar
  const fim = $("[data-fim]");
  let segurando = 0, desde = 0;
  const comecar = () => {
    if (segurando || fim.disabled) return;
    desde = Date.now();
    fim.setAttribute("data-holding", "");
    segurando = setTimeout(aoFinalizar, 1500);
  };
  const soltar = () => {
    if (!segurando) return;
    clearTimeout(segurando);
    segurando = 0;
    fim.removeAttribute("data-holding");
    if (Date.now() - desde < 300) toast("Segure por 1,5 s para finalizar.");
  };
  fim.addEventListener("pointerdown", (ev) => { if (ev.button === 0) comecar(); });
  for (const t of ["pointerup", "pointerleave", "pointercancel"]) fim.addEventListener(t, soltar);
  fim.addEventListener("keydown", (ev) => {
    if ((ev.key === " " || ev.key === "Enter") && !ev.repeat) { ev.preventDefault(); comecar(); }
  });
  fim.addEventListener("keyup", (ev) => { if (ev.key === " " || ev.key === "Enter") soltar(); });
  fim.addEventListener("contextmenu", (ev) => ev.preventDefault());

  function aoFinalizar() {
    segurando = 0;
    fim.removeAttribute("data-holding");
    const c = gps.corridaAtiva();
    if (!c) return;
    if (c.distancia_m < gps.DISTANCIA_MINIMA_M) {
      const folha = abrirFolha({
        rotulo: "Corrida curta demais",
        html: `
          <h2>Corrida curta demais</h2>
          <p>Com menos de ${gps.DISTANCIA_MINIMA_M} m não há o que salvar. Quer descartar ou continuar correndo?</p>
          <button type="button" class="btn btn-danger press" data-descartar>Descartar</button>
          <button type="button" class="btn-link press" data-continuar autofocus>Continuar</button>`,
      });
      folha.el.querySelector("[data-continuar]").addEventListener("click", () => folha.fechar());
      folha.el.querySelector("[data-descartar]").addEventListener("click", () => {
        gps.descartar();
        folha.fechar({ imediato: true });
        ctx.trocar("#/hoje");
      });
      return;
    }
    gps.finalizar();
    salvar();
  }

  let salvando = false;
  async function salvar() {
    const c = gps.corridaAtiva();
    if (!c || salvando) return;
    salvando = true;
    botaoMain.disabled = true;
    $("[data-status]").textContent = "Salvando…";
    const total = `${km(c.distancia_m)} km em ${duracao(gps.movimentoS(c))}`;
    try {
      const run = await api("/api/runs/gps", { method: "POST", body: gps.payload(c) });
      gps.descartar(); // salva no servidor: o rascunho local já não é necessário
      const folha = abrirFolha({
        rotulo: "Treino salvo",
        cancelavel: false,
        html: `
          <div class="sheet-ok">${icons.check({ size: 28 })}</div>
          <h2>Treino salvo</h2>
          <p>${esc(total)} · salvo no seu histórico</p>
          <a href="#/anotar/${esc(run.id)}" class="btn press" data-trocar autofocus>Anotar como foi</a>
          <a href="#/treino/${esc(run.id)}" class="btn-link press" data-trocar>Ver detalhes</a>`,
      });
      // A corrida acabou: as duas saídas substituem esta tela no histórico
      folha.el.addEventListener("click", (ev) => {
        const a = ev.target.closest("a[data-trocar]");
        if (!a) return;
        ev.preventDefault();
        ctx.trocar(a.getAttribute("href"));
      });
    } catch (e) {
      salvando = false;
      botaoMain.disabled = false;
      estadoDesenhado = null;
      desenharEstado();
      const motivo = e instanceof ApiError && e.status && e.status !== 401 ? e.message : "Sem conexão com o servidor.";
      const folha = abrirFolha({
        rotulo: "Não foi possível salvar",
        html: `
          <h2>Não foi possível salvar</h2>
          <p>${esc(motivo)} A corrida continua guardada neste aparelho.</p>
          <button type="button" class="btn press" data-de-novo autofocus>Tentar de novo</button>
          <button type="button" class="btn-link press" data-depois>Mais tarde</button>`,
      });
      folha.el.querySelector("[data-depois]").addEventListener("click", () => folha.fechar());
      folha.el.querySelector("[data-de-novo]").addEventListener("click", () => {
        folha.fechar({ imediato: true });
        salvar();
      });
    }
  }

  // Corrida finalizada sem conseguir salvar (sem sinal): salva sozinha quando a internet volta
  const aoVoltarInternet = () => {
    if (gps.corridaAtiva()?.estado !== "finalizada" || salvando) return;
    fecharFolhas();
    salvar();
  };
  window.addEventListener("online", aoVoltarInternet);

  return () => {
    window.removeEventListener("online", aoVoltarInternet);
    parar();
    clearInterval(relogio);
    clearTimeout(segurando);
    ro.disconnect();
    map.remove();
    // Sem corrida gravando, o GPS só fica ligado enquanto a tela está aberta
    if (gps.corridaAtiva()?.estado !== "correndo") gps.desligarGps();
  };
}
