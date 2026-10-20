// Directeur de foule (module pur, testable sous Node). Huit couches (audio.md §4a.3) :
//   L1 murmure de fond (toujours présent)        L5 chants / applaudissements rythmés / tambour (calme ou pression)
//   L2 lit « excité » (fondu à puissance constante avec la tension)   L6 désapprobation (huées, sifflets)
//   L3 montée d'anticipation (tir, occasion)      L7 silence avant un penalty puis relâchement
//   L4 issue (clameur du but, « ooh », « aww »)   L8 applaudissements (mi-temps, fin, belle parade, remplacement)
// Le directeur ne touche à aucune API audio : il calcule les niveaux cibles des lits continus (L1, L2) et la
// liste des sons ponctuels à jouer, avec le camp des supporters concernés (`side` -1 = tribune domicile en x<0,
// +1 = tribune extérieure, 0 = tout le stade). Temps en secondes (horloge injectée par l'appelant).

export const CROWD_LAYERS = Object.freeze({ L1: "bed", L2: "excited", L3: "swell", L4: "outcome", L5: "chant", L6: "disapproval", L7: "hush", L8: "applause" });
export const REACTIONS = Object.freeze(["shot", "chance", "goal", "save", "miss", "post", "foul", "whistles", "hush", "release", "applause", "ole", "groan", "sub"]);
// sons ponctuels produits (identifiants des voix de synthèse « crowd.* » du moteur)
export const CROWD_SOUNDS = Object.freeze(["swell", "roar", "ooh", "aww", "boo", "whistles", "claps", "chant", "drum", "applause", "ole"]);
export const LAYER_OF = Object.freeze({ swell: "L3", roar: "L4", ooh: "L4", aww: "L4", chant: "L5", claps: "L5", drum: "L5", boo: "L6", whistles: "L6", applause: "L8", ole: "L5" });

// Les supporters de l'équipe 0 (domicile) occupent la tribune côté x<0 (cf. stadium.js paintCrowd).
export const teamSide = team => (team === 0 ? -1 : team === 1 ? 1 : 0);

export const LEVELS = Object.freeze({ bed: 0.3, excited: 0.42, floor: 0.08, murmur: 0.12, hush: 0.1 });
// staleAfter : plus de mises à jour depuis 3 s → plancher ; idleAfter : depuis 12 s (vue figée, écran de rapport du
// Manager en vague 1) → silence complet, les lits s'arrêtent (repris dès la mise à jour suivante) ; endTail : après le
// coup de sifflet final, applaudissements puis murmure pendant 12 s, puis fondu au silence (endFade) — la foule
// s'éteint sous l'écran de fin au lieu d'y murmurer indéfiniment (B5, W-058 A2)
export const TIMING = Object.freeze({ awwDelay: 1.4, staleAfter: 3, idleAfter: 12, endFade: 4, endTail: 12, goalBoost: 6, chantMin: 40, chantMax: 90, chantAfterGoal: [8, 14], pressure: 0.65, pressureFor: 6, smooth: 0.6 });
export const COOLDOWN = Object.freeze({ swell: 2.5, roar: 3, ooh: 1.2, aww: 2, boo: 4, whistles: 6, ole: 6, applause: 3, chant: 20, claps: 20, drum: 20 });

const clamp01 = v => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const teamOf = v => (v === 0 || v === 1 ? v : -1);
const PHASES = new Set(["kickoff", "play", "setpiece", "goal", "halftime", "ended"]);

