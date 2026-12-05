import { API_BASE } from "./config.js";

let tokenSource = async () => null;
let onUnauthorized = () => {};

export function configureApi({ getToken, unauthorized }) {
  tokenSource = getToken;
  onUnauthorized = unauthorized;
}

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// "Hoje" e "semana" dependem do fuso: o backend calcula no fuso do aparelho
const FUSO = Intl.DateTimeFormat().resolvedOptions().timeZone;

// Datas com hora chegam em ISO 8601 com fuso e viram Date. Datas de calendário
// ("2026-11-30") continuam texto: use dataLocal() de util.js.
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const reviver = (_k, v) => (typeof v === "string" && ISO.test(v) ? new Date(v) : v);

// `signal`: cancela o pedido quando a tela muda (o roteador aborta a tela anterior)
export async function api(path, { method = "GET", body, headers = {}, signal } = {}) {
  const token = await tokenSource();
  const h = { Accept: "application/json", "X-Timezone": FUSO, ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined && !(body instanceof FormData)) {
    h["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(API_BASE + path, { method, headers: h, body, signal });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ApiError(0, "Sem conexão com o servidor");
  }
  if (res.status === 401) {
    onUnauthorized();
    throw new ApiError(401, "Sessão expirada");
  }
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    try {
      const d = (await res.json()).detail;
      // 422 do FastAPI: lista de erros por campo; mostra o primeiro
      msg = Array.isArray(d) ? (d[0]?.msg ?? msg).replace(/^Value error, /, "") : d ?? msg;
    } catch {}
    throw new ApiError(res.status, typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  if (res.status === 204) return null;
  return JSON.parse(await res.text(), reviver);
}

// Antes do login: não manda token nem trata 401
export async function getPublicConfig() {
  const res = await fetch(API_BASE + "/api/config", { headers: { Accept: "application/json" } });
  if (!res.ok) throw new ApiError(res.status, "API indisponível");
  return res.json();
}
