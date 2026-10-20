// W-058 A3 : banque d'échantillons CC0. Chaque identifiant du manifeste a un crédit CC0 complet (source, auteur,
// licence CC0-1.0, date) ET un repli procédural existant ; chaque fichier existe, est un vrai MP3 et figure au
// registre ; les paliers respectent leurs budgets (compressé et mémoire décodée) ; LICENCES.md couvre chaque source.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLES, SAMPLE_IDS, HELD, HELD_DIR, TIER_BUDGET, DECODED_BUDGET, DECODE_RATE, CROWD_DECODE_RATE, STINGERS, sampleFor, tierIds, decodeRateOf } from "../src/audio/manifest.js";
import { GENERATED_NAMES, renderGenerated, pcmBytes, impulseResponse, IR_SECONDS } from "../src/audio/noise.js";
import { VOICE_META, PU_FAMILY, WHISTLES, TACKLE_KINDS, SAVE_KINDS } from "../src/audio/synth.js";
import { BED_IDS } from "../src/audio/crowd.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS = path.join(ROOT, "src", "audio", "assets");
const CREDITS = JSON.parse(readFileSync(path.join(ASSETS, "CREDITS.json"), "utf8"));
const size = f => statSync(path.join(ASSETS, f)).size;
const credit = (id, file) => (CREDITS.ids[id] || []).find(c => c.file === file);
const ALLOWED_HOSTS = ["freesound.org", "kenney.nl", "opengameart.org"];

function walk(dir, base = "") {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), rel)); else out.push(rel);
  }
  return out;
}

test("chaque identifiant du manifeste a un repli procédural qui existe (voix de synth.js ou lit de crowd.js)", () => {
  assert.ok(SAMPLE_IDS.length >= 30);
  for (const id of SAMPLE_IDS) {
    const { synth } = SAMPLES[id];
    assert.ok(typeof synth === "string" && (Object.prototype.hasOwnProperty.call(VOICE_META, synth) || BED_IDS.includes(synth)), `${id} : repli « ${synth} » inconnu`);
  }
  for (const k of STINGERS) assert.ok(VOICE_META["music." + k], "jingle de repli " + k);
  assert.ok(VOICE_META["music.pad"], "nappe de repli de la musique des menus");
});

