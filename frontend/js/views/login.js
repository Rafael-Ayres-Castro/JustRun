import { icons } from "../icons.js";
import { esc } from "../util.js";

// Tela de entrada (só no modo supabase). Passo 1: e-mail. Passo 2: código de 6 dígitos.
export function renderLogin(root, auth) {
  let email = "";

  const passoEmail = (erro = "") => {
    root.innerHTML = `
      <main class="auth">
        <div class="auth-brand rise">
          <span class="app-mark">${icons.play({ size: 26 })}</span>
          <h1>JustRun</h1>
          <p>Seus treinos, anotações e evolução rumo à meta.</p>
        </div>
        <form class="rise" style="animation-delay:60ms" novalidate>
          <label class="field">E-mail
            <input name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off"
              spellcheck="false" required value="${esc(email)}" placeholder="voce@exemplo.com">
          </label>
          ${erro ? `<p class="form-error" role="alert">${esc(erro)}</p>` : ""}
          <button class="btn press" type="submit">Receber código de acesso</button>
          <p class="muted" style="font-size:13px">Enviamos um código de 6 dígitos e um link para o seu e-mail. Sem senha.</p>
        </form>
      </main>`;
    const form = root.querySelector("form");
    const input = form.email;
    if (!email) input.focus();
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      email = input.value.trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) return passoEmail("Digite um e-mail válido.");
      const btn = form.querySelector("button");
      btn.disabled = true;
      btn.textContent = "Enviando…";
      try {
        await auth.sendCode(email);
        passoCodigo();
      } catch (err) {
        passoEmail(err?.status === 429
          ? "Muitas tentativas. Espere um minuto e tente de novo."
          : "Não foi possível enviar o código. Tente de novo.");
      }
    });
  };

  const passoCodigo = (erro = "") => {
    root.innerHTML = `
      <main class="auth">
        <div class="auth-brand">
          <span class="app-mark">${icons.play({ size: 26 })}</span>
          <h1>Confira seu e-mail</h1>
          <p>Mandamos um código para <b style="color:var(--text)">${esc(email)}</b>.</p>
        </div>
        <form novalidate>
          <label class="field">Código
            <input class="code-input" name="code" inputmode="numeric" autocomplete="one-time-code"
              pattern="[0-9]*" maxlength="10" required>
          </label>
          ${erro ? `<p class="form-error" role="alert">${esc(erro)}</p>` : ""}
          <button class="btn press" type="submit">Entrar</button>
          <button class="btn-link press" type="button" data-voltar>Usar outro e-mail</button>
        </form>
      </main>`;
    const form = root.querySelector("form");
    form.code.focus();
    form.querySelector("[data-voltar]").addEventListener("click", () => passoEmail());
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = form.code.value.replace(/\D/g, "");
      if (code.length < 6) return passoCodigo("O código tem 6 dígitos.");
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      btn.textContent = "Entrando…";
      try {
        await auth.verifyCode(email, code);
        // onAuthStateChange (em app.js) leva para o app
      } catch {
        passoCodigo("Código inválido ou expirado. Confira ou peça outro.");
      }
    });
  };

  passoEmail();
}
