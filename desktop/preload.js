// Sin APIs de Node en la página: solo un puente mínimo para guardar la clave del mapa en el equipo.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("alertaDesktop", {
  platform: process.platform,
  /** La geolocalización de Electron usa el servicio de Google y lee la clave al arrancar (GOOGLE_API_KEY). */
  setMapsKey: (key, relaunch) => ipcRenderer.invoke("maps-key:set", String(key || ""), !!relaunch),
});
