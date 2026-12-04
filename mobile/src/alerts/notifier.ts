/** Entrega de alertas: notificación local (visible sobre otras apps), voz, sonido y vibración. */
import * as Haptics from "expo-haptics";
import * as Notifications from "expo-notifications";
import * as Speech from "expo-speech";
import { Platform } from "react-native";

import { AlertEvent, AlertSettings } from "./engine";

export const CHANNEL_SOUND = "alertas-viales";
export const CHANNEL_SILENT = "alertas-viales-silenciosas";
let lastSpokenAt = 0;

export async function initNotifications(): Promise<boolean> {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  if (Platform.OS === "android") {
    // En Android 13+ el permiso solo se pide después de crear al menos un canal.
    await Notifications.setNotificationChannelAsync(CHANNEL_SOUND, {
      name: "Alertas viales",
      description: "Reportes viales cercanos en tu camino",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 400, 200, 400],
      enableVibrate: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
    await Notifications.setNotificationChannelAsync(CHANNEL_SILENT, {
      name: "Alertas viales (silenciosas)",
      importance: Notifications.AndroidImportance.HIGH,
      sound: null,
      enableVibrate: false,
    });
  }
  const { status } = await Notifications.requestPermissionsAsync();
  return status === "granted";
}

export async function deliver(alerts: AlertEvent[], s: AlertSettings, foreground: boolean) {
  if (!alerts.length) return;
  for (const a of alerts.slice(0, 3)) {
    if (s.push || !foreground) {
      // Un fallo de notificación (permiso revocado, plataforma sin soporte) no debe impedir la alerta por voz
      await Notifications.scheduleNotificationAsync({
        content: {
          title: a.title,
          body: a.body,
          sound: s.sound ? "default" : undefined,
          data: { incidentId: a.incidentId },
          ...(Platform.OS === "android" ? { channelId: s.sound || s.vibration ? CHANNEL_SOUND : CHANNEL_SILENT } : {}),
        },
        trigger: null,
      }).catch(() => undefined);
    }
  }
  if (s.vibration && foreground) {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
  }
  if (s.voice) {
    // Alertas principalmente auditivas: se encadenan sin solaparse
    const now = Date.now();
    if (now - lastSpokenAt < 1500) Speech.stop();
    lastSpokenAt = now;
    for (const a of alerts.slice(0, 2)) {
      Speech.speak(a.speech, { language: "es-CO", rate: 1.0, pitch: 1.0 });
    }
  }
}
