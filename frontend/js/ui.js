// Componentes compartilhados: toast, controle segmentado, interruptor e folha (bottom sheet).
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
  toastEl.dataset.pos = document.body.dataset.chrome === "tabs" ? "baixo" : "topo";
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

// Sobe com a curva de gaveta; o fundo escurece e fica inerte enquanto ela está aberta.
export function abrirFolha({ html, rotulo, cancelavel = true }) {
  const scrim = document.createElement("div");
  scrim.className = "scrim";
  scrim.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(rotulo)}" tabindex="-1">${html}</div>`;
  const folha = scrim.firstElementChild;
  const fundo = [document.getElementById("view"), document.querySelector(".tabbar")];
  const antes = document.activeElement;
  document.body.append(scrim);
  fundo.forEach((e) => { if (e) e.inert = true; });

  scrim.getBoundingClientRect(); // fixa o estado inicial antes da transição
  scrim.dataset.open = "";
  (folha.querySelector("[autofocus]") ?? folha).focus({ preventScroll: true });

  const tecla = (e) => { if (e.key === "Escape" && cancelavel) fechar(); };
  document.addEventListener("keydown", tecla);
  if (cancelavel) scrim.addEventListener("click", (e) => { if (e.target === scrim) fechar(); });

  let fechada = false;
  function fechar({ imediato = false } = {}) {
    if (fechada) return;
    fechada = true;
    abertas.delete(fechar);
    document.removeEventListener("keydown", tecla);
    fundo.forEach((e) => { if (e) e.inert = false; });
    if (imediato) return scrim.remove();
    delete scrim.dataset.open;
    const sair = () => scrim.remove();
    folha.addEventListener("transitionend", sair, { once: true });
    setTimeout(sair, 400);
    antes?.focus?.({ preventScroll: true });
  }
  abertas.add(fechar);
  return { el: folha, fechar };
}

// Ao trocar de tela, nenhuma folha fica para trás
export function fecharFolhas() {
  for (const f of [...abertas]) f({ imediato: true });
}
