// Précompression du client construit (W-064 A3), lancée par « npm run build » après Vite : pour chaque fichier texte
// de dist/ (JS, CSS, JSON, SVG, manifeste…) d'au moins 1 Kio, écrit à côté une variante Brotli (.br, qualité 11)
// et gzip (.gz, niveau 9) quand elle fait gagner au moins 10 %. Le serveur (server/index.js) choisit la variante
// selon Accept-Encoding ; les médias (mp3, png, woff2…) ne sont jamais compressés et gardent leurs plages d'octets.
// Les pages HTML sont exclues : réécrites à chaque requête (aperçus de partage), elles sont compressées à la volée.
//   node scripts/compress-dist.mjs [dossier=dist]
import { promises as fsp } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, gzip, constants as zc } from "node:zlib";
import { fileURLToPath } from "node:url";
import { COMPRESSIBLE_EXT, MIN_COMPRESS_BYTES } from "../server/compress.js";

const br = promisify(brotliCompress), gz = promisify(gzip);
const SKIP_EXT = new Set([".html", ".br", ".gz"]);

async function listFiles(dir) {
  const out = [];
  for (const ent of await fsp.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...await listFiles(p));
    else if (ent.isFile()) out.push(p);
  }
  return out;
}

/**
 * @returns {{ files: number, bytes: number, br: number, gz: number, skipped: number }} — tailles totales avant et
 * après (une variante non retenue compte pour la taille d'origine : c'est ce qui serait envoyé).
 */
export async function precompressDir(dir, { minBytes = MIN_COMPRESS_BYTES, minGain = 0.1, brotliQuality = 11, gzipLevel = 9, concurrency = 4 } = {}) {
  const files = (await listFiles(dir)).filter(f => { const ext = path.extname(f).toLowerCase(); return COMPRESSIBLE_EXT.has(ext) && !SKIP_EXT.has(ext); });
  const sum = { files: 0, bytes: 0, br: 0, gz: 0, skipped: 0 };
  let next = 0;
  async function worker() {
    while (next < files.length) {
      const file = files[next++];
      const buf = await fsp.readFile(file);
      if (buf.length < minBytes) {
        sum.skipped++;
        await Promise.all([fsp.rm(file + ".br", { force: true }), fsp.rm(file + ".gz", { force: true })]); // jamais de variante périmée
        continue;
      }
      const [b, g] = await Promise.all([
        br(buf, { params: { [zc.BROTLI_PARAM_QUALITY]: brotliQuality, [zc.BROTLI_PARAM_MODE]: zc.BROTLI_MODE_TEXT, [zc.BROTLI_PARAM_SIZE_HINT]: buf.length } }),
        gz(buf, { level: gzipLevel }),
      ]);
      sum.files++; sum.bytes += buf.length;
      for (const [suffix, data, key] of [[".br", b, "br"], [".gz", g, "gz"]]) {
        if (data.length <= buf.length * (1 - minGain)) { await fsp.writeFile(file + suffix, data); sum[key] += data.length; }
        else { await fsp.rm(file + suffix, { force: true }); sum[key] += buf.length; }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return sum;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const dir = path.resolve(ROOT, process.argv[2] || "dist");
  const t0 = Date.now();
  const s = await precompressDir(dir);
  const mo = n => (n / 1048576).toFixed(2).replace(".", ",");
  console.log(`précompression : ${s.files} fichiers, ${mo(s.bytes)} Mo → brotli ${mo(s.br)} Mo, gzip ${mo(s.gz)} Mo (${s.skipped} petits fichiers laissés tels quels, ${Date.now() - t0} ms)`);
}
