import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import MapView, { Marker, PROVIDER_GOOGLE } from "react-native-maps";

import { api, ApiError } from "../api/client";
import { ALL_CATEGORIES, Category, CATEGORY_LABEL } from "../alerts/types";
import { Button, CategoryBadge, Field, s } from "../components/ui";
import { colors, darkMapStyle } from "../theme";

export default function ReportScreen() {
  const [category, setCategory] = useState<Category | null>(null);
  const [point, setPoint] = useState<{ latitude: number; longitude: number } | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [adjusted, setAdjusted] = useState(false);
  const [description, setDescription] = useState("");
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [sending, setSending] = useState(false);
  const map = useRef<MapView>(null);

  useEffect(() => {
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") return;
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setPoint({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
      setAccuracy(loc.coords.accuracy ?? null);
    })();
  }, []);

  const pickPhoto = async (camera: boolean) => {
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.6, exif: false };
    const res = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (!res.canceled) setPhoto(res.assets[0]);
  };

  const submit = async () => {
    if (!category || !point) return;
    setSending(true);
    try {
      const r = await api.report({
        category, lat: point.latitude, lon: point.longitude, description: description.trim() || undefined,
        gps_accuracy_m: adjusted ? null : accuracy,
      });
      if (photo) await api.uploadPhoto(r.report_id, photo.uri, photo.mimeType ?? "image/jpeg").catch(() => undefined);
      const merged = r.incident.report_count > 1;
      Alert.alert("Reporte enviado", merged ? "Se sumó a un reporte existente en la misma zona. ¡Gracias por confirmar!" : "Gracias. Otros conductores cercanos serán avisados.");
      router.back();
    } catch (e) {
      Alert.alert("No se pudo enviar", e instanceof ApiError ? e.message : "Revisa tu conexión e intenta de nuevo.");
    } finally {
      setSending(false);
    }
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <Text style={st.label}>¿Qué está pasando?</Text>
      <View style={st.grid}>
        {ALL_CATEGORIES.map((c) => (
          <Pressable key={c} onPress={() => setCategory(c)} style={[st.cat, category === c && { borderColor: colors.accent, backgroundColor: colors.panelAlt }]}>
            <CategoryBadge category={c} size={40} />
            <Text style={st.catTxt}>{c === "otro" ? "Otro" : CATEGORY_LABEL[c]}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={st.label}>Ubicación {adjusted ? "(ajustada)" : accuracy ? `(GPS ±${Math.round(accuracy)} m)` : ""}</Text>
      <Text style={st.hint}>Mantén presionado y arrastra el marcador para ajustar el punto exacto.</Text>
      <View style={st.mapBox}>
        {point ? (
          <MapView ref={map} style={{ flex: 1 }} provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
            customMapStyle={darkMapStyle} userInterfaceStyle="dark"
            initialRegion={{ ...point, latitudeDelta: 0.006, longitudeDelta: 0.006 }} showsUserLocation>
            <Marker draggable coordinate={point} onDragEnd={(e) => { setPoint(e.nativeEvent.coordinate); setAdjusted(true); }} pinColor={colors.accent} />
          </MapView>
        ) : (
          <Text style={[st.hint, { padding: 16 }]}>Obteniendo tu ubicación…</Text>
        )}
      </View>

      <Field label="Descripción (opcional)" value={description} onChangeText={setDescription} maxLength={500} multiline
        placeholder="Ej.: retén en ambos sentidos, carril derecho cerrado" style={{ minHeight: 70 }} />

      <Text style={st.label}>Foto (opcional)</Text>
      <View style={{ flexDirection: "row", gap: 10, marginBottom: 16 }}>
        <Button title="Cámara" kind="ghost" onPress={() => pickPhoto(true)} style={{ flex: 1 }} />
        <Button title="Galería" kind="ghost" onPress={() => pickPhoto(false)} style={{ flex: 1 }} />
      </View>
      {photo ? <Image source={{ uri: photo.uri }} style={{ height: 160, borderRadius: 12, marginBottom: 16 }} /> : null}

      <Button title="Enviar reporte" onPress={submit} disabled={!category || !point} loading={sending} />
      <Text style={[st.hint, { marginTop: 10 }]}>Por seguridad, no reportes mientras conduces: pide a un acompañante que lo haga o detente en un lugar seguro.</Text>
    </ScrollView>
  );
}

const st = StyleSheet.create({
  label: { color: colors.text, fontWeight: "700", fontSize: 16, marginBottom: 8, marginTop: 4 },
  hint: { color: colors.muted, fontSize: 13, marginBottom: 8 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: 16 },
  cat: { width: "48%", flexDirection: "row", alignItems: "center", gap: 10, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.panel },
  catTxt: { color: colors.text, fontSize: 14, fontWeight: "600", flexShrink: 1 },
  mapBox: { height: 220, borderRadius: 16, overflow: "hidden", marginBottom: 16, backgroundColor: colors.panel },
});
