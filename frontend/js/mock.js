// Dados mock da etapa 2. Cada função devolve o que o endpoint da tela vai devolver na etapa 3,
// com os nomes de colunas do banco. Na etapa 3 as views trocam estas chamadas por api().
//
// As datas são relativas a hoje, para as telas sempre terem a semana atual preenchida.
// Os cálculos aqui (totais, parciais, zonas) são provisórios: na etapa 3 vão para o backend.

import { ROTAS } from "./mock-rotas.js";
import { comprimento, cortar, decode } from "./polyline.js";
import { DIAS_CURTOS, MESES_CURTOS, inicioDaSemana, inicioDoDia, mesmoDia, somaDias } from "./util.js";

// ---------------------------------------------------------------- constantes

export const TIPOS = {
  regenerativo: "Regenerativo", leve: "Leve", longao: "Longão",
  tempo: "Tempo", intervalado: "Intervalado", prova: "Prova",
};

export const SENTIMENTOS = ["Pernas leves", "Pernas pesadas", "Com energia", "Cansado",
  "Calor", "Dor leve", "Bem hidratado", "Mal dormido"];

// Zonas de FC do usuário (na etapa 3 vêm do perfil ou do Garmin)
export const ZONAS = [
  { nome: "Z1", rotulo: "Recuperação", faixa: "<130", ate: 129, cor: "#E3E8F2" },
  { nome: "Z2", rotulo: "Aeróbico leve", faixa: "130–145", ate: 145, cor: "#DCE7FD" },
  { nome: "Z3", rotulo: "Aeróbico", faixa: "146–156", ate: 156, cor: "#7FA6F5" },
  { nome: "Z4", rotulo: "Limiar", faixa: "157–167", ate: 167, cor: "#2563EB" },
  { nome: "Z5", rotulo: "Máximo", faixa: "168+", ate: 999, cor: "#1E3A8A" },
];

