/**
 * Dos motores de mapa con la misma interfaz:
 *  - Google Maps JavaScript API (si hay clave de navegador): tiendas y lugares de Google, tráfico en vivo
 *    y búsqueda de lugares (Places API New).
 *  - Leaflet + OpenStreetMap (sin clave): mapa base con los puntos de interés que dibuja OSM.
 */
import L from "leaflet";
import { CAT_COLOR, CATEGORIES, type Incident } from "../api";

export interface Me { lat: number; lon: number; accuracy: number }
export interface Place { id: string; name: string; address: string; lat: number; lon: number; kind?: string; url?: string }

export interface MapAdapter {
  readonly kind: "google" | "osm";
  center(lat: number, lon: number, zoom?: number): void;
  getCenter(): { lat: number; lon: number };
  setMe(me: Me | null): void;
  setIncidents(list: Incident[], onClick: (i: Incident) => void): void;
  setPlaces(list: Place[]): void;
  setTraffic(on: boolean): void;
  setRoute(pts: { lat: number; lon: number }[] | null, dest: { lat: number; lon: number } | null): void;
  onPick(cb: (lat: number, lon: number) => void): void;
  onUserMove(cb: () => void): void;
  destroy(): void;
}

export const ARMENIA = { lat: 4.5339, lon: -75.6811 };

const GLYPH: Record<string, string> = {
  operativo: "👮", accidente: "💥", congestion: "🚗", cierre: "⛔", obra: "🚧", vehiculo_detenido: "🛑", peligro: "⚠️", otro: "📍",
};

function incidentSvg(i: Incident): string {
  const c = CAT_COLOR[i.category] ?? "#999";
  const r = i.status === "confirmado" ? 20 : 17;
  const s = r * 2 + 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}"><circle cx="${s / 2}" cy="${s / 2}" r="${r}" fill="${c}" fill-opacity="${i.status === "posiblemente_activo" ? 0.55 : 0.95}" stroke="#0B0F14" stroke-width="3"/><text x="50%" y="54%" text-anchor="middle" dominant-baseline="middle" font-size="${r}">${GLYPH[i.category] ?? "📍"}</text></svg>`;
}
const svgUrl = (svg: string) => "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg);
const title = (i: Incident) => `${CATEGORIES[i.category]}${i.location_text ? " · " + i.location_text : ""}`;

