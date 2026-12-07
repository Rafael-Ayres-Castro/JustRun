const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

// Escapa texto vindo do usuário/API antes de pôr em innerHTML
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

export const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
export const DIAS_CURTOS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho",
  "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

// "Sexta, 4 de dezembro"
export const dataLonga = (d = new Date()) => `${DIAS[d.getDay()]}, ${d.getDate()} de ${MESES[d.getMonth()]}`;

export function saudacao(d = new Date()) {
  const h = d.getHours();
  if (h >= 5 && h < 12) return "Bom dia";
  if (h >= 12 && h < 18) return "Boa tarde";
  return "Boa noite";
}

// ---------------------------------------------------------------- números

const dec = (n, casas) => n.toFixed(casas).replace(".", ",");

// 8210 → "8,21"
export const km = (metros, casas = 2) => dec(metros / 1000, casas);
// 21.43 → "21,4"
export const num = (n, casas = 1) => dec(n, casas);

// 292 → 4'52"
export function ritmo(sPorKm) {
  const t = Math.round(sPorKm);
  return `${Math.floor(t / 60)}'${String(t % 60).padStart(2, "0")}"`;
}

// 2398 → "39:58"; 3767 → "1:02:47"
export function duracao(seg) {
  const t = Math.round(seg);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const ss = String(s).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

// 46080 → "12h48"
export function horas(seg) {
  const m = Math.round(seg / 60);
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

// "1:02:47", "45:30" ou "45" (minutos) → segundos; null se inválido
export function lerDuracao(txt) {
  const p = String(txt).trim().split(":").map((x) => x.trim());
  if (!p.length || p.length > 3 || p.some((x) => !/^\d+$/.test(x))) return null;
  const n = p.map(Number);
  if (n.length === 1) return n[0] * 60 || null;
  if (n.length > 1 && n.slice(1).some((x) => x >= 60)) return null;
  const seg = n.reduce((acc, x) => acc * 60 + x, 0);
  return seg || null;
}

// "8,21" ou "8.21" → 8.21; null se vazio/inválido
export function lerNumero(txt) {
  const t = String(txt).trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------- datas

export const hora = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
// "3 dez"
export const diaMes = (d) => `${d.getDate()} ${MESES_CURTOS[d.getMonth()]}`;

// "2026-11-30" (data de calendário da API) → Date à meia-noite local
export function dataLocal(iso) {
  const [a, m, d] = String(iso).split("-").map(Number);
  return new Date(a, m - 1, d || 1);
}

export function inicioDoDia(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

// Segunda-feira da semana de d, à meia-noite
export function inicioDaSemana(d = new Date()) {
  const x = inicioDoDia(d);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

export const mesmoDia = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function somaDias(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

// "agora mesmo", "há 2 min", "há 3 h", "ontem", "3 dez"
export function haQuanto(d, agora = new Date()) {
  const min = Math.floor((agora - d) / 60e3);
  if (min < 1) return "agora mesmo";
  if (min < 60) return `há ${min} min`;
  if (mesmoDia(d, agora)) return `há ${Math.floor(min / 60)} h`;
  if (mesmoDia(d, somaDias(agora, -1))) return "ontem";
  return diaMes(d);
}

// Escolhe singular ou plural: plural(1, "treino", "treinos")
export const plural = (n, um, varios) => (n === 1 ? um : varios);

// "5:20", "5'20" ou "520" → 320 (s/km); null se inválido
export function lerRitmo(txt) {
  const t = String(txt).trim().replace(/["”]/g, "");
  if (!t) return null;
  const m = t.match(/^(\d{1,2})\s*[:'’.,]\s*(\d{2})$/) ?? t.match(/^(\d)(\d{2})$/);
  if (!m || Number(m[2]) >= 60) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

// 320 → "5:20" (para preencher campos de ritmo)
export function ritmoCampo(s) {
  if (!s) return "";
  const t = Math.round(s);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

// "2026-12-08" (data de calendário) → "AAAA-MM-DD" de um Date local
export const isoDia = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
