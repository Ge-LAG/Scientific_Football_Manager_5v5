// Power-ups depuis le moteur unique (W-055 A4) : ce que les textes de l'interface annoncent (choix des power-ups
// emportés au Labo Tactique, fiche du scientifique, bibliothèque — shared/manager/puInfo.js) est ce que le moteur
// applique (shared/action/sim.js) : bonus du lanceur, malus adverses (Labo Tactique : ceux du power-up, dans le
// rayon de l'aura ou pour toute l'équipe ; Arène : seulement Sang-froid −8 de l'aura, dans son rayon), énergie
// rendue, durée et recharge en temps de jeu.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ArenaSim, statOf } from "../shared/action/sim.js";
import { ALL_POWER_UPS, getPlayer, puText } from "../shared/data/content.js";
import { puEffects, puLines, puSummary } from "../shared/manager/puInfo.js";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";

const OTHERS = ["djilani", "lucien", "thibault", "joffrey", "loic", "patrice", "roland", "theo", "aurelien", "mederic", "yacine", "guillaume"];
const tOf = dict => (k, p = {}) => { assert.ok(k in dict, "clé " + k); return dict[k].replace(/\{(\w+)\}/g, (_, x) => String(p[x])); };

// caster en slot 2 (équipe 0) avec ce power-up emporté ; adversaire proche (slot 6, 2 m) et lointain (slot 8, ≈ 34 m)
function setup(pu, opponentDebuffs) {
  const ids = OTHERS.filter(id => id !== pu.joueur).slice(0, 10); ids[2] = pu.joueur;
  const other = getPlayer(pu.joueur).powerUps.find(x => x.id !== pu.id).id;
  const slots = ids.map((c, k) => ({ charId: c, ...(k === 2 ? { loadout: [pu.id, other] } : {}) }));
  const sim = new ArenaSim({ slots, seed: 4, halfSeconds: 60, fatigue: true, opponentDebuffs });
  sim.phase = "play"; sim.ball.owner = -1; sim.ball.x = 0; sim.ball.z = -12;
  const c = sim.players[2], near = sim.players[6], far = sim.players[8];
  c.x = -14; c.z = 0; near.x = -12; near.z = 0; far.x = 18; far.z = 11;
  for (const q of sim.players) { q.energy = 60; q.stamina = 60; }
  return { sim, c, near, far };
}

test("chaque power-up : le moteur applique exactement les effets annoncés (Labo Tactique et Arène)", () => {
  let mgrOpp = 0, arenaOpp = 0, heal = 0;
  for (const pu of ALL_POWER_UPS) {
    const x = puEffects(pu);
    assert.ok(x.duration > 0 && x.cooldown > x.duration, pu.id + " : durée et recharge de l'Arène");
    for (const mode of ["manager", "arena"]) {
      const { sim, c, near, far } = setup(pu, mode === "manager");
      const keys = [...new Set(["Vision", "Sang-froid", "Vitesse", "Tacle", "Force", "Finition", "Dribble", "Endurance", ...x.buffs.map(b => b[0])])];
      const before = q => Object.fromEntries(keys.map(k => [k, statOf(q, k, sim)]));
      const c0 = before(c), n0 = before(near), f0 = before(far), e0 = c.energy;
      assert.ok(sim.activatePowerUp(c, 0), pu.id + " activé");
      const u = c.pus[0];
      assert.ok(Math.abs(u.until - sim.time - x.duration) < 1e-9 && Math.abs(u.cd - sim.time - x.cooldown) < 1e-9, pu.id + " : durée / recharge annoncées");
      // bonus du lanceur (deux modes), y compris les valeurs négatives
      const raw = (q, k) => q.char.attributs[k] + (sim.teamMods[q.team][k] || 0);
      const mind = k => (pu.arena.effect === "teamAura" && (k === "Vision" || k === "Sang-froid") ? pu.arena.value : 0); // aura d'équipe
      for (const [k, v] of x.buffs) { const w = v + mind(k); if (raw(c, k) + w > 1 && raw(c, k) + w < 99) assert.ok(Math.abs((statOf(c, k, sim) - c0[k]) - w * fatigueK(c)) < 1e-6, `${pu.id} ${mode} : bonus ${k}`); }
      // malus adverses annoncés pour ce mode (et aucun autre)
      const opp = mode === "manager" ? x.manager.opp : x.arena.opp;
      const want = new Map(opp ? opp.list : []);
      for (const k of keys) {
        const dn = statOf(near, k, sim) - n0[k], df = statOf(far, k, sim) - f0[k];
        const w = want.get(k) || 0;
        if (raw(near, k) + w > 1) assert.ok(Math.abs(dn - w * fatigueK(near)) < 1e-6, `${pu.id} ${mode} : malus ${k} proche (${dn} / ${w})`);
        const wf = opp && !opp.radius ? w : 0;
        if (raw(far, k) + wf > 1) assert.ok(Math.abs(df - wf * fatigueK(far)) < 1e-6, `${pu.id} ${mode} : malus ${k} lointain (${df} / ${wf})`);
      }
      if (opp) mode === "manager" ? mgrOpp++ : arenaOpp++;
      // énergie rendue (fatigue de match, Labo Tactique) : annoncée ⇔ appliquée
      if (mode === "manager") { assert.equal(c.energy - e0, Math.min(100 - e0, x.manager.energy), pu.id + " : énergie"); if (x.manager.energy) heal++; }
    }
  }
  assert.ok(mgrOpp >= 5 && arenaOpp >= 3 && heal >= 3, `couverture : ${mgrOpp} malus Labo, ${arenaOpp} malus Arène, ${heal} soins`);
});
// facteur de fatigue de statOf (énergie 60, endurance de sprint 60 : aucun malus) — gardé explicite
function fatigueK(q) { const e = q.energy, s = Math.min(q.stamina, e); return (s < 40 ? 0.82 + 0.18 * s / 40 : 1) * (e < 50 ? 0.9 + 0.1 * e / 50 : 1); }

