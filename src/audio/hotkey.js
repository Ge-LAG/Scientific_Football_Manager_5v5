// Raccourci « couper le son » en match (module pur). La touche est reconnue par le caractère produit (« m »),
// donc c'est la touche M de toutes les dispositions (AZERTY, QWERTY, QWERTZ) ; elle est ignorée dans un champ
// de saisie, en répétition, avec Ctrl/Alt/Méta, et quand la touche physique est affectée à une action du jeu
// (réaffectation du joueur : l'action garde la priorité).

export const MUTE_KEY_LABEL = "M";
// positions physiques possibles de la touche « m » (QWERTY / QWERTZ : KeyM ; AZERTY : Semicolon)
export const MUTE_KEY_CODES = Object.freeze(["KeyM", "Semicolon"]);

const EDITABLE = new Set(["INPUT", "TEXTAREA", "SELECT"]);

// Texte du raccourci, d'après les réglages de commandes réels : la touche physique qui produit « m » dans la
// disposition affichée (labelOf : code → libellé gravé, cf. controls.js codeLabel) et son état — inactif si cette
// touche est affectée à une action du jeu (elle garde alors la priorité, cf. isMuteHotkey).
export function muteKeyInfo(boundCodes = null, labelOf = null) {
  const lab = c => { try { return String(labelOf ? labelOf(c) : c === "KeyM" ? "M" : c); } catch { return ""; } };
  const code = MUTE_KEY_CODES.find(c => lab(c).toLowerCase() === "m") || "KeyM";
  const label = lab(code) || MUTE_KEY_LABEL;
  return { code, label: label.toLowerCase() === "m" ? label.toUpperCase() : MUTE_KEY_LABEL, active: !(boundCodes && typeof boundCodes.has === "function" && boundCodes.has(code)) };
}

export function isMuteHotkey(e, boundCodes = null) {
  if (!e || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return false;
  const tg = e.target;
  if (tg && (EDITABLE.has(tg.tagName) || tg.isContentEditable)) return false;
  const key = typeof e.key === "string" ? e.key : "";
  const hit = key && key !== "Unidentified" ? key.toLowerCase() === "m" : e.code === "KeyM";
  if (!hit) return false;
  if (boundCodes && typeof e.code === "string" && boundCodes.has(e.code)) return false;
  return true;
}
