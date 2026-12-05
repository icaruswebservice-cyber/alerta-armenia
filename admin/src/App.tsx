import { useEffect, useState } from "react";
import { api, getApiUrl, getToken, setApiUrl, setToken } from "./api";
import Dashboard from "./pages/Dashboard";
import Incidents from "./pages/Incidents";
import MapHome from "./pages/MapHome";
import Messages from "./pages/Messages";
import Sources from "./pages/Sources";
import Users from "./pages/Users";

const PAGES = [
  { key: "resumen", label: "Resumen", el: <Dashboard /> },
  { key: "reportes", label: "Reportes", el: <Incidents /> },
  { key: "fuentes", label: "Fuentes", el: <Sources /> },
  { key: "ia", label: "Mensajes e IA", el: <Messages /> },
  { key: "usuarios", label: "Usuarios", el: <Users /> },
];

function useHash() {
  const [h, setH] = useState(location.hash.replace("#/", "").split("?")[0] || "mapa");
  useEffect(() => {
    const f = () => setH(location.hash.replace("#/", "").split("?")[0] || "mapa");
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  return h;
}

function Login({ onLogin }: { onLogin: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [server, setServer] = useState(getApiUrl());
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setApiUrl(server);
    try {
      const r = await api<{ access_token: string; user: { role: string } }>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      if (!["admin", "moderator"].includes(r.user.role)) throw new Error("Tu cuenta no tiene permisos de administración");
      setToken(r.access_token);
      location.hash = "#/resumen";
      onLogin();
    } catch (x) {
      setErr(x instanceof TypeError ? `No hay conexión con ${getApiUrl()}` : (x as Error).message);
    }
  };
  return (
    <form className="login" onSubmit={submit}>
      <h2>Alerta <span style={{ color: "var(--accent)" }}>Armenia</span></h2>
      <p className="muted">Panel administrativo · solo para moderadores</p>
      <label className="muted" style={{ fontSize: 12 }}>Servidor</label>
      <input placeholder="https://api.su-dominio.co" value={server} onChange={(e) => setServer(e.target.value)} />
      <input placeholder="Correo" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      <input placeholder="Contraseña" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
      {err && <p className="bad">{err}</p>}
      <button className="primary" style={{ width: "100%" }}>Entrar</button>
      <p style={{ textAlign: "center", marginTop: 16 }}><a href="#/mapa">← Volver al mapa (no necesita cuenta)</a></p>
    </form>
  );
}

export default function App() {
  const page = useHash();
  const [, setAuthTick] = useState(0);
  if (page === "mapa") return <MapHome isAdmin={!!getToken()} />;
  if (page === "login" || !getToken()) return <Login onLogin={() => setAuthTick((t) => t + 1)} />;
  const current = PAGES.find((p) => p.key === page) ?? PAGES[0];
  return (
    <div className="layout">
      <nav className="nav">
        <h1>Alerta <span>Armenia</span></h1>
        <a href="#/mapa" style={{ marginBottom: 12 }}>← Mapa en vivo</a>
        {PAGES.map((p) => (
          <a key={p.key} href={`#/${p.key}`} className={p.key === current.key ? "active" : ""}>{p.label}</a>
        ))}
        <a href="#/mapa" onClick={() => setToken(null)} style={{ marginTop: 24 }} className="muted">Cerrar sesión</a>
      </nav>
      <main key={current.key}>{current.el}</main>
    </div>
  );
}
