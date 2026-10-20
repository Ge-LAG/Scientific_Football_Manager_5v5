// File des événements de match jouée au TEMPS DE RENDU (W-057, bogue B4). Les événements arrivent avec l'instantané
// du pas de simulation où ils se produisent, mais l'image affichée est en retard (interpolation ≈ 100 ms + un
// intervalle d'instantané) : les effets et les sons partaient trop tôt, jusqu'à ~1 m devant le joueur affiché.
// Ici chaque événement est daté (temps de l'instantané porteur, plus précis que ev.t arrondi au dixième), puis
// rendu quand l'horloge d'interpolation le dépasse ; les événements restent consultables quelques secondes pour
// être rejoués pendant le ralenti. Module pur (aucun import three) : testé sous Node.

// types rejoués pendant un ralenti (effets visuels et sons d'impact ; jamais le score, les sifflets ni le public)
export const REPLAY_TYPES = new Set(["SHOT", "POST", "BOUNCE", "TACKLE", "SAVE", "SKILL", "INTERCEPT", "FIREWALL", "POWERUP", "GOAL", "BLOCK"]);

/** Clé de dédoublonnage (même convention que l'ancienne vue : id, type et temps de simulation). */
export const eventKey = ev => `${ev?.id}:${ev?.type}:${ev?.t}`;

/**
 * Date de rendu d'un événement : le temps de l'instantané qui le transporte (pas de simulation exact) quand il est
 * cohérent avec ev.t (arrondi à 0,1 s par la simulation), sinon ev.t.
 */
export function eventTime(ev, snapT) {
  const s = Number.isFinite(snapT) ? snapT : null, e = Number.isFinite(ev?.t) ? ev.t : null;
  if (s == null) return e ?? 0;
  if (e == null) return s;
  return Math.abs(s - e) <= 0.2 ? s : e;
}

/**
 * @param {object} [o]
 * @param {number} [o.keep=12]        durée de conservation (s) après l'événement (ralenti : 8 s de tampon)
 * @param {number} [o.staleAfter=1]   au-delà de ce retard (s), l'événement est marqué « late » (onglet masqué,
 *                                    horloge figée…) : l'appelant joue alors seulement ses effets d'état, sans
 *                                    salve d'effets ni de sons accumulés
 */
export function createEventTimeline({ keep = 12, staleAfter = 1 } = {}) {
  let list = []; // { ev, t, fired, key } trié par t (stable)
  const seen = new Set();

  /** Ajoute un événement reçu avec l'instantané de temps snapT ; false si déjà connu. */
  function push(ev, snapT) {
    if (!ev) return false;
    const key = eventKey(ev);
    if (seen.has(key)) return false;
    seen.add(key);
    const item = { ev, t: eventTime(ev, snapT), fired: false, key };
    let i = list.length;
    while (i > 0 && list[i - 1].t > item.t) i--;
    list.splice(i, 0, item);
    return true;
  }

  /** Événements à jouer maintenant (t ≤ rt, pas encore joués), dans l'ordre ; les marque joués. */
  function due(rt) {
    const out = [];
    if (!Number.isFinite(rt)) return out;
    for (const it of list) {
      if (it.t > rt) break;
      if (it.fired) continue;
      it.fired = true;
      out.push({ ev: it.ev, t: it.t, late: rt - it.t > staleAfter });
    }
    return out;
  }

  /** Événements dans l'intervalle ]t0, t1] (ralenti), filtrés par type ; ne change pas l'état « joué ». */
  function between(t0, t1, types = REPLAY_TYPES) {
    const out = [];
    if (!(t1 > t0)) return out;
    for (const it of list) {
      if (it.t > t1) break;
      if (it.t > t0 && (!types || types.has(it.ev.type))) out.push({ ev: it.ev, t: it.t, late: false });
    }
    return out;
  }

  /** Oublie les événements joués plus anciens que nowT − keep. */
  function trim(nowT) {
    const min = nowT - keep;
    let n = 0;
    while (n < list.length && list[n].t < min && list[n].fired) n++;
    if (n) {
      for (let i = 0; i < n; i++) seen.delete(list[i].key);
      list = list.slice(n);
    }
  }

  /** Nouveau match (horloge de simulation repartie de zéro) : tout oublier. */
  function reset() { list = []; seen.clear(); }

  return {
    push, due, between, trim, reset,
    get size() { return list.length; },
    get pending() { let n = 0; for (const it of list) if (!it.fired) n++; return n; },
    /** Événements pas encore joués (diagnostic) : { type, t } */
    get upcoming() { return list.filter(it => !it.fired).map(it => ({ type: it.ev.type, t: it.t, evT: it.ev.t })); },
  };
}
