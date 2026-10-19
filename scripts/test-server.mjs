// Serveur de test jetable pour les vérifications navigateur (méthode : jamais le serveur de recette ni data/ réel).
// Port 8791 par défaut (cible des scripts smoke), données dans .test-data/, sert le build dist/.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../server/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT) || 8791;
const dataFile = path.join(ROOT, ".test-data", `test-${port}.json`);
const app = await createServer({ port, host: "127.0.0.1", dataFile });
console.log(`Serveur de test : http://localhost:${app.port} (données jetables : ${dataFile})`);
