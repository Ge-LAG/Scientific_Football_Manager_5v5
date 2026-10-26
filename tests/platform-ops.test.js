// W-064 — exploitation : configuration Nginx fournie (HSTS, compression : B12), commande de build Hostinger sûre (B15),
// hygiène (B16), version figée au build et relue par le serveur (A2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildInfo, readBuildInfo, gitCommit, packageVersion } from "../server/version.js";
import { devCommands } from "../scripts/dev.js";
import { PROTOCOL_VERSION } from "../shared/protocol.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = f => readFileSync(path.join(ROOT, f), "utf8");
const directives = conf => conf.split("\n").map(l => l.replace(/#.*$/, "").trim()).filter(Boolean); // sans commentaires

test("B12 : deploy/nginx.conf — WebSocket, X-Forwarded-Proto (HSTS), compression gzip du JS/CSS/JSON, redirection HTTPS", () => {
  const d = directives(read("deploy/nginx.conf"));
  const has = re => d.some(l => re.test(l));
  assert.ok(has(/^proxy_set_header Upgrade \$http_upgrade;$/) && has(/^proxy_set_header Connection \$connection_upgrade;$/), "upgrade WebSocket");
  assert.ok(has(/^proxy_set_header X-Forwarded-Proto \$scheme;$/), "X-Forwarded-Proto : sans lui, jamais de HSTS");
  assert.ok(has(/^proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;$/));
  assert.ok(has(/^gzip on;$/));
  const types = d.find(l => l.startsWith("gzip_types")) || "";
  for (const t of ["application/javascript", "text/css", "application/json", "image/svg+xml"]) assert.ok(types.includes(t), t);
  assert.ok(has(/return 301 https:\/\/\$host\$request_uri;/), "HTTP → HTTPS");
  assert.ok(has(/^proxy_pass http:\/\/127\.0\.0\.1:8787;$/), "Node écoute en local (proxy de confiance par défaut)");
  assert.ok(has(/^listen 443 ssl/));
  assert.match(read("deploy/HOSTINGER.md"), /deploy\/nginx\.conf/, "le guide renvoie au fichier");
});

test("B15 : toutes les installations de build gardent les devDependencies (vite) même avec NODE_ENV=production", () => {
  for (const f of ["deploy/HOSTINGER.md", "Dockerfile"]) {
    const cmds = read(f).match(/npm ci[^\n`]*/g) || [];
    assert.ok(cmds.length > 0, f);
    for (const c of cmds) assert.match(c, /--include=dev/, `${f} : « ${c} »`);
  }
  assert.match(read("Dockerfile"), /npm prune --omit=dev/, "l'image finale reste sans outils de build");
});

test("B16 : hygiène — sorties de fumée ignorées par Git, script de développement sans shell (plus de processus orphelins)", () => {
  const ignore = read(".gitignore").split(/\r?\n/);
  for (const p of ["smoke-out/", "smoke-uat2/", ".test-data/"]) assert.ok(ignore.includes(p), p);
  const cmds = devCommands();
  assert.equal(cmds.length, 2);
  for (const [cmd] of cmds) assert.equal(cmd, process.execPath, "node lancé directement : kill() arrête le bon processus");
  assert.match(cmds[1][1][0], /vite[\\/]bin[\\/]vite\.js$/);
  assert.doesNotMatch(read("scripts/dev.js"), /shell:\s*(true|process\.platform)/);
});

test("B3 : .env.example et le guide documentent TRUST_PROXY sans le forcer à 1", () => {
  const env = read(".env.example");
  assert.doesNotMatch(env, /^TRUST_PROXY=1$/m, "plus de confiance aveugle par défaut");
  assert.match(env, /TRUST_PROXY=loopback/);
  for (const v of ["WS_PER_IP", "MAX_ROOMS", "MAX_ROOMS_PER_IP", "API_LIMIT_PER_MIN", "AUTH_LIMIT_PER_MIN", "LOGIN_FAIL_LIMIT", "APP_COMMIT"]) assert.match(env, new RegExp(v), v);
  assert.match(read("deploy/HOSTINGER.md"), /TRUST_PROXY=private/);
});

test("A2 : version figée au build (dist/version.json) et relue par le serveur ; commit depuis APP_COMMIT ou Git", () => {
  assert.equal(packageVersion(ROOT), JSON.parse(read("package.json")).version);
  const info = buildInfo({ root: ROOT, env: { APP_COMMIT: "ABCDEF1234567" }, now: new Date("2026-10-20T08:00:00Z") });
  assert.deepEqual(info, { version: packageVersion(ROOT), commit: "abcdef1234", builtAt: "2026-10-20T08:00:00.000Z", proto: PROTOCOL_VERSION });
  assert.equal(gitCommit(ROOT, { APP_COMMIT: "pas-un-sha" }) === "pas-un-sha", false, "valeur invalide ignorée");
  const fromGit = gitCommit(ROOT, {});
  assert.ok(fromGit === null || /^[0-9a-f]{7,10}$/.test(fromGit), String(fromGit));
  const d = mkdtempSync(path.join(tmpdir(), "pss-ver-"));
  try {
    writeFileSync(path.join(d, "version.json"), JSON.stringify({ version: "9.9.9", commit: "1234567abc", builtAt: "2026-10-20T00:00:00.000Z", proto: 1 }));
    assert.deepEqual(readBuildInfo({ root: ROOT, distDir: d, env: {} }), { version: "9.9.9", commit: "1234567abc", builtAt: "2026-10-20T00:00:00.000Z", proto: PROTOCOL_VERSION }, "le serveur annonce SON protocole");
    rmSync(path.join(d, "version.json"));
    const fallback = readBuildInfo({ root: ROOT, distDir: d, env: { APP_COMMIT: "fedcba9" } });
    assert.equal(fallback.version, packageVersion(ROOT)); assert.equal(fallback.commit, "fedcba9"); assert.equal(fallback.builtAt, null);
  } finally { rmSync(d, { recursive: true, force: true }); }
  const vite = read("vite.config.js");
  for (const k of ["__APP_VERSION__", "__APP_COMMIT__", "version.json"]) assert.ok(vite.includes(k), k);
});
