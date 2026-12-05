// Detalhe do treino (#/treino/:id): mapa, estatísticas, parciais, zonas de FC,
// comparação com o treino anterior parecido e anotações.
import { ApiError, api } from "../api.js";
import { compartilharImagem, gerarCartao } from "../cartao.js";
import { CORES_ZONAS } from "../dominio.js";
import { icons, statIcons } from "../icons.js";
import { criarMapa, marcadoresKm, tracarRota } from "../mapa.js";
import { decode } from "../polyline.js";
import { VIS, ligarCurtidas, ligarSecaoSocial, secaoSocial } from "../social.js";
import { abrirFolha, ligarSegmentado, segmentado, toast } from "../ui.js";
import { DIAS, diaMes, duracao, esc, hora, km, num, ritmo } from "../util.js";
import { botaoMapa, naoEncontrado, stat } from "./partes.js";

export async function treino(root, ctx, [id]) {
  let r;
  // Curtidas, comentários e visibilidade vêm da API social; se ela falhar, o detalhe abre sem eles
  const pedidoSocial = api(`/api/social/corridas/${encodeURIComponent(id)}`, { signal: ctx.signal }).catch((e) => {
    if (e.name === "AbortError") throw e;
    return null;
  });
  try {
    r = await api(`/api/telas/treino/${encodeURIComponent(id)}`, { signal: ctx.signal });
  } catch (e) {
    pedidoSocial.catch(() => {});
    if (!(e instanceof ApiError && e.status === 404)) throw e;
    root.innerHTML = naoEncontrado("Esse treino não existe ou foi apagado.");
    return;
  }
  const soc = await pedidoSocial;
  const percurso = r.percurso ? decode(r.percurso) : null;

  const quando = `${DIAS[r.started_at.getDay()]}, ${diaMes(r.started_at)} · ${hora(r.started_at)}`;
  const origem = {
    garmin: `Importado do Garmin${r.sincronizado_em ? ` · sincronizado às ${hora(r.sincronizado_em)}` : ""}`,
    gps: "Gravado pelo GPS do celular",
    manual: "Lançado manualmente",
  }[r.source];
  const botoes = `
    <div class="map-top">
      ${botaoMapa({ rotulo: "Voltar", icone: icons.back({ size: 22 }), attrs: "data-voltar" })}
      ${botaoMapa({ rotulo: "Compartilhar", icone: icons.share({ size: 20 }), attrs: "data-compartilhar" })}
    </div>`;

  root.innerHTML = `
    <main class="detail${percurso ? "" : " sem-mapa"}">
      ${percurso
        ? `<div class="detail-map-wrap">
            <div class="detail-map" data-mapa role="img" aria-label="Percurso completo de ${km(r.distance_m)} km"></div>
            ${botoes}
          </div>`
        : botoes}
      <div class="detail-body">
        <section class="card card-raised" style="gap:18px">
          <div class="stack" style="gap:4px">
            <div class="row" style="gap:8px"><span class="badge">${esc(r.tipo_rotulo)}</span><span class="muted" style="font-size:13px">${esc(quando)}</span></div>
            <h1 class="detail-title">${esc(r.title)}</h1>
            <span class="muted" style="font-size:13px">${esc(origem)}</span>
          </div>
          <div class="big-num"><span class="num" style="font-size:56px">${km(r.distance_m)}</span><span class="unit" style="font-size:20px">km</span></div>
          <div class="stats stats-3">${estatisticas(r)}</div>
          ${comparacao(r.comparacao)}
        </section>
        ${parciais(r.splits)}
        ${zonas(r.zonas, r.max_hr)}
        ${anotacoes(r)}
        ${soc ? visibilidade(soc) : ""}
        ${soc ? secaoSocial(soc) : ""}
      </div>
    </main>`;

  root.querySelector("[data-voltar]").addEventListener("click", () => ctx.voltar("#/treinos"));
  root.querySelector("[data-compartilhar]").addEventListener("click", () => compartilhar(r));
  if (soc) {
    ligarCurtidas(root);
    ligarSecaoSocial(root, r.id);
    ligarVisibilidade(root, r.id);
  }

  let map = null;
  const el = root.querySelector("[data-mapa]");
  if (el) {
    map = criarMapa(el, { interativo: "pinca" });
    // em cima ficam os botões; embaixo o card sobe 28px sobre o mapa
    tracarRota(map, percurso, { ajuste: { paddingTopLeft: [36, 96], paddingBottomRight: [36, 56] }, duracao: 1400, atraso: 150 });
    const total = r.distance_m / 1000;
    marcadoresKm(map, percurso, total, { passo: total <= 12 ? 2 : total <= 24 ? 4 : 5, duracao: 1400, atraso: 150 });
  }
  return () => map?.remove();
}

