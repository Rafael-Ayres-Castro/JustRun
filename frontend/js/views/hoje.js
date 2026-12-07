// Hoje: semana contra a meta, treino do dia (pelo plano), último treino e meta de prova.
import { api } from "../api.js";
import { sincronizando, sincronizarSeVelho } from "../garmin-auto.js";
import { icons, statIcons } from "../icons.js";
import { criarMapa, tracarRota } from "../mapa.js";
import { decode } from "../polyline.js";
import { COR_TIPO, ritmoTexto, temHora } from "../dominio.js";
import { DIAS, dataLonga, duracao, esc, haQuanto, hora, km, num, ritmo, saudacao } from "../util.js";
import { avatar } from "../social.js";
import { stat } from "./partes.js";
import { folhaDetalhe } from "./plano.js";

export async function hoje(root, ctx) {
  const { me, signal } = ctx;
  const d = await api("/api/telas/hoje", { signal });
  const nome = me?.display_name ? `, ${me.display_name}` : "";
  const g = d.garmin;
  const percurso = d.ultimo?.percurso ? decode(d.ultimo.percurso) : null;

  root.innerHTML = `
    <main class="screen">
      <header class="screen-header rise" style="--i:0">
        <div class="stack" style="gap:4px">
          <span class="date-line">${esc(dataLonga())}</span>
          <h1 class="screen-title" style="font-size:30px">${esc(saudacao())}${esc(nome)}</h1>
        </div>
        <div class="row" style="gap:8px;flex-shrink:0">
          <a href="#/garmin" class="pill press"
            aria-label="${g.conectado ? `Garmin sincronizado ${g.ultima_sync ? esc(haQuanto(g.ultima_sync)) : ""}` : "Garmin desconectado"}">
            <span class="dot${g.conectado ? "" : " off"}" aria-hidden="true"></span>Garmin</a>
          <a href="#/perfil" class="av-btn press" aria-label="Seu perfil">${me?.display_name ? avatar({ id: me.id, nome: me.display_name }, 36) : icons.user({ size: 20 })}</a>
        </div>
      </header>
      ${semana(d.semana)}
      ${treinoDoDia(d.treino_do_dia, g)}
      ${d.ultimo ? ultimo(d.ultimo, !!percurso) : vazio(g)}
      ${d.meta ? meta(d.meta, d.treino_do_dia.plano) : ""}
    </main>`;

  let map = null;
  const el = root.querySelector("[data-mapa]");
  if (el && percurso) {
    map = criarMapa(el);
    tracarRota(map, percurso, { ajuste: { padding: [16, 16] }, peso: 4, duracao: 1200, atraso: 200 });
  }

  root.querySelector("[data-detalhe]")?.addEventListener("click", () =>
    folhaDetalhe({ item: d.treino_do_dia.treino, ctx, linkPlano: true }));

  // Garmin: o ponto pulsa enquanto sincroniza (pelo botão do meio ou sozinho, ao abrir).
  // Quando chega corrida nova, js/central.js monta a tela de novo.
  const ponto = root.querySelector(".pill .dot");
  const aoSync = (e) => ponto.toggleAttribute("data-sync", e.detail.estado === "rodando");
  window.addEventListener("justrun:sync", aoSync);
  ponto.toggleAttribute("data-sync", sincronizando());
  sincronizarSeVelho(g);
  return () => {
    window.removeEventListener("justrun:sync", aoSync);
    map?.remove();
  };
}

