import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";

/** URL de la API definida al compilar (EXPO_PUBLIC_API_URL). Se puede cambiar en Ajustes → Servidor. */
export const BUILD_API_URL: string =
  (process.env.EXPO_PUBLIC_API_URL as string | undefined) ?? (Constants.expoConfig?.extra?.apiUrl as string) ?? "http://10.0.2.2:8000";
export const FETCH_RADIUS_M = 15000; // se descargan incidentes en 15 km; las alertas usan el radio del usuario
export const RELEASES_REPO = (Constants.expoConfig?.extra?.releasesRepo as string) ?? "icaruswebservice-cyber/alerta-armenia";

const KEY = "aa.apiUrl";
let cached: string | null = null;

export async function getApiUrl(): Promise<string> {
  if (cached) return cached;
  cached = ((await AsyncStorage.getItem(KEY)) || BUILD_API_URL).replace(/\/+$/, "");
  return cached;
}

export async function setApiUrl(url: string | null) {
  const clean = url?.trim().replace(/\/+$/, "") || null;
  if (clean) await AsyncStorage.setItem(KEY, clean);
  else await AsyncStorage.removeItem(KEY);
  cached = clean || BUILD_API_URL;
}

export async function getWsUrl(): Promise<string> {
  return (await getApiUrl()).replace(/^http/, "ws") + "/ws/incidents";
}
