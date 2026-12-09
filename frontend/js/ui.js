// Componentes compartilhados: toast, controle segmentado, interruptor e folha (bottom sheet).
import { icons } from "./icons.js";
import { esc } from "./util.js";

// ---------------------------------------------------------------- toast

// Uma região aria-live fixa; só o texto muda. Entra e sai pelo mesmo lado (de baixo
// quando há tab bar, de cima nas telas sem ela).
let toastEl = null;
let toastTimer = 0;

export function toast(msg) {
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.className = "toast";
    toastEl.setAttribute("role", "status");
    toastEl.setAttribute("aria-live", "polite");
    document.body.append(toastEl);
  }
  clearTimeout(toastTimer);
  // com uma folha aberta, embaixo cobriria os botões dela
  toastEl.dataset.pos = document.body.dataset.chrome === "tabs" && !document.querySelector(".scrim") ? "baixo" : "topo";
  toastEl.textContent = msg;
  toastEl.dataset.open = "";
  toastTimer = setTimeout(() => delete toastEl.dataset.open, 2600);
}

// ---------------------------------------------------------------- controle segmentado

// O "polegar" branco desliza até a opção escolhida (transform, interrompível).
export function segmentado({ rotulo, opcoes, atual, cls = "" }) {
  const idx = Math.max(0, opcoes.findIndex((o) => o.valor === atual));
  return `<div class="seg ${cls}" role="tablist" aria-label="${esc(rotulo)}" style="--n:${opcoes.length};--sel:${idx}">
    <span class="seg-thumb" aria-hidden="true"></span>
    ${opcoes.map((o, i) => `<button type="button" role="tab" class="seg-btn press" data-valor="${esc(o.valor)}"
      aria-selected="${i === idx}" tabindex="${i === idx ? 0 : -1}">${esc(o.texto)}</button>`).join("")}
  </div>`;
}

export function ligarSegmentado(el, aoMudar) {
  const botoes = [...el.querySelectorAll(".seg-btn")];
  const escolher = (i, focar = false) => {
    const atual = botoes.findIndex((b) => b.getAttribute("aria-selected") === "true");
    botoes.forEach((b, j) => {
      b.setAttribute("aria-selected", String(j === i));
      b.tabIndex = j === i ? 0 : -1;
    });
    el.style.setProperty("--sel", i);
    if (focar) botoes[i].focus();
    if (i !== atual) aoMudar(botoes[i].dataset.valor);
  };
  botoes.forEach((b, i) => b.addEventListener("click", () => escolher(i)));
  el.addEventListener("keydown", (e) => {
    const i = botoes.indexOf(document.activeElement);
    if (i < 0) return;
    const alvo = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: botoes.length - 1 }[e.key];
    if (alvo === undefined) return;
    e.preventDefault();
    escolher((alvo + botoes.length) % botoes.length, true);
  });
}

// ---------------------------------------------------------------- interruptor

export const interruptor = ({ rotulo, ligado, chave }) =>
  `<button type="button" role="switch" class="switch" aria-checked="${ligado}" aria-label="${esc(rotulo)}" data-chave="${esc(chave)}"><span class="knob"></span></button>`;

// ---------------------------------------------------------------- folha (bottom sheet)

const abertas = new Set();
let seq = 0;

// Resistência progressiva além do limite (rubber band): quanto mais longe, menos acompanha
const borracha = (x, d, k = 0.55) => (x * d * k) / (d + k * Math.abs(x));

/**
 * Folha no estilo do iOS: sobe com a curva de gaveta, tem o puxador, o título e o X para
 * fechar, e fecha ao ser arrastada para baixo (pelo topo ou pelo conteúdo já no início).
 * O fundo escurece e fica inerte enquanto ela está aberta.
 * `titulo`: o texto do topo (sem ele, o topo só tem o puxador e o X).
 * `cancelavel`: false tira o X, o toque no fundo, o Esc e o arrastar para fechar.
 * Devolve { el, fechar, aoFechar(fn) }.
 */
