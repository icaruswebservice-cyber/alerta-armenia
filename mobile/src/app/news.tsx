import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { FlatList, Linking, Pressable, RefreshControl, Text, View } from "react-native";

import { api, NewsItem } from "../api/client";
import { s, timeAgo } from "../components/ui";
import { colors } from "../theme";

const ANALYSIS: Record<NewsItem["analysis"], { label: string; color: string }> = {
  en_mapa: { label: "En el mapa", color: colors.ok },
  ubicacion_incierta: { label: "Ubicación incierta", color: colors.accent },
  pendiente: { label: "Analizando", color: colors.muted },
  sin_alerta: { label: "Sin alerta (no se pudo ubicar o no es vial)", color: colors.muted },
  antigua: { label: "Nota de hace varias horas", color: colors.muted },
};

/** Titulares reales de medios locales (RSS) sobre tránsito, con enlace a la nota original. */
export default function NewsScreen() {
  const [items, setItems] = useState<NewsItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await api.news(24));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Sin conexión con el servidor");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <FlatList
      style={s.screen}
      contentContainerStyle={{ padding: 16, gap: 12 }}
      data={items}
      keyExtractor={(n) => n.id}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={colors.accent} />}
      ListHeaderComponent={
        <Text style={[s.p, { marginBottom: 4 }]}>
          Titulares de las últimas 24 horas publicados por medios del Quindío. Toca uno para leer la nota en el sitio del medio.
          Una noticia solo aparece en el mapa si dice un lugar concreto.
        </Text>
      }
      ListEmptyComponent={loading ? undefined : (
        <Text style={s.p}>{err ? `No se pudieron cargar: ${err}` : "No hay noticias de tránsito recientes."}</Text>
      )}
      renderItem={({ item }) => {
        const a = ANALYSIS[item.analysis];
        return (
          <Pressable onPress={() => Linking.openURL(item.url)}
            style={{ backgroundColor: colors.panel, borderRadius: 16, padding: 14, borderWidth: 1, borderColor: colors.border }}>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{item.source} · {timeAgo(item.published_at)}</Text>
            <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700", marginTop: 4 }}>{item.title}</Text>
            {item.summary ? <Text style={[s.p, { marginTop: 4 }]} numberOfLines={3}>{item.summary}</Text> : null}
            <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 8 }}>
              <Text style={{ color: a.color, fontSize: 13, flex: 1 }}>{a.label}</Text>
              {item.incident_id ? (
                <Text style={{ color: colors.accent, fontWeight: "700" }} onPress={() => router.push(`/incident/${item.incident_id}`)}>Ver en el mapa</Text>
              ) : null}
            </View>
          </Pressable>
        );
      }}
    />
  );
}
