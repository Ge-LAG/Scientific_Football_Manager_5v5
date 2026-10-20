// Réactions de la foule pilotées par les événements du match, par équipe (W-057 A1).
// Module pur (aucun import three) : la table événement → réactions et le « directeur » de foule sont testés sous Node.
//
// Chaque équipe a ses canaux de réaction (0..1) : joie (cheer), attente (anticip), consternation (dismay, assis au-delà
// d'un seuil), sifflets (boo), applaudissements (applause), écharpes levées (scarf), tifo en cartons (tifo), plus une
// excitation continue qui dépend de l'équipe (ballon porté vers le but adverse = ses supporters s'enflamment), et non
// plus de |ballon.x|. Après une longue phase calme (60 à 120 s sans action marquante), une ola part spontanément.
import { FIELD } from "../../../shared/action/sim.js";

export const CHANNELS = ["cheer", "anticip", "dismay", "boo", "applause", "scarf", "tifo"];
// maintien (s) puis décroissance exponentielle (1/s) de chaque canal
export const HOLD = { cheer: 1.6, anticip: 0.7, dismay: 2.6, boo: 1.2, applause: 1.2, scarf: 4.5, tifo: 3.2 };
export const DECAY = { cheer: 0.3, anticip: 1.6, dismay: 0.45, boo: 0.8, applause: 0.7, scarf: 0.6, tifo: 1.4 };
// événements « marquants » : ils relancent l'attention du public (pas d'ola spontanée juste après)
const BIG = new Set(["GOAL", "SHOT", "SAVE", "POST", "PENALTY", "FREEKICK", "FOUL", "BLOCK"]);
export const OLA_CALM = [60, 120]; // s de calme avant une ola spontanée
const HX = FIELD.HX;

const other = t => (t === 0 ? 1 : t === 1 ? 0 : -1);
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Progression d'une position x vers le but attaqué par l'équipe (−1 : son propre but, +1 : but adverse). */
export const attackProgress = (team, x) => (team === 0 ? x : -x) / HX;
/** Vrai si x est dans le dernier tiers offensif de l'équipe. */
export const inFinalThird = (team, x) => Number.isFinite(x) && attackProgress(team, x) > 1 / 3;

/**
 * Table des réactions d'un événement.
 * @param {object} ev     événement de la simulation ({type, slot, team, victim, onTarget, score…})
 * @param {object} [ctx]  { teamOf(slot) → 0|1|-1, x : abscisse de l'événement (tireur, faute…) }
 * @returns {{team:number, kind:string, amount:number, hold?:number}[] & {ola?:number}}  ola : côté de départ (+1 / −1)
 */
