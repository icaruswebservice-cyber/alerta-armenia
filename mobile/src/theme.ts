import { Category } from "./alerts/types";

export const colors = {
  bg: "#0B0F14",
  panel: "#131A22",
  panelAlt: "#1B2430",
  border: "#263242",
  text: "#E8EEF5",
  muted: "#8A9BB0",
  accent: "#FFB020",
  danger: "#FF4D4F",
  ok: "#2ECC71",
  info: "#3BA7FF",
};

export const categoryColor: Record<Category, string> = {
  operativo: "#3BA7FF",
  accidente: "#FF4D4F",
  congestion: "#FF8A00",
  cierre: "#C643FC",
  obra: "#FFC93C",
  vehiculo_detenido: "#9AA5B1",
  peligro: "#FF6B6B",
  otro: "#7ED6A5",
};

/** Glifos simples (sin dependencias de fuentes de íconos). */
export const categoryGlyph: Record<Category, string> = {
  operativo: "👮",
  accidente: "💥",
  congestion: "🚗",
  cierre: "⛔",
  obra: "🚧",
  vehiculo_detenido: "🛑",
  peligro: "⚠️",
  otro: "📍",
};

/** Estilo oscuro para Google Maps (Android / iOS con PROVIDER_GOOGLE). Deja visibles tiendas y lugares de Google. */
export const darkMapStyle = [
  { elementType: "geometry", stylers: [{ color: "#0f1620" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#8a9bb0" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#0b0f14" }] },
  { featureType: "poi", elementType: "geometry", stylers: [{ color: "#16212d" }] },
  { featureType: "poi", elementType: "labels.text.fill", stylers: [{ color: "#c9a560" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#13261c" }] },
  { featureType: "transit", elementType: "geometry", stylers: [{ color: "#1d2733" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#1f2a37" }] },
  { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#263242" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#34465c" }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#b6c3d1" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0a1a2a" }] },
  { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#263242" }] },
];
