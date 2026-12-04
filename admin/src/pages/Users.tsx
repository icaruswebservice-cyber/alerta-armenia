import { useEffect, useState } from "react";
import { api, fmt, type User } from "../api";

export default function Users() {
  const [q, setQ] = useState("");
  const [list, setList] = useState<User[]>([]);
  const [activity, setActivity] = useState<{ user: User; items: { id: string; category: string; created_at: string; incident_status: string | null }[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api<User[]>(`/admin/users${q ? `?q=${encodeURIComponent(q)}` : ""}`).then(setList).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line

  const patch = async (u: User, body: Partial<User>) => {
    try { await api(`/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify(body) }); load(); } catch (e) { setErr((e as Error).message); }
  };
  const showActivity = async (u: User) => setActivity({ user: u, items: await api(`/admin/users/${u.id}/activity`) });

  return (
    <>
      <h2>Usuarios</h2>
      {err && <p className="bad">{err}</p>}
      <div className="row">
        <input placeholder="Buscar por correo o nombre" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && load()} />
        <button onClick={load}>Buscar</button>
      </div>
      <div className="split">
        <table>
          <thead><tr><th>Usuario</th><th>Rol</th><th>Reputación</th><th>Última actividad</th><th></th></tr></thead>
          <tbody>
            {list.map((u) => (
              <tr key={u.id}>
                <td><b>{u.display_name}</b><div className="muted">{u.email}</div>{u.blocked && <span className="pill bad">Bloqueado</span>}</td>
                <td>
                  <select value={u.role} onChange={(e) => patch(u, { role: e.target.value })}>
                    <option value="user">Usuario</option><option value="moderator">Moderador</option><option value="admin">Administrador</option>
                  </select>
                </td>
                <td>{Math.round(u.reputation * 100)}%</td>
                <td>{fmt(u.last_seen_at)}</td>
                <td><div className="row" style={{ marginBottom: 0 }}>
                  <button className={u.blocked ? "" : "danger"} onClick={() => patch(u, { blocked: !u.blocked })}>{u.blocked ? "Desbloquear" : "Bloquear"}</button>
                  <button onClick={() => showActivity(u)}>Actividad</button>
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="drawer">
          {activity ? (
            <>
              <h3>Actividad de {activity.user.display_name}</h3>
              {activity.items.length ? activity.items.map((a) => (
                <div key={a.id} style={{ padding: "6px 0", borderBottom: "1px solid var(--border)" }}>{fmt(a.created_at)} · {a.category} · <span className="muted">{a.incident_status}</span></div>
              )) : <p className="muted">Sin reportes.</p>}
            </>
          ) : <p className="muted">Selecciona un usuario para ver sus reportes.</p>}
        </div>
      </div>
    </>
  );
}
