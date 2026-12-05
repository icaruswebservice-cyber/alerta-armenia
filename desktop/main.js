/**
 * App de escritorio del panel administrativo.
 * - Sirve el panel desde app://panel (origen fijo, para configurar CORS en la API: CORS_ORIGINS=app://panel).
 * - Se actualiza sola: electron-updater consulta los Releases de GitHub, descarga en segundo plano e instala
 *   al cerrar (o al tocar "Reiniciar ahora"). Funciona en Windows (instalador NSIS) y Linux (AppImage).
 *   En macOS la actualización automática exige firmar la app con una cuenta de Apple Developer.
 */
const { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell, Menu } = require("electron");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { autoUpdater } = require("electron-updater");

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

const WEB_ROOT = path.join(__dirname, "web");
let win;

/*
 * Ubicación: en Electron, navigator.geolocation usa el servicio de geolocalización de Google y necesita
 * process.env.GOOGLE_API_KEY ANTES de abrir la ventana (https://www.electronjs.org/docs/api/environment-variables).
 * La clave la pega el usuario en Ajustes (o la publica el servidor); se guarda en la carpeta de datos de la app,
 * nunca en el código. Sin clave, el mapa funciona y pide permiso igual, pero la ubicación puede no estar disponible.
 */
const KEY_FILE = () => path.join(app.getPath("userData"), "maps-key.txt");
function loadMapsKey() {
  try {
    const k = fs.readFileSync(KEY_FILE(), "utf8").trim();
    if (k && !process.env.GOOGLE_API_KEY) process.env.GOOGLE_API_KEY = k;
  } catch { /* sin clave guardada */ }
}
ipcMain.handle("maps-key:set", (_e, key, relaunch) => {
  const prev = (() => { try { return fs.readFileSync(KEY_FILE(), "utf8").trim(); } catch { return ""; } })();
  if (key === prev) return false;
  if (key) fs.writeFileSync(KEY_FILE(), key, { mode: 0o600 });
  else fs.rmSync(KEY_FILE(), { force: true });
  if (relaunch) { app.relaunch(); app.exit(0); }
  return true;
});

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: "#0B0F14",
    title: "Alerta Armenia",
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadURL("app://panel/index.html");
  // Enlaces externos (fotos, documentación) en el navegador del sistema
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
}

function setupUpdates() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("update-downloaded", async (info) => {
    const r = await dialog.showMessageBox(win, {
      type: "info",
      buttons: ["Reiniciar ahora", "Más tarde"],
      defaultId: 0,
      title: "Actualización lista",
      message: `La versión ${info.version} de Alerta Armenia Panel está lista.`,
      detail: "Se instalará al reiniciar. Si eliges “Más tarde”, se instalará cuando cierres la aplicación.",
    });
    if (r.response === 0) autoUpdater.quitAndInstall();
  });
  autoUpdater.on("error", (e) => console.error("Actualización:", e?.message));
  autoUpdater.checkForUpdates().catch(() => undefined);
  setInterval(() => autoUpdater.checkForUpdates().catch(() => undefined), 4 * 60 * 60 * 1000);
}

app.whenReady().then(() => {
  loadMapsKey();
  // Solo se concede la ubicación (y notificaciones) a la propia app; nada más.
  const allowed = new Set(["geolocation", "notifications"]);
  const ours = (url) => typeof url === "string" && url.startsWith("app://panel");
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(allowed.has(perm) && ours(wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((_wc, perm, origin) => allowed.has(perm) && ours(origin));
  protocol.handle("app", (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(WEB_ROOT, decodeURIComponent(pathname)));
    if (!file.startsWith(WEB_ROOT)) return new Response("No permitido", { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: "Archivo", submenu: [{ role: "reload", label: "Recargar" }, { role: "toggleDevTools", label: "Herramientas" }, { type: "separator" }, { role: "quit", label: "Salir" }] },
      { label: "Ayuda", submenu: [
        { label: "Buscar actualizaciones", click: () => autoUpdater.checkForUpdates().then((r) => {
          if (!r || !r.isUpdateAvailable) dialog.showMessageBox(win, { message: `Tienes la última versión (${app.getVersion()}).` });
        }).catch((e) => dialog.showMessageBox(win, { type: "error", message: `No se pudo comprobar: ${e.message}` })) },
        { label: `Versión ${app.getVersion()}`, enabled: false },
      ] },
    ]),
  );
  createWindow();
  setupUpdates();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
