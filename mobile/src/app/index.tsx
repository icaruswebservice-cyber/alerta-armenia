import * as Location from "expo-location";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Animated, FlatList, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import MapView, { Marker, Polyline, PROVIDER_GOOGLE, Region } from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "../api/client";
import { isBackgroundRunning } from "../alerts/background";
import { getIncidents, runAlertCycle } from "../alerts/cycle";
import { AlertEvent, AlertSettings, DEFAULT_SETTINGS, formatDistance } from "../alerts/engine";
import { haversine } from "../alerts/geo";
import { CATEGORY_LABEL, Incident, STATUS_LABEL } from "../alerts/types";
import { CategoryBadge, timeAgo } from "../components/ui";
import { getWsUrl } from "../config";
import { NavBanner, NavSheet } from "../nav/NavUI";
import { useNavigation } from "../nav/useNavigation";
import { useAuth } from "../store/auth";
import { loadSettings, saveSettings } from "../store/storage";
import { categoryColor, colors, darkMapStyle } from "../theme";

// Vista inicial: centro aproximado de Armenia, Quindío (solo para encuadrar el mapa antes del GPS).
const INITIAL: Region = { latitude: 4.5339, longitude: -75.6811, latitudeDelta: 0.08, longitudeDelta: 0.08 };

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const map = useRef<MapView>(null);
  const [fix, setFix] = useState<Location.LocationObject | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [settings, setSettings] = useState<AlertSettings>(DEFAULT_SETTINGS);
  const [follow, setFollow] = useState(true);
  const [perm, setPerm] = useState<"unknown" | "granted" | "denied">("unknown");
  const [stale, setStale] = useState(false);
  const [lastAlert, setLastAlert] = useState<AlertEvent | null>(null);
  const [road, setRoad] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [traffic, setTraffic] = useState(true);
  const banner = useRef(new Animated.Value(0)).current;
  const navFix = useMemo(() => (fix ? {
    lat: fix.coords.latitude, lon: fix.coords.longitude, heading: fix.coords.heading, speed: fix.coords.speed, accuracy: fix.coords.accuracy,
  } : null), [fix]);
  const nav = useNavigation(navFix, settings.voice);
  const navigating = nav.status === "navigating";
  const navActive = nav.status !== "idle";
  const busy = useRef(false);

  useFocusEffect(useCallback(() => { loadSettings().then(setSettings); }, []));

  // GPS en primer plano
  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      setPerm(status === "granted" ? "granted" : "denied");
      if (status !== "granted") return;
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 10, timeInterval: 2000 },
        (loc) => setFix(loc),
      );
    })();
    return () => sub?.remove();
  }, []);

  // Ciclo de alertas en primer plano (si la tarea de fondo ya corre, ella alerta y aquí solo se muestra)
  useEffect(() => {
    if (!fix || busy.current) return;
    busy.current = true;
    const f = { lat: fix.coords.latitude, lon: fix.coords.longitude, heading: fix.coords.heading, speed: fix.coords.speed, accuracy: fix.coords.accuracy, timestamp: fix.timestamp };
    (async () => {
      try {
        if (await isBackgroundRunning()) {
          const r = await getIncidents(f);
          setIncidents(r.items);
          setStale(r.stale);
        } else {
          const r = await runAlertCycle(f, true);
          setIncidents(r.incidents);
          setStale(r.stale);
          setRoad(r.road);
          if (r.alerts.length) showAlert(r.alerts[0]);
        }
      } finally {
        busy.current = false;
      }
    })();
    if (follow && navigating) {
      // Vista de conducción: más cerca, inclinada y orientada hacia donde vas
      map.current?.animateCamera({ center: { latitude: f.lat, longitude: f.lon }, heading: (f.speed ?? 0) > 1 ? f.heading ?? 0 : 0, pitch: 45, zoom: 17.5 }, { duration: 600 });
    } else if (follow && !navActive) {
      map.current?.animateCamera({ center: { latitude: f.lat, longitude: f.lon }, heading: (f.speed ?? 0) > 2 ? f.heading ?? 0 : 0, pitch: 0, zoom: 15.5 }, { duration: 600 });
    }
  }, [fix]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tiempo real: cualquier cambio en el servidor refresca la lista
  useEffect(() => {
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout>;
    let closed = false;
    const connect = async () => {
      if (closed) return;
      ws = new WebSocket(await getWsUrl());
      ws.onmessage = (e) => {
        try {
          const { data } = JSON.parse(String(e.data)) as { data: Incident };
          setIncidents((prev) => {
            const rest = prev.filter((i) => i.id !== data.id);
            return ["vencido", "rechazado"].includes(data.status) ? rest : [...rest, data];
          });
        } catch { /* mensaje inválido */ }
      };
      ws.onclose = () => { if (!closed) retry = setTimeout(connect, 5000); };
      const ping = setInterval(() => ws?.readyState === 1 && ws.send("ping"), 25000);
      ws.addEventListener?.("close", () => clearInterval(ping));
    };
    connect();
    return () => { closed = true; clearTimeout(retry); ws?.close(); };
  }, []);

  const showAlert = (a: AlertEvent) => {
    setLastAlert(a);
    Animated.sequence([
      Animated.timing(banner, { toValue: 1, duration: 250, useNativeDriver: true }),
      Animated.delay(7000),
      Animated.timing(banner, { toValue: 0, duration: 300, useNativeDriver: true }),
    ]).start();
  };

  const here = fix ? { lat: fix.coords.latitude, lon: fix.coords.longitude } : null;
  const located = useMemo(() => {
    const list = incidents.filter((i) => i.lat != null && i.lon != null && !["vencido", "rechazado", "pendiente_revision"].includes(i.status));
    return list
      .map((i) => ({ ...i, distance_m: here ? haversine(here, { lat: i.lat!, lon: i.lon! }) : i.distance_m ?? null }))
      .sort((a, b) => (a.distance_m ?? 1e9) - (b.distance_m ?? 1e9));
  }, [incidents, here?.lat, here?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const uncertain = incidents.filter((i) => i.status === "pendiente_revision");

  const toggleAlerts = async () => {
    const next = { ...settings, enabled: !settings.enabled };
    setSettings(next);
    await saveSettings(next);
  };

  const search = async () => {
    Keyboard.dismiss();
    if (query.trim().length < 3) return;
    try {
      const res = await api.search(query.trim());
      if (res[0]) {
        setFollow(false);
        map.current?.animateCamera({ center: { latitude: res[0].lat, longitude: res[0].lon }, zoom: 16 }, { duration: 700 });
        nav.preview({ lat: res[0].lat, lon: res[0].lon, label: res[0].address || query.trim() });
      }
    } catch { /* sin resultados */ }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <MapView
        ref={map}
        style={StyleSheet.absoluteFill}
        provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
        customMapStyle={darkMapStyle}
        userInterfaceStyle="dark"
        initialRegion={INITIAL}
        showsUserLocation
        showsMyLocationButton={false}
        showsCompass={false}
        showsTraffic={traffic}
        showsPointsOfInterests
        showsBuildings
        showsIndoors={false}
        onPanDrag={() => setFollow(false)}
        onLongPress={(e) => {
          if (navigating) return;
          const c = e.nativeEvent.coordinate;
          nav.preview({ lat: c.latitude, lon: c.longitude, label: "Punto seleccionado en el mapa" });
        }}
        toolbarEnabled={false}
      >
        {nav.geo && nav.geo.pts.length > 1 ? (
          <Polyline coordinates={nav.geo.pts.map((p) => ({ latitude: p.lat, longitude: p.lon }))} strokeColor="#3BA7FF" strokeWidth={7} zIndex={1} />
        ) : null}
        {nav.dest ? <Marker coordinate={{ latitude: nav.dest.lat, longitude: nav.dest.lon }} pinColor="#2ECC71" title={nav.dest.label} /> : null}
        {located.map((i) => (
          <Marker key={i.id} coordinate={{ latitude: i.lat!, longitude: i.lon! }} onPress={() => router.push(`/incident/${i.id}`)}
            opacity={i.status === "posiblemente_activo" ? 0.6 : 1} tracksViewChanges={false}>
            <CategoryBadge category={i.category} size={i.status === "confirmado" ? 42 : 36} />
          </Marker>
        ))}
      </MapView>

      <NavBanner nav={nav} top={insets.top + 8} />

      {/* Buscador */}
      <View style={[st.searchWrap, { top: insets.top + 8 }, (navigating || nav.status === "arrived") && { display: "none" }]}>
        <TextInput value={query} onChangeText={setQuery} onSubmitEditing={search} placeholder="¿A dónde vas? Busca o mantén presionado el mapa"
          placeholderTextColor={colors.muted} style={st.search} returnKeyType="search" />
        <Pressable style={st.iconBtn} onPress={() => router.push("/news")} accessibilityLabel="Noticias de tránsito">
          <Text style={st.iconTxt}>📰</Text>
        </Pressable>
        <Pressable style={st.iconBtn} onPress={() => router.push("/settings")} accessibilityLabel="Ajustes">
          <Text style={st.iconTxt}>⚙︎</Text>
        </Pressable>
      </View>
      {road ? <Text style={[st.road, { top: insets.top + 64 }]}>{road}</Text> : null}

      {/* Banner de la última alerta (lectura de un vistazo) */}
      {lastAlert ? (
        <Animated.View pointerEvents="none" style={[st.alert, { top: insets.top + 64, opacity: banner, transform: [{ translateY: banner.interpolate({ inputRange: [0, 1], outputRange: [-20, 0] }) }] }]}>
          <Text style={st.alertTitle}>{lastAlert.title}</Text>
          <Text style={st.alertBody}>{lastAlert.body}</Text>
        </Animated.View>
      ) : null}

      {/* Botones flotantes */}
      <View style={[st.fabs, { bottom: (navActive ? 210 : expanded ? 360 : 190) + insets.bottom }]}>
        <Pressable style={[st.fab, !settings.enabled && { backgroundColor: colors.panelAlt }]} onPress={toggleAlerts} accessibilityLabel="Activar o desactivar alertas">
          <Text style={st.fabTxt}>{settings.enabled ? "🔔" : "🔕"}</Text>
        </Pressable>
        <Pressable style={[st.fab, traffic && { borderColor: colors.accent }]} onPress={() => setTraffic(!traffic)} accessibilityLabel="Tráfico en vivo">
          <Text style={st.fabTxt}>🚦</Text>
        </Pressable>
        <Pressable style={[st.fab, follow && { borderColor: colors.accent }]} onPress={() => setFollow(true)} accessibilityLabel="Centrar en mi ubicación">
          <Text style={st.fabTxt}>◎</Text>
        </Pressable>
        <Pressable style={[st.fab, st.fabMain]} onPress={() => router.push(user ? "/report" : "/login")} accessibilityLabel="Reportar">
          <Text style={[st.fabTxt, { color: "#111", fontSize: 30 }]}>＋</Text>
        </Pressable>
      </View>

      <NavSheet nav={nav} bottom={insets.bottom} />

      {/* Panel inferior */}
      <View style={[st.sheet, navActive && { display: "none" }, { paddingBottom: insets.bottom + 8, height: (expanded ? 350 : 180) + insets.bottom }]}>
        <Pressable onPress={() => setExpanded((e) => !e)} style={{ alignItems: "center", paddingBottom: 6 }}>
          <View style={st.handle} />
        </Pressable>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <Text style={st.sheetTitle}>Cerca de ti</Text>
          <Text style={st.sheetMeta}>
            {perm === "denied" ? "Activa la ubicación" : stale ? "Sin conexión: datos guardados" : settings.enabled ? `Alertas a ${formatDistance(settings.radiusM)}` : "Alertas desactivadas"}
          </Text>
        </View>
        <FlatList
          data={located}
          keyExtractor={(i) => i.id}
          ListEmptyComponent={<Text style={st.empty}>No hay reportes activos cerca. Los reportes llegan de la comunidad y de las fuentes conectadas.</Text>}
          ListFooterComponent={uncertain.length ? (
            <Text style={st.uncertain}>{uncertain.length} reporte(s) con ubicación incierta en revisión (no generan alertas).</Text>
          ) : undefined}
          renderItem={({ item }) => (
            <Pressable style={st.item} onPress={() => router.push(`/incident/${item.id}`)}>
              <CategoryBadge category={item.category} size={34} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={st.itemTitle}>{CATEGORY_LABEL[item.category]}</Text>
                <Text style={st.itemSub} numberOfLines={1}>
                  {[item.road || item.reference || item.location_text, timeAgo(item.last_confirmed_at)].filter(Boolean).join(" · ")}
                </Text>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Text style={st.itemDist}>{item.distance_m != null ? formatDistance(item.distance_m).replace("kilómetros", "km").replace("kilómetro", "km").replace("metros", "m") : ""}</Text>
                <Text style={[st.itemStatus, { color: item.status === "confirmado" ? colors.ok : item.status === "posiblemente_activo" ? colors.muted : categoryColor[item.category] }]}>
                  {STATUS_LABEL[item.status]}
                </Text>
              </View>
            </Pressable>
          )}
        />
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  searchWrap: { position: "absolute", left: 12, right: 12, flexDirection: "row", gap: 8 },
  search: { flex: 1, backgroundColor: "rgba(19,26,34,0.96)", color: colors.text, borderRadius: 16, paddingHorizontal: 16, height: 50, fontSize: 16, borderWidth: 1, borderColor: colors.border },
  iconBtn: { width: 50, height: 50, borderRadius: 16, backgroundColor: "rgba(19,26,34,0.96)", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.border },
  iconTxt: { color: colors.text, fontSize: 22 },
  road: { position: "absolute", alignSelf: "center", color: colors.text, backgroundColor: "rgba(19,26,34,0.85)", paddingHorizontal: 12, paddingVertical: 4, borderRadius: 10, overflow: "hidden", fontWeight: "600" },
  alert: { position: "absolute", left: 12, right: 12, backgroundColor: colors.accent, borderRadius: 18, padding: 16, shadowColor: "#000", shadowOpacity: 0.4, shadowRadius: 12, elevation: 8 },
  alertTitle: { color: "#111", fontSize: 22, fontWeight: "900" },
  alertBody: { color: "#222", fontSize: 15, marginTop: 4, fontWeight: "600" },
  fabs: { position: "absolute", right: 14, gap: 12, alignItems: "center" },
  fab: { width: 54, height: 54, borderRadius: 27, backgroundColor: colors.panel, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.border, elevation: 6 },
  fabMain: { width: 66, height: 66, borderRadius: 33, backgroundColor: colors.accent, borderColor: colors.accent },
  fabTxt: { color: colors.text, fontSize: 22 },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: colors.panel, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 16, paddingTop: 8, borderTopWidth: 1, borderColor: colors.border },
  handle: { width: 44, height: 5, borderRadius: 3, backgroundColor: colors.border },
  sheetTitle: { color: colors.text, fontSize: 18, fontWeight: "800" },
  sheetMeta: { color: colors.muted, fontSize: 12 },
  empty: { color: colors.muted, paddingVertical: 12, lineHeight: 20 },
  uncertain: { color: colors.muted, fontSize: 12, paddingVertical: 10 },
  item: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  itemTitle: { color: colors.text, fontSize: 16, fontWeight: "700" },
  itemSub: { color: colors.muted, fontSize: 13, marginTop: 2 },
  itemDist: { color: colors.text, fontSize: 16, fontWeight: "800" },
  itemStatus: { fontSize: 12, marginTop: 2, fontWeight: "600" },
});
