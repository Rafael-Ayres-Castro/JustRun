// Login. No modo local não existe login; no modo supabase usa o supabase-js, com e-mail e senha.

// Versão fixa: o arquivo no jsDelivr é imutável, e o service worker o guarda para abrir sem internet
const SUPABASE_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm";

export async function createAuth(cfg) {
  if (cfg.mode === "local") {
    return {
      mode: "local",
      async getToken() { return null; },
      async getSession() { return { local: true }; },
      onChange() {},
      async signOut() {},
    };
  }

  const { createClient, isAuthRetryableFetchError } = await import(SUPABASE_JS);
  const sb = createClient(cfg.supabase_url, cfg.supabase_anon_key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce" },
  });

  return {
    mode: "supabase",
    async getSession() {
      const { data, error } = await sb.auth.getSession();
      if (data.session) return data.session;
      // Sem internet o token vencido não renova, mas a sessão continua guardada: entra assim
      // mesmo, e as telas mostram os dados que o service worker guardou
      if (error && isAuthRetryableFetchError(error)) return { offline: true };
      return null;
    },
    async getToken() {
      const { data } = await sb.auth.getSession();
      return data.session?.access_token ?? null;
    },
    onChange(fn) {
      sb.auth.onAuthStateChange((event, session) => fn(event, session));
    },
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    },
    // Devolve a sessão; nulo quando o projeto exige confirmar o e-mail antes
    async signUp(email, password) {
      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: location.origin + location.pathname },
      });
      if (error) throw error;
      return data.session;
    },
    async signOut() {
      await sb.auth.signOut();
    },
  };
}
