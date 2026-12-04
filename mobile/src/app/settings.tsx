import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Linking, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";

import * as Application from "expo-application";

import { api } from "../api/client";
import { getApiUrl, setApiUrl } from "../config";
import { downloadAndInstall, findApkUpdate } from "../updates/apkUpdater";
import { checkOta } from "../updates/otaUpdates";
import { isBackgroundRunning, startBackground, stopBackground } from "../alerts/background";
import { AlertSettings, DEFAULT_SETTINGS, formatDistance, PRESET_RADII } from "../alerts/engine";
import { ALL_CATEGORIES, CATEGORY_LABEL } from "../alerts/types";
import { Button, Row, s, Section } from "../components/ui";
import { useAuth } from "../store/auth";
import { loadSettings, saveSettings } from "../store/storage";
import { colors } from "../theme";

export default function SettingsScreen() {
  const { user, logout } = useAuth();
  const [st, setSt] = useState<AlertSettings>(DEFAULT_SETTINGS);
  const [bg, setBg] = useState(false);
  const [custom, setCustom] = useState("");
  const [server, setServer] = useState("");
  const [serverMsg, setServerMsg] = useState<string | null>(null);
  const [updMsg, setUpdMsg] = useState<string | null>(null);

  useEffect(() => {
    loadSettings().then((x) => {
      setSt(x);
      if (!PRESET_RADII.includes(x.radiusM)) setCustom(String(x.radiusM));
    });
    isBackgroundRunning().then(setBg);
    getApiUrl().then(setServer);
  }, []);

  const saveServer = async () => {
    const prev = await getApiUrl();
    await setApiUrl(server);
    try {
      await api.health();
      setServerMsg("Conectado ✓");
    } catch {
      await setApiUrl(prev);
      setServer(prev);
      setServerMsg("No responde ese servidor; se mantuvo el anterior.");
    }
  };

  const checkUpdates = async () => {
    setUpdMsg("Buscando…");
    const ota = await checkOta(false);
    const apk = await findApkUpdate().catch(() => null);
    if (apk) {
      setUpdMsg(`Descargando versión ${apk.versionName}…`);
      downloadAndInstall(apk, (f) => setUpdMsg(`Descargando ${Math.round(f * 100)}%`)).catch((e) => setUpdMsg(e.message));
    } else if (ota === "downloaded") {
      setUpdMsg("Actualización descargada: se aplicará al volver a abrir la app.");
    } else {
      setUpdMsg("Tienes la última versión.");
    }
  };

  const update = (patch: Partial<AlertSettings>) => {
    const next = { ...st, ...patch };
    setSt(next);
    saveSettings(next);
  };

  const toggleBackground = async (on: boolean) => {
    if (!on) {
      await stopBackground();
      setBg(false);
      if (user) api.consent(false).catch(() => undefined);
      return;
    }
    Alert.alert(
      "Alertas con la app cerrada",
      "Para avisarte mientras usas Waze, Google Maps o WhatsApp, Alerta Armenia necesita tu ubicación en segundo plano. " +
        "Tu ubicación se procesa en el teléfono; al servidor solo se envía para consultar reportes cercanos y no se guarda un historial de tus recorridos. " +
        "Puedes desactivarlo cuando quieras.",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Aceptar y activar",
          onPress: async () => {
            const r = await startBackground();
            if (r === "started") {
              setBg(true);
              if (user) api.consent(true).catch(() => undefined);
            } else if (r === "no_background_permission") {
              Alert.alert("Permiso necesario", Platform.OS === "android"
                ? "Elige \"Permitir todo el tiempo\" en los permisos de ubicación de la app."
                : "Elige \"Siempre\" en Ajustes > Alerta Armenia > Ubicación.", [{ text: "Abrir ajustes", onPress: () => Linking.openSettings() }, { text: "Cerrar" }]);
            } else {
              Alert.alert("No se pudo activar", "Esta función requiere la app instalada (no funciona en Expo Go).");
            }
          },
        },
      ],
    );
  };

  const deleteAccount = () =>
    Alert.alert("Eliminar cuenta", "Se borrarán tu cuenta y tus votos. Tus reportes quedan anónimos hasta que venzan.", [
      { text: "Cancelar", style: "cancel" },
      { text: "Eliminar", style: "destructive", onPress: async () => { await api.deleteAccount(); await logout(); router.back(); } },
    ]);

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Section title="Alertas">
        <Row label="Alertas activadas" value={st.enabled} onChange={(v) => update({ enabled: v })} />
        <Row label="Con la app cerrada" value={bg} onChange={toggleBackground}
          hint={Platform.OS === "android" ? "Muestra una notificación fija mientras está activo (requisito de Android)." : "iOS puede pausar el GPS para ahorrar batería."} />
      </Section>

      <Section title="Distancia de aviso">
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {PRESET_RADII.map((r) => (
            <Pressable key={r} onPress={() => { setCustom(""); update({ radiusM: r }); }}
              style={{ paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: st.radiusM === r ? colors.accent : colors.border, backgroundColor: st.radiusM === r ? colors.panelAlt : "transparent" }}>
              <Text style={{ color: colors.text, fontWeight: "700" }}>{r >= 1000 ? `${r / 1000} km` : `${r} m`}</Text>
            </Pressable>
          ))}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", marginTop: 12 }}>
          <Text style={[s.p, { marginRight: 8 }]}>Personalizada (m):</Text>
          <TextInput value={custom} onChangeText={setCustom} keyboardType="number-pad" placeholder="1500" placeholderTextColor={colors.muted}
            onEndEditing={() => { const v = parseInt(custom, 10); if (v >= 200 && v <= 20000) update({ radiusM: v }); }}
            style={[s.input, { flex: 1, minWidth: 0, paddingVertical: 8 }]} />
        </View>
        <Text style={[s.p, { marginTop: 8 }]}>Avisos a: {formatDistance(st.radiusM)} y luego más cerca. Se usa la distancia por carretera cuando está disponible.</Text>
      </Section>

      <Section title="Tipos de reporte">
        {ALL_CATEGORIES.map((c) => (
          <Row key={c} label={CATEGORY_LABEL[c]} value={st.categories[c]} onChange={(v) => update({ categories: { ...st.categories, [c]: v } })} />
        ))}
      </Section>

      <Section title="Cómo avisar">
        <Row label="Voz" value={st.voice} onChange={(v) => update({ voice: v })} hint="Recomendado: no necesitas mirar la pantalla" />
        <Row label="Sonido" value={st.sound} onChange={(v) => update({ sound: v })} />
        <Row label="Vibración" value={st.vibration} onChange={(v) => update({ vibration: v })} />
        <Row label="Notificación" value={st.push} onChange={(v) => update({ push: v })} />
        <Text style={[s.p, { marginTop: 10 }]}>Confianza mínima</Text>
        <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
          {[0.3, 0.5, 0.7].map((c) => (
            <Pressable key={c} onPress={() => update({ minConfidence: c })}
              style={{ paddingVertical: 8, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: st.minConfidence === c ? colors.accent : colors.border }}>
              <Text style={{ color: colors.text }}>{c === 0.3 ? "Todos" : c === 0.5 ? "Media" : "Alta"}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={[s.p, { marginTop: 10 }]}>Volver a avisar el mismo reporte tras alejarte: {st.cooldownMin} min</Text>
        <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
          {[10, 20, 45].map((m) => (
            <Pressable key={m} onPress={() => update({ cooldownMin: m })}
              style={{ paddingVertical: 8, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: st.cooldownMin === m ? colors.accent : colors.border }}>
              <Text style={{ color: colors.text }}>{m} min</Text>
            </Pressable>
          ))}
        </View>
      </Section>

      {Platform.OS === "android" ? (
        <Section title="Batería">
          <Text style={s.p}>Algunos teléfonos (Xiaomi, Huawei, Samsung) cierran apps en segundo plano. Si dejas de recibir alertas, excluye Alerta Armenia de la optimización de batería.</Text>
          <Button title="Abrir ajustes de la app" kind="ghost" onPress={() => Linking.openSettings()} style={{ marginTop: 10 }} />
        </Section>
      ) : null}

      <Section title="Servidor">
        <TextInput value={server} onChangeText={setServer} autoCapitalize="none" keyboardType="url" style={[s.input, { paddingVertical: 10 }]}
          placeholder="https://api.su-dominio.co" placeholderTextColor={colors.muted} />
        <Button title="Guardar y probar" kind="ghost" onPress={saveServer} style={{ marginTop: 8 }} />
        {serverMsg ? <Text style={[s.p, { marginTop: 6 }]}>{serverMsg}</Text> : null}
      </Section>

      <Section title="Versión">
        <Text style={s.p}>Alerta Armenia {Application.nativeApplicationVersion ?? "dev"} (compilación {Application.nativeBuildVersion ?? "-"})</Text>
        <Button title="Buscar actualizaciones" kind="ghost" onPress={checkUpdates} style={{ marginTop: 8 }} />
        {updMsg ? <Text style={[s.p, { marginTop: 6 }]}>{updMsg}</Text> : null}
      </Section>

      <Section title="Cuenta">
        {user ? (
          <>
            <Text style={[s.p, { marginBottom: 10 }]}>{user.display_name} · {user.email}</Text>
            <Button title="Cerrar sesión" kind="ghost" onPress={logout} style={{ marginBottom: 8 }} />
            <Button title="Eliminar mi cuenta y datos" kind="danger" onPress={deleteAccount} />
          </>
        ) : (
          <Button title="Iniciar sesión o registrarse" onPress={() => router.push("/login")} />
        )}
        <Pressable onPress={() => router.push("/privacy")} style={{ marginTop: 12 }}>
          <Text style={{ color: colors.accent }}>Política de privacidad</Text>
        </Pressable>
      </Section>
    </ScrollView>
  );
}
