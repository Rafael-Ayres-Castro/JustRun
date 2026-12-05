// Sincronização automática com o Garmin ao abrir o app. A Personal API não avisa quando há
// corrida nova, então o app pergunta: só se a última sincronização for antiga, e sem insistir.
import { api } from "./api.js";
import { toast } from "./ui.js";
import { plural } from "./util.js";

const VELHA_MS = 15 * 60e3; // sincroniza se a última tem mais que isto
const ESPERA_MS = 5 * 60e3; // e não tenta de novo antes disto, mesmo se falhar

let rodando = null;
let ultimaTentativa = 0;

export function sincronizarSeVelho(g, { aoComecar, aoTerminar } = {}) {
  if (!g?.conectado || !g.auto || rodando) return;
  if (g.ultima_sync && Date.now() - g.ultima_sync < VELHA_MS) return;
  if (Date.now() - ultimaTentativa < ESPERA_MS) return;
  ultimaTentativa = Date.now();
  aoComecar?.();
  rodando = api("/api/garmin/sync", { method: "POST" })
    .then((r) => {
      const n = r.novos + r.juntados;
      if (n) toast(`${n} ${plural(n, "corrida nova", "corridas novas")} do Garmin`);
      return r;
    })
    .catch(() => null) // em segundo plano: o erro aparece quando a pessoa abre a tela Garmin
    .finally(() => { rodando = null; });
  rodando.then((r) => aoTerminar?.(r));
}
