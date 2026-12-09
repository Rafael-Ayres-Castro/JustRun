// Plano (#/plano): os treinos planejados da semana, dia a dia, com o que já foi feito.
// Com plano de prova: semana n de N, fase e observação no topo; cada treino abre o detalhe
// (descrição, ritmo, sensação esperada). Avulsos: criar e editar em folha; copiar a semana
// anterior; repetir a semana nas próximas.
import { api } from "../api.js";
import { reduzMovimento } from "../anim.js";
import { ligarArrasto } from "../arrastar.js";
import { COR_FASE, COR_TIPO, escolhaTipo, ritmoTexto, temHora, tituloPlanejado } from "../dominio.js";
import { icons } from "../icons.js";
import { abrirFolha, ligarSegmentado, segmentado, toast } from "../ui.js";
import {
  DIAS, DIAS_CURTOS, MESES_CURTOS, dataLocal, duracao, esc, hora, isoDia, km, lerNumero, lerRitmo, num, plural, ritmo,
  ritmoCampo, somaDias,
} from "../util.js";

const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

// A semana vista fica ao abrir um treino e voltar; entrando por outro caminho, volta à atual
const estado = { semana: null, voltando: false };

// Abre o plano numa semana escolhida (ex.: tocar numa semana no gráfico da tela da prova)
export function abrirSemana(iso) {
  estado.semana = iso;
  estado.voltando = true;
  location.hash = "#/plano";
}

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
    corpo.innerHTML = cabecalhoProva(d, entrada) + resumo(d, entrada) + dias(d, entrada) + acoes(d, entrada);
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
    if (destaque) corpo.querySelector(`[data-pid="${destaque}"]`)?.setAttribute("data-novo", "");
  };

  root.querySelectorAll("[data-ir]").forEach((b) => b.addEventListener("click", () => {
    const n = Number(b.dataset.ir);
    atualizar({ semana: isoDia(somaDias(dataLocal(d.semana), 7 * n)), direcao: n });
  }));

  // Salvo em outra semana: o plano vai junto para ela, entrando pelo lado de onde veio
  const salvo = (id, msg, semana = d.semana) => {
    toast(msg);
    atualizar({ semana, destaque: id, direcao: Math.sign(dataLocal(semana) - dataLocal(d.semana)) });
  };
  $("[data-novo]").addEventListener("click", () => {
    const hoje = dataLocal(d.hoje);
    const futuro = d.dias.find((x) => dataLocal(x.data) >= hoje && !x.itens.length) ?? d.dias.find((x) => dataLocal(x.data) >= hoje);
    folhaTreino({ d, dia: (futuro ?? d.dias[0]).data, aoSalvar: salvo });
  });

  // Segurar um treino e arrastar para outro dia. Corrida feita não vai para o futuro.
  const desligar = ligarArrasto(corpo, {
    seletor: ".pl-item[data-arrasta]",
    pode: (el, dia) => el.dataset.arrasta === "planejado" || dataLocal(dia) <= dataLocal(d.hoje),
    soltar: async (el, dia) => {
      const corpoReq = { dia };
      if (el.dataset.pid) corpoReq.planejado = el.dataset.pid;
      if (el.dataset.run) corpoReq.corrida = el.dataset.run;
      const dt = dataLocal(dia);
      try {
        await api("/api/planned/mover", { method: "POST", body: corpoReq });
        toast(`Movido para ${DIAS[dt.getDay()].toLowerCase()}, ${dt.getDate()}.`);
      } catch (e) {
        if (e.name !== "AbortError") toast(e.message);
      }
      atualizar({ destaque: el.dataset.pid ?? null });
    },
  });

  corpo.addEventListener("click", async (ev) => {
    const add = ev.target.closest("[data-add]");
    if (add) return folhaTreino({ d, dia: add.dataset.add, aoSalvar: salvo });
    const it = ev.target.closest("button[data-id]");
    if (it) {
      const item = d.dias.flatMap((x) => x.itens).find((x) => x.id === it.dataset.id);
      // Treino do plano de prova: primeiro o detalhe (o que fazer); editar fica a um toque
      if (item.plan_id) return folhaDetalhe({ d, item, ctx, aoEditar: () => folhaTreino({ d, item, aoSalvar: salvo }), aoSalvar: salvo });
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
  return desligar;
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

const kmCurto = (m) => num(m / 1000, m % 1000 ? 1 : 0);

// ---------------------------------------------------------------- plano de prova (topo)

function cabecalhoProva(d, entrada) {
  const p = d.prova;
  const cls = entrada ? " rise" : "";
  if (!p) {
    return `
      <a href="#/prova" class="card press pl-prova-cta${cls}" style="--i:2">
        <span class="pl-prova-ic" aria-hidden="true">${icons.flag({ size: 20 })}</span>
        <span class="stack" style="gap:2px;flex:1">
          <b>Plano para uma prova</b>
          <span class="muted" style="font-size:13px">Meia maratona em 27 semanas, com testes e ritmos calculados pelo seu tempo alvo.</span>
        </span>
        ${icons.next({ size: 18 })}
      </a>`;
  }
  if (p.semana == null) {
    const quando = dataLocal(p.antes ? p.start_date : p.race_date);
    return `
      <a href="#/prova" class="card press pl-prova-cta${cls}" style="--i:2">
        <span class="pl-prova-ic" aria-hidden="true">${icons.flag({ size: 20 })}</span>
        <span class="stack" style="gap:2px;flex:1">
          <b>${esc(p.title)}</b>
          <span class="muted" style="font-size:13px">${p.antes ? `O plano começa em ${quando.getDate()} ${MESES_CURTOS[quando.getMonth()]}.` : `A prova foi em ${quando.getDate()} ${MESES_CURTOS[quando.getMonth()]}.`}</span>
        </span>
        ${icons.next({ size: 18 })}
      </a>`;
  }
  const faltam = p.dias_para_prova;
  return `
    <a href="#/prova" class="card press pl-prova${cls}" style="--i:2;--c:${COR_FASE[p.fase] ?? "var(--primary)"}" aria-label="${esc(p.title)}: semana ${p.semana} de ${p.total}, fase ${esc(p.fase)}. Abrir o plano de prova">
      <div class="row-between" style="align-items:flex-start">
        <div class="stack" style="gap:3px">
          <span class="eyebrow">${esc(p.title)} · ${faltam > 0 ? `faltam ${faltam} ${plural(faltam, "dia", "dias")}` : faltam === 0 ? "é hoje" : "concluída"}</span>
          <span class="pl-prova-sem">Semana <b class="num">${p.semana}</b><span class="muted"> de ${p.total}</span></span>
        </div>
        <span class="pl-fase">${esc(p.fase)}</span>
      </div>
      <div class="pl-prova-barra" aria-hidden="true"><div class="fill" style="transform:scaleX(${(p.semana / p.total).toFixed(3)})"></div></div>
      <div class="row" style="gap:6px;flex-wrap:wrap">
        ${p.tipo !== "Normal" ? `<span class="pl-chip" data-tipo="${esc(p.tipo)}">${esc(p.tipo === "Descarga" ? "Semana de descarga" : p.tipo === "Teste" ? "Semana de teste" : p.tipo)}</span>` : ""}
        <span class="pl-chip">${num(p.km, p.km % 1 ? 1 : 0)} km na semana</span>
        <span class="pl-chip">Prova ${ritmo(p.ritmo_prova)}/km</span>
      </div>
      ${p.obs ? `<p class="pl-obs">${esc(p.obs)}</p>` : ""}
    </a>`;
}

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
  return temHora(it.scheduled_for) ? `<span class="muted num" style="font-size:12px">${hora(it.scheduled_for)}</span>` : "";
}

function comparacao(it) {
  const c = it.comparacao;
  if (!c) return "";
  const partes = [`${km(it.run.distance_m)} km`];
  if (it.run.avg_pace_s_per_km) partes.push(`${ritmo(it.run.avg_pace_s_per_km)}/km`);
  // limite (recovery, longão): "rápido" é passar do limite; teste/prova: o melhor trecho contra o alvo
  const limite = it.pace_kind === "limite";
  const teste = !!it.test_key; // num teste, mais rápido que o alvo é bom
  const tag = {
    no_alvo: ["ok", limite ? "no limite" : "no ritmo"],
    rapido: [limite ? "lento" : teste ? "ok" : "rapido", limite ? "rápido demais" : "mais rápido"],
    lento: ["lento", "mais lento"],
  }[c.ritmo];
  if (it.teste?.tempo_s) partes.push(`${it.teste.nome.replace(/^Prova-teste |^Teste /, "")} em ${duracao(it.teste.tempo_s)}`);
  return `<span class="pl-real">${partes.join(" · ")}${tag ? ` <span class="pl-cmp" data-c="${tag[0]}">${tag[1]}</span>` : ""}</span>`;
}

function item(it) {
  const alvo = [it.target_distance_m ? `${kmCurto(it.target_distance_m)} km` : "", ritmoTexto(it),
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
  // data-arrasta: segurar e arrastar muda o dia (o feito leva a corrida junto)
  return it.status === "feito"
    ? `<a class="pl-item press" href="#/treino/${esc(it.run.id)}" data-status="feito" data-arrasta="feito" data-pid="${esc(it.id)}" data-run="${esc(it.run.id)}" aria-label="${esc(it.title)}, feito: ver treino">${corpo}${icons.next({ size: 16 })}</a>`
    : `<button type="button" class="pl-item press" data-id="${esc(it.id)}" data-status="${it.status}" data-arrasta="planejado" data-pid="${esc(it.id)}">${corpo}</button>`;
}

function extra(r) {
  return `
    <a class="pl-item press" href="#/treino/${esc(r.id)}" data-status="extra" data-arrasta="corrida" data-run="${esc(r.id)}">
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
      <li class="pl-dia" data-dia="${esc(x.data)}"${x.hoje ? ' data-hoje=""' : ""}>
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
    // semana do plano de prova: cada semana já tem os treinos dela
    tem && !d.prova?.semana ? `<button type="button" class="lista-link press" data-acao="repetir">${icons.refresh({ size: 20 })}<span>Repetir esta semana nas próximas</span>${icons.next({ size: 18 })}</button>` : "",
    d.prova?.semana ? `<a href="#/prova" class="lista-link press">${icons.flag({ size: 20 })}<span>Prova: testes, zonas e ritmos</span>${icons.next({ size: 18 })}</a>` : "",
    `<a href="#/metas" class="lista-link press">${icons.trend({ size: 20 })}<span>Metas de evolução</span>${icons.next({ size: 18 })}</a>`,
  ].join("");
  return `<section class="card card-lista${entrada ? " rise" : ""}" style="--i:4">${botoes}</section>`;
}

// ---------------------------------------------------------------- folhas

// O que cada tipo de ritmo pede, em uma frase (as regras da planilha)
function dica(it) {
  if (it.pace_kind === "limite") return "Mais lento é ok, mais rápido não.";
  if (it.teste) return "O tempo do teste sai do melhor trecho contínuo da corrida, sem o aquecimento.";
  if (it.pace_kind === "tiro") return "Entre os tiros, trote ou caminhada leve (≈ metade do tempo do tiro). A distância inclui ~2 km de aquecimento e ~1 km de desaquecimento.";
  if (it.run_type === "tempo") return "A distância inclui ~2 km de aquecimento e ~1 km de desaquecimento.";
  return "";
}

function numeroRitmo(it) {
  const a = it.target_pace_min_s;
  if (it.pace_kind === "maximo") return { v: "Máx.", u: "esforço máximo" };
  if (!a) return null;
  const u = { limite: "/km · limite", tiro: "/km · cada tiro", ritmo_10k: "/km · ritmo de 10K", alvo: "/km · ritmo alvo" }[it.pace_kind] ?? "/km";
  return { v: ritmo(a), u };
}

/**
 * Detalhe de um treino do plano: o que fazer, em que ritmo e com que sensação.
 * Abre do Plano (com editar e apagar) e da Hoje (com "Ver no plano").
 */
export function folhaDetalhe({ item: it, ctx, aoEditar = null, aoSalvar = null, linkPlano = false }) {
  const dia = it.scheduled_for;
  const quando = [`${DIAS_CURTOS[dia.getDay()]}, ${dia.getDate()} ${MESES_CURTOS[dia.getMonth()]}`,
    temHora(dia) ? hora(dia) : "", it.plan_week ? `Semana ${it.plan_week}` : ""].filter(Boolean).join(" · ");
  const rit = numeroRitmo(it);
  const desc = it.notes && it.notes.toLowerCase() !== it.title.toLowerCase() ? it.notes : "";
  const feito = it.status === "feito" && it.run;
  const semGarmin = !ctx?.me?.garmin_conectado;
  const podeLancar = !feito && semGarmin && (it.status === "hoje" || it.status === "perdido");
  const teste = it.teste;
  const dicaTxt = dica(it);

  const linhas = [
    it.blocos ? [it.blocos.rotulo, `${ritmo(it.blocos.ritmo)}/km`] : null,
    it.pace_kind === "ritmo_10k" && it.target_pace_min_s ? ["Meta do 10K", duracao(it.target_pace_min_s * 10)] : null,
    it.zona ? [it.zona.nome, it.zona.sensacao] : null,
    teste ? ["Teste", teste.tempo_s ? `${duracao(teste.tempo_s)} nos ${kmCurto(teste.distancia_m)} km` : "Vem do Garmin"] : null,
    feito ? ["Feito", `${km(it.run.distance_m)} km${it.run.avg_pace_s_per_km ? ` · ${ritmo(it.run.avg_pace_s_per_km)}/km` : ""}`] : null,
  ].filter(Boolean);

  const f = abrirFolha({
    titulo: it.title,
    html: `
      <div class="det" style="--c:${COR_TIPO[it.run_type]}">
        <span class="det-quando">${esc(quando)}</span>
        <div class="det-nums">
          ${it.target_distance_m ? `<div class="stack"><span class="num det-n">${kmCurto(it.target_distance_m)}</span><span class="det-u">km</span></div>` : ""}
          ${rit ? `<div class="stack"><span class="num det-n">${esc(rit.v)}</span><span class="det-u">${esc(rit.u)}</span></div>` : ""}
        </div>
        ${desc ? `<p class="det-desc">${esc(desc)}</p>` : ""}
        ${linhas.length ? `<div class="grupo">${linhas.map(([a, b]) => `<div class="linha det-linha"><span>${esc(a)}</span><span class="linha-val">${esc(b)}</span></div>`).join("")}</div>` : ""}
        ${dicaTxt ? `<p class="grupo-nota" style="margin-top:-8px!important">${esc(dicaTxt)}</p>` : ""}
        ${feito ? `<a href="#/treino/${esc(it.run.id)}" class="btn press">Ver treino</a>` : ""}
        ${podeLancar ? `<a href="#/anotar/novo/${esc(it.id)}" class="btn press">${icons.plus({ size: 18 })}Lançar este treino</a>` : ""}
        ${teste || linkPlano || aoEditar || aoSalvar ? `<div class="grupo">
          ${teste ? `<a href="#/prova" class="linha">${icons.flag({ size: 20, cls: "linha-ic" })}<span>Testes e previsão</span><span class="linha-seta">${icons.next({ size: 16 })}</span></a>` : ""}
          ${linkPlano ? `<a href="#/plano" class="linha">${icons.calendar({ size: 20, cls: "linha-ic" })}<span>Ver no plano</span><span class="linha-seta">${icons.next({ size: 16 })}</span></a>` : ""}
          ${aoEditar ? `<button type="button" class="linha" data-editar>${icons.pencil({ size: 20, cls: "linha-ic" })}<span>Editar</span><span class="linha-seta">${icons.next({ size: 16 })}</span></button>` : ""}
          ${aoSalvar ? '<button type="button" class="linha linha-btn perigo" data-apagar>Apagar treino</button>' : ""}
        </div>` : ""}
      </div>`,
  });
  f.el.querySelector("[data-editar]")?.addEventListener("click", () => {
    f.fechar({ imediato: true });
    aoEditar();
  });
  // Os links saem da tela: o plano volta na mesma semana
  f.el.querySelectorAll("a[href]").forEach((a) => a.addEventListener("click", () => { estado.voltando = true; }));
  f.el.querySelector("[data-apagar]")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      await api(`/api/planned/${it.id}`, { method: "DELETE" });
      f.fechar();
      aoSalvar(null, "Treino apagado.");
    } catch (er) {
      b.disabled = false;
      toast(er.message);
    }
  });
}

function folhaTreino({ d, item = null, dia = null, aoSalvar }) {
  let tipo = item?.run_type ?? "recovery";
  let diaSel = item ? isoDia(item.scheduled_for) : dia;
  // A grade mostra uma semana (segunda a domingo); as setas trocam a semana e mantêm o dia da semana
  const segundaDe = (iso) => { const x = dataLocal(iso); return somaDias(x, -((x.getDay() + 6) % 7)); };
  let semIni = segundaDe(diaSel);
  const hojeIso = d.hoje;
  const diasDaSemana = () => Array.from({ length: 7 }, (_, i) => {
    const dt = somaDias(semIni, i), v = isoDia(dt), h = v === hojeIso;
    return `<button type="button" class="dia7 press" data-v="${v}" aria-pressed="${v === diaSel}"${h ? " data-hoje" : ""}
      aria-label="${esc(DIAS[dt.getDay()])}, ${dt.getDate()} de ${esc(MESES_CURTOS[dt.getMonth()])}${h ? " (hoje)" : ""}"><span>${DIAS_CURTOS[dt.getDay()]}</span><b class="num">${dt.getDate()}</b></button>`;
  }).join("");
  // Ritmo e título acompanham o tipo até a pessoa mexer neles
  let ritmoMexido = !!item?.target_pace_min_s;
  const sug = (t) => d.ritmos_sugeridos[t] ?? [];

  const kmIni = item?.target_distance_m ? num(item.target_distance_m / 1000, item.target_distance_m % 1000 ? 1 : 0) : "";
  const [p1, p2] = item ? [item.target_pace_min_s, item.target_pace_max_s] : sug(tipo);
  const tituloAuto = !item || item.title === tituloPlanejado(item.run_type, item.target_distance_m / 1000 || 0);

  const f = abrirFolha({
    titulo: item ? "Editar treino" : "Novo treino",
    html: `
      <form class="sheet-form" novalidate>
        <div class="grupo">
          <div class="sem7">
            <button type="button" class="sem7-seta press" data-sem="-1" aria-label="Semana anterior">${icons.back({ size: 18 })}</button>
            <span class="sem7-tit" aria-live="polite"><b data-sem-tit></b><span data-sem-sub></span></span>
            <button type="button" class="sem7-seta press" data-sem="1" aria-label="Próxima semana">${icons.next({ size: 18 })}</button>
          </div>
          <div class="dias7" role="group" aria-label="Dia" data-dias>${diasDaSemana()}</div>
          <label class="linha"><span>Horário</span><input name="hora" type="time" value="${item ? (temHora(item.scheduled_for) ? hora(item.scheduled_for) : "") : "06:00"}"></label>
        </div>
        <div class="grupo">
          ${escolhaTipo(tipo)}
          <label class="linha"><span>Distância</span><input name="km" inputmode="decimal" value="${kmIni}" placeholder="8"><span class="linha-unid">km</span></label>
          <div class="linha"><span>Ritmo</span>
            <input name="p1" inputmode="numeric" value="${ritmoCampo(p1)}" placeholder="5:20" aria-label="Ritmo de">
            <span class="linha-unid">–</span>
            <input name="p2" inputmode="numeric" value="${ritmoCampo(p2)}" placeholder="5:35" aria-label="Ritmo até" style="flex:0 0 2.6em">
            <span class="linha-unid">/km</span></div>
        </div>
        <div class="grupo">
          <label class="linha"><span>Nome</span><input name="titulo" maxlength="120" value="${tituloAuto ? "" : esc(item.title)}" placeholder="${esc(tituloPlanejado(tipo, lerNumero(kmIni)))}"></label>
          <label class="linha"><span>Local</span><input name="local" maxlength="120" value="${esc(item?.location ?? "")}" placeholder="Opcional"></label>
          <label class="linha"><textarea name="notas" maxlength="2000" rows="2" aria-label="Observações" placeholder="Observações">${esc(item?.notes ?? "")}</textarea></label>
        </div>
        <p class="form-error" data-erro role="alert" hidden></p>
        <button type="submit" class="btn press">${item ? "Salvar" : "Adicionar"}</button>
        ${item ? '<div class="grupo"><button type="button" class="linha linha-btn perigo" data-apagar>Apagar treino</button></div>' : ""}
      </form>`,
  });

  const form = f.el.querySelector("form");
  const el = form.elements;
  const erro = form.querySelector("[data-erro]");
  const marcar = (grupo, v) => { for (const c of grupo.children) c.setAttribute("aria-pressed", String(c.dataset.v === v)); };
  const atualizarNome = () => { el.titulo.placeholder = tituloPlanejado(tipo, lerNumero(el.km.value)); };

  const grade = form.querySelector("[data-dias]");
  const tituloSemana = () => {
    form.querySelector("[data-sem-tit]").textContent = intervalo(semIni);
    form.querySelector("[data-sem-sub]").textContent = relativa(semIni, dataLocal(hojeIso));
  };
  tituloSemana();
  form.querySelectorAll("[data-sem]").forEach((b) => b.addEventListener("click", () => {
    const n = Number(b.dataset.sem);
    semIni = somaDias(semIni, 7 * n);
    diaSel = isoDia(somaDias(dataLocal(diaSel), 7 * n));
    grade.innerHTML = diasDaSemana();
    tituloSemana();
    // a semana nova entra pelo lado da seta, como no plano
    grade.animate(reduzMovimento()
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ opacity: 0, transform: `translateX(${n * 24}px)` }, { opacity: 1, transform: "none" }],
    { duration: reduzMovimento() ? 160 : 220, easing: EASE_OUT });
  }));

  grade.addEventListener("click", (e) => {
    const b = e.target.closest(".dia7");
    if (b) marcar(b.parentElement, (diaSel = b.dataset.v));
  });
  form.querySelector("[data-tipos]").addEventListener("click", (e) => {
    const b = e.target.closest(".tipo4");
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
    const [h, mi] = (el.hora.value || "00:00").split(":").map(Number); // sem horário: o dia todo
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
      const dt = dataLocal(diaSel);
      const outra = isoDia(segundaDe(diaSel)) !== d.semana;
      aoSalvar(r.id, outra ? `${item ? "Treino movido" : "Treino adicionado"} para ${DIAS[dt.getDay()].toLowerCase()}, ${dt.getDate()} ${MESES_CURTOS[dt.getMonth()]}.`
        : item ? "Treino atualizado." : "Treino adicionado ao plano.", isoDia(segundaDe(diaSel)));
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
    titulo: "Repetir semana",
    html: `
      <p class="sheet-sub">Mesmo dia e horário. Dias com treino ficam como estão.</p>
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