function semana(s) {
  const H = 124;
  const max = Math.max(...s.dias.map((x) => Math.max(x.km, x.planejado_km)), 1);
  let n = 0;
  const colunas = s.dias.map((x) => {
    if (x.km) return `<div class="wk-col"><div class="bar wk-bar" style="height:${Math.max(8, Math.round((x.km / max) * H))}px;animation-delay:${100 + 40 * n++}ms"></div></div>`;
    if (x.planejado_km) return `<div class="wk-col"><div class="bar wk-bar plan" style="height:${Math.round((x.planejado_km / max) * H)}px;animation-delay:${100 + 40 * n++}ms"></div></div>`;
    return '<div class="wk-col"></div>';
  }).join("");
  const descricao = s.dias.map((x) => `${x.rotulo}: ${x.km ? `${num(x.km)} km` : x.planejado_km ? `${num(x.planejado_km, 0)} km planejados` : "descanso"}`).join("; ");
  const resto = s.meta_km ? Math.max(0, s.meta_km - s.km) : 0;

  return `
    <section class="card rise" style="--i:1;gap:18px" aria-label="Esta semana">
      <div class="row-between" style="align-items:flex-end">
        <div class="stack" style="gap:2px">
          <span class="eyebrow">Esta semana</span>
          <div class="big-num"><span class="num" style="font-size:44px">${num(s.km)}</span><span class="unit">km</span></div>
        </div>
        <div class="stack muted" style="align-items:flex-end;gap:2px;font-size:13px">
          <span><b class="num" style="color:var(--text)">${s.feitos}</b> de ${s.total} treinos</span>
          ${s.meta_km ? `<span>meta ${num(s.meta_km, 0)} km</span>` : ""}
        </div>
      </div>
      <div class="wk-segs" aria-hidden="true">
        ${s.segmentos.map((k) => `<div class="on" style="flex:${k}"></div>`).join("")}
        ${resto > 0 ? `<div style="flex:${resto}"></div>` : ""}
      </div>
      <div class="wk-chart" role="img" aria-label="${esc(descricao)}">${colunas}</div>
      <div class="wk-labels" aria-hidden="true">
        ${s.dias.map((x) => `<span${x.hoje ? ' class="today"' : ""}>${x.rotulo}</span>`).join("")}
      </div>
    </section>`;
}

function vazio(g) {
  const txt = g.conectado
    ? "Nenhum treino ainda. Toque no botão do meio para buscar suas corridas no Garmin."
    : "Nenhum treino ainda. Toque no + do meio para lançar um treino, ou conecte o Garmin no seu perfil.";
  return `
    <section class="card rise" style="--i:3">
      <span class="eyebrow">Último treino</span>
      <p class="muted" style="margin:0;font-size:15px">${txt}</p>
    </section>`;
}

function ultimo(u, temMapa) {
  const quando = `${DIAS[u.started_at.getDay()]}, ${hora(u.started_at)}`;
  return `
    <a href="#/treino/${esc(u.id)}" class="card card-flush press rise" style="--i:3">
      ${temMapa ? `<div class="card-map" data-mapa role="img" aria-label="Mapa do percurso: ${esc(u.title)}"></div>` : ""}
      <div class="card-body">
        <div class="row-between">
          <div class="stack" style="gap:2px">
            <span class="eyebrow">Último treino · ${esc(quando)}</span>
            <span style="font-size:17px;font-weight:700">${esc(u.title)}</span>
          </div>
          <span class="badge">${esc(u.tipo_rotulo)}</span>
        </div>
        <div class="stats stats-4">
          ${stat(statIcons.dist, km(u.distance_m), "km")}
          ${stat(statIcons.tempo, duracao(u.duration_s), "tempo")}
          ${stat(statIcons.ritmo, ritmo(u.avg_pace_s_per_km), "/km")}
          ${stat(statIcons.fc, u.avg_hr ?? "—", "bpm méd.")}
        </div>
      </div>
    </a>`;
}

// ---------------------------------------------------------------- treino do dia

const kmAlvo = (m) => (m ? `${num(m / 1000, m % 1000 ? 1 : 0)} km` : "");
const alvoDe = (t) => [kmAlvo(t.target_distance_m), ritmoTexto(t), t.location].filter(Boolean).join(" · ");
const quandoProximo = (p) => {
  const amanha = new Date();
  amanha.setDate(amanha.getDate() + 1);
  const dia = p.scheduled_for.toDateString() === amanha.toDateString() ? "Amanhã" : DIAS[p.scheduled_for.getDay()];
  return temHora(p.scheduled_for) ? `${dia}, ${hora(p.scheduled_for)}` : dia;
};
const semanaDoPlano = (pl) => (pl ? ` · Semana ${pl.semana} de ${pl.total}` : "");