export function createCrowdDirector({ rng = Math.random, reduced = false, now = 0 } = {}) {
  const gap = () => TIMING.chantMin + rng() * (TIMING.chantMax - TIMING.chantMin);
  const st = {
    target: 0, tension: 0, attackTeam: -1, phase: "kickoff", sp: null, lastUpdate: -Infinity, lastTick: now,
    hush: false, ended: false, endAt: -Infinity, silent: false, goalAt: -Infinity, shot: null, cool: Object.create(null),
    nextChant: now + gap(), pressure: { team: -1, since: Infinity }, reduced: !!reduced, delayed: [], pendingEnd: false,
  };

  // Son ponctuel : respecte le temps de recharge par type ; `delay` (s) pour un enchaînement (traîne d'applaudissements).
  function emit(out, id, t, { team = -1, gain = 1, delay = 0, force = false } = {}) {
    if (st.silent) return false;
    const cd = COOLDOWN[id] || 0;
    if (!force && cd && st.cool[id] != null && t - st.cool[id] < cd) return false;
    st.cool[id] = t;
    const s = { id, layer: LAYER_OF[id], team: teamOf(team), side: teamSide(teamOf(team)), gain: Math.max(0, Math.min(1.5, gain)), delay };
    if (delay > 0) st.delayed.push({ at: t + delay, s });
    else out.push(s);
    return true;
  }

  function stale(t) { return t - st.lastUpdate > TIMING.staleAfter; }
  // aucune mise à jour depuis longtemps (et pas de fin de match en cours) : la foule se tait
  const idle = t => !st.ended && !st.silent && Number.isFinite(st.lastUpdate) && t - st.lastUpdate > TIMING.idleAfter;
  // fin de match passée : traîne écoulée et fondu terminé → les lits peuvent s'arrêter
  const quiet = t => st.ended && !st.silent && t - st.endAt >= TIMING.endTail + TIMING.endFade;

  function begin(t = 0) {
    st.ended = false; st.endAt = -Infinity; st.silent = false; st.hush = false; st.shot = null; st.goalAt = -Infinity; st.delayed = []; st.pendingEnd = false;
    st.target = 0; st.tension = 0; st.phase = "kickoff"; st.sp = null; st.lastUpdate = -Infinity; st.lastTick = t;
    st.pressure = { team: -1, since: Infinity }; st.nextChant = t + gap();
  }

  function end(t = 0) {
    if (st.ended) return [];
    const out = [];
    st.ended = true; st.endAt = t; st.hush = false; st.shot = null; st.delayed = [];
    // pas de second applaudissement si le coup de sifflet final vient d'en déclencher un (temps de recharge)
    emit(out, "applause", t, { gain: 1 });
    return out;
  }

  // Coupure complète (fin de match quittée, plus aucun propriétaire) ; `begin()` réactive.
  function silence() { st.silent = true; st.ended = true; st.delayed = []; st.shot = null; }

  function update(input = {}, t = 0) {
    if (st.ended) return; // après la fin : les mises à jour de la vue (fond de l'écran de fin) sont ignorées
    st.lastUpdate = t;
    if (input.tension != null) st.target = clamp01(input.tension);
    if (input.attackTeam != null) st.attackTeam = teamOf(input.attackTeam);
    if (typeof input.phase === "string" && PHASES.has(input.phase)) {
      const prev = st.phase;
      st.phase = input.phase;
      if (input.phase === "ended") st.pendingEnd = true; // traité au prochain tick (applaudissements)
      else if (prev === "setpiece" && input.phase !== "setpiece") st.hush = false; // penalty joué : relâchement
    }
    if (input.sp !== undefined) st.sp = input.sp === "penalty" || input.sp === "freekick" ? input.sp : null;
    if (st.phase === "setpiece" && st.sp === "penalty") st.hush = true;
  }

  function react(kind, o = {}, t = 0) {
    const out = [];
    if (st.ended && kind !== "applause") return out;
    const team = teamOf(o.team), s = o.strength == null ? 1 : clamp01(o.strength);
    switch (kind) {
      case "shot":
        st.hush = false;
        if (s >= 0.45) { emit(out, "swell", t, { team, gain: 0.5 + 0.5 * s }); st.shot = { at: t, team }; }
        break;
      case "chance": emit(out, "swell", t, { team, gain: 0.4 + 0.5 * s }); break;
      case "goal":
        st.hush = false; st.shot = null; st.goalAt = t;
        emit(out, "roar", t, { team, gain: 1 });
        emit(out, "applause", t, { gain: 0.5, delay: 3.2, force: true });
        if (!st.reduced) st.nextChant = t + TIMING.chantAfterGoal[0] + rng() * (TIMING.chantAfterGoal[1] - TIMING.chantAfterGoal[0]);
        break;
      case "save": {
        const tm = team >= 0 ? team : st.shot?.team ?? -1;
        st.hush = false; st.shot = null;
        emit(out, "ooh", t, { team: tm, gain: 0.7 + 0.3 * s });
        if (s >= 0.8) emit(out, "applause", t, { gain: 0.35, delay: 1.2 });
        break;
      }
      case "post": st.shot = null; emit(out, "ooh", t, { team: team >= 0 ? team : st.attackTeam, gain: 1, force: true }); break;
      case "miss": { const tm = team >= 0 ? team : st.shot?.team ?? -1; st.shot = null; emit(out, "aww", t, { team: tm, gain: 0.6 + 0.4 * s }); break; }
      case "groan": emit(out, "aww", t, { team, gain: 0.45 }); break;
      // faute : les supporters de l'équipe qui la subit huent (camp inconnu : tout le stade, plus bas)
      case "foul": emit(out, "boo", t, { team, gain: team >= 0 ? 0.6 + 0.4 * s : 0.5 }); break;
      case "whistles": emit(out, "whistles", t, { team, gain: 0.5 + 0.5 * s }); break;
      case "hush": st.hush = true; break;
      case "release": st.hush = false; break;
      case "applause": emit(out, "applause", t, { team, gain: 0.3 + 0.7 * s }); break;
      case "sub": emit(out, "applause", t, { team, gain: 0.35 }); break;
      case "ole": emit(out, "ole", t, { team, gain: st.reduced ? 0.6 : 0.9 }); break;
      default: break;
    }
    return out;
  }

  // Avance l'horloge : lissage de la tension, issue « aww » d'un tir sans suite, chants spontanés,
  // applaudissements rythmés sous pression, sons différés ; renvoie les niveaux cibles des lits L1/L2.
  function tick(t = 0) {
    const out = [];
    const dt = Math.max(0, Math.min(1, t - st.lastTick));
    st.lastTick = t;
    if (st.pendingEnd) { st.pendingEnd = false; out.push(...end(t)); }
    st.tension += (st.target - st.tension) * Math.min(1, dt / TIMING.smooth);
    // sons différés arrivés à échéance
    if (st.delayed.length) {
      const due = st.delayed.filter(d => d.at <= t);
      if (due.length) { st.delayed = st.delayed.filter(d => d.at > t); for (const d of due) out.push(d.s); }
    }
    const isStale = stale(t);
    if (!st.ended && !st.silent) {
      if (st.shot && t - st.shot.at >= TIMING.awwDelay) { const tm = st.shot.team; st.shot = null; emit(out, "aww", t, { team: tm, gain: 0.8 }); }
      const calm = st.phase === "play" && !st.hush && !isStale;
      // pression prolongée d'une équipe → applaudissements rythmés de ses supporters
      if (calm && st.tension >= TIMING.pressure && st.attackTeam >= 0) {
        if (st.pressure.team !== st.attackTeam) st.pressure = { team: st.attackTeam, since: t };
        else if (!st.reduced && t - st.pressure.since >= TIMING.pressureFor && emit(out, "claps", t, { team: st.attackTeam, gain: 0.8 })) st.pressure.since = t;
      } else st.pressure = { team: -1, since: Infinity };
      // chants spontanés toutes les 40 à 90 s de jeu (désactivés en audio réduit)
      if (calm && !st.reduced && t >= st.nextChant) {
        const r = rng(), id = r < 0.4 ? "chant" : r < 0.75 ? "claps" : "drum";
        const tm = st.attackTeam >= 0 ? st.attackTeam : rng() < 0.5 ? 0 : 1;
        emit(out, id, t, { team: tm, gain: 0.7, force: true });
        st.nextChant = t + gap();
      }
    }
    return { levels: levels(t, isStale), triggers: out };
  }

  function levels(t, isStale = stale(t)) {
    if (st.silent) return { bed: 0, excited: 0, tau: 0.6 };
    if (st.ended) return { bed: t - st.endAt < TIMING.endTail ? LEVELS.murmur : 0, excited: 0, tau: TIMING.endFade / 3 };
    if (idle(t)) return { bed: 0, excited: 0, tau: 2 };
    if (isStale) return { bed: LEVELS.floor, excited: 0, tau: 1 };
    const th = (st.tension * Math.PI) / 2;
    let bed = LEVELS.bed * Math.max(0.6, Math.cos(th)), excited = LEVELS.excited * Math.sin(th), tau = 0.5;
    const g = Math.max(0, 1 - (t - st.goalAt) / TIMING.goalBoost);
    if (g > 0) { excited = Math.max(excited, LEVELS.excited * 1.3 * g); bed = Math.max(bed, LEVELS.bed * g); tau = 0.25; }
    if (st.phase === "halftime") { bed *= 0.8; excited *= 0.3; }
    if (st.hush) { bed *= LEVELS.hush; excited *= LEVELS.hush; tau = 0.5; }
    return { bed, excited, tau };
  }

  return {
    update, react, tick, end, begin, silence,
    levels: t => levels(t),
    idle: t => idle(t),
    quiet: t => quiet(t),
    setReduced(v) { st.reduced = !!v; },
    get state() { return { tension: st.tension, target: st.target, attackTeam: st.attackTeam, phase: st.phase, sp: st.sp, hush: st.hush, ended: st.ended, silent: st.silent, nextChant: st.nextChant, pendingShot: !!st.shot, reduced: st.reduced }; },
  };
}
