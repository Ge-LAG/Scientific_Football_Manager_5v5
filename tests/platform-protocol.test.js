// W-064 (plateforme) — briques pures du protocole : profil par différences (B1), pseudos d'invités traduits côté
// client (B9), file hors ligne (B8), comparaison de versions (A2). Aucun réseau.
import { test } from "node:test";
import assert from "node:assert/strict";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";
import { PLAYERS, defaultLoadout } from "../shared/data/content.js";
import { PROTOCOL_VERSION, guestPseudo, parseGuestPseudo, cleanGuestName, frameLimit, MAX_FRAME_BYTES, DEFAULT_FRAME_BYTES } from "../shared/protocol.js";
import { profileUpdate, combineProfileUpdates, applyProfileUpdate, profileFrames, profileDeltaFrames, sanitizeProfileDelta, byteLength } from "../shared/profile.js";
import { localizeMessage, localizeGuests, displayPseudo } from "../src/net/guestNames.js";
import { enqueue, QUEUE_MAX, reconnectDelay } from "../src/net/connection.js";
import { compareBuild, noteServerBuild, getVersionState, dismissUpdate, resetVersionState, versionLabel } from "../src/net/version.js";
import { fullProfile, plainProfile } from "./platform-fixtures.js";

const fmtFor = cat => (kind, v) => (kind === "anon" ? cat["guest.anon"].replace("{id}", v) : cat["guest.named"].replace("{name}", v));

test("B1 : un profil complet de 16 scientifiques dépasse l'ancienne limite de 8 Kio, mais tient dans la limite du type « profile »", () => {
  const msg = { t: "profile", ...fullProfile() };
  const size = byteLength(JSON.stringify(msg));
  assert.ok(size > 8 * 1024, `profil complet ${size} o > 8 Kio (ancienne maxPayload)`);
  assert.equal(frameLimit("profile"), MAX_FRAME_BYTES);
  assert.equal(frameLimit("room.create"), DEFAULT_FRAME_BYTES, "les autres messages gardent 8 Kio");
  assert.ok(size < frameLimit("profile"));
});

test("B1 : découpage en trames ≤ limite ; rejouées dans l'ordre, elles reconstruisent exactement le profil", () => {
  const prof = fullProfile();
  for (const max of [48 * 1024, 4096, 1500]) {
    const frames = profileFrames(prof, max);
    assert.ok(frames.every(f => byteLength(JSON.stringify(f)) <= max), `trames ≤ ${max} o`);
    assert.equal(frames[0].delta, undefined, "la première trame est complète (remplace le profil)");
    assert.ok(frames.slice(1).every(f => f.delta === true), "les suivantes sont différentielles");
    let cur = null;
    for (const f of frames) cur = applyProfileUpdate(cur, profileUpdate(JSON.parse(JSON.stringify(f))));
    assert.deepEqual(plainProfile(cur), plainProfile(prof), `reconstruction (${frames.length} trame(s) à ${max} o)`);
  }
  assert.equal(profileFrames(prof).length, 1, "aujourd'hui : une seule trame à 48 Kio");
  assert.deepEqual(profileFrames({}).map(f => f.t), ["profile"], "profil vide : une trame complète vide (efface l'ancien)");
});

test("B1 : différences — seuls les scientifiques cités changent, null retire l'entrée, valeurs hostiles nettoyées", () => {
  const [a, b, c] = PLAYERS.map(p => p.id);
  const base = applyProfileUpdate(null, profileUpdate({ t: "profile", ...fullProfile() }));
  const d = sanitizeProfileDelta({ looks: { [a]: { glasses: "none" }, [b]: null, __proto__: { x: 1 }, inconnu: {} }, loadouts: { [c]: ["pas-un-pu"] }, statAlloc: { [a]: { Finition: 99999 } } });
  assert.deepEqual(Object.keys(d.looks).sort(), [a, b].sort(), "clés inconnues ignorées");
  assert.equal(d.looks[b], null);
  assert.equal(d.looks[a].glasses, "none");
  assert.deepEqual(d.loadouts[c], defaultLoadout(c), "power-up étranger remplacé par la sélection par défaut");
  assert.equal(d.statAlloc[a], undefined, "répartition invalide ignorée (pas appliquée, pas effacée)");
  const after = applyProfileUpdate(base, { reset: false, ...d });
  assert.equal(after.looks[a].glasses, "none");
  assert.equal(after.looks[b], undefined, "null : entrée retirée");
  assert.equal(Object.keys(after.looks).length, PLAYERS.length - 1, "les autres apparences sont intactes");
  assert.deepEqual(after.statAlloc[a], base.statAlloc[a]);
  assert.equal(Object.getPrototypeOf(after.looks), null, "tables sans prototype");
});

