// Traduction Arène → Manager (W-055) : unités du terrain tactique, événements au format Manager,
// instantané C2 (terrain 2D, tableau de bord) accompagné de l'instantané brut de l'Arène (vue 3D).
// Repère Manager : 100 × 60 unités, « home » défend x = 0 et attaque x = 100 ; 1 unité = 0,4 m.
import { narrKey } from "../data/content.js";
import { FIELD } from "../action/sim.js";

export const UNIT = 0.4;
export const SIDES = ["home", "away"];
export const toUnitsX = X => X / UNIT + 50;
export const toUnitsY = Z => Z / UNIT + 30;
export const toMetresX = x => (x - 50) * UNIT;
export const toMetresY = y => (y - 30) * UNIT;
const r1 = v => Math.round(v * 10) / 10;
const r2 = v => Math.round(v * 100) / 100;
const KEY_PASS_WINDOW = 3; // s : passe décisive = dernière passe réussie vers le tireur

// Événement de la simulation → événement Manager { t, type, side, pid, pid2, n?, ... } (ou null : ignoré).
// Effets de bord sur le moteur : chronologie xG, passes clés, buts encaissés, mi-temps tenue.
export function translateEvent(eng, e) {
  const sim = eng.sim;
  const charOf = slot => (slot >= 0 && sim.players[slot] ? sim.players[slot].char.id : null);
  const sideOf = slot => (slot >= 0 && sim.players[slot] ? SIDES[sim.players[slot].team] : null);
  const t = eng.eventTick();
  const base = (type, side, pid, pid2 = null, extra = {}) => ({ t, type, side, pid, pid2, ...extra, ...(e.n ? { n: e.n } : {}) });
  switch (e.type) {
    case "GOAL": {
      const side = SIDES[e.team]; const pid = e.own ? null : charOf(e.slot); const pid2 = e.assist >= 0 ? charOf(e.assist) : null;
      const k = eng.teams[SIDES[1 - e.team]].lineup[0]; if (eng.pl[k]) eng.pl[k].conceded++;
      return base("GOAL", side, pid, pid2, { score: [...e.score], kind: e.kind || "open", ...(e.own ? { own: true } : {}) });
    }
    case "SHOT": {
      const p = sim.players[e.slot]; const side01 = p.team;
      eng.xgTimeline.push([t, side01, typeof e.xg === "number" ? e.xg : 0]);
      // passe clé : dernière passe réussie d'un coéquipier vers le tireur, juste avant le tir
      const lp = sim.lastPass;
      if (lp && lp.to === e.slot && lp.team === p.team && sim.time - lp.t < KEY_PASS_WINDOW && lp.seq !== eng.lastKeySeq) {
        eng.lastKeySeq = lp.seq;
        const st = sim.statsOf(lp.team, lp.fromChar); if (st) st.keyPasses++;
        const passer = eng.pl[lp.fromChar];
        return { t, type: "PASS", side: SIDES[p.team], pid: lp.fromChar, pid2: p.char.id, key: true, n: narrKey("passe_decisive", passer?.p.domaine || null, sim.fxRng) };
      }
      return null;
    }
    case "SAVE": return base("SAVE", sideOf(e.slot), charOf(e.slot), charOf(e.shooter), e.penalty ? { penalty: true } : {});
    case "MISS": return base("MISS", sideOf(e.slot), charOf(e.slot));
    case "POST": return base("POST", sideOf(e.slot), charOf(e.slot), null, e.bar ? { bar: true } : {});
    case "BLOCK": return base("BLOCK", sideOf(e.slot), charOf(e.slot), charOf(e.shooter));
    case "TACKLE": return base("TACKLE", sideOf(e.slot), charOf(e.slot), charOf(e.victim), e.smother ? { smother: true } : {});
    case "INTERCEPT": return base("INTERCEPT", sideOf(e.slot), charOf(e.slot));
    case "SKILL": return e.ok && e.beat >= 0 ? base("DRIBBLE", sideOf(e.slot), charOf(e.slot), charOf(e.beat), { move: e.move }) : null;
    case "FOUL": return base("FOUL", sideOf(e.slot), charOf(e.slot), charOf(e.victim));
    // tireur (pid) ; joueur fauché (pid2) quand ce n'est pas lui (tireur désigné, penaltyTaker « best »)
    case "PENALTY": case "FREEKICK": return base(e.type, sideOf(e.slot), charOf(e.slot), e.fouled >= 0 ? charOf(e.fouled) : null);
    case "POWERUP": return base("POWERUP", sideOf(e.slot), charOf(e.slot), null, { pu: e.pu, effect: e.effect });
    case "HALFTIME": eng.phaseTimer = eng.halftimeTicks; return base("HALFTIME", null, null);
    case "SECOND_HALF": return base("SECOND_HALF", null, null);
    case "END": return base("END", null, null, null, { score: [...e.score] });
    default: return null; // KICKOFF, BEATEN, BOUNCE, CALL, FIREWALL : vue 3D seulement (événements bruts)
  }
}

// Ballon pour le terrain 2D : position, porteur, nature du déplacement, cible extrapolée, hauteur (m).
export function ballView(sim) {
  const b = sim.ball; const o = sim.owner();
  const k = o ? null : sim.pendingShot ? "shot" : sim.pendingPass ? "pass" : "loose";
  const out = { x: r1(toUnitsX(b.x)), y: r1(toUnitsY(b.z)), o: o ? o.char.id : null, k, h: r2(b.y) };
  if (!o && (k === "shot" || k === "pass")) {
    let tx = b.x + b.vx * 0.6, tz = b.z + b.vz * 0.6;
    if (k === "shot" && Math.abs(b.vx) > 0.5) { const gx = Math.sign(b.vx) * FIELD.HX; const T = (gx - b.x) / b.vx; if (T > 0 && T < 3) { tx = gx; tz = b.z + b.vz * T; } }
    out.tx = r1(toUnitsX(Math.max(-FIELD.HX, Math.min(FIELD.HX, tx)))); out.ty = r1(toUnitsY(Math.max(-FIELD.HZ, Math.min(FIELD.HZ, tz))));
  }
  return out;
}

// Coup de pied arrêté en cours (2D) : nature, équipe, tireur, point.
export function setPieceView(sim) {
  const sp = sim.setPiece; if (!sp) return null;
  return { k: sp.kind, side: SIDES[sp.team], pid: sim.players[sp.taker]?.char.id || null, x: r1(toUnitsX(sp.x)), y: r1(toUnitsY(sp.z)) };
}
