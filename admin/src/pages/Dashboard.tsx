import { useEffect, useState } from "react";
import { api, CATEGORIES, type Category } from "../api";

type Stats = Record<string, number | Record<string, number>>;

export default function Dashboard() {
  const [s, setS] = useState<Stats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const load = () => api<Stats>("/admin/stats").then(setS).catch((e) => setErr(e.message));
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);
  if (err) return <p className="bad">{err}</p>;
  if (!s) return <p className="muted">Cargando…</p>;
  const n = (k: string) => (s[k] as number) ?? 0;
  const byStatus = (s.messages_30d_by_status as Record<string, number>) || {};
  const byCat = (s.incidents_live_by_category as Record<string, number>) || {};
  return (
    <>
      <h2>Resumen general</h2>
      <div className="cards">
        <Card v={n("users_total")} l="Usuarios registrados" />
        <Card v={n("users_active_24h")} l="Usuarios activos (24 h)" />
        <Card v={n("reports_today")} l="Reportes (24 h)" />
        <Card v={n("incidents_live")} l="Incidentes activos" />
        <Card v={n("incidents_uncertain")} l="Ubicación incierta (revisar)" />
        <Card v={n("incidents_expired_24h")} l="Vencidos (24 h)" />
        <Card v={`${n("sources_connected")}/${n("sources_total")}`} l="Fuentes conectadas" />
        <Card v={n("sources_with_problems")} l="Fuentes con problemas" />
      </div>
      <h2>Inteligencia artificial (30 días)</h2>
      <div className="cards">
        <Card v={n("messages_30d")} l="Mensajes procesados" />
        <Card v={byStatus.report ?? 0} l="Generaron reporte" />
        <Card v={byStatus.uncertain ?? 0} l="Ubicación incierta" />
        <Card v={byStatus.discarded ?? 0} l="Descartados" />
        <Card v={n("ai_flagged_wrong_30d")} l="Errores de interpretación marcados" />
        <Card v={n("ai_errors_30d")} l="Fallos técnicos de IA" />
        <Card v={`${Math.round(n("avg_confidence_live") * 100)}%`} l="Confianza media (activos)" />
        <Card v={`US$ ${n("ai_cost_usd_30d").toFixed(4)}`} l="Costo estimado de API" />
      </div>
      <h2>Activos por categoría</h2>
      <div className="cards">
        {Object.entries(CATEGORIES).map(([k, label]) => <Card key={k} v={byCat[k as Category] ?? 0} l={label} />)}
      </div>
    </>
  );
}

function Card({ v, l }: { v: number | string; l: string }) {
  return <div className="card"><div className="v">{v}</div><div className="l">{l}</div></div>;
}
