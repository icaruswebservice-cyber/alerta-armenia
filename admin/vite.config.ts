import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base relativa: el mismo build sirve en web (Nginx) y dentro de la app de escritorio (Electron).
export default defineConfig({
  base: "./",
  plugins: [react()],
});
