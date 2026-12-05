// Buscar pessoas (#/buscar): pelo nome ou pelo @. Sem nada digitado, mostra sugestões.
import { api } from "../api.js";
import { icons } from "../icons.js";
import { ligarSeguir, linhaPessoa } from "../social.js";
import { esc } from "../util.js";

let ultimoTermo = "";

export async function buscar(root, ctx) {
  const inicial = await api(`/api/social/pessoas?q=${encodeURIComponent(ultimoTermo)}`, { signal: ctx.signal });

  root.innerHTML = `
    <main class="screen sem-tabs">
      <nav class="nav-bar">
        <button type="button" class="round-btn press" data-voltar aria-label="Voltar">${icons.back({ size: 22 })}</button>
        <span class="nav-titulo">Buscar pessoas</span>
        <span></span>
      </nav>
      <form class="busca" role="search" data-form>
        ${icons.search({ size: 18 })}
        <label class="sr-only" for="busca-q">Nome ou @</label>
        <input id="busca-q" type="search" name="q" placeholder="Nome ou @" value="${esc(ultimoTermo)}"
          autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="search">
      </form>
      <div data-resultado aria-live="polite">${resultado(inicial)}</div>
    </main>`;

  root.querySelector("[data-voltar]").addEventListener("click", () => ctx.voltar("#/amigos"));
  ligarSeguir(root);

  const input = root.querySelector("#busca-q");
  const saida = root.querySelector("[data-resultado]");
  let timer = 0, pedido = 0;
  const procurar = async () => {
    const termo = input.value.trim();
    ultimoTermo = termo;
    const meu = ++pedido;
    try {
      const r = await api(`/api/social/pessoas?q=${encodeURIComponent(termo)}`, { signal: ctx.signal });
      if (meu === pedido) saida.innerHTML = resultado(r);
    } catch (e) {
      if (e.name !== "AbortError" && meu === pedido) saida.innerHTML = '<p class="placeholder">Não foi possível buscar agora.</p>';
    }
  };
  // Espera a pessoa parar de digitar (250 ms) antes de perguntar à API
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(procurar, 250);
  });
  root.querySelector("[data-form]").addEventListener("submit", (ev) => {
    ev.preventDefault();
    clearTimeout(timer);
    input.blur(); // fecha o teclado para mostrar os resultados
    procurar();
  });
  return () => clearTimeout(timer);
}

function resultado(r) {
  if (r.termo) {
    return r.pessoas.length
      ? `<section class="card list-card"><ul class="pessoas">${r.pessoas.map(linhaPessoa).join("")}</ul></section>`
      : `<p class="placeholder" style="text-align:center;padding:24px 0">Ninguém com “${esc(r.termo)}”.</p>`;
  }
  return r.sugestoes.length
    ? `<div class="list-head"><h2>Sugestões</h2></div>
       <section class="card list-card rise" style="--i:1"><ul class="pessoas">${r.sugestoes.map(linhaPessoa).join("")}</ul></section>`
    : '<p class="placeholder" style="text-align:center;padding:24px 0">Procure amigos pelo nome ou pelo @.</p>';
}
