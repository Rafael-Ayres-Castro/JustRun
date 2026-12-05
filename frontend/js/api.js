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

export async function api(path, { method = "GET", body, headers = {} } = {}) {
  const token = await tokenSource();
  const h = { Accept: "application/json", ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined && !(body instanceof FormData)) {
    h["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }
  const res = await fetch(API_BASE + path, { method, headers: h, body });
  if (res.status === 401) {
    onUnauthorized();
    throw new ApiError(401, "Sessão expirada");
  }
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    try { msg = (await res.json()).detail ?? msg; } catch {}
    throw new ApiError(res.status, typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return res.status === 204 ? null : res.json();
}

// Antes do login: não manda token nem trata 401
export async function getPublicConfig() {
  const res = await fetch(API_BASE + "/api/config", { headers: { Accept: "application/json" } });
  if (!res.ok) throw new ApiError(res.status, "API indisponível");
  return res.json();
}