// Como o treino feito ficou contra o plano, conforme o tipo de ritmo
function frasePlano(t) {
  const c = t.comparacao;
  if (t.teste?.tempo_s) {
    const alvo = { rapido: ", abaixo do alvo", no_alvo: ", no alvo", lento: ", acima do alvo" }[c.ritmo] ?? "";
    return `${kmAlvo(t.teste.distancia_m)} em ${duracao(t.teste.tempo_s)}${alvo}`;
  }
  if (t.pace_kind === "limite") return { no_alvo: "dentro do limite", rapido: "mais rápido que o limite" }[c.ritmo] ?? "";
  return { no_alvo: "dentro do ritmo alvo", rapido: "mais rápido que o alvo", lento: "mais lento que o alvo" }[c.ritmo] ?? "";
}

function treinoDoDia(td, g) {
  const pl = td.plano;
  const linkPlano = `<a href="#/plano" class="btn-outline press" style="justify-content:center;flex:1">${icons.calendar({ size: 18 })}Plano</a>`;
  const depois = td.proximo
    ? `<span class="muted" style="font-size:13px">Depois: <b style="color:var(--text)">${esc(quandoProximo(td.proximo))}</b> · ${esc(td.proximo.title)}</span>` : "";

  if (td.estado === "hoje") {
    const t = td.treino;
    const desc = t.notes && t.notes.toLowerCase() !== t.title.toLowerCase() ? t.notes : "";
    // Sem Garmin, o treino feito entra à mão; com Garmin, ele chega ao sincronizar
    const principal = g.conectado
      ? `<button type="button" class="btn btn-md press" style="flex:1" data-detalhe>Detalhes</button>`
      : `<a href="#/anotar/novo/${esc(t.id)}" class="btn btn-md press" style="flex:1">${icons.plus({ size: 16 })}Lançar</a>`;
    return `
      <section class="card td rise" style="--i:2;--c:${COR_TIPO[t.run_type]}" aria-label="Treino de hoje">
        <div class="row-between" style="align-items:flex-start">
          <div class="stack" style="gap:4px">
            <span class="eyebrow">Treino de hoje${temHora(t.scheduled_for) ? ` · ${hora(t.scheduled_for)}` : semanaDoPlano(pl)}</span>
            <span style="font-size:22px;font-weight:700;letter-spacing:-0.02em">${esc(t.title)}</span>
            ${alvoDe(t) ? `<span class="muted" style="font-size:14px">${esc(alvoDe(t))}</span>` : ""}
          </div>
          <span class="badge">${esc(t.tipo_rotulo)}</span>
        </div>
        ${desc ? `<p class="td-notas">${esc(desc)}</p>` : ""}
        ${t.blocos || t.zona ? `<div class="td-extra">
          ${t.blocos ? `<span>${esc(t.blocos.rotulo)}: <b class="num">${ritmo(t.blocos.ritmo)}/km</b></span>` : ""}
          ${t.zona ? `<span>Sensação: ${esc(t.zona.sensacao.toLowerCase())}</span>` : ""}
        </div>` : ""}
        <div class="row" style="gap:10px">
          ${principal}
          ${g.conectado ? linkPlano : `<button type="button" class="btn-outline press" style="justify-content:center;flex:1" data-detalhe>Detalhes</button>`}
        </div>
        ${g.conectado ? `<span class="muted" style="font-size:13px">Depois de correr, toque em ${icons.refresh({ size: 13 })} no meio da barra para trazer o treino do Garmin.</span>` : depois}
      </section>`;
  }

  if (td.estado === "feito") {
    const t = td.treino, r = t.run, c = t.comparacao;
    const dist = c.distancia != null ? `${km(r.distance_m)} de ${kmAlvo(t.target_distance_m)}` : `${km(r.distance_m)} km`;
    const rit = frasePlano(t);
    return `
      <section class="card td rise" style="--i:2;--c:${COR_TIPO[t.run_type]}" aria-label="Treino de hoje, feito">
        <div class="row-between" style="align-items:flex-start">
          <div class="stack" style="gap:4px">
            <span class="eyebrow">Treino de hoje · feito${semanaDoPlano(pl)}</span>
            <span style="font-size:22px;font-weight:700;letter-spacing:-0.02em">${esc(t.title)}</span>
            <span class="muted" style="font-size:14px">${esc(dist)}${r.avg_pace_s_per_km ? ` · ${ritmo(r.avg_pace_s_per_km)}/km` : ""}${rit ? `, ${esc(rit)}` : ""}</span>
          </div>
          <span class="td-ok" aria-hidden="true">${icons.check({ size: 20 })}</span>
        </div>
        <div class="row" style="gap:10px">
          <a href="#/treino/${esc(r.id)}" class="btn btn-md press" style="flex:1">Ver treino</a>
          ${linkPlano}
        </div>
        ${depois}
      </section>`;
  }

  if (!td.tem_plano) {
    return `
      <section class="card rise" style="--i:2" aria-label="Plano de treinos">
        <span class="eyebrow">Plano de treinos</span>
        <span style="font-size:20px;font-weight:700;letter-spacing:-0.02em">Monte seu plano</span>
        <span class="muted" style="font-size:14px">Com um plano, o app mostra aqui o treino de cada dia e marca como feito quando a corrida chega do Garmin.</span>
        <div class="row" style="gap:10px">
          <a href="#/prova" class="btn btn-md press" style="flex:1">${icons.flag({ size: 18 })}Plano de prova</a>
          <a href="#/plano" class="btn-outline press" style="justify-content:center;flex:1">${icons.calendar({ size: 18 })}Semana</a>
        </div>
      </section>`;
  }

  return `
    <section class="card rise" style="--i:2" aria-label="Treino de hoje">
      <div class="row-between" style="align-items:flex-start">
        <div class="stack" style="gap:4px">
          <span class="eyebrow">Hoje${semanaDoPlano(pl)}</span>
          <span style="font-size:22px;font-weight:700;letter-spacing:-0.02em">${td.correu_hoje ? "Treino extra feito" : "Dia de descanso"}</span>
          ${td.proximo ? `<span class="muted" style="font-size:14px">Próximo: <b style="color:var(--text)">${esc(quandoProximo(td.proximo))}</b> · ${esc(td.proximo.title)}${alvoDe(td.proximo) ? `<br>${esc(alvoDe(td.proximo))}` : ""}</span>` : ""}
        </div>
        <span style="color:var(--primary);flex-shrink:0">${icons.calendar({ size: 28 })}</span>
      </div>
      <div class="row">${linkPlano}</div>
    </section>`;
}

