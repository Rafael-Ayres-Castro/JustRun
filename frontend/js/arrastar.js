// Segurar e arrastar um treino para outro dia (a semana do Plano).
// - Toque: segurar 350 ms levanta o treino (mexer antes disso é rolar a página, como sempre).
//   Mouse: apertar e mexer.
// - O treino segue o dedo 1:1, a partir do ponto em que foi pego; o dia embaixo do dedo acende.
//   Perto da borda da tela, a página rola sozinha.
// - Soltar num dia que aceita: o treino pousa no lugar novo e o `soltar` grava. Soltar fora (ou
//   num dia que não aceita, como o futuro para uma corrida feita): volta para onde estava.
import { reduzMovimento } from "./anim.js";

const SEGURAR_MS = 350;
const FOLGA_PX = 8; // mexer mais que isto antes de levantar = rolar
const BORDA_PX = 96; // rolagem automática perto do topo e do fim da tela
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

/**
 * @param lista  elemento com os dias (`[data-dia]`) e os treinos (`seletor`)
 * @param opts.seletor  o que pode ser arrastado
 * @param opts.pode(item, dia) → o dia aceita o treino?
 * @param opts.soltar(item, dia) → grava (pode devolver uma Promise)
 * Devolve uma função que desliga tudo.
 */