// Tempo e ritmo sempre; o resto só quando existe (treino manual ou do GPS não tem FC, cadência…)
function estatisticas(r) {
  return [
    [statIcons.tempo, duracao(r.duration_s), "Tempo"],
    [statIcons.ritmo, ritmo(r.avg_pace_s_per_km), "Ritmo médio"],
    [statIcons.fc, r.avg_hr, "FC média"],
    [statIcons.cadencia, r.avg_cadence, "Cadência spm"],
    [statIcons.elevacao, r.elevation_gain_m != null ? `${Math.round(r.elevation_gain_m)} m` : null, "Elevação"],
    [statIcons.kcal, r.calories, "kcal"],
  ].filter(([, v]) => v != null).map(([i, v, l]) => stat(i, v, l)).join("");
}

// Folha com a imagem pronta para stories (gerada no aparelho) e a opção de copiar o resumo
async function compartilhar(r) {
  const texto = `${r.title}: ${km(r.distance_m)} km em ${duracao(r.duration_s)} (${ritmo(r.avg_pace_s_per_km)}/km)`;
  const f = abrirFolha({
    rotulo: "Compartilhar treino",
    html: `
      <h2>Compartilhar</h2>
      <div class="cartao-previa" data-previa><span class="spinner" aria-hidden="true"></span></div>
      <button type="button" class="btn press" data-imagem disabled>${icons.image({ size: 20 })}Compartilhar imagem</button>
      <button type="button" class="btn-link press" data-texto>${icons.copy({ size: 18 })}&nbsp;Copiar resumo</button>`,
  });
  let blob = null, url = null;
  try {
    blob = await gerarCartao(r);
    url = URL.createObjectURL(blob);
    f.el.querySelector("[data-previa]").innerHTML = `<img src="${url}" alt="Imagem do treino: ${esc(texto)}">`;
    f.el.querySelector("[data-imagem]").disabled = false;
  } catch {
    f.el.querySelector("[data-previa]").innerHTML = '<p class="muted">Não foi possível gerar a imagem.</p>';
  }
  f.el.querySelector("[data-imagem]").addEventListener("click", async () => {
    try {
      const como = await compartilharImagem(blob, `justrun-${r.started_at.toISOString().slice(0, 10)}.png`, r.title);
      if (como === "baixado") toast("Imagem salva.");
      f.fechar();
    } catch (e) {
      if (e?.name !== "AbortError") toast("Não foi possível compartilhar.");
    }
  });
  f.el.querySelector("[data-texto]").addEventListener("click", async () => {
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(texto);
      else if (navigator.share) await navigator.share({ title: r.title, text: texto });
      toast("Resumo copiado.");
      f.fechar();
    } catch (e) {
      if (e?.name !== "AbortError") toast("Não foi possível copiar.");
    }
  });
  // a URL da imagem vale enquanto a folha está aberta
  const obs = new MutationObserver(() => {
    if (!f.el.isConnected) {
      if (url) URL.revokeObjectURL(url);
      obs.disconnect();
    }
  });
  obs.observe(document.body, { childList: true });
}

// ---------------------------------------------------------------- quem pode ver

