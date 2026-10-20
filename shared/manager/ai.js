// Manager virtuel (bot) — trois niveaux : Stagiaire, Chercheur, Prix Nobel.
// Il n'agit que par commandes (stratégie, power-up, remplacement, causerie), toutes valides au moment où
// elles sont émises ; sur le terrain, les scientifiques sont joués par le moteur de l'Arène (W-055).
import { PLAYERS, getPlayer, keeperRating, FORMATIONS, STRATEGIES } from "../data/content.js";
import { synergyBonus } from "../data/enrichment.js";
import { TACTICS_MATRIX, bestResponseFrom, safestAgainst, sharpestAgainst } from "./tactics-matrix.js";

// subStamina : énergie de match sous laquelle le joueur de champ le plus fatigué est remplacé ;
// subLate : seuil (plus haut) appliqué dans le dernier tiers du match (« jambes fraîches »)
// puChance : probabilité de saisir une occasion utile de power-up ; puEvery : ticks entre deux examens
export const DIFFICULTIES = {
  stagiaire: { fr: "Stagiaire", en: "Intern", think: 60, puChance: 0.12, subStamina: 0, subLate: 0, adapt: false, counterPick: false, puEvery: 30 },
  chercheur: { fr: "Chercheur", en: "Researcher", think: 30, puChance: 0.3, subStamina: 42, subLate: 52, adapt: true, counterPick: false, puEvery: 10 },
  nobel:     { fr: "Prix Nobel", en: "Nobel Laureate", think: 15, puChance: 0.85, subStamina: 56, subLate: 68, adapt: true, counterPick: true, puEvery: 5 },
};

const A = (p, k) => p.attributs[k];
export const ROLE_SCORE = {
  gk: p => keeperRating(p),
  def: p => A(p, "Tacle") * 0.4 + A(p, "Force") * 0.2 + A(p, "Sang-froid") * 0.2 + A(p, "Vision") * 0.1 + A(p, "Endurance") * 0.1,
  mid: p => A(p, "Vision") * 0.3 + A(p, "Dribble") * 0.2 + A(p, "Endurance") * 0.2 + A(p, "Tacle") * 0.15 + A(p, "Finition") * 0.15,
  att: p => A(p, "Finition") * 0.45 + A(p, "Dribble") * 0.2 + A(p, "Vitesse") * 0.2 + A(p, "Sang-froid") * 0.15,
};

// Ordonne 5 titulaires selon les rôles de la formation (gardien en premier) ; le reste va au banc.
// resolve : id → scientifique (permet d'utiliser la répartition de points d'un manager).
export function autoLineup(ids, formation = "2-2", resolve = getPlayer) {
  const roles = FORMATIONS[formation]?.roles || FORMATIONS["2-2"].roles;
  const pool = ids.map(resolve).filter(Boolean);
  const lineup = [];
  for (const role of roles) {
    const best = pool.filter(p => !lineup.includes(p.id)).sort((a, b) => ROLE_SCORE[role](b) - ROLE_SCORE[role](a))[0];
    if (best) lineup.push(best.id);
  }
  return { lineup, bench: pool.map(p => p.id).filter(id => !lineup.includes(id)).slice(0, 3) };
}

// Valeur d'une équipe (sert au bot pour choisir ses recrues).
export function teamValue(ids, formation = "2-2") {
  const { lineup } = autoLineup(ids, formation);
  const roles = FORMATIONS[formation].roles;
  const players = lineup.map(getPlayer);
  const syn = Object.values(synergyBonus(players)).reduce((a, b) => a + b, 0);
  return players.reduce((s, p, i) => s + ROLE_SCORE[roles[i]](p), 0) + syn * 4;
}

// Choix d'une recrue pendant une draft (ou d'une équipe complète contre un humain).
export function pickForDraft(myIds, availableIds, difficulty, rng) {
  if (difficulty === "stagiaire") return rng.pick(availableIds);
  let best = null;
  for (const id of availableIds) {
    const v = teamValue([...myIds, id]) + (difficulty === "chercheur" ? rng() * 30 : rng() * 6);
    if (!best || v > best.v) best = { id, v };
  }
  return best.id;
}

