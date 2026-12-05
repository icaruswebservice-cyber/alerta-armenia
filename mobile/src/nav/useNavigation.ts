/**
 * Estado de la navegación GPS: vista previa de la ruta, guiado con voz, recálculo al desviarse y llegada.
 * La ruta la calcula el servidor con Google Routes API (la clave no está en la app).
 */
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import * as Speech from "expo-speech";
import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "../api/client";
import { LatLon } from "../alerts/geo";
import {
  ARRIVED_M, isOffRoute, NavRoute, nextInstruction, Prepared, prepare, speechDistance, Track, track, voiceCue,
} from "./route";

export interface Destination extends LatLon { label: string }
export interface Fix extends LatLon { heading?: number | null; speed?: number | null; accuracy?: number | null }
export type NavStatus = "idle" | "loading" | "preview" | "navigating" | "arrived" | "error";

const REROUTE_MIN_MS = 20000;

export function useNavigation(fix: Fix | null, voice: boolean) {
  const [status, setStatus] = useState<NavStatus>("idle");
  const [dest, setDest] = useState<Destination | null>(null);
  const [route, setRoute] = useState<NavRoute | null>(null);
  const [geo, setGeo] = useState<Prepared | null>(null);
  const [pos, setPos] = useState<Track | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rerouting, setRerouting] = useState(false);
  const spoken = useRef(new Set<string>());
  const offCount = useRef(0);
  const lastReroute = useRef(0);
  const lastAlong = useRef(0);
  const lastStep = useRef(-1);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  const say = useCallback((text: string) => {
    if (!voiceRef.current) return;
    Speech.stop();
    Speech.speak(text, { language: "es-CO", rate: 1.0 });
  }, []);

  const load = useCallback(async (from: Fix, to: Destination): Promise<boolean> => {
    try {
      const r = await api.route(from, to, (from.speed ?? 0) > 2 ? from.heading : null);
      if (!r.available || !r.found) {
        setRoute(r);
        setGeo(null);
        setError(r.reason ?? "No se pudo calcular la ruta");
        return false;
      }
      setRoute(r);
      setGeo(prepare(r));
      setError(null);
      spoken.current.clear();
      lastAlong.current = 0;
      lastStep.current = -1;
      offCount.current = 0;
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sin conexión con el servidor");
      return false;
    }
  }, []);

  const preview = useCallback(async (to: Destination) => {
    setDest(to);
    setRoute(null);
    setGeo(null);
    if (!fix) {
      setStatus("error");
      setError("Esperando tu ubicación GPS para calcular la ruta");
      return;
    }
    setStatus("loading");
    setStatus((await load(fix, to)) ? "preview" : "error");
  }, [fix, load]);

  const start = useCallback(() => {
    if (!geo || !route?.steps?.length) return;
    setStatus("navigating");
    lastReroute.current = Date.now();
    const first = route.steps[0];
    const n = route.incidents_on_route.length;
    say(`${first.instruction}.${n ? ` Hay ${n} ${n === 1 ? "reporte vial" : "reportes viales"} en tu ruta.` : ""}`);
  }, [geo, route, say]);

  const stop = useCallback(() => {
    Speech.stop();
    setStatus("idle");
    setDest(null);
    setRoute(null);
    setGeo(null);
    setPos(null);
    setError(null);
  }, []);

  // Pantalla encendida mientras se navega
  useEffect(() => {
    if (status !== "navigating") return;
    activateKeepAwakeAsync("navegacion").catch(() => undefined);
    return () => { deactivateKeepAwake("navegacion").catch(() => undefined); };
  }, [status]);

  // Guiado en cada lectura del GPS
  useEffect(() => {
    if (status !== "navigating" || !fix || !geo || !dest) return;
    const t = track(geo, fix, lastAlong.current);
    lastAlong.current = Math.max(lastAlong.current, t.alongM);
    setPos(t);

    if (t.remainingM < ARRIVED_M) {
      setStatus("arrived");
      say(`Has llegado a ${dest.label}`);
      return;
    }
    // Desvío → recalcular (3 lecturas seguidas fuera de la ruta, máx. cada 20 s)
    if (isOffRoute(t.offRouteM, fix.accuracy)) {
      offCount.current += 1;
      if (offCount.current >= 3 && Date.now() - lastReroute.current > REROUTE_MIN_MS && !rerouting) {
        lastReroute.current = Date.now();
        setRerouting(true);
        say("Recalculando ruta");
        load(fix, dest).then((ok) => {
          setRerouting(false);
          if (ok) say("Ruta actualizada");
        });
      }
      return;
    }
    offCount.current = 0;

    const next = nextInstruction(geo, t);
    if (!next) {
      if (t.remainingM < 250 && !spoken.current.has("final")) {
        spoken.current.add("final");
        say(`Tu destino está a ${speechDistance(t.remainingM)}`);
      }
      return;
    }
    lastStep.current = t.stepIndex;
    const cue = voiceCue(t.toManeuverM, fix.speed, spoken.current, t.stepIndex);
    if (cue === "lejos") {
      spoken.current.add(`${t.stepIndex}:lejos`);
      say(`En ${speechDistance(t.toManeuverM)}, ${next.instruction}`);
    } else if (cue === "cerca") {
      spoken.current.add(`${t.stepIndex}:cerca`);
      spoken.current.add(`${t.stepIndex}:lejos`);
      say(next.instruction);
    }
  }, [fix?.lat, fix?.lon, status, geo]); // eslint-disable-line react-hooks/exhaustive-deps

  return { status, dest, route, geo, pos, error, rerouting, preview, start, stop };
}
