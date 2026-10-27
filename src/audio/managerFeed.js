// Son et commentaire d'un match Manager regardé en vue 2D (intégration W-058 / W-041, vague 2). Module pur et léger
// (MatchView.jsx est dans le paquet initial) : aucune dépendance audio.
//
// Sans spectateur 3D, la salle n'envoie pas l'instantané brut de l'Arène (bande passante, W-055 A7) mais toujours ses
// événements bruts (`aev`, ≈ 1,5 % du trafic de la vue 2D) : le son du match (createMatchAudio) et le commentaire les consomment
// tels quels. L'image dont ils ont besoin (phase, ballon, porteur, positions, coup de pied arrêté, horloge) est
// reconstruite ici depuis l'instantané Manager (repère 100 × 60 unités, 1 unité = 0,4 m, porteur = identifiant de
// personnage) ; la vitesse du ballon est déduite de deux instantanés consécutifs, en temps de JEU (horloge de lecture
// de la salle × vitesse de lecture). Pas de compteur `k` : chaque instantané Manager est une image nouvelle, et la
// vue 3D (compteur de la simulation) peut reprendre la main sans faire croire à une nouvelle simulation.
//
//   const F = managerAudioFrame(s, prevF)      → { ph, h, c, s, sp, b, p, slots, at }   (prevF : image précédente)
//   audio.frame(F, { listener: TV_LISTENER })  ;  comm.hud(managerHud(F, speed))
//   managerSlots(s)                            → [{ slot, team, charId }] (composition EN DIRECT : remplacements)

export const UNIT = 0.4;                                     // shared/manager/translate.js (test d'égalité)
export const TICKS_PER_SEC = 10;                             // shared/manager/engine.js (test d'égalité)
export const TV_LISTENER = Object.freeze({ x: 0, z: 26, yaw: 0 }); // mix.js DEFAULT_LISTENER : caméra « télé » du bord du terrain
export const MAX_DT = 0.6;                                   // s de jeu : au-delà (pause, rattrapage), vitesse inconnue → 0

const fin = v => typeof v === "number" && Number.isFinite(v);
const r2 = v => Math.round(v * 100) / 100;
export const toMetresX = x => (x - 50) * UNIT;
export const toMetresZ = y => (y - 30) * UNIT;

// places 0..9 = 5 titulaires « home » puis 5 « away » (gardien en tête), comme la simulation et l'adaptateur 3D
export function managerSlots(s) {
  const H = s?.teams?.home?.lineup, A = s?.teams?.away?.lineup;
  if (!Array.isArray(H) || !Array.isArray(A)) return [];
  return [...H.slice(0, 5), ...A.slice(0, 5)].map((charId, i) => ({ slot: i, team: i < 5 ? 0 : 1, charId }));
}

// s : instantané Manager (C2) ; prev : image rendue par l'appel précédent (ou null). nowMs : horloge locale (repli sans
// horloge de lecture). Renvoie null pour une entrée inexploitable.
export function managerAudioFrame(s, prev = null, nowMs = 0) {
  if (!s || typeof s !== "object" || !s.ball || typeof s.ball !== "object") return null;
  const slots = managerSlots(s);
  const slotOf = new Map(slots.map(x => [x.charId, x.slot]));
  const p = slots.map(({ charId }) => {
    const q = s.p?.[charId];
    return Array.isArray(q) && fin(q[0]) && fin(q[1]) ? [r2(toMetresX(q[0])), r2(toMetresZ(q[1])), 0, 0, 0, 0, 0] : [0, 0, 0, 0, 0, 0, 0];
  });
  const B = s.ball;
  const x = fin(B.x) ? r2(toMetresX(B.x)) : 0, z = fin(B.y) ? r2(toMetresZ(B.y)) : 0, y = fin(B.h) ? B.h : 0;
  const owner = B.o != null && slotOf.has(B.o) ? slotOf.get(B.o) : -1;
  const ts = fin(s.ts) && s.ts > 0 ? s.ts : 1;
  // temps de JEU écoulé depuis l'image précédente : horloge de lecture de la salle (s) × vitesse, sinon horloge locale
  const at = { pt: fin(s.pt) ? s.pt : null, ms: fin(nowMs) ? nowMs : 0 };
  let dt = 0;
  if (prev && prev.at) dt = at.pt != null && prev.at.pt != null ? (at.pt - prev.at.pt) * ts : ((at.ms - prev.at.ms) / 1000) * ts;
  let vx = 0, vy = 0, vz = 0;
  if (prev && Array.isArray(prev.b) && dt > 1 / 120 && dt <= MAX_DT) {
    vx = r2((x - prev.b[0]) / dt); vy = r2((y - prev.b[1]) / dt); vz = r2((z - prev.b[2]) / dt);
  }
  const sp = s.sp && typeof s.sp === "object" && typeof s.sp.k === "string" ? { k: s.sp.k, tm: s.sp.side === "home" ? 0 : s.sp.side === "away" ? 1 : -1 } : null;
  const half = s.half === 2 ? 2 : 1;
  const halfTicks = fin(s.max) && s.max > 0 ? s.max / 2 : null;
  const c = halfTicks != null && fin(s.t) ? Math.max(0, Math.ceil((halfTicks * half - s.t) / TICKS_PER_SEC)) : null;
  return {
    ph: typeof s.phase === "string" ? s.phase : null, h: half, c, s: Array.isArray(s.score) ? [...s.score] : [0, 0], sp,
    b: [x, y, z, vx, vy, vz, owner], p, slots, at,
  };
}

