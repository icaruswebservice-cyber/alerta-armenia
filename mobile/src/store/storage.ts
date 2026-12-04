import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

import { AlertSettings, DEFAULT_SETTINGS, Memory } from "../alerts/engine";
import { Incident } from "../alerts/types";

const K = { settings: "aa.settings.v1", memory: "aa.memory.v1", incidents: "aa.incidents.v1", token: "aa.token" };

export async function getToken(): Promise<string | null> {
  return SecureStore.getItemAsync(K.token);
}
export async function setToken(t: string | null) {
  if (t) await SecureStore.setItemAsync(K.token, t);
  else await SecureStore.deleteItemAsync(K.token);
}

export async function loadSettings(): Promise<AlertSettings> {
  const raw = await AsyncStorage.getItem(K.settings);
  if (!raw) return DEFAULT_SETTINGS;
  const s = JSON.parse(raw);
  return { ...DEFAULT_SETTINGS, ...s, categories: { ...DEFAULT_SETTINGS.categories, ...(s.categories || {}) } };
}
export async function saveSettings(s: AlertSettings) {
  await AsyncStorage.setItem(K.settings, JSON.stringify(s));
}

export async function loadMemory(): Promise<Memory> {
  const raw = await AsyncStorage.getItem(K.memory);
  return raw ? JSON.parse(raw, (_k, v) => (v === "Infinity" ? Infinity : v)) : {};
}
export async function saveMemory(m: Memory) {
  await AsyncStorage.setItem(K.memory, JSON.stringify(m, (_k, v) => (v === Infinity ? "Infinity" : v)));
}

export interface CachedIncidents {
  at: number;
  lat: number;
  lon: number;
  items: Incident[];
}
export async function loadCachedIncidents(): Promise<CachedIncidents | null> {
  const raw = await AsyncStorage.getItem(K.incidents);
  return raw ? JSON.parse(raw) : null;
}
export async function saveCachedIncidents(c: CachedIncidents) {
  await AsyncStorage.setItem(K.incidents, JSON.stringify(c));
}
