// Constantes do domínio usadas por mais de uma tela.
import { ritmo } from "./util.js";

// Os quatro tipos de treino (os mesmos do plano de prova)
export const TIPOS = { recovery: "Recovery", longao: "Longão", velocidade: "Velocidade", tempo: "Tempo run" };

export const SENTIMENTOS = ["Pernas leves", "Pernas pesadas", "Com energia", "Cansado",
  "Calor", "Dor leve", "Bem hidratado", "Mal dormido"];

// Cores das zonas de FC (Z1 a Z5); as faixas de bpm vêm da API, pela FC máxima do perfil
export const CORES_ZONAS = ["#E3E8F2", "#DCE7FD", "#7FA6F5", "#2563EB", "#1E3A8A"];

// Cor de cada tipo de treino (traço à esquerda no plano, pontos dos gráficos)
export const COR_TIPO = { recovery: "#7FA6F5", longao: "#2563EB", velocidade: "#F97316", tempo: "#A855F7" };

// Os quatro tipos numa grade 2×2 (folhas do plano e da corrida nova); o escolhido fica em aria-pressed
export const escolhaTipo = (atual) => `<div class="tipos4" role="group" aria-label="Tipo de treino" data-tipos>${
  Object.entries(TIPOS).map(([v, t]) => `<button type="button" class="tipo4 press" data-v="${v}" aria-pressed="${v === atual}" style="--c:${COR_TIPO[v]}">${t}</button>`).join("")
}</div>`;

// Treinos planejados: o título sai do tipo e da distância quando fica em branco
export const tituloPlanejado = (tipo, km) =>
  `${TIPOS[tipo]}${km ? ` ${String(Math.round(km * 10) / 10).replace(".", ",")} km` : ""}`;

// ---------------------------------------------------------------- plano de prova

// O ritmo de um treino planejado, lido conforme o tipo de ritmo (pace_kind):
// limite = o mais rápido permitido (mais lento é ok); tiro = de cada tiro; máximo = teste sem ritmo.
export function ritmoTexto(t) {
  const a = t.target_pace_min_s, b = t.target_pace_max_s;
  const r = (s) => `${ritmo(s)}/km`;
  switch (t.pace_kind) {
    case "limite": return a ? `${r(a)} ou mais lento` : "";
    case "tiro": return a ? `${r(a)} nos tiros` : "";
    case "maximo": return "no seu máximo";
    case "ritmo_10k": return a ? `${r(a)} (ritmo de 10K)` : "";
    case "alvo": return a ? r(a) : "";
    default: return a && b && a !== b ? `${ritmo(a)}–${ritmo(b)}/km` : a || b ? r(a || b) : "";
  }
}

// Treinos do plano de prova não têm horário (gravados à meia-noite local)
export const temHora = (d) => d.getHours() !== 0 || d.getMinutes() !== 0;

export const COR_FASE = { "Base": "#7FA6F5", "Construção": "#2563EB", "Específica": "#A855F7", "Polimento": "#16A34A" };
