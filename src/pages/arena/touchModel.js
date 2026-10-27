// Commandes tactiles de l'Arène (W-044) — logique pure, testée sans DOM :
//  - tailles S / M / L des boutons (≥ 56 px en M), réglage `touchSize` de ll.settings ;
//  - joystick flottant : il apparaît sous le pouce dans la moitié gauche et le suit au-delà de son rayon ;
//  - boutons contextuels identiques au clavier (touches contextuelles) : adversaire au ballon → Tir = Tacle (Plongeon
//    pour le gardien), Passe maintenue = Pressing ;
//  - disposition en grappe sous le pouce droit, sans chevauchement, qui tient sur un téléphone en paysage (360 px de haut) ;
//  - vibration courte facultative (navigator.vibrate), coupée par les effets réduits.

export const TOUCH_SIZES = Object.freeze({
  S: Object.freeze({ btn: 50, main: 62, gap: 8, stick: 120 }),
  M: Object.freeze({ btn: 60, main: 76, gap: 10, stick: 140 }),
  L: Object.freeze({ btn: 72, main: 90, gap: 12, stick: 164 }),
});
export const TOUCH_SIZE_IDS = Object.freeze(Object.keys(TOUCH_SIZES));
export const touchSizeOf = settings => (TOUCH_SIZE_IDS.includes(settings?.touchSize) ? settings.touchSize : "M");
export const touchVibrateOn = (settings, reducedFx = false) => settings?.touchVibrate !== false && !reducedFx;
export const EDGE_MARGIN = 16;   // marge de la grappe au bord de l'écran (en plus des zones sûres)
export const TOP_RESERVE = 64;   // bandeau de score en haut : la grappe reste en dessous
export const STICK_DEAD = 0.12;  // zone morte du joystick (fraction du rayon)
export const STICK_FULL = 0.85;  // pleine vitesse atteinte à 85 % du rayon (pas besoin d'aller au bord)

// ── joystick flottant ──
/** Origine du joystick : le centre de la base au repos si le pouce se pose dessus (joystick « fixe »), sinon le point
 * de contact (joystick flottant qui apparaît sous le pouce). */
export const stickOrigin = (x, y, rest, radius) => (rest && Math.hypot(x - rest.x, y - rest.y) <= radius ? { x: rest.x, y: rest.y } : { x, y });
/** Le doigt commence-t-il un joystick ? Moitié gauche de l'écran, sous la rangée de boutons du haut. */
export const inStickZone = (x, y, width, height, topGuard = TOP_RESERVE) => x >= 0 && x < width * 0.5 && y > topGuard && y <= height;

/**
 * Vecteur du joystick : origine (ox, oy) = point de pose du pouce, (px, py) = position actuelle, rayon en px.
 * Renvoie mx (droite +), mz (avant + = vers le haut de l'écran) dans [-1, 1] avec zone morte, le décalage du bouton
 * (dx, dy, borné au rayon) et l'origine suivante : au-delà du rayon, la base suit le pouce.
 */
export function stickVector(ox, oy, px, py, radius) {
  const r = Math.max(1, radius);
  let dx = px - ox, dy = py - oy; const d = Math.hypot(dx, dy);
  let nx = ox, ny = oy;
  if (d > r) { nx = px - (dx / d) * r; ny = py - (dy / d) * r; dx = (dx / d) * r; dy = (dy / d) * r; }
  const m = Math.min(1, d / r);
  if (m < STICK_DEAD) return { mx: 0, mz: 0, mag: 0, dx, dy, ox: nx, oy: ny };
  // au-delà de la zone morte : amplitude remise à l'échelle 0..1 (pas de saut au seuil), direction du doigt
  const mag = Math.min(1, (m - STICK_DEAD) / (STICK_FULL - STICK_DEAD)), len = Math.hypot(dx, dy);
  return { mx: round3((dx / len) * mag), mz: round3((-dy / len) * mag), mag: round3(mag), dx, dy, ox: nx, oy: ny };
}
const round3 = v => Math.round(v * 1000) / 1000 || 0;

// ── contexte (comme les touches contextuelles du clavier, arenaView.js) ──
/**
 * @param {object} o hud (onHud de la vue), slots, mySlot, contextKeys (réglage des commandes)
 * @returns {{ defending: boolean, keeper: boolean, hasBall: boolean }}
 *   defending : un adversaire a le ballon en jeu et pas moi → Tir = Tacle, Passe maintenue = Pressing ;
 *   keeper    : je suis gardien sans le ballon (jeu, ou penalty adverse) → Tir = Plongeon.
 */
export function touchContext({ hud, slots, mySlot, contextKeys = true }) {
  const me = mySlot != null ? slots?.[mySlot] : null;
  const hasBall = !!hud?.me?.hasBall;
  if (!contextKeys || !hud || !me) return { defending: false, keeper: false, hasBall };
  const owner = hud.owner ?? -1;
  const oppBall = owner >= 0 && slots[owner] && slots[owner].team !== me.team;
  const isKeeper = mySlot % 5 === 0;
  const penaltyAgainst = hud.phase === "setpiece" && hud.sp?.k === "penalty" && hud.sp.tm !== me.team;
  const defending = !!(oppBall && !hasBall && hud.phase === "play");
  // même règle que la vue (gkDive) : gardien sans le ballon, en jeu ou face à un penalty adverse → Tir = plongeon
  const keeper = isKeeper && !hasBall && (hud.phase === "play" || penaltyAgainst);
  return { defending, keeper, hasBall };
}

