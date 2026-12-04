import { ExpoConfig } from "expo/config";

// Las claves llegan por variables de entorno (ver ../.env.example). Nunca se escriben aquí.
// La clave de Maps SDK móvil queda dentro del binario por diseño de Google: restrínjala en Google Cloud
// por nombre de paquete + SHA-1 (Android) y bundle id (iOS), y habilite solo "Maps SDK for Android/iOS".
const mapsKey = process.env.GOOGLE_MAPS_MOBILE_KEY ?? "";
// Versión: el flujo de GitHub Actions define APP_VERSION (0.1.N) y APP_VERSION_CODE (N, crece en cada push).
const version = process.env.APP_VERSION ?? "0.1.0";
const versionCode = parseInt(process.env.APP_VERSION_CODE ?? "1", 10);
// EAS Update (OTA): se activa solo si existe un proyecto de Expo (EAS_PROJECT_ID).
const easProjectId = process.env.EAS_PROJECT_ID;

const config: ExpoConfig = {
  name: "Alerta Armenia",
  slug: "alerta-armenia",
  scheme: "alertaarmenia",
  version,
  runtimeVersion: { policy: "fingerprint" },
  updates: easProjectId
    ? { url: `https://u.expo.dev/${easProjectId}`, enabled: true, checkAutomatically: "ON_LOAD", fallbackToCacheTimeout: 0,
        requestHeaders: { "expo-channel-name": "production" } }
    : { enabled: false },
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "dark",
  backgroundColor: "#0B0F14",
  ios: {
    bundleIdentifier: "co.alertaarmenia.app",
    supportsTablet: false,
    infoPlist: { UIBackgroundModes: ["location", "audio"] },
  },
  android: {
    package: "co.alertaarmenia.app",
    versionCode,
    adaptiveIcon: { foregroundImage: "./assets/android-icon-foreground.png", backgroundColor: "#0B0F14" },
    permissions: ["ACCESS_COARSE_LOCATION", "ACCESS_FINE_LOCATION", "ACCESS_BACKGROUND_LOCATION",
      "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_LOCATION", "POST_NOTIFICATIONS", "VIBRATE",
      "REQUEST_INSTALL_PACKAGES"], // para instalar actualizaciones descargadas de GitHub Releases
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    ["expo-location", {
      locationWhenInUsePermission: "Alerta Armenia usa tu ubicación para mostrarte reportes viales cercanos.",
      locationAlwaysAndWhenInUsePermission:
        "Para avisarte de reportes viales mientras usas otras apps (Waze, Google Maps, WhatsApp), Alerta Armenia necesita tu ubicación también en segundo plano. Puedes desactivarlo en Ajustes.",
      isIosBackgroundLocationEnabled: true,
      isAndroidBackgroundLocationEnabled: true,
      isAndroidForegroundServiceEnabled: true,
    }],
    ["expo-notifications", { color: "#FFB020" }],
    ["expo-image-picker", { photosPermission: "Para adjuntar una foto opcional a tu reporte.",
      cameraPermission: "Para tomar una foto opcional del incidente." }],
    ["react-native-maps", { androidGoogleMapsApiKey: mapsKey, iosGoogleMapsApiKey: mapsKey }],
    "./plugins/withReleaseSigning",
  ],
  experiments: { typedRoutes: false },
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? "http://10.0.2.2:8000",
    releasesRepo: process.env.RELEASES_REPO ?? "icaruswebservice-cyber/alerta-armenia",
    eas: easProjectId ? { projectId: easProjectId } : undefined,
  },
};

export default config;
