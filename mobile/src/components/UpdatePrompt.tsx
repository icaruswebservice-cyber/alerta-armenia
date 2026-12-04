import { useEffect, useState } from "react";
import { Modal, Platform, Text, View } from "react-native";

import { ApkRelease, downloadAndInstall, findApkUpdate } from "../updates/apkUpdater";
import { checkOta } from "../updates/otaUpdates";
import { colors } from "../theme";
import { Button, s } from "./ui";

/** Al abrir la app: OTA silenciosa y, en Android, aviso de APK nuevo publicado en GitHub Releases. */
export function UpdatePrompt() {
  const [rel, setRel] = useState<ApkRelease | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (__DEV__) return;
    checkOta(false);
    if (Platform.OS === "android") findApkUpdate().then(setRel).catch(() => undefined);
  }, []);

  if (!rel) return null;
  const install = async () => {
    setErr(null);
    setProgress(0);
    try {
      await downloadAndInstall(rel, setProgress);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setProgress(null);
    }
  };
  return (
    <Modal transparent animationType="slide" visible onRequestClose={() => setRel(null)}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.5)" }}>
        <View style={{ backgroundColor: colors.panel, padding: 20, borderTopLeftRadius: 24, borderTopRightRadius: 24 }}>
          <Text style={[s.h1, { fontSize: 22 }]}>Nueva versión {rel.versionName}</Text>
          <Text style={[s.p, { marginVertical: 10 }]}>
            {rel.notes || "Hay una actualización de Alerta Armenia."}
            {"\n\n"}Se descargan {(rel.sizeBytes / 1e6).toFixed(0)} MB y Android te pedirá confirmar la instalación. Tus ajustes y tu sesión se conservan.
          </Text>
          {err ? <Text style={{ color: colors.danger, marginBottom: 8 }}>{err}</Text> : null}
          <Button title={progress != null ? `Descargando ${Math.round(progress * 100)}%` : "Actualizar"} onPress={install} loading={progress != null && progress === 0} disabled={progress != null} />
          <Button title="Después" kind="ghost" onPress={() => setRel(null)} style={{ marginTop: 10 }} />
        </View>
      </View>
    </Modal>
  );
}
