import { useEffect, useState } from "react";
import { api, getApiUrl, fmt, type Source } from "../api";

const TYPES = { whatsapp: "WhatsApp", telegram: "Telegram (bot)", webhook: "Webhook genérico", manual: "Manual", waze: "Waze Data Feed" };
const STATUS_CLASS: Record<string, string> = { activa: "ok", silenciosa: "warn", error: "bad", inactiva: "muted", sin_datos: "muted" };

export default function Sources() {
  const [list, setList] = useState<Source[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [token, setToken] = useState<{ source: Source; token: string } | null>(null);
  const [form, setForm] = useState({ name: "", type: "webhook", external_id: "", reliability: 0.6, expected_silence_minutes: 1440 });

  const load = () => api<Source[]>("/admin/sources").then(setList).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const create = async () => {
    setErr(null);
    try {
      const s = await api<Source>("/admin/sources", { method: "POST", body: JSON.stringify({ ...form, external_id: form.external_id || null }) });
      if (s.webhook_token) setToken({ source: s, token: s.webhook_token });
      setForm({ ...form, name: "", external_id: "" });
      load();
    } catch (e) { setErr((e as Error).message); }
  };
  const patch = async (s: Source, body: Partial<Source>) => {
    try { await api(`/admin/sources/${s.id}`, { method: "PATCH", body: JSON.stringify(body) }); load(); } catch (e) { setErr((e as Error).message); }
  };
  const rotate = async (s: Source) => {
    if (!confirm("El token anterior dejará de funcionar. ¿Continuar?")) return;
    const r = await api<Source>(`/admin/sources/${s.id}/rotate-token`, { method: "POST" });
    setToken({ source: r, token: r.webhook_token! });
  };
  const rename = (s: Source) => { const n = prompt("Nombre de la fuente", s.name); if (n) patch(s, { name: n }); };

  const endpoint = (s: Source) => { const API_URL = getApiUrl(); return s.type === "telegram" ? `${API_URL}/webhooks/telegram/${s.id}` : s.type === "webhook" ? `${API_URL}/webhooks/generic/${s.id}` : s.type === "whatsapp" ? `${API_URL}/webhooks/whatsapp` : ""; };

  return (
    <>
      <h2>Fuentes de reportes</h2>
      <p className="muted">Los grupos de WhatsApp o Telegram nuevos aparecen aquí automáticamente como <b>inactivos</b> cuando llega su primer mensaje. Actívalos para que sus mensajes se procesen.</p>
      {err && <p className="bad">{err}</p>}
      {token && (
        <div className="token">
          <b>Token de “{token.source.name}”</b> (cópialo ahora, no se vuelve a mostrar):<br /><code>{token.token}</code><br />
          <span className="muted">Endpoint: {endpoint(token.source)}</span>
          {token.source.type === "telegram" && <p className="muted">Regístralo con setWebhook usando este token como <code>secret_token</code> (ver docs/INTEGRACIONES.md).</p>}
          <div><button onClick={() => setToken(null)}>Listo</button></div>
        </div>
      )}
      <div className="row card">
        <input placeholder="Nombre (ej. Taxistas Armenia)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
          {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input placeholder="ID externo (group_id, chat_id…)" value={form.external_id} onChange={(e) => setForm({ ...form, external_id: e.target.value })} />
        <label className="muted">Confiabilidad <input type="number" min={0} max={1} step={0.05} value={form.reliability} style={{ width: 80 }} onChange={(e) => setForm({ ...form, reliability: +e.target.value })} /></label>
        <label className="muted">Alerta si calla (min) <input type="number" min={5} value={form.expected_silence_minutes} style={{ width: 90 }} onChange={(e) => setForm({ ...form, expected_silence_minutes: +e.target.value })} /></label>
        <button className="primary" disabled={form.name.length < 2} onClick={create}>Agregar fuente</button>
      </div>
      <table>
        <thead><tr><th>Fuente</th><th>Tipo</th><th>Estado</th><th>Mensajes</th><th>Reportes</th><th>Último mensaje</th><th>Confiab.</th><th></th></tr></thead>
        <tbody>
          {list.map((s) => (
            <tr key={s.id}>
              <td><b>{s.name}</b><div className="muted">{s.external_id ?? "—"}</div>{s.last_error && <div className="bad">{s.last_error}</div>}</td>
              <td>{TYPES[s.type as keyof typeof TYPES] ?? s.type}</td>
              <td className={STATUS_CLASS[s.connection_status]}>{s.connection_status.replace("_", " ")}</td>
              <td>{s.messages_count}</td>
              <td>{s.reports_count}</td>
              <td>{fmt(s.last_message_at)}</td>
              <td><input type="number" min={0} max={1} step={0.05} defaultValue={s.reliability} style={{ width: 70 }} onBlur={(e) => +e.target.value !== s.reliability && patch(s, { reliability: +e.target.value })} /></td>
              <td>
                <div className="row" style={{ marginBottom: 0 }}>
                  <button className={s.active ? "" : "primary"} onClick={() => patch(s, { active: !s.active })}>{s.active ? "Desactivar" : "Activar"}</button>
                  <button onClick={() => rename(s)}>Renombrar</button>
                  <a href={`#/ia?source=${s.id}`}>Mensajes</a>
                  {["webhook", "telegram"].includes(s.type) && <button onClick={() => rotate(s)}>Nuevo token</button>}
                </div>
              </td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={8} className="muted">No hay fuentes. Agrega una o espera a que llegue el primer mensaje de WhatsApp/Telegram.</td></tr>}
        </tbody>
      </table>
    </>
  );
}
