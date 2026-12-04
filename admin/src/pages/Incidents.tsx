import L from "leaflet";
import { useEffect, useRef, useState } from "react";
import { api, CAT_COLOR, CATEGORIES, type Category, fmt, type Incident, STATUS } from "../api";

interface History {
  incident: Incident;
  reports: { id: string; origin: string; source: string | null; category: string; precision: string; confidence: number; location_text: string | null; message_text: string | null; created_at: string; photo: string | null; description: string | null }[];
  audit: { action: string; detail: Record<string, unknown> | null; at: string }[];
}

// Centro aproximado de Armenia (solo para encuadrar el mapa).
const CENTER: L.LatLngExpression = [4.5339, -75.6811];

export default function Incidents() {
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [list, setList] = useState<Incident[]>([]);
  const [sel, setSel] = useState<History | null>(null);
  const [placing, setPlacing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const placingRef = useRef(false);
  const selRef = useRef<History | null>(null);
  placingRef.current = placing;
  selRef.current = sel;

  const load = () => {
    const q = new URLSearchParams();
    if (status) q.set("status", status);
    if (category) q.set("category", category);
    api<Incident[]>(`/admin/incidents?${q}`).then(setList).catch((e) => setErr(e.message));
  };
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [status, category]); // eslint-disable-line

  useEffect(() => {
    if (!mapEl.current || map.current) return;
    map.current = L.map(mapEl.current).setView(CENTER, 13);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    map.current.on("click", (e: L.LeafletMouseEvent) => {
      if (placingRef.current && selRef.current) {
        update(selRef.current.incident.id, { lat: e.latlng.lat, lon: e.latlng.lng });
        setPlacing(false);
      }
    });
  }, []); // eslint-disable-line

  useEffect(() => {
    if (!layer.current) return;
    layer.current.clearLayers();
    for (const i of list) {
      if (i.lat == null || i.lon == null) continue;
      const m = L.circleMarker([i.lat, i.lon], {
        radius: i.status === "confirmado" ? 10 : 8, color: "#0B0F14", weight: 2, fillColor: CAT_COLOR[i.category],
        fillOpacity: ["vencido", "rechazado"].includes(i.status) ? 0.3 : 0.95,
      }).bindTooltip(`${CATEGORIES[i.category]} · ${STATUS[i.status]}`);
      m.on("click", () => open(i.id));
      m.addTo(layer.current);
    }
  }, [list]); // eslint-disable-line

  const open = async (id: string) => {
    const h = await api<History>(`/admin/incidents/${id}/history`);
    setSel(h);
    if (h.incident.lat != null && map.current) map.current.setView([h.incident.lat, h.incident.lon!], 16);
  };
  const update = async (id: string, body: Record<string, unknown>) => {
    try {
      await api(`/admin/incidents/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      await open(id);
      load();
    } catch (e) { setErr((e as Error).message); }
  };
  const reject = async (id: string) => {
    if (!confirm("¿Marcar como falso y ocultarlo? Bajará la reputación de quienes lo reportaron desde la app.")) return;
    await api(`/admin/incidents/${id}`, { method: "DELETE" });
    await open(id);
    load();
  };

  const i = sel?.incident;
  return (
    <>
      <h2>Reportes e incidentes</h2>
      {err && <p className="bad">{err}</p>}
      <div className="row">
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Todos los estados</option>
          {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Todas las categorías</option>
          {Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button onClick={load}>Actualizar</button>
      </div>
      <div className="split">
        <div>
          <div ref={mapEl} className="map" style={{ cursor: placing ? "crosshair" : undefined }} />
          {placing && <p className="warn">Haz clic en el mapa para fijar la ubicación exacta del incidente.</p>}
          <table style={{ marginTop: 12 }}>
            <thead><tr><th>Categoría</th><th>Ubicación</th><th>Estado</th><th>Conf.</th><th>Fuentes</th><th>Actualizado</th></tr></thead>
            <tbody>
              {list.map((x) => (
                <tr key={x.id} className="clickable" onClick={() => open(x.id)}>
                  <td><span className="dot" style={{ background: CAT_COLOR[x.category] }} />{CATEGORIES[x.category]}</td>
                  <td>{x.road || x.location_text || "—"}{x.reference ? <div className="muted">{x.reference}</div> : null}</td>
                  <td className={x.status === "pendiente_revision" ? "warn" : x.status === "confirmado" ? "ok" : ""}>{STATUS[x.status]}</td>
                  <td>{Math.round(x.confidence * 100)}%</td>
                  <td>{x.source_count}</td>
                  <td>{fmt(x.updated_at)}</td>
                </tr>
              ))}
              {!list.length && <tr><td colSpan={6} className="muted">Sin incidentes con estos filtros.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="drawer">
          {i ? (
            <>
              <h3><span className="dot" style={{ background: CAT_COLOR[i.category] }} />{CATEGORIES[i.category]} · {STATUS[i.status]}</h3>
              <p>{i.road || i.location_text || "Sin vía"}{i.reference ? ` · cerca de ${i.reference}` : ""}<br /><span className="muted">{i.address}</span></p>
              <p className="muted">Precisión: {i.precision} · Confianza {Math.round(i.confidence * 100)}% · {i.source_count} fuentes · {i.report_count} reportes · {i.confirmations} confirman / {i.negations} niegan<br />
                Ocurrió {fmt(i.occurred_at)} · vence {fmt(i.expires_at)}</p>
              <div className="row">
                <select value={i.category} onChange={(e) => update(i.id, { category: e.target.value as Category })}>
                  {Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <button onClick={() => setPlacing(true)}>{i.lat == null ? "Fijar ubicación" : "Corregir ubicación"}</button>
              </div>
              <div className="row">
                <button className="primary" onClick={() => update(i.id, { status: "activo" })} disabled={i.lat == null}>Aprobar</button>
                <button onClick={() => update(i.id, { status: "confirmado" })} disabled={i.lat == null}>Confirmar</button>
                <button onClick={() => update(i.id, { extend_minutes: 60 })}>+60 min</button>
                <button onClick={() => update(i.id, { status: "vencido" })}>Dar por terminado</button>
                <button className="danger" onClick={() => reject(i.id)}>Falso / eliminar</button>
              </div>
              {i.lat == null && <p className="warn">Sin coordenadas: fija la ubicación en el mapa para poder aprobarlo. No se generan alertas mientras tanto.</p>}
              <h4>Historial de reportes</h4>
              {sel!.reports.map((r) => (
                <div key={r.id} style={{ borderTop: "1px solid var(--border)", padding: "8px 0" }}>
                  <b>{r.origin}</b> {r.source ? `· ${r.source}` : ""} · {fmt(r.created_at)} · {Math.round(r.confidence * 100)}%
                  {r.message_text && <pre>{r.message_text}</pre>}
                  {r.description && <div className="muted">{r.description}</div>}
                  {r.photo && <a href={`${import.meta.env.VITE_API_URL ?? "http://localhost:8000"}/media/${r.photo}`} target="_blank">Ver foto</a>}
                </div>
              ))}
              {sel!.audit.length > 0 && <><h4>Moderación</h4>{sel!.audit.map((a, k) => <div key={k} className="muted">{fmt(a.at)} · {a.action} {a.detail ? JSON.stringify(a.detail) : ""}</div>)}</>}
            </>
          ) : <p className="muted">Selecciona un incidente en el mapa o en la tabla.</p>}
        </div>
      </div>
    </>
  );
}
