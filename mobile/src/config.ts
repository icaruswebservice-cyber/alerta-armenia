import Constants from "expo-constants";

export const API_URL: string = (process.env.EXPO_PUBLIC_API_URL as string | undefined) ?? (Constants.expoConfig?.extra?.apiUrl as string) ?? "http://10.0.2.2:8000";
export const WS_URL = API_URL.replace(/^http/, "ws") + "/ws/incidents";
export const FETCH_RADIUS_M = 15000; // se descargan incidentes en 15 km; las alertas usan el radio del usuario
