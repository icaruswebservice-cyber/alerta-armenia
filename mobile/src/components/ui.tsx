import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, TextInputProps, View, ViewStyle } from "react-native";

import { Category, CATEGORY_LABEL } from "../alerts/types";
import { categoryColor, categoryGlyph, colors } from "../theme";

export function Button({ title, onPress, kind = "primary", disabled, loading, style }: {
  title: string; onPress: () => void; kind?: "primary" | "ghost" | "danger"; disabled?: boolean; loading?: boolean; style?: ViewStyle;
}) {
  const bg = kind === "primary" ? colors.accent : kind === "danger" ? colors.danger : "transparent";
  const fg = kind === "primary" ? "#111" : kind === "danger" ? "#fff" : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.8 : 1, borderWidth: kind === "ghost" ? 1 : 0 }, style]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={[s.btnText, { color: fg }]}>{title}</Text>}
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={s.label}>{props.label}</Text>
      <TextInput placeholderTextColor={colors.muted} {...props} style={[s.input, props.style]} />
    </View>
  );
}

export function Row({ label, value, onChange, hint }: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <View style={s.row}>
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={s.rowLabel}>{label}</Text>
        {hint ? <Text style={s.hint}>{hint}</Text> : null}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.accent, false: colors.border }} thumbColor="#fff" />
    </View>
  );
}

export function CategoryBadge({ category, size = 36 }: { category: Category; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: categoryColor[category], alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#0B0F14" }}
      accessibilityLabel={CATEGORY_LABEL[category]}>
      <Text style={{ fontSize: size * 0.5 }}>{categoryGlyph[category]}</Text>
    </View>
  );
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={s.section}>
      <Text style={s.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

export function timeAgo(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return "ahora";
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `hace ${h} h` : `hace ${Math.round(h / 24)} d`;
}

export const s = StyleSheet.create({
  btn: { borderRadius: 14, paddingVertical: 14, paddingHorizontal: 18, alignItems: "center", borderColor: colors.border },
  btnText: { fontSize: 16, fontWeight: "700" },
  label: { color: colors.muted, marginBottom: 6, fontSize: 13 },
  input: { backgroundColor: colors.panelAlt, color: colors.text, borderRadius: 12, padding: 14, fontSize: 16, borderWidth: 1, borderColor: colors.border },
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  rowLabel: { color: colors.text, fontSize: 16 },
  hint: { color: colors.muted, fontSize: 12, marginTop: 2 },
  section: { backgroundColor: colors.panel, borderRadius: 16, padding: 16, marginBottom: 16 },
  sectionTitle: { color: colors.accent, fontWeight: "700", marginBottom: 8, fontSize: 13, letterSpacing: 0.5, textTransform: "uppercase" },
  screen: { flex: 1, backgroundColor: colors.bg },
  h1: { color: colors.text, fontSize: 26, fontWeight: "800" },
  p: { color: colors.muted, fontSize: 15, lineHeight: 21 },
});
