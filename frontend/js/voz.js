// Avisos por voz durante a corrida (speechSynthesis): a cada km fechado, o ritmo daquele km e
// o tempo total; também ao pausar e retomar. Fica ligado a js/gps.js, fora das telas: o aviso
// sai mesmo com o app aberto em outra tela. Com o iPhone travado o PWA não recebe GPS, e o
// aviso daquele km sai quando a tela volta.
import * as gps from "./gps.js";

const CHAVE = "justrun.voz";
const suportado = "speechSynthesis" in window;

export const vozDisponivel = () => suportado;
export const vozLigada = () => suportado && localStorage.getItem(CHAVE) !== "0";

export function alternarVoz() {
  const ligar = !vozLigada();
  localStorage.setItem(CHAVE, ligar ? "1" : "0");
  if (ligar) falar("Avisos de voz ligados");
  else speechSynthesis.cancel();
  return ligar;
}

let voz = null;
function escolherVoz() {
  const vozes = speechSynthesis.getVoices();
  voz = vozes.find((v) => v.lang === "pt-BR") ?? vozes.find((v) => v.lang?.startsWith("pt")) ?? null;
}
if (suportado) {
  escolherVoz();
  speechSynthesis.addEventListener?.("voiceschanged", escolherVoz);
}

export function falar(texto) {
  if (!suportado) return;
  const u = new SpeechSynthesisUtterance(texto);
  u.lang = "pt-BR";
  if (voz) u.voice = voz;
  u.rate = 1.02;
  speechSynthesis.speak(u);
}

// O iOS só deixa falar depois de um toque: o botão de começar chama isto
export function prepararVoz() {
  if (!vozLigada()) return;
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  speechSynthesis.speak(u);
}

// 312 s → "5 minutos e 12 segundos"; 3767 → "1 hora, 2 minutos e 47 segundos"
export function porExtenso(seg) {
  const t = Math.round(seg);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const partes = [];
  if (h) partes.push(`${h} ${h === 1 ? "hora" : "horas"}`);
  if (m) partes.push(`${m} ${m === 1 ? "minuto" : "minutos"}`);
  if (s || !partes.length) partes.push(`${s} ${s === 1 ? "segundo" : "segundos"}`);
  return partes.length > 1 ? `${partes.slice(0, -1).join(", ")} e ${partes.at(-1)}` : partes[0];
}

export function avisoDoKm(k, c) {
  let txt = `${k.indice} ${k.indice === 1 ? "quilômetro" : "quilômetros"}. Ritmo de ${porExtenso(k.ritmo)}. Tempo total, ${porExtenso(gps.movimentoS(c))}.`;
  if (c.alvo) {
    if (k.ritmo < c.alvo[0] - 5) txt += " Mais rápido que o alvo. Pode segurar.";
    else if (k.ritmo > c.alvo[1]) txt += " Mais lento que o alvo.";
    else txt += " Dentro do ritmo alvo.";
  }
  return txt;
}

// Ouve o GPS a partir do boot do app
let kms = gps.corridaAtiva()?.km.length ?? 0;
let estado = gps.corridaAtiva()?.estado ?? null;
gps.ouvir(() => {
  const c = gps.corridaAtiva();
  const n = c?.km.length ?? 0;
  const e = c?.estado ?? null;
  if (vozLigada() && c) {
    if (n > kms) falar(avisoDoKm(c.km.at(-1), c));
    else if (e !== estado && estado) {
      if (e === "pausada") falar("Corrida pausada.");
      else if (e === "correndo") falar("Corrida retomada.");
      else if (e === "finalizada") {
        const km = (c.distancia_m / 1000).toFixed(2).replace(".", ",");
        falar(`Corrida finalizada. ${km} quilômetros em ${porExtenso(gps.movimentoS(c))}.`);
      }
    }
  }
  kms = n;
  estado = e;
});