export function buildBotSquad(rng, excludeIds = [], difficulty = "chercheur", size = 8) {
  let avail = PLAYERS.map(p => p.id).filter(id => !excludeIds.includes(id));
  const mine = [];
  while (mine.length < size && avail.length) { const id = pickForDraft(mine, avail, difficulty, rng); mine.push(id); avail = avail.filter(x => x !== id); }
  const formation = difficulty === "stagiaire" ? rng.pick(Object.keys(FORMATIONS)) : Object.keys(FORMATIONS).map(f => ({ f, v: teamValue(mine, f) })).sort((a, b) => b.v - a.v)[0].f;
  const { lineup, bench } = autoLineup(mine, formation);
  const strategy = difficulty === "stagiaire" ? rng.pick(STRATEGIES).id : "equilibre";
  return { lineup, bench, formation, strategy };
}

// Meilleure réponse tactique à la stratégie adverse : celle qui a la plus grande différence de buts
// MESURÉE contre elle (matrice tactique, B1). Sert au Prix Nobel et au conseil affiché en match.
const BEST = bestResponseFrom(TACTICS_MATRIX);
export function bestResponse(oppStrategy) { return BEST[oppStrategy] || STRATEGIES[0].id; }

// Un power-up sert-il maintenant ? Décision selon son EFFET ARÈNE et la situation de jeu (W-055 A4).
// sit = eng.situation(side) ; me = sit.players[id]
export function puUseful(pu, me, sit) {
  if (!me || !pu?.arena) return false;
  const fx = pu.arena.effect;
  switch (fx) {
    case "perfectShot": case "powerShot": case "curlShot":
      return me.carrier && me.goalDist < 18;                                         // frappe imminente
    case "sureTackle": case "tackleRange":
      return sit.theirs && me.dCarrier != null && me.dCarrier < 4 && !me.keeper;
    case "firewall":
      return sit.theirs && me.dCarrier != null && me.dCarrier < 5;
    case "freezeNearest": case "slowAura":
      return sit.phase === "play" && sit.theirs && me.dCarrier != null && me.dCarrier < (pu.arena.radius || 6) * 0.9;
    case "shockwave":
      return sit.phase === "play" && me.crowd >= 2 && me.dOpp < (pu.arena.radius || 4) * 0.8;
    case "tackleImmune":
      return me.carrier && me.dOpp < 3;
    case "teamStamina":
      return sit.teamEnergy < 60 || sit.minEnergy < 45;
    case "keeperWall":
      return sit.theirs && sit.threatDist != null && sit.threatDist < 14;
    case "magnet":
      return sit.loose && me.dBall < (pu.arena.radius || 5) * 1.2;
    case "speedBoost": case "dash": case "ballGlue": case "freeSprint":
      return me.carrier ? me.dOpp > 2 && me.goalDist > 8 : (sit.loose && me.dBall < 8);
    case "noStaminaDrain":
      return me.energy < 75 && !me.keeper;
    case "teamAura": case "teamSpeed": case "perfectPass": case "passBoost":
      return sit.own && sit.ballU > 14 && (fx === "teamAura" || fx === "teamSpeed" || me.carrier);
    default: return sit.own;
  }
}

export class BotManager {
  constructor(side, difficulty = "chercheur", rng) {
    this.side = side; this.level = DIFFICULTIES[difficulty] ? difficulty : "chercheur"; this.cfg = DIFFICULTIES[this.level]; this.rng = rng;
    this.next = 20 + Math.floor(rng() * 20); this.nextPu = 10;
  }

