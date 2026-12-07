// O botão do meio da tab bar. O app não grava corridas: os treinos chegam do Garmin.
// - Garmin conectado: "Sincronizar". Gira enquanto busca, vira um check verde por um instante
//   quando termina, e a tela atual é montada de novo se chegou algo.
// - Sem Garmin: "Adicionar treino" (lançamento manual, #/anotar/novo).
import { mudouAlgo, sincronizar } from "./garmin-auto.js";

const OK_MS = 1400; // quanto tempo o check fica antes de voltar ao ícone de sincronizar

export function ligarBotaoCentral(botao, ctx) {
  let timerOk = 0;

  const estado = (v) => {
    clearTimeout(timerOk);
    if (v) botao.dataset.estado = v;
    else delete botao.dataset.estado;
  };

  window.addEventListener("justrun:sync", (e) => {
    const { estado: st, resumo } = e.detail;
    if (st === "rodando") {
      estado("rodando");
      botao.setAttribute("aria-busy", "true");
      return;
    }
    botao.removeAttribute("aria-busy");
    if (st === "ok") {
      estado("ok");
      timerOk = setTimeout(() => estado(null), OK_MS);
      // Corridas novas mudam Hoje, Treinos, Plano, Evolução: a tela aberta se atualiza
      if (mudouAlgo(resumo) && ctx.me && !document.querySelector(".scrim")) ctx.recarregar();
    } else {
      estado(null);
    }
  });

  botao.addEventListener("click", () => {
    if (botao.dataset.modo === "adicionar") {
      location.hash = "#/anotar/novo";
      return;
    }
    if (botao.dataset.estado === "rodando") return;
    sincronizar({ manual: true });
  });

  return {
    atualizar(me) {
      const sync = !!me?.garmin_conectado;
      botao.dataset.modo = sync ? "sincronizar" : "adicionar";
      botao.setAttribute("aria-label", sync ? "Sincronizar com o Garmin" : "Adicionar treino");
    },
  };
}
