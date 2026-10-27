// Adaptateur « passe-plat » de la vue Stade 3D du Manager (W-055 A2) : le match Manager est joué par le moteur
// de l'Arène, l'instantané reçu contient donc l'instantané brut de l'Arène (s.arena) et ses événements (aev).
// Seule l'horloge change : la salle peut lire le match en accéléré (×2, ×4 ; s.ts = pas de simulation par
// intervalle) ; le temps de PRÉSENTATION (interpolation, ralenti) est l'horloge de lecture de la salle (s.pt, et
// e.pt pour chaque événement, exacts même quand un intervalle de rattrapage mêle ×4 et ×1), à défaut le temps
// de jeu divisé par ts. Les vitesses restent en temps de jeu : la course ou le sprint affichés ne dépendent pas
// de la vitesse de lecture (l'animation est accélérée par timeScale côté vue).
// Chaque événement porte aussi ts = l'échelle de la lecture qui y a mené (pas de sa tranche, sinon instantané
// précédent) : la vue s'en sert pour le ralenti d'un but, qui couvre la même durée de JEU avant le but au même
// rythme quelle que soit la vitesse (render/matchMoments.js goalReplay ; sans ts, à ×4, le « ralenti » montrait
// quatre fois plus de jeu en accéléré).
// Chaque instantané converti porte ts = temps de jeu par seconde de présentation sur l'intervalle qui y mène
// (mesuré : exact quand un intervalle de rattrapage mêle ×4 et ×1) : la vue en tire le rythme de l'animation, des
// gestes chorégraphiés et du ballon de la tranche AFFICHÉE (direct comme ralenti d'un passage à ×4, I5).
// bench : remplaçants encore disponibles par équipe (banc de touche du stade, setBench).

import { TICK_HZ } from "../../shared/action/sim.js"; // pas de simulation par seconde de jeu

// setup : composition initiale du match (apparences et power-ups emportés de chaque club)
export function createManagerAdapter(setup = null) {
  let slots = null, slotKey = "", pt = 0, lastT = null, ts = 1, lastK = null;
  const side = i => (i < 5 ? "home" : "away");

  function slotsFrom(teams) {
    const ids = [...teams.home.lineup.slice(0, 5), ...teams.away.lineup.slice(0, 5)];
    return ids.map((charId, i) => ({ slot: i, team: i < 5 ? 0 : 1, charId, human: false, look: setup?.[side(i)]?.looks?.[charId] || null, loadout: setup?.[side(i)]?.loadouts?.[charId] || null }));
  }

  // s : instantané Manager (avec s.arena) ; aev : événements bruts de l'Arène depuis l'instantané précédent
  function convert(s, aev) {
    const key = s.teams.home.lineup.join() + "|" + s.teams.away.lineup.join() + "|" + (s.teams.home.bench?.length ?? 0) + "|" + (s.teams.away.bench?.length ?? 0);
    let changed = false;
    if (key !== slotKey) { slotKey = key; slots = slotsFrom(s.teams); changed = true; }
    const a = s.arena; const scale = s.ts > 0 ? s.ts : 1;
    const ptPrev = pt, tPrev = lastT, playScale = lastT == null ? scale : ts;
    if (Number.isFinite(s.pt)) pt = lastT == null ? s.pt : Math.max(pt, s.pt); // horloge de lecture de la salle
    else if (lastT == null) pt = a.t; else if (a.t > lastT) pt += (a.t - lastT) / scale;
    lastT = Math.max(lastT ?? a.t, a.t); ts = scale;
    const events = (aev || []).map(e => ({ ...e, t: Number.isFinite(e.pt) ? Math.min(pt, e.pt) : tPrev == null ? pt : Math.min(pt, Math.max(ptPrev, ptPrev + (e.t - tPrev) / scale)), ts: e.ts > 0 ? e.ts : playScale }));
    // rythme de la tranche : temps de jeu écoulé / temps de présentation écoulé (borné), à défaut l'échelle annoncée ;
    // temps de jeu compté en pas de simulation (a.k, exact) plutôt qu'en a.t (arrondi au centième : ±15 % sur 2 pas)
    const kPrev = lastK; lastK = Number.isFinite(a.k) ? a.k : null;
    const dPt = pt - ptPrev, dGame = tPrev == null ? 0 : kPrev != null && lastK != null ? (lastK - kPrev) / TICK_HZ : a.t - tPrev;
    // (horloge de lecture arrondie à la ms : ±2 % autour de l'échelle annoncée ramenés à celle-ci)
    let seg = tPrev != null && dPt > 1e-6 && dGame > 0 ? Math.min(8, Math.max(0.25, dGame / dPt)) : scale;
    if (Math.abs(seg - scale) <= 0.05 * scale) seg = scale;
    const bench = [s.teams.home.bench?.length ?? 0, s.teams.away.bench?.length ?? 0];
    return { snap: { ...a, t: pt, ts: seg }, events, slots, changed, bench };
  }
  return { convert, timeScale: () => ts };
}
