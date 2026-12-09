// Anotar (#/anotar/:id): tipo, esforço, sensações, tênis, notas, sono e peso.
// Em #/anotar/novo também lança um treino manual (data, distância e tempo); em
// #/anotar/novo/:planejado, um treino do plano feito sem Garmin (já preenchido e vinculado).
import { ApiError, api } from "../api.js";
import { SENTIMENTOS, TIPOS } from "../dominio.js";
import { toast } from "../ui.js";
import { DIAS, diaMes, duracao, esc, hora, inicioDoDia, km, lerDuracao, lerNumero, mesmoDia, num, ritmo, somaDias } from "../util.js";
import { naoEncontrado } from "./partes.js";

const RAMPA = ["#E4ECFE", "#D6E3FD", "#C7D9FC", "#AFC8FA", "#93B4F5", "#7FA6F5", "#3B76F0", "#2563EB", "#1D4ED8", "#1E3A8A"];
const ESFORCO = ["Muito leve", "Muito leve", "Leve", "Leve", "Moderado", "Moderado", "Duro", "Duro", "Muito duro", "Máximo"];

export async function anotar(root, ctx, [id, planejadoId]) {
  let d;
  try {
    const q = id === "novo" && planejadoId ? `?planejado=${encodeURIComponent(planejadoId)}` : "";
    d = await api(`/api/telas/anotar/${encodeURIComponent(id)}${q}`, { signal: ctx.signal });
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
    root.innerHTML = naoEncontrado("Esse treino não existe ou foi apagado.");
    return;
  }
  const novo = id === "novo";
  const n = d.note ?? {};
  const plan = novo ? d.planejado : null;
  const tipoOriginal = d.run?.run_type ?? plan?.run_type ?? "recovery";
  let tipo = tipoOriginal;
  let esforco = n.effort ?? 6;
  const sentimentos = new Set(n.feel_tags ?? []);
  const tenisPadrao = n.shoe_id ?? d.tenis_sugerido;
  const voltar = () => ctx.voltar(novo ? "#/treinos" : `#/treino/${id}`);

  root.innerHTML = `
    <main class="screen form-screen">
      <form class="stack" style="gap:14px" novalidate>
        <header class="form-header">
          <button type="button" class="hdr-btn press" data-cancelar>Cancelar</button>
          <h1 class="hdr-title">${novo ? "Treino manual" : "Anotar treino"}</h1>
          <button type="submit" class="hdr-btn primary press">Salvar</button>
        </header>

        ${plan ? `<p class="muted" style="margin:0 4px;font-size:14px">Treino do plano: <b style="color:var(--text)">${esc(plan.title)}</b>. Ao salvar, ele fica marcado como feito.</p>` : ""}
        ${novo ? camposManuais(plan) : resumo(d.run)}

        <section class="card" aria-labelledby="t-tipo">
          <h2 id="t-tipo">Tipo de treino</h2>
          <div class="chips" role="group" aria-labelledby="t-tipo" data-tipos>
            ${Object.entries(TIPOS).map(([v, t]) => `<button type="button" class="chip press" data-v="${v}" aria-pressed="${v === tipo}">${t}</button>`).join("")}
          </div>
        </section>

        <section class="card" aria-labelledby="t-esforco">
          <div class="row-between" style="align-items:baseline">
            <h2 id="t-esforco">Esforço percebido</h2>
            <span class="muted" style="font-size:14px;font-weight:600" aria-hidden="true"><b class="num" style="color:var(--text);font-size:18px" data-rpe-n>${esforco}</b>/10 · <span data-rpe-t>${ESFORCO[esforco - 1]}</span></span>
          </div>
          <div class="rpe" role="slider" tabindex="0" aria-labelledby="t-esforco" aria-valuemin="1" aria-valuemax="10"
            aria-valuenow="${esforco}" aria-valuetext="${esforco} de 10, ${ESFORCO[esforco - 1]}">
            ${RAMPA.map((c, i) => `<span class="rpe-bar" style="height:${20 + i * 5.5}px;--c:${c}"${i < esforco ? " data-on" : ""}></span>`).join("")}
          </div>
          <div class="row-between muted" style="font-size:12px" aria-hidden="true"><span>Muito leve</span><span>Moderado</span><span>Máximo</span></div>
        </section>

        <section class="card" aria-labelledby="t-sent">
          <h2 id="t-sent">Como você se sentiu?</h2>
          <div class="chips" role="group" aria-labelledby="t-sent" data-sentimentos>
            ${[...new Set([...SENTIMENTOS, ...sentimentos])].map((s) => `<button type="button" class="chip press" aria-pressed="${sentimentos.has(s)}">${esc(s)}</button>`).join("")}
          </div>
        </section>

        <section class="card" style="gap:16px">
          <label class="field-lg"><span>Tênis</span>
            <select name="tenis">
              <option value="">Sem tênis</option>
              ${d.shoes.map((s) => `<option value="${esc(s.id)}"${s.id === tenisPadrao ? " selected" : ""}>${esc(s.name)} · ${Math.round(s.km)} km</option>`).join("")}
            </select>
          </label>
          <label class="field-lg"><span>Notas</span>
            <textarea name="notas" rows="4" placeholder="Como foi? Dores, clima, alimentação, o que ajustar…">${esc(n.notes ?? "")}</textarea>
          </label>
          <div class="grid-2" style="gap:10px">
            <label class="field">Sono (h)<input name="sono" inputmode="decimal" value="${n.sleep_hours != null ? num(n.sleep_hours, n.sleep_hours % 1 ? 1 : 0) : novo ? "" : "7"}" autocomplete="off"></label>
            <label class="field">Peso (kg)<input name="peso" inputmode="decimal" placeholder="opcional" value="${n.weight_kg != null ? num(n.weight_kg) : ""}" autocomplete="off"></label>
          </div>
        </section>

        <p class="form-error" role="alert" data-erro hidden></p>
        <button class="btn btn-lg press" type="submit">${novo ? "Salvar treino" : "Salvar anotação"}</button>
      </form>
    </main>`;

  const form = root.querySelector("form");
  form.querySelector("[data-cancelar]").addEventListener("click", voltar);

  // Tipo: escolha única
  const tipos = form.querySelector("[data-tipos]");
  tipos.addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b) return;
    tipo = b.dataset.v;
    for (const c of tipos.children) c.setAttribute("aria-pressed", String(c === b));
  });

  // Sensações: várias
  form.querySelector("[data-sentimentos]").addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b) return;
    const s = b.textContent;
    if (sentimentos.has(s)) sentimentos.delete(s); else sentimentos.add(s);
    b.setAttribute("aria-pressed", String(sentimentos.has(s)));
  });

  ligarEsforco(form.querySelector(".rpe"), (v) => {
    esforco = v;
    form.querySelector("[data-rpe-n]").textContent = v;
    form.querySelector("[data-rpe-t]").textContent = ESFORCO[v - 1];
  });

  const erro = form.querySelector("[data-erro]");
  const falhar = (msg, campo) => {
    erro.textContent = msg;
    erro.hidden = false;
    form.querySelectorAll("[aria-invalid]").forEach((x) => x.removeAttribute("aria-invalid"));
    if (campo) {
      const el = form.elements[campo];
      el.setAttribute("aria-invalid", "true");
      el.focus();
    }
  };

  let salvando = false;
  let criado = null; // treino manual já gravado: se a anotação falhar, tentar de novo não duplica
  const botaoGrande = form.querySelector(".btn-lg");
  const ocupado = (sim) => {
    salvando = sim;
    form.querySelectorAll("button[type=submit]").forEach((b) => { b.disabled = sim; });
    botaoGrande.textContent = sim ? "Salvando…" : novo ? "Salvar treino" : "Salvar anotação";
  };

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (salvando) return;
    erro.hidden = true;
    const f = form.elements;
    const sono = lerNumero(f.sono.value);
    const peso = lerNumero(f.peso.value);
    if (f.sono.value.trim() && (sono == null || sono < 0 || sono > 24)) return falhar("Sono deve ficar entre 0 e 24 horas.", "sono");
    if (f.peso.value.trim() && (peso == null || peso < 20 || peso > 300)) return falhar("Peso deve ficar entre 20 e 300 kg.", "peso");

    let manual = null;
    if (novo && !criado) {
      const dist = lerNumero(f.distancia.value);
      const seg = lerDuracao(f.tempo.value);
      const fc = lerNumero(f.fc.value);
      const [a, m, dia] = f.data.value.split("-").map(Number);
      const [h, mi] = (f.hora.value || "06:00").split(":").map(Number);
      const inicio = new Date(a, m - 1, dia, h, mi);
      if (!f.data.value || Number.isNaN(+inicio)) return falhar("Escolha a data do treino.", "data");
      if (inicio > new Date()) return falhar("A data não pode estar no futuro.", "data");
      if (dist == null || dist <= 0 || dist > 300) return falhar("Informe a distância em km, como 8,2.", "distancia");
      if (seg == null) return falhar("Informe o tempo como 45:30 ou 1:02:47.", "tempo");
      if (seg / dist < 120 || seg / dist > 1200) return falhar("Distância e tempo não batem: confira os dois.", "tempo");
      if (f.fc.value.trim() && (fc == null || fc < 20 || fc > 250)) return falhar("FC média deve ficar entre 20 e 250 bpm.", "fc");
      manual = {
        started_at: inicio.toISOString(), distance_m: Math.round(dist * 1000), duration_s: seg,
        avg_hr: fc ? Math.round(fc) : null, title: f.titulo.value.trim() || null, run_type: tipo,
        planned_workout_id: plan?.id ?? null,
      };
    }

    ocupado(true);
    try {
      let runId = novo ? criado : id;
      if (manual) {
        criado = (await api("/api/runs", { method: "POST", body: manual })).id;
        runId = criado;
      } else if (tipo !== tipoOriginal || (novo && criado)) {
        await api(`/api/runs/${runId}`, { method: "PATCH", body: { run_type: tipo } });
      }
      await api(`/api/runs/${runId}/note`, {
        method: "PUT",
        body: {
          effort: esforco, feel_tags: [...sentimentos], notes: f.notas.value.trim() || null,
          sleep_hours: sono, weight_kg: peso, temperature_c: n.temperature_c ?? null, shoe_id: f.tenis.value || null,
        },
      });
      // Veio do detalhe deste treino: volta para ele. Senão, troca o formulário pelo detalhe
      // no histórico, para "voltar" no detalhe não reabrir a anotação.
      if (ctx.anterior === `#/treino/${runId}`) history.back();
      else ctx.trocar(`#/treino/${runId}`);
      toast(novo ? "Treino salvo." : "Anotação salva.");
    } catch (e) {
      ocupado(false);
      const msg = e instanceof ApiError && e.status === 422 ? `Confira os dados: ${e.message}.` : "Não foi possível salvar. Tente de novo.";
      falhar(criado ? `O treino foi salvo, mas a anotação não. ${msg}` : msg);
    }
  });
}