// état du HUD attendu par le commentaire (useMatchCommentary.hud) depuis une image (Arène brute ou reconstruite)
export function managerHud(F, speed = 1) {
  if (!F || !Array.isArray(F.b)) return null;
  return {
    mySlot: null, owner: F.b[6], phase: F.ph, clock: F.c, half: F.h, score: F.s,
    players: (F.p || []).map(q => ({ x: q[0], z: q[1] })), ball: [F.b[0], F.b[2]], speed: fin(speed) && speed > 0 ? speed : 1,
  };
}

// Qui livre les événements bruts (aev) au son du match du Manager, à chaque instantané reçu (MatchView.jsx) :
//   - pas de vue 3D servie (vue 2D, vue 3D en chargement ou pas encore servie en instantanés bruts) : la page, image
//     reconstruite comprise (frame) ;
//   - vue 3D servie mais sans image rendue récemment (mise en route : compilation des shaders ; à-coup du rendu logiciel,
//     le processus GPU retenant les images plusieurs secondes ; onglet masqué) : la page livre les événements dès
//     réception (le klaxon n'attend pas l'image ; le commentaire est déjà parti), la vue donne l'image à la réception ;
//     ses propres livraisons au rendu sont ensuite écartées comme doublons (id:type) ;
//   - vue 3D qui rend ses images (arenaView audioLive) : la vue, au temps de rendu (viewEvents) ; la page ne livre que END
//     (la vue se ferme au rapport, parfois avant l'instant de rendu de END). Filet (createAudioBackstop) : un événement
//     confié à la vue et toujours pas joué VIEW_AUDIO_GRACE_MS plus tard (rendu figé juste après la réception) est livré
//     par la page. À la fermeture de la vue, ses événements pas encore joués reviennent au son du match tout de suite
//     (arenaView dispose → matchAudio.js handoffEvents).
export function pageAudioFeed(aev, { toView = false, viewLive = false } = {}) {
  const list = Array.isArray(aev) ? aev.filter(e => e && typeof e === "object") : [];
  if (!toView) return { frame: true, events: list, viewEvents: [] };
  if (!viewLive) return { frame: false, events: list, viewEvents: [] };
  return { frame: false, events: list.filter(e => e.type === "END"), viewEvents: list.filter(e => e.type !== "END") };
}

// Filet de la page pour les événements confiés à la vue 3D : rendus au son du match après graceMs (temps réel de la
// page). Déjà joués par la vue à l'image (≈ 150 ms) : écartés comme doublons (id:type) ; vue figée : joués ici.
export const VIEW_AUDIO_GRACE_MS = 600;
export const BACKSTOP_MAX = 256;
export function createAudioBackstop(graceMs = VIEW_AUDIO_GRACE_MS) {
  let held = [];
  return {
    hold(events, now) {
      for (const ev of Array.isArray(events) ? events : []) if (ev && typeof ev === "object") held.push({ ev, at: now });
      if (held.length > BACKSTOP_MAX) held = held.slice(-BACKSTOP_MAX);
    },
    due(now) {
      const out = [], keep = [];
      for (const h of held) (now - h.at >= graceMs ? out : keep).push(h);
      held = keep;
      return out.map(h => h.ev);
    },
    clear() { held = []; },
    get size() { return held.length; },
  };
}
