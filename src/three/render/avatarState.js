// État d'animation des avatars déduit du flux d'instantanés (W-057 A3/A4). Module pur (aucun import three).
//  - suivi des gestes : début exact de chaque action de la simulation (kick, pass, poke, dive…), y compris les
//    gestes à venir déjà présents dans le tampon (le rendu est ~100 ms en retard) : la frappe démarre son élan
//    AVANT le départ du ballon et le pied touche le ballon à l'instant où la simulation le libère (B12) ;
//  - phase de pose de chaque geste calée sur ce début (plongeon jusqu'à la réception, B1 ; poke distinct du tacle
//    glissé, B2) ;
//  - priorité des états (plongeon > geste > étourdi > charge > ballon en main du gardien > pressing > course) ;
//  - lissage de l'orientation (le serveur fait pivoter instantanément).

export const SKILLS = new Set(["cut", "feint", "roulette", "stepover", "nutmeg", "wallpass", "wallkick", "elastico", "rainbow", "fakeshot"]);

// Minutage visuel par geste : contact = phase de la pose (0..1) à l'instant de l'action côté simulation (départ du
// ballon), dur = durée visuelle (s) du geste, lead = anticipation (s) prise dans le tampon d'interpolation.
export const ACTION_TIMING = Object.freeze({
  kick: { contact: 0.3, dur: 0.55, lead: 0.1 },
  pass: { contact: 0.48, dur: 0.45, lead: 0.1 },
  throw: { contact: 0.5, dur: 0.6, lead: 0.1 },
  poke: { contact: 0.3, dur: 0.45, lead: 0.08 },
  tackle: { contact: 0, dur: 0.6, lead: 0 },
  dive: { contact: 0, dur: 0.9, lead: 0 },
  roulette: { contact: 0, dur: 0.45, lead: 0 },
  feint: { contact: 0, dur: 0.35, lead: 0 },
  stepover: { contact: 0, dur: 0.38, lead: 0 },
  cut: { contact: 0, dur: 0.35, lead: 0 },
  elastico: { contact: 0, dur: 0.42, lead: 0 },
  fakeshot: { contact: 0, dur: 0.38, lead: 0 },
  wallkick: { contact: 0, dur: 0.4, lead: 0 },
  // gestes qui libèrent le ballon dès le départ : la pointe / l'intérieur du pied frappe à l'instant du départ
  nutmeg: { contact: 0.42, dur: 0.35, lead: 0.08 },
  rainbow: { contact: 0.46, dur: 0.52, lead: 0.08 },
  wallpass: { contact: 0.48, dur: 0.35, lead: 0.08 },
});
export const WINDUP_SPEED = 1.5; // élan (avant le contact) joué 1,5× plus vite pour tenir dans l'anticipation disponible

const sim2visual = a => (a === "press" ? "poke" : a); // tentative de récupération au pressing : geste de poke

/** Phase de pose (0..1) d'un geste, τ = temps de rendu − début de l'action côté simulation (négatif = élan). */
export function actionPhase(action, tau) {
  const T = ACTION_TIMING[action];
  if (!T) return Math.max(0, Math.min(1, tau / 0.4));
  const u = tau < 0 ? T.contact + (tau * WINDUP_SPEED) / T.dur : T.contact + tau / T.dur;
  return Math.max(0, Math.min(1, u));
}
export const leadOf = action => ACTION_TIMING[action]?.lead || 0;

/**
 * Suivi des débuts / fins d'action par joueur à partir des instantanés successifs.
 * @param {object} [o]
 * @param {number} [o.keep=10] s d'historique (ralenti : 8 s de tampon)
 */
