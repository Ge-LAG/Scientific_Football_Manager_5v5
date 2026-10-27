// Navigation à la manette dans l'interface (menu en jeu, fin de match, hubs, réglages, draft / composition) :
// croix ou stick gauche = déplacer le focus (navigation spatiale), A = activer, B = retour (Échap),
// Start = menu (navigation principale hors match), LB / RB = option précédente / suivante du sélecteur segmenté
// qui a le focus, stick droit = défiler. Gauche / droite règlent un curseur qui a le focus (au bout de sa course, la
// croix passe à l'élément voisin) ; une liste déroulante se règle après A (croix = valeur, A ou B = terminé).
// Inactive tant que la manette pilote un joueur (la vue de l'Arène la « réserve ») ou pendant une capture de bouton.
import { useEffect, useRef } from "react";
import { padPressed, isStandardPad, radialDeadzone, resolveBindings, controlsOf } from "../three/controls.js";

// ── Propriétaires de la manette ──
const owners = new Set();
// kind « view » : une vue de match est ouverte (Start lui revient) ; set(true) : la manette pilote le jeu / une capture
export function registerPadOwner(kind = "view") {
  const o = { kind, gameplay: false }; owners.add(o);
  return { set(g) { o.gameplay = !!g; }, release() { owners.delete(o); } };
}
export const padNavIdle = () => [...owners].some(o => o.gameplay);
export const matchViewOpen = () => [...owners].some(o => o.kind === "view");

