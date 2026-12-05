// Treino de outra pessoa (#/atividade/:id): mapa sem o começo e o fim, números, parciais,
// curtidas e comentários. O seu próprio treino abre no detalhe completo (#/treino/:id).
import { ApiError, api } from "../api.js";
import { icons, statIcons } from "../icons.js";
import { criarMapa, tracarRota } from "../mapa.js";
import { decode } from "../polyline.js";
import { avatar, ligarCurtidas, ligarSecaoSocial, linkPessoa, quando, secaoSocial } from "../social.js";
import { duracao, esc, km, ritmo } from "../util.js";
import { botaoMapa, naoEncontrado, stat } from "./partes.js";
import { parciais } from "./treino.js";

export async function atividade(root, ctx, [id]) {
  let d;
  try {
    d = await api(`/api/social/corridas/${encodeURIComponent(id)}`, { signal: ctx.signal });
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
    root.innerHTML = naoEncontrado("Esse treino não existe ou não está visível para você.", "#/amigos");
    return;
  }
  if (d.minha) return ctx.trocar(`#/treino/${encodeURIComponent(id)}`);

  const pts = d.percurso ? decode(d.percurso) : null;
  const comentar = location.hash.includes("?comentar");
  const botoes = `<div class="map-top">${botaoMapa({ rotulo: "Voltar", icone: icons.back({ size: 22 }), attrs: "data-voltar" })}</div>`;

  root.innerHTML = `
    <main class="detail${pts ? "" : " sem-mapa"}">
      ${pts ? `<div class="detail-map-wrap"><div class="detail-map" data-mapa role="img" aria-label="Percurso de ${km(d.distance_m)} km, sem o começo e o fim"></div>${botoes}</div>` : botoes}
      <div class="detail-body">
        <section class="card card-raised" style="gap:18px">
          <a href="${linkPessoa(d.autor)}" class="fc-autor press">
            ${avatar(d.autor, 44)}
            <span class="stack" style="gap:1px"><b class="fc-nome">${esc(d.autor.nome)}</b>
              <span class="fc-meta">@${esc(d.autor.handle)} · ${esc(quando(d.started_at))}</span></span>
          </a>
          <div class="stack" style="gap:6px">
            ${d.title !== d.tipo_rotulo ? `<span class="badge" style="align-self:flex-start">${esc(d.tipo_rotulo)}</span>` : ""}
            <h1 class="detail-title" style="margin:0">${esc(d.title)}</h1>
          </div>
          <div class="big-num"><span class="num" style="font-size:56px">${km(d.distance_m)}</span><span class="unit" style="font-size:20px">km</span></div>
          <div class="stats stats-3">
            ${stat(statIcons.tempo, duracao(d.duration_s), "Tempo")}
            ${stat(statIcons.ritmo, d.avg_pace_s_per_km ? ritmo(d.avg_pace_s_per_km) : "—", "Ritmo médio")}
            ${d.elevation_gain_m != null ? stat(statIcons.elevacao, `${Math.round(d.elevation_gain_m)} m`, "Elevação") : ""}
          </div>
        </section>
        ${parciais(d.splits)}
        ${secaoSocial(d, { focar: comentar })}
      </div>
    </main>`;

  root.querySelector("[data-voltar]").addEventListener("click", () => ctx.voltar("#/amigos"));
  ligarCurtidas(root, (_id, r) => atualizarCurtiram(root, r));
  ligarSecaoSocial(root, d.id);
  // depois do scrollTo(0, 0) que o roteador faz ao terminar de montar a tela
  if (comentar) setTimeout(() => root.querySelector("[data-social]")?.scrollIntoView({ block: "center" }), 0);

  let map = null;
  const el = root.querySelector("[data-mapa]");
  if (el) {
    map = criarMapa(el, { interativo: "pinca" });
    tracarRota(map, pts, { ajuste: { paddingTopLeft: [36, 96], paddingBottomRight: [36, 56] }, duracao: 1400, atraso: 150 });
  }
  return () => map?.remove();
}

// Depois de curtir, a frase "Ana e Bruno curtiram" passa a contar você também
function atualizarCurtiram(root, r) {
  const el = root.querySelector("[data-curtiram]");
  if (!el) return;
  const total = r.curtidas;
  el.innerHTML = total
    ? `<span class="muted" style="font-size:13px">${r.curti ? (total === 1 ? "Você curtiu" : `Você e mais ${total - 1} curtiram`) : `${total} ${total === 1 ? "pessoa curtiu" : "pessoas curtiram"}`}</span>`
    : `<span class="muted" style="font-size:13px">Seja o primeiro a curtir.</span>`;
}