export function reactionsFor(ev, ctx = {}) {
  const out = [];
  const add = (team, kind, amount, hold) => { if (team === 0 || team === 1) out.push({ team, kind, amount, ...(hold != null ? { hold } : {}) }); };
  const teamOf = ctx.teamOf || (() => -1);
  const t = ev.team === 0 || ev.team === 1 ? ev.team : teamOf(ev.slot);
  const o = other(t);
  switch (ev.type) {
    case "GOAL": // buteurs : joie, écharpes et tifo ; encaisseurs : consternation (assis)
      add(t, "cheer", 1, 2.2); add(t, "scarf", 1, 5); add(t, "tifo", 1, 3);
      add(o, "dismay", 1, 4);
      add(t, "anticip", 0); add(o, "anticip", 0);
      out.ola = t === 0 ? 1 : -1; // l'ola part du but marqué (équipe 0 attaque +x)
      break;
    case "SHOT":
      if (inFinalThird(t, ctx.x)) { add(t, "anticip", ev.onTarget ? 0.9 : 0.6); add(o, "anticip", 0.4); }
      else add(t, "anticip", 0.3);
      break;
    case "SAVE": // l'équipe du gardien applaudit, l'équipe du tireur se prend la tête
      add(t, "applause", 0.85); add(o, "dismay", 0.6, 1.4); add(o, "anticip", 0); add(t, "anticip", 0);
      break;
    case "POST": // t = dernier joueur au ballon (le tireur)
      add(t, "dismay", 0.65, 1.5); add(o, "applause", 0.35); add(t, "anticip", 0); add(o, "anticip", 0);
      break;
    case "MISS":
      add(t, "dismay", 0.5, 1.2); add(t, "anticip", 0); add(o, "anticip", 0);
      break;
    case "BLOCK":
      add(t, "applause", 0.45);
      break;
    case "FOUL": { // les supporters de l'équipe qui subit la faute sifflent (plus fort à domicile)
      const v = teamOf(ev.victim);
      add(v === 0 || v === 1 ? v : o, "boo", (v === 0 || (v !== 1 && o === 0)) ? 1 : 0.85);
      break;
    }
    case "PENALTY": // t = équipe qui tire le penalty
      add(t, "anticip", 0.95, 2.5); add(o, "boo", 0.8);
      break;
    case "FREEKICK":
      add(t, "anticip", inFinalThird(t, ev.x ?? ctx.x) ? 0.6 : 0.3, 1.5); add(o, "boo", 0.35);
      break;
    case "TACKLE":
      add(t, "applause", ev.slide ? 0.4 : 0.25);
      break;
    case "INTERCEPT":
      add(t, "applause", 0.25);
      break;
    case "SKILL":
      if (ev.ok !== false) add(t, "cheer", 0.35, 0.8);
      break;
    case "POWERUP":
      add(t, "cheer", 0.25, 0.6);
      break;
    case "HALFTIME":
      add(0, "applause", 0.7); add(1, "applause", 0.7);
      break;
    case "SECOND_HALF":
      add(0, "scarf", 0.8, 3); add(1, "scarf", 0.8, 3);
      break;
    case "KICKOFF": // coup d'envoi du match ou d'une mi-temps : tifo et écharpes des deux côtés
      if (ev.first) { add(0, "tifo", 1, 3); add(1, "tifo", 1, 3); add(0, "scarf", 1, 3.5); add(1, "scarf", 1, 3.5); }
      break;
    case "END": {
      const s = Array.isArray(ev.score) ? ev.score : null;
      if (s && s[0] !== s[1]) {
        const w = s[0] > s[1] ? 0 : 1, l = other(w);
        add(w, "cheer", 1, 3); add(w, "scarf", 1, 6); add(l, "applause", 0.6, 2); add(l, "dismay", 0.7, 3);
      } else { add(0, "applause", 0.9, 2); add(1, "applause", 0.9, 2); }
      break;
    }
    default: break;
  }
  return out;
}

function channels() { const c = {}; for (const k of CHANNELS) c[k] = { v: 0, hold: 0 }; return c; }

/**
 * Directeur de foule : applique les réactions, fait vivre l'excitation par équipe et déclenche les olas.
 * @param {object} [o]
 * @param {() => number} [o.rand=Math.random]  aléa cosmétique (injecté dans les tests)
 * @param {[number, number]} [o.olaCalm=OLA_CALM]  bornes du calme avant une ola spontanée (s)
 */
