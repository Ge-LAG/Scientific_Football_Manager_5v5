// W-064 A6 — docs/PRODUCTION.md (français) reste fidèle au dépôt : toutes les variables que le serveur lit, chemins
// et commandes npm qui existent, options de la porte de qualité acceptées, capacité identique au guide d'hébergement,
// et la liste explicite des actions réservées au PO (chacune avec sa procédure ou son lien).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../server/config.js";
import { parseArgs } from "../scripts/ci-local.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = f => readFileSync(path.join(ROOT, f), "utf8");
const doc = read("docs/PRODUCTION.md");
const section = n => doc.split(/^## /m).find(s => s.startsWith(`${n}. `)) || "";

test("variables d'environnement : chacune de celles que lit le serveur est documentée (PRODUCTION.md et .env.example)", () => {
  const seen = new Set();
  loadConfig(new Proxy({}, { get: (_, k) => { if (typeof k === "string") seen.add(k); return undefined; } }));
  assert.ok(seen.has("TRUST_PROXY") && seen.has("MIGRATION_BACKUP_DAYS"), [...seen].join(","));
  // lues directement au lancement (server/index.js, server/version.js) et par la copie hors site
  for (const k of ["PORT", "HOST", "DATA_DIR", "DATA_FILE", "ENV_FILE", "PUBLIC_URL", "APP_COMMIT", "OFFSITE_TOOL", "OFFSITE_REMOTE", "OFFSITE_KEEP_DAYS"]) seen.add(k);
  const env = read(".env.example");
  for (const k of seen) {
    assert.match(doc, new RegExp("`" + k + "`"), `PRODUCTION.md : ${k}`);
    assert.match(env, new RegExp(`\\b${k}\\b`), `.env.example : ${k}`);
  }
  assert.match(read("deploy/HOSTINGER.md"), /`MIGRATION_BACKUP_DAYS` \| `30`/);
});

test("chemins cités : tous existent dans le dépôt ; commandes npm citées : toutes définies", () => {
  const paths = new Set([...doc.matchAll(/(?<![\w/.-])((?:deploy|scripts|src|server|shared|docs|tests|\.method)\/[\w./-]*[\w-])/g)].map(m => m[1]).filter(p => !/<|…/.test(p)));
  assert.ok(paths.size >= 15, [...paths].join(" "));
  for (const p of paths) assert.ok(existsSync(path.join(ROOT, p)) || existsSync(path.join(ROOT, "docs", p)), `chemin cité absent : ${p}`);
  for (const p of ["deploy/HOSTINGER.md", "deploy/nginx.conf", "deploy/ecosystem.config.cjs", "deploy/lableague.service", "scripts/ci-local.mjs", "scripts/backup-offsite.mjs", "scripts/load-test.mjs", "src/pages/legal/identity.js"]) assert.ok(paths.has(p), `non cité : ${p}`);
  const scripts = JSON.parse(read("package.json")).scripts;
  for (const [, name] of doc.matchAll(/npm run ([\w:-]+)/g)) assert.ok(scripts[name], `npm run ${name}`);
  assert.equal(scripts["ci:local"], "node scripts/ci-local.mjs");
  assert.equal(scripts["smoke:legal"], "node scripts/smoke-legal.mjs");
  // liens internes du sommaire : une ancre par section
  for (const [, n] of doc.matchAll(/^\d+\. \[[^\]]+\]\(#(\d+)-/gm)) assert.ok(section(n), `section ${n}`);
});

test("porte de qualité : étapes et options décrites = celles du script", () => {
  const s = section(3);
  for (const step of ["test", "build", "method", "server", "http", "smoke"]) assert.match(s, new RegExp("\\| `" + step + "` \\|"), step);
  const flags = [...new Set([...s.matchAll(/(?<![\w-])(--[a-z][a-z-]+)/g)].map(m => m[1]))].filter(f => !["--include", "--project-ready"].includes(f)); // options de npm ci et de method.py
  assert.ok(flags.length >= 10, flags.join(" "));
  const sample = { "--port": "8794", "--smoke": "none", "--slow": "2", "--skip": "test", "--only": "http", "--retries": "1", "--report": "r.json", "--out": "x", "--timeout-min": "5" };
  for (const f of flags) assert.doesNotThrow(() => parseArgs(f in sample ? [f, sample[f]] : [f]), f);
  assert.throws(() => parseArgs(["--port", "8787"]), /serveur réel/, "8787 refusé, comme le dit le guide");
  assert.match(s, /8787, le serveur réel, est refusé/);
});

test("capacité : mêmes chiffres que le guide d'hébergement (mesures du 20/10/2026)", () => {
  // PRODUCTION.md : « | Arène, … | ≈ 40 | … » ; HOSTINGER.md : colonne en gras « **≈ 40** »
  const here = [...section(9).matchAll(/^\| (?:Arène|Manager)[^|]*\| ≈ (\d+)/gm)].map(m => Number(m[1]));
  const hosting = [...read("deploy/HOSTINGER.md").matchAll(/^\| (?:Arène|Manager)[^\n]*?\*\*≈ (\d+)\*\*/gm)].map(m => Number(m[1]));
  assert.equal(here.length, 4);
  assert.deepEqual(here, hosting);
  assert.ok(existsSync(path.join(ROOT, "docs/mesures/charge-2026-10-20.json")));
});

test("actions réservées au PO : liste explicite, chaque point avec sa procédure ou son lien", () => {
  const s = section(12);
  const rows = s.split("\n").filter(l => /^\| \d+ \|/.test(l));
  assert.ok(rows.length >= 18, `${rows.length} actions`);
  for (const r of rows) {
    const cells = r.split("|").map(c => c.trim());
    assert.ok(cells[3] && (/https:\/\//.test(cells[3]) || /`[^`]+`/.test(cells[3]) || /→/.test(cells[3])), `procédure ou lien manquant : ${cells[2].slice(0, 60)}`);
  }
  const required = {
    "hébergement": /Hébergement/, "domaine": /Nom de domaine/, "DNS": /\*\*DNS\*\*/, "TLS": /Certificat TLS/, "copie hors site": /Copie hors site/,
    "supervision": /Supervision/, "GitHub (crédits ou runner)": /GitHub.*runner auto-hébergé/, "manette physique": /Manette physique/,
    "tablette / iPad": /iPad/, "vrai GPU": /Vrai GPU/, "voix par système": /Voix par système/, "enregistrements de foule retenus": /3 enregistrements de foule retenus/,
    "accord des collègues": /Accord écrit des collègues/, "identité légale": /Identité légale/, "registre des licences": /Registre des licences/,
    "Higgsfield TD-005": /Higgsfield \(TD-005\)/, "PWA": /Installation PWA/, "recette UAT-001": /Recette UAT-001/,
  };
  for (const [what, re] of Object.entries(required)) assert.ok(rows.some(r => re.test(r)), what);
  // les liens extérieurs sont des https:// (jamais http://)
  assert.doesNotMatch(s, /\]\(http:\/\//);
});

test("guide en français, relié depuis README et le guide d'hébergement ; brouillons légaux expliqués", () => {
  assert.match(doc, /^# Mise en production — Pro Scientific Soccer/);
  assert.match(read("README.md"), /\(docs\/PRODUCTION\.md\)/);
  assert.match(read("deploy/HOSTINGER.md"), /\(\.\.\/docs\/PRODUCTION\.md\)/);
  const legal = section(11);
  assert.match(legal, /Aucune identité n'a été inventée/);
  assert.match(legal, /validated: true/);
  assert.match(legal, /#\/legal\/notice/); assert.match(legal, /#\/legal\/privacy/); assert.match(legal, /#\/legal\/licences/);
});