test("B1 : mises à jour réunies (limite de 2 applications/s) — aucune différence perdue, une trame complète remet à zéro", () => {
  const [a, b] = PLAYERS.map(p => p.id);
  const d1 = profileUpdate({ t: "profile", delta: true, looks: { [a]: { glasses: "none" } } });
  const d2 = profileUpdate({ t: "profile", delta: true, looks: { [b]: { glasses: "round" } }, loadouts: { [a]: defaultLoadout(a) } });
  const both = combineProfileUpdates(d1, d2);
  assert.deepEqual(Object.keys(both.looks).sort(), [a, b].sort(), "« le dernier gagne » perdait la première différence");
  assert.equal(both.reset, false);
  const full = profileUpdate({ t: "profile", looks: { [a]: {} } });
  assert.equal(combineProfileUpdates(both, full), full, "complète : remplace ce qui précède");
  const afterFull = combineProfileUpdates(full, profileUpdate({ t: "profile", delta: true, looks: { [a]: null, [b]: {} } }));
  assert.equal(afterFull.reset, true);
  assert.deepEqual(Object.keys(afterFull.looks), [b], "null après une complète : l'entrée disparaît");
});

test("B1 : trames différentielles du client (scientifiques modifiés, null pour un retrait)", () => {
  const prof = fullProfile();
  const [a, b] = PLAYERS.map(p => p.id);
  delete prof.looks[b];
  const frames = profileDeltaFrames(prof, { looks: new Set([a, b]), loadouts: [], statAlloc: new Set([a]) });
  assert.equal(frames.length, 1);
  assert.equal(frames[0].delta, true);
  assert.deepEqual(frames[0].looks, { [a]: prof.looks[a], [b]: null });
  assert.deepEqual(frames[0].statAlloc, { [a]: prof.statAlloc[a] });
  assert.ok(byteLength(JSON.stringify(frames[0])) < 2048, "une modification = quelques centaines d'octets, pas le profil entier");
  assert.deepEqual(profileDeltaFrames(prof, {}), [], "rien de modifié : rien à envoyer");
});

test("B9 : pseudo d'invité neutre côté serveur, traduit côté client en FR et EN", () => {
  assert.equal(guestPseudo("Zoé", "abcd1234"), "~Zoé");
  assert.equal(guestPseudo("", "abcd1234"), "~#ABCD");
  assert.equal(guestPseudo("<b>Zo~é</b>  !", "x"), "~bZoéb", "caractères interdits retirés (~ compris)");
  assert.equal(cleanGuestName("  a   b  "), "a b");
  assert.equal(cleanGuestName("x".repeat(40)).length, 20);
  assert.deepEqual(parseGuestPseudo("~Zoé"), { name: "Zoé" });
  assert.deepEqual(parseGuestPseudo("~#ABCD"), { anon: "ABCD" });
  assert.equal(parseGuestPseudo("Alice_Labo"), null, "pseudo de compte : jamais marqué (le ~ y est interdit)");
  assert.equal(displayPseudo("~Zoé", fmtFor(fr)), "Zoé (invité)");
  assert.equal(displayPseudo("~Zoé", fmtFor(en)), "Zoé (guest)");
  assert.equal(displayPseudo("~#ABCD", fmtFor(fr)), "Invité-ABCD");
  assert.equal(displayPseudo("~#ABCD", fmtFor(en)), "Guest-ABCD");
  assert.equal(displayPseudo("Alice_Labo", fmtFor(en)), "Alice_Labo");
});

test("B9 : traduction des messages reçus — pseudos (sièges, places, spectateurs, hôte, emote) ; noms de clubs intacts ; original non modifié", () => {
  const state = {
    t: "room.state", code: "ABC", opts: { public: true },
    seats: { home: { pseudo: "~Zoé", club: { name: "~Club libre" } }, away: { pseudo: "Alice_Labo", club: { name: "Labo" } } },
    slots: [{ slot: 0, pseudo: "~#ABCD" }, { slot: 1, pseudo: null }],
    spectators: ["~Yann", "Bob"],
  };
  const frozen = JSON.stringify(state);
  const out = localizeMessage(state, fmtFor(en));
  assert.equal(JSON.stringify(state), frozen, "copie : le message d'origine n'est pas modifié");
  assert.equal(out.seats.home.pseudo, "Zoé (guest)");
  assert.equal(out.seats.away.pseudo, "Alice_Labo");
  assert.equal(out.seats.home.club.name, "~Club libre", "un nom de club n'est pas un pseudo");
  assert.equal(out.slots[0].pseudo, "Guest-ABCD");
  assert.equal(out.slots[1].pseudo, null);
  assert.deepEqual(out.spectators, ["Yann (guest)", "Bob"]);
  assert.equal(localizeMessage({ t: "emote", from: "~Zoé", e: "GG" }, fmtFor(fr)).from, "Zoé (invité)");
  assert.equal(localizeGuests({ rooms: [{ host: "~#BEEF" }] }, fmtFor(fr)).rooms[0].host, "Invité-BEEF", "/api/rooms");
  const snap = { t: "a.snap", s: { pseudo: "~x" } };
  assert.equal(localizeMessage(snap, fmtFor(fr)), snap, "instantanés (20 Hz) non parcourus");
  const plain = { t: "room.state", seats: { home: { pseudo: "Alice" } } };
  assert.equal(localizeMessage(plain, fmtFor(fr)), plain, "rien à traduire : même objet (pas de copie inutile)");
});

