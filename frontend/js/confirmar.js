// Corrida nova do Garmin: ao sincronizar, uma folha mostra cada corrida que chegou para a
// pessoa confirmar o dia e o tipo de treino (o tipo vem do plano do dia ou "leve", e o Garmin
// às vezes grava a corrida no dia errado por causa do fuso). Fechar pelo X mantém o que veio.
import { api } from "./api.js";
import { reduzMovimento } from "./anim.js";
import { TIPOS } from "./dominio.js";
import { icons } from "./icons.js";
import { decode, svgPath } from "./polyline.js";
import { abrirFolha, toast } from "./ui.js";
import { duracao, esc, isoDia, km, ritmo } from "./util.js";

// Numa primeira sincronização chegam dezenas de corridas: aí não pergunta uma por uma
export const MAX_PARA_CONFIRMAR = 5;

// O resumo pede confirmação? (aí o toast da sincronização sobra: a folha já diz o que chegou)
export const vaiConfirmar = (resumo) => {
  const n = resumo?.novas?.length ?? 0;
  return n > 0 && n <= MAX_PARA_CONFIRMAR;
};

/** Abre a folha se o resumo da sincronização trouxe corridas novas. Resolve com true se algo mudou. */
export function confirmarNovas(resumo) {
  const novas = resumo?.novas ?? [];
  if (!vaiConfirmar(resumo) || document.querySelector(".scrim")) return Promise.resolve(false);
  return new Promise((fim) => folha(novas, fim));
}

function miniatura(n) {
  const pts = n.percurso ? decode(n.percurso) : [];
  return pts.length > 1
    ? `<svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true"><path d="${svgPath(pts, 64, 10)}"/></svg>`
    : icons.shoe({ size: 26 });
}

function conteudo(n, hoje) {
  const dia = isoDia(n.started_at);
  return `
    <div class="nova-topo">
      <span class="nova-mapa">${miniatura(n)}</span>
      <div class="stack" style="gap:4px;min-width:0">
        <div class="nova-nums"><span class="nova-km num">${km(n.distance_m)}</span><span class="unit">km</span></div>
        <span class="nova-sub num">${duracao(n.duration_s)}${n.avg_pace_s_per_km ? ` · ${ritmo(n.avg_pace_s_per_km)}/km` : ""}</span>
        ${n.planejado ? `<span class="nova-plano">${icons.check({ size: 13, width: 3 })} ${esc(n.planejado)}</span>` : ""}
      </div>
    </div>
    <div class="grupo">
      <label class="linha"><span>Dia</span><input type="date" name="dia" value="${dia}" max="${hoje}" required></label>
      <div class="grupo-chips"><div class="chips" role="group" aria-label="Tipo de treino" data-tipos>
        ${Object.entries(TIPOS).map(([v, t]) => `<button type="button" class="chip press" data-v="${v}" aria-pressed="${v === n.run_type}">${t}</button>`).join("")}
      </div></div>
    </div>`;
}

function folha(novas, fim) {
  const hoje = isoDia(new Date());
  let i = 0, mudou = false;
  const f = abrirFolha({
    titulo: novas.length > 1 ? `${novas.length} corridas novas` : "Corrida nova",
    html: `
      <div class="nova" data-nova></div>
      ${novas.length > 1 ? `<div class="nova-passos" aria-hidden="true">${novas.map(() => "<span></span>").join("")}</div>` : ""}
      <p class="form-error" data-erro role="alert" hidden></p>
      <button type="button" class="btn press" data-ok>Confirmar</button>`,
  });
  f.aoFechar(() => fim(mudou));
  const el = f.el;
  const caixa = el.querySelector("[data-nova]");
  const ok = el.querySelector("[data-ok]");
  const erro = el.querySelector("[data-erro]");
  let tipo;

  const mostrar = (entrar) => {
    const n = novas[i];
    tipo = n.run_type;
    caixa.innerHTML = conteudo(n, hoje);
    caixa.setAttribute("aria-label", `Corrida ${i + 1} de ${novas.length}`);
    el.querySelectorAll(".nova-passos span").forEach((s, j) => s.toggleAttribute("data-on", j === i));
    ok.textContent = i < novas.length - 1 ? "Confirmar e ver a próxima" : "Confirmar";
    erro.hidden = true;
    // A próxima entra pela direita, como quem passa uma página
    if (entrar) {
      caixa.animate(reduzMovimento()
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [{ opacity: 0, transform: "translateX(24px)" }, { opacity: 1, transform: "none" }],
      { duration: reduzMovimento() ? 160 : 240, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
    }
  };
  mostrar(false);

  caixa.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tipos] .chip");
    if (!b) return;
    tipo = b.dataset.v;
    for (const c of b.parentElement.children) c.setAttribute("aria-pressed", String(c === b));
  });

  ok.addEventListener("click", async () => {
    const n = novas[i];
    const campo = caixa.querySelector("[name=dia]");
    const dia = campo.value;
    if (!dia || dia > hoje) {
      erro.textContent = "Escolha um dia até hoje.";
      erro.hidden = false;
      campo.setAttribute("aria-invalid", "true");
      return;
    }
    const corpo = {};
    if (tipo !== n.run_type) corpo.run_type = tipo;
    if (dia !== isoDia(n.started_at)) {
      // mesmo horário, no dia escolhido
      const [a, m, d] = dia.split("-").map(Number);
      const novo = new Date(n.started_at);
      novo.setFullYear(a, m - 1, d);
      corpo.started_at = new Date(Math.min(+novo, Date.now() - n.duration_s * 1000)).toISOString();
    }
    if (Object.keys(corpo).length) {
      ok.disabled = true;
      try {
        await api(`/api/runs/${n.id}`, { method: "PATCH", body: corpo });
        mudou = true;
      } catch (e) {
        erro.textContent = e.message;
        erro.hidden = false;
        return;
      } finally {
        ok.disabled = false;
      }
    }
    if (++i < novas.length) return mostrar(true);
    f.fechar();
    if (mudou) toast(novas.length > 1 ? "Corridas confirmadas." : "Corrida confirmada.");
  });
}
