// Tela de entrada (só no modo supabase): e-mail e senha, com "Criar conta" na mesma tela.

const I = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICONE_EMAIL = I('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/>');
const ICONE_SENHA = I('<rect x="5" y="10" width="14" height="10" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>');
const OLHOS = `
  <svg class="olho-aberto" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>
  <svg class="olho-fechado" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>`;

// Ilustração: um percurso da largada à chegada
const ARTE = `
  <svg class="login-arte" viewBox="0 0 240 160">
    <path class="login-rastro" d="M34 128C70 140 112 132 108 104S58 82 76 56s58-4 90-14 28-14 36-8"/>
    <path class="login-rota" pathLength="1" d="M34 128C70 140 112 132 108 104S58 82 76 56s58-4 90-14 28-14 36-8"/>
    <circle class="login-largada" cx="34" cy="128" r="9"/>
    <path class="login-pino" d="M202 34c-9-12-16-20-16-28a16 16 0 0 1 32 0c0 8-7 16-16 28z"/>
    <circle cx="202" cy="6" r="6" fill="#fff"/>
  </svg>`;

const TEXTOS = {
  entrar: {
    titulo: "Entrar", sub: "Que bom te ver! Entre na sua conta", botao: "Entrar", enviando: "Entrando…",
    pergunta: "Não tem conta?", troca: "Criar conta",
  },
  criar: {
    titulo: "Criar conta", sub: "Crie sua conta para guardar seus treinos", botao: "Criar conta",
    enviando: "Criando…", pergunta: "Já tem conta?", troca: "Entrar",
  },
};

function mensagemDeErro(err) {
  const m = String(err?.message ?? "").toLowerCase();
  if (!navigator.onLine || m.includes("fetch") || m.includes("network")) {
    return "Sem conexão. Tente de novo quando estiver online.";
  }
  if (m.includes("invalid login")) return "E-mail ou senha incorretos.";
  if (m.includes("already registered") || m.includes("already been registered")) {
    return "Esse e-mail já tem conta. Entre com ele.";
  }
  if (m.includes("not confirmed")) return "Confirme seu e-mail pelo link que enviamos e depois entre.";
  if (m.includes("signups not allowed") || m.includes("signup is disabled")) {
    return "A criação de contas está desligada.";
  }
  if (m.includes("password")) return "Senha fraca. Use pelo menos 6 caracteres.";
  if (m.includes("sending") && m.includes("email")) return "Não foi possível enviar o e-mail de confirmação.";
  if (err?.status === 429) return "Muitas tentativas. Espere um minuto e tente de novo.";
  if (m.includes("database error")) return "O banco recusou a conta. Confira os gatilhos da tabela auth.users no Supabase.";
  if (m.includes("api key")) return "Chave do Supabase inválida. Confira a SUPABASE_ANON_KEY no Render.";
  // Mostra o motivo original: sem ele não há como saber o que o Supabase recusou
  return `Não deu certo: ${err?.message || "erro desconhecido"}`;
}

const campo = (id, rotulo, icone, atributos, extra = "") => `
  <div class="login-campo" data-campo="${id}">
    <label for="login-${id}">${rotulo}</label>
    <div class="login-input">${icone}<input id="login-${id}" name="${id}" ${atributos}>${extra}</div>
  </div>`;

export function renderLogin(root, auth) {
  let modo = "entrar";

  root.innerHTML = `
    <main class="login">
      <div class="login-hero" aria-hidden="true">
        <div class="login-marca"><img src="icones/app.svg" alt=""><span>JustRun</span></div>
        ${ARTE}
      </div>
      <form class="login-form" novalidate>
        <div class="login-cab">
          <h1></h1>
          <p></p>
        </div>
        ${campo("email", "E-mail", ICONE_EMAIL, `type="email" inputmode="email" autocomplete="email"
          autocapitalize="off" spellcheck="false" placeholder="Seu e-mail" enterkeyhint="next"`)}
        ${campo("senha", "Senha", ICONE_SENHA, 'type="password" enterkeyhint="go"',
          `<button type="button" class="login-olho press" aria-label="Mostrar senha" aria-pressed="false">${OLHOS}</button>`)}
        ${campo("conf", "Confirmar senha", ICONE_SENHA,
          'type="password" autocomplete="new-password" placeholder="Repita a senha" enterkeyhint="go"')}
        <p class="login-aviso" role="alert" hidden></p>
        <button type="submit" class="btn press"></button>
        <p class="login-troca"><span></span> <button type="button" class="press"></button></p>
      </form>
    </main>`;

  const $ = (s) => root.querySelector(s);
  const form = $("form");
  const { email, senha, conf } = form.elements;
  const enviar = $("[type=submit]");
  const aviso = $(".login-aviso");
  const olho = $(".login-olho");

  const avisar = (texto = "", ok = false) => {
    aviso.hidden = !texto;
    aviso.textContent = texto;
    aviso.classList.toggle("ok", ok);
  };

  const limparMarcas = () => {
    for (const i of [email, senha, conf]) i.removeAttribute("aria-invalid");
  };

  const marcar = (input, texto) => {
    avisar(texto);
    input.setAttribute("aria-invalid", "true");
    input.focus();
  };

  const trocarModo = (novo, animar = true) => {
    modo = novo;
    const t = TEXTOS[modo];
    $(".login-cab h1").textContent = t.titulo;
    $(".login-cab p").textContent = t.sub;
    enviar.textContent = t.botao;
    $(".login-troca span").textContent = t.pergunta;
    $(".login-troca button").textContent = t.troca;
    senha.autocomplete = modo === "criar" ? "new-password" : "current-password";
    senha.placeholder = modo === "criar" ? "Mínimo de 6 caracteres" : "Sua senha";
    $('[data-campo="conf"]').hidden = modo !== "criar";
    conf.value = "";
    avisar();
    limparMarcas();
    if (animar && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const el of [$(".login-cab"), $('[data-campo="conf"]')]) {
        if (!el.hidden) {
          el.animate([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }],
            { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
        }
      }
    }
  };

  olho.addEventListener("click", () => {
    const mostrar = olho.getAttribute("aria-pressed") !== "true";
    olho.setAttribute("aria-pressed", String(mostrar));
    olho.setAttribute("aria-label", mostrar ? "Ocultar senha" : "Mostrar senha");
    senha.type = conf.type = mostrar ? "text" : "password";
  });

  $(".login-troca button").addEventListener("click", () => trocarModo(modo === "criar" ? "entrar" : "criar"));

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    limparMarcas();
    const endereco = email.value.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(endereco)) return marcar(email, "Digite um e-mail válido.");
    if (senha.value.length < 6) return marcar(senha, "A senha precisa de pelo menos 6 caracteres.");
    if (modo === "criar" && conf.value !== senha.value) return marcar(conf, "As senhas não são iguais.");

    enviar.disabled = true;
    enviar.textContent = TEXTOS[modo].enviando;
    avisar();
    try {
      if (modo === "criar") {
        const sessao = await auth.signUp(endereco, senha.value);
        if (!sessao) {
          // Projeto com confirmação de e-mail: a conta só entra depois do link
          trocarModo("entrar", false);
          avisar(`Enviamos um link para ${endereco}. Abra o link e depois entre aqui.`, true);
        }
      } else {
        await auth.signIn(endereco, senha.value);
      }
      // Com sessão, o onAuthStateChange (em app.js) leva para o app
    } catch (err) {
      console.warn("Login falhou", err);
      avisar(mensagemDeErro(err));
    } finally {
      enviar.disabled = false;
      enviar.textContent = TEXTOS[modo].botao;
    }
  });

  trocarModo("entrar", false);
}