function rotuloDia(d) {
  if (mesmoDia(d, new Date())) return "Hoje";
  if (mesmoDia(d, somaDias(new Date(), -1))) return "Ontem";
  return `${DIAS[d.getDay()]}, ${diaMes(d)}`;
}

function resumo(r) {
  const onde = [rotuloDia(r.started_at), hora(r.started_at), r.local].filter(Boolean).join(" · ");
  return `
    <section class="summary-card" aria-label="Treino">
      <div class="stack" style="gap:2px"><span class="muted" style="font-size:13px">${esc(onde)}</span>
        <span style="font-size:20px;font-weight:700;letter-spacing:-0.02em">${km(r.distance_m)} km</span></div>
      <div class="row" style="gap:18px;text-align:right">
        <div class="stack"><span class="num" style="font-size:17px;font-weight:700">${duracao(r.duration_s)}</span><span class="muted" style="font-size:12px">tempo</span></div>
        <div class="stack"><span class="num" style="font-size:17px;font-weight:700">${ritmo(r.avg_pace_s_per_km)}</span><span class="muted" style="font-size:12px">/km</span></div>
      </div>
    </section>`;
}

function camposManuais(plan) {
  const hoje = inicioDoDia();
  const isoDe = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  const iso = isoDe(hoje);
  // Treino do plano: o dia dele (se já passou), a distância e o nome
  const dia = plan && plan.scheduled_for <= new Date() ? isoDe(plan.scheduled_for) : iso;
  const distPlano = plan?.target_distance_m ? num(plan.target_distance_m / 1000, plan.target_distance_m % 1000 ? 1 : 0) : "";
  return `
    <section class="card" aria-labelledby="t-manual">
      <h2 id="t-manual">Treino</h2>
      <div class="grid-2" style="gap:10px">
        <label class="field">Data<input name="data" type="date" value="${dia}" max="${iso}" required></label>
        <label class="field">Hora<input name="hora" type="time" value="06:00"></label>
        <label class="field">Distância (km)<input name="distancia" inputmode="decimal" placeholder="8,2" value="${distPlano}" autocomplete="off" required></label>
        <label class="field">Tempo<input name="tempo" inputmode="numeric" placeholder="45:30" autocomplete="off" required></label>
        <label class="field">Título<input name="titulo" placeholder="opcional" value="${esc(plan?.title ?? "")}" autocomplete="off"></label>
        <label class="field">FC média<input name="fc" inputmode="numeric" placeholder="opcional" autocomplete="off"></label>
      </div>
    </section>`;
}

