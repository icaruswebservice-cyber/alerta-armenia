/**
 * Un ciclo de alertas, compartido por la pantalla del mapa (primer plano) y la tarea de ubicación en segundo
 * plano: descarga incidentes cercanos (con caché), consulta distancia por carretera de los candidatos,
 * evalúa el motor y entrega las alertas. La memoria se persiste para no repetir avisos entre ambos modos.
 */
import { api } from "../api/client";
import { FETCH_RADIUS_M } from "../config";
import { getToken, loadCachedIncidents, loadMemory, loadSettings, saveCachedIncidents, saveMemory } from "../store/storage";
import { evaluate, Fix, routeCandidates, RouteDistance } from "./engine";
import { haversine } from "./geo";
import { deliver } from "./notifier";
import { Incident } from "./types";

const REFRESH_MS = 45_000;
const REFRESH_MOVE_M = 2_000;
const routes: Record<string, RouteDistance> = {};
let routeAvailable: boolean | null = null;
let lastRoad: { at: number; lat: number; lon: number; road: string | null } | null = null;

export async function getIncidents(fix: Fix, force = false): Promise<{ items: Incident[]; stale: boolean }> {
  const cached = await loadCachedIncidents();
  const fresh = cached && Date.now() - cached.at < REFRESH_MS && haversine(fix, cached) < REFRESH_MOVE_M;
  if (fresh && !force) return { items: cached!.items, stale: false };
  try {
    const items = await api.incidents(fix.lat, fix.lon, FETCH_RADIUS_M, true);
    await saveCachedIncidents({ at: Date.now(), lat: fix.lat, lon: fix.lon, items });
    return { items, stale: false };
  } catch {
    // Sin red: se usa la última lista conocida (los vencidos los filtra el motor por estado/expiración)
    const items = (cached?.items ?? []).filter((i) => new Date(i.expires_at).getTime() > Date.now());
    return { items, stale: true };
  }
}

async function refreshRoutes(fix: Fix, incidents: Incident[], radiusM: number) {
  if (routeAvailable === false || !(await getToken())) return;
  const settings = await loadSettings();
  for (const inc of routeCandidates(fix, incidents, { ...settings, radiusM }, 3)) {
    const r = routes[inc.id];
    if (r && fix.timestamp - r.fetchedAt < 60_000 && haversine(fix, r.from) < 200) continue;
    try {
      const out = await api.routeDistance(inc.id, fix.lat, fix.lon);
      routeAvailable = out.available;
      if (!out.available) return;
      if (out.distance_m != null) routes[inc.id] = { meters: out.distance_m, fetchedAt: fix.timestamp, from: { lat: fix.lat, lon: fix.lon } };
    } catch {
      return;
    }
  }
}

async function currentRoad(fix: Fix): Promise<string | null> {
  if (lastRoad && fix.timestamp - lastRoad.at < 30_000 && haversine(fix, lastRoad) < 300) return lastRoad.road;
  if (!(await getToken())) return null;
  try {
    const r = await api.reverse(fix.lat, fix.lon);
    lastRoad = { at: fix.timestamp, lat: fix.lat, lon: fix.lon, road: r.road };
    return r.road;
  } catch {
    return lastRoad?.road ?? null;
  }
}

export async function runAlertCycle(fix: Fix, foreground: boolean) {
  const settings = await loadSettings();
  const { items, stale } = await getIncidents(fix);
  if (settings.enabled) {
    await refreshRoutes(fix, items, settings.radiusM);
    fix.road = fix.road ?? (await currentRoad(fix));
  }
  const memory = await loadMemory();
  const { alerts, memory: next } = evaluate(fix, items, settings, memory, routes);
  await saveMemory(next);
  await deliver(alerts, settings, foreground);
  return { incidents: items, alerts, stale, road: fix.road ?? null };
}
