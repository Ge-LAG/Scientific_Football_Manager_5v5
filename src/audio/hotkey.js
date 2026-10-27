// Raccourci « couper le son » en match (module pur). C'est une action des commandes (`mute`, controls.js) : affichée
// dans l'aide et réaffectable comme les autres ; le moteur audio (engine.js) lit la liaison et lui cède le pas.
// - Par défaut (action jamais réaffectée), la touche est reconnue par le CARACTÈRE produit (« m ») : c'est la touche M
//   de toutes les dispositions (AZERTY, QWERTY, QWERTZ), même si la disposition détectée est fausse.
//   (Liste enregistrée égale à la touche par défaut de la disposition = non réaffectée ; réaffecter une AUTRE action
//   n'enregistre pas « couper le son » : controls.js keysWith / muteRemapped.)
// - Réaffectée, elle est reconnue par sa position physique (KeyboardEvent.code), comme toutes les commandes du jeu ;
//   une liste vide = aucun raccourci.
// Ignorée dans un champ de saisie, en répétition, avec Ctrl / Alt / Méta, et quand la touche physique est aussi
// affectée à une action du jeu (l'action garde la priorité ; le conflit est signalé dans les réglages des commandes).
import { resolveBindings, muteRemapped } from "../three/controls.js";

export const MUTE_KEY_LABEL = "M";

const EDITABLE = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const DEFAULT_BINDING = Object.freeze({ custom: false, codes: Object.freeze(["KeyM"]), others: new Set() });

// Liaison effective du raccourci d'après les commandes du joueur (controlsOf(settings)) :
// { custom, codes (positions physiques affichées / reconnues), others (touches affectées à une autre action) }
export function muteBinding(controls = null) {
  try {
    const b = resolveBindings(controls || {});
    const others = new Set();
    for (const [code, acts] of b.keyToActions) if (acts.some(a => a !== "mute")) others.add(code);
    // réaffectée = liste propre à l'action, différente de la touche par défaut de la disposition (muteRemapped)
    return { custom: muteRemapped(controls), codes: [...(b.keys.mute || [])], others };
  } catch { return DEFAULT_BINDING; }
}

export function isMuteHotkey(e, binding = null) {
  if (!e || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return false;
  const tg = e.target;
  if (tg && (EDITABLE.has(tg.tagName) || tg.isContentEditable)) return false;
  const m = binding && Array.isArray(binding.codes) ? binding : DEFAULT_BINDING;
  const code = typeof e.code === "string" ? e.code : "";
  let hit;
  if (m.custom) hit = !!code && m.codes.includes(code);
  else { const key = typeof e.key === "string" ? e.key : ""; hit = key && key !== "Unidentified" ? key.toLowerCase() === "m" : code === "KeyM"; }
  if (!hit) return false;
  if (code && m.others && typeof m.others.has === "function" && m.others.has(code)) return false;
  return true;
}

// Texte du raccourci (réglages, menu pause) : libellé des touches dans la disposition affichée (labelOf : code →
// libellé gravé, cf. controls.js codeLabel), lié ou non, actif ou cédé à une action du jeu.
export function muteKeyInfo(binding = null, labelOf = null) {
  const m = binding && Array.isArray(binding.codes) ? binding : DEFAULT_BINDING;
  const lab = c => { try { return String(labelOf ? labelOf(c) : c === "KeyM" || c === "Semicolon" ? "M" : c); } catch { return ""; } };
  const has = c => !!(m.others && typeof m.others.has === "function" && m.others.has(c));
  const codes = m.codes.filter(c => typeof c === "string" && c);
  // par défaut : la touche M (libellé « M » quelle que soit la position physique déduite de la disposition)
  const label = m.custom ? codes.map(lab).filter(Boolean).join(" / ") : (s => (s && s.toLowerCase() === "m" ? s.toUpperCase() : MUTE_KEY_LABEL))(lab(codes[0] || "KeyM"));
  const bound = !m.custom || codes.length > 0;
  const active = bound && (m.custom ? codes.some(c => !has(c)) : !has(codes[0] || "KeyM"));
  return { codes, code: codes[0] || null, label: label || (bound ? MUTE_KEY_LABEL : ""), bound, active, custom: !!m.custom };
}
