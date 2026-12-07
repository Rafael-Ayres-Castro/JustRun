// Plano (#/plano): os treinos planejados da semana, dia a dia, com o que já foi feito.
// Criar e editar em folha; copiar a semana anterior; repetir a semana nas próximas.
import { api } from "../api.js";
import { reduzMovimento } from "../anim.js";
import { COR_TIPO, TIPOS, tituloPlanejado } from "../dominio.js";
import { icons } from "../icons.js";
import { abrirFolha, ligarSegmentado, segmentado, toast } from "../ui.js";
import {
  DIAS, MESES_CURTOS, dataLocal, esc, hora, isoDia, km, lerNumero, lerRitmo, num, plural, ritmo, ritmoCampo, somaDias,
} from "../util.js";

const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

// A semana vista fica ao abrir um treino e voltar; entrando por outro caminho, volta à atual
const estado = { semana: null, voltando: false };

const pedir = (semana, signal) => api(`/api/telas/plano${semana ? `?semana=${semana}` : ""}`, { signal });

export async function plano(root, ctx) {
  if (!estado.voltando) estado.semana = null;
  estado.voltando = false;
  let d = await pedir(estado.semana, ctx.signal);

  root.innerHTML = `
    <main class="screen sem-tabs">
      <nav class="nav-bar rise" style="--i:0">
        <button type="button" class="round-btn press" data-voltar aria-label="Voltar">${icons.back({ size: 22 })}</button>
        <h1 class="nav-titulo" style="margin:0">Plano de treinos</h1>
        <button type="button" class="round-btn press" data-novo aria-label="Adicionar treino">${icons.plus({ size: 22 })}</button>
      </nav>
      <div class="semana-nav rise" style="--i:1">
        <button type="button" class="sq-btn press" data-ir="-1" aria-label="Semana anterior">${icons.back({ size: 18 })}</button>
        <div class="stack" style="align-items:center;gap:1px" aria-live="polite">
          <span class="semana-tit" data-semana-tit></span>
          <span class="muted" style="font-size:12px" data-semana-sub></span>
        </div>
        <button type="button" class="sq-btn press" data-ir="1" aria-label="Próxima semana">${icons.next({ size: 18 })}</button>
      </div>
      <div class="stack" style="gap:14px" data-corpo></div>
    </main>`;

  const $ = (s) => root.querySelector(s);
  const corpo = $("[data-corpo]");
  $("[data-voltar]").addEventListener("click", () => ctx.voltar("#/hoje"));

  const desenhar = (entrada) => {
    estado.semana = d.semana;
    const ini = dataLocal(d.semana);
    $("[data-semana-tit]").textContent = intervalo(ini);
    $("[data-semana-sub]").textContent = relativa(ini, dataLocal(d.hoje));
    corpo.innerHTML = resumo(d, entrada) + dias(d, entrada) + acoes(d, entrada);
  };
  desenhar(true);

  // Recarrega só o corpo (sem a entrada em cascata); `destaque`: o treino salvo agora
  let pedido = 0;
  const atualizar = async ({ semana = d.semana, direcao = 0, destaque = null } = {}) => {
    const meu = ++pedido;
    try {
      const nd = await pedir(semana, ctx.signal);
      if (meu !== pedido) return;
      d = nd;
    } catch (e) {
      if (e.name !== "AbortError") toast("Não foi possível atualizar. Tente de novo.");
      return;
    }
    desenhar(false);
    // A semana nova entra pelo lado de onde veio (a seguinte pela direita)
    if (direcao && !reduzMovimento()) {
      corpo.animate([{ opacity: 0, transform: `translateX(${direcao * 24}px)` }, { opacity: 1, transform: "none" }],
        { duration: 240, easing: EASE_OUT });
    } else if (direcao) {
      corpo.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease" });
    }
    if (destaque) corpo.querySelector(`[data-id="${destaque}"]`)?.setAttribute("data-novo", "");
  };

  root.querySelectorAll("[data-ir]").forEach((b) => b.addEventListener("click", () => {
    const n = Number(b.dataset.ir);
    atualizar({ semana: isoDia(somaDias(dataLocal(d.semana), 7 * n)), direcao: n });
  }));

  const salvo = (id, msg) => { toast(msg); atualizar({ destaque: id }); };
  $("[data-novo]").addEventListener("click", () => {
    const hoje = dataLocal(d.hoje);
    const futuro = d.dias.find((x) => dataLocal(x.data) >= hoje && !x.itens.length) ?? d.dias.find((x) => dataLocal(x.data) >= hoje);
    folhaTreino({ d, dia: (futuro ?? d.dias[0]).data, aoSalvar: salvo });
  });

  corpo.addEventListener("click", async (ev) => {
    const add = ev.target.closest("[data-add]");
    if (add) return folhaTreino({ d, dia: add.dataset.add, aoSalvar: salvo });
    const it = ev.target.closest("button[data-id]");
    if (it) {
      const item = d.dias.flatMap((x) => x.itens).find((x) => x.id === it.dataset.id);
      return folhaTreino({ d, item, aoSalvar: salvo });
    }
    if (ev.target.closest("a[href^='#/treino/']")) estado.voltando = true;
    const ac = ev.target.closest("[data-acao]");
    if (!ac || ac.disabled) return;
    if (ac.dataset.acao === "copiar") {
      ac.disabled = true;
      const ant = isoDia(somaDias(dataLocal(d.semana), -7));
      try {
        const r = await api("/api/planned/copiar", { method: "POST", body: { de: ant, para: [d.semana] } });
        toast(r.criados ? `${r.criados} ${plural(r.criados, "treino copiado", "treinos copiados")}.` : "Nada para copiar.");
        atualizar();
      } catch (e) {
        ac.disabled = false;
        toast(e.message);
      }
    }
    if (ac.dataset.acao === "repetir") folhaRepetir(d, () => atualizar());
  });
}