test("chaque fichier du manifeste a un crédit CC0-1.0 complet (source vérifiée, auteur, date) et existe", () => {
  const today = new Date().toISOString().slice(0, 10);
  for (const id of SAMPLE_IDS) {
    const e = SAMPLES[id];
    assert.ok(e.files.length >= 1, id);
    assert.ok([1, 2, "ui", "music"].includes(e.tier), `${id} : palier ${e.tier}`);
    for (const file of e.files) {
      const c = credit(id, file);
      assert.ok(c, `${id} : ${file} absent de CREDITS.json`);
      assert.equal(c.licence, "CC0-1.0", file);
      assert.match(c.licenceUrl, /^https:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/$/, file);
      const host = new URL(c.source).hostname.replace(/^www\./, "");
      assert.ok(c.source.startsWith("https://") && ALLOWED_HOSTS.includes(host), `${file} : source ${c.source}`);
      assert.ok(typeof c.author === "string" && c.author.trim().length > 1, `${file} : auteur`);
      assert.ok(typeof c.title === "string" && c.title.length > 0, `${file} : titre`);
      assert.match(c.downloaded, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(c.downloaded <= today, "date de téléchargement passée");
      assert.match(c.sourceSha256, /^[0-9a-f]{64}$/, `${file} : empreinte du fichier source`);
      assert.ok(existsSync(path.join(ASSETS, file)), `${file} manquant`);
      assert.equal(c.bytes, size(file), `${file} : taille consignée = taille réelle`);
      assert.ok(c.duration > 0 && (c.channels === 1 || c.channels === 2), file);
    }
  }
});

test("aucun fichier orphelin : tout MP3 du dossier est au manifeste, tout crédit désigne un fichier du manifeste", () => {
  const listed = new Set(SAMPLE_IDS.flatMap(id => SAMPLES[id].files));
  const mp3 = walk(ASSETS).filter(f => f.endsWith(".mp3"));
  for (const f of mp3) assert.ok(listed.has(f), `${f} n'est pas au manifeste`);
  assert.equal(mp3.length, listed.size);
  for (const [id, list] of Object.entries(CREDITS.ids)) {
    assert.ok(SAMPLES[id], `crédit pour un identifiant inconnu ${id}`);
    for (const c of list) assert.ok(SAMPLES[id].files.includes(c.file), `${c.file} crédité mais absent du manifeste`);
  }
  assert.equal(CREDITS.licence, "CC0-1.0");
});

test("vrais fichiers MP3 (en-tête ID3 ou synchronisation de trame), sans métadonnées ID3v2 résiduelles", () => {
  for (const id of SAMPLE_IDS) for (const f of SAMPLES[id].files) {
    const b = readFileSync(path.join(ASSETS, f));
    const sync = b[0] === 0xff && (b[1] & 0xe0) === 0xe0;
    assert.ok(sync, `${f} : pas de trame MP3 en tête (ID3 retiré au build)`);
  }
});

test("budgets : palier 1 ≤ 700 Ko, palier 2 + interface ≤ 1,2 Mo, musique ≤ 2,5 Mo", () => {
  const bytesOf = pred => SAMPLE_IDS.filter(id => pred(SAMPLES[id])).flatMap(id => SAMPLES[id].files).reduce((a, f) => a + size(f), 0);
  const t1 = bytesOf(e => e.tier === 1), t2 = bytesOf(e => e.tier === 2 || e.tier === "ui"), music = bytesOf(e => e.tier === "music");
  assert.ok(t1 > 100_000 && t1 <= TIER_BUDGET[1], `palier 1 : ${t1} o`);
  assert.ok(t2 > 50_000 && t2 <= TIER_BUDGET[2], `palier 2 : ${t2} o`);
  assert.ok(music > 500_000 && music <= TIER_BUDGET.music, `musique : ${music} o`);
  // le palier 1 contient de quoi jouer un match : lits, clameurs, réactions, sifflet, frappes, vitres, poteau, filet
  for (const id of ["crowd.excited", "crowd.ooh", "crowd.aww", "ref.whistle", "ball.kick", "ball.glass", "ball.post", "ball.net"]) assert.equal(SAMPLES[id].tier, 1, id);
  // lit L1 et clameur du but : retenus (écoute du PO), joués en synthèse ; ils restent prévus au palier 1
  for (const id of ["crowd.bed", "crowd.roar"]) assert.equal(HELD[id].tier, 1, id);
  // la musique est diffusée, jamais décodée
  for (const id of SAMPLE_IDS) if (SAMPLES[id].tier === "music") assert.equal(SAMPLES[id].kind, "stream", id);
});

test("mémoire audio résidente (PCM float32, contexte à 48 kHz) : sons décodés + TOUS les tampons générés par le moteur + réponse impulsionnelle ≤ 25 Mo, ≤ 12 Mo en qualité basse", () => {
  // sons décodés : foule à 24 kHz (contexte hors ligne dédié), le reste à la fréquence du contexte
  const pcm = ids => ids.flatMap(id => SAMPLES[id].files.map(f => [id, credit(id, f)])).reduce((a, [id, c]) => a + c.duration * c.channels * (decodeRateOf(id) || DECODE_RATE) * 4, 0);
  for (const id of SAMPLE_IDS) if (id.startsWith("crowd.")) assert.equal(decodeRateOf(id), CROWD_DECODE_RATE, id);
  // tampons générés (pire cas : tous présents en même temps, replis compris) + réponse impulsionnelle (2 canaux)
  let seed = 3; const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const generated = GENERATED_NAMES.reduce((a, n) => a + pcmBytes(renderGenerated(n, { rng }).chans), 0);
  const ir = q => pcmBytes(impulseResponse({ sampleRate: DECODE_RATE, duration: IR_SECONDS[q], rng }));
  const std = pcm([...tierIds(1), ...tierIds(2), ...tierIds("ui")]) + generated + ir("std");
  const low = pcm([...tierIds(1, { quality: "low" }), ...tierIds("ui", { quality: "low" })]) + generated + ir("low");
  const mb = v => (v / 1e6).toFixed(1) + " Mo";
  assert.ok(generated < 4_000_000, `tampons générés : ${mb(generated)}`);
  assert.ok(std <= DECODED_BUDGET.std, `standard : ${mb(std)}`);
  assert.ok(low <= DECODED_BUDGET.low, `qualité basse : ${mb(low)}`);
  assert.ok(!tierIds(1, { quality: "low" }).includes("crowd.excited"), "qualité basse : un seul lit échantillonné");
  assert.deepEqual(tierIds("music"), [], "flux jamais décodés");
});

test("boucles : durée nominale du manifeste = durée du fichier (points de boucle exacts)", () => {
  for (const id of SAMPLE_IDS) {
    const e = SAMPLES[id];
    if (e.kind !== "loop") continue;
    const c = credit(id, e.files[0]);
    assert.ok(c.loop, `${id} : boucle consignée`);
    assert.ok(Math.abs(c.duration - e.loopDur) < 0.05, `${id} : ${c.duration} ≠ ${e.loopDur}`);
  }
});

test("chaque échantillon ponctuel est atteignable depuis une voix du moteur ; voix sans échantillon = synthèse", () => {
  const calls = [["kick", { power: 0.9 }], ["kick", { power: 0.2 }], ["pass", {}], ["glass", { k: 0.5 }], ["post", { bar: true }], ["net", {}], ["whistle", { kind: "end" }]];
  for (const kind of TACKLE_KINDS) calls.push(["tackle", { kind }]);
  for (const kind of SAVE_KINDS) calls.push(["save", { kind }]);
  for (const effect of Object.keys(PU_FAMILY)) calls.push(["powerUp", { effect }]);
  calls.push(["powerUp", { effect: "inconnu" }]);
  for (const id of SAMPLE_IDS) if (id.startsWith("crowd.") || id.startsWith("ui.")) calls.push([id, {}]);
  const reached = new Set(calls.map(([v, o]) => sampleFor(v, o)).filter(Boolean).map(p => p.id));
  for (const id of SAMPLE_IDS) if (SAMPLES[id].kind === "oneshot") assert.ok(reached.has(id), `${id} jamais joué`);
  assert.equal(sampleFor("kick", { power: 0.9 }).id, "ball.kick");
  assert.equal(sampleFor("kick", { power: 0.2 }).id, "ball.pass", "intérieur du pied : frappe douce");
  assert.equal(sampleFor("save", { kind: "parry" }).id, "keeper.punch");
  assert.equal(sampleFor("tackle", { kind: "slide" }), null, "glissade : synthèse (herbe)");
  assert.equal(sampleFor("powerUp", { effect: "magnet" }), null, "famille sans échantillon : synthèse");
  for (const v of ["goal", "horn", "trap", "bounce", "skill", "crowd.chant", "crowd.ole", "crowd.drum", "crowd.swell", "music.win", "crowd.bed", "toString", "__proto__"]) assert.equal(sampleFor(v, {}), null, v);
  for (const p of calls.map(([v, o]) => sampleFor(v, o)).filter(Boolean)) assert.ok(Number.isFinite(p.gain) && p.gain >= 0 && p.gain <= 2, JSON.stringify(p));
  assert.ok(Object.keys(WHISTLES).length >= 5);
});

test("LICENCES.md (racine) : section audio citant chaque source, licence CC0, et section polices", () => {
  const md = readFileSync(path.join(ROOT, "LICENCES.md"), "utf8");
  for (const list of [...Object.values(CREDITS.ids), ...Object.values(CREDITS.held || {})]) for (const c of list) assert.ok(md.includes(c.source), `${c.source} absent de LICENCES.md`);
  assert.match(md, /CC0/);
  assert.match(md, /## .*[Pp]olices/);
});

// Enregistrements du Millerntor (FC St. Pauli) : CC0 de l'enregistrement, mais une musique de la sono ou un chant
// reconnaissable capté par le micro ne serait pas couvert ; aucune écoute n'a été faite. Retenus hors du jeu.
test("échantillons retenus (écoute du PO requise) : hors du manifeste ET hors du dossier empaqueté, crédités sous « held », repli procédural joué", () => {
  const HELD_ROOT = path.join(ROOT, "src", "audio", HELD_DIR);
  assert.deepEqual(Object.keys(HELD).sort(), ["crowd.bed", "crowd.roar"]);
  const shipped = new Set(walk(ASSETS).filter(f => f.endsWith(".mp3")));
  for (const [id, e] of Object.entries(HELD)) {
    assert.ok(!SAMPLE_IDS.includes(id), `${id} ne doit pas être au manifeste`);
    assert.equal(sampleFor(id, {}), null, `${id} : aucun échantillon, la synthèse joue`);
    assert.ok(BED_IDS.includes(e.synth) || VOICE_META[e.synth], `${id} : repli ${e.synth}`);
    for (const file of e.files) {
      // assetUrls.js n'empaquette que src/audio/assets/** : un fichier absent de ce dossier n'est jamais publié
      assert.ok(!shipped.has(file), `${file} encore dans src/audio/assets (serait empaqueté)`);
      assert.ok(existsSync(path.join(HELD_ROOT, file)), `${file} absent de ${HELD_DIR}`);
      const c = (CREDITS.held?.[id] || []).find(x => x.file === file);
      assert.ok(c, `${file} : crédit « held » manquant`);
      assert.equal(c.licence, "CC0-1.0");
      assert.match(c.status, /PO/);
      assert.match(c.reason, /Millerntor/);
      assert.equal(c.bytes, statSync(path.join(HELD_ROOT, file)).size, `${file} : taille consignée`);
      assert.ok(!(CREDITS.ids[id] || []).some(x => x.file === file), "jamais à la fois publié et retenu");
    }
  }
  // aucun fichier publié ne vient d'une source retenue
  const heldSources = new Set(Object.values(CREDITS.held).flat().map(c => c.source));
  for (const list of Object.values(CREDITS.ids)) for (const c of list) assert.ok(!heldSources.has(c.source), `${c.file} vient d'une source retenue`);
});