test("B8 : file hors ligne bornée, sans messages transitoires (a.in, ping, room.list, emote, profil)", () => {
  let q = [];
  for (const t of ["a.in", "ping", "room.list", "emote", "profile"]) q = enqueue(q, { t });
  assert.equal(q.length, 0, "transitoires : jamais rejoués après une reconnexion");
  for (let i = 0; i < 100; i++) q = enqueue(q, { t: "m.cmd", i });
  assert.equal(q.length, QUEUE_MAX, "bornée");
  assert.equal(q[0].i, 100 - QUEUE_MAX, "les plus anciens tombent");
  assert.equal(q.at(-1).i, 99);
  assert.deepEqual([0, 1, 2, 3, 4, 10].map(reconnectDelay), [500, 1000, 2000, 4000, 8000, 8000]);
});

test("A2 : comparaison de versions — protocole différent → « outdated » ; autre build → « update » (build de production seulement)", () => {
  const me = { version: "4.0.0", commit: "2ee265a", proto: PROTOCOL_VERSION };
  assert.equal(compareBuild({ proto: PROTOCOL_VERSION, version: "4.0.0", commit: "2ee265abcd" }, me), null, "même commit (préfixe court)");
  assert.equal(compareBuild({ proto: PROTOCOL_VERSION + 1, version: "4.0.0", commit: "2ee265a" }, me), "outdated");
  assert.equal(compareBuild({ outdated: true }, me), "outdated");
  assert.equal(compareBuild({ proto: PROTOCOL_VERSION, version: "4.0.0", commit: "1234567" }, me), "update");
  assert.equal(compareBuild({ proto: PROTOCOL_VERSION, version: "4.1.0", commit: "unknown" }, me), "update", "commit inconnu : la version suffit");
  assert.equal(compareBuild({ proto: PROTOCOL_VERSION, version: "4.1.0" }, { ...me, version: "dev", commit: "unknown" }), null, "client de développement : jamais « update »");
  assert.equal(compareBuild(null, me), null);
  assert.equal(versionLabel("4.0.0", "2ee265a9f0"), "4.0.0 (2ee265a)");
  assert.equal(versionLabel("4.0.0", "unknown"), "4.0.0");

  resetVersionState();
  noteServerBuild({ proto: PROTOCOL_VERSION, version: "9.9.9", commit: "abcdef1" }, { prod: false, client: me });
  assert.equal(getVersionState().update, false, "serveur de développement : pas de bandeau");
  noteServerBuild({ proto: PROTOCOL_VERSION, version: "9.9.9", commit: "abcdef1" }, { prod: true, client: me });
  assert.equal(getVersionState().update, true);
  dismissUpdate();
  noteServerBuild({ proto: PROTOCOL_VERSION, version: "9.9.9", commit: "abcdef1" }, { prod: true, client: me });
  assert.equal(getVersionState().update, false, "« Plus tard » : le sondage de santé ne le rouvre pas");
  noteServerBuild({ proto: PROTOCOL_VERSION + 1 });
  assert.equal(getVersionState().outdated, true, "protocole différent : toujours signalé");
  resetVersionState();
});

test("A2 / B9 : textes FR et EN présents (« Nouvelle version — recharger »)", () => {
  assert.equal(fr["version.reload"], "Nouvelle version — recharger");
  assert.equal(en["version.reload"], "New version — reload");
  for (const k of ["version.outdatedText", "version.updateText", "version.later", "settings.about", "guest.named", "guest.anon", "error.ROOM_QUOTA"]) {
    assert.ok(fr[k] && en[k] && fr[k] !== en[k], k);
  }
  assert.ok(fr["version.label"].includes("{version}") && en["version.label"].includes("{version}"));
});