// ---------------------------------------------------------------- textos de data

function intervalo(ini) {
  const fim = somaDias(ini, 6);
  const m1 = MESES_CURTOS[ini.getMonth()], m2 = MESES_CURTOS[fim.getMonth()];
  return m1 === m2 ? `${ini.getDate()} – ${fim.getDate()} ${m2}` : `${ini.getDate()} ${m1} – ${fim.getDate()} ${m2}`;
}

function relativa(ini, hoje) {
  const semanas = Math.round((ini - somaDias(hoje, -((hoje.getDay() + 6) % 7))) / (7 * 864e5));
  if (semanas === 0) return "Esta semana";
  if (semanas === 1) return "Próxima semana";
  if (semanas === -1) return "Semana passada";
  return semanas > 1 ? `Daqui a ${semanas} semanas` : `Há ${-semanas} semanas`;
}

const faixa = (a, b) => (a && b ? `${ritmo(a)}–${ritmo(b)}/km` : a || b ? `${ritmo(a || b)}/km` : "");
const kmCurto = (m) => num(m / 1000, m % 1000 ? 1 : 0);

// ---------------------------------------------------------------- resumo da semana

function resumo(d, entrada) {
  const r = d.resumo;
  const itens = d.dias.flatMap((x) => x.itens);
  const segs = itens.map((it) => `<div class="pl-seg" data-status="${it.status}" style="flex:${(it.target_distance_m || 5000) / 1000}"></div>`).join("");
  const frase = !r.planejados
    ? "Nenhum treino planejado nesta semana."
    : [`<b class="num" style="color:var(--text)">${r.feitos}</b> de ${r.planejados} ${plural(r.planejados, "treino feito", "treinos feitos")}`,
      r.perdidos ? `${r.perdidos} ${plural(r.perdidos, "perdido", "perdidos")}` : ""].filter(Boolean).join(" · ");
  return `
    <section class="card${entrada ? " rise" : ""}" style="--i:2;gap:14px" aria-label="Resumo da semana">
      <div class="row-between" style="align-items:flex-end">
        <div class="stack" style="gap:2px">
          <span class="eyebrow">Feito na semana</span>
          <div class="big-num"><span class="num" style="font-size:40px">${num(r.feito_km)}</span><span class="unit">km</span></div>
        </div>
        <div class="stack muted" style="align-items:flex-end;gap:2px;font-size:13px;text-align:right">
          ${r.planejado_km ? `<span>de <b class="num" style="color:var(--text)">${num(r.planejado_km, 0)} km</b> planejados</span>` : ""}
          ${d.meta_semanal_km ? `<span>meta ${num(d.meta_semanal_km, 0)} km</span>` : ""}
        </div>
      </div>
      ${itens.length ? `<div class="pl-segs" aria-hidden="true">${segs}</div>` : ""}
      <span class="muted" style="font-size:13px">${frase}</span>
    </section>`;
}

// ---------------------------------------------------------------- dias