const MEIA_M = 21097.5;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// Gerador pseudoaleatório com semente: o mock é o mesmo a cada carregamento
function semente(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PERCURSOS = Object.fromEntries(Object.entries(ROTAS).map(([k, v]) => [k, decode(v)]));

function quando(diasAtras, h, m) {
  const d = inicioDoDia();
  d.setDate(d.getDate() - diasAtras);
  d.setHours(h, m, 0, 0);
  return d;
}

// ---------------------------------------------------------------- parciais e zonas

function gerarParciais(run, rnd) {
  const inteiros = Math.floor(run.distance_m / 1000);
  const resto = run.distance_m - inteiros * 1000;
  const dist = Array(inteiros).fill(1000);
  if (resto >= 50) dist.push(resto);
  const n = dist.length;
  const fatores = dist.map((_, i) => {
    const t = n > 1 ? i / (n - 1) : 0;
    let f = 1;
    if (run.run_type === "tempo") f = 1.05 - 0.08 * t;
    else if (run.run_type === "prova") f = 1.01 - 0.03 * t;
    else if (run.run_type === "intervalado") f = i === 0 || i === n - 1 ? 1.12 : i % 2 ? 0.93 : 1.05;
    else if (run.run_type === "longao") f = 1.01 + 0.02 * Math.sin(t * 3.5);
    return f * (1 + (rnd() - 0.5) * 0.03);
  });
  const bruto = dist.map((d, i) => (run.avg_pace_s_per_km * fatores[i] * d) / 1000);
  const escala = run.duration_s / bruto.reduce((a, b) => a + b, 0);
  return dist.map((d, i) => {
    const t = n > 1 ? i / (n - 1) : 0;
    const subida = run.run_type === "tempo" || run.run_type === "prova" ? 18 : 9;
    return {
      split_index: i + 1,
      distance_m: d,
      duration_s: bruto[i] * escala,
      avg_hr: run.avg_hr ? Math.round(run.avg_hr - subida / 2 + subida * t + (rnd() - 0.5) * 3) : null,
    };
  });
}

function gerarZonas(run) {
  if (!run.avg_hr) return null;
  const centros = [122, 138, 151, 162, 171];
  const pesos = centros.map((c) => Math.exp(-(((c - run.avg_hr) / 9) ** 2)) + 0.03);
  const soma = pesos.reduce((a, b) => a + b, 0);
  return pesos.map((p) => Math.round((p / soma) * run.duration_s));
}

// ---------------------------------------------------------------- corridas

const RUNS = [];
const NOTES = new Map();

// As 7 mais recentes vêm do design (Hoje, Treinos e Detalhe)
const RECENTES = [
  { d: 1, h: 6, m: 12, title: "Tempo run na Lagoa", run_type: "tempo", km: 8.21, dur: 2398, hr: 158, max: 174, cad: 176, elev: 12, kcal: 512, rota: "lagoa",
    parciais: [[312, 141], [298, 152], [289, 157], [287, 159], [285, 161], [286, 162], [284, 164], [281, 168], [278, 171]],
    zonas: [120, 360, 840, 960, 120] },
  { d: 2, h: 18, m: 40, title: "Regenerativo", run_type: "regenerativo", km: 5.2, pace: 365, hr: 132, rota: "ipanema" },
  { d: 4, h: 6, m: 20, title: "Rodagem Aterro", run_type: "leve", km: 8.02, pace: 331, hr: 145, rota: "aterro" },
  { d: 6, h: 6, m: 2, title: "Longão Aterro → Leme", run_type: "longao", km: 16.1, pace: 328, hr: 149, rota: "longao" },
  { d: 9, h: 6, m: 15, title: "Intervalado 6×800 m", run_type: "intervalado", km: 8.04, pace: 298, hr: 156, rota: "lagoa" },
  { d: 11, h: 6, m: 10, title: "Tempo run na Lagoa", run_type: "tempo", km: 6.1, pace: 298, hr: 161, rota: "lagoa" },
  { d: 12, h: 19, m: 5, title: "Regenerativo", run_type: "regenerativo", km: 5.18, pace: 370, hr: 133, rota: "ipanema" },
];

function novaRun(o, rnd) {
  const distance_m = Math.round(o.km * 1000);
  const duration_s = Math.round(o.dur ?? (o.pace * distance_m) / 1000);
  const run = {
    id: o.id,
    started_at: quando(o.d, o.h, o.m),
    title: o.title,
    run_type: o.run_type,
    distance_m,
    duration_s,
    avg_pace_s_per_km: duration_s / (distance_m / 1000),
    avg_hr: o.hr,
    max_hr: o.max ?? o.hr + 12,
    avg_cadence: o.cad ?? Math.round(166 + (330 - (o.pace ?? 300)) / 6),
    elevation_gain_m: o.elev ?? Math.round(8 + rnd() * 20),
    calories: o.kcal ?? Math.round(o.km * 63),
    rota: o.rota,
    source: o.source ?? "garmin",
  };
  run.splits = o.parciais
    ? o.parciais.map(([p, hr], i) => {
      const d = i < Math.floor(o.km) ? 1000 : distance_m - Math.floor(o.km) * 1000;
      return { split_index: i + 1, distance_m: d, duration_s: (p * d) / 1000, avg_hr: hr };
    })
    : gerarParciais(run, rnd);
  run.hr_zone_seconds = o.zonas ?? gerarZonas(run);
  return run;
}

function gerarHistorico() {
  const rnd = semente(42);
  let seq = 1;
  for (const o of RECENTES) RUNS.push(novaRun({ ...o, id: `r${seq++}` }, rnd));

  // Prova de 10 km há 48 dias
  RUNS.push(novaRun({ id: `r${seq++}`, d: 48, h: 7, m: 0, title: "Prova 10 km", run_type: "prova", km: 10, dur: 2892, hr: 168, max: 181, rota: "lagoa" }, rnd));

  // Um ano de treinos: volume crescendo e ritmo melhorando até hoje
  const BASE = {
    tempo: { km: 7, pace: 298, hr: 160, rota: "lagoa", title: () => "Tempo run na Lagoa" },
    intervalado: { km: 8, pace: 300, hr: 157, rota: "lagoa", title: () => ["Intervalado 6×800 m", "Intervalado 5×1 km", "Intervalado 8×400 m"][Math.floor(rnd() * 3)] },
    leve: { km: 7.5, pace: 330, hr: 145, rota: "aterro", title: () => "Rodagem Aterro" },
    longao: { km: 15, pace: 330, hr: 148, rota: "longao", title: () => "Longão Aterro → Leme" },
    regenerativo: { km: 5.2, pace: 368, hr: 133, rota: "ipanema", title: () => "Regenerativo" },
  };
  for (let d = 13; d <= 400; d++) {
    if (d === 48) continue;
    const dia = quando(d, 6, 0);
    const sem = Math.floor(d / 7);
    const wd = dia.getDay();
    let tipo = null;
    if (wd === 2) tipo = sem % 2 ? "tempo" : "intervalado";
    else if (wd === 4) tipo = "leve";
    else if (wd === 0) tipo = "longao";
    else if (wd === 1 && rnd() < 0.55) tipo = "regenerativo";
    else if (wd === 6 && rnd() < 0.3) tipo = "leve";
    if (!tipo || rnd() < 0.08) continue;
    const b = BASE[tipo];
    const passado = d / 400;
    const volume = (1 - 0.5 * passado) * (sem % 4 === 3 ? 0.65 : 1) * (0.92 + rnd() * 0.16);
    const noite = tipo === "regenerativo" && rnd() < 0.6;
    RUNS.push(novaRun({
      id: `r${seq++}`, d, h: noite ? 18 : 6, m: noite ? 40 : Math.floor(rnd() * 30),
      title: b.title(), run_type: tipo, rota: b.rota,
      km: Math.max(4, Math.round(b.km * volume * 100) / 100),
      pace: b.pace + passado * 50 + (rnd() - 0.5) * 12,
      hr: Math.round(b.hr + passado * 4 + (rnd() - 0.5) * 6),
    }, rnd));
  }
  RUNS.sort((a, b) => b.started_at - a.started_at);

  // Anotações: a do design e algumas dos últimos dois meses
  NOTES.set("r1", {
    run_id: "r1", effort: 7, feel_tags: ["Pernas pesadas"], sleep_hours: 6, weight_kg: null, temperature_c: 27,
    notes: "Começo travado nos 2 primeiros km, depois soltou. Último km bem forte, ainda com fôlego. Hidratar melhor antes do longão de sábado.",
    shoe_id: "s2",
  });
  for (const r of RUNS.slice(1)) {
    if (Date.now() - r.started_at > 60 * 864e5 || rnd() < 0.4) continue;
    const forte = ["tempo", "intervalado", "prova"].includes(r.run_type);
    NOTES.set(r.id, {
      run_id: r.id, effort: forte ? 7 + Math.floor(rnd() * 2) : 3 + Math.floor(rnd() * 3),
      feel_tags: [SENTIMENTOS[Math.floor(rnd() * SENTIMENTOS.length)]], sleep_hours: 6 + Math.round(rnd() * 4) / 2,
      weight_kg: null, temperature_c: 22 + Math.round(rnd() * 8), notes: "", shoe_id: forte ? "s2" : "s1",
    });
  }
}

gerarHistorico();

// ---------------------------------------------------------------- tênis, metas, planejados, saúde

const SHOES = [
  { id: "s1", name: "Tênis de treino", limit_km: 700, alvo_km: 288 },
  { id: "s2", name: "Tênis de ritmo", limit_km: 700, alvo_km: 412 },
];
// initial_km fica de modo que o total bata com o design
for (const s of SHOES) s.initial_km = Math.max(0, s.alvo_km - kmDoTenis(s.id, 0));

function kmDoTenis(id, inicial) {
  let m = 0;
  for (const n of NOTES.values()) if (n.shoe_id === id) m += RUNS.find((r) => r.id === n.run_id)?.distance_m ?? 0;
  return inicial + m / 1000;
}
const tenis = (s) => ({ id: s.id, name: s.name, limit_km: s.limit_km, km: kmDoTenis(s.id, s.initial_km) });

const GOALS = {
  semanal: { kind: "weekly_distance", weekly_km: 37 },
  prova: {
    kind: "race_time", title: "Meia maratona sub 1:40", race_distance_m: MEIA_M, target_time_s: 6000,
    target_date: "2027-06-30", prazo_rotulo: "meados de 2027",
    previsao_inicial_s: 7118, // previsão quando a meta foi criada (para a barra de progresso)
  },
};

const PLANNED = [
  { id: "p1", dias: 1, h: 6, m: 0, run_type: "longao", title: "Longão 16 km", target_distance_m: 16000, target_pace_min_s: 320, target_pace_max_s: 335, location: "Aterro do Flamengo" },
  { id: "p2", dias: 3, h: 6, m: 0, run_type: "tempo", title: "Tempo run 8 km", target_distance_m: 8000, target_pace_min_s: 285, target_pace_max_s: 295, location: "Lagoa" },
  { id: "p3", dias: 5, h: 6, m: 10, run_type: "leve", title: "Rodagem 8 km", target_distance_m: 8000, target_pace_min_s: 325, target_pace_max_s: 340, location: "Aterro do Flamengo" },
].map((p) => ({ ...p, scheduled_for: quando(-p.dias, p.h, p.m) }));

const HEALTH = {
  vo2max: 51, vo2max_6m_antes: 48,
  training_status: "Produtivo", acute_load: 612, acute_load_ideal: [480, 720], recovery_hours: 18,
  race_predictions: { "5k": 1338, "10k": 2800, meia: 6246 },
  // Previsão da meia: 6 meses até hoje e a projeção dos 6 seguintes
  previsao_meia: [6750, 6610, 6520, 6425, 6330, 6246],
  projecao_meia: [6190, 6140, 6090, 6045, 5995, 5980],
};

const GARMIN = {
  conectado: true,
  aparelho: "Forerunner",
  bateria: 68,
  ultima_sync: new Date(Date.now() - 2 * 60e3),
  itens_ultima_sync: 3,
  opcoes: { auto: true, health: true, plans: true, live: false, strava: false },
};

// ---------------------------------------------------------------- formas de saída

const percurso = (r) => r.pts ?? (r.rota ? PERCURSOS[r.rota] : null);

function resumo(r) {
  return {
    id: r.id, title: r.title, run_type: r.run_type, tipo_rotulo: TIPOS[r.run_type],
    started_at: r.started_at, distance_m: r.distance_m, duration_s: r.duration_s,
    avg_pace_s_per_km: r.avg_pace_s_per_km, avg_hr: r.avg_hr, source: r.source,
  };
}

const runsNoDia = (d) => RUNS.filter((r) => mesmoDia(r.started_at, d));
const planejadosFuturos = () => PLANNED.filter((p) => p.scheduled_for > inicioDoDia() && !p.completed_run_id).sort((a, b) => a.scheduled_for - b.scheduled_for);

function previsaoMeta() {
  const g = GOALS.prova;
  const atual = HEALTH.race_predictions.meia;
  return {
    title: g.title, prazo_rotulo: g.prazo_rotulo, target_time_s: g.target_time_s, previsao_s: atual,
    falta_s: atual - g.target_time_s,
    progresso: Math.min(1, Math.max(0, (g.previsao_inicial_s - atual) / (g.previsao_inicial_s - g.target_time_s))),
    ritmo_alvo: g.target_time_s / (g.race_distance_m / 1000),
    ritmo_atual: atual / (g.race_distance_m / 1000),
  };
}

// ---------------------------------------------------------------- telas

export async function hoje() {
  const agora = new Date();
  const seg = inicioDaSemana(agora);
  const fim = somaDias(seg, 7);
  const daSemana = RUNS.filter((r) => r.started_at >= seg && r.started_at < fim).sort((a, b) => a.started_at - b.started_at);
  const planejados = planejadosFuturos().filter((p) => p.scheduled_for < fim);
  const feito_m = daSemana.reduce((a, r) => a + r.distance_m, 0);
  const dias = Array.from({ length: 7 }, (_, i) => {
    const d = somaDias(seg, i);
    const p = planejados.find((x) => mesmoDia(x.scheduled_for, d));
    return {
      rotulo: DIAS_CURTOS[d.getDay()],
      km: runsNoDia(d).reduce((a, r) => a + r.distance_m, 0) / 1000,
      planejado_km: p && !runsNoDia(d).length ? p.target_distance_m / 1000 : 0,
      hoje: mesmoDia(d, agora),
    };
  });
  const ultimo = RUNS[0];
  return {
    semana: {
      km: feito_m / 1000, meta_km: GOALS.semanal.weekly_km,
      feitos: daSemana.length, total: daSemana.length + planejados.length,
      segmentos: daSemana.map((r) => r.distance_m / 1000), dias,
    },
    ultimo: ultimo && { ...resumo(ultimo), percurso: percurso(ultimo) },
    proximo: planejadosFuturos()[0] ?? null,
    meta: previsaoMeta(),
    garmin: { conectado: GARMIN.conectado, ultima_sync: GARMIN.ultima_sync },
  };
}

export async function treinos({ ano, mes, filtro = "todos" }) {
  const passa = (r) => filtro === "todos" || r.run_type === filtro;
  const runs = RUNS.filter(passa);
  const agora = new Date();

  // Calendário do mês, começando na segunda
  const primeiro = new Date(ano, mes, 1);
  const inicio = inicioDaSemana(primeiro);
  const ultimoDia = new Date(ano, mes + 1, 0);
  const semanas = Math.ceil(((ultimoDia - inicio) / 864e5 + 1) / 7);
  const dias = Array.from({ length: semanas * 7 }, (_, i) => {
    const d = somaDias(inicio, i);
    const doMes = d.getMonth() === mes;
    const rs = doMes ? runs.filter((r) => mesmoDia(r.started_at, d)) : [];
    const plan = doMes && !rs.length ? planejadosFuturos().find((p) => passa(p) && mesmoDia(p.scheduled_for, d)) : null;
    return {
      data: d, n: d.getDate(), doMes, hoje: mesmoDia(d, agora), futuro: d > agora,
      km: rs.reduce((a, r) => a + r.distance_m, 0) / 1000, run_id: rs[0]?.id ?? null,
      planejado: plan ? { title: plan.title } : null,
    };
  });

  // Totais dos últimos 30 dias
  const desde = new Date(agora - 30 * 864e5);
  const ult30 = runs.filter((r) => r.started_at >= desde);
  const dist = ult30.reduce((a, r) => a + r.distance_m, 0);
  const tempo = ult30.reduce((a, r) => a + r.duration_s, 0);

  // Lista por semana
  const grupos = new Map();
  for (const r of runs) {
    const k = inicioDaSemana(r.started_at).getTime();
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(r);
  }
  const lista = [...grupos.entries()].sort((a, b) => b[0] - a[0]).map(([k, rs]) => ({
    inicio: new Date(k),
    km: rs.reduce((a, r) => a + r.distance_m, 0) / 1000,
    runs: rs.map((r) => ({ ...resumo(r), percurso: percurso(r) })),
  }));

  const maisAntigo = RUNS.at(-1)?.started_at ?? agora;
  return {
    calendario: { ano, mes, dias },
    limites: { min: new Date(maisAntigo.getFullYear(), maisAntigo.getMonth(), 1), max: new Date(agora.getFullYear(), agora.getMonth() + 1, 1) },
    totais: { distance_m: dist, treinos: ult30.length, duration_s: tempo, pace: dist ? tempo / (dist / 1000) : null },
    semanas: lista,
  };
}

export async function treino(id) {
  const r = RUNS.find((x) => x.id === id);
  if (!r) return null;
  // Comparação com o treino anterior do mesmo tipo
  const anterior = RUNS.find((x) => x.run_type === r.run_type && x.started_at < r.started_at);
  let comparacao = null;
  if (anterior && r.source !== "manual") {
    comparacao = {
      tipo_rotulo: TIPOS[r.run_type].toLowerCase(),
      ritmo_s: Math.round(anterior.avg_pace_s_per_km - r.avg_pace_s_per_km),
      fc: r.avg_hr && anterior.avg_hr ? anterior.avg_hr - r.avg_hr : null,
    };
  }
  const note = NOTES.get(id) ?? null;
  const shoe = note?.shoe_id ? SHOES.find((s) => s.id === note.shoe_id) : null;
  return {
    ...resumo(r),
    max_hr: r.max_hr, avg_cadence: r.avg_cadence, elevation_gain_m: r.elevation_gain_m, calories: r.calories,
    percurso: percurso(r), splits: r.splits, hr_zone_seconds: r.hr_zone_seconds, comparacao,
    note, shoe: shoe && tenis(shoe),
    sincronizado_em: r.source === "garmin" ? new Date(+r.started_at + (r.duration_s + 16 * 60) * 1000) : null,
  };
}

export async function anotacao(id) {
  const r = id === "novo" ? null : RUNS.find((x) => x.id === id);
  if (id !== "novo" && !r) return null;
  return {
    run: r && { ...resumo(r), local: r.rota ? { lagoa: "Lagoa", aterro: "Aterro", longao: "Aterro", ipanema: "Ipanema" }[r.rota] : null },
    note: r ? NOTES.get(r.id) ?? null : null,
    shoes: SHOES.map(tenis),
  };
}

export async function salvarAnotacao(runId, dados) {
  await espera(250);
  const r = RUNS.find((x) => x.id === runId);
  if (dados.run_type) r.run_type = dados.run_type;
  const antes = NOTES.get(runId) ?? {};
  NOTES.set(runId, {
    run_id: runId, effort: dados.effort, feel_tags: dados.feel_tags, sleep_hours: dados.sleep_hours,
    weight_kg: dados.weight_kg, temperature_c: antes.temperature_c ?? null, notes: dados.notes, shoe_id: dados.shoe_id,
  });
  return runId;
}

export async function criarTreinoManual(dados) {
  await espera(250);
  const id = `m${Date.now()}`;
  const tipo = dados.run_type ?? "leve";
  RUNS.push({
    id, started_at: dados.started_at, title: dados.title || TIPOS[tipo], run_type: tipo,
    distance_m: dados.distance_m, duration_s: dados.duration_s,
    avg_pace_s_per_km: dados.duration_s / (dados.distance_m / 1000),
    avg_hr: dados.avg_hr ?? null, max_hr: null, avg_cadence: null, elevation_gain_m: null, calories: null,
    rota: null, source: "manual", splits: [], hr_zone_seconds: null,
  });
  RUNS.sort((a, b) => b.started_at - a.started_at);
  return id;
}

export async function evolucao(periodo) {
  const agora = new Date();
  const baldes = [];
  if (periodo === "3M") {
    const seg = inicioDaSemana(agora);
    for (let i = 11; i >= 0; i--) {
      const ini = somaDias(seg, -7 * i), fim = somaDias(ini, 7);
      const virada = Array.from({ length: 7 }, (_, j) => somaDias(ini, j)).find((d) => d.getDate() === 1);
      baldes.push({ ini, fim, rotulo: virada ? MESES_CURTOS[virada.getMonth()] : "" });
    }
  } else {
    const n = periodo === "6M" ? 6 : 12;
    for (let i = n - 1; i >= 0; i--) {
      const ini = new Date(agora.getFullYear(), agora.getMonth() - i, 1);
      const fim = new Date(agora.getFullYear(), agora.getMonth() - i + 1, 1);
      const m = MESES_CURTOS[ini.getMonth()];
      baldes.push({ ini, fim, rotulo: n === 12 ? m[0] : m });
    }
  }
  let ultimoRitmo = null;
  const pontos = baldes.map((b) => {
    const rs = RUNS.filter((r) => r.started_at >= b.ini && r.started_at < b.fim);
    const semTiro = rs.filter((r) => r.run_type !== "intervalado");
    const d = semTiro.reduce((a, r) => a + r.distance_m, 0);
    const t = semTiro.reduce((a, r) => a + r.duration_s, 0);
    ultimoRitmo = d ? t / (d / 1000) : ultimoRitmo;
    return { rotulo: b.rotulo, km: rs.reduce((a, r) => a + r.distance_m, 0) / 1000, ritmo: ultimoRitmo, d, t };
  });
  const dTot = pontos.reduce((a, p) => a + p.d, 0), tTot = pontos.reduce((a, p) => a + p.t, 0);
  const meses = { "3M": "3 meses", "6M": "6 meses", "1A": "12 meses" }[periodo];

  const achar = (pred) => RUNS.find(pred);
  const tiro = achar((r) => r.run_type === "intervalado");
  const prova = achar((r) => r.run_type === "prova");
  const longao = achar((r) => r.run_type === "longao");
  const tempo = achar((r) => r.run_type === "tempo");
  const rec = (r) => r && { run_id: r.id, tipo_rotulo: TIPOS[r.run_type], started_at: r.started_at };

  return {
    periodo,
    volume: {
      titulo: periodo === "3M" ? "Volume semanal · 12 semanas" : `Volume mensal · ${meses}`,
      barras: pontos.map((p) => ({ rotulo: p.rotulo, km: p.km })),
    },
    ritmo: {
      medio: dTot ? tTot / (dTot / 1000) : null,
      serie: pontos.map((p) => p.ritmo),
      ganho_s: Math.round((pontos.find((p) => p.ritmo)?.ritmo ?? 0) - (pontos.at(-1).ritmo ?? 0)),
      janela: meses,
    },
    previsao: { ...previsaoMeta(), historico: HEALTH.previsao_meia, projecao: HEALTH.projecao_meia },
    saude: HEALTH,
    recordes: [
      { dist: "1 km", time_s: 238, ...rec(tiro), previsao_s: null },
      { dist: "5 km", time_s: 1361, ...rec(tempo), previsao_s: HEALTH.race_predictions["5k"] },
      { dist: "10 km", time_s: 2892, ...rec(prova), previsao_s: HEALTH.race_predictions["10k"] },
      { dist: "16 km", time_s: 5251, ...rec(longao), previsao_s: null },
      { dist: "21,1 km", time_s: null, meta_s: GOALS.prova.target_time_s, previsao_s: HEALTH.race_predictions.meia },
    ],
  };
}

// ---------------------------------------------------------------- Garmin

export async function garmin() {
  const r = RUNS.filter((x) => x.source === "garmin").slice(0, 2);
  const recebidos = [];
  if (r[0]) recebidos.push({ texto: `${r[0].title} · ${(r[0].distance_m / 1000).toFixed(2).replace(".", ",")} km`, quando: new Date(+r[0].started_at + (r[0].duration_s + 16 * 60) * 1000) });
  recebidos.push({ texto: "Sono e HRV da noite", quando: quando(0, 7, 10) });
  if (r[1]) recebidos.push({ texto: `${r[1].title} · ${(r[1].distance_m / 1000).toFixed(2).replace(".", ",")} km`, quando: new Date(+r[1].started_at + (r[1].duration_s + 9 * 60) * 1000) });
  const p = planejadosFuturos()[0];
  if (p) recebidos.push({ texto: `${p.title} → enviado ao relógio`, quando: quando(1, 21, 30) });
  return { ...GARMIN, opcoes: { ...GARMIN.opcoes }, recebidos, ultimo_km: RUNS[0] ? RUNS[0].distance_m / 1000 : null };
}

export async function garminOpcao(chave, valor) {
  GARMIN.opcoes[chave] = valor;
}

export async function garminSincronizar() {
  await espera(1400);
  GARMIN.ultima_sync = new Date();
  GARMIN.itens_ultima_sync = 0;
}

export async function garminConexao(conectado) {
  await espera(350);
  GARMIN.conectado = conectado;
  if (conectado) GARMIN.ultima_sync = new Date();
}

// ---------------------------------------------------------------- corrida ao vivo

// Estado do mock: no meio de um longão, como no design. Na etapa 3 vem do GPS.
let aoVivo = null;

export function corridaAoVivo() {
  aoVivo ??= {
    run_type: "longao", planejado_m: 16000, alvo: [320, 335],
    decorrido_s: 3767, distancia_m: 11620, pausado: false,
    percurso_total: PERCURSOS.longao, voltas: 1,
    ultimo_km: { indice: 11, ritmo: 321 },
  };
  return aoVivo;
}

export function percursoAoVivo(estado) {
  const total = comprimento(estado.percurso_total);
  return cortar(estado.percurso_total, estado.distancia_m / total);
}

export async function finalizarCorrida(estado) {
  const id = `g${Date.now()}`;
  const pts = percursoAoVivo(estado);
  const run = {
    id, started_at: new Date(Date.now() - estado.decorrido_s * 1000), title: TIPOS[estado.run_type],
    run_type: estado.run_type, distance_m: Math.round(estado.distancia_m), duration_s: Math.round(estado.decorrido_s),
    avg_hr: null, max_hr: null, avg_cadence: null, elevation_gain_m: null, calories: null,
    rota: null, pts, source: "gps", hr_zone_seconds: null,
  };
  run.avg_pace_s_per_km = run.duration_s / (run.distance_m / 1000);
  run.splits = gerarParciais(run, semente(7));
  RUNS.push(run);
  RUNS.sort((a, b) => b.started_at - a.started_at);
  aoVivo = null;
  return id;
}