function visibilidade(soc) {
  const opcoes = ["public", "followers", "private"].map((v) => ({ valor: v, texto: VIS[v].texto }));
  return `
    <section class="card" style="gap:10px" aria-label="Quem pode ver este treino">
      <div class="row-between"><h2>Quem pode ver</h2>${soc.visibilidade_propria ? "" : '<span class="muted" style="font-size:12px">padrão do perfil</span>'}</div>
      ${segmentado({ rotulo: "Quem pode ver este treino", opcoes, atual: soc.visibilidade })}
    </section>`;
}

function ligarVisibilidade(root, id) {
  const seg = root.querySelector("[aria-label='Quem pode ver este treino'] .seg");
  if (!seg) return;
  ligarSegmentado(seg, async (v) => {
    try {
      await api(`/api/runs/${encodeURIComponent(id)}`, { method: "PATCH", body: { visibility: v } });
      seg.parentElement.querySelector(".row-between .muted")?.remove();
      toast(v === "private" ? "Só você vê este treino." : v === "public" ? "Todos podem ver este treino." : "Só seus seguidores veem este treino.");
    } catch {
      toast("Não foi possível mudar. Tente de novo.");
    }
  });
}

function comparacao(c) {
  if (!c) return "";
  const ritmoTxt = c.ritmo_s > 0 ? `${c.ritmo_s} s/km mais rápido` : c.ritmo_s < 0 ? `${-c.ritmo_s} s/km mais lento` : "Mesmo ritmo";
  const fcTxt = c.fc > 0 ? `, com FC ${c.fc} bpm menor` : c.fc < 0 ? `, com FC ${-c.fc} bpm maior` : "";
  const melhor = c.ritmo_s > 0;
  return `
    <div class="compare${melhor ? " up" : ""}">
      ${melhor ? icons.trend({ size: 20, width: 2 }) : icons.arrow({ size: 20 })}
      <span><b>${ritmoTxt}</b> ${c.ritmo_s === 0 ? "do" : "que"} seu último ${esc(c.tipo_rotulo)}${fcTxt}.</span>
    </div>`;
}

const RAMPA = ["#BFD3FB", "#7FA6F5", "#2563EB", "#1E40AF"];

export function parciais(splits) {
  if (!splits?.length) return "";
  const paces = splits.map((s) => s.duration_s / (s.distance_m / 1000));
  const lento = Math.max(...paces), rapido = Math.min(...paces);
  const faixa = lento - rapido || 1;
  const inteiros = splits.filter((s) => s.distance_m >= 999);
  const comFc = splits.some((s) => s.avg_hr != null); // treino de outra pessoa vem sem FC
  const melhor = inteiros.length ? splits.indexOf(inteiros.reduce((a, s) => (s.duration_s < a.duration_s ? s : a))) : -1;
  const linhas = splits.map((s, i) => {
    const t = (lento - paces[i]) / faixa; // 0 = mais lento, 1 = mais rápido
    const cor = RAMPA[t < 0.2 ? 0 : t < 0.45 ? 1 : t < 0.85 ? 2 : 3];
    const rot = s.distance_m >= 999 ? s.split_index : num(s.distance_m / 1000, 2);
    return `
      <div class="split-row${comFc ? "" : " sem-fc"}">
        <span class="${i === melhor ? "forte" : "muted"}">${rot}</span>
        <div class="split" style="width:${(62 + t * 33).toFixed(0)}%;background:${cor};animation-delay:${i * 40}ms"></div>
        <span class="num forte">${ritmo(paces[i])}</span>
        ${comFc ? `<span class="num muted">${s.avg_hr ?? "—"}</span>` : ""}
      </div>`;
  }).join("");

  // Metades por distância: a segunda foi mais rápida?
  const total = splits.reduce((a, s) => a + s.distance_m, 0);
  let acc = 0, d1 = 0, t1 = 0, d2 = 0, t2 = 0;
  for (const s of splits) {
    if (acc + s.distance_m / 2 < total / 2) { d1 += s.distance_m; t1 += s.duration_s; } else { d2 += s.distance_m; t2 += s.duration_s; }
    acc += s.distance_m;
  }
  const dif = d1 && d2 ? Math.round(t1 / (d1 / 1000) - t2 / (d2 / 1000)) : 0;
  const nota = dif > 0 ? `Split negativo: segunda metade ${dif} s/km mais rápida.`
    : dif < 0 ? `Segunda metade ${-dif} s/km mais lenta.` : "Ritmo constante nas duas metades.";

  return `
    <section class="card" style="gap:12px" aria-label="Parciais por km">
      <div class="row-between" style="align-items:baseline"><h2>Parciais por km</h2><span class="muted" style="font-size:12px">${comFc ? "ritmo · FC" : "ritmo"}</span></div>
      <div class="splits">${linhas}</div>
      <span class="muted" style="font-size:12px">${nota}</span>
    </section>`;
}