export function createCrowdDirector({ rand = Math.random, olaCalm = OLA_CALM } = {}) {
  const teams = [channels(), channels()];
  const excite = [0.3, 0.3];
  const ola = { seq: 0, a0: 0, spontaneous: false };
  let calmT = 0, nextOla = pick(), lastPhase = null, sinceOla = 99, loudness = 0.3;
  function pick() { return olaCalm[0] + rand() * (olaCalm[1] - olaCalm[0]); }

  function apply(r) {
    const c = teams[r.team][r.kind];
    if (r.amount <= 0) { c.v = 0; c.hold = 0; return; }
    if (r.amount >= c.v) { c.v = r.amount; c.hold = r.hold ?? HOLD[r.kind]; }
    else c.hold = Math.max(c.hold, (r.hold ?? HOLD[r.kind]) * 0.5);
  }
  function startOla(side, spontaneous) {
    ola.seq++; ola.spontaneous = spontaneous;
    ola.a0 = side == null ? rand() * Math.PI * 2 : side >= 0 ? 0 : Math.PI;
    sinceOla = 0; calmT = 0; nextOla = pick();
  }

  /** Événement de match (déjà dédoublonné). ctx : { teamOf, x }. */
  function event(ev, ctx) {
    const rs = reactionsFor(ev, ctx);
    for (const r of rs) apply(r);
    if (rs.ola) startOla(rs.ola, false);
    if (BIG.has(ev.type)) calmT = 0;
    return rs;
  }

  /**
   * Avance d'un pas.
   * @param {number} dt  s
   * @param {{ballX?:number, ownerTeam?:number, phase?:string}} ctx
   */
  function update(dt, { ballX = 0, ownerTeam = -1, phase = "play" } = {}) {
    dt = Math.max(0, Math.min(1, dt || 0));
    // changements de phase : coup d'envoi (début de match / de mi-temps) → tifo et écharpes
    if (phase !== lastPhase) {
      if (phase === "kickoff" && lastPhase !== "goal") event({ type: "KICKOFF", first: true }, {});
      lastPhase = phase;
    }
    for (const tc of teams) for (const k of CHANNELS) {
      const c = tc[k];
      if (c.hold > 0) c.hold -= dt;
      else if (c.v > 0) { c.v *= Math.exp(-dt * DECAY[k]); if (c.v < 0.005) c.v = 0; }
    }
    // excitation propre à chaque équipe : ballon porté vers le but adverse, ou danger devant son but
    for (const t of [0, 1]) {
      const prog = attackProgress(t, ballX);
      let target;
      if (phase === "goal") target = teams[t].cheer.v > 0.5 ? 1 : 0.15;
      else if (phase === "halftime" || phase === "ended") target = 0.25;
      else if (ownerTeam === t) target = 0.3 + 0.6 * smooth(0.1, 0.85, prog);
      else if (ownerTeam === other(t)) target = 0.28 + 0.27 * smooth(0.3, 0.9, -prog);
      else target = 0.3 + 0.35 * smooth(0.35, 0.9, prog);
      excite[t] += (target - excite[t]) * (1 - Math.exp(-dt * 1.6));
    }
    // ola spontanée après une longue phase calme (jeu en cours, pas d'action marquante)
    sinceOla += dt;
    if (phase === "play") {
      calmT += dt;
      if (calmT >= nextOla && sinceOla > 10) startOla(null, true);
    }
    const team = t => teams[t];
    loudness = Math.min(0.95, 0.22 + 0.55 * Math.max(excite[0], excite[1]) + 0.25 * Math.max(team(0).cheer.v, team(1).cheer.v) + 0.12 * Math.max(team(0).boo.v, team(1).boo.v));
  }

  /** Valeurs d'un canal (équipe 0, 1, neutres). */
  const value = (t, k) => (t === 2 ? (k === "cheer" || k === "applause" ? 0.4 * Math.max(teams[0][k].v, teams[1][k].v) : 0) : teams[t][k].v);

  /**
   * Remplit les uniformes de la foule : A[t] = (joie, attente, consternation, sifflets), B[t] = (applaudissements,
   * écharpes, tifo, excitation) pour t = 0 (domicile), 1 (extérieur), 2 (neutres).
   */
  function fill(A, B) {
    for (let t = 0; t < 3; t++) {
      A[t].x = value(t, "cheer"); A[t].y = value(t, "anticip"); A[t].z = value(t, "dismay"); A[t].w = value(t, "boo");
      B[t].x = value(t, "applause"); B[t].y = value(t, "scarf"); B[t].z = value(t, "tifo");
      B[t].w = t === 2 ? 0.5 * (excite[0] + excite[1]) : excite[t];
    }
  }

  /** Nouveau match dans la même vue : réactions éteintes, excitation de base, tifo du coup d'envoi à rejouer. */
  function reset() {
    for (const tc of teams) for (const k of CHANNELS) { tc[k].v = 0; tc[k].hold = 0; }
    excite[0] = excite[1] = 0.3;
    calmT = 0; nextOla = pick(); lastPhase = null; sinceOla = 99; loudness = 0.3;
  }

  return {
    event, update, fill, value, reset,
    get excite() { return excite; },
    get ola() { return ola; },
    get loudness() { return loudness; },
    get calm() { return calmT; },
    get nextOla() { return nextOla; },
  };
}