function meta(m, pl) {
  const falta = m.falta_s == null ? "—" : m.falta_s > 0 ? `−${duracao(m.falta_s)}` : "Meta batida";
  const fonte = m.fonte === "garmin" ? "previsão atual (Garmin)" : m.fonte ? "previsão pelos seus treinos" : "sem treinos para prever";
  return `
    <a href="${pl ? "#/prova" : "#/metas"}" class="card press rise" style="--i:4">
      <div class="row-between">
        <span class="eyebrow">${pl ? "Prova" : "Meta"} · ${esc(m.title)}</span>
        <span class="eyebrow" style="font-size:12px">${pl ? (pl.dias_para_prova > 0 ? `faltam ${pl.dias_para_prova} dias` : "") : esc(m.prazo_rotulo)}</span>
      </div>
      <div class="row-between" style="align-items:flex-end">
        <div class="stack" style="gap:2px">
          <span class="num" style="font-size:34px;font-weight:700;line-height:1">${m.previsao_s ? duracao(m.previsao_s) : "—"}</span>
          <span class="muted" style="font-size:13px">${fonte}</span>
        </div>
        <div class="stack" style="align-items:flex-end;gap:2px">
          <span class="num" style="font-size:20px;font-weight:700;color:var(--primary-strong)">${falta}</span>
          <span class="muted" style="font-size:13px">para a meta</span>
        </div>
      </div>
      <div class="progress" role="progressbar" aria-label="Progresso rumo à meta" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(m.progresso * 100)}">
        <div class="fill" style="width:${(m.progresso * 100).toFixed(1)}%"></div>
      </div>
      <div class="row-between muted" style="font-size:12px"><span>Ritmo alvo ${ritmo(m.ritmo_alvo)}/km</span><span>${m.ritmo_atual ? `Hoje ${ritmo(m.ritmo_atual)}/km` : ""}</span></div>
    </a>`;
}
