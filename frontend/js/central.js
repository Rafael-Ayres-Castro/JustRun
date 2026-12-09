// O botão do meio da tab bar. O app não grava corridas: os treinos chegam do Garmin.
// - Garmin conectado: "Sincronizar". Gira enquanto busca, vira um check verde por um instante
//   quando termina; corrida nova abre a folha de confirmar (js/confirmar.js) e a tela atual é
//   montada de novo se chegou algo.
// - Sem Garmin: "Adicionar treino" (lançamento manual, #/anotar/novo).
import { confirmarNovas, vaiConfirmar } from "./confirmar.js";
import { fraseDoResumo, mudouAlgo, sincronizar } from "./garmin-auto.js";
import { toast } from "./ui.js";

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
      // Corrida nova: primeiro a pessoa confirma o dia e o tipo; depois a tela aberta se atualiza
      // (corridas novas mudam Hoje, Treinos, Plano, Evolução)
      if (!mudouAlgo(resumo) || !ctx.me) return;
      if (document.querySelector(".scrim")) {
        // outra folha aberta: não empilha; avisa em toast o que a folha de confirmar diria
        if (vaiConfirmar(resumo)) toast(fraseDoResumo(resumo));
        return;
      }
      confirmarNovas(resumo).then(() => {
        if (!document.querySelector(".scrim")) ctx.recarregar();
      });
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