function statusItem(it) {
  if (it.status === "feito") return `<span class="pl-ok" aria-label="Feito">${icons.check({ size: 16 })}</span>`;
  if (it.status === "perdido") return '<span class="pl-tag perdido">Não feito</span>';
  if (it.status === "hoje") return '<span class="pl-tag hoje">Hoje</span>';
  return `<span class="muted num" style="font-size:12px">${hora(it.scheduled_for)}</span>`;
}

function comparacao(it) {
  const c = it.comparacao;
  if (!c) return "";
  const partes = [`${km(it.run.distance_m)} km`];
  if (it.run.avg_pace_s_per_km) partes.push(`${ritmo(it.run.avg_pace_s_per_km)}/km`);
  const tag = { no_alvo: ["ok", "no ritmo"], rapido: ["rapido", "mais rápido"], lento: ["lento", "mais lento"] }[c.ritmo];
  return `<span class="pl-real">${partes.join(" · ")}${tag ? ` <span class="pl-cmp" data-c="${tag[0]}">${tag[1]}</span>` : ""}</span>`;
}

function item(it) {
  const alvo = [it.target_distance_m ? `${kmCurto(it.target_distance_m)} km` : "", faixa(it.target_pace_min_s, it.target_pace_max_s),
    it.location].filter(Boolean).join(" · ");
  const corpo = `
    <span class="pl-cor" style="--c:${COR_TIPO[it.run_type]}" aria-hidden="true"></span>
    <span class="pl-main">
      <span class="pl-tit">${esc(it.title)}</span>
      ${alvo ? `<span class="pl-sub">${esc(alvo)}</span>` : ""}
      ${comparacao(it)}
    </span>
    ${statusItem(it)}`;
  // Feito: abre o treino; os outros abrem a folha para editar
  return it.status === "feito"
    ? `<a class="pl-item press" href="#/treino/${esc(it.run.id)}" data-status="feito" aria-label="${esc(it.title)}, feito: ver treino">${corpo}${icons.next({ size: 16 })}</a>`
    : `<button type="button" class="pl-item press" data-id="${esc(it.id)}" data-status="${it.status}">${corpo}</button>`;
}

function extra(r) {
  return `
    <a class="pl-item press" href="#/treino/${esc(r.id)}" data-status="extra">
      <span class="pl-cor" style="--c:${COR_TIPO[r.run_type]}" aria-hidden="true"></span>
      <span class="pl-main"><span class="pl-tit">${esc(r.title)}</span>
        <span class="pl-real">${km(r.distance_m)} km${r.avg_pace_s_per_km ? ` · ${ritmo(r.avg_pace_s_per_km)}/km` : ""} <span class="pl-cmp">fora do plano</span></span></span>
      ${icons.next({ size: 16 })}
    </a>`;
}

function dias(d, entrada) {
  const hoje = dataLocal(d.hoje);
  const linhas = d.dias.map((x) => {
    const dt = dataLocal(x.data);
    const vazio = !x.itens.length && !x.extras.length;
    const podeAdd = dt >= hoje && vazio; // dia com treino: o "+" do topo adiciona outro
    return `
      <li class="pl-dia"${x.hoje ? ' data-hoje=""' : ""}>
        <div class="pl-data${x.passado ? " passado" : ""}" aria-hidden="true"><span>${esc(x.rotulo)}</span><b class="num">${dt.getDate()}</b></div>
        <div class="pl-itens">
          <span class="sr-only">${esc(DIAS[dt.getDay()])}, ${dt.getDate()}${x.hoje ? " (hoje)" : ""}</span>
          ${x.itens.map(item).join("")}${x.extras.map(extra).join("")}
          ${vazio ? `<span class="pl-descanso">${x.passado ? "Sem treino" : "Descanso"}</span>` : ""}
        </div>
        ${podeAdd ? `<button type="button" class="pl-add press" data-add="${esc(x.data)}" aria-label="Adicionar treino em ${esc(DIAS[dt.getDay()].toLowerCase())}, ${dt.getDate()}">${icons.plus({ size: 18 })}</button>` : ""}
      </li>`;
  }).join("");
  return `<section class="card list-card${entrada ? " rise" : ""}" style="--i:3" aria-label="Treinos da semana"><ul class="pl-lista">${linhas}</ul></section>`;
}

