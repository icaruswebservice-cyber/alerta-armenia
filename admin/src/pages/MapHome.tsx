/**
 * Pantalla de inicio: mapa en vivo, sin cuenta.
 * Muestra dónde estás, los lugares de Google Maps (si hay clave de navegador) y los reportes viales del servidor.
 * El panel administrativo es una sección aparte que sí pide iniciar sesión.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { CAT_COLOR, CATEGORIES, getApiUrl, getLocalMapsKey, getWsUrl, type Incident, setApiUrl, setLocalMapsKey, STATUS } from "../api";
import {
  ARMENIA, createGoogleAdapter, decodePolyline, GOOGLE_KEY_ERROR, onGoogleAuthFailure, createLeafletAdapter, googleApproxLocation, googleSearchPlaces, loadGoogleMaps,
  type MapAdapter, type Me, type Place,
} from "../map/adapters";

declare global {
  interface Window { alertaDesktop?: { platform: string; setMapsKey: (k: string, relaunch: boolean) => Promise<boolean> } }
}

interface RouteStep { instruction: string; maneuver: string; distance_m: number; start: { lat: number; lon: number } | null }
interface RouteResp {
  available: boolean; found?: boolean; reason?: string; distance_m?: number; duration_s?: number; duration_no_traffic_s?: number;
  traffic_aware?: boolean; polyline?: string | null; steps?: RouteStep[];
  incidents_on_route: { id: string; category: Incident["category"]; location_text: string | null; along_m: number }[];
}
interface NewsItem { id: string; title: string; summary: string | null; url: string; source: string; published_at: string; analysis: string; incident_id: string | null }
interface Dest { lat: number; lon: number; label: string }

const fmtDur = (s: number) => { const m = Math.round(s / 60); return m < 60 ? `${Math.max(1, m)} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const NEWS_LABEL: Record<string, string> = {
  en_mapa: "En el mapa", ubicacion_incierta: "Ubicación incierta", pendiente: "Analizando",
  sin_alerta: "Sin alerta (sin lugar concreto o no vial)", antigua: "Nota de hace varias horas",
};

type ServerState = "conectando" | "ok" | "sin_servidor";
type LocState = "buscando" | "gps" | "aproximada" | "sin_permiso" | "no_disponible";

const QUICK = [
  { q: "tiendas", label: "🛒 Tiendas" },
  { q: "restaurantes", label: "🍽️ Restaurantes" },
  { q: "gasolineras", label: "⛽ Gasolineras" },
  { q: "farmacias", label: "💊 Farmacias" },
  { q: "cajeros automáticos", label: "🏧 Cajeros" },
  { q: "talleres de motos y carros", label: "🔧 Talleres" },
  { q: "parqueaderos", label: "🅿️ Parqueaderos" },
];

function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLon = (b.lon - a.lon) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
const ago = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return min < 1 ? "ahora" : min < 60 ? `hace ${min} min` : `hace ${Math.round(min / 60)} h`;
};

export default function MapHome({ isAdmin }: { isAdmin: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MapAdapter | null>(null);
  const [engine, setEngine] = useState<"google" | "osm" | null>(null);
  const [googleFailed, setGoogleFailed] = useState(false);
  const [engineMsg, setEngineMsg] = useState<string | null>(null);
  const [mapsKey, setMapsKey] = useState(getLocalMapsKey());
  const [me, setMe] = useState<Me | null>(null);
  const [loc, setLoc] = useState<LocState>("buscando");
  const [follow, setFollow] = useState(true);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [server, setServer] = useState<ServerState>("conectando");
  const [sel, setSel] = useState<Incident | null>(null);
  const [traffic, setTraffic] = useState(true);
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[]>([]);
  const [placesMsg, setPlacesMsg] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const reload = 0;
  const [tab, setTab] = useState<"cerca" | "noticias">("cerca");
  const [newsList, setNewsList] = useState<NewsItem[] | null>(null);
  const [dest, setDest] = useState<Dest | null>(null);
  const [route, setRoute] = useState<RouteResp | null>(null);
  const [routeMsg, setRouteMsg] = useState<string | null>(null);
  const followRef = useRef(follow);
  followRef.current = follow;

  // 1) Clave de Google: local/compilación, o la que publique el servidor.
  useEffect(() => {
    let cancel = false;
    (async () => {
      let key = getLocalMapsKey();
      try {
        const r = await fetch(getApiUrl() + "/geo/config", { signal: AbortSignal.timeout(6000) });
        const cfg = await r.json();
        setServer("ok");
        if (!key && cfg.google_maps_browser_key) key = cfg.google_maps_browser_key;
      } catch {
        setServer("sin_servidor");
      }
      if (!cancel) setMapsKey(key);
      // App de PC: la ubicación de Electron usa la misma clave; se aplica al próximo inicio.
      if (key) window.alertaDesktop?.setMapsKey(key, false).catch(() => undefined);
    })();
    return () => { cancel = true; };
  }, [reload]);

  // 2) Motor de mapa: Google si hay clave y carga bien; si no, OpenStreetMap.
  useEffect(() => {
    if (!el.current) return;
    let cancel = false;
    const start = async () => {
      map.current?.destroy();
      map.current = null;
      el.current!.innerHTML = "";
      onGoogleAuthFailure(() => { setGoogleFailed(true); setEngineMsg(GOOGLE_KEY_ERROR); });
      if (mapsKey && !googleFailed) {
        try {
          await loadGoogleMaps(mapsKey);
          if (cancel) return;
          map.current = createGoogleAdapter(el.current!);
          setEngine("google");
          setEngineMsg(null);
        } catch (e) {
          setEngineMsg((e as Error).message);
        }
      } else if (!mapsKey) {
        setEngineMsg("Sin clave de Google Maps: se muestra OpenStreetMap. Agrega la clave en ⚙️ para ver tiendas y lugares de Google.");
      }
      if (!map.current && !cancel) {
        map.current = createLeafletAdapter(el.current!);
        setEngine("osm");
      }
      map.current?.onUserMove(() => setFollow(false));
      map.current?.onPick((lat, lon) => goToRef.current({ lat, lon, label: "Punto seleccionado en el mapa" }));
      if (followRef.current && meRef.current) map.current?.center(meRef.current.lat, meRef.current.lon, 16);
    };
    start();
    return () => { cancel = true; };
  }, [mapsKey, googleFailed]);

  // 3) Ubicación en tiempo real.
  const meRef = useRef<Me | null>(null);
  useEffect(() => {
    if (!("geolocation" in navigator)) { setLoc("no_disponible"); return; }
    let gotFix = false;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        gotFix = true;
        setLoc("gps");
        setMe({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy });
      },
      async (err) => {
        if (gotFix) return;
        // Respaldo: ubicación aproximada por wifi/IP de Google (solo si hay clave).
        const key = getLocalMapsKey() || mapsKeyRef.current;
        if (key) {
          try {
            setMe(await googleApproxLocation(key));
            setLoc("aproximada");
            return;
          } catch { /* sin respaldo */ }
        }
        setLoc(err.code === err.PERMISSION_DENIED ? "sin_permiso" : "no_disponible");
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);
  const firstFix = useRef(true);
  const mapsKeyRef = useRef(mapsKey);
  mapsKeyRef.current = mapsKey;

  useEffect(() => {
    meRef.current = me;
    map.current?.setMe(me);
    if (me && follow) map.current?.center(me.lat, me.lon, firstFix.current ? 16 : undefined);
    if (me) firstFix.current = false;
  }, [me, follow, engine]);

  // 4) Reportes viales: carga + tiempo real por WebSocket. Si no hay servidor, el mapa funciona igual.
  useEffect(() => {
    const c = meRef.current ?? ARMENIA;
    let ws: WebSocket | null = null;
    let timer: number | undefined;
    let closed = false;
    const load = async () => {
      try {
        const q = new URLSearchParams({ lat: String(c.lat), lon: String(c.lon), radius_m: "20000" });
        const r = await fetch(`${getApiUrl()}/incidents?${q}`, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error();
        setIncidents(await r.json());
        setServer("ok");
      } catch {
        setServer("sin_servidor");
      }
    };
    const connect = () => {
      try {
        ws = new WebSocket(getWsUrl());
        ws.onmessage = () => load();
        ws.onclose = () => { if (!closed) timer = window.setTimeout(connect, 15000); };
      } catch { /* sin servidor */ }
    };
    load();
    connect();
    const poll = window.setInterval(load, 60000);
    return () => { closed = true; ws?.close(); clearInterval(poll); clearTimeout(timer); };
  }, [reload]);

  useEffect(() => { map.current?.setIncidents(incidents, setSel); }, [incidents, engine]);
  useEffect(() => { map.current?.setTraffic(traffic); }, [traffic, engine]);
  useEffect(() => { map.current?.setPlaces(places); }, [places, engine]);

  // Noticias de tránsito (titulares de medios con enlace a la nota)
  useEffect(() => {
    if (tab !== "noticias") return;
    const load = () => fetch(`${getApiUrl()}/news?hours=24`).then((r) => (r.ok ? r.json() : Promise.reject())).then(setNewsList).catch(() => setNewsList([]));
    load();
    const t = window.setInterval(load, 300000);
    return () => clearInterval(t);
  }, [tab]);

  // Ruta: la calcula el servidor (Google Routes API); el mapa la dibuja
  const goTo = async (d: Dest) => {
    setDest(d);
    setRoute(null);
    setTab("cerca");
    setSel(null);
    if (!meRef.current) { setRouteMsg("Necesito tu ubicación para calcular la ruta. Puedes abrirla en Google Maps o Waze."); map.current?.setRoute(null, d); return; }
    setRouteMsg("Calculando ruta…");
    try {
      const o = meRef.current;
      const r = await fetch(`${getApiUrl()}/geo/route?o_lat=${o.lat}&o_lon=${o.lon}&d_lat=${d.lat}&d_lon=${d.lon}`);
      const body: RouteResp = await r.json();
      if (!r.ok) throw new Error((body as unknown as { detail?: string }).detail ?? `Error ${r.status}`);
      setRoute(body);
      if (!body.available || !body.found) { setRouteMsg(body.reason ?? "No se encontró ruta"); map.current?.setRoute(null, d); return; }
      setRouteMsg(null);
      setFollow(false);
      map.current?.setRoute(decodePolyline(body.polyline ?? ""), d);
    } catch (e) {
      setRouteMsg(e instanceof TypeError ? "Sin conexión con el servidor de rutas" : (e as Error).message);
      map.current?.setRoute(null, d);
    }
  };
  const goToRef = useRef(goTo);
  goToRef.current = goTo;
  const closeRoute = () => { setDest(null); setRoute(null); setRouteMsg(null); map.current?.setRoute(null, null); };
  const currentStep = useMemo(() => {
    if (!route?.steps?.length || !me) return 0;
    let best = 0, bd = Infinity;
    route.steps.forEach((s, i) => { if (s.start) { const d = haversine(me, s.start); if (d < bd) { bd = d; best = i; } } });
    return best;
  }, [route, me]);

  const nearby = useMemo(() => {
    const here = me ?? ARMENIA;
    return incidents
      .filter((i) => i.lat != null && i.lon != null && !["vencido", "rechazado"].includes(i.status))
      .map((i) => ({ i, d: haversine(here, { lat: i.lat!, lon: i.lon! }) }))
      .sort((a, b) => a.d - b.d);
  }, [incidents, me]);

  const searchPlaces = async (q: string) => {
    if (q.trim().length < 2 || !map.current) return;
    setPlacesMsg("Buscando…");
    const near = me ?? map.current.getCenter();
    try {
      let res: Place[];
      if (engine === "google") {
        res = await googleSearchPlaces(q, near);
      } else {
        const r = await fetch(`${getApiUrl()}/geo/search?q=${encodeURIComponent(q)}`);
        if (!r.ok) throw new Error("La búsqueda sin Google necesita el servidor de Alerta Armenia.");
        res = ((await r.json()) as { lat: number; lon: number; label?: string; name?: string }[])
          .map((x, n) => ({ id: String(n), name: x.name ?? x.label ?? q, address: x.label ?? "", lat: x.lat, lon: x.lon }));
      }
      setPlaces(res);
      setPlacesMsg(res.length ? null : "Sin resultados cerca.");
      if (res[0]) { setFollow(false); map.current.center(res[0].lat, res[0].lon, 15); }
    } catch (e) {
      const m = (e as Error).message || "";
      setPlacesMsg(/not been used|disabled|PERMISSION|403/i.test(m)
        ? "Habilita “Places API (New)” en la misma clave de Google para buscar lugares."
        : m || "No se pudo buscar.");
    }
  };

  const locLabel: Record<LocState, string> = {
    buscando: "Buscando tu ubicación…",
    gps: me ? `Ubicación en vivo · ±${Math.round(me.accuracy)} m` : "Ubicación en vivo",
    aproximada: me ? `Ubicación aproximada (wifi/IP) · ±${fmtDist(me.accuracy)}` : "Ubicación aproximada",
    sin_permiso: "Sin permiso de ubicación",
    no_disponible: "Ubicación no disponible en este equipo",
  };

  return (
    <div className="home">
      <div ref={el} className="home-map" />

      <header className="home-top">
        <div className="brand">Alerta <span>Armenia</span></div>
        <form className="home-search" onSubmit={(e) => { e.preventDefault(); searchPlaces(query); }}>
          <input placeholder={engine === "google" ? "¿A dónde vas? Tiendas, lugares, direcciones… (clic derecho en el mapa = ir ahí)" : "¿A dónde vas? Dirección o lugar… (clic derecho en el mapa = ir ahí)"}
            value={query} onChange={(e) => setQuery(e.target.value)} />
          {places.length > 0 && <button type="button" onClick={() => { setPlaces([]); setQuery(""); setPlacesMsg(null); }} title="Limpiar">✕</button>}
        </form>
        <div className="home-actions">
          <a className="chip" href={isAdmin ? "#/resumen" : "#/login"} title="Sección para moderadores">
            {isAdmin ? "Panel administrativo" : "Admin"}
          </a>
          <button className="chip" onClick={() => setSettings(true)} title="Ajustes">⚙️</button>
        </div>
      </header>

      {engine === "google" && (
        <div className="home-quick">
          {QUICK.map((c) => <button key={c.q} className="chip" onClick={() => { setQuery(c.q); searchPlaces(c.q); }}>{c.label}</button>)}
        </div>
      )}

      <div className="home-status">
        <span className={`pill ${loc === "gps" ? "ok" : loc === "aproximada" || loc === "buscando" ? "warn" : "bad"}`}>📍 {locLabel[loc]}</span>
        <span className={`pill ${server === "ok" ? "ok" : server === "conectando" ? "warn" : "bad"}`}>
          {server === "ok" ? "● Reportes en vivo" : server === "conectando" ? "Conectando…" : "Sin servidor de reportes"}
        </span>
        {placesMsg && <span className="pill warn">{placesMsg}</span>}
        {engineMsg && <span className="pill muted" style={{ maxWidth: 520, whiteSpace: "normal" }}>{engineMsg}</span>}
        {(loc === "sin_permiso" || loc === "no_disponible") && (
          <span className="pill muted" style={{ maxWidth: 520, whiteSpace: "normal" }}>
            {window.alertaDesktop && !mapsKey
              ? "La app de PC calcula tu ubicación con el servicio de Google: agrega la clave en ⚙️. "
              : ""}
            En Windows, activa también Configuración → Privacidad y seguridad → Ubicación.
          </span>
        )}
      </div>

      <div className="home-fabs">
        {engine === "google" && (
          <button className={`fab ${traffic ? "on" : ""}`} onClick={() => setTraffic(!traffic)} title="Tráfico en vivo de Google">🚦</button>
        )}
        <button className={`fab ${follow ? "on" : ""}`} disabled={!me} title="Centrar en mi ubicación"
          onClick={() => { setFollow(true); if (me) map.current?.center(me.lat, me.lon, 16); }}>◎</button>
      </div>

      <aside className="home-side">
        {dest ? (
          <div>
            <button className="link" onClick={closeRoute}>✕ Cerrar ruta</button>
            <h3>Hacia {dest.label}</h3>
            {routeMsg && <p className={routeMsg.startsWith("Calculando") ? "muted" : "warn"}>{routeMsg}</p>}
            {route?.found && (
              <>
                <p style={{ fontSize: 22, fontWeight: 800, margin: "4px 0", color: "var(--ok)" }}>
                  {fmtDur(route.duration_s ?? 0)} <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}>· {fmtDist(route.distance_m ?? 0)} · llegada {new Date(Date.now() + (route.duration_s ?? 0) * 1000).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" })}</span>
                </p>
                {route.traffic_aware && (route.duration_s ?? 0) - (route.duration_no_traffic_s ?? 0) > 120 && (
                  <p className="warn">+{fmtDur((route.duration_s ?? 0) - (route.duration_no_traffic_s ?? 0))} por tráfico (Google, en vivo)</p>
                )}
                {route.incidents_on_route.length > 0 && (
                  <div className="drawer" style={{ padding: 10, margin: "8px 0" }}>
                    <b className="warn">⚠️ En tu ruta</b>
                    {route.incidents_on_route.map((i) => (
                      <div key={i.id} className="muted" style={{ fontSize: 13 }}>{CATEGORIES[i.category]} a {fmtDist(i.along_m)}{i.location_text ? ` · ${i.location_text}` : ""}</div>
                    ))}
                  </div>
                )}
                <ol className="steps">
                  {route.steps?.map((s, i) => (
                    <li key={i} className={i === currentStep ? "cur" : ""}>{s.instruction} <span className="muted">· {fmtDist(s.distance_m)}</span></li>
                  ))}
                </ol>
              </>
            )}
            <div className="row">
              <a className="chip" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lon}&travelmode=driving`}>Abrir en Google Maps</a>
              <a className="chip" target="_blank" rel="noreferrer" href={`https://waze.com/ul?ll=${dest.lat},${dest.lon}&navigate=yes`}>Abrir en Waze</a>
            </div>
          </div>
        ) : sel ? (
          <div>
            <button className="link" onClick={() => setSel(null)}>← Cerca de ti</button>
            <h3 style={{ color: CAT_COLOR[sel.category] }}>{CATEGORIES[sel.category]}</h3>
            <p>{sel.location_text ?? sel.address ?? "Ubicación en el mapa"}</p>
            {sel.description && <p className="muted">{sel.description}</p>}
            <p className="muted">
              {STATUS[sel.status]} · confianza {Math.round(sel.confidence * 100)}% · {sel.source_count} fuente(s) · {ago(sel.last_confirmed_at)}
              {me && sel.lat != null && <> · a {fmtDist(haversine(me, { lat: sel.lat, lon: sel.lon! }))} en línea recta</>}
            </p>
            <button className="primary" disabled={sel.lat == null} onClick={() => goTo({ lat: sel.lat!, lon: sel.lon!, label: CATEGORIES[sel.category] })}>Cómo llegar</button>
            <p className="muted" style={{ fontSize: 12 }}>Para confirmar o reportar usa la app del celular (requiere cuenta).</p>
          </div>
        ) : tab === "noticias" ? (
          <>
            <div className="tabs"><button onClick={() => setTab("cerca")}>Cerca de ti</button><button className="on">📰 Noticias</button></div>
            <p className="muted" style={{ fontSize: 12 }}>Titulares de las últimas 24 h publicados por medios del Quindío. Solo aparecen en el mapa si dicen un lugar concreto.</p>
            {newsList === null && <p className="muted">Cargando…</p>}
            {newsList?.length === 0 && <p className="muted">{server === "ok" ? "No hay noticias de tránsito recientes." : "Sin conexión con el servidor."}</p>}
            {newsList?.map((n) => (
              <a key={n.id} className="news" href={n.url} target="_blank" rel="noreferrer">
                <div className="muted" style={{ fontSize: 12 }}>{n.source} · {ago(n.published_at)}</div>
                <b>{n.title}</b>
                {n.summary && <div className="muted ellipsis2">{n.summary}</div>}
                <div style={{ fontSize: 12 }} className={n.analysis === "en_mapa" ? "ok" : "muted"}>{NEWS_LABEL[n.analysis] ?? n.analysis}</div>
              </a>
            ))}
          </>
        ) : (
          <>
            <div className="tabs"><button className="on">Cerca de ti</button><button onClick={() => setTab("noticias")}>📰 Noticias</button></div>
            {server === "sin_servidor" && <p className="muted">No hay conexión con el servidor de reportes ({getApiUrl()}). El mapa y tu ubicación funcionan igual; configura el servidor en ⚙️.</p>}
            {server === "ok" && nearby.length === 0 && <p className="muted">No hay reportes viales activos cerca.</p>}
            {nearby.slice(0, 30).map(({ i, d }) => (
              <div key={i.id} className="near" onClick={() => { setSel(i); setFollow(false); map.current?.center(i.lat!, i.lon!, 16); }}>
                <span className="dot" style={{ background: CAT_COLOR[i.category] }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b>{CATEGORIES[i.category]}</b> <span className="muted">· {fmtDist(d)}</span>
                  <div className="muted ellipsis">{i.location_text ?? i.address ?? "—"} · {ago(i.last_confirmed_at)}</div>
                </div>
              </div>
            ))}
            {places.length > 0 && (
              <>
                <h3 style={{ marginTop: 16 }}>Lugares</h3>
                {places.map((p) => (
                  <div key={p.id} className="near" onClick={() => { setFollow(false); map.current?.center(p.lat, p.lon, 17); }}>
                    <span className="dot" style={{ background: "var(--accent)" }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <button className="chip" style={{ float: "right", padding: "4px 10px" }} onClick={(e) => { e.stopPropagation(); goTo({ lat: p.lat, lon: p.lon, label: p.name }); }}>Ir</button>
                      <b>{p.name}</b> {me && <span className="muted">· {fmtDist(haversine(me, p))}</span>}
                      <div className="muted ellipsis">{p.kind ? `${p.kind} · ` : ""}{p.address}</div>
                    </div>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </aside>

      {settings && (
        <Settings onClose={() => setSettings(false)} onSaved={() => location.reload()} />
      )}
    </div>
  );
}

function Settings({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [server, setServer] = useState(getApiUrl());
  const [key, setKey] = useState(localStorage.getItem("aa.mapsKey") ?? "");
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Ajustes</h3>
        <label className="muted">Servidor de reportes (opcional)</label>
        <input value={server} onChange={(e) => setServer(e.target.value)} placeholder="https://api.su-dominio.co" />
        <label className="muted">Clave de Google Maps para el mapa (opcional)</label>
        <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="AIza…" type="password" />
        <p className="muted" style={{ fontSize: 12 }}>
          Clave de navegador con “Maps JavaScript API”, “Places API (New)” y “Geolocation API” habilitadas. Se guarda solo en este equipo.
          Si el servidor ya publica una, déjalo vacío.
        </p>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button onClick={onClose}>Cancelar</button>
          <button className="primary" onClick={async () => {
            setApiUrl(server);
            setLocalMapsKey(key);
            // En la app de PC se reinicia para que la ubicación use la clave nueva.
            if (window.alertaDesktop && key.trim()) await window.alertaDesktop.setMapsKey(key.trim(), true).catch(() => undefined);
            onSaved();
          }}>Guardar</button>
        </div>
      </div>
    </div>
  );
}
