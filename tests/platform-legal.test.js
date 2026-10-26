// W-064 A5 — pages légales FR/EN (« Mentions légales », « Confidentialité », « Licences ») : rendues comme le joueur
// les reçoit (Vite compile le JSX, react-dom les rend en HTML), brouillon tant que le PO n'a pas fourni son identité,
// textes fidèles à ce que le serveur fait vraiment (durées de conservation, stockage du navigateur, registre des
// licences, bibliothèques MIT vérifiées contre node_modules), liens du pied de page, rendu Markdown sûr.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { mkdtemp, writeFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prerenderToNodeStream } from "react-dom/static";
import { createServer } from "vite";
import { RETENTION, retentionFrom } from "../shared/retention.js";
import { openDb, runBackup, migrationDaysFromEnv, preMigrationBackup } from "../server/db.js";
import { createAuth } from "../server/auth.js";
import { createApi } from "../server/api.js";
import { loadConfig } from "../server/config.js";
import { applyMatchResult, defaultStats } from "../shared/progression.js";
import { createLogger } from "../server/log.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = mkdtempSync(path.join(tmpdir(), "pss-legal-vite-"));
let vite, App, LegalPage, I18nProvider, legal, texts, licences, markdown;

// Navigateur minimal (même principe que brand-ui.test.js) : stockage, ancre d'URL, préférences système.
const store = new Map();
const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear(), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
Object.assign(globalThis, {
  window: globalThis, localStorage: storage, sessionStorage: storage, addEventListener() {}, removeEventListener() {},
  location: { hash: "#/", href: "http://localhost/#/", protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" },
  matchMedia: q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }),
});