function acoes(d, entrada) {
  const tem = d.resumo.planejados > 0;
  const botoes = [
    !tem && d.anterior_tem_plano ? `<button type="button" class="lista-link press" data-acao="copiar">${icons.copy({ size: 20 })}<span>Copiar a semana anterior</span>${icons.next({ size: 18 })}</button>` : "",
    tem ? `<button type="button" class="lista-link press" data-acao="repetir">${icons.refresh({ size: 20 })}<span>Repetir esta semana nas próximas</span>${icons.next({ size: 18 })}</button>` : "",
    `<a href="#/metas" class="lista-link press">${icons.flag({ size: 20 })}<span>Metas de evolução</span>${icons.next({ size: 18 })}</a>`,
  ].join("");
  return `<section class="card card-lista${entrada ? " rise" : ""}" style="--i:4">${botoes}</section>`;
}

// ---------------------------------------------------------------- folhas

function folhaTreino({ d, item = null, dia = null, aoSalvar }) {
  let tipo = item?.run_type ?? "leve";
  let diaSel = item ? isoDia(item.scheduled_for) : dia;
  // Ritmo e título acompanham o tipo até a pessoa mexer neles
  let ritmoMexido = !!item?.target_pace_min_s;
  const sug = (t) => d.ritmos_sugeridos[t] ?? [];

  const hoje = dataLocal(d.hoje);
  const diasOk = d.dias.filter((x) => dataLocal(x.data) >= hoje || x.data === diaSel);
  const kmIni = item?.target_distance_m ? num(item.target_distance_m / 1000, item.target_distance_m % 1000 ? 1 : 0) : "";
  const [p1, p2] = item ? [item.target_pace_min_s, item.target_pace_max_s] : sug(tipo);
  const tituloAuto = !item || item.title === tituloPlanejado(item.run_type, item.target_distance_m / 1000 || 0);

  const f = abrirFolha({
    rotulo: item ? "Editar treino" : "Novo treino",
    html: `
      <h2>${item ? "Editar treino" : "Novo treino"}</h2>
      <form class="sheet-form folha-alta" novalidate>
        <fieldset class="pl-campo"><legend>Dia</legend>
          <div class="chips" data-dias>${diasOk.map((x) => `<button type="button" class="chip press" data-v="${x.data}" aria-pressed="${x.data === diaSel}">${esc(x.rotulo)} ${dataLocal(x.data).getDate()}</button>`).join("")}</div>
        </fieldset>
        <fieldset class="pl-campo"><legend>Tipo</legend>
          <div class="chips" data-tipos>${Object.entries(TIPOS).map(([v, t]) => `<button type="button" class="chip press" data-v="${v}" aria-pressed="${v === tipo}">${t}</button>`).join("")}</div>
        </fieldset>
        <div class="grid-2">
          <label class="field">Distância (km)<input name="km" inputmode="decimal" value="${kmIni}" placeholder="8"></label>
          <label class="field">Horário<input name="hora" type="time" value="${item ? hora(item.scheduled_for) : "06:00"}"></label>
        </div>
        <div class="grid-2">
          <label class="field">Ritmo de (min/km)<input name="p1" inputmode="numeric" value="${ritmoCampo(p1)}" placeholder="5:20"></label>
          <label class="field">até<input name="p2" inputmode="numeric" value="${ritmoCampo(p2)}" placeholder="5:35"></label>
        </div>
        <label class="field">Nome<input name="titulo" maxlength="120" value="${tituloAuto ? "" : esc(item.title)}" placeholder="${esc(tituloPlanejado(tipo, lerNumero(kmIni)))}"></label>
        <label class="field">Local<input name="local" maxlength="120" value="${esc(item?.location ?? "")}" placeholder="Opcional"></label>
        <label class="field">Observações<textarea name="notas" maxlength="2000" rows="2" placeholder="Ex.: 6×800 m com 2 min de trote">${esc(item?.notes ?? "")}</textarea></label>
        <p class="form-error" data-erro role="alert" hidden></p>
        <button type="submit" class="btn press">${item ? "Salvar" : "Adicionar ao plano"}</button>
        ${item?.status === "hoje" ? `<a href="#/corrida" class="btn-outline press" style="justify-content:center">${icons.play({ size: 16 })}Começar agora</a>` : ""}
        ${item ? '<button type="button" class="btn-ghost-danger press" data-apagar>Apagar treino</button>' : ""}
      </form>`,
  });

  const form = f.el.querySelector("form");
  const el = form.elements;
  const erro = form.querySelector("[data-erro]");
  const marcar = (grupo, v) => { for (const c of grupo.children) c.setAttribute("aria-pressed", String(c.dataset.v === v)); };
  const atualizarNome = () => { el.titulo.placeholder = tituloPlanejado(tipo, lerNumero(el.km.value)); };

  form.querySelector("[data-dias]").addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (b) marcar(b.parentElement, (diaSel = b.dataset.v));
  });
  form.querySelector("[data-tipos]").addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b) return;
    marcar(b.parentElement, (tipo = b.dataset.v));
    if (!ritmoMexido) [el.p1.value, el.p2.value] = sug(tipo).map(ritmoCampo).concat(["", ""]).slice(0, 2);
    atualizarNome();
  });
  el.km.addEventListener("input", atualizarNome);
  el.p1.addEventListener("input", () => { ritmoMexido = true; });
  el.p2.addEventListener("input", () => { ritmoMexido = true; });

  const falhar = (msg, campo) => {
    erro.textContent = msg;
    erro.hidden = false;
    if (campo) { campo.setAttribute("aria-invalid", "true"); campo.focus(); }
  };

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    form.querySelectorAll("[aria-invalid]").forEach((x) => x.removeAttribute("aria-invalid"));
    const kmV = lerNumero(el.km.value);
    if (el.km.value.trim() && !(kmV >= 0.5 && kmV <= 100)) return falhar("Use uma distância entre 0,5 e 100 km.", el.km);
    let a = lerRitmo(el.p1.value), b = lerRitmo(el.p2.value);
    if (el.p1.value.trim() && !(a >= 120 && a <= 900)) return falhar("Ritmo no formato 5:20 (min:seg por km).", el.p1);
    if (el.p2.value.trim() && !(b >= 120 && b <= 900)) return falhar("Ritmo no formato 5:35 (min:seg por km).", el.p2);
    if (a && b && a > b) [a, b] = [b, a];
    const [h, mi] = (el.hora.value || "06:00").split(":").map(Number);
    const quando = dataLocal(diaSel);
    quando.setHours(h, mi, 0, 0);

    const corpo = {
      scheduled_for: quando.toISOString(), run_type: tipo,
      title: el.titulo.value.trim() || tituloPlanejado(tipo, kmV),
      target_distance_m: kmV ? Math.round(kmV * 1000) : null,
      target_pace_min_s: a, target_pace_max_s: b,
      location: el.local.value.trim() || null, notes: el.notas.value.trim() || null,
    };
    const botao = form.querySelector("[type=submit]");
    botao.disabled = true;
    try {
      const r = item
        ? await api(`/api/planned/${item.id}`, { method: "PATCH", body: corpo })
        : await api("/api/planned", { method: "POST", body: corpo });
      f.fechar();
      aoSalvar(r.id, item ? "Treino atualizado." : "Treino adicionado ao plano.");
    } catch (er) {
      botao.disabled = false;
      falhar(er.message);
    }
  });

  form.querySelector("[data-apagar]")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      await api(`/api/planned/${item.id}`, { method: "DELETE" });
      f.fechar();
      aoSalvar(null, "Treino apagado.");
    } catch (er) {
      b.disabled = false;
      falhar(er.message);
    }
  });
}

