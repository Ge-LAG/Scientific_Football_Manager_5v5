// Répliques des joueurs (W-059) : quand un scientifique « parle » (module pur, testable sous Node).
//
// barksForEvent(ev, ctx) → répliques candidates d'un événement de match (Arène ; Manager en vague 2) :
//   CALL → appel de balle ; GOAL → célébration du buteur (+ remerciement au passeur) ; POWERUP → cri du
//   power-up (nom, parfois slogan + nom : première utilisation du match ou 1 fois sur 3) ; TACKLE → tacle gagné ;
//   FOUL → faute subie (la victime) ; SAVE → arrêt (capté : assuré, repoussé : soulagé) ; SKILL réussi
//   (petit pont, roulette) → « olé » ; SHOT non cadré → tir manqué.
//
// createBarkScheduler() décide de ce qui est DIT (et de ce qui n'est montré qu'en bulle) :
//   - jamais par-dessus le commentateur : rien tant qu'une voix parle, qu'une ligne de commentaire de priorité
//     ≥ 50 attend, ou qu'une ligne doit commencer dans moins de 1,5 s ;
//   - 5 s entre deux répliques, 12 s pour un même personnage, au plus 1 réplique en attente, durée de vie 1,5 s ;
//   - pertinence : joueur contrôlé, ses coéquipiers, le porteur du ballon, le buteur ; spectateur : joueurs à
//     moins de 15 m du point suivi ;
//   - modes (réglage `barks`) : off | few (appel, célébration, power-up) | all ; audio réduit : plafonné à « few »
//     et écarts doublés ; vitesse ×2 / ×4 : célébration et power-up seulement ;
//   - sourdine, volume 0, voix coupée ou synthèse absente : rien n'est dit, la bulle reste (accessibilité) ;
//     mode off : ni voix ni bulle.

import { barkLine, powerupBark } from "../../shared/data/voices.js";

export const BARK_GAP_MS = 5000, BARK_CHAR_MS = 12000, BARK_TTL_MS = 1500;
export const BUBBLE_MS = 1500, BUBBLE_SLOT_MS = 2500, BARK_NEAR_M = 15;
export const COMMENTARY_GUARD_PRIO = 50, COMMENTARY_GUARD_MS = 1500;
export const FEW_KINDS = Object.freeze(["call", "celebrate", "powerup"]);
export const ALL_KINDS = Object.freeze([...FEW_KINDS, "thanks", "tackleWon", "fouled", "save", "skill", "miss"]);
export const FAST_KINDS = Object.freeze(["celebrate", "powerup"]);
// rang d'une réplique quand deux se disputent la place en attente
const RANK = { celebrate: 5, powerup: 4, thanks: 3, call: 2, save: 2, skill: 1, tackleWon: 1, fouled: 1, miss: 0 };
const OLE_MOVES = new Set(["nutmeg", "roulette"]);

// mode effectif : réglage, plafonné à « few » en audio réduit
export function barkMode(setting, reduced = false) {
  const m = setting === "off" || setting === "all" ? setting : "few";
  return reduced && m === "all" ? "few" : m;
}
export function kindAllowed(kind, mode, speed = 1) {
  if (mode === "off") return false;
  if ((speed || 1) >= 2) return FAST_KINDS.includes(kind);
  return (mode === "all" ? ALL_KINDS : FEW_KINDS).includes(kind);
}
const fin = v => typeof v === "number" && Number.isFinite(v);
export function isRelevant(b, c = {}) {
  if (!b) return false;
  if (b.kind === "celebrate" || b.kind === "thanks") return true;                 // le buteur (et son remerciement)
  if (c.mySlot != null && c.mySlot >= 0) {
    if (b.slot === c.mySlot) return true;
    if (c.myTeam != null && b.team === c.myTeam) return true;                      // coéquipiers
    return b.slot === c.owner;                                                    // porteur du ballon
  }
  // spectateur : à portée du point suivi (sinon le porteur)
  if (c.focus && fin(c.focus.x) && fin(c.focus.z) && fin(b.x) && fin(b.z)) return Math.hypot(b.x - c.focus.x, b.z - c.focus.z) <= BARK_NEAR_M;
  return b.slot === c.owner;
}

