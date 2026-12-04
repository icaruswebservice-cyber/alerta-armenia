/**
 * Ubicación en segundo plano.
 * - Android: Foreground Service con notificación permanente ("Alerta Armenia está atenta a tu ruta"). Es la
 *   forma permitida por Android para recibir GPS con la app cerrada. El sistema o el fabricante pueden
 *   detenerlo por ahorro de batería; en Ajustes se explica cómo excluir la app de la optimización.
 * - iOS: modo de fondo "location" con permiso "Siempre". iOS puede pausar las actualizaciones y no garantiza
 *   ejecución permanente; si el usuario fuerza el cierre de la app, iOS no la vuelve a despertar.
 * Requiere development build (no funciona en Expo Go).
 */
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";

import { runAlertCycle } from "./cycle";

export const LOCATION_TASK = "alerta-armenia-location";

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const loc = data.locations[data.locations.length - 1];
  try {
    await runAlertCycle(
      { lat: loc.coords.latitude, lon: loc.coords.longitude, heading: loc.coords.heading, speed: loc.coords.speed, accuracy: loc.coords.accuracy, timestamp: loc.timestamp },
      false,
    );
  } catch {
    // nunca lanzar desde la tarea: el sistema podría detenerla
  }
});

export async function isBackgroundRunning(): Promise<boolean> {
  try {
    return await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  } catch {
    return false;
  }
}

export type BgResult = "started" | "no_foreground_permission" | "no_background_permission" | "error";

export async function startBackground(): Promise<BgResult> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== "granted") return "no_foreground_permission";
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== "granted") return "no_background_permission";
  try {
    await Location.startLocationUpdatesAsync(LOCATION_TASK, {
      accuracy: Location.Accuracy.High,
      // Equilibrio batería/precisión: actualización cada ~40 m o 5 s (Android)
      distanceInterval: 40,
      timeInterval: 5000,
      activityType: Location.ActivityType.AutomotiveNavigation,
      pausesUpdatesAutomatically: true,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: "Alerta Armenia está atenta a tu ruta",
        notificationBody: "Te avisaremos de reportes viales cercanos. Toca para abrir.",
        notificationColor: "#FFB020",
        killServiceOnDestroy: false,
      },
    });
    return "started";
  } catch {
    return "error";
  }
}

export async function stopBackground() {
  if (await isBackgroundRunning()) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
}