// A escala inteira é um slider: tocar ou arrastar por cima escolhe o valor (alvo de toque
// do tamanho da escala, não de cada barrinha) e as setas do teclado ajustam.
function ligarEsforco(el, aoMudar) {
  const barras = [...el.children];
  let valor = Number(el.getAttribute("aria-valuenow"));
  const definir = (v) => {
    v = Math.min(10, Math.max(1, v));
    if (v === valor) return;
    valor = v;
    barras.forEach((b, i) => b.toggleAttribute("data-on", i < v));
    el.setAttribute("aria-valuenow", v);
    el.setAttribute("aria-valuetext", `${v} de 10, ${ESFORCO[v - 1]}`);
    aoMudar(v);
  };
  const peloX = (x) => {
    const r = el.getBoundingClientRect();
    definir(Math.floor(((x - r.left) / r.width) * 10) + 1);
  };
  let ativo = null;
  el.addEventListener("pointerdown", (e) => {
    ativo = e.pointerId;
    el.setPointerCapture(e.pointerId);
    peloX(e.clientX);
  });
  el.addEventListener("pointermove", (e) => { if (e.pointerId === ativo) peloX(e.clientX); });
  const soltar = (e) => { if (e.pointerId === ativo) ativo = null; };
  el.addEventListener("pointerup", soltar);
  el.addEventListener("pointercancel", soltar);
  el.addEventListener("keydown", (e) => {
    const passo = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (passo) definir(valor + passo);
    else if (e.key === "Home") definir(1);
    else if (e.key === "End") definir(10);
    else return;
    e.preventDefault();
  });
}
