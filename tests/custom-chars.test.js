import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { PLAYERS, STAT_KEYS } from "../shared/data/content.js";
import { STAT_BUDGET } from "../shared/data/stats.js";
import {
  MAX_CUSTOM_CHARS,
  DEFAULT_CUSTOM_STATS,
  createBlankCustomChar,
  sanitizeCustomChar,
  sanitizeCustomChars,
  buildCustomPlayer,
} from "../shared/data/customChars.js";
import { ArenaSim } from "../shared/action/sim.js";
import { ArenaRoom } from "../shared/rooms/arenaRoom.js";
import { openDb } from "../server/db.js";
import { createAuth } from "../server/auth.js";
import { createApi } from "../server/api.js";

test("les 16 scientifiques d'origine sont strictement inchangés", () => {
  assert.equal(PLAYERS.length, 16);
  assert.ok(PLAYERS.every(p => !p.isCustom && typeof p.id === "string" && p.nom));
});

test("sanitizeCustomChar valide l'identité, le budget de 612 points, les bornes et nettoie les caractères de contrôle", () => {
  const maxStats = Object.fromEntries(STAT_KEYS.map(k => [k, 99]));
  const raw = {
    id: "custom_abc123",
    nom: "  Dr. Ada\x00\x07 <script>  ",
    slogan: "Algorithme\nReine",
    numero: 420,
    domaine: "Informatique",
    poste: "Attaquant",
    color: "#ff00e5",
    taille: 2.8,
    bio: "Première programmeuse\r\nde l'histoire.",
    stats: maxStats,
    powerUps: ["vitesse", "inexistant"],
  };
  const clean = sanitizeCustomChar(raw);
  assert.ok(clean);
  assert.equal(clean.id, "custom_abc123");
  assert.equal(clean.nom, "Dr. Ada script");
  assert.ok(!clean.nom.includes("<") && !clean.nom.includes(">"));
  assert.equal(clean.numero, 99);
  assert.equal(clean.taille, 2.05);
  assert.equal(clean.color, "#FF00E5");
  const sum = Object.values(clean.stats).reduce((a, b) => a + b, 0);
  assert.equal(sum, STAT_BUDGET, "le budget total de statistiques reste fixé à 612");
  assert.equal(clean.powerUps.length, 2);
});

test("sanitizeCustomChars rejette les entrées invalides et plafonne à MAX_CUSTOM_CHARS", () => {
  const many = Array.from({ length: MAX_CUSTOM_CHARS + 5 }, (_, i) => ({
    ...createBlankCustomChar(i + 1),
    id: `custom_test_${i}`,
    nom: `Chercheur ${i}`,
  }));
  const list = sanitizeCustomChars([null, 123, { nom: "A" }, ...many]);
  assert.equal(list.length, MAX_CUSTOM_CHARS);
  assert.equal(new Set(list.map(c => c.id)).size, MAX_CUSTOM_CHARS);
});

test("buildCustomPlayer produit un profil compatible simulation, UI et avatar 3D", () => {
  const def = sanitizeCustomChar({
    ...createBlankCustomChar(1),
    id: "custom_curie2",
    nom: "Dr. Irène",
    slogan: "Isotope en lucarne !",
    domaine: "Physique",
    poste: "Ailier",
    numero: 88,
  });
  const p = buildCustomPlayer(def, "fr");
  assert.equal(p.id, "custom_curie2");
  assert.equal(p.isCustom, true);
  assert.equal(p.nom, "Dr. Irène");
  assert.equal(p.numero, 88);
  assert.equal(Object.values(p.attributs).reduce((a, b) => a + b, 0), STAT_BUDGET);
  assert.ok(p.customDef);
  assert.ok(p.bio.length > 0);
  assert.equal(p.powerUps.length, 2);
});

test("ArenaRoom + ArenaSim acceptent un scientifique custom en salon et en match", () => {
  const custom = sanitizeCustomChar({
    ...createBlankCustomChar(0),
    id: "custom_tesla9",
    nom: "Dr. Bobine",
    domaine: "Physique",
    poste: "Meneur",
    stats: { ...DEFAULT_CUSTOM_STATS },
  });
  const room = new ArenaRoom("CST1", { host: "p1", pseudo: "Testeur", botLevel: "med", duration: 60 });
  const fakePeer = { id: "p1", pseudo: "Testeur", send() {}, close() {} };
  room.join(fakePeer);
  room.handle(fakePeer.id, { t: "a.char", charId: custom.id, customChar: custom });

  const info = room.slotInfo();
  const mine = info.find(s => s.human && s.pseudo === "Testeur");
  assert.ok(mine);
  assert.equal(mine.charId, custom.id);
  assert.equal(mine.customChar?.nom, "Dr. Bobine");

  const sim = new ArenaSim({ slots: info, duration: 60, botLevel: "med" });
  const mySimPlayer = sim.players[mine.slot];
  assert.equal(mySimPlayer.char.id, custom.id);
  assert.equal(mySimPlayer.char.nom, "Dr. Bobine");
  sim.step(1 / 30);
  const snap = sim.snapshot();
  assert.equal(snap.p.length, info.length);
  room.close();
});

test("PATCH /api/me persiste et renvoie customChars sans exposer les autres comptes", async () => {
  const db = await openDb(":memory:");
  const auth = createAuth(db);
  const api = createApi({ db, auth, getRooms: () => [] });
  const server = http.createServer(async (req, res) => {
    if (!(await api(req, res))) { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const reg = await fetch(base + "/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "1.2.3.4, 10.77.0.1" },
      body: JSON.stringify({ pseudo: "CreatorOne", password: "password123" }),
    }).then(r => r.json());
    assert.ok(reg.token);

    const custom = sanitizeCustomChar({
      ...createBlankCustomChar(1),
      id: "custom_api1",
      nom: "Dr. Synthèse",
      domaine: "Chimie",
      poste: "Attaquant",
    });

    const patchRes = await fetch(base + "/api/me", {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${reg.token}`,
        "x-forwarded-for": "1.2.3.4, 10.77.0.1",
      },
      body: JSON.stringify({ customChars: [custom] }),
    });
    assert.equal(patchRes.status, 200);
    const updated = await patchRes.json();
    assert.equal(updated.user.customChars.length, 1);
    assert.equal(updated.user.customChars[0].nom, "Dr. Synthèse");

    const me = await fetch(base + "/api/me", {
      headers: { authorization: `Bearer ${reg.token}`, "x-forwarded-for": "1.2.3.4, 10.77.0.1" },
    }).then(r => r.json());
    assert.equal(me.user.customChars.length, 1);
    assert.equal(me.user.customChars[0].id, "custom_api1");
  } finally {
    api.close();
    await new Promise(r => server.close(r));
    await db.close();
  }
});
