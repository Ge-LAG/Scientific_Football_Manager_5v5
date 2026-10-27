// Sons d'interface (W-062 A11) branchés une seule fois pour toute l'application : un écouteur délégué sur le document
// choisit le son d'après l'élément activé (clic, clavier, manette : tous passent par l'événement click) et le joue par
// le moteur audio unique (uiSound de src/audio/lazy.js : rien d'audio dans le paquet initial, le moteur se charge à la
// demande). Sourdine, volumes (bus « ui ») et mode audio réduit (pas de survol) sont appliqués par le moteur.
//
//   click   bouton ou lien ordinaire          toggle  case, interrupteur, option d'un sélecteur, onglet, menu déroulant
//   confirm bouton principal (accentué) ou envoi d'un formulaire    back  fermer, quitter, retour (data-pad-back)
//   hover   survol à la souris d'un appel principal ou d'une carte cliquable    error  notification d'erreur
// Rien pendant le jeu : HUD de l'Arène (sauf menu de pause et écran de fin) et commandes tactiles. data-sound="…" sur un
// élément (ou un parent) impose un son ; data-sound="none" le coupe.
import { useEffect } from "react";
import { uiSound } from "../audio/lazy.js";

export const UI_SOUND_KINDS = Object.freeze(["click", "hover", "confirm", "back", "toggle", "error"]);
const ACCENTS = ["primary", "cyan", "lime", "magenta", "gold"];
const BACK_ICONS = ["icon-close", "icon-arrow-left", "icon-logout"];
const HOVER_GAP_MS = 70;

const attr = (el, a) => (typeof el?.getAttribute === "function" ? el.getAttribute(a) : null);
const hasClass = (el, c) => !!el?.classList?.contains?.(c);
const tag = el => String(el?.tagName || "").toLowerCase();
function interactive(el) {
  const t = tag(el), role = attr(el, "role");
  if (t === "button" || t === "select" || t === "summary") return true;
  if (t === "a" && attr(el, "href") != null) return true;
  if (t === "input") return ["checkbox", "radio", "submit", "button", "range"].includes(String(el.type || attr(el, "type") || "").toLowerCase());
  return ["button", "tab", "radio", "switch", "menuitem", "checkbox", "option", "link"].includes(role);
}
function hasDescendantClass(el, classes) {
  if (typeof el?.querySelector !== "function") return false;
  try { return !!el.querySelector(classes.map(c => "." + c).join(",")); } catch { return false; }
}

/**
 * Son à jouer pour un événement d'interface.
 * @param {Element} target élément visé par l'événement
 * @param {"click"|"change"|"hover"} type
 * @returns {string|null} un des UI_SOUND_KINDS, ou null (aucun son)
 */
export function uiSoundFor(target, type = "click") {
  let host = null, forced = null;
  for (let el = target, d = 0; el && d < 12; el = el.parentElement, d++) {
    const ds = attr(el, "data-sound"); if (ds != null && forced == null) forced = ds;
    if (hasClass(el, "touch-ui")) return null;                                   // commandes tactiles : c'est du jeu
    if (hasClass(el, "hud-menu")) break;                                         // menu de pause / écran de fin : interface
    if (hasClass(el, "hud")) return null;                                        // HUD du match
    if (!host && interactive(el)) host = el;
  }
  if (forced === "none") return null;
  if (!host) return null;
  if (forced && UI_SOUND_KINDS.includes(forced)) return type === "hover" && forced !== "hover" ? null : forced;
  const t = tag(host), role = attr(host, "role"), inputType = String(host.type || attr(host, "type") || "").toLowerCase();
  if (host.disabled || attr(host, "aria-disabled") === "true") return null;
  if (type === "hover") {
    const accent = hasClass(host, "btn") && ACCENTS.some(c => hasClass(host, c));
    return accent || hasClass(host, "card") || hasClass(host, "sc-hit") ? "hover" : null;
  }
  if (type === "change") return t === "select" || inputType === "range" ? "toggle" : null;
  if (t === "select" || inputType === "range") return null;                      // son au changement de valeur
  if (t === "input" && (inputType === "checkbox" || inputType === "radio")) return "toggle";
  if (["tab", "radio", "switch", "checkbox", "option"].includes(role) || attr(host, "aria-pressed") != null || attr(host, "aria-expanded") != null) return "toggle";
  if (attr(host, "data-pad-back") != null || attr(host, "data-dialog-close") != null || hasDescendantClass(host, BACK_ICONS)) return "back";
  if (inputType === "submit" || (t === "button" && inputType === "submit" && host.form)) return "confirm";
  if (hasClass(host, "btn") && ACCENTS.some(c => hasClass(host, c))) return "confirm";
  return "click";
}

/** Son d'erreur pour une notification dont la teinte signale une erreur (corail). */
export const toastSound = tone => (/coral|danger|error/.test(String(tone || "")) ? "error" : null);
export function playToastSound(tone, play = uiSound) { const k = toastSound(tone); if (k) play(k); return k; }

/**
 * Branche les sons d'interface sur un document (une seule fois, à la racine de l'application).
 * @param {Document} doc
 * @param {(kind: string) => any} [play] lecture (par défaut : moteur audio unique, chargé à la demande)
 * @param {() => number} [now]
 * @returns {() => void} débranchement
 */
export function attachUiSounds(doc, play = uiSound, now = () => Date.now()) {
  if (!doc?.addEventListener) return () => {};
  let lastHover = null, hoverAt = -Infinity;
  const onClick = e => { const k = uiSoundFor(e.target, "click"); if (k) play(k); };
  const onChange = e => { const k = uiSoundFor(e.target, "change"); if (k) play(k); };
  const onOver = e => {
    if (e.pointerType && e.pointerType !== "mouse") return;                   // pas de « survol » au doigt
    const k = uiSoundFor(e.target, "hover");
    let host = e.target; while (host && host.parentElement && !interactive(host)) host = host.parentElement;
    if (!k) { lastHover = null; return; }
    if (host === lastHover) return;                                            // même élément : un seul son
    lastHover = host;
    const t = now(); if (t - hoverAt < HOVER_GAP_MS) return; hoverAt = t;
    play(k);
  };
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("change", onChange, true);
  doc.addEventListener("pointerover", onOver, true);
  return () => { doc.removeEventListener("click", onClick, true); doc.removeEventListener("change", onChange, true); doc.removeEventListener("pointerover", onOver, true); };
}

export function useUiSounds() {
  useEffect(() => attachUiSounds(globalThis.document), []);
}
