// File de priorités du commentaire en direct (module pur, W-041) — aucune dépendance au navigateur.
//
// Règles :
//   - priorité : but > penalty / coup franc > arrêt > power-up > le reste (PRIO) ; à égalité, la plus ancienne ;
//   - écart minimal de 2,5 s entre deux débuts de ligne (6 s pour les lignes mineures, priorité < 50) et une
//     courte respiration après la fin de la précédente ;
//   - jamais deux fois de suite la même ligne (même clé de narration ou même texte prononcé) ;
//   - seul un but interrompt une ligne en cours (préemption) ; rien d'autre ne coupe la parole ;
//   - durée de vie (TTL) : une ligne trop vieille est abandonnée au lieu d'être dite en retard (le canal vocal
//     l'allonge du temps restant d'une réplique de joueur en cours : la ligne n'est pas perdue à cause d'elle) ;
//   - lignes majeures (but, mi-temps, fin : priorité ≥ HOLD_PRIO) : elles ne vieillissent pas pendant qu'une autre
//     ligne qu'elles ne peuvent pas couper est dite (un but derrière l'annonce d'un autre but, la mi-temps ou la fin
//     derrière l'annonce d'un but) ; borne : TTL + MAX_HOLD_MS après l'événement (Manager ×4 : plusieurs buts en
//     quelques secondes, chaque annonce de but parle jusqu'à ~9 s — aucun but ni score de mi-temps / fin perdu) ;
//   - une ligne liée à une phase (mi-temps) peut recevoir une échéance quand la phase se termine (expire(kind, at)) :
//     le score de la mi-temps n'est pas annoncé une fois la seconde période relancée (SECOND_HALF + HALFTIME_GRACE_MS) ;
//   - au plus `max` lignes en attente : la moins prioritaire est abandonnée ;
//   - vitesse ×2 / ×4 (Manager) : seules les lignes de priorité ≥ 60 sont acceptées.

import { speechKey } from "./speech.js";

export const PRIO = Object.freeze({
  GOAL: 100, END: 85, HALFTIME: 85, PENALTY: 80, FREEKICK: 80, SAVE: 60, POWERUP: 50, POST: 40, SECOND_HALF: 40,
  MISS: 30, SHOT: 30, TACKLE: 20, INTERCEPT: 20, SKILL: 20, DRIBBLE: 20, FOUL: 20, FIREWALL: 20, SUB: 20, STRATEGY: 20, PASS: 10,
});
export const PREEMPT_PRIO = 100;
export const MIN_GAP_MS = 2500;      // entre deux débuts de ligne
export const REST_GAP_MS = 6000;     // lignes mineures (priorité < REST_PRIO) : on laisse respirer
export const REST_PRIO = 50;
export const AFTER_MS = 400;         // respiration après la fin d'une ligne
export const FAST_MIN_PRIO = 60;     // vitesse ×2 / ×4
export const MAX_QUEUE = 3;
export const MAX_TEXT = 400;
export const defaultTtl = p => (p >= 100 ? 8000 : p >= 60 ? 4000 : 2500);
export const HOLD_PRIO = 85;         // but, mi-temps, fin : attendent la fin de la ligne en cours sans vieillir…
export const MAX_HOLD_MS = 12000;    // … au plus TTL + 12 s après l'événement
export const HALFTIME_GRACE_MS = 1500; // score de la mi-temps encore annoncé jusqu'à 1,5 s après le début de la 2e période (coup d'envoi)
// durée d'affichage d'un sous-titre sans voix (et rythme de la file quand la voix est coupée)
export const subtitleMs = text => Math.min(7000, Math.max(2500, 1500 + 55 * String(text || "").length));

// clé stable d'une ligne : clé de narration {c, d, i} → "c:d:i", sinon la chaîne fournie
export function keyOf(key) {
  if (key == null) return null;
  if (typeof key === "object") return `${key.c ?? ""}:${key.d ?? ""}:${key.i ?? ""}`;
  return String(key);
}

const fin = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);