export function ligarArrasto(lista, { seletor, pode, soltar }) {
  let pendente = null; // { item, x0, y0, timer }
  let ativo = null; // { item, fantasma, origem, x0, y0, x, y, alvo, raf }

  const dias = () => [...lista.querySelectorAll("[data-dia]")];
  const diaEm = (y) => dias().find((d) => {
    const r = d.getBoundingClientRect();
    return y >= r.top && y < r.bottom;
  }) ?? null;

  // ---------------------------------------------------------------- levantar

  function levantar() {
    const { item, x0, y0 } = pendente;
    pendente = null;
    const r = item.getBoundingClientRect();
    const fantasma = item.cloneNode(true);
    fantasma.removeAttribute("href");
    fantasma.removeAttribute("id");
    fantasma.setAttribute("aria-hidden", "true");
    fantasma.className += " pl-fantasma";
    Object.assign(fantasma.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    document.body.append(fantasma);
    ativo = { item, fantasma, origem: item.closest("[data-dia]"), r, x0, y0, x: x0, y: y0, alvo: null, raf: 0 };
    item.dataset.origem = "";
    lista.dataset.arrastando = "";
    document.body.dataset.arrastando = "";
    navigator.vibrate?.(8);
    // Levanta: escala um pouco e ganha sombra (do tamanho real para o "na mão")
    fantasma.animate([{ transform: "none", boxShadow: "0 0 0 rgba(16,24,40,0)" }, { transform: "scale(1.03)" }],
      { duration: reduzMovimento() ? 0 : 160, easing: EASE_OUT });
    mover(x0, y0);
    ativo.raf = requestAnimationFrame(rolar);
  }

  function mover(x, y) {
    if (!ativo) return;
    ativo.x = x;
    ativo.y = y;
    ativo.fantasma.style.transform = `translate(${x - ativo.x0}px, ${y - ativo.y0}px) scale(1.03)`;
    marcar(diaEm(y));
  }

  function marcar(dia) {
    if (dia === ativo.alvo) return;
    if (ativo.alvo) delete ativo.alvo.dataset.alvo;
    ativo.alvo = dia;
    if (dia && dia !== ativo.origem) dia.dataset.alvo = pode(ativo.item, dia.dataset.dia) ? "sim" : "nao";
  }

  // Rolagem automática: mais rápida quanto mais perto da borda
  function rolar() {
    if (!ativo) return;
    const { y } = ativo;
    const alto = innerHeight;
    let v = 0;
    if (y < BORDA_PX) v = -Math.ceil(((BORDA_PX - y) / BORDA_PX) * 14);
    else if (y > alto - BORDA_PX) v = Math.ceil(((y - (alto - BORDA_PX)) / BORDA_PX) * 14);
    if (v) {
      window.scrollBy(0, v);
      marcar(diaEm(y));
    }
    ativo.raf = requestAnimationFrame(rolar);
  }

  // ---------------------------------------------------------------- soltar

  async function largar(cancelar = false) {
    if (!ativo) return;
    const a = ativo;
    ativo = null;
    cancelAnimationFrame(a.raf);
    delete lista.dataset.arrastando;
    delete document.body.dataset.arrastando;
    if (a.alvo) delete a.alvo.dataset.alvo;
    engolirClique();

    const dia = a.alvo?.dataset.dia;
    const vale = !cancelar && a.alvo && a.alvo !== a.origem && pode(a.item, dia);
    if (vale) {
      // O treino vai para o dia novo já (o fantasma pousa nele) e a gravação segue por trás
      const itens = a.alvo.querySelector(".pl-itens");
      itens.querySelector(".pl-descanso")?.remove();
      a.alvo.querySelector(".pl-add")?.remove();
      itens.append(a.item);
    }
    // O fantasma está preso ao lugar de onde saiu (position: fixed): pousa onde o treino está agora
    const para = a.item.getBoundingClientRect();
    const dx = para.left - a.r.left, dy = para.top - a.r.top;
    const atual = a.fantasma.style.transform;
    const pouso = a.fantasma.animate(
      [{ transform: atual }, { transform: `translate(${dx}px, ${dy}px)` }],
      { duration: reduzMovimento() ? 0 : vale ? 220 : 280, easing: EASE_OUT, fill: "forwards" },
    );
    const fim = () => {
      a.fantasma.remove();
      delete a.item.dataset.origem;
    };
    pouso.finished.then(fim, fim);
    if (vale) await soltar(a.item, dia);
  }

  // O toque que termina o arrasto não pode virar um clique no treino
  function engolirClique() {
    const bloquear = (e) => { e.preventDefault(); e.stopPropagation(); };
    window.addEventListener("click", bloquear, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", bloquear, { capture: true }), 400);
  }

  // ---------------------------------------------------------------- toque

  function aoTocar(e) {
    const item = e.target.closest(seletor);
    if (!item || e.touches.length > 1 || ativo) return cancelarPendente();
    const t = e.touches[0];
    pendente = { item, x0: t.clientX, y0: t.clientY, timer: setTimeout(levantar, SEGURAR_MS) };
    window.addEventListener("touchmove", aoMoverToque, { passive: false });
    window.addEventListener("touchend", aoSoltarToque);
    window.addEventListener("touchcancel", aoCancelarToque);
  }

  function aoMoverToque(e) {
    const t = e.touches[0];
    if (pendente) {
      if (Math.hypot(t.clientX - pendente.x0, t.clientY - pendente.y0) > FOLGA_PX) cancelarPendente();
      return;
    }
    if (!ativo) return;
    e.preventDefault(); // arrastando: a página não rola junto
    mover(t.clientX, t.clientY);
  }

  function aoSoltarToque(e) {
    if (ativo) e.preventDefault();
    tirarToque();
    cancelarPendente();
    largar();
  }

  function aoCancelarToque() {
    tirarToque();
    cancelarPendente();
    largar(true);
  }

  function tirarToque() {
    window.removeEventListener("touchmove", aoMoverToque);
    window.removeEventListener("touchend", aoSoltarToque);
    window.removeEventListener("touchcancel", aoCancelarToque);
  }

  function cancelarPendente() {
    if (pendente) clearTimeout(pendente.timer);
    pendente = null;
  }

  // ---------------------------------------------------------------- mouse

  function aoApertar(e) {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const item = e.target.closest(seletor);
    if (!item || ativo) return;
    pendente = { item, x0: e.clientX, y0: e.clientY, timer: 0 };
    const mov = (ev) => {
      if (pendente && Math.hypot(ev.clientX - pendente.x0, ev.clientY - pendente.y0) > FOLGA_PX / 2) levantar();
      if (ativo) mover(ev.clientX, ev.clientY);
    };
    const fim = () => {
      window.removeEventListener("pointermove", mov);
      window.removeEventListener("pointerup", fim);
      cancelarPendente();
      largar();
    };
    window.addEventListener("pointermove", mov);
    window.addEventListener("pointerup", fim);
  }

  const tecla = (e) => { if (e.key === "Escape" && ativo) largar(true); };
  // Segurar no Android/desktop abre o menu de contexto; aqui segurar é arrastar
  const menu = (e) => { if (e.target.closest(seletor)) e.preventDefault(); };

  lista.addEventListener("touchstart", aoTocar, { passive: true });
  lista.addEventListener("pointerdown", aoApertar);
  lista.addEventListener("contextmenu", menu);
  lista.addEventListener("dragstart", (e) => e.preventDefault()); // o arrastar nativo de links
  document.addEventListener("keydown", tecla);

  return () => {
    cancelarPendente();
    tirarToque();
    largar(true);
    document.removeEventListener("keydown", tecla);
  };
}