test("textes FR/EN : effet en jeu, bonus, malus et énergie du Labo Tactique, durée et recharge réelles (plus les 40 s / 460 s d'avant)", () => {
  const catalyse = ALL_POWER_UPS.find(p => p.id === "pu_chimie_catalyse"), froid = ALL_POWER_UPS.find(p => p.id === "pu_agro_chainedufroid");
  const triage = ALL_POWER_UPS.find(p => p.id === "pu_bio_medecine_triage");
  for (const [lang, dict] of [["fr", fr], ["en", en]]) {
    const t = tOf(dict);
    const a = puLines(catalyse, t, lang);
    assert.equal(a.effect, puText(catalyse, lang).arena);
    // même malus dans les deux modes (Sang-froid −8 à moins de 9 m) : annoncé une seule fois, avec les bonus
    assert.equal(a.manager, null); assert.equal(a.arena, null);
    for (const mode of ["manager", "arena"]) { const s = puSummary(catalyse, t, lang, mode); assert.match(s, /9 m/); assert.match(s, lang === "fr" ? /Sang-froid −8/ : /Composure −8/); }
    const hp = puLines(ALL_POWER_UPS.find(p => p.id === "pu_cyber_honeypot"), t, lang); // malus propre à chaque mode
    assert.match(hp.manager, lang === "fr" ? /Vitesse −5/ : /Speed −5/); assert.match(hp.arena, lang === "fr" ? /Sang-froid −8/ : /Composure −8/);
    assert.match(a.timing, new RegExp(`^${catalyse.arena.duration} s .*${catalyse.arena.cooldown} s`));
    assert.ok(!a.timing.includes(String(catalyse.cooldown)), "plus la recharge de l'ancien mode Manager");
    const f = puLines(froid, t, lang);
    assert.match(f.manager, lang === "fr" ? /toute l'équipe adverse/ : /whole opposing team/);
    assert.equal(f.arena, null, "gel : aucun malus d'équipe dans l'Arène");
    const h = puLines(triage, t, lang);
    assert.match(h.manager, /\+25/);
    for (const pu of ALL_POWER_UPS) {
      const s = puSummary(pu, t, lang);
      assert.ok(s.includes(puText(pu, lang).arena) && s.includes(`${pu.arena.duration} s`) && !s.includes("undefined"), pu.id + " " + lang);
      for (const [k, v] of Object.entries(pu.buffs)) assert.ok(s.includes(`${v > 0 ? "+" : "−"}${Math.abs(v)}`), `${pu.id} ${lang} : bonus ${k}`);
    }
  }
});
