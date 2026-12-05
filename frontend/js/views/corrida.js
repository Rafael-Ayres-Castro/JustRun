// Corrida ao vivo. Na etapa 2 é um mock que avança sozinho a partir do estado do design
// (no meio de um longão); na etapa 3 o GPS (watchPosition) alimenta o mesmo estado.
import { icons } from "../icons.js";
import { CAMADAS, criarMapa, marcadorPosicao, tracarRota, trocarCamada } from "../mapa.js";
import * as mock from "../mock.js";
import { abrirFolha, toast } from "../ui.js";
import { duracao, esc, km, ritmo } from "../util.js";
import { botaoMapa } from "./partes.js";

export async function corrida(root, ctx) {
  const e = mock.corridaAoVivo();
  const planejado = `${Math.round(e.planejado_m / 1000)} km planejados`;

  root.innerHTML = `
    <main class="run"${e.pausado ? " data-pausado" : ""}>
      <div class="run-map" data-mapa role="img" aria-label="Mapa ao vivo com o percurso até agora"></div>
      <div class="map-top">
        ${botaoMapa({ rotulo: "Voltar", icone: icons.back({ size: 22 }), attrs: "data-voltar" })}
        <div class="map-pill"><span class="dot" aria-hidden="true"></span>GPS forte</div>
        ${botaoMapa({ rotulo: "Camadas do mapa", icone: icons.layers({ size: 22 }), attrs: 'data-camadas aria-pressed="false"' })}
      </div>

      <section class="run-sheet" aria-label="Corrida em andamento">
        <div class="grabber" aria-hidden="true"></div>
        <div class="row run-status">
          <span class="badge">${esc(mock.TIPOS[e.run_type])}</span>
          <span data-status>${e.pausado ? "Pausado" : `Gravando · ${planejado}`}</span>
        </div>
        <div class="run-timer">
          <span class="num" data-tempo>${duracao(e.decorrido_s)}</span>
          <span class="muted">Tempo total</span>
        </div>
        <div class="run-stats">
          <div><span class="num" data-km>${km(e.distancia_m)}</span><span>km</span></div>
          <div><span class="num" data-ritmo>${ritmo(e.ultimo_km.ritmo)}</span><span>ritmo /km</span></div>
          <div><span class="num">—</span><span>bpm</span></div>
        </div>
        <div class="run-strip" aria-live="polite" data-faixa></div>
        <div class="run-ctrls">
          <button type="button" class="ctrl-sm press" data-volta>${icons.flag({ size: 20 })}Volta</button>
          <button type="button" class="ctrl-main press" data-pausa aria-label="${e.pausado ? "Retomar" : "Pausar"}">${e.pausado ? icons.play({ size: 32 }) : icons.pause({ size: 30 })}</button>
          <button type="button" class="ctrl-sm hold press" data-fim aria-label="Finalizar treino" aria-describedby="dica-fim">
            <span class="hold-face">${icons.stop({ size: 18 })}<span>Segure</span></span>
            <span class="hold-face hold-fill" aria-hidden="true">${icons.stop({ size: 18 })}<span>Segure</span></span></button>
        </div>
        <span class="muted run-hint" id="dica-fim">Segure o quadrado para finalizar</span>
      </section>
    </main>`;

  const main = root.querySelector(".run");
  const $ = (s) => root.querySelector(s);

  // ---------------------------------------------------------------- mapa
  const sheet = $(".run-sheet");
  const ajustarAltura = () => main.style.setProperty("--sheet-h", `${sheet.offsetHeight}px`);
  ajustarAltura();
  const map = criarMapa($("[data-mapa]"), { interativo: true });
  const pts = mock.percursoAoVivo(e);
  const rota = tracarRota(map, pts, { ajuste: null, duracao: 1400, atraso: 0 });
  map.setView(pts.at(-1), 14, { animate: false });
  const posicao = marcadorPosicao(pts.at(-1)).addTo(map);
  const ro = new ResizeObserver(() => { ajustarAltura(); map.invalidateSize(); });
  ro.observe(sheet);

  // Segue o corredor, a menos que a pessoa tenha arrastado o mapa há pouco
  let arrastouEm = 0;
  map.on("dragstart", () => { arrastouEm = Date.now(); });

  let camada = "padrao";
  $("[data-camadas]").addEventListener("click", (ev) => {
    camada = camada === "padrao" ? "humanitario" : "padrao";
    trocarCamada(map, camada);
    ev.currentTarget.setAttribute("aria-pressed", String(camada !== "padrao"));
    toast(`Mapa: ${CAMADAS[camada].nome.toLowerCase()}`);
  });

  // ---------------------------------------------------------------- relógio (mock)
  const faixa = $("[data-faixa]");
  let avisoAte = 0;
  const desenharFaixa = () => {
    if (Date.now() < avisoAte) return;
    const u = e.ultimo_km;
    const dentro = u.ritmo >= e.alvo[0] - 5 && u.ritmo <= e.alvo[1];
    faixa.innerHTML = `<span class="muted">Km ${u.indice} · <b class="num">${ritmo(u.ritmo)}</b></span>
      <span class="${dentro ? "ok" : "warn"}">${dentro ? "Dentro do ritmo alvo" : u.ritmo < e.alvo[0] ? "Acima do ritmo alvo" : "Abaixo do ritmo alvo"}</span>`;
  };
  desenharFaixa();

  e.tick ??= performance.now();
  if (e.pausado) e.tick = performance.now();
  let inicioKm = e.inicio_km_s ?? e.decorrido_s - (e.distancia_m % 1000) / 1000 * e.ultimo_km.ritmo;
  let fase = 0;

  const passo = () => {
    const agora = performance.now();
    const dt = Math.min(5, (agora - e.tick) / 1000);
    e.tick = agora;
    if (e.pausado) return;
    fase += dt;
    const ritmoAgora = 324 + Math.sin(fase / 9) * 6; // oscila em torno de 5'24"
    const kmAntes = Math.floor(e.distancia_m / 1000);
    e.decorrido_s += dt;
    e.distancia_m += (dt / ritmoAgora) * 1000;
    if (Math.floor(e.distancia_m / 1000) > kmAntes) {
      e.ultimo_km = { indice: kmAntes + 1, ritmo: e.decorrido_s - inicioKm };
      inicioKm = e.decorrido_s;
      desenharFaixa();
    }
    e.inicio_km_s = inicioKm;
    $("[data-tempo]").textContent = duracao(e.decorrido_s);
    $("[data-km]").textContent = km(e.distancia_m);
    $("[data-ritmo]").textContent = ritmo(ritmoAgora);
    const trecho = mock.percursoAoVivo(e);
    const pos = trecho.at(-1);
    rota.linha.setLatLngs(trecho);
    rota.borda.setLatLngs(trecho);
    posicao.setLatLng(pos);
    if (Date.now() - arrastouEm > 10000 && !map.getBounds().pad(-0.3).contains(pos)) map.panTo(pos, { animate: true, duration: 0.6 });
  };
  const relogio = setInterval(passo, 1000);

  // ---------------------------------------------------------------- pausar, volta, voltar
  $("[data-pausa]").addEventListener("click", (ev) => {
    passo();
    e.pausado = !e.pausado;
    main.toggleAttribute("data-pausado", e.pausado);
    const b = ev.currentTarget;
    b.setAttribute("aria-label", e.pausado ? "Retomar" : "Pausar");
    b.innerHTML = e.pausado ? icons.play({ size: 32 }) : icons.pause({ size: 30 });
    $("[data-status]").textContent = e.pausado ? "Pausado" : `Gravando · ${planejado}`;
  });

  $("[data-volta]").addEventListener("click", () => {
    e.voltas += 1;
    avisoAte = Date.now() + 2500;
    faixa.innerHTML = `<span class="muted">Volta <b class="num">${e.voltas}</b> marcada</span><span class="num muted">${duracao(e.decorrido_s)}</span>`;
    setTimeout(desenharFaixa, 2600);
  });

  $("[data-voltar]").addEventListener("click", () => ctx.voltar("#/hoje"));

  // ---------------------------------------------------------------- segurar 1,5 s para finalizar
  const fim = $("[data-fim]");
  let segurando = 0, desde = 0;
  const comecar = () => {
    if (segurando) return;
    desde = Date.now();
    fim.setAttribute("data-holding", "");
    segurando = setTimeout(finalizar, 1500);
  };
  const parar = () => {
    if (!segurando) return;
    clearTimeout(segurando);
    segurando = 0;
    fim.removeAttribute("data-holding");
    if (Date.now() - desde < 300) toast("Segure por 1,5 s para finalizar.");
  };
  fim.addEventListener("pointerdown", (ev) => { if (ev.button === 0) comecar(); });
  for (const t of ["pointerup", "pointerleave", "pointercancel"]) fim.addEventListener(t, parar);
  fim.addEventListener("keydown", (ev) => {
    if ((ev.key === " " || ev.key === "Enter") && !ev.repeat) { ev.preventDefault(); comecar(); }
  });
  fim.addEventListener("keyup", (ev) => { if (ev.key === " " || ev.key === "Enter") parar(); });
  fim.addEventListener("contextmenu", (ev) => ev.preventDefault());

  async function finalizar() {
    segurando = 0;
    fim.removeAttribute("data-holding");
    passo();
    clearInterval(relogio);
    const total = `${km(e.distancia_m)} km em ${duracao(e.decorrido_s)}`;
    const id = await mock.finalizarCorrida(e);
    const folha = abrirFolha({
      rotulo: "Treino salvo",
      cancelavel: false,
      html: `
        <div class="sheet-ok">${icons.check({ size: 28 })}</div>
        <h2>Treino salvo</h2>
        <p>${esc(total)} · salvo no seu histórico</p>
        <a href="#/anotar/${esc(id)}" class="btn press" data-trocar autofocus>Anotar como foi</a>
        <a href="#/treino/${esc(id)}" class="btn-link press" data-trocar>Ver detalhes</a>`,
    });
    // A corrida acabou: as duas saídas substituem esta tela no histórico
    folha.el.addEventListener("click", (ev) => {
      const a = ev.target.closest("a[data-trocar]");
      if (!a) return;
      ev.preventDefault();
      ctx.trocar(a.getAttribute("href"));
    });
  }

  return () => {
    clearInterval(relogio);
    clearTimeout(segurando);
    ro.disconnect();
    map.remove();
  };
}