function folhaRepetir(d, aoFim) {
  const OPCOES = [1, 2, 3, 4].map((n) => ({ valor: String(n), texto: `${n} sem.` }));
  let n = 1;
  const f = abrirFolha({
    rotulo: "Repetir semana",
    html: `
      <h2>Repetir esta semana</h2>
      <p>Os ${d.resumo.planejados} treinos vão para as semanas seguintes, no mesmo dia e horário. Dias que já têm treino ficam como estão.</p>
      ${segmentado({ rotulo: "Quantas semanas", opcoes: OPCOES, atual: "1" })}
      <button type="button" class="btn press" data-ok>Repetir na próxima semana</button>`,
  });
  const ok = f.el.querySelector("[data-ok]");
  ligarSegmentado(f.el.querySelector(".seg"), (v) => {
    n = Number(v);
    ok.textContent = n === 1 ? "Repetir na próxima semana" : `Repetir nas próximas ${n} semanas`;
  });
  ok.addEventListener("click", async () => {
    ok.disabled = true;
    const ini = dataLocal(d.semana);
    const para = Array.from({ length: n }, (_, i) => isoDia(somaDias(ini, 7 * (i + 1))));
    try {
      const r = await api("/api/planned/copiar", { method: "POST", body: { de: d.semana, para } });
      f.fechar();
      toast(r.criados ? `${r.criados} ${plural(r.criados, "treino criado", "treinos criados")}.` : "As próximas semanas já tinham esses treinos.");
      aoFim();
    } catch (e) {
      ok.disabled = false;
      toast(e.message);
    }
  });
}
