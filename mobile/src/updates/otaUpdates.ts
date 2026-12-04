/**
 * Actualizaciones silenciosas (OTA) con EAS Update: cambios de JavaScript, textos y estilos llegan sin
 * reinstalar. Se activan cuando el proyecto tiene EAS_PROJECT_ID y el repositorio tiene el secreto EXPO_TOKEN.
 * Con checkAutomatically=ON_LOAD la app descarga la versión nueva al abrirse y la aplica en el siguiente inicio;
 * aquí además se aplica de inmediato si la app está en la pantalla principal y no se está conduciendo.
 */
import * as Updates from "expo-updates";

export async function checkOta(applyNow: boolean): Promise<"none" | "downloaded" | "disabled"> {
  if (__DEV__ || !Updates.isEnabled) return "disabled";
  try {
    const r = await Updates.checkForUpdateAsync();
    if (!r.isAvailable) return "none";
    await Updates.fetchUpdateAsync();
    if (applyNow) await Updates.reloadAsync();
    return "downloaded";
  } catch {
    return "none";
  }
}
