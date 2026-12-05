import type { NavRoute } from "../nav/route";
import { Incident } from "../alerts/types";
import { getApiUrl } from "../config";
import { getToken } from "../store/storage";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json", ...(init.headers as Record<string, string>) };
  if (init.body && !(init.body instanceof FormData)) headers["Content-Type"] = "application/json";
  if (auth) {
    const t = await getToken();
    if (t) headers.Authorization = `Bearer ${t}`;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch((await getApiUrl()) + path, { ...init, headers, signal: ctrl.signal });
    if (r.status === 204) return undefined as T;
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      const detail = typeof body.detail === "string" ? body.detail : Array.isArray(body.detail) ? body.detail[0]?.msg : `Error ${r.status}`;
      throw new ApiError(r.status, detail);
    }
    return body as T;
  } finally {
    clearTimeout(timer);
  }
}

export interface User {
  id: string;
  email: string;
  display_name: string;
  role: string;
  reputation: number;
  background_location_consent_at: string | null;
}

export interface NewsItem {
  id: string; title: string; summary: string | null; url: string; source: string; published_at: string;
  analysis: "pendiente" | "en_mapa" | "ubicacion_incierta" | "sin_alerta" | "antigua"; incident_id: string | null;
}

export const api = {
  register: (email: string, password: string, display_name: string) =>
    request<{ access_token: string; user: User }>("/auth/register", { method: "POST", body: JSON.stringify({ email, password, display_name, accept_privacy: true }) }, false),
  login: (email: string, password: string) =>
    request<{ access_token: string; user: User }>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }, false),
  me: () => request<User>("/auth/me"),
  consent: (background_location: boolean) => request<User>("/auth/me/consent", { method: "POST", body: JSON.stringify({ background_location }) }),
  deleteAccount: () => request<void>("/auth/me", { method: "DELETE" }),
  health: () => request<{ ok: boolean }>("/health", {}, false),
  config: () => request<{ city: { name: string; bbox: number[] } | null; route_distance: boolean; geocoder: string | null }>("/geo/config", {}, false),
  incidents: (lat: number, lon: number, radius_m: number, include_uncertain = true) =>
    request<Incident[]>(`/incidents?lat=${lat}&lon=${lon}&radius_m=${radius_m}&include_uncertain=${include_uncertain}`, {}, false),
  incident: (id: string) => request<Incident>(`/incidents/${id}`, {}, false),
  vote: (id: string, kind: "sigue_activo" | "ya_no_esta" | "incorrecto" | "ubicacion_equivocada") =>
    request<Incident>(`/incidents/${id}/vote`, { method: "POST", body: JSON.stringify({ kind }) }),
  routeDistance: (id: string, lat: number, lon: number) =>
    request<{ available: boolean; distance_m?: number | null }>(`/incidents/${id}/route-distance?lat=${lat}&lon=${lon}`),
  reverse: (lat: number, lon: number) => request<{ road: string | null; neighborhood?: string | null }>(`/geo/reverse?lat=${lat}&lon=${lon}`),
  route: (o: { lat: number; lon: number }, d: { lat: number; lon: number }, heading?: number | null) =>
    request<NavRoute>(`/geo/route?o_lat=${o.lat}&o_lon=${o.lon}&d_lat=${d.lat}&d_lon=${d.lon}${heading != null && heading >= 0 ? `&heading=${Math.round(heading)}` : ""}`),
  news: (hours = 24) => request<NewsItem[]>(`/news?hours=${hours}`, {}, false),
  search: (q: string) => request<{ lat: number; lon: number; address: string }[]>(`/geo/search?q=${encodeURIComponent(q)}`),
  report: (body: { category: string; lat: number; lon: number; description?: string; gps_accuracy_m?: number | null }) =>
    request<{ report_id: string; incident: Incident }>("/reports", { method: "POST", body: JSON.stringify(body) }),
  uploadPhoto: (reportId: string, uri: string, mime: string) => {
    const fd = new FormData();
    // React Native acepta { uri, name, type } como archivo
    fd.append("file", { uri, name: "foto.jpg", type: mime } as unknown as Blob);
    return request<void>(`/reports/${reportId}/photo`, { method: "POST", body: fd });
  },
};
