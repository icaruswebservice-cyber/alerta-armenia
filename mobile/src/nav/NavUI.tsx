import { Linking, Pressable, StyleSheet, Text, View } from "react-native";

import { CATEGORY_LABEL } from "../alerts/types";
import { colors } from "../theme";
import { externalNavUrls, fmtDuration, fmtMeters, maneuverGlyph, nextInstruction } from "./route";
import type { useNavigation } from "./useNavigation";

type Nav = ReturnType<typeof useNavigation>;

const eta = (s: number) => new Date(Date.now() + s * 1000).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" });

/** Instrucción de la próxima maniobra (arriba, legible de un vistazo). */
export function NavBanner({ nav, top }: { nav: Nav; top: number }) {
  if (nav.status !== "navigating" && nav.status !== "arrived") return null;
  if (nav.status === "arrived") {
    return (
      <View style={[st.banner, { top }]}>
        <Text style={st.glyph}>🏁</Text>
        <View style={{ flex: 1 }}><Text style={st.bannerTitle}>Llegaste</Text><Text style={st.bannerSub}>{nav.dest?.label}</Text></View>
      </View>
    );
  }
  const next = nav.geo && nav.pos ? nextInstruction(nav.geo, nav.pos) : null;
  const current = nav.route?.steps?.[nav.pos?.stepIndex ?? 0];
  return (
    <View style={[st.banner, { top }]}>
      <Text style={st.glyph}>{nav.rerouting ? "⟲" : maneuverGlyph(next?.maneuver ?? "DESTINATION")}</Text>
      <View style={{ flex: 1 }}>
        <Text style={st.bannerTitle}>{nav.rerouting ? "Recalculando…" : nav.pos ? fmtMeters(next ? nav.pos.toManeuverM : nav.pos.remainingM) : "…"}</Text>
        <Text style={st.bannerSub} numberOfLines={2}>{next?.instruction ?? (current ? `Continúa hasta ${nav.dest?.label}` : "")}</Text>
      </View>
    </View>
  );
}

/** Vista previa de la ruta (antes de iniciar) o barra de progreso (durante la navegación). */
export function NavSheet({ nav, bottom }: { nav: Nav; bottom: number }) {
  if (nav.status === "idle" || !nav.dest) return null;
  const urls = externalNavUrls(nav.dest);
  const r = nav.route;
  const incidents = r?.incidents_on_route ?? [];
  const ahead = nav.pos ? incidents.filter((i) => i.along_m > nav.pos!.alongM - 30) : incidents;
  const remainingS = r?.duration_s && r.distance_m && nav.pos ? (r.duration_s * nav.pos.remainingM) / r.distance_m : r?.duration_s ?? 0;

  return (
    <View style={[st.sheet, { paddingBottom: bottom + 12 }]}>
      <Text style={st.dest} numberOfLines={1}>{nav.status === "navigating" ? "Hacia " : ""}{nav.dest.label}</Text>
      {nav.status === "loading" && <Text style={st.muted}>Calculando ruta…</Text>}
      {(nav.status === "preview" || nav.status === "navigating") && r?.found ? (
        <View style={st.row}>
          <Text style={st.big}>{fmtDuration(remainingS)}</Text>
          <Text style={st.muted}> · {fmtMeters(nav.pos?.remainingM ?? r.distance_m ?? 0)} · llegada {eta(remainingS)}</Text>
        </View>
      ) : null}
      {r?.found && r.traffic_aware && r.duration_no_traffic_s != null && r.duration_s != null && r.duration_s - r.duration_no_traffic_s > 120 ? (
        <Text style={{ color: colors.accent, marginTop: 2 }}>+{fmtDuration(r.duration_s - r.duration_no_traffic_s)} por tráfico</Text>
      ) : null}
      {ahead.length > 0 && (
        <Text style={{ color: colors.accent, marginTop: 6 }} numberOfLines={2}>
          ⚠️ En tu ruta: {ahead.slice(0, 3).map((i) => `${CATEGORY_LABEL[i.category as keyof typeof CATEGORY_LABEL] ?? i.category}${nav.pos ? ` a ${fmtMeters(i.along_m - nav.pos.alongM)}` : ""}`).join(", ")}
        </Text>
      )}
      {nav.status === "error" && <Text style={{ color: colors.danger, marginTop: 6 }}>{nav.error}</Text>}

      <View style={[st.row, { marginTop: 12, gap: 8, flexWrap: "wrap" }]}>
        {nav.status === "preview" && <Btn label="Iniciar" primary onPress={nav.start} />}
        {nav.status === "navigating" || nav.status === "arrived"
          ? <Btn label={nav.status === "arrived" ? "Cerrar" : "Terminar"} danger={nav.status === "navigating"} onPress={nav.stop} />
          : <Btn label="Cancelar" onPress={nav.stop} />}
        {nav.status !== "navigating" && (
          <>
            <Btn label="Google Maps" onPress={() => Linking.openURL(urls.google)} />
            <Btn label="Waze" onPress={() => Linking.openURL(urls.waze)} />
          </>
        )}
      </View>
    </View>
  );
}

function Btn({ label, onPress, primary, danger }: { label: string; onPress: () => void; primary?: boolean; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} style={[st.btn, primary && { backgroundColor: colors.accent, borderColor: colors.accent }, danger && { backgroundColor: colors.danger, borderColor: colors.danger }]}>
      <Text style={[st.btnTxt, primary && { color: "#111" }]}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  banner: { position: "absolute", left: 12, right: 12, flexDirection: "row", alignItems: "center", gap: 14, backgroundColor: "#1d6b45", borderRadius: 18, padding: 14, elevation: 8 },
  glyph: { color: "#fff", fontSize: 40, fontWeight: "900", width: 48, textAlign: "center" },
  bannerTitle: { color: "#fff", fontSize: 26, fontWeight: "900" },
  bannerSub: { color: "#e8fff2", fontSize: 16, fontWeight: "600" },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: colors.panel, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 18, paddingTop: 16, borderTopWidth: 1, borderColor: colors.border },
  dest: { color: colors.text, fontSize: 17, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "baseline", marginTop: 4 },
  big: { color: colors.ok, fontSize: 26, fontWeight: "900" },
  muted: { color: colors.muted, fontSize: 15 },
  btn: { paddingHorizontal: 18, paddingVertical: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.panelAlt },
  btnTxt: { color: colors.text, fontWeight: "700", fontSize: 15 },
});