export function createCommentaryQueue(opts = {}) {
  const minGapMs = fin(opts.minGapMs, MIN_GAP_MS), restGapMs = fin(opts.restGapMs, REST_GAP_MS), afterMs = fin(opts.afterMs, AFTER_MS);
  const max = Math.max(1, fin(opts.max, MAX_QUEUE) | 0);
  const ttlOf = typeof opts.ttlMs === "function" ? opts.ttlMs : defaultTtl;
  let queue = [];
  let current = null, curStart = -Infinity, lastStart = -Infinity, lastEnd = -Infinity, lastKey = null, lastText = null;

  const ttl = it => fin(it.ttl, ttlOf(it.prio));
  // temps passé par une ligne majeure à attendre la ligne en cours (non compté dans son âge)
  const holding = (it, now) => (it.prio >= HOLD_PRIO && current && current !== it ? Math.max(0, now - Math.max(it.at, curStart)) : 0);
  const alive = (it, now) => now - it.at - (it.held || 0) - holding(it, now) <= ttl(it) && (it.prio < HOLD_PRIO || now - it.at <= ttl(it) + MAX_HOLD_MS) && !(it.until != null && now > it.until);
  const repeats = it => (it.key != null && it.key === lastKey) || (it.text_ != null && it.text_ === lastText);
  const order = (a, b) => b.prio - a.prio || a.at - b.at || a.seq - b.seq;
  const gapFor = it => (it.prio < REST_PRIO ? Math.max(minGapMs, restGapMs) : minGapMs);
  let seq = 0;

  function prune(now) { queue = queue.filter(it => alive(it, now) && !repeats(it)); }
  function best(now) { prune(now); queue.sort(order); return queue[0] || null; }
  const preempts = it => it.prio >= PREEMPT_PRIO && (!current || current.prio < PREEMPT_PRIO);

  return {
    // item : { prio, text, key?, speech?, at?, ttl?, ... } ; renvoie { accepted, preempt, reason?, dropped }
    push(item, { now = 0, speed = 1 } = {}) {
      const dropped = [];
      if (!item || typeof item !== "object" || typeof item.text !== "string" || !item.text.trim()) return { accepted: false, preempt: false, reason: "invalid", dropped };
      const prio = Math.min(1000, Math.max(0, fin(item.prio, PRIO.TACKLE)));
      if (fin(speed, 1) >= 2 && prio < FAST_MIN_PRIO) return { accepted: false, preempt: false, reason: "speed", dropped };
      const text = item.text.trim().slice(0, MAX_TEXT);
      const it = { ...item, prio, text, at: fin(item.at, fin(now, 0)), key: keyOf(item.key), text_: speechKey(text), seq: ++seq };
      if (repeats(it)) return { accepted: false, preempt: false, reason: "repeat", dropped };
      if (queue.some(q => (it.key != null && q.key === it.key) || q.text_ === it.text_)) return { accepted: false, preempt: false, reason: "duplicate", dropped };
      queue.push(it);
      prune(fin(now, it.at));
      while (queue.length > max) {
        queue.sort(order);
        dropped.push(queue.pop());
      }
      if (dropped.includes(it)) return { accepted: false, preempt: false, reason: "full", dropped: dropped.filter(d => d !== it) };
      return { accepted: true, preempt: preempts(it), dropped };
    },
    // prochaine ligne à dire maintenant, ou null (en cours de parole, écart non écoulé, file vide)
    next(now, { speaking = false } = {}) {
      const it = best(now);
      if (!it) return null;
      const pre = preempts(it);
      if (speaking && !pre) return null;
      if (!pre && (now - lastStart < gapFor(it) || now - lastEnd < afterMs)) return null;
      queue = queue.filter(q => q !== it);
      return it;
    },
    // délai (ms) avant que la meilleure ligne en attente puisse commencer ; Infinity si rien n'attend
    dueIn(now) {
      const it = best(now);
      if (!it) return Infinity;
      if (preempts(it)) return 0;
      return Math.max(0, lastStart + gapFor(it) - now, lastEnd + afterMs - now);
    },
    // échéance des lignes en attente de ce type (ex. « HALFTIME » à la reprise) ; renvoie le nombre de lignes concernées
    expire(kind, at) { let n = 0; for (const q of queue) if (q.kind === kind) { q.until = Math.min(q.until ?? Infinity, fin(at, 0)); n++; } return n; },
    maxPrio(now) { const it = now == null ? [...queue].sort(order)[0] : best(now); return it ? it.prio : -Infinity; },
    // durée de vie par défaut d'une ligne de cette priorité (le canal l'allonge quand la ligne attend une réplique)
    ttlFor: p => ttlOf(Math.min(1000, Math.max(0, fin(p, PRIO.TACKLE)))),
    started(it, now) { current = it; curStart = lastStart = fin(now, 0); lastKey = it?.key ?? null; lastText = it?.text_ ?? (it?.text ? speechKey(it.text) : null); },
    ended(now) {
      if (!current) return;
      const t = fin(now, 0);
      for (const q of queue) q.held = (q.held || 0) + holding(q, t);
      current = null; lastEnd = t;
    },
    clear() { queue = []; current = null; },
    reset() { queue = []; current = null; curStart = lastStart = -Infinity; lastEnd = -Infinity; lastKey = null; lastText = null; },
    get size() { return queue.length; },
    get current() { return current; },
    get lastKey() { return lastKey; },
    items() { return [...queue].sort(order); },
  };
}

// ── Réglages du commentaire et des voix (ll.settings) : valeurs hostiles → défauts ──
export const BARK_MODES = Object.freeze(["off", "few", "all"]);
export const RATE_MIN = 0.7, RATE_MAX = 1.5;
export const VOICE_DEFAULTS = Object.freeze({ voice: true, subtitles: true, voiceRate: 1.1, voiceFr: null, voiceEn: null, barks: "few" });
const uri = v => (typeof v === "string" && v.length > 0 && v.length <= 300 ? v : null);
export function normVoiceSettings(s) {
  const o = s && typeof s === "object" ? s : {};
  const own = k => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
  const r = own("voiceRate");
  return {
    voice: own("voice") !== false,
    subtitles: own("subtitles") !== false,
    voiceRate: typeof r === "number" && Number.isFinite(r) ? Math.min(RATE_MAX, Math.max(RATE_MIN, r)) : VOICE_DEFAULTS.voiceRate,
    voiceFr: uri(own("voiceFr")),
    voiceEn: uri(own("voiceEn")),
    barks: BARK_MODES.includes(own("barks")) ? own("barks") : VOICE_DEFAULTS.barks,
  };
}
