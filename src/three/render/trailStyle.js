// Traînée du ballon codée par type de frappe (W-057 A5). Module pur (aucun import three) : testé sous Node.
//  - frappe enveloppée (power-up curlShot) : spirale dorée ;
//  - frappe puissante (power-up powerShot, ou tir chargé ≥ 90 %) : comète rouge-orangé à cœur blanc ;
//  - passe parfaite (power-up perfectPass) : cyan, visible dès les vitesses de passe ;
//  - sinon : traînée neutre bleu pâle, seulement à grande vitesse.
// Le style reste celui du dernier contact jusqu'à ce que le ballon soit repris (ou ralenti un moment).

export const TRAIL_STYLES = Object.freeze({
  // color : teinte (sRGB) ; time : durée de vol couverte par la traînée (s, longueur ≈ vitesse × durée) ;
  // min/max : vitesses (m/s) d'apparition progressive ; width : demi-largeur à la tête (m) ;
  // hdr : gain (> 1 capté par le bloom) ; noise : stries défilantes ; spiral : torsade ; hot : cœur blanc
  plain: Object.freeze({ color: "#BDEBFF", time: 0.18, min: 8, max: 14, width: 0.12, hdr: 1.1, noise: 0.35, spiral: 0, hot: 0.15 }),
  curl: Object.freeze({ color: "#FFC21A", time: 0.28, min: 6, max: 11, width: 0.17, hdr: 1.7, noise: 0.2, spiral: 1, hot: 0.25 }),
  power: Object.freeze({ color: "#FF4A12", time: 0.24, min: 6, max: 11, width: 0.19, hdr: 1.9, noise: 0.85, spiral: 0, hot: 0.7 }),
  perfectPass: Object.freeze({ color: "#00F0FF", time: 0.32, min: 4.5, max: 8.5, width: 0.13, hdr: 1.9, noise: 0.25, spiral: 0, hot: 0.5 }),
});
export const TRAIL_KINDS = Object.freeze(Object.keys(TRAIL_STYLES));

// seuil de charge (0..1) d'un tir « puissant » ; repli sur la puissance annoncée par l'événement SHOT quand la charge
// n'est pas connue (puissance ≥ 27 m/s ≈ charge maximale d'un joueur de Force moyenne, ou power-up)
export const POWER_CHARGE = 0.9;
export const POWER_SPEED = 27;

/**
 * Type de frappe d'un tir.
 * @param {object} o
 * @param {string[]} [o.effects]  effets Arène actifs du tireur au moment du tir (power-ups)
 * @param {number}   [o.charge]   charge du tir juste avant le départ (0..1), si connue
 * @param {number}   [o.power]    vitesse annoncée par l'événement SHOT (m/s)
 * @returns {"curl"|"power"|"plain"}
 */
export function classifyShot({ effects = [], charge = null, power = null } = {}) {
  const fx = new Set(effects || []);
  if (fx.has("curlShot")) return "curl";
  if (fx.has("powerShot")) return "power";
  if (Number.isFinite(charge) && charge > 0) return charge >= POWER_CHARGE ? "power" : "plain";
  return Number.isFinite(power) && power >= POWER_SPEED ? "power" : "plain";
}

/**
 * Contexte d'un tir tiré du tampon d'instantanés (triés par t) : effets Arène actifs du tireur dans l'instantané qui
 * porte le tir et dans le précédent (un power-up de frappe est consommé au départ), charge juste avant le départ
 * (remise à zéro au relâchement).
 * @param {{t:number, p:any[][]}[]} buffer
 * @param {number} slot
 * @param {number} t           temps du tir (s, simulation)
 * @param {(slot:number, P:any[]|undefined) => string[]} effectsOf  effets actifs d'après la ligne P de l'instantané
 * @returns {{effects:string[], charge:number|null}}
 */
export function shotContext(buffer, slot, t, effectsOf) {
  let at = null, before = null;
  for (let k = (buffer?.length || 0) - 1; k >= 0; k--) {
    const s = buffer[k]; if (!s || s.t > t + 1e-3) continue;
    if (!at) at = s;
    if (s.t < t - 1e-3) { before = s; break; }
  }
  const effects = [...new Set([...(effectsOf(slot, before?.p?.[slot]) || []), ...(effectsOf(slot, at?.p?.[slot]) || [])])];
  const charge = before?.p?.[slot]?.[7];
  return { effects, charge: Number.isFinite(charge) ? charge : null };
}

/** Type d'une passe : « perfectPass » si le passeur a le power-up actif, sinon null (traînée neutre). */
export function classifyPass({ effects = [] } = {}) {
  return (effects || []).includes("perfectPass") ? "perfectPass" : null;
}

/**
 * Style courant de la traînée : kick(kind) au contact, update(dt, { speed, owned }) à chaque image.
 * Le style se termine quand le ballon est repris (après un court délai : à l'instant du contact, le tireur est encore
 * porteur dans l'image affichée) ou quand il reste lent plus de `hold` secondes.
 * @param {object} [o]
 * @param {number} [o.grace=0.3]  délai pendant lequel « porteur » n'interrompt pas le style (s)
 * @param {number} [o.hold=0.6]   durée sous la vitesse minimale avant retour au style neutre (s)
 * @param {number} [o.slow=3.5]   vitesse (m/s) considérée comme « ballon arrêté »
 */
export function createTrailStyler({ grace = 0.3, hold = 0.6, slow = 3.5 } = {}) {
  let kind = "plain", age = 0, slowFor = 0;
  return {
    kick(k) { kind = TRAIL_STYLES[k] ? k : "plain"; age = 0; slowFor = 0; return kind; },
    update(dt, { speed = 0, owned = false } = {}) {
      if (kind === "plain") return kind;
      age += Math.max(0, dt || 0);
      if (owned && age > grace) { kind = "plain"; return kind; }
      if (speed < slow && age > grace) { slowFor += dt; if (slowFor > hold) kind = "plain"; } else slowFor = 0;
      return kind;
    },
    reset() { kind = "plain"; age = 0; slowFor = 0; },
    get kind() { return kind; },
    get style() { return TRAIL_STYLES[kind]; },
  };
}
