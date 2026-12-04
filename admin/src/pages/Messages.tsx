import { Fragment, useEffect, useState } from "react";
import { api, fmt, type Message, type Source } from "../api";

const STATUS: Record<string, string> = { pending: "En cola", processing: "Procesando", report: "Generó reporte", uncertain: "Ubicación incierta", discarded: "Descartado", error: "Error" };

export default function Messages() {
  const initial = new URLSearchParams(location.hash.split("?")[1] ?? "").get("source") ?? "";
  const [sourceId, setSourceId] = useState(initial);
  const [status, setStatus] = useState("");
  const [flagged, setFlagged] = useState(false);
  const [list, setList] = useState<Message[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const load = () => {
    const q = new URLSearchParams();
    if (sourceId) q.set("source_id", sourceId);
    if (status) q.set("status", status);
    if (flagged) q.set("flagged", "true");
    api<Message[]>(`/admin/messages?${q}`).then(setList).catch((e) => setErr(e.message));
  };
  useEffect(() => { api<Source[]>("/admin/sources").then(setSources).catch(() => undefined); }, []);
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [sourceId, status, flagged]); // eslint-disable-line

  const flag = async (m: Message) => { await api(`/admin/messages/${m.id}/flag?wrong=${!m.flagged_wrong}`, { method: "POST" }); load(); };
  const reprocess = async (m: Message) => { await api(`/admin/messages/${m.id}/reprocess`, { method: "POST" }); load(); };
  const sendManual = async () => {
    try {
      await api("/admin/messages/manual", { method: "POST", body: JSON.stringify({ text: manual }) });
      setManual("");
      setTimeout(load, 1500);
    } catch (e) { setErr((e as Error).message); }
  };

  return (
    <>
      <h2>Mensajes recibidos e interpretación de la IA</h2>
      {err && <p className="bad">{err}</p>}
      <div className="card row">
        <textarea rows={2} style={{ flex: 1, minWidth: 300 }} placeholder="Pegar un mensaje manualmente (p. ej. copiado de un grupo): pasa por la IA y la validación como cualquier otro"
          value={manual} onChange={(e) => setManual(e.target.value)} />
        <button className="primary" disabled={manual.trim().length < 3} onClick={sendManual}>Procesar</button>
      </div>
      <div className="row">
        <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
          <option value="">Todas las fuentes</option>
          {sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Todos los estados</option>
          {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <label><input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} /> Solo marcados como error</label>
      </div>
      <table>
        <thead><tr><th>Recibido</th><th>Fuente</th><th>Mensaje</th><th>Resultado</th><th>IA</th><th></th></tr></thead>
        <tbody>
          {list.map((m) => {
            const o = (m.ai_output ?? {}) as Record<string, string | number | boolean | null>;
            return (
              <Fragment key={m.id}>
                <tr className="clickable" onClick={() => setOpen(open === m.id ? null : m.id)}>
                  <td>{fmt(m.received_at)}</td>
                  <td>{m.source_name}</td>
                  <td style={{ maxWidth: 380 }}>{m.text ?? <i className="muted">texto purgado por retención</i>}{m.has_shared_location && <span className="pill">📍 ubicación compartida</span>}</td>
                  <td>
                    <span className={m.status === "report" ? "ok" : m.status === "uncertain" ? "warn" : m.status === "error" ? "bad" : "muted"}>{STATUS[m.status] ?? m.status}</span>
                    {o.category ? <div>{String(o.category)} · {String(o.precision)} · {Math.round(Number(o.confidence) * 100)}%</div> : null}
                    {o.location_text ? <div className="muted">{String(o.location_text)}{o.reference ? ` · ${o.reference}` : ""}</div> : null}
                    {m.error && <div className="bad">{m.error}</div>}
                  </td>
                  <td className="muted">{m.ai_provider}<br />{m.ai_cost_usd ? `US$ ${m.ai_cost_usd.toFixed(5)}` : ""}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="row" style={{ marginBottom: 0 }}>
                      <button onClick={() => flag(m)}>{m.flagged_wrong ? "Quitar marca" : "Marcar error de IA"}</button>
                      {m.text && <button onClick={() => reprocess(m)}>Reprocesar</button>}
                    </div>
                  </td>
                </tr>
                {open === m.id && <tr><td colSpan={6}><pre>{JSON.stringify(m.ai_output, null, 2)}</pre></td></tr>}
              </Fragment>
            );
          })}
          {!list.length && <tr><td colSpan={6} className="muted">Sin mensajes.</td></tr>}
        </tbody>
      </table>
    </>
  );
}
