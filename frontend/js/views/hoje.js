// Hoje: semana contra a meta, último treino, próximo treino e meta de prova.
import { icons, statIcons } from "../icons.js";
import { criarMapa, tracarRota } from "../mapa.js";
import * as mock from "../mock.js";
import { toast } from "../ui.js";
import { DIAS, dataLonga, duracao, esc, haQuanto, hora, km, num, ritmo, saudacao } from "../util.js";
import { stat } from "./partes.js";

export async function hoje(root, { me }) {
  const d = await mock.hoje();
  const nome = me?.display_name ? `, ${me.display_name}` : "";
  const g = d.garmin;

  root.innerHTML = `
    <main class="screen">
      <header class="screen-header rise" style="--i:0">
        <div class="stack" style="gap:4px">
          <span class="date-line">${esc(dataLonga())}</span>
          <h1 class="screen-title" style="font-size:30px">${esc(saudacao())}${esc(nome)}</h1>
        </div>
        <a href="#/garmin" class="pill press"
          aria-label="${g.conectado ? `Garmin sincronizado ${esc(haQuanto(g.ultima_sync))}` : "Garmin desconectado"}">
          <span class="dot${g.conectado ? "" : " off"}" aria-hidden="true"></span>Garmin</a>
      </header>
      ${semana(d.semana)}
      ${d.ultimo ? ultimo(d.ultimo) : ""}
      ${d.proximo ? proximo(d.proximo) : ""}
      ${meta(d.meta)}
    </main>`;

  root.querySelector("[data-relogio]")?.addEventListener("click", () =>
    toast("O envio de treinos ao relógio ainda não está disponível."));

  let map = null;
  const el = root.querySelector("[data-mapa]");
  if (el && d.ultimo.percurso) {
    map = criarMapa(el);
    tracarRota(map, d.ultimo.percurso, { ajuste: { padding: [16, 16] }, peso: 4, duracao: 1200, atraso: 200 });
  }
  return () => map?.remove();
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
  const resto = Math.max(0, s.meta_km - s.km);

  return `
    <section class="card rise" style="--i:1;gap:18px" aria-label="Esta semana">
      <div class="row-between" style="align-items:flex-end">
        <div class="stack" style="gap:2px">
          <span class="eyebrow">Esta semana</span>
          <div class="big-num"><span class="num" style="font-size:44px">${num(s.km)}</span><span class="unit">km</span></div>
        </div>
        <div class="stack muted" style="align-items:flex-end;gap:2px;font-size:13px">
          <span><b class="num" style="color:var(--text)">${s.feitos}</b> de ${s.total} treinos</span>
          <span>meta ${num(s.meta_km, 0)} km</span>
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

function ultimo(u) {
  const quando = `${DIAS[u.started_at.getDay()]}, ${hora(u.started_at)}`;
  return `
    <a href="#/treino/${esc(u.id)}" class="card card-flush press rise" style="--i:2">
      ${u.percurso ? `<div class="card-map" data-mapa role="img" aria-label="Mapa do percurso: ${esc(u.title)}"></div>` : ""}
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

function proximo(p) {
  const d = p.scheduled_for;
  const ritmoAlvo = p.target_pace_min_s ? `Ritmo ${p.run_type === "longao" || p.run_type === "leve" ? "leve " : ""}${ritmo(p.target_pace_min_s)}–${ritmo(p.target_pace_max_s)}/km` : "";
  return `
    <section class="card rise" style="--i:3" aria-label="Próximo treino">
      <div class="row-between" style="align-items:flex-start">
        <div class="stack" style="gap:4px">
          <span class="eyebrow">Próximo · ${esc(DIAS[d.getDay()])}, ${hora(d)}</span>
          <span style="font-size:22px;font-weight:700;letter-spacing:-0.02em">${esc(p.title)}</span>
          <span class="muted" style="font-size:14px">${esc([ritmoAlvo, p.location].filter(Boolean).join(" · "))}</span>
        </div>
        <span style="color:var(--primary);flex-shrink:0">${icons.calendar({ size: 28 })}</span>
      </div>
      <button type="button" class="btn btn-md press" data-relogio>${icons.watch({ size: 18, width: 2 })}Enviar treino ao relógio</button>
    </section>`;
}

function meta(m) {
  const falta = m.falta_s > 0 ? `−${duracao(m.falta_s)}` : "Meta batida";
  return `
    <a href="#/evolucao" class="card press rise" style="--i:4">
      <div class="row-between">
        <span class="eyebrow">Meta · ${esc(m.title)}</span>
        <span class="eyebrow" style="font-size:12px">${esc(m.prazo_rotulo)}</span>
      </div>
      <div class="row-between" style="align-items:flex-end">
        <div class="stack" style="gap:2px">
          <span class="num" style="font-size:34px;font-weight:700;line-height:1">${duracao(m.previsao_s)}</span>
          <span class="muted" style="font-size:13px">previsão atual (Garmin)</span>
        </div>
        <div class="stack" style="align-items:flex-end;gap:2px">
          <span class="num" style="font-size:20px;font-weight:700;color:var(--primary-strong)">${falta}</span>
          <span class="muted" style="font-size:13px">para a meta</span>
        </div>
      </div>
      <div class="progress" role="progressbar" aria-label="Progresso rumo à meta" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(m.progresso * 100)}">
        <div class="fill" style="width:${(m.progresso * 100).toFixed(1)}%"></div>
      </div>
      <div class="row-between muted" style="font-size:12px"><span>Ritmo alvo ${ritmo(m.ritmo_alvo)}/km</span><span>Hoje ${ritmo(m.ritmo_atual)}/km</span></div>
    </a>`;
}
