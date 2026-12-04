/**
 * Motor de alertas por proximidad. Puro y determinista: recibe la posición, los incidentes, los ajustes y su
 * propia memoria, y devuelve las alertas a emitir y la nueva memoria. Lo usan tanto la pantalla del mapa como
 * la tarea de ubicación en segundo plano.
 *
 * Reglas:
 *  - Umbrales progresivos según la distancia configurada (p. ej. 3 km → 3, 2 y 1 km).
 *  - Cada umbral se anuncia una sola vez por incidente; no se repite al oscilar el GPS.
 *  - Si el conductor está en movimiento, solo se alerta lo que está ADELANTE (±70° del rumbo).
 *  - Se usa la distancia por carretera cuando el servidor la tiene (Google Routes) y es reciente; así un
 *    incidente a 300 m en línea recta pero en otra vía (p. ej. 4 km por carretera) no dispara alertas.
 *  - Al pasar el punto, la alerta se marca como "pasada" y no se repite.
 *  - Si te alejas sin pasar (tomaste otra vía), la memoria se reinicia tras un enfriamiento.
 */
import { angleDiff, bearing, haversine, LatLon, normRoad } from "./geo";
import { Category, CATEGORY_LABEL, Incident } from "./types";

export const PRESET_RADII = [500, 1000, 2000, 3000, 5000];
const LIVE = new Set(["activo", "confirmado", "posiblemente_activo"]);

export interface AlertSettings {
  enabled: boolean;
  radiusM: number;
  categories: Record<Category, boolean>;
  minConfidence: number;
  aheadAngleDeg: number;
  cooldownMin: number;
  voice: boolean;
  sound: boolean;
  vibration: boolean;
  push: boolean;
}

export const DEFAULT_SETTINGS: AlertSettings = {
  enabled: true,
  radiusM: 3000,
  categories: { operativo: true, accidente: true, congestion: true, cierre: true, obra: true, vehiculo_detenido: true, peligro: true, otro: true },
  minConfidence: 0.3,
  aheadAngleDeg: 70,
  cooldownMin: 20,
  voice: true,
  sound: true,
  vibration: true,
  push: true,
};

export interface Fix extends LatLon {
  heading?: number | null; // grados, del GPS (course over ground)
  speed?: number | null; // m/s
  accuracy?: number | null;
  timestamp: number; // ms
  road?: string | null; // vía actual (geocodificación inversa), opcional
}

export interface RouteDistance {
  meters: number;
  fetchedAt: number;
  from: LatLon;
}

export interface IncidentMemory {
  lastThreshold: number | null; // menor umbral ya anunciado
  minDistance: number;
  passed: boolean;
  lastAlertAt: number | null;
  leftAt: number | null;
}

export type Memory = Record<string, IncidentMemory>;

export interface AlertEvent {
  incidentId: string;
  threshold: number;
  distanceM: number;
  byRoad: boolean;
  stage: "first" | "middle" | "final";
  title: string;
  body: string;
  speech: string;
  sameRoad: boolean;
}

/** Umbrales descendentes para un radio. 3000 → [3000, 2000, 1000]; 500 → [500]; 1500 → [1500, 1000, 500]. */
export function thresholdsFor(radiusM: number): number[] {
  const steps = [5000, 3000, 2000, 1000];
  const out = [radiusM, ...steps.filter((s) => s < radiusM)];
  if (radiusM <= 1500 && radiusM > 500) out.push(500);
  return Array.from(new Set(out)).sort((a, b) => b - a);
}

export function formatDistance(m: number): string {
  if (m >= 1000) {
    const km = Math.round(m / 100) / 10;
    const txt = Number.isInteger(km) ? String(km) : km.toFixed(1).replace(".", ",");
    return `${txt} ${km === 1 ? "kilómetro" : "kilómetros"}`;
  }
  return `${Math.max(50, Math.round(m / 50) * 50)} metros`;
}

function phrase(stage: AlertEvent["stage"], label: string, dist: string): string {
  if (stage === "first") return `Atención, ${label.toLowerCase()} a ${dist}`;
  if (stage === "middle") return `Continúa atento, ${label.toLowerCase()} a ${dist}`;
  return `${label} próximo, a ${dist}`;
}

const ROUTE_MAX_AGE_MS = 90_000;
const ROUTE_MAX_DRIFT_M = 250;
const PASS_MARGIN_M = 150;

export function effectiveDistance(fix: Fix, inc: Incident, routes: Record<string, RouteDistance>): { d: number; byRoad: boolean } {
  const straight = haversine(fix, { lat: inc.lat!, lon: inc.lon! });
  const r = routes[inc.id];
  if (r && fix.timestamp - r.fetchedAt < ROUTE_MAX_AGE_MS) {
    const drift = haversine(fix, r.from);
    if (drift < ROUTE_MAX_DRIFT_M) {
      // La distancia por carretera nunca es menor que la recta; se descuenta lo recorrido desde la consulta.
      return { d: Math.max(straight, r.meters - drift), byRoad: true };
    }
  }
  return { d: straight, byRoad: false };
}