export function abrirFolha({ html, rotulo, titulo = null, cancelavel = true }) {
  const id = `folha-${++seq}`;
  const scrim = document.createElement("div");
  scrim.className = "scrim";
  scrim.innerHTML = `
    <div class="sheet" role="dialog" aria-modal="true" ${titulo ? `aria-labelledby="${id}"` : `aria-label="${esc(rotulo ?? "")}"`} tabindex="-1">
      <div class="sheet-cab">
        <span class="sheet-grab" aria-hidden="true"></span>
        ${titulo ? `<h2 class="sheet-titulo" id="${id}">${esc(titulo)}</h2>` : ""}
        ${cancelavel ? `<button type="button" class="sheet-x" aria-label="Fechar">${icons.close({ size: 16, width: 2.6 })}</button>` : ""}
      </div>
      <div class="sheet-corpo">${html}</div>
    </div>`;
  const folha = scrim.firstElementChild;
  const corpo = folha.querySelector(".sheet-corpo");
  const fundo = [document.getElementById("view"), document.querySelector(".tabbar")];
  const antes = document.activeElement;
  const depois = [];
  document.body.append(scrim);
  fundo.forEach((e) => { if (e) e.inert = true; });

  // Fileiras de chips que rolam na horizontal: o escolhido aparece sem precisar procurar
  folha.querySelectorAll(".grupo-chips .chips").forEach((fila) => {
    const sel = fila.querySelector('[aria-pressed="true"]');
    if (sel) fila.scrollLeft = sel.offsetLeft - (fila.clientWidth - sel.offsetWidth) / 2;
  });

  scrim.getBoundingClientRect(); // fixa o estado inicial antes da transição
  scrim.dataset.open = "";
  (folha.querySelector("[autofocus]") ?? folha).focus({ preventScroll: true });

  const tecla = (e) => { if (e.key === "Escape" && cancelavel) fechar(); };
  document.addEventListener("keydown", tecla);
  if (cancelavel) {
    scrim.addEventListener("click", (e) => { if (e.target === scrim) fechar(); });
    folha.querySelector(".sheet-x").addEventListener("click", () => fechar());
  }

  let fechada = false;
  // `velocidade` (px/ms): veio de um arrasto; a folha continua descendo no ritmo do dedo
  function fechar({ imediato = false, velocidade = 0 } = {}) {
    if (fechada) return;
    fechada = true;
    abertas.delete(fechar);
    document.removeEventListener("keydown", tecla);
    fundo.forEach((e) => { if (e) e.inert = false; });
    depois.forEach((fn) => fn());
    if (imediato) return scrim.remove();
    if (velocidade > 0) {
      const falta = folha.offsetHeight - (new DOMMatrixReadOnly(getComputedStyle(folha).transform).m42 || 0);
      const ms = Math.round(Math.min(300, Math.max(160, falta / velocidade)));
      folha.style.transition = `transform ${ms}ms cubic-bezier(0.23, 1, 0.32, 1)`;
    } else {
      folha.style.transition = "";
    }
    folha.style.transform = "";
    delete scrim.dataset.open;
    const sair = () => scrim.remove();
    folha.addEventListener("transitionend", sair, { once: true });
    setTimeout(sair, 420);
    antes?.focus?.({ preventScroll: true });
  }
  abertas.add(fechar);
  ligarArrastoDaFolha(scrim, folha, corpo, cancelavel, fechar);
  return { el: folha, fechar, aoFechar: (fn) => depois.push(fn) };
}