export function createBarkScheduler(opts = {}) {
  const gapMs = fin(opts.gapMs) ? opts.gapMs : BARK_GAP_MS, charMs = fin(opts.charMs) ? opts.charMs : BARK_CHAR_MS, ttlMs = fin(opts.ttlMs) ? opts.ttlMs : BARK_TTL_MS;
  let pending = null, lastSpoken = -Infinity;
  const byChar = new Map(), bubbleBySlot = new Map();
  const k = c => (c.reduced ? 2 : 1);
  const charKey = b => b.charId || "slot:" + b.slot;
  const coolChar = (b, now, c) => now - (byChar.get(charKey(b)) ?? -Infinity) < charMs * k(c);
  const canSpeak = c => !!c.speech && c.voiceOn !== false && !c.muted && fin(c.volume) && c.volume > 0;

  return {
    // nouvelle réplique : { kind, slot, charId, team, text, at, x?, z? } ; contexte : { now, mode, reduced, speed,
    // speech, voiceOn, muted, volume, mySlot, myTeam, owner, focus } → { bubble, pending, reason }
    offer(b, c = {}) {
      const now = fin(c.now) ? c.now : 0;
      if (!b || typeof b.text !== "string" || !b.text.trim()) return { bubble: false, pending: false, reason: "invalid" };
      const mode = barkMode(c.mode, c.reduced);
      if (!kindAllowed(b.kind, mode, c.speed)) return { bubble: false, pending: false, reason: mode === "off" ? "off" : "kind" };
      if (!isRelevant(b, c)) return { bubble: false, pending: false, reason: "irrelevant" };
      let bubble = false;
      if (b.slot != null && now - (bubbleBySlot.get(b.slot) ?? -Infinity) >= BUBBLE_SLOT_MS) { bubble = true; bubbleBySlot.set(b.slot, now); }
      if (!canSpeak(c)) return { bubble, pending: false, reason: "silent" };
      if (coolChar(b, now, c)) return { bubble, pending: false, reason: "char" };
      const it = { ...b, at: fin(b.at) ? b.at : now };
      if (pending && now - pending.at <= ttlMs && (RANK[pending.kind] ?? 0) > (RANK[it.kind] ?? 0)) return { bubble, pending: false, reason: "busy" };
      pending = it;
      return { bubble, pending: true, reason: null };
    },
    // réplique à dire maintenant, ou null ; contexte : { now, speaking, reduced, speech, voiceOn, muted, volume,
    // commentary: { maxPrio, dueInMs } }
    poll(c = {}) {
      const now = fin(c.now) ? c.now : 0;
      if (!pending) return null;
      if (now - pending.at > ttlMs) { pending = null; return null; }                    // trop tard : bulle seule
      if (!canSpeak(c)) { pending = null; return null; }
      if (c.speaking) return null;
      const cm = c.commentary || {};
      if ((fin(cm.maxPrio) && cm.maxPrio >= COMMENTARY_GUARD_PRIO) || (fin(cm.dueInMs) && cm.dueInMs < COMMENTARY_GUARD_MS)) return null;
      if (now - lastSpoken < gapMs * k(c)) return null;
      if (coolChar(pending, now, c)) { pending = null; return null; }
      const b = pending; pending = null;
      return b;
    },
    spoke(b, now) { lastSpoken = now; byChar.set(charKey(b), now); },
    get pending() { return pending; },
    reset() { pending = null; lastSpoken = -Infinity; byChar.clear(); bubbleBySlot.clear(); },
  };
}

// ── Événements de match → répliques candidates ─────────────────
// ctx : { lang, charOf(slot) → charId, teamOf(slot), nameOf(slot), posOf(slot) → {x,z}, puName(puId, slot),
//         slogan(charId), rng, used: Set (power-ups déjà criés dans ce match), n: compteur de variation }
export function barksForEvent(ev, ctx = {}) {
  if (!ev || typeof ev !== "object" || ev.local) return [];
  const lang = ctx.lang === "en" ? "en" : "fr";
  const rng = typeof ctx.rng === "function" ? ctx.rng : Math.random;
  const pick = () => Math.floor(rng() * 1000);
  const out = [];
  const mk = (kind, slot, pool, vars = {}) => {
    if (!(slot >= 0)) return;
    const charId = ctx.charOf?.(slot) || null;
    const text = pool === "__text" ? vars.text : barkLine(pool, lang, { n: pick(), ...vars });
    if (!text) return;
    const pos = ctx.posOf?.(slot) || null;
    out.push({ kind, slot, charId, team: ctx.teamOf?.(slot) ?? ev.team, text, ...(pos && fin(pos.x) && fin(pos.z) ? { x: pos.x, z: pos.z } : {}) });
  };
  const slogan = slot => ctx.slogan?.(ctx.charOf?.(slot)) || "";
  switch (ev.type) {
    case "CALL": mk("call", ev.slot, "call"); break;
    case "GOAL": {
      if (ev.own || !(ev.slot >= 0)) break;
      // le buteur célèbre ; en mode « all », il remercie aussi son passeur dans la même réplique (un seul tour de
      // parole : deux répliques du même joueur se bloqueraient l'une l'autre)
      const cel = barkLine("celebrate", lang, { n: pick(), slogan: slogan(ev.slot) });
      const thx = ctx.mode === "all" && ev.assist >= 0 && ev.assist !== ev.slot ? barkLine("thanks", lang, { n: pick(), name: ctx.nameOf?.(ev.assist) || "" }) : "";
      mk("celebrate", ev.slot, "__text", { text: [cel, thx].filter(Boolean).join(" ") });
      break;
    }
    case "POWERUP": {
      const pu = ctx.puName?.(ev.pu, ev.slot) || "";
      if (!pu) break;
      const used = ctx.used instanceof Set ? ctx.used : null;
      const first = used ? !used.has(ev.slot + ":" + ev.pu) : false;
      if (used) used.add(ev.slot + ":" + ev.pu);
      mk("powerup", ev.slot, "__text", { text: powerupBark(lang, { pu, slogan: slogan(ev.slot), withSlogan: first || rng() < 1 / 3 }) });
      break;
    }
    case "TACKLE": mk("tackleWon", ev.slot, "tackleWon"); break;
    case "FOUL": mk("fouled", ev.victim, "fouled"); break;
    case "SAVE": mk("save", ev.slot, ev.parry ? "relief" : "save"); break;
    case "SKILL": if (ev.ok !== false && OLE_MOVES.has(ev.move)) mk("skill", ev.slot, "skill"); break;
    case "SHOT": if (ev.onTarget === false) mk("miss", ev.slot, "miss"); break;
    case "MISS": mk("miss", ev.slot, "miss"); break;
  }
  return out;
}
