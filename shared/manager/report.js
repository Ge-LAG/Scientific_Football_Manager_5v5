// Rapport de match Manager (contrat C1, map manager.md §1.7) construit à partir des statistiques par
// scientifique de la simulation (sim.cstats) : équipes, joueurs (minutes > 0, remplaçants compris), notes,
// homme du match, événements, durée réglementaire et chronologie xG. Pas de cartons (Vision §3).
import { SIDES } from "./translate.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r2 = v => Math.round(v * 100) / 100;
export const TEAM_STAT_KEYS = ["shots", "onTarget", "xg", "passes", "passesOk", "tackles", "fouls", "saves", "powerups", "subs", "blocks", "keyPasses"];
export const PLAYER_STAT_KEYS = ["goals", "assists", "shots", "onTarget", "xg", "passes", "passesOk", "tackles", "interceptions", "dribbles", "saves", "conceded", "fouls", "powerups", "keyPasses", "blocks", "minutes"];

// statistiques d'un scientifique (sim.cstats + buts encaissés et minutes tenus par le moteur)
export function playerStats(eng, id) {
  const e = eng.pl[id]; const c = eng.sim.statsOf(SIDES.indexOf(e.side), id) || {};
  const out = {};
  for (const k of PLAYER_STAT_KEYS) out[k] = c[k] || 0;
  out.conceded = e.conceded; out.minutes = e.minutes;
  return out;
}

// statistiques d'équipe = somme des scientifiques (tacles = tacles + interceptions, comme l'ancien moteur)
export function teamStats(eng, side) {
  const t = eng.teams[side]; const s = Object.fromEntries(TEAM_STAT_KEYS.map(k => [k, 0]));
  for (const id of eng.rosterOf(side)) {
    const c = eng.sim.statsOf(SIDES.indexOf(side), id); if (!c) continue;
    s.shots += c.shots; s.onTarget += c.onTarget; s.xg += c.xg; s.passes += c.passes; s.passesOk += c.passesOk;
    s.tackles += c.tackles + c.interceptions; s.fouls += c.fouls; s.saves += c.saves; s.powerups += c.powerups;
    s.blocks += c.blocks; s.keyPasses += c.keyPasses;
  }
  s.subs = 3 - t.subsLeft;
  return s;
}

export function possessionPct(sim) {
  const [h, a] = sim.possSteps; const tot = h + a;
  if (!tot) return [50, 50];
  const ph = Math.round(h / tot * 100); return [ph, 100 - ph];
}

// Notes Manager (formule historique sans cartons) : gardien = lineup[0] au coup de sifflet final.
export function computeRatings(eng) {
  const [h, a] = eng.sim.score;
  for (const id of Object.keys(eng.pl)) {
    const e = eng.pl[id]; if (e.minutes <= 0) continue;
    const s = playerStats(eng, id); const res = e.side === "home" ? Math.sign(h - a) : Math.sign(a - h);
    const isK = eng.teams[e.side].lineup[0] === id;
    let r = 6 + s.goals * 1.0 + s.assists * 0.6 + s.onTarget * 0.12 + s.passesOk * 0.012 + (s.tackles + s.interceptions) * 0.15 + s.dribbles * 0.1
      + s.blocks * 0.1 + s.keyPasses * 0.15 + (isK ? s.saves * 0.3 - s.conceded * 0.22 : 0) - s.fouls * 0.1 + res * 0.4 + s.powerups * 0.05;
    if (isK && (e.side === "home" ? a : h) === 0) r += 0.6;
    e.rating = Math.round(clamp(r, 3, 10) * 10) / 10;
  }
}

export function mvpOf(eng) {
  const list = Object.values(eng.pl).filter(e => e.minutes > 0);
  const goals = id => eng.sim.statsOf(SIDES.indexOf(eng.pl[id].side), id)?.goals || 0;
  list.sort((x, y) => y.rating - x.rating || goals(y.id) - goals(x.id));
  return list[0]?.id || null;
}

export function buildReport(eng) {
  const teams = {};
  const [ph, pa] = possessionPct(eng.sim);
  for (const side of SIDES) {
    const t = eng.teams[side]; const st = teamStats(eng, side);
    teams[side] = { name: t.name, colors: t.colors, crest: t.crest, score: t.score, formation: t.formation, strategy: t.strategy.id, synergies: t.synergies,
      stats: { ...st, xg: r2(st.xg), possession: side === "home" ? ph : pa } };
  }
  const players = Object.values(eng.pl).filter(e => e.minutes > 0).map(e => {
    const s = playerStats(eng, e.id);
    return { id: e.id, side: e.side, rating: e.rating, stamina: Math.round(clamp(e.stamina, 0, 100)), stats: { ...s, xg: r2(s.xg), minutes: Math.max(1, Math.round(s.minutes)) } };
  });
  return { teams, players, mvp: mvpOf(eng), events: eng.events, duration: eng.maxTime, xgTimeline: eng.xgTimeline };
}
