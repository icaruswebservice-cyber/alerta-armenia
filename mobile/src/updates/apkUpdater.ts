/**
 * Actualización del instalador (APK) desde GitHub Releases, para la app distribuida fuera de Google Play.
 * Android no permite instalar en silencio fuera de una tienda: la app descarga el APK nuevo y abre el
 * instalador del sistema; el usuario solo toca "Actualizar". Se conservan la sesión y los ajustes.
 * Los cambios que no tocan código nativo llegan además en silencio por EAS Update (ver otaUpdates.ts).
 */
import * as Application from "expo-application";
import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";
import { Platform } from "react-native";

import { RELEASES_REPO } from "../config";

export interface ApkRelease {
  versionCode: number;
  versionName: string;
  url: string;
  sizeBytes: number;
  notes: string;
}

/** Nombre del asset: alerta-armenia-<versionCode>.apk (lo genera el flujo de GitHub Actions). */
export function parseApkAsset(name: string): number | null {
  const m = /^alerta-armenia-(\d+)\.apk$/.exec(name);
  return m ? parseInt(m[1], 10) : null;
}

export function currentVersionCode(): number {
  return parseInt(Application.nativeBuildVersion ?? "0", 10) || 0;
}

export async function findApkUpdate(): Promise<ApkRelease | null> {
  if (Platform.OS !== "android") return null;
  const r = await fetch(`https://api.github.com/repos/${RELEASES_REPO}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!r.ok) return null;
  const rel = await r.json();
  for (const a of rel.assets ?? []) {
    const code = parseApkAsset(a.name);
    if (code && code > currentVersionCode()) {
      return { versionCode: code, versionName: String(rel.tag_name ?? "").replace(/^v/, ""), url: a.browser_download_url,
        sizeBytes: a.size ?? 0, notes: String(rel.body ?? "").slice(0, 600) };
    }
  }
  return null;
}

export async function downloadAndInstall(rel: ApkRelease, onProgress: (fraction: number) => void) {
  const target = `${FileSystem.cacheDirectory}alerta-armenia-${rel.versionCode}.apk`;
  const dl = FileSystem.createDownloadResumable(rel.url, target, {}, (p) => {
    if (p.totalBytesExpectedToWrite > 0) onProgress(p.totalBytesWritten / p.totalBytesExpectedToWrite);
  });
  const res = await dl.downloadAsync();
  if (!res || res.status !== 200) throw new Error("No se pudo descargar la actualización");
  const contentUri = await FileSystem.getContentUriAsync(res.uri);
  await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
    data: contentUri,
    type: "application/vnd.android.package-archive",
    flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
  });
}
