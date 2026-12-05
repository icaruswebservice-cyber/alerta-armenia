import { destination } from "../../alerts/geo";
import { decodePolyline, isOffRoute, maneuverGlyph, NavRoute, nextInstruction, prepare, track, voiceCue } from "../route";

// Codificador mínimo para construir rutas sintéticas de prueba
function encode(pts: { lat: number; lon: number }[]): string {
  let out = "", plat = 0, plon = 0;
  for (const p of pts) {
    for (const [v, prev] of [[Math.round(p.lat * 1e5), plat], [Math.round(p.lon * 1e5), plon]]) {
      let d = v - prev;
      d = d < 0 ? ~(d << 1) : d << 1;
      while (d >= 0x20) { out += String.fromCharCode((0x20 | (d & 0x1f)) + 63); d >>= 5; }
      out += String.fromCharCode(d + 63);
    }
    plat = Math.round(p.lat * 1e5); plon = Math.round(p.lon * 1e5);
  }
  return out;
}

// Ruta sintética: 1 km al norte y luego 500 m al este (giro a la derecha)
const A = { lat: 4.53, lon: -75.68 };
const B = destination(A, 0, 1000);
const C = destination(B, 90, 500);
const route: NavRoute = {
  available: true, found: true, distance_m: 1500, duration_s: 240, polyline: encode([A, B, C]), incidents_on_route: [],
  steps: [
    { instruction: "Dirígete al norte", maneuver: "DEPART", distance_m: 1000, duration_s: 150, start: A, end: B, polyline: null },
    { instruction: "Gira a la derecha hacia la Calle 21", maneuver: "TURN_RIGHT", distance_m: 500, duration_s: 90, start: B, end: C, polyline: null },
  ],
};

test("decodifica el ejemplo oficial de Google", () => {
  const p = decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  expect(p.map((x) => [x.lat, x.lon])).toEqual([[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
});

test("sigue la posición sobre la ruta y anuncia el próximo giro", () => {
  const geo = prepare(route);
  expect(geo.total).toBeGreaterThan(1450);
  const here = destination(A, 0, 700);
  const t = track(geo, here);
  expect(t.stepIndex).toBe(0);
  expect(t.offRouteM).toBeLessThan(5);
  expect(t.toManeuverM).toBeGreaterThan(280);
  expect(t.toManeuverM).toBeLessThan(320);
  expect(nextInstruction(geo, t)?.instruction).toContain("derecha");
  expect(voiceCue(t.toManeuverM, 10, new Set(), t.stepIndex)).toBe("lejos");
  expect(voiceCue(60, 10, new Set(), 0)).toBe("cerca");
  expect(voiceCue(60, 10, new Set(["0:cerca"]), 0)).toBeNull();
});

test("después del giro pasa al segundo paso", () => {
  const geo = prepare(route);
  const t = track(geo, destination(B, 90, 200), 1000);
  expect(t.stepIndex).toBe(1);
  expect(t.remainingM).toBeGreaterThan(280);
  expect(t.remainingM).toBeLessThan(320);
});

test("detecta desvío considerando la precisión del GPS", () => {
  const geo = prepare(route);
  const lejos = destination(destination(A, 0, 500), 270, 150);
  expect(isOffRoute(track(geo, lejos).offRouteM, 10)).toBe(true);
  const cerca = destination(destination(A, 0, 500), 270, 25);
  expect(isOffRoute(track(geo, cerca).offRouteM, 10)).toBe(false);
  expect(isOffRoute(60, 60)).toBe(false); // GPS impreciso: más margen
});

test("flechas de maniobra", () => {
  expect(maneuverGlyph("TURN_RIGHT")).toBe("→");
  expect(maneuverGlyph("TURN_SLIGHT_LEFT")).toBe("↖");
  expect(maneuverGlyph("ROUNDABOUT_LEFT")).toBe("⟳");
});
