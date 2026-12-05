// Imagem para compartilhar um treino (stories, 1080×1920): percurso, distância, tempo e ritmo.
// Desenhada num <canvas> no próprio aparelho; nada sai do celular até a pessoa compartilhar.
import { decode, projetar } from "./polyline.js";
import { duracao, km, ritmo } from "./util.js";

const W = 1080, H = 1920;
const FONTE = '"Plus Jakarta Sans", system-ui, sans-serif';
const AZUL = "#2563EB", TEXTO = "#1A2233", TEXTO_2 = "#5B6475", FUNDO = "#F5F8FE";
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

// t: { title, tipo_rotulo, started_at, distance_m, duration_s, avg_pace_s_per_km, percurso }
export async function gerarCartao(t) {
  await Promise.all([700, 600].map((w) => document.fonts?.load(`${w} 64px "Plus Jakarta Sans"`).catch(() => {})));
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d");

  g.fillStyle = FUNDO;
  g.fillRect(0, 0, W, H);

  // cartão branco com cantos de 56 px
  const M = 72;
  g.fillStyle = "#fff";
  g.strokeStyle = "#E6ECF7";
  g.lineWidth = 3;
  g.beginPath();
  g.roundRect(M, 220, W - 2 * M, H - 440, 56);
  g.fill();
  g.stroke();

  // marca
  g.fillStyle = AZUL;
  g.beginPath();
  g.roundRect(M, 96, 72, 72, 20);
  g.fill();
  g.fillStyle = "#fff";
  g.beginPath();
  g.moveTo(M + 28, 116); g.lineTo(M + 28, 148); g.lineTo(M + 54, 132); g.closePath();
  g.fill();
  g.fillStyle = TEXTO;
  g.font = `700 44px ${FONTE}`;
  g.textBaseline = "middle";
  g.fillText("JustRun", M + 96, 134);

  // título e data
  const d = t.started_at;
  const x = M + 64;
  g.textBaseline = "alphabetic";
  g.fillStyle = TEXTO_2;
  g.font = `600 36px ${FONTE}`;
  g.fillText(`${d.getDate()} ${MESES[d.getMonth()]} ${d.getFullYear()} · ${t.tipo_rotulo}`, x, 330);
  g.fillStyle = TEXTO;
  g.font = `700 64px ${FONTE}`;
  g.fillText(cortar(g, t.title, W - 2 * x), x, 412);

  // percurso
  const pts = t.percurso ? decode(t.percurso) : null;
  const caixa = { x: x, y: 470, w: W - 2 * x, h: 760 };
  g.fillStyle = "#F3F6FC";
  g.beginPath();
  g.roundRect(caixa.x, caixa.y, caixa.w, caixa.h, 36);
  g.fill();
  if (pts && pts.length > 1) {
    const xy = projetar(pts, caixa.w, caixa.h, 70).map(([px, py]) => [caixa.x + px, caixa.y + py]);
    g.lineCap = "round";
    g.lineJoin = "round";
    for (const [cor, larg] of [["#fff", 26], [AZUL, 14]]) {
      g.strokeStyle = cor;
      g.lineWidth = larg;
      g.beginPath();
      xy.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
      g.stroke();
    }
    g.fillStyle = "#fff";
    g.strokeStyle = AZUL;
    g.lineWidth = 8;
    g.beginPath();
    g.arc(xy[0][0], xy[0][1], 16, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  } else {
    g.fillStyle = TEXTO_2;
    g.font = `600 36px ${FONTE}`;
    g.textAlign = "center";
    g.fillText("Treino sem percurso", W / 2, caixa.y + caixa.h / 2);
    g.textAlign = "left";
  }

  // distância em destaque
  g.fillStyle = TEXTO;
  g.font = `700 200px ${FONTE}`;
  g.letterSpacing = "-8px";
  const kmTxt = km(t.distance_m);
  g.fillText(kmTxt, x - 6, 1440);
  const larg = g.measureText(kmTxt).width;
  g.letterSpacing = "0px";
  g.font = `700 64px ${FONTE}`;
  g.fillText("km", x + larg + 18, 1440);

  // tempo e ritmo
  const col = (rot, val, cx) => {
    g.fillStyle = TEXTO;
    g.font = `700 72px ${FONTE}`;
    g.fillText(val, cx, 1580);
    g.fillStyle = TEXTO_2;
    g.font = `600 34px ${FONTE}`;
    g.fillText(rot, cx, 1630);
  };
  col("tempo", duracao(t.duration_s), x);
  col("ritmo /km", t.avg_pace_s_per_km ? ritmo(t.avg_pace_s_per_km) : "—", W / 2 + 20);

  return new Promise((ok, erro) => cv.toBlob((b) => (b ? ok(b) : erro(new Error("canvas vazio"))), "image/png"));
}

function cortar(g, txt, max) {
  if (g.measureText(txt).width <= max) return txt;
  let t = txt;
  while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

// Compartilha a imagem (folha de compartilhamento do iOS) ou, sem suporte, baixa o arquivo
export async function compartilharImagem(blob, nome, titulo) {
  const arquivo = new File([blob], nome, { type: "image/png" });
  if (navigator.canShare?.({ files: [arquivo] })) {
    await navigator.share({ files: [arquivo], title: titulo });
    return "compartilhado";
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "baixado";
}