before(async () => {
  vite = await createServer({ root: ROOT, configFile: false, cacheDir, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  App = (await vite.ssrLoadModule("/src/App.jsx")).default;
  LegalPage = (await vite.ssrLoadModule("/src/pages/legal/LegalPage.jsx")).default;
  ({ I18nProvider } = await vite.ssrLoadModule("/src/i18n/index.jsx"));
  legal = await vite.ssrLoadModule("/src/pages/legal/identity.js");
  texts = (await vite.ssrLoadModule("/src/pages/legal/texts.js")).LEGAL_TEXTS;
  licences = await vite.ssrLoadModule("/src/pages/legal/licences.js");
  markdown = await vite.ssrLoadModule("/src/pages/legal/markdown.jsx");
});
after(async () => { await vite?.close(); rmSync(cacheDir, { recursive: true, force: true }); });

const setLang = lang => { store.clear(); if (lang) store.set("ll.lang", lang); };
/** Page légale rendue en HTML ; `retention` fixe les durées (sinon : valeurs par défaut, comme hors ligne). */
function page(doc, { lang = "fr", identity, retention } = {}) {
  setLang(lang);
  return renderToStaticMarkup(createElement(I18nProvider, null, createElement(LegalPage, { doc, ...(identity ? { identity } : {}), ...(retention ? { retention } : {}) })));
}
async function prerender(element) {
  const { prelude } = await prerenderToNodeStream(element);
  let html = "";
  for await (const chunk of prelude) html += chunk;
  return html;
}
const text = html => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ");
const marks = html => [...html.matchAll(/<mark class="legal-todo" data-field="([^"]+)">/g)].map(m => m[1]);
const section = (html, id) => html.match(new RegExp(`<section id="${id}"[^>]*>([\\s\\S]*?)</section>`))?.[1] || "";

// Identité d'essai complète (valeurs manifestement fictives, jamais dans le code livré)
const FILLED = {
  validated: true, updated: "2026-11-02", siteUrl: "https://jeu.example.test",
  publisher: { name: "Éditeur d'essai", status: "particulier (éditeur non professionnel)", address: false, email: "contact@example.test", phone: false, registration: false },
  director: "Éditeur d'essai",
  host: { name: "Hébergeur d'essai", address: "1 rue de l'Essai, 75000 Paris", phone: "+33 1 00 00 00 00", website: "https://hebergeur.example.test", location: { fr: "dans l'Union européenne", en: "in the European Union" } },
  privacyEmail: "donnees@example.test", proxyLogs: { fr: "14 jours", en: "14 days" }, offsiteBackup: false, charactersConsent: true,
};

test("pied de page : liens « Mentions légales », « Confidentialité », « Licences » en FR et en EN ; lien depuis le compte", () => {
  for (const [lang, labels, nav] of [["fr", ["Mentions légales", "Confidentialité", "Licences"], "Informations légales"], ["en", ["Legal notice", "Privacy", "Licences"], "Legal information"]]) {
    setLang(lang); location.hash = "#/";
    const html = renderToStaticMarkup(createElement(App));
    const footer = html.match(/<footer class="footer">([\s\S]*?)<\/footer>/)?.[1];
    assert.ok(footer, "pied de page");
    const links = [...footer.matchAll(/<a href="(#\/legal\/\w+)">([^<]+)<\/a>/g)].map(m => [m[1], m[2]]);
    assert.deepEqual(links, [["#/legal/notice", labels[0]], ["#/legal/privacy", labels[1]], ["#/legal/licences", labels[2]]], lang);
    assert.match(footer, new RegExp(`<nav class="footer-links" aria-label="${nav}"`));
  }
  setLang("fr"); location.hash = "#/account";
  const account = renderToStaticMarkup(createElement(App));
  assert.match(account, /<a href="#\/legal\/privacy">Confidentialité : ce que deviennent vos données<\/a>/, "information au moment de créer un compte");
  location.hash = "#/";
});

test("route #/legal/… : la page (chargée à la demande) s'affiche dans l'application, onglets et document demandé", async () => {
  for (const [hash, title, current] of [["#/legal/privacy", "Confidentialité", "#/legal/privacy"], ["#/legal/licences", "Licences", "#/legal/licences"], ["#/legal/inconnue", "Mentions légales", "#/legal/notice"]]) {
    setLang("fr"); location.hash = hash;
    const html = await prerender(createElement(App));
    assert.match(html, new RegExp(`<h1 class="h1">${title}</h1>`), hash);
    assert.match(html, new RegExp(`<a href="${current}" aria-current="page">`), `${hash} : onglet courant`);
    assert.equal((html.match(/<nav class="legal-tabs"/g) || []).length, 1);
  }
  location.hash = "#/";
});

test("brouillon : chaque élément d'identité manquant est signalé « À compléter », bandeau Brouillon, jamais « null »", () => {
  const all = new Set();
  for (const lang of ["fr", "en"]) for (const doc of ["notice", "privacy"]) {
    const html = page(doc, { lang });
    assert.match(html, /<div class="legal-draft" role="note">/, `${lang}/${doc} : bandeau`);
    assert.match(html, lang === "fr" ? /\[À compléter : nom ou raison sociale de l&#x27;éditeur\]|\[À compléter : courriel pour exercer vos droits\]/ : /\[To be completed: /);
    assert.doesNotMatch(text(html), /\bnull\b|\bundefined\b|\{\{|\}\}|\{(?:brand|sessionDays|backupDays)\}/, `${lang}/${doc} : aucun champ brut`);
    for (const f of marks(html)) all.add(f);
  }
  // tous les champs que le PO doit fournir sont signalés quelque part (et seulement eux)
  assert.deepEqual([...all].sort(), legal.missingFields(legal.LEGAL_IDENTITY).sort());
  assert.equal(legal.isDraft(), true, "le dépôt livre un brouillon : aucune identité inventée");
  for (const v of Object.values(legal.LEGAL_IDENTITY.publisher)) assert.equal(v, null, "éditeur : rien d'inventé");
  for (const v of Object.values(legal.LEGAL_IDENTITY.host)) assert.equal(v, null, "hébergeur : rien d'inventé");
  // la page Licences ne dépend pas de l'identité : pas de bandeau
  assert.doesNotMatch(page("licences"), /legal-draft/);
});

test("identité fournie : plus rien « À compléter » ni bandeau ; champ false = ligne retirée ; adresses cliquables ; FR/EN", () => {
  assert.deepEqual(legal.missingFields(FILLED), []);
  assert.equal(legal.isDraft(FILLED), false);
  assert.equal(legal.isDraft({ ...FILLED, validated: false }), true, "non validé par le PO : encore un brouillon");
  for (const lang of ["fr", "en"]) {
    const notice = page("notice", { lang, identity: FILLED });
    const privacy = page("privacy", { lang, identity: FILLED });
    for (const html of [notice, privacy]) {
      assert.deepEqual(marks(html), [], lang);
      assert.doesNotMatch(html, /legal-draft/);
    }
    const n = text(notice);
    assert.match(n, /Éditeur d'essai/);
    assert.equal((n.match(lang === "fr" ? /Adresse :/g : /Address:/g) || []).length, 1, "adresse de l'éditeur non publiée (false), celle de l'hébergeur oui");
    assert.doesNotMatch(n, lang === "fr" ? /Téléphone : \+?$|Immatriculation/ : /Registration/, "immatriculation retirée");
    assert.match(notice, /<a href="https:\/\/jeu\.example\.test" target="_blank" rel="noopener noreferrer">/);
    assert.match(n, lang === "fr" ? /accord écrit/ : /written consent/, "personnages : accord écrit affirmé seulement quand il est obtenu");
    const p = text(privacy);
    assert.match(p, lang === "fr" ? /stocke dans l'Union européenne/ : /stores it in the European Union/, "valeur selon la langue");
    assert.match(p, lang === "fr" ? /conservés 14 jours/ : /retained for 14 days/);
    assert.doesNotMatch(p, /hors site|off-site/i, "pas de copie hors site : phrase retirée");
  }
  // consentement non obtenu : la phrase n'est pas affirmée, elle est signalée
  const pending = text(page("notice", { identity: { ...FILLED, charactersConsent: null } }));
  assert.doesNotMatch(pending, /représentées avec leur accord écrit/);
  assert.match(pending, /\[À compléter : accord écrit des personnes représentées\]/);
});

test("Confidentialité : durées et limites annoncées = celles que le serveur applique vraiment", async () => {
  // jeton de connexion : 30 jours
  const db = await openDb(":memory:");
  const user = db.createUser({ pseudo: "Noether", passHash: "x", salt: "y" });
  const before = Date.now();
  db.createSession(user.id);
  const s = JSON.parse(db.dump()).sessions;
  const ttl = Object.values(s)[0].expires - before;
  assert.ok(Math.abs(ttl - RETENTION.sessionDays * 86400e3) < 5000, `session ${ttl} ms`);
  // résultats des matchs : 2000 au plus
  for (let i = 0; i < RETENTION.matchesMax + 7; i++) db.recordMatch({ mode: "arena", date: "2026-10-20", participants: [{ userId: user.id, result: "W" }] });
  assert.equal(JSON.parse(db.dump()).matches.length, RETENTION.matchesMax);
  await db.close();
  // historique du profil : 30 derniers matchs
  const u = { stats: { manager: defaultStats(), arena: defaultStats() }, xp: 0, history: [], achievements: [] };
  for (let i = 0; i < RETENTION.historyMax + 3; i++) applyMatchResult(u, { mode: "arena", result: "W", goalsFor: 1, goalsAgainst: 0 });
  assert.equal(u.history.length, RETENTION.historyMax);
  // copies : réglages du serveur par défaut
  assert.equal(loadConfig({}).backupKeep, RETENTION.backupDays);
  assert.equal(loadConfig({}).migrationBackupDays, RETENTION.migrationBackupDays);
  // ce que la page dit (FR et EN), avec ces valeurs
  const fr = text(page("privacy"));
  assert.match(fr, /Au plus 30 jours après la dernière utilisation/);
  assert.match(fr, /Les 2\s000 matchs les plus récents/);
  assert.match(fr, /30 derniers matchs/);
  assert.match(fr, /garde les copies des 7 derniers jours/);
  assert.match(fr, /gardée 30 jours/);
  assert.match(fr, /au plus 30 jours\)/);
  const en = text(page("privacy", { lang: "en" }));
  assert.match(en, /At most 30 days after it was last used/);
  assert.match(en, /The 2,000 most recent matches/);
  assert.match(en, /copies of the last 7 days/);
});

test("Confidentialité : les durées viennent du serveur en service (GET /api/legal, BACKUP_KEEP / MIGRATION_BACKUP_DAYS)", async () => {
  const db = await openDb(":memory:");
  const api = createApi({ db, auth: createAuth(db), config: loadConfig({ BACKUP_KEEP: "5", MIGRATION_BACKUP_DAYS: "0" }), logger: createLogger({ level: "silent" }) });
  const server = http.createServer(async (req, res) => { if (!(await api(req, res))) res.writeHead(404).end(); });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/legal`);
    assert.equal(r.status, 200);
    const { retention } = await r.json();
    assert.deepEqual(retention, { ...RETENTION, backupDays: 5, migrationBackupDays: 0 });
    // la page affiche ces valeurs ; 0 = copie de migration gardée jusqu'à suppression par l'éditeur
    const html = page("privacy", { retention });
    assert.match(html, /data-variant="migration:manual"/);
    assert.match(text(html), /garde les copies des 5 derniers jours/);
    assert.doesNotMatch(text(html), /au plus \d+ jours\)/);
    assert.match(page("privacy", { retention: { ...retention, migrationBackupDays: 45 } }), /au plus 45 jours\)/, "la plus longue des deux durées");
  } finally { api.close(); await new Promise(r => server.close(r)); await db.close(); }
  // valeurs reçues bornées : rien d'autre qu'un entier raisonnable n'est affiché
  assert.deepEqual(retentionFrom({ sessionDays: "abc", backupDays: -1, matchesMax: 1e9, historyMax: 12 }), { ...RETENTION, historyMax: 12 });
});

test("copies d'avant migration : effacées après MIGRATION_BACKUP_DAYS (30 jours par défaut, 0 = jamais), rien d'autre", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "pss-migr-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "lableague.json");
  await writeFile(file, "{}");
  const at = iso => new Date(iso);
  await preMigrationBackup(file, "{\"version\":1}", 1, { now: at("2026-09-01T10:00:00Z"), toVersion: 2 });   // 50 jours
  await preMigrationBackup(file, "{\"version\":2}", 2, { now: at("2026-10-01T10:00:00Z"), toVersion: 3 });   // 20 jours
  await writeFile(path.join(dir, "backups", "lableague-avant-v9-notes.txt"), "à garder");
  const list = async () => (await readdir(path.join(dir, "backups"))).sort();
  const r0 = await runBackup(file, { now: at("2026-10-21T10:00:00Z"), keep: 7, migrationDays: 0 });
  assert.equal(r0.migrationPruned, 0, "0 : jamais effacées");
  const r = await runBackup(file, { now: at("2026-10-21T10:00:00Z"), keep: 7, migrationDays: 30 });
  assert.equal(r.migrationPruned, 1);
  assert.deepEqual(await list(), ["lableague-2026-10-21.json", "lableague-avant-v3-depuis-v2-20261001T100000Z.json", "lableague-avant-v9-notes.txt"]);
  // lecture de la variable d'environnement
  assert.equal(migrationDaysFromEnv(undefined), 30);
  assert.equal(migrationDaysFromEnv(""), 30);
  assert.equal(migrationDaysFromEnv("0"), 0);
  assert.equal(migrationDaysFromEnv("90"), 90);
  assert.equal(migrationDaysFromEnv("-3"), 30);
  assert.equal(migrationDaysFromEnv("n'importe quoi"), 30);
  assert.equal(loadConfig({ MIGRATION_BACKUP_DAYS: "12" }).migrationBackupDays, 12);
});

test("Confidentialité : chaque clé ll.* que le jeu enregistre dans le navigateur est listée (FR et EN)", () => {
  const SRC = path.join(ROOT, "src");
  const files = dir => readdirSync(dir).flatMap(f => { const p = path.join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.jsx?$/.test(f) ? [p] : []; });
  const keys = new Set();
  for (const f of files(SRC)) for (const m of readFileSync(f, "utf8").matchAll(/["'`](ll\.[A-Za-z][\w.]*)["'`]/g)) keys.add(m[1]);
  assert.ok(keys.size >= 12, `clés trouvées : ${[...keys]}`);
  for (const lang of ["fr", "en"]) {
    const html = section(page("privacy", { lang }), "legal-privacy-storage");
    for (const k of keys) assert.match(html, new RegExp(`<code>${k.replace(".", "\\.")}</code>`), `${lang} : ${k}`);
  }
});

test("Polices : la page dit la vérité selon ce que le navigateur a chargé (Google Fonts ou serveur du jeu)", () => {
  assert.match(page("privacy"), /data-variant="fonts:local"/);
  globalThis.document = { querySelector: sel => (/fonts\.googleapis\.com/.test(sel) ? { href: "https://fonts.googleapis.com/css2" } : null) };
  try {
    const html = page("privacy");
    assert.match(html, /data-variant="fonts:google"/);
    assert.match(text(html), /transmet alors votre adresse IP à Google/);
    assert.match(text(page("privacy", { lang: "en" })), /sends your IP address to Google/);
  } finally { delete globalThis.document; }
});

test("Licences : un son par page source du registre CC0 (aucun enregistrement retenu), polices du registre, MIT vérifié", () => {
  const credits = JSON.parse(readFileSync(path.join(ROOT, "src/audio/assets/CREDITS.json"), "utf8"));
  const works = licences.audioWorks(credits);
  const sources = new Set(Object.values(credits.ids).flat().map(f => f.source));
  assert.equal(works.length, sources.size);
  const html = page("licences");
  const audio = section(html, "legal-licences-audio");
  assert.equal((audio.match(/<tr>/g) || []).length, works.length + 1, "une ligne par œuvre + en-tête");
  for (const f of Object.values(credits.ids).flat()) {
    assert.equal(f.licence, "CC0-1.0", f.file);
    assert.match(audio, new RegExp(`<code>${f.file.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}</code>`), f.file);
    assert.match(audio, new RegExp(`href="${f.source.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}" target="_blank" rel="noopener noreferrer"`));
  }
  for (const f of Object.values(credits.held || {}).flat()) assert.doesNotMatch(audio, new RegExp(f.file.replace(/[./]/g, "\\$&")), `retenu, non publié : ${f.file}`);
  // polices : le tableau de la section « Polices » de LICENCES.md (tenu par le lot interface), ligne pour ligne
  const md = readFileSync(path.join(ROOT, "LICENCES.md"), "utf8");
  const fontTable = licences.firstTable(licences.markdownSection(md, "Polices"));
  assert.ok(fontTable?.rows.length >= 1, "registre des polices");
  const fonts = section(html, "legal-licences-fonts");
  for (const row of fontTable.rows) assert.match(text(fonts), new RegExp(row[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  // bibliothèques : toutes les dépendances d'exécution, licence MIT et titulaires lus dans leur fichier LICENSE
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const listed = licences.SOFTWARE.map(s => s.pkg);
  for (const dep of [...Object.keys(pkg.dependencies), "scheduler"]) assert.ok(listed.includes(dep), `dépendance non déclarée : ${dep}`);
  for (const s of licences.SOFTWARE) {
    const dir = path.join(ROOT, "node_modules", s.pkg);
    assert.equal(JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).license, "MIT", s.pkg);
    const lic = ["LICENSE", "LICENSE.md", "LICENSE.txt"].map(f => path.join(dir, f)).find(existsSync);
    const body = readFileSync(lic, "utf8");
    for (const h of s.holders) assert.ok(body.includes(h), `${s.pkg} : « ${h} » absent de ${path.basename(lic)}`);
    assert.ok(body.replace(/\s+/g, " ").includes(licences.MIT_TEXT.split("\n\n")[1]), `${s.pkg} : texte MIT`);
  }
  const software = section(html, "legal-licences-software");
  assert.match(software, /<pre lang="en">MIT License/);
  assert.match(text(software), /Copyright \(c\) Meta Platforms, Inc\. and affiliates \(React, React DOM, Scheduler\)/);
  // registre complet (LICENCES.md) rendu : titres et tableaux
  const register = section(html, "legal-licences-register");
  assert.match(register, /<h3>Licences des ressources tierces<\/h3>/);
  assert.match(register, /<table class="table legal-table/);
  // anglais : titres traduits, mêmes données
  const en = page("licences", { lang: "en" });
  assert.match(en, /<h2>Sounds — CC0 1\.0 \(public domain\)<\/h2>/);
  assert.equal((section(en, "legal-licences-audio").match(/<tr>/g) || []).length, works.length + 1);
});

test("Markdown sûr : liens limités (https, routes #/), aucun HTML injecté, tableaux et listes reconnus", () => {
  const md = "# Titre\n\nTexte **gras** et `code` et *italique* : https://example.test/page.\n\n- un [lien](https://example.test)\n- un [piège](javascript:alert(1))\n  suite de l'élément\n\n| A | B |\n| --- | --- |\n| <script>x</script> | [interne](#/legal/privacy) |\n\n> citation";
  const blocks = markdown.parseMarkdown(md);
  assert.deepEqual(blocks.map(b => b.type), ["heading", "para", "list", "table", "quote"]);
  assert.equal(blocks[2].items[1], "un [piège](javascript:alert(1)) suite de l'élément");
  const html = renderToStaticMarkup(createElement(markdown.Markdown, { source: md }));
  assert.match(html, /<h3>Titre<\/h3>/);
  assert.match(html, /<strong>gras<\/strong>/); assert.match(html, /<code>code<\/code>/); assert.match(html, /<em>italique<\/em>/);
  assert.match(html, /<a href="https:\/\/example\.test\/page" target="_blank" rel="noopener noreferrer">https:\/\/example\.test\/page<\/a>\./, "adresse nue, sans le point final");
  assert.doesNotMatch(html, /href="javascript/i);
  assert.match(html, /un piège/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<a href="#\/legal\/privacy">interne<\/a>/);
  assert.match(html, /<blockquote>citation<\/blockquote>/);
});

test("textes légaux : parité FR/EN (mêmes sections, blocs, champs, paramètres et variantes)", () => {
  const fieldsOf = s => [...String(s).matchAll(/\{\{([\w.]+)\}\}/g)].map(m => m[1]).sort().join(",");
  const paramsOf = s => [...String(s).matchAll(/(?<!\{)\{(\w+)\}(?!\})/g)].map(m => m[1]).sort().join(",");
  const shape = b => {
    if (typeof b === "string") return ["p", fieldsOf(b), paramsOf(b)];
    if (b.list) return ["list", b.list.map(s => [fieldsOf(s), paramsOf(s)])];
    if (b.table) return ["table", b.table.head.length, b.table.rows.map(r => r.map(c => [fieldsOf(c), paramsOf(c)]))];
    if (b.when) return ["when", b.when, fieldsOf(b.text), paramsOf(b.text)];
    if (b.choose) return ["choose", b.choose, Object.keys(b.variants).sort(), Object.values(b.variants).map(s => [fieldsOf(s), paramsOf(s)])];
    return ["?"];
  };
  const { fr, en } = texts;
  for (const doc of ["notice", "privacy"]) {
    assert.deepEqual(en[doc].sections.map(s => s.id), fr[doc].sections.map(s => s.id), doc);
    fr[doc].sections.forEach((s, i) => assert.deepEqual(en[doc].sections[i].blocks.map(shape), s.blocks.map(shape), `${doc}/${s.id}`));
    assert.equal(paramsOf(en[doc].lead), paramsOf(fr[doc].lead));
  }
  assert.deepEqual(Object.keys(en.ui.fields).sort(), Object.keys(fr.ui.fields).sort());
  assert.deepEqual(Object.keys(fr.ui.fields).sort(), legal.missingFields(legal.LEGAL_IDENTITY).sort(), "un libellé par champ d'identité");
  const deepKeys = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? deepKeys(v, p + k + ".") : [p + k + (Array.isArray(v) ? `[${v.length}]` : "")])).sort();
  assert.deepEqual(deepKeys(en.licences), deepKeys(fr.licences));
  // chaque champ cité dans un texte est un champ connu de l'identité
  const used = new Set(JSON.stringify(fr).match(/\{\{([\w.]+)\}\}/g).map(m => m.slice(2, -2)));
  for (const f of used) assert.ok(Object.hasOwn(fr.ui.fields, f), f);
  for (const b of fr.notice.sections.concat(fr.privacy.sections).flatMap(s => s.blocks)) if (b.when) assert.ok(Object.hasOwn(fr.ui.fields, b.when), b.when);
});
