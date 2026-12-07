// Constantes do domínio usadas por mais de uma tela.

export const TIPOS = {
  regenerativo: "Regenerativo", leve: "Leve", longao: "Longão",
  tempo: "Tempo", intervalado: "Intervalado", prova: "Prova",
};

export const SENTIMENTOS = ["Pernas leves", "Pernas pesadas", "Com energia", "Cansado",
  "Calor", "Dor leve", "Bem hidratado", "Mal dormido"];

// Cores das zonas de FC (Z1 a Z5); as faixas de bpm vêm da API, pela FC máxima do perfil
export const CORES_ZONAS = ["#E3E8F2", "#DCE7FD", "#7FA6F5", "#2563EB", "#1E3A8A"];

// Cor de cada tipo de treino (traço à esquerda no plano, pontos dos gráficos)
export const COR_TIPO = {
  regenerativo: "#94A3B8", leve: "#7FA6F5", longao: "#2563EB",
  tempo: "#A855F7", intervalado: "#F97316", prova: "#DC2626",
};

// Treinos planejados: o título sai do tipo e da distância quando fica em branco
export const tituloPlanejado = (tipo, km) =>
  `${TIPOS[tipo]}${km ? ` ${String(Math.round(km * 10) / 10).replace(".", ",")} km` : ""}`;
