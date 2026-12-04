// Sin APIs de Node en la página: el panel funciona igual que en la web.
const { contextBridge } = require("electron");
contextBridge.exposeInMainWorld("alertaDesktop", { platform: process.platform });
