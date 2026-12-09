// Sincronizar com o Garmin. Dois caminhos usam o mesmo pedido em andamento:
// - o botão do meio da tab bar (js/central.js), quando a pessoa toca;
// - a Hoje ao abrir, se a última sincronização for antiga (a Personal API não avisa quando há
//   corrida nova, então o app pergunta, sem insistir).
// Quem precisa saber (o botão, o ponto do Garmin na Hoje) ouve "justrun:sync" em window,
// com detail = { estado: "rodando" | "ok" | "erro", resumo?, erro? }.
import { api } from "./api.js";
import { vaiConfirmar } from "./confirmar.js";
import { toast } from "./ui.js";
import { plural } from "./util.js";

const VELHA_MS = 15 * 60e3; // sincroniza sozinho se a última tem mais que isto
const ESPERA_MS = 5 * 60e3; // e não tenta de novo antes disto, mesmo se falhar

let rodando = null;
let ultimaTentativa = 0;

export const sincronizando = () => rodando !== null;

const avisar = (detail) => window.dispatchEvent(new CustomEvent("justrun:sync", { detail }));

// O que mudou, numa frase: corridas novas e treinos do plano que viraram "feito"
export function fraseDoResumo(r) {
  const n = r.novos + r.juntados;
  const feitos = r.cumpridos ?? [];
  const partes = [];
  if (n) partes.push(`${n} ${plural(n, "corrida nova", "corridas novas")}`);
  if (feitos.length === 1) partes.push(`${feitos[0].title} feito ✓`);
  else if (feitos.length > 1) partes.push(`${feitos.length} treinos do plano feitos ✓`);
  if (!partes.length && r.dias_saude) partes.push("dados de saúde atualizados");
  return partes.length ? partes.join(" · ") : null;
}

function mensagemDeErro(e) {
  if (e?.status === 0) return "Sem conexão. Tente de novo quando a internet voltar.";
  if (e?.status === 422 || e?.status === 404) return e.message; // chave recusada, sem conexão com o Garmin
  return "Não deu para sincronizar agora. Tente de novo.";
}

/**
 * Sincroniza agora (ou devolve a sincronização em andamento).
 * `manual`: veio de um toque, então sempre responde com um toast, mesmo sem novidade ou com erro.
 */
export function sincronizar({ manual = false } = {}) {
  if (rodando) return rodando;
  ultimaTentativa = Date.now();
  avisar({ estado: "rodando" });
  rodando = api("/api/garmin/sync", { method: "POST" })
    .then((r) => {
      const frase = fraseDoResumo(r);
      // corrida nova: a folha de confirmar (js/confirmar.js) já mostra o que chegou
      if (!vaiConfirmar(r)) {
        if (frase) toast(frase);
        else if (manual) toast("Tudo em dia com o Garmin.");
      }
      avisar({ estado: "ok", resumo: r });
      return r;
    })
    .catch((e) => {
      if (manual) toast(mensagemDeErro(e)); // em segundo plano, o erro aparece na tela Garmin
      avisar({ estado: "erro", erro: e });
      return null;
    })
    .finally(() => { rodando = null; });
  return rodando;
}

// A Hoje chama ao abrir: só sincroniza se a última for antiga e a conexão for automática
export function sincronizarSeVelho(g) {
  if (!g?.conectado || !g.auto || rodando) return;
  if (g.ultima_sync && Date.now() - g.ultima_sync < VELHA_MS) return;
  if (Date.now() - ultimaTentativa < ESPERA_MS) return;
  sincronizar();
}

// Houve novidade que muda o que as telas mostram?
export const mudouAlgo = (r) => !!r && (r.novos + r.juntados > 0 || (r.cumpridos ?? []).length > 0);
