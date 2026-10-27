// Préférences d'accessibilité visuelle (W-045), enregistrées dans ll.settings avec les autres réglages :
//  - textScale : taille du texte de l'interface, 1 | 1.15 | 1.3 (100 / 115 / 130 %). Toute l'interface est en rem :
//    la variable --text-scale de <html> change la taille de base (html { font-size: calc(100% * var(--text-scale)) }).
//  - colorBlind : couleurs d'équipe adaptées au daltonisme (couleur de secours + motifs), désactivé par défaut.
// Valeurs absentes ou inconnues = réglages par défaut, sans aucun effet sur le rendu.
import { useLayoutEffect } from "react";

export const TEXT_SCALES = Object.freeze([1, 1.15, 1.3]);
export const textScaleOf = settings => { const v = Number(settings?.textScale); return TEXT_SCALES.includes(v) ? v : 1; };
export const colorBlindOn = settings => settings?.colorBlind === true;

/** Applique la taille du texte à la racine du document (aucune propriété posée à 100 %). */
export function applyTextScale(root, scale) {
  if (!root?.style) return;
  if (scale === 1) root.style.removeProperty("--text-scale");
  else root.style.setProperty("--text-scale", String(scale));
  root.classList?.toggle("text-scaled", scale !== 1);
}

// avant la peinture : pas de saut de mise en page au démarrage ni au changement de réglage
export function useTextScale(settings) {
  const scale = textScaleOf(settings);
  useLayoutEffect(() => { applyTextScale(globalThis.document?.documentElement, scale); }, [scale]);
}
