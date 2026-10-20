// Manager virtuel (BotManager) sur le moteur de l'Arène (W-055 A1/A4/A8) : toutes ses commandes sont
// acceptées par le moteur, le Prix Nobel bat le Stagiaire, ses power-ups servent au bon moment (effet Arène).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ManagerEngine } from "../shared/manager/engine.js";
import { BotManager, buildBotSquad, puUseful } from "../shared/manager/ai.js";
import { getPowerUp } from "../shared/data/content.js";
import { makeRng } from "../shared/rng.js";

test("manager virtuel : toutes ses commandes sont acceptées et le Prix Nobel bat le Stagiaire", () => {
  let nobel = 0, intern = 0, cmds = 0, pus = 0;
  for (let i = 0; i < 14; i++) {
    const rng = makeRng(500 + i);
    const n = buildBotSquad(rng, [], "nobel");
    const s = buildBotSquad(rng, [...n.lineup, ...n.bench], "stagiaire");
    const swap = i % 2;
    const home = { name: "H", ...(swap ? s : n) }, away = { name: "A", ...(swap ? n : s) };
    const e = new ManagerEngine({ home, away, seed: 900 + i, halfTicks: 600 });
    const bots = { home: new BotManager("home", swap ? "stagiaire" : "nobel", rng), away: new BotManager("away", swap ? "nobel" : "stagiaire", rng) };
    while (e.tick()) for (const side of ["home", "away"]) for (const c of bots[side].think(e)) {
      cmds++; if (c.type === "powerup") pus++;
      assert.ok(e.applyCommand({ side, ...c }), JSON.stringify(c) + " phase " + e.phase);
    }
    const nScore = swap ? e.teams.away.score : e.teams.home.score, sScore = swap ? e.teams.home.score : e.teams.away.score;
    if (nScore > sScore) nobel++; else if (sScore > nScore) intern++;
  }
  assert.ok(nobel > intern, `Nobel ${nobel} / Stagiaire ${intern}`);
  assert.ok(cmds > 50 && pus > 20, `commandes ${cmds}, power-ups ${pus}`);
});

test("power-ups du manager virtuel : déclenchés selon leur effet dans l'Arène et la situation de jeu", () => {
  const sit = (o = {}) => ({ phase: "play", own: false, theirs: false, loose: false, ballU: 20, threatDist: null, teamEnergy: 90, minEnergy: 85, players: {}, ...o });
  const me = (o = {}) => ({ dBall: 10, dOpp: 6, crowd: 0, dCarrier: null, keeper: false, carrier: false, energy: 95, goalDist: 25, ...o });
  const shot = getPowerUp("pu_physique_meca_vecteur");          // tir parfait
  assert.equal(puUseful(shot, me({ carrier: true, goalDist: 12 }), sit({ own: true })), true, "porteur près du but");
  assert.equal(puUseful(shot, me({ carrier: true, goalDist: 30 }), sit({ own: true })), false, "trop loin");
  assert.equal(puUseful(shot, me({ goalDist: 10 }), sit({ own: true })), false, "sans ballon");
  const fw = getPowerUp("pu_cyber_firewall");                   // pare-feu : au contact du porteur adverse
  assert.equal(puUseful(fw, me({ dCarrier: 3 }), sit({ theirs: true })), true);
  assert.equal(puUseful(fw, me({ dCarrier: 12 }), sit({ theirs: true })), false);
  const heal = getPowerUp("pu_bio_medecine_triage");            // récupération d'équipe : seulement si fatigue
  assert.equal(puUseful(heal, me(), sit({ teamEnergy: 50, minEnergy: 40 })), true);
  assert.equal(puUseful(heal, me(), sit()), false);
  const wall = getPowerUp("pu_cyber_2fa");                      // mur du gardien : attaquant adverse proche du but
  assert.equal(puUseful(wall, me({ keeper: true }), sit({ theirs: true, threatDist: 10 })), true);
  assert.equal(puUseful(wall, me({ keeper: true }), sit({ theirs: true, threatDist: 30 })), false);
  const wave = getPowerUp("pu_informatique_ctrlz");             // onde de choc : plusieurs adversaires au contact
  assert.equal(puUseful(wave, me({ crowd: 2, dOpp: 1.5 }), sit({ theirs: true })), true);
  assert.equal(puUseful(wave, me({ crowd: 0, dOpp: 8 }), sit({ theirs: true })), false);
});

test("Prix Nobel : remplace ses joueurs fatigués (énergie de match) dans la majorité des matchs complets (B2)", () => {
  let withSubs = 0; const N = 6;
  for (let i = 0; i < N; i++) {
    const rng = makeRng(700 + i);
    const n = buildBotSquad(rng, [], "nobel"); const c = buildBotSquad(rng, [...n.lineup, ...n.bench], "chercheur");
    const swap = i % 2; const nobelSide = swap ? "away" : "home";
    const e = new ManagerEngine({ home: { name: "H", ...(swap ? c : n) }, away: { name: "A", ...(swap ? n : c) }, seed: 300 + i, halfTicks: 1200 });
    const bots = { home: new BotManager("home", swap ? "chercheur" : "nobel", rng), away: new BotManager("away", swap ? "nobel" : "chercheur", rng) };
    while (e.tick()) for (const side of ["home", "away"]) for (const cmd of bots[side].think(e)) e.command(side, cmd);
    if (e.events.some(x => x.type === "SUB" && x.side === nobelSide)) withSubs++;
  }
  assert.ok(withSubs >= N / 2, `remplacements du Nobel dans ${withSubs}/${N} matchs`);
});