// Arrastar para baixo: o topo sempre; o conteúdo só quando já está no início da rolagem.
// A folha segue o dedo 1:1; ao soltar, fecha se passou de um terço ou se foi um gesto rápido
// para baixo; senão volta. Para cima, resiste (rubber band).
function ligarArrastoDaFolha(scrim, folha, corpo, cancelavel, fechar) {
  let y0 = 0, x0 = 0, dy = 0, estado = "parado"; // parado | decidindo | arrastando
  let amostras = [];
  const BASE = 0.35; // opacidade do fundo (a mesma do CSS)

  const mover = (y) => {
    dy = y - y0;
    const h = folha.offsetHeight;
    const v = dy < 0 ? -borracha(-dy, h) : cancelavel ? dy : borracha(dy, h);
    folha.style.transform = `translateY(${v}px)`;
    scrim.style.backgroundColor = `rgba(17, 17, 17, ${(BASE * (1 - Math.max(0, v) / h)).toFixed(3)})`;
    amostras.push({ y, t: performance.now() });
    if (amostras.length > 6) amostras.shift();
  };
  const comecar = () => {
    estado = "arrastando";
    folha.style.transition = "none";
    folha.dataset.arrastando = "";
  };
  const soltar = () => {
    if (estado !== "arrastando") { estado = "parado"; return; }
    estado = "parado";
    delete folha.dataset.arrastando;
    const a = amostras[0], b = amostras.at(-1);
    const vel = a && b && b.t > a.t ? (b.y - a.y) / (b.t - a.t) : 0; // px/ms, + = para baixo
    amostras = [];
    const h = folha.offsetHeight;
    if (cancelavel && dy > 0 && (vel > 0.5 || (dy > h / 3 && vel > -0.1))) {
      fechar({ velocidade: Math.max(vel, 0.8) });
      return;
    }
    folha.style.transition = "transform 420ms var(--ease-drawer)";
    folha.style.transform = "";
    scrim.style.backgroundColor = "";
  };

  // Topo: ponteiro (dedo ou mouse). O X continua sendo um botão: só arrasta depois de mexer.
  const cab = folha.querySelector(".sheet-cab");
  cab.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return;
    y0 = e.clientY; x0 = e.clientX; dy = 0; amostras = [];
    estado = "decidindo";
    const mov = (ev) => {
      if (estado === "decidindo" && Math.abs(ev.clientY - y0) > 4) {
        cab.setPointerCapture(ev.pointerId);
        comecar();
      }
      if (estado === "arrastando") mover(ev.clientY);
    };
    const fim = () => {
      cab.removeEventListener("pointermove", mov);
      soltar();
    };
    cab.addEventListener("pointermove", mov);
    cab.addEventListener("pointerup", fim, { once: true });
    cab.addEventListener("pointercancel", fim, { once: true });
  });

  // Conteúdo: toque. Só vira arrasto se for para baixo, vertical e com a rolagem no topo.
  const campo = "input, textarea, select, [data-sem-arrasto]";
  corpo.addEventListener("touchstart", (e) => {
    if (e.touches.length > 1 || e.target.closest(campo)) { estado = "parado"; return; }
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; dy = 0; amostras = [];
    estado = corpo.scrollTop <= 0 ? "decidindo" : "parado";
  }, { passive: true });
  corpo.addEventListener("touchmove", (e) => {
    if (estado === "parado") return;
    const t = e.touches[0];
    if (estado === "decidindo") {
      const ddy = t.clientY - y0, ddx = t.clientX - x0;
      if (Math.abs(ddy) < 6 && Math.abs(ddx) < 6) return;
      if (ddy <= 0 || Math.abs(ddx) > Math.abs(ddy) || corpo.scrollTop > 0) { estado = "parado"; return; }
      y0 = t.clientY; // começa do ponto em que decidiu: sem pulo
      comecar();
    }
    e.preventDefault();
    mover(t.clientY);
  }, { passive: false });
  corpo.addEventListener("touchend", soltar);
  corpo.addEventListener("touchcancel", soltar);
}

// Ao trocar de tela, nenhuma folha fica para trás
export function fecharFolhas() {
  for (const f of [...abertas]) f({ imediato: true });
}
