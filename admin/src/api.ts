const BUILD_API_URL: string = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

/** Servidor de la API: el de compilación o el que se configure en la pantalla de inicio de sesión. */
export function getApiUrl(): string {
  return (localStorage.getItem("aa.apiUrl") || BUILD_API_URL).replace(/\/+$/, "");
}
export function setApiUrl(url: string) {
  if (url.trim()) localStorage.setItem("aa.apiUrl", url.trim());
  else localStorage.removeItem("aa.apiUrl");
}

export function getToken() {
  return sessionStorage.getItem("aa.admin.token");
}
export function setToken(t: string | null) {
  if (t) sessionStorage.setItem("aa.admin.token", t);
  else sessionStorage.removeItem("aa.admin.token");
}

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(init.headers as Record<string, string>) };
  const t = getToken();
  if (t) headers.Authorization = `Bearer ${t}`;
  const r = await fetch(getApiUrl() + path, { ...init, headers });
  if (r.status === 401) {
    setToken(null);
    location.hash = "#/login";
  }
  if (r.status === 204) return undefined as T;
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof body.detail === "string" ? body.detail : `Error ${r.status}`);
  return body as T;
}

export type Category = "operativo" | "accidente" | "congestion" | "cierre" | "obra" | "vehiculo_detenido" | "peligro" | "otro";
export const CATEGORIES: Record<Category, string> = {
  operativo: "Operativo de tránsito", accidente: "Accidente", congestion: "Tráfico pesado", cierre: "Cierre vial",
  obra: "Obra", vehiculo_detenido: "Vehículo detenido", peligro: "Peligro", otro: "Otro",
};
export const CAT_COLOR: Record<Category, string> = {
  operativo: "#3BA7FF", accidente: "#FF4D4F", congestion: "#FF8A00", cierre: "#C643FC", obra: "#FFC93C",
  vehiculo_detenido: "#9AA5B1", peligro: "#FF6B6B", otro: "#7ED6A5",
};
export const STATUS: Record<string, string> = {
  pendiente_revision: "Ubicación incierta", activo: "Activo", confirmado: "Confirmado",
  posiblemente_activo: "Posiblemente activo", vencido: "Vencido", rechazado: "Rechazado",
};

export interface Incident {
  id: string; category: Category; status: string; lat: number | null; lon: number | null; precision: string;
  location_text: string | null; reference: string | null; road: string | null; address: string | null;
  description: string | null; confidence: number; source_count: number; report_count: number;
  confirmations: number; negations: number; occurred_at: string; created_at: string; updated_at: string;
  last_confirmed_at: string; expires_at: string; origins: string[];
}
export interface Source {
  id: string; name: string; type: string; external_id: string | null; description: string | null; active: boolean;
  reliability: number; created_at: string; last_message_at: string | null; last_error: string | null;
  expected_silence_minutes: number; messages_count: number; reports_count: number; connection_status: string;
  webhook_token: string | null;
}
export interface Message {
  id: string; source_id: string; source_name: string; text: string | null; status: string; received_at: string;
  ai_provider: string | null; ai_output: Record<string, unknown> | null; ai_cost_usd: number; error: string | null;
  flagged_wrong: boolean; report_id: string | null; has_shared_location: boolean;
}
export interface User {
  id: string; email: string; display_name: string; role: string; blocked: boolean; reputation: number;
  created_at: string; last_seen_at: string | null;
}

export const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" }) : "—");

/** Clave de navegador de Google Maps (Maps JavaScript API). Orden: la pegada en Ajustes, la de compilación,
 *  y si no hay, la que entregue el servidor en /geo/config. Nunca se escribe en el código. */
const BUILD_MAPS_KEY: string = import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY ?? "";
export function getLocalMapsKey(): string {
  return localStorage.getItem("aa.mapsKey") || BUILD_MAPS_KEY;
}
export function setLocalMapsKey(k: string) {
  if (k.trim()) localStorage.setItem("aa.mapsKey", k.trim());
  else localStorage.removeItem("aa.mapsKey");
}
export function getWsUrl(): string {
  return getApiUrl().replace(/^http/, "ws") + "/ws/incidents";
}
