// Copia el build del panel (admin/dist) dentro de la app de escritorio.
const fs = require("fs");
const path = require("path");
const src = path.resolve(__dirname, "../../admin/dist");
const dst = path.resolve(__dirname, "../web");
if (!fs.existsSync(path.join(src, "index.html"))) {
  console.error("Falta admin/dist. Ejecute primero: cd admin && npm ci && npm run build");
  process.exit(1);
}
fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(src, dst, { recursive: true });
console.log("Panel copiado en desktop/web");