/** Estilo oscuro que SÍ deja ver tiendas, restaurantes y demás lugares de Google. */
const DARK_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#121a24" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#9fb0c3" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#0b0f14" }] },
  { featureType: "poi", elementType: "geometry", stylers: [{ color: "#16212d" }] },
  { featureType: "poi", elementType: "labels.text.fill", stylers: [{ color: "#c9a560" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#13261c" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#223041" }] },
  { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#2a394c" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#3a4f68" }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#c3cfdc" }] },
  { featureType: "transit", elementType: "geometry", stylers: [{ color: "#1d2733" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0a1a2a" }] },
];

let authFailureCb: (() => void) | null = null;
/** Google avisa de una clave inválida incluso después de crear el mapa: permite pasar a OpenStreetMap. */
export function onGoogleAuthFailure(cb: (() => void) | null) { authFailureCb = cb; }

let googleLoad: Promise<void> | null = null;
let googleLoadKey = "";
/** Carga el script oficial de Google Maps una sola vez. Rechaza si la clave es inválida o la API no está habilitada. */
export function loadGoogleMaps(key: string): Promise<void> {
  if (googleLoad && googleLoadKey === key) return googleLoad;
  googleLoadKey = key;
  googleLoad = new Promise<void>((resolve, reject) => {
    const w = window as unknown as Record<string, unknown>;
    w.gm_authFailure = () => {
      reject(new Error(GOOGLE_KEY_ERROR));
      authFailureCb?.();
    };
    w.__aaGoogleReady = () => resolve();
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&language=es&region=CO&libraries=places&loading=async&callback=__aaGoogleReady`;
    s.async = true;
    s.onerror = () => reject(new Error("No se pudo descargar Google Maps (¿sin internet?)."));
    document.head.appendChild(s);
  });
  googleLoad.catch(() => { googleLoad = null; });
  return googleLoad;
}

export const GOOGLE_KEY_ERROR = "Google rechazó la clave del mapa (revisa que Maps JavaScript API esté habilitada, la facturación y las restricciones de la clave). Se muestra OpenStreetMap.";

export function createGoogleAdapter(el: HTMLElement): MapAdapter {
  const map = new google.maps.Map(el, {
    center: { lat: ARMENIA.lat, lng: ARMENIA.lon },
    zoom: 14,
    styles: DARK_STYLE,
    clickableIcons: true, // clic en una tienda/lugar abre su ficha de Google
    disableDefaultUI: true,
    zoomControl: true,
    zoomControlOptions: { position: google.maps.ControlPosition.RIGHT_BOTTOM },
    mapTypeControl: false,
    streetViewControl: false,
    fullscreenControl: false,
    gestureHandling: "greedy",
  });
  const traffic = new google.maps.TrafficLayer();
  let meDot: google.maps.Marker | null = null;
  let meCircle: google.maps.Circle | null = null;
  let incs: google.maps.Marker[] = [];
  let places: google.maps.Marker[] = [];
  let routeLine: google.maps.Polyline | null = null;
  let destMarker: google.maps.Marker | null = null;
  const info = new google.maps.InfoWindow();
  return {
    kind: "google",
    center: (lat, lon, zoom) => { map.panTo({ lat, lng: lon }); if (zoom) map.setZoom(zoom); },
    getCenter: () => { const c = map.getCenter()!; return { lat: c.lat(), lon: c.lng() }; },
    setMe(me) {
      if (!me) { meDot?.setMap(null); meCircle?.setMap(null); meDot = meCircle = null; return; }
      const pos = { lat: me.lat, lng: me.lon };
      if (!meDot) {
        meDot = new google.maps.Marker({ map, zIndex: 9999, title: "Estás aquí", icon: { path: google.maps.SymbolPath.CIRCLE, scale: 8, fillColor: "#3BA7FF", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 3 } });
        meCircle = new google.maps.Circle({ map, fillColor: "#3BA7FF", fillOpacity: 0.12, strokeColor: "#3BA7FF", strokeOpacity: 0.4, strokeWeight: 1, clickable: false });
      }
      meDot.setPosition(pos);
      meCircle!.setCenter(pos);
      meCircle!.setRadius(Math.min(me.accuracy, 5000));
    },
    setIncidents(list, onClick) {
      incs.forEach((m) => m.setMap(null));
      incs = list.filter((i) => i.lat != null && i.lon != null).map((i) => {
        const m = new google.maps.Marker({ map, position: { lat: i.lat!, lng: i.lon! }, title: title(i), zIndex: 500, icon: { url: svgUrl(incidentSvg(i)) } });
        m.addListener("click", () => onClick(i));
        return m;
      });
    },
    setPlaces(list) {
      places.forEach((m) => m.setMap(null));
      places = list.map((p) => {
        const m = new google.maps.Marker({ map, position: { lat: p.lat, lng: p.lon }, title: p.name, zIndex: 400 });
        m.addListener("click", () => {
          info.setContent(`<div style="color:#111;max-width:240px"><b>${escapeHtml(p.name)}</b><br><small>${escapeHtml(p.address)}</small>${p.url ? `<br><a href="${p.url}" target="_blank" rel="noreferrer">Ver en Google Maps</a>` : ""}</div>`);
          info.open({ map, anchor: m });
        });
        return m;
      });
    },
    setTraffic: (on) => traffic.setMap(on ? map : null),
    setRoute(pts, dest) {
      routeLine?.setMap(null);
      destMarker?.setMap(null);
      routeLine = destMarker = null;
      if (pts && pts.length > 1) {
        routeLine = new google.maps.Polyline({ map, path: pts.map((p) => ({ lat: p.lat, lng: p.lon })), strokeColor: "#3BA7FF", strokeWeight: 7, strokeOpacity: 0.9, zIndex: 300 });
        const b = new google.maps.LatLngBounds();
        pts.forEach((p) => b.extend({ lat: p.lat, lng: p.lon }));
        map.fitBounds(b, 80);
      }
      if (dest) destMarker = new google.maps.Marker({ map, position: { lat: dest.lat, lng: dest.lon }, title: "Destino", zIndex: 600 });
    },
    onPick: (cb) => { map.addListener("rightclick", (e: google.maps.MapMouseEvent) => e.latLng && cb(e.latLng.lat(), e.latLng.lng())); },
    onUserMove: (cb) => { map.addListener("dragstart", cb); },
    destroy() { incs.forEach((m) => m.setMap(null)); places.forEach((m) => m.setMap(null)); meDot?.setMap(null); meCircle?.setMap(null); },
  };
}

/** Busca lugares con Places API (New) desde el navegador. */
export async function googleSearchPlaces(query: string, near: { lat: number; lon: number }): Promise<Place[]> {
  const { Place } = (await google.maps.importLibrary("places")) as google.maps.PlacesLibrary;
  const { places } = await Place.searchByText({
    textQuery: query,
    fields: ["id", "displayName", "formattedAddress", "location", "googleMapsURI", "primaryTypeDisplayName"],
    locationBias: { center: { lat: near.lat, lng: near.lon }, radius: 15000 },
    language: "es",
    region: "co",
    maxResultCount: 12,
  });
  return places.filter((p) => p.location).map((p) => ({
    id: p.id, name: p.displayName ?? "Lugar", address: p.formattedAddress ?? "", lat: p.location!.lat(), lon: p.location!.lng(),
    kind: p.primaryTypeDisplayName ?? undefined, url: p.googleMapsURI ?? undefined,
  }));
}

/** Ubicación aproximada (wifi/IP) con Geolocation API de Google, para PCs sin GPS ni servicio de ubicación. */
export async function googleApproxLocation(key: string): Promise<Me> {
  const r = await fetch(`https://www.googleapis.com/geolocation/v1/geolocate?key=${encodeURIComponent(key)}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ considerIp: true }),
  });
  if (!r.ok) throw new Error(`Geolocation API ${r.status}`);
  const b = await r.json();
  return { lat: b.location.lat, lon: b.location.lng, accuracy: b.accuracy };
}

export function createLeafletAdapter(el: HTMLElement): MapAdapter {
  const map = L.map(el, { zoomControl: false, attributionControl: true }).setView([ARMENIA.lat, ARMENIA.lon], 14);
  L.control.zoom({ position: "bottomright" }).addTo(map);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, className: "osm-dark",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const incLayer = L.layerGroup().addTo(map);
  const placeLayer = L.layerGroup().addTo(map);
  let meDot: L.CircleMarker | null = null;
  let meCircle: L.Circle | null = null;
  const routeLayer = L.layerGroup().addTo(map);
  return {
    kind: "osm",
    center: (lat, lon, zoom) => map.setView([lat, lon], zoom ?? map.getZoom()),
    getCenter: () => { const c = map.getCenter(); return { lat: c.lat, lon: c.lng }; },
    setMe(me) {
      if (!me) { meDot?.remove(); meCircle?.remove(); meDot = meCircle = null; return; }
      if (!meDot) {
        meCircle = L.circle([me.lat, me.lon], { radius: me.accuracy, color: "#3BA7FF", weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
        meDot = L.circleMarker([me.lat, me.lon], { radius: 8, color: "#fff", weight: 3, fillColor: "#3BA7FF", fillOpacity: 1 }).bindTooltip("Estás aquí").addTo(map);
      }
      meDot.setLatLng([me.lat, me.lon]);
      meCircle!.setLatLng([me.lat, me.lon]).setRadius(Math.min(me.accuracy, 5000));
    },
    setIncidents(list, onClick) {
      incLayer.clearLayers();
      for (const i of list) {
        if (i.lat == null || i.lon == null) continue;
        const icon = L.icon({ iconUrl: svgUrl(incidentSvg(i)), iconSize: [40, 40], iconAnchor: [20, 20] });
        L.marker([i.lat, i.lon], { icon, title: title(i) }).on("click", () => onClick(i)).addTo(incLayer);
      }
    },
    setPlaces(list) {
      placeLayer.clearLayers();
      for (const p of list) {
        L.circleMarker([p.lat, p.lon], { radius: 7, color: "#111", weight: 2, fillColor: "#FFB020", fillOpacity: 1 })
          .bindPopup(`<b>${escapeHtml(p.name)}</b><br><small>${escapeHtml(p.address)}</small>`).addTo(placeLayer);
      }
    },
    setTraffic: () => undefined, // OpenStreetMap no tiene capa de tráfico en vivo
    setRoute(pts, dest) {
      routeLayer.clearLayers();
      if (pts && pts.length > 1) {
        const line = L.polyline(pts.map((p) => [p.lat, p.lon] as L.LatLngTuple), { color: "#3BA7FF", weight: 7, opacity: 0.9 }).addTo(routeLayer);
        map.fitBounds(line.getBounds(), { padding: [60, 60] });
      }
      if (dest) L.circleMarker([dest.lat, dest.lon], { radius: 9, color: "#fff", weight: 3, fillColor: "#2ECC71", fillOpacity: 1 }).bindTooltip("Destino").addTo(routeLayer);
    },
    onPick: (cb) => { map.on("contextmenu", (e: L.LeafletMouseEvent) => cb(e.latlng.lat, e.latlng.lng)); },
    onUserMove: (cb) => { map.on("dragstart", cb); },
    destroy: () => map.remove(),
  };
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Polilínea codificada de Google → puntos. */
export function decodePolyline(encoded: string): { lat: number; lon: number }[] {
  const pts: { lat: number; lon: number }[] = [];
  let idx = 0, lat = 0, lon = 0;
  while (idx < encoded.length) {
    for (let which = 0; which < 2; which++) {
      let shift = 0, result = 0, b: number;
      do {
        b = encoded.charCodeAt(idx++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += delta; else lon += delta;
    }
    pts.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return pts;
}
