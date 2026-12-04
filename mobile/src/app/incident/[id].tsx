import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";

import { api, ApiError } from "../../api/client";
import { CATEGORY_LABEL, Incident, STATUS_LABEL } from "../../alerts/types";
import { Button, CategoryBadge, s, Section, timeAgo } from "../../components/ui";
import { useAuth } from "../../store/auth";
import { colors } from "../../theme";

const VOTES = [
  { kind: "sigue_activo", label: "Sigue activo", style: "primary" },
  { kind: "ya_no_esta", label: "Ya no está", style: "ghost" },
  { kind: "incorrecto", label: "Información incorrecta", style: "ghost" },
  { kind: "ubicacion_equivocada", label: "Ubicación equivocada", style: "ghost" },
] as const;

export default function IncidentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const [inc, setInc] = useState<Incident | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [voting, setVoting] = useState<string | null>(null);

  useEffect(() => {
    api.incident(id).then(setInc).catch((e) => setErr(e instanceof ApiError ? e.message : "Sin conexión"));
  }, [id]);

  const vote = async (kind: (typeof VOTES)[number]["kind"]) => {
    if (!user) return router.push("/login");
    setVoting(kind);
    try {
      setInc(await api.vote(id, kind));
    } catch (e) {
      Alert.alert("No se pudo registrar", e instanceof ApiError ? e.message : "Revisa tu conexión");
    } finally {
      setVoting(null);
    }
  };

  if (err) return <View style={[s.screen, { padding: 16 }]}><Text style={s.p}>{err}</Text></View>;
  if (!inc) return <View style={s.screen} />;
  const fromWaze = inc.origins?.includes("waze");

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14, marginBottom: 16 }}>
        <CategoryBadge category={inc.category} size={56} />
        <View style={{ flex: 1 }}>
          <Text style={s.h1}>{CATEGORY_LABEL[inc.category]}</Text>
          <Text style={{ color: inc.status === "confirmado" ? colors.ok : colors.accent, fontWeight: "700", marginTop: 2 }}>{STATUS_LABEL[inc.status]}</Text>
        </View>
      </View>
      <Section title="Dónde">
        <Text style={{ color: colors.text, fontSize: 17, fontWeight: "600" }}>{inc.road || inc.location_text || "Ubicación sin nombre"}</Text>
        {inc.reference ? <Text style={s.p}>Cerca de {inc.reference}</Text> : null}
        {inc.address ? <Text style={s.p}>{inc.address}</Text> : null}
        {inc.status === "pendiente_revision" ? <Text style={[s.p, { color: colors.accent, marginTop: 6 }]}>La ubicación no es precisa: este reporte no genera alertas hasta que se confirme el punto.</Text> : null}
      </Section>
      <Section title="Detalles">
        {inc.description ? <Text style={[s.p, { color: colors.text, marginBottom: 8 }]}>{inc.description}</Text> : null}
        <Text style={s.p}>Reportado {timeAgo(inc.occurred_at)} · última confirmación {timeAgo(inc.last_confirmed_at)}</Text>
        <Text style={s.p}>Confianza {Math.round(inc.confidence * 100)}% · {inc.source_count} fuente(s) · {inc.report_count} reporte(s)</Text>
        <Text style={s.p}>{inc.confirmations} confirman · {inc.negations} dicen que ya no está</Text>
        <Text style={s.p}>Vence {new Date(inc.expires_at).toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" })} si nadie lo confirma</Text>
        {fromWaze ? <Text style={[s.p, { marginTop: 6 }]}>Incluye datos de Waze.</Text> : null}
      </Section>
      <Section title="¿Sigue ahí?">
        {VOTES.map((v) => (
          <Button key={v.kind} title={v.label} kind={v.style} onPress={() => vote(v.kind)} loading={voting === v.kind} style={{ marginBottom: 8 }} />
        ))}
      </Section>
    </ScrollView>
  );
}