function zonas(zs, maxHr) {
  if (!zs?.some((z) => z.segundos > 0)) return "";
  const maior = Math.max(...zs.map((z) => z.segundos));
  return `
    <section class="card" aria-label="Zonas de frequência">
      <div class="row-between" style="align-items:baseline"><h2>Zonas de frequência</h2>${maxHr ? `<span class="muted" style="font-size:12px">máx. ${maxHr} bpm</span>` : ""}</div>
      <div class="zone-bar" aria-hidden="true">${zs.map((z, i) => (z.segundos ? `<div style="flex:${z.segundos};background:${CORES_ZONAS[i]}"></div>` : "")).join("")}</div>
      <div class="zone-list">
        ${zs.map((z, i) => `<div class="zone-row">
            <span class="zone-sw" style="background:${CORES_ZONAS[i]}" aria-hidden="true"></span>
            <span style="flex:1${z.segundos === maior ? ";font-weight:600" : ""}">${esc(z.nome)} · ${esc(z.rotulo)}</span>
            <span class="num muted">${esc(z.faixa)}</span>
            <span class="num forte zone-min">${Math.round(z.segundos / 60)} min</span>
          </div>`).join("")}
      </div>
    </section>`;
}

function anotacoes(r) {
  const n = r.note;
  const editar = `<a href="#/anotar/${esc(r.id)}" class="link-btn press">${n ? "Editar" : "Anotar"}</a>`;
  if (!n) {
    return `
      <section class="card" aria-label="Minhas anotações">
        <div class="row-between"><h2>Minhas anotações</h2>${editar}</div>
        <p class="muted" style="margin:0;font-size:15px">Você ainda não anotou como foi este treino.</p>
      </section>`;
  }
  const chips = [
    n.effort ? `<span class="chip-tag on">Esforço ${n.effort}/10</span>` : "",
    ...(n.feel_tags ?? []).map((t) => `<span class="chip-tag">${esc(t)}</span>`),
    n.sleep_hours != null ? `<span class="chip-tag">Dormi ${num(n.sleep_hours, n.sleep_hours % 1 ? 1 : 0)} h</span>` : "",
    n.temperature_c != null ? `<span class="chip-tag">${Math.round(n.temperature_c)} °C</span>` : "",
    n.weight_kg != null ? `<span class="chip-tag">${num(n.weight_kg)} kg</span>` : "",
  ].join("");
  return `
    <section class="card" aria-label="Minhas anotações">
      <div class="row-between"><h2>Minhas anotações</h2>${editar}</div>
      ${chips ? `<div class="chips">${chips}</div>` : ""}
      ${n.notes ? `<p class="note-text">${esc(n.notes)}</p>` : ""}
      ${r.shoe ? `
        <div class="shoe-row">
          <span class="shoe-ic" aria-hidden="true">${icons.shoe({ size: 22 })}</span>
          <div class="stack" style="flex:1"><span style="font-size:14px;font-weight:600">${esc(r.shoe.name)} · ${esc(r.tipo_rotulo.toLowerCase())}</span>
          <span class="muted" style="font-size:12px">${Math.round(r.shoe.km)} de ${r.shoe.limit_km} km de vida útil</span></div>
        </div>` : ""}
    </section>`;
}
