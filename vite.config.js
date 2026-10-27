import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildInfo } from "./server/version.js";

// Version de l'application et commit (W-064 A2) : figés au build, injectés dans le client (__APP_VERSION__,
// __APP_COMMIT__, __APP_BUILT_AT__) et écrits dans dist/version.json, que le serveur relit au démarrage pour
// renvoyer la même version dans /api/health et dans welcome.
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const info = buildInfo({ root: ROOT });
const versionFile = () => ({
  name: "pss-version-json",
  apply: "build",
  generateBundle() { this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify(info, null, 2) + "\n" }); },
});

// En développement, l'API et le WebSocket sont relayés vers le serveur Node (port 8787).
export default defineConfig({
  plugins: [react(), versionFile()],
  define: { __APP_VERSION__: JSON.stringify(info.version), __APP_COMMIT__: JSON.stringify(info.commit), __APP_BUILT_AT__: JSON.stringify(info.builtAt) },
  server: { port: 5173, proxy: { "/api": "http://localhost:8787", "/ws": { target: "ws://localhost:8787", ws: true } } },
  build: { outDir: "dist", chunkSizeWarningLimit: 1200 },
  // workers en modules ES (portraits de carte rendus hors du fil principal, src/ui/headshotWorker.js — W-062 A5)
  worker: { format: "es" },
});