const B = { A: 0, B: 1, LB: 4, RB: 5, START: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

// Automate pur : instantanés de la manette → actions d'interface (fronts, répétition des directions, défilement).
// Garde contre la dérive : un stick ne compte qu'après être passé par le repos ; le défilement (stick droit) applique
// la zone morte du joueur et ne démarre qu'à une vraie poussée (au-delà de la moitié de la course), puis suit le
// stick jusqu'à son retour dans la zone morte.
export function createPadNavState({ repeatDelay = 0.38, repeatEvery = 0.11, threshold = 0.6, engage = 0.5, scrollSpeed = 1100 } = {}) {
  let prev = null, dir = null, nextAt = 0, lastT = null, lRest = false, rRest = false, scrolling = false;
  return {
    reset() { prev = null; dir = null; lastT = null; lRest = false; rRest = false; scrolling = false; },
    step(pad, t, { deadzone = 0.2 } = {}) {
      const n = Math.max(17, pad?.buttons?.length || 0);
      const pressed = Array.from({ length: n }, (_, i) => padPressed(pad?.buttons?.[i]));
      const dt = lastT == null ? 0 : Math.min(0.1, Math.max(0, t - lastT)); lastT = t;
      const ax = pad?.axes || []; const lx = +ax[0] || 0, ly = +ax[1] || 0;
      const R = radialDeadzone(+ax[2] || 0, +ax[3] || 0, deadzone);
      if (Math.hypot(lx, ly) < threshold / 2) lRest = true;
      if (R.m === 0) { rRest = true; scrolling = false; }
      if (!prev) { prev = pressed; dir = null; return []; } // reprise : ce qui est déjà enfoncé ne compte pas
      const rise = i => pressed[i] && !prev[i];
      const out = [];
      let d = pressed[B.UP] ? "up" : pressed[B.DOWN] ? "down" : pressed[B.LEFT] ? "left" : pressed[B.RIGHT] ? "right" : null;
      if (!d && lRest && Math.max(Math.abs(lx), Math.abs(ly)) > threshold) d = Math.abs(lx) > Math.abs(ly) ? (lx > 0 ? "right" : "left") : (ly > 0 ? "down" : "up");
      if (d && d !== dir) { out.push({ type: "move", dir: d }); nextAt = t + repeatDelay; }
      else if (d && t >= nextAt) { out.push({ type: "move", dir: d }); nextAt = t + repeatEvery; }
      dir = d;
      if (rise(B.A)) out.push({ type: "activate" });
      if (rise(B.B)) out.push({ type: "back" });
      if (rise(B.START)) out.push({ type: "menu" });
      if (rise(B.LB)) out.push({ type: "tab", delta: -1 });
      if (rise(B.RB)) out.push({ type: "tab", delta: 1 });
      if (!scrolling && rRest && R.raw > engage) scrolling = true;
      if (scrolling && dt > 0 && R.y) { const dy = Math.round(R.y * scrollSpeed * dt); if (dy) out.push({ type: "scroll", dy }); }
      prev = pressed;
      return out;
    },
  };
}

// Navigation spatiale : meilleur candidat dans la direction (rectangles { x, y, w, h }).
// Distance de bord à bord dans la direction, écart latéral nul quand les deux éléments se recouvrent
// (depuis un élément large, ↓ va à la case juste en dessous même si elle est à gauche, pas à un bouton plus bas mais centré).
export function pickInDirection(from, cands, dir) {
  const cx = r => r.x + r.w / 2, cy = r => r.y + r.h / 2;
  const horiz = dir === "left" || dir === "right";
  const gap = (a0, a1, b0, b1) => Math.max(0, b0 - a1, a0 - b1); // écart entre deux intervalles (0 s'ils se recouvrent)
  const pass = strict => {
    let best = null, bestScore = Infinity;
    for (const c of cands) {
      const r = c.rect; const dx = cx(r) - cx(from), dy = cy(r) - cy(from);
      const main = dir === "right" ? dx : dir === "left" ? -dx : dir === "down" ? dy : -dy;
      if (main <= 1) continue;
      const edge = dir === "right" ? r.x - (from.x + from.w) : dir === "left" ? from.x - (r.x + r.w) : dir === "down" ? r.y - (from.y + from.h) : from.y - (r.y + r.h);
      if (strict && edge < -2) continue; // entièrement au-delà du bord de départ
      const side = horiz ? gap(from.y, from.y + from.h, r.y, r.y + r.h) : gap(from.x, from.x + from.w, r.x, r.x + r.w);
      const score = Math.max(0, edge) + side * 2.2 + (horiz ? Math.abs(dy) : Math.abs(dx)) * 0.05;
      if (score < bestScore) { bestScore = score; best = c; }
    }
    return best;
  };
  return pass(true) || pass(false);
}

// ── Historique : profondeur de navigation dans l'application ──
// Chaque entrée d'historique créée par l'application porte sa profondeur (history.state.llDepth) : B ne revient en
// arrière que dans l'application ; arrivé par un lien direct (Discord…), B mène à l'accueil au lieu de quitter le site.
export const historyDepth = win => { const d = win?.history?.state?.llDepth; return Number.isInteger(d) && d > 0 ? d : 0; };
export function trackHistoryDepth(win = globalThis.window) {
  const h = win?.history; if (!h?.replaceState) return () => {};
  const stamp = d => { try { const s = h.state; h.replaceState({ ...(s && typeof s === "object" ? s : {}), llDepth: d }, ""); } catch { /* historique indisponible */ } };
  let depth = Number.isInteger(h.state?.llDepth) ? h.state.llDepth : (stamp(0), 0);
  const onHash = () => { const d = h.state?.llDepth; if (Number.isInteger(d)) depth = d; else stamp(++depth); };
  win.addEventListener("hashchange", onHash);
  return () => win.removeEventListener("hashchange", onHash);
}

// ── Exécution dans le DOM ──
const FOCUSABLE = 'button, [href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"]), [role="button"]';
const rectOf = el => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
const visible = el => { if (!el.getClientRects?.().length) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
function scopeRoot(doc) {
  const layers = [...doc.querySelectorAll('[role="dialog"][aria-modal="true"], .hud-menu')].filter(visible);
  return layers[layers.length - 1] || doc.body;
}
const focusables = root => [...root.querySelectorAll(FOCUSABLE)].filter(el => !el.disabled && el.tagName !== "CANVAS" && !el.closest('[aria-hidden="true"], [inert]') && visible(el));
function focusEl(doc, el) {
  if (!el) return false;
  doc.documentElement.setAttribute("data-padnav", "1"); // anneau de focus visible (styles.css)
  try { el.focus({ preventScroll: true, focusVisible: true }); } catch { el.focus?.(); }
  el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  return doc.activeElement === el;
}
// premier focus : élément marqué autofocus, sinon action principale, sinon premier élément du contenu (avant l'en-tête)
const initialFocus = (root, list) => {
  const auto = root.querySelector("[autofocus]:not([disabled])"); if (auto && list.includes(auto)) return auto;
  const main = root.querySelector?.("main"); const inMain = main ? list.filter(el => main.contains(el)) : [];
  return inMain.find(el => el.classList?.contains("primary")) || list.find(el => el.classList?.contains("primary")) || inMain[0] || list[0];
};
// valeur d'un contrôle React (curseur, liste) : setter natif puis événements input / change
function setValue(el, v) {
  const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value");
  if (desc?.set) desc.set.call(el, v); else el.value = v;
  el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
}
// curseur qui a le focus : gauche / droite d'un cran ; au bout de sa course, faux (la croix passe au voisin)
function adjust(el, dir) {
  if (dir !== "left" && dir !== "right") return false;
  if (el.tagName !== "INPUT" || el.type !== "range") return false;
  const d = dir === "right" ? 1 : -1;
  const step = +el.step || 1, min = el.min === "" ? 0 : +el.min, max = el.max === "" ? 100 : +el.max;
  const dec = (String(el.step).split(".")[1] || "").length;
  const v = Math.min(max, Math.max(min, +el.value + d * step)).toFixed(dec);
  if (+v === +el.value) return false;
  setValue(el, v);
  return true;
}
// liste déroulante en cours de réglage (après A) : la croix change la valeur, sans boucler
let editing = null;
function setEditing(doc, el) {
  if (editing && editing !== el) editing.removeAttribute?.("data-padnav-editing");
  editing = el || null;
  if (editing) { doc.documentElement.setAttribute("data-padnav", "1"); editing.setAttribute("data-padnav-editing", "1"); }
}
function stepSelect(el, dir) {
  const d = dir === "down" || dir === "right" ? 1 : -1;
  const i = Math.min(el.options.length - 1, Math.max(0, el.selectedIndex + d));
  if (i !== el.selectedIndex) setValue(el, el.options[i].value);
}
// LB / RB : seulement le sélecteur segmenté (ou la barre d'onglets) qui a le focus — jamais un réglage ailleurs
// dans la page (langue de l'interface, caméra du menu en jeu…)
function switchTab(doc, root, delta) {
  const active = doc.activeElement;
  const seg = active && active !== doc.body && root.contains(active) ? active.closest?.('.seg, [role="tablist"]') : null;
  if (!seg) return false;
  const opts = [...seg.querySelectorAll('button, [role="tab"], [role="radio"]')].filter(b => !b.disabled && visible(b));
  const i = opts.findIndex(b => b.classList.contains("on") || b.getAttribute("aria-checked") === "true" || b.getAttribute("aria-selected") === "true");
  const j = Math.max(0, Math.min(opts.length - 1, i < 0 ? 0 : i + delta));
  if (!opts[j] || j === i) return false;
  opts[j].click();
  focusEl(doc, opts[j]);
  return true;
}
function goBack(doc, win, root) {
  const target = doc.activeElement || doc.body;
  const esc = type => { const e = new KeyboardEvent(type, { key: "Escape", code: "Escape", bubbles: true, cancelable: true }); e.padNav = true; target.dispatchEvent(e); return e; };
  const ev = esc("keydown"); esc("keyup"); // fenêtres modales, menu en jeu
  if (root !== doc.body) { const b = root.querySelector("[data-pad-back]"); if (b && visible(b)) b.click(); return; } // fin de match : « Retour au menu »
  const hash = (win.location.hash || "").replace(/^#/, "") || "/";
  if (ev.defaultPrevented || hash === "/" || /\/play\b/.test(hash)) return; // jamais de sortie accidentelle d'un match
  if (historyDepth(win) > 0) win.history.back(); else win.location.hash = "/"; // jamais vers un autre site
}

export function applyPadAction(a, { doc = globalThis.document, win = globalThis.window } = {}) {
  if (a.type === "scroll") { win.scrollBy?.(0, a.dy); return "scroll"; } // sans parcourir la page (jusqu'à 60 fois par seconde)
  // Start : page active de la navigation visible (barre de l'en-tête ou barre d'onglets du téléphone), sinon sa première page
  if (a.type === "menu") { setEditing(doc, null); const n = [...doc.querySelectorAll('.nav [aria-current="page"], .tabbar [aria-current="page"], .nav a, .tabbar a, .nav button')].find(visible); return n && focusEl(doc, n) ? "focus" : null; }
  const root = scopeRoot(doc); const list = focusables(root);
  const active = doc.activeElement && doc.activeElement !== doc.body && root.contains(doc.activeElement) && list.includes(doc.activeElement) ? doc.activeElement : null;
  if (editing && editing !== active) setEditing(doc, null);
  switch (a.type) {
    case "move": {
      if (active && editing === active) { stepSelect(active, a.dir); return "adjust"; }
      if (active && adjust(active, a.dir)) return "adjust";
      if (!active) return focusEl(doc, initialFocus(root, list)) ? "focus" : null;
      const from = rectOf(active);
      const next = pickInDirection(from, list.filter(el => el !== active).map(el => ({ el, rect: rectOf(el) })), a.dir);
      return next && focusEl(doc, next.el) ? "focus" : null;
    }
    case "activate":
      if (!active) return focusEl(doc, initialFocus(root, list)) ? "focus" : null;
      doc.documentElement.setAttribute("data-padnav", "1");
      if (active.tagName === "SELECT") { setEditing(doc, editing === active ? null : active); return editing ? "edit" : "done"; }
      active.click(); return "click";
    case "back":
      if (editing) { setEditing(doc, null); return "done"; }
      goBack(doc, win, root); return "back";
    case "tab": return switchTab(doc, root, a.delta) ? "tab" : null;
  }
  return null;
}

// Crochet d'application : sonde la manette (requestAnimationFrame) tant qu'une manette standard est branchée.
// settings : réglages du joueur (zone morte des sticks).
export function usePadNavigation(settings) {
  const deadzone = useRef(0.2);
  deadzone.current = resolveBindings(controlsOf(settings)).deadzone;
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.getGamepads) return undefined;
    const state = createPadNavState(); let raf = 0, lastKey = null;
    const pads = () => { try { return [...navigator.getGamepads()].filter(isStandardPad); } catch { return []; } };
    const loop = now => {
      raf = 0;
      const list = pads(); if (!list.length) { state.reset(); return; }
      const pad = list.reduce((x, y) => ((+y.timestamp || 0) > (+x.timestamp || 0) ? y : x));
      const key = pad.id + "#" + pad.index; if (key !== lastKey) { lastKey = key; state.reset(); }
      if (padNavIdle() || document.hidden) state.reset();
      else for (const a of state.step(pad, now / 1000, { deadzone: deadzone.current })) { if (a.type === "menu" && matchViewOpen()) continue; try { applyPadAction(a); } catch { /* élément retiré entre-temps */ } }
      raf = requestAnimationFrame(loop);
    };
    const start = () => { if (!raf) raf = requestAnimationFrame(loop); };
    // retour à la souris / au clavier : plus d'anneau de focus forcé
    const human = e => { if (!e.padNav) document.documentElement.removeAttribute("data-padnav"); };
    const untrack = trackHistoryDepth(window);
    window.addEventListener("gamepadconnected", start); window.addEventListener("pointerdown", human); window.addEventListener("keydown", human);
    start();
    return () => { cancelAnimationFrame(raf); raf = 0; untrack(); window.removeEventListener("gamepadconnected", start); window.removeEventListener("pointerdown", human); window.removeEventListener("keydown", human); };
  }, []);
}