export function createActionTracker({ keep = 10 } = {}) {
  const runs = []; // par joueur : [{ action, t0, t1, held }]
  const runsOf = i => (runs[i] ||= []);

  /**
   * @param {object} snap   instantané reçu ({ t, b, p })
   * @param {object|null} prev  instantané précédent
   * @param {boolean} [exact]   l'instantané porte des événements : envoyé au pas exact de l'action
   */
  function observe(snap, prev, exact = false) {
    if (!snap?.p) return;
    // début estimé : pas de simulation entre les deux instantanés (30 Hz, envoi 2 pas sur 3)
    const est = exact || !prev || snap.t - prev.t < 0.05 ? snap.t : snap.t - 1 / 60;
    for (let i = 0; i < snap.p.length; i++) {
      const P = snap.p[i]; if (!P) continue;
      const a = P[8] || "", pa = prev?.p?.[i]?.[8] || "";
      const list = runsOf(i), cur = list[list.length - 1];
      const open = cur && cur.t1 === Infinity ? cur : null;
      // même action relancée sans pause visible : passe / frappe qui libère à nouveau le ballon
      const released = prev && prev.b?.[6] === i && snap.b?.[6] !== i && (a === "kick" || a === "pass") && open && snap.t - open.t0 > 0.12;
      if (a === pa && !released && (a === "" || open)) continue;
      if (open) open.t1 = est;
      if (a) {
        const keeperHeld = !!(prev?.p?.[i]?.[6] & 32);
        list.push({ action: a, t0: est, t1: Infinity, held: keeperHeld });
      }
    }
  }

  /**
   * Action en cours au temps de rendu rt (ou imminente pour les gestes à élan).
   * @param {number} [scale]  temps de jeu par seconde de l'horloge rt (Manager accéléré ×2/×4 ; 1 dans l'Arène) :
   *   tau et l'anticipation restent en temps de JEU, sinon à ×4 un geste n'était joué qu'au quart (I5)
   * @returns {{action:string, tau:number, held:boolean}|null}  action visuelle (press → poke, passe du gardien → throw)
   */
  function activeAt(i, rt, scale = 1) {
    const list = runs[i]; if (!list) return null;
    const s = scale > 0 ? scale : 1;
    for (let k = list.length - 1; k >= 0; k--) {
      const r = list[k];
      const vis = r.held && r.action === "pass" ? "throw" : sim2visual(r.action);
      const lead = leadOf(vis) / s;
      if (r.t0 - lead > rt) continue;   // plus tard que l'anticipation possible
      if (rt >= r.t1) return null;        // déjà terminée (et les précédentes aussi)
      return { action: vis, tau: (rt - r.t0) * s, held: r.held };
    }
    return null;
  }

  function trim(nowT) { for (const list of runs) if (list) { let n = 0; while (n < list.length - 1 && list[n].t1 < nowT - keep) n++; if (n) list.splice(0, n); } }
  function reset() { runs.length = 0; }
  return { observe, activeAt, trim, reset, runsOf };
}

/**
 * Résout l'état d'animation d'un avatar.
 * @param {object} o
 * @param {{action:string,tau:number}|null} o.run   action suivie (createActionTracker().activeAt)
 * @param {number} o.flags    drapeaux de l'instantané (1 sprint, 2 étourdi, 4 plongeon, 16 charge, 32 ballon en
 *                            main, 256 pressing, 512 mis dans le vent)
 * @param {number} o.speed    vitesse (m/s)
 * @param {number} [o.charge] charge du tir (0..1)
 * @param {boolean} [o.owner] porteur du ballon (couche de conduite de balle)
 * @param {{action:string, variant?:number, speed?:number}|null} [o.override]  célébration / arrêt de jeu
 * @returns {{action:string, u:number|null, actionT:number, dribble:boolean, variant:number|undefined}}
 */
export function resolveAction({ run = null, flags = 0, speed = 0, charge = 0, owner = false, override = null } = {}) {
  const res = (action, u = null, extra = {}) => ({ action, u, actionT: u ?? 0.5, dribble: false, variant: undefined, ...extra });
  // plongeon : toute la durée de l'action (envol, réception, relevé), avant l'étourdissement qui l'accompagne (B1)
  if (run?.action === "dive") return res("dive", actionPhase("dive", run.tau));
  if (flags & 4) return res("dive", 0.3);
  if (override?.force) return res(override.action, null, { variant: override.variant });
  if (run && ACTION_TIMING[run.action]) return res(run.action, actionPhase(run.action, run.tau));
  if (flags & 2 || flags & 512) return res("stunned");
  if (flags & 16) return res("charge", null, { actionT: Math.max(0, Math.min(1, charge || 0)) });
  if (flags & 32) return res("hold");
  if (flags & 256) return res("press");
  if (override && speed < 0.5) return res(override.action, null, { variant: override.variant });
  const action = speed > 0.4 ? (flags & 1 ? "sprint" : "run") : "idle";
  return res(action, null, { dribble: !!owner && speed > 0.4 });
}

/**
 * Orientation lissée : rattrape la cible à vitesse angulaire bornée (rad/s) avec une approche exponentielle.
 * @returns {number} nouvel angle
 */
export function smoothYaw(cur, target, dt, { maxRate = 14, k = 22 } = {}) {
  if (!Number.isFinite(cur)) return target;
  const d = Math.atan2(Math.sin(target - cur), Math.cos(target - cur));
  const step = d * (1 - Math.exp(-k * Math.max(0, dt)));
  const lim = maxRate * Math.max(0, dt);
  return cur + Math.max(-lim, Math.min(lim, step));
}
