/**
 * Lógica pura de navegación (sin React Native, probada con Jest):
 * seguimiento de la posición sobre la ruta, paso actual, desvío y avisos de voz.
 */
import { haversine, LatLon } from "../alerts/geo";

export interface NavStep {
  instruction: string;
  maneuver: string;
  distance_m: number;
  duration_s: number;
  start: LatLon | null;
  end: LatLon | null;
  polyline: string | null;
}
export interface RouteIncident { id: string; category: string; status: string; location_text: string | null; lat: number; lon: number; along_m: number }
export interface NavRoute {
  available: boolean;
  found?: boolean;
  reason?: string;
  distance_m?: number;
  duration_s?: number;
  duration_no_traffic_s?: number;
  traffic_aware?: boolean;
  summary?: string | null;
  polyline?: string | null;
  steps?: NavStep[];
  incidents_on_route: RouteIncident[];
}

/** Polilínea codificada de Google → puntos. */
export function decodePolyline(encoded: string): LatLon[] {
  const pts: LatLon[] = [];
  let idx = 0, lat = 0, lon = 0;
  while (idx < encoded.length) {
    for (let which = 0; which < 2; which++) {
      let shift = 0, result = 0, b: number;
      do {
        b = encoded.charCodeAt(idx++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += delta; else lon += delta;
    }
    pts.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return pts;
}

/** Proyección de p sobre el segmento a-b (aproximación plana, válida a escala de ciudad). */
function project(p: LatLon, a: LatLon, b: LatLon): { point: LatLon; t: number } {
  const k = Math.cos((p.lat * Math.PI) / 180);
  const ax = a.lon * k, ay = a.lat, bx = b.lon * k, by = b.lat, px = p.lon * k, py = p.lat;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return { point: { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t }, t };
}

export interface Track {
  /** Distancia del usuario a la ruta (m). */
  offRouteM: number;
  /** Metros recorridos sobre la ruta (desde el origen). */
  alongM: number;
  /** Metros que faltan hasta el destino. */
  remainingM: number;
  /** Paso en curso y metros hasta su final (= la próxima maniobra). */
  stepIndex: number;
  toManeuverM: number;
}

/** Prepara la geometría: puntos de la ruta y distancia acumulada, y los límites de cada paso. */
export function prepare(route: NavRoute) {
  const pts = route.polyline ? decodePolyline(route.polyline) : [];
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + haversine(pts[i - 1], pts[i]));
  const steps = route.steps ?? [];
  const stepEnds: number[] = [];
  let acc = 0;
  for (const s of steps) { acc += s.distance_m; stepEnds.push(acc); }
  // Ajusta los finales de paso a la longitud real de la polilínea
  const total = cum[cum.length - 1] || acc || 1;
  const scale = acc > 0 ? total / acc : 1;
  return { pts, cum, total, stepEnds: stepEnds.map((e) => e * scale), steps };
}
export type Prepared = ReturnType<typeof prepare>;

/** Sitúa al usuario en la ruta. lastAlong evita saltar a un tramo anterior que pase cerca (rutas en U). */
export function track(geo: Prepared, here: LatLon, lastAlong = 0): Track {
  let best = { d: Infinity, along: 0 };
  for (let i = 1; i < geo.pts.length; i++) {
    const { point, t } = project(here, geo.pts[i - 1], geo.pts[i]);
    const along = geo.cum[i - 1] + t * (geo.cum[i] - geo.cum[i - 1]);
    const d = haversine(here, point) + (along < lastAlong - 80 ? 200 : 0); // penaliza retroceder
    if (d < best.d) best = { d, along };
  }
  if (!isFinite(best.d)) best = { d: 0, along: 0 };
  let stepIndex = geo.stepEnds.findIndex((e) => e > best.along + 1);
  if (stepIndex < 0) stepIndex = Math.max(0, geo.steps.length - 1);
  const end = geo.stepEnds[stepIndex] ?? geo.total;
  return {
    offRouteM: best.d,
    alongM: best.along,
    remainingM: Math.max(0, geo.total - best.along),
    stepIndex,
    toManeuverM: Math.max(0, end - best.along),
  };
}

/** La próxima maniobra es la instrucción del paso SIGUIENTE (la del actual ya se dio al empezarlo). */
export function nextInstruction(geo: Prepared, t: Track): NavStep | null {
  return geo.steps[t.stepIndex + 1] ?? null;
}

/** Desvío: lejos de la ruta (con margen por precisión del GPS) varias lecturas seguidas. */
export function isOffRoute(offRouteM: number, accuracyM: number | null | undefined): boolean {
  return offRouteM > Math.max(45, Math.min(120, (accuracyM ?? 20) * 1.5));
}

export const ARRIVED_M = 30;

/** Avisos de voz por paso: lejos (≈500 m en vías rápidas / 300 m en ciudad), cerca (≈80 m). */
export function voiceCue(toManeuverM: number, speedMs: number | null | undefined, spoken: Set<string>, stepIndex: number): "lejos" | "cerca" | null {
  const far = (speedMs ?? 0) > 16 ? 600 : 300;
  if (toManeuverM <= 90 && !spoken.has(`${stepIndex}:cerca`)) return "cerca";
  if (toManeuverM <= far && toManeuverM > 150 && !spoken.has(`${stepIndex}:lejos`)) return "lejos";
  return null;
}

export function fmtMeters(m: number): string {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace(".", ",")} km`;
}
export function fmtDuration(s: number): string {
  const min = Math.round(s / 60);
  if (min < 60) return `${Math.max(1, min)} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}
export function speechDistance(m: number): string {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} metros`;
  const km = Math.round(m / 100) / 10;
  return km === 1 ? "1 kilómetro" : `${String(km).replace(".", ",")} kilómetros`;
}

/** Flecha simple para la maniobra (de Routes API: TURN_LEFT, TURN_SLIGHT_RIGHT, ROUNDABOUT_LEFT, …). */
export function maneuverGlyph(m: string): string {
  if (m.includes("ROUNDABOUT")) return "⟳";
  if (m.includes("UTURN")) return "↶";
  if (m.includes("SLIGHT_LEFT") || m.includes("FORK_LEFT") || m.includes("RAMP_LEFT")) return "↖";
  if (m.includes("SLIGHT_RIGHT") || m.includes("FORK_RIGHT") || m.includes("RAMP_RIGHT")) return "↗";
  if (m.includes("LEFT")) return "←";
  if (m.includes("RIGHT")) return "→";
  if (m === "DESTINATION") return "🏁";
  return "↑";
}

/** Enlaces oficiales para abrir la navegación en Google Maps o Waze (sin clave ni servidor). */
export function externalNavUrls(dest: LatLon) {
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lon}&travelmode=driving&dir_action=navigate`,
    waze: `https://waze.com/ul?ll=${dest.lat},${dest.lon}&navigate=yes`,
  };
}