  // Renvoie des commandes à passer au moteur (appelé à chaque pas de salle, agit périodiquement).
  think(eng) {
    // causerie de mi-temps selon le score et la fatigue
    if (eng.phase === "halftime" && !eng.teams[this.side].talk) {
      const me0 = eng.teams[this.side], op0 = eng.teams[eng.opp(this.side)];
      const field = eng.onPitch(this.side).filter(id => id !== eng.keeperOf(this.side));
      const tired = field.reduce((s, id) => s + eng.pl[id].stamina, 0) / Math.max(1, field.length) < 62;
      const id = this.level === "stagiaire" ? this.rng.pick(["brainstorm", "deadline", "peer_review", "coffee"]) : tired ? "coffee" : me0.score < op0.score ? "deadline" : me0.score > op0.score ? "peer_review" : "brainstorm";
      return [{ type: "talk", id }];
    }
    if (eng.phase === "ended" || eng.phase === "halftime") return [];
    const out = [];
    // power-ups : examinés souvent (le bon moment compte), selon leur effet dans l'Arène
    if (eng.time >= this.nextPu) {
      this.nextPu = eng.time + this.cfg.puEvery;
      const c = this.powerUp(eng); if (c) out.push(c);
    }
    if (eng.time < this.next) return out;
    this.next = eng.time + this.cfg.think + Math.floor(this.rng() * this.cfg.think);
    const me = eng.teams[this.side]; const opp = eng.teams[eng.opp(this.side)];
    const diff = me.score - opp.score; const late = eng.time > eng.maxTime * 0.7;

    // 1) Stratégie (jamais la stratégie déjà en place : pas d'événement inutile, B9)
    if (this.cfg.adapt) {
      let want = me.strategy.id;
      // Prix Nobel : tous ses choix viennent de la matrice MESURÉE (contre, puis fin de match : marquer / protéger) ;
      // le Chercheur garde des réflexes simples de manager (attaque si mené, bloc bas si devant)
      if (this.cfg.counterPick && this.rng() < 0.5) want = bestResponse(opp.strategy.id);
      if (diff < 0 && late) want = this.cfg.counterPick ? sharpestAgainst(opp.strategy.id) : "attack";
      else if (diff > 0 && late) want = this.cfg.counterPick ? safestAgainst(opp.strategy.id) : opp.strategy.id === "attack" ? "counter" : "park_bus";
      else if (!this.cfg.counterPick && this.rng() < 0.1) want = this.rng.pick(STRATEGIES).id;
      if (want !== me.strategy.id) out.push({ type: "strategy", id: want });
    } else if (this.rng() < 0.04) { const id = this.rng.pick(STRATEGIES).id; if (id !== me.strategy.id) out.push({ type: "strategy", id }); }

    // 2) Remplacements : le joueur de champ le plus fatigué (énergie de match) sort pour un profil proche
    if (this.cfg.subStamina > 0 && me.subsLeft > 0 && me.bench.length) {
      const keeper = eng.keeperOf(this.side);
      const tired = eng.onPitch(this.side).filter(id => id !== keeper).map(id => eng.pl[id]).sort((a, b) => a.stamina - b.stamina)[0];
      const limit = eng.time > eng.maxTime * 0.62 ? Math.max(this.cfg.subStamina, this.cfg.subLate) : this.cfg.subStamina;
      if (tired && tired.stamina < limit) {
        const role = FORMATIONS[me.formation].roles[tired.slot] || "mid";
        const inId = me.bench.map(getPlayer).sort((a, b) => ROLE_SCORE[role](b) - ROLE_SCORE[role](a))[0].id;
        out.push({ type: "sub", out: tired.id, in: inId });
      }
    }
    return out;
  }

  // Un power-up utile et activable maintenant (les malus subis ne bloquent rien : B11).
  powerUp(eng) {
    const active = new Set(eng.activePU.map(a => a.pid));
    const ids = eng.onPitch(this.side).filter(id => !active.has(id));
    if (this.level === "stagiaire") { // au hasard, sans lire le jeu
      if (this.rng() >= 0.4) return null;
      for (const id of this.rng.shuffle(ids)) for (const pu of eng.pl[id].pus || []) if (eng.canActivate(this.side, id, pu.id) && this.rng() < this.cfg.puChance) return { type: "powerup", pid: id, pu: pu.id };
      return null;
    }
    const sit = eng.situation(this.side);
    for (const id of ids) for (const pu of eng.pl[id].pus || []) {
      if (!eng.canActivate(this.side, id, pu.id) || !puUseful(pu, sit.players[id], sit)) continue;
      return this.rng() < this.cfg.puChance ? { type: "powerup", pid: id, pu: pu.id } : null; // occasion manquée : plus tard
    }
    return null;
  }
}

Object.setPrototypeOf(DIFFICULTIES, null); // sécurité : clés externes