export function isAhead(fix: Fix, inc: Incident, aheadAngleDeg: number): boolean {
  const moving = (fix.speed ?? 0) > 2.5 && fix.heading != null && fix.heading >= 0;
  if (!moving) return true; // detenido o sin rumbo: no se puede saber, se avisa
  const b = bearing(fix, { lat: inc.lat!, lon: inc.lon! });
  return angleDiff(b, fix.heading!) <= aheadAngleDeg;
}

/** Candidatos a consultar distancia por carretera: cercanos en línea recta y adelante. */
export function routeCandidates(fix: Fix, incidents: Incident[], s: AlertSettings, max = 5): Incident[] {
  return incidents
    .filter((i) => i.lat != null && i.lon != null && LIVE.has(i.status) && s.categories[i.category])
    .map((i) => ({ i, d: haversine(fix, { lat: i.lat!, lon: i.lon! }) }))
    .filter(({ i, d }) => d <= s.radiusM * 1.1 && isAhead(fix, i, s.aheadAngleDeg))
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
    .map(({ i }) => i);
}

export function evaluate(
  fix: Fix,
  incidents: Incident[],
  settings: AlertSettings,
  memory: Memory,
  routes: Record<string, RouteDistance> = {},
): { alerts: AlertEvent[]; memory: Memory } {
  const next: Memory = { ...memory };
  const alerts: AlertEvent[] = [];
  const thresholds = thresholdsFor(settings.radiusM);
  const now = fix.timestamp;
  const seen = new Set<string>();

  for (const inc of incidents) {
    if (inc.lat == null || inc.lon == null) continue; // ubicación incierta: nunca alerta por proximidad
    seen.add(inc.id);
    const m: IncidentMemory = next[inc.id] ? { ...next[inc.id] } : { lastThreshold: null, minDistance: Infinity, passed: false, lastAlertAt: null, leftAt: null };
    const { d, byRoad } = effectiveDistance(fix, inc, routes);

    // Detección de "ya pasé": estuve cerca y ahora me alejo
    if (m.minDistance <= PASS_MARGIN_M * 2 && d > m.minDistance + PASS_MARGIN_M) m.passed = true;
    m.minDistance = Math.min(m.minDistance, d);

    // Me alejé sin pasar: tras el enfriamiento se permite volver a avisar
    if (!m.passed && m.lastThreshold != null && d > settings.radiusM * 1.5) {
      m.leftAt = m.leftAt ?? now;
      if (now - m.leftAt > settings.cooldownMin * 60_000) {
        m.lastThreshold = null;
        m.minDistance = d;
        m.leftAt = null;
      }
    } else if (d <= settings.radiusM) {
      m.leftAt = null;
    }

    next[inc.id] = m;
    if (!settings.enabled || m.passed) continue;
    if (!LIVE.has(inc.status) || !settings.categories[inc.category] || inc.confidence < settings.minConfidence) continue;
    if (!isAhead(fix, inc, settings.aheadAngleDeg)) continue;

    const crossed = thresholds.filter((t) => d <= t && (m.lastThreshold == null || t < m.lastThreshold));
    if (!crossed.length) continue;
    const t = Math.min(...crossed);
    const idx = thresholds.indexOf(t);
    const stage: AlertEvent["stage"] = idx === thresholds.length - 1 ? (thresholds.length === 1 ? "first" : "final") : m.lastThreshold == null ? "first" : "middle";
    const label = CATEGORY_LABEL[inc.category];
    const dist = formatDistance(m.lastThreshold == null && d < t * 0.9 ? d : t);
    const where = inc.road || inc.reference || inc.location_text || "";
    const sameRoad = !!fix.road && !!inc.road && normRoad(fix.road) === normRoad(inc.road);
    const extra = inc.status === "posiblemente_activo" ? ", posiblemente activo" : "";
    const speech = phrase(stage, label, dist) + (where ? `, en ${where}` : "") + extra;
    alerts.push({
      incidentId: inc.id,
      threshold: t,
      distanceM: Math.round(d),
      byRoad,
      stage,
      title: `${label} a ${formatDistance(d)}`,
      body: [where, sameRoad ? "En tu vía" : null, `${Math.round(inc.confidence * 100)}% confianza`, inc.source_count > 1 ? `${inc.source_count} fuentes` : null]
        .filter(Boolean)
        .join(" · "),
      speech,
      sameRoad,
    });
    m.lastThreshold = t;
    m.lastAlertAt = now;
  }

  // Limpia memoria de incidentes que ya no existen
  for (const id of Object.keys(next)) if (!seen.has(id)) delete next[id];
  // Primero lo más cercano
  alerts.sort((a, b) => a.distanceM - b.distanceM);
  return { alerts, memory: next };
}
