import { DEFAULT_SETTINGS, evaluate, formatDistance, Fix, Memory, thresholdsFor } from "../engine";
import { destination, LatLon } from "../geo";
import { Incident } from "../types";

// Coordenadas sintéticas de prueba (no son reportes reales).
const START: LatLon = { lat: 4.5, lon: -75.68 };

function incident(p: LatLon, over: Partial<Incident> = {}): Incident {
  return {
    id: over.id ?? "i1", category: "operativo", status: "activo", lat: p.lat, lon: p.lon, precision: "exacta",
    location_text: "Avenida de prueba", reference: null, road: "Avenida de prueba", address: null, description: null,
    confidence: 0.8, source_count: 2, report_count: 2, confirmations: 0, negations: 0,
    occurred_at: "", created_at: "", updated_at: "", last_confirmed_at: "", expires_at: "", ...over,
  };
}

/** Simula un recorrido en línea recta: devuelve todas las alertas emitidas. */
function drive(incs: Incident[], { heading = 0, meters = 6000, step = 25, settings = DEFAULT_SETTINGS, jitter = 0 } = {}) {
  let memory: Memory = {};
  const all = [] as ReturnType<typeof evaluate>["alerts"];
  for (let s = 0, t = 0; s <= meters; s += step, t += 2000) {
    const p = destination(START, heading, s + (jitter ? Math.sin(s) * jitter : 0));
    const fix: Fix = { ...p, heading, speed: 12, timestamp: t };
    const r = evaluate(fix, incs, settings, memory);
    memory = r.memory;
    all.push(...r.alerts);
  }
  return all;
}

test("umbrales progresivos", () => {
  expect(thresholdsFor(3000)).toEqual([3000, 2000, 1000]);
  expect(thresholdsFor(5000)).toEqual([5000, 3000, 2000, 1000]);
  expect(thresholdsFor(1000)).toEqual([1000, 500]);
  expect(thresholdsFor(500)).toEqual([500]);
  expect(thresholdsFor(2500)).toEqual([2500, 2000, 1000]);
});

test("formato de distancia en español", () => {
  expect(formatDistance(3000)).toBe("3 kilómetros");
  expect(formatDistance(1000)).toBe("1 kilómetro");
  expect(formatDistance(1530)).toBe("1,5 kilómetros");
  expect(formatDistance(480)).toBe("500 metros");
});

test("acercándose a 3 km: avisa a 3, 2 y 1 km, una sola vez cada uno, y no repite al pasar", () => {
  const inc = incident(destination(START, 0, 4000));
  const alerts = drive([inc], { meters: 7000 });
  expect(alerts.map((a) => a.threshold)).toEqual([3000, 2000, 1000]);
  expect(alerts[0].speech).toBe("Atención, operativo de tránsito a 3 kilómetros, en Avenida de prueba");
  expect(alerts[1].speech.startsWith("Continúa atento, operativo de tránsito a 2 kilómetros")).toBe(true);
  expect(alerts[2].speech.startsWith("Operativo de tránsito próximo, a 1 kilómetro")).toBe(true);
});

test("el ruido del GPS alrededor del umbral no repite la alerta", () => {
  const inc = incident(destination(START, 0, 4000));
  const alerts = drive([inc], { meters: 7000, step: 5, jitter: 40 });
  expect(alerts.map((a) => a.threshold)).toEqual([3000, 2000, 1000]);
});

test("no avisa incidentes que quedan atrás", () => {
  const inc = incident(destination(START, 180, 1500));
  expect(drive([inc], { meters: 3000 })).toEqual([]);
});

test("detenido (sin rumbo) sí avisa porque no se puede saber la dirección", () => {
  const inc = incident(destination(START, 180, 800));
  const r = evaluate({ ...START, heading: null, speed: 0, timestamp: 0 }, [inc], DEFAULT_SETTINGS, {});
  expect(r.alerts.length).toBe(1);
});

test("ubicación incierta, vencidos, categoría desactivada y baja confianza no alertan", () => {
  const p = destination(START, 0, 2500);
  const incs = [
    incident(p, { id: "a", lat: null, lon: null, status: "pendiente_revision" }),
    incident(p, { id: "b", status: "vencido" }),
    incident(p, { id: "c", category: "obra" }),
    incident(p, { id: "d", confidence: 0.1 }),
  ];
  const settings = { ...DEFAULT_SETTINGS, categories: { ...DEFAULT_SETTINGS.categories, obra: false } };
  expect(drive(incs, { meters: 2000, settings })).toEqual([]);
});

test("alertas globales desactivadas", () => {
  const inc = incident(destination(START, 0, 2000));
  expect(drive([inc], { settings: { ...DEFAULT_SETTINGS, enabled: false } })).toEqual([]);
});

test("distancia por carretera evita alertar incidentes en otra vía", () => {
  const inc = incident(destination(START, 0, 400));
  const fix: Fix = { ...START, heading: 0, speed: 12, timestamp: 1000 };
  const routes = { i1: { meters: 4200, fetchedAt: 0, from: START } };
  const r = evaluate(fix, [inc], { ...DEFAULT_SETTINGS, radiusM: 2000 }, {}, routes);
  expect(r.alerts).toEqual([]);
  // sin datos de ruta, cae a línea recta y sí alerta
  expect(evaluate(fix, [inc], { ...DEFAULT_SETTINGS, radiusM: 2000 }, {}).alerts.length).toBe(1);
});

test("distancia por carretera vencida se ignora", () => {
  const inc = incident(destination(START, 0, 400));
  const routes = { i1: { meters: 4200, fetchedAt: 0, from: START } };
  const r = evaluate({ ...START, heading: 0, speed: 12, timestamp: 200_000 }, [inc], DEFAULT_SETTINGS, {}, routes);
  expect(r.alerts[0].byRoad).toBe(false);
});

test("si se aleja sin pasar, vuelve a avisar tras el enfriamiento", () => {
  const inc = incident(destination(START, 0, 2500));
  const s = { ...DEFAULT_SETTINGS, cooldownMin: 1 };
  let mem: Memory = {};
  let r = evaluate({ ...START, heading: 0, speed: 12, timestamp: 0 }, [inc], s, mem);
  expect(r.alerts.length).toBe(1);
  mem = r.memory;
  const far = destination(START, 180, 3000); // 5,5 km del incidente
  r = evaluate({ ...far, heading: 180, speed: 12, timestamp: 10_000 }, [inc], s, mem);
  mem = r.memory;
  r = evaluate({ ...far, heading: 180, speed: 12, timestamp: 80_000 }, [inc], s, mem);
  mem = r.memory;
  r = evaluate({ ...START, heading: 0, speed: 12, timestamp: 90_000 }, [inc], s, mem);
  expect(r.alerts.length).toBe(1);
});

test("misma vía se detecta con abreviaturas", () => {
  const inc = incident(destination(START, 0, 900), { road: "Carrera 19" });
  const r = evaluate({ ...START, heading: 0, speed: 12, timestamp: 0, road: "Cra. 19" }, [inc], DEFAULT_SETTINGS, {});
  expect(r.alerts[0].sameRoad).toBe(true);
  expect(r.alerts[0].body).toContain("En tu vía");
});

test("varios incidentes: el más cercano primero", () => {
  const a = incident(destination(START, 0, 2500), { id: "lejos" });
  const b = incident(destination(START, 5, 700), { id: "cerca", category: "accidente" });
  const r = evaluate({ ...START, heading: 0, speed: 12, timestamp: 0 }, [a, b], DEFAULT_SETTINGS, {});
  expect(r.alerts.map((x) => x.incidentId)).toEqual(["cerca", "lejos"]);
});
