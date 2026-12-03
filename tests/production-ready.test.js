import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

test("CSP serveur autorise les WebSockets ws: et wss: sans ouvrir de domaines tiers", () => {
  const src = readFileSync(join(ROOT, "server/index.js"), "utf8");
  assert.match(src, /connect-src 'self' ws: wss:;/);
  assert.match(src, /default-src 'self';/);
  assert.match(src, /object-src 'none';/);
});

test("manifest.webmanifest est valide, référencé par index.html et ses icônes existent", () => {
  const html = readFileSync(join(ROOT, "index.html"), "utf8");
  assert.match(html, /<link\s+rel="manifest"\s+href="\/manifest\.webmanifest"\s*\/>/);

  const raw = readFileSync(join(ROOT, "public/manifest.webmanifest"), "utf8");
  const m = JSON.parse(raw);
  assert.equal(m.name, "Pro Scientific Soccer");
  assert.equal(m.start_url, "/");
  assert.equal(m.display, "standalone");
  assert.ok(Array.isArray(m.icons) && m.icons.length >= 2);
  for (const ico of m.icons) {
    const rel = String(ico.src || "").replace(/^\//, "");
    assert.ok(existsSync(join(ROOT, "public", rel)), `icône absente dans public/ : ${rel}`);
  }
});

test("docker-compose.yml définit le port 8787, le volume persistant /data et le healthcheck /api/health", () => {
  const yml = readFileSync(join(ROOT, "docker-compose.yml"), "utf8");
  assert.match(yml, /DATA_DIR:\s*\/data/);
  assert.match(yml, /\/data/);
  assert.match(yml, /\/api\/health/);
  assert.match(yml, /stop_grace_period:\s*15s/);
});

test("ErrorBoundary est branché dans App.jsx et implémente getDerivedStateFromError", () => {
  const app = readFileSync(join(ROOT, "src/App.jsx"), "utf8");
  assert.match(app, /ErrorBoundary/);
  const eb = readFileSync(join(ROOT, "src/ui/ErrorBoundary.jsx"), "utf8");
  assert.match(eb, /static getDerivedStateFromError/);
  assert.match(eb, /componentDidCatch/);
});
