import "../alerts/background"; // define la tarea de ubicación en el nivel superior (requisito de TaskManager)

import * as Notifications from "expo-notifications";
import { router, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";

import { initNotifications } from "../alerts/notifier";
import { UpdatePrompt } from "../components/UpdatePrompt";
import { AuthProvider } from "../store/auth";
import { colors } from "../theme";

export default function RootLayout() {
  useEffect(() => {
    initNotifications().catch(() => undefined);
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      const id = r.notification.request.content.data?.incidentId;
      if (typeof id === "string") router.push(`/incident/${id}`);
    });
    return () => sub.remove();
  }, []);

  return (
    <AuthProvider>
      <StatusBar style="light" />
      <UpdatePrompt />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          contentStyle: { backgroundColor: colors.bg },
          animation: "slide_from_right",
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="report" options={{ title: "Reportar", presentation: "modal" }} />
        <Stack.Screen name="settings" options={{ title: "Ajustes de alertas" }} />
        <Stack.Screen name="login" options={{ title: "Tu cuenta", presentation: "modal" }} />
        <Stack.Screen name="incident/[id]" options={{ title: "Reporte vial" }} />
        <Stack.Screen name="privacy" options={{ title: "Privacidad" }} />
        <Stack.Screen name="news" options={{ title: "Noticias de tránsito" }} />
      </Stack>
    </AuthProvider>
  );
}