// ── boutons ──
// act : action envoyée (touch.btn) ; hold : maintenue tant que le doigt est posé (sinon front unique) ;
// passHold : la passe est aussi un appui maintenu (pressing contextuel, B : passHeld tactile)
const B = (id, act, label, icon, tone, extra = {}) => ({ id, act, label, icon, tone, hold: false, ...extra });
/** Liste des boutons de la grappe, libellés contextuels compris (clés i18n). */
export function touchButtons({ contextKeys = true, canSwitch = false, ctx = {}, pus = 0 } = {}) {
  const def = !!ctx.defending, gk = !!ctx.keeper;
  const list = [
    B("shoot", "shoot", gk ? "touch.dive" : def ? "touch.tackle" : "touch.shoot", gk ? "glove" : def ? "shield" : "goal", gk || def ? "violet" : "coral", { hold: true, main: true, swapped: gk || def }),
    B("pass", "pass", def ? "touch.press" : "touch.pass", def ? "magnet" : "pass", "cyan", { hold: true, holdAs: "passHold", swapped: def }),
    B("lob", "lob", "touch.lob", "lob", "cyan"),
    B("sprint", "sprint", "touch.sprint", "runner", "lime", { hold: true }),
    B("skill", "skill", "touch.skill", "spiral", "magenta"),
    B("call", "call", "touch.call", "megaphone", "gold"),
  ];
  if (!contextKeys) list.push(B("tackle", "tackle", "touch.tackle", "shield", "violet"), B("press", "press", "touch.press", "magnet", "cyan", { hold: true }));
  for (let k = 0; k < Math.min(2, pus); k++) list.push(B("pu" + (k + 1), "pu" + (k + 1), "touch.pu", "bolt", "gold", { pu: k }));
  if (canSwitch) list.push(B("switch", "switch", "touch.switch", "swap", "white"));
  return list;
}

// Cellules de la grappe (colonne, rangée) depuis le coin bas-droit ; colonne 0 = sous le pouce (Tir).
// Grappe haute (3 rangées) par défaut ; grappe large (2 rangées) si la hauteur manque.
const TALL = { shoot: [0, 0], pass: [1, 0], lob: [2, 0], tackle: [3, 0], sprint: [0, 1], skill: [1, 1], call: [2, 1], press: [3, 1], pu1: [0, 2], pu2: [1, 2], switch: [2, 2] };
const WIDE = { shoot: [0, 0], pass: [1, 0], lob: [2, 0], call: [3, 0], tackle: [4, 0], sprint: [0, 1], skill: [1, 1], pu1: [2, 1], pu2: [3, 1], switch: [4, 1], press: [5, 1] };

/**
 * Position de chaque bouton : x, y = distance (px) du bord droit / bas du bouton au coin d'ancrage (zone sûre + marge),
 * d = diamètre. Le bouton principal (Tir) est plus grand ; les autres sont alignés sur son centre.
 * @param {object} o buttons (touchButtons), size (S|M|L), height (hauteur de l'écran, px)
 */
export function touchLayout({ buttons, size = "M", height = 800 }) {
  const z = TOUCH_SIZES[size] || TOUCH_SIZES.M;
  const u = z.btn + z.gap;
  const place = cells => buttons.map(b => {
    const [c, r] = cells[b.id] || [0, 0];
    const d = b.main ? z.main : z.btn;
    const x = c === 0 ? (z.main - d) / 2 : z.main + z.gap + (c - 1) * u;
    const y = r === 0 ? (z.main - d) / 2 : z.main + z.gap + (r - 1) * u;
    return { id: b.id, x, y, d };
  });
  const tall = place(TALL);
  const top = l => Math.max(...l.map(p => p.y + p.d)) + EDGE_MARGIN;
  return height - top(tall) >= TOP_RESERVE + 8 ? { cells: tall, shape: "tall" } : { cells: place(WIDE), shape: "wide" };
}
/** Rectangle occupé par la grappe (pour vérifier qu'elle ne recouvre rien) : largeur et hauteur depuis le coin. */
export const clusterBox = cells => ({ w: Math.max(...cells.map(p => p.x + p.d)) + EDGE_MARGIN, h: Math.max(...cells.map(p => p.y + p.d)) + EDGE_MARGIN });

// ── vibration ──
const BUZZ = { tap: 12, strong: 22 };
/** Vibration courte au toucher d'un bouton (si l'appareil le permet et si le réglage est actif). */
export function buzz(nav, kind = "tap", on = true) {
  if (!on || typeof nav?.vibrate !== "function") return false;
  try { return nav.vibrate(BUZZ[kind] || BUZZ.tap) !== false; } catch { return false; }
}
