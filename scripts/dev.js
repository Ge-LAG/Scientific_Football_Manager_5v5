// Lance le serveur Node (API + WebSocket) et Vite en parallèle pour le développement.
// Les deux processus sont des `node` lancés directement (sans shell, y compris sous Windows) : kill() arrête bien le
// processus visé, au lieu d'un interpréteur de commandes qui laissait node/vite orphelins sur 8787/5173 (W-064 B16).
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
export const viteBin = () => { const dir = path.dirname(require.resolve("vite/package.json")); return path.join(dir, require("vite/package.json").bin.vite); };
export const devCommands = () => [
  [process.execPath, ["--watch-path=./server", "--watch-path=./shared", "server/index.js"]],
  [process.execPath, [viteBin()]],
];

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const children = devCommands().map(([cmd, args]) => spawn(cmd, args, { stdio: "inherit", shell: false }));
  let stopping = false;
  const stop = () => { if (stopping) return; stopping = true; for (const c of children) c.kill(); process.exit(0); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
  for (const c of children) c.on("exit", code => { if (!stopping) { console.error(`[dev] un processus s'est arrêté (code ${code}) : arrêt de l'autre`); stop(); } });
}
