// Amigos: ranking da semana, pedidos, sugestões e o feed com as corridas de quem você segue.
import { api } from "../api.js";
import { icons } from "../icons.js";
import { avatar, cardCorrida, desenharRotas, ligarCurtidas, ligarSeguir, linhaPessoa, linkPessoa } from "../social.js";
import { toast } from "../ui.js";
import { esc, num, plural } from "../util.js";

export async function amigos(root, ctx) {
  const d = await api("/api/social/feed", { signal: ctx.signal });

  root.innerHTML = `
    <main class="screen">
      <header class="screen-header rise" style="--i:0;align-items:center">
        <h1 class="screen-title">Amigos</h1>
        <div class="row" style="gap:8px">
          <a href="#/buscar" class="round-btn press" aria-label="Buscar pessoas">${icons.search({ size: 20 })}</a>
          <a href="#/notificacoes" class="round-btn press sino" aria-label="Notificações${d.notificacoes_novas ? `: ${d.notificacoes_novas} novas` : ""}">
            ${icons.bell({ size: 21 })}${d.notificacoes_novas ? `<span class="badge-n num" aria-hidden="true">${d.notificacoes_novas > 9 ? "9+" : d.notificacoes_novas}</span>` : ""}</a>
        </div>
      </header>
      ${d.pedidos ? `<a href="#/notificacoes" class="aviso-pedidos press rise" style="--i:1">
          ${icons.userPlus({ size: 20 })}<span><b>${d.pedidos} ${plural(d.pedidos, "pedido", "pedidos")}</b> para seguir você</span>${icons.next({ size: 18 })}</a>` : ""}
      ${ranking(d.ranking)}
      ${d.sugestoes.length ? sugestoes(d.sugestoes) : ""}
      <div class="stack" style="gap:14px" data-feed>
        ${d.itens.length ? d.itens.map((it, i) => cardCorrida(it, i + 2)).join("") : vazio(d.seguindo)}
      </div>
      <div class="feed-fim" data-fim>${d.proximo ? botaoMais() : d.itens.length ? fimDoFeed() : ""}</div>
    </main>`;

  desenharRotas(root);
  ligarCurtidas(root);
  ligarSeguir(root);

  // Rolagem infinita: busca a próxima página quando o fim do feed chega perto da tela.
  // O botão "Carregar mais" continua lá para quem navega por teclado ou leitor de tela.
  let proximo = d.proximo;
  let carregando = false;
  const feed = root.querySelector("[data-feed]");
  const fim = root.querySelector("[data-fim]");
  const mais = async () => {
    if (!proximo || carregando) return;
    carregando = true;
    fim.innerHTML = '<span class="spinner" aria-hidden="true"></span><span class="sr-only" role="status">Carregando mais treinos</span>';
    try {
      const pg = await api(`/api/social/feed?antes=${encodeURIComponent(proximo.toISOString())}`, { signal: ctx.signal });
      feed.insertAdjacentHTML("beforeend", pg.itens.map((it, i) => cardCorrida(it, i)).join(""));
      proximo = pg.proximo;
      fim.innerHTML = proximo ? botaoMais() : fimDoFeed();
    } catch (e) {
      if (e.name === "AbortError") return;
      fim.innerHTML = botaoMais();
      toast("Não foi possível carregar mais.");
    } finally {
      carregando = false;
    }
  };
  fim.addEventListener("click", (ev) => { if (ev.target.closest("[data-mais]")) mais(); });
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) mais(); }, { rootMargin: "600px 0px" });
  io.observe(fim);
  return () => io.disconnect();
}

const botaoMais = () => '<button type="button" class="btn-link press" data-mais>Carregar mais</button>';
const fimDoFeed = () => '<span class="muted" style="font-size:13px">Você viu tudo dos últimos treinos.</span>';

function vazio(seguindo) {
  return `
    <section class="card rise" style="--i:2;align-items:flex-start">
      <span class="vazio-ic" aria-hidden="true">${icons.users({ size: 26 })}</span>
      <h2>${seguindo ? "Nenhum treino por aqui ainda" : "Corra junto com seus amigos"}</h2>
      <p class="muted" style="margin:0">${seguindo
        ? "Quando as pessoas que você segue correrem, os treinos delas aparecem aqui."
        : "Siga pessoas para ver os treinos delas, curtir e comentar. Seus treinos aparecem para quem segue você."}</p>
      <a href="#/buscar" class="btn btn-md press">${icons.search({ size: 18 })}Encontrar pessoas</a>
    </section>`;
}

// ---------------------------------------------------------------- ranking da semana

function ranking(r) {
  if (r.itens.length < 2) return "";
  const lider = Math.max(r.itens[0].km, 0.1);
  let mostrar = r.itens.slice(0, 5);
  const eu = r.itens.find((x) => x.eu);
  if (eu && !mostrar.includes(eu)) mostrar = [...mostrar.slice(0, 4), eu];
  const resta = r.dias_restantes === 0 ? "termina hoje" : `${r.dias_restantes} ${plural(r.dias_restantes, "dia", "dias")} para acabar`;
  return `
    <section class="card rise" style="--i:1;gap:12px" aria-label="Ranking da semana">
      <div class="row-between" style="align-items:baseline">
        <h2>Ranking da semana</h2><span class="muted" style="font-size:12px">${resta}</span>
      </div>
      <ol class="rk">
        ${mostrar.map((x) => `
          <li class="rk-row${x.eu ? " eu" : ""}">
            <span class="rk-pos num${x.posicao <= 3 && x.km > 0 ? " podio" : ""}">${x.posicao}</span>
            <a href="${linkPessoa(x, x.eu)}" class="rk-pessoa press">${avatar(x, 32)}<span class="ellipsis">${esc(x.eu ? "Você" : x.nome.split(" ")[0])}</span></a>
            <span class="progress rk-barra" aria-hidden="true"><span class="fill" style="width:${Math.max(2, (x.km / lider) * 100).toFixed(1)}%"></span></span>
            <span class="rk-km num">${num(x.km)} km</span>
          </li>`).join("")}
      </ol>
    </section>`;
}

function sugestoes(lista) {
  return `
    <section class="card rise" style="--i:2;gap:4px" aria-label="Sugestões para seguir">
      <h2 style="padding-bottom:6px">Sugestões para você</h2>
      <ul class="pessoas">${lista.map(linhaPessoa).join("")}</ul>
    </section>`;
}
