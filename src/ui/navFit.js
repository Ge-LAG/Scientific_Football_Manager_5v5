// Palier de la barre de navigation mesuré dans le navigateur (W-062 A3, revue du lot) : le palier de la largeur
// (nav.js) est essayé, puis les suivants, tant que les liens passeraient sous la zone de droite (texte à 115 / 130 %,
// pseudo de 20 caractères, anglais). L'en-tête porte le résultat : data-nav (lg | md | sm | xs | tab), data-navicons,
// data-compact (lus par styles.css). Mesure injectable (tests sous Node).
import { fitNav } from "./nav.js";

/**
 * Mesure de l'en-tête (navigateur) : le contenu de la barre tient-il entre le logo et la zone de droite, et la zone de
 * droite dans l'en-tête ? Seuls les éléments affichés comptent (les liens masqués par le palier ont une largeur nulle).
 */
export function headerFits(header) {
  const nav = header.querySelector(".nav"), right = header.querySelector(".header-right");
  if (!nav || !right) return true;
  const nr = nav.getBoundingClientRect(), rr = right.getBoundingClientRect(), hr = header.getBoundingClientRect();
  let end = nr.left;
  for (const el of nav.children) if (el.offsetWidth > 0) end = Math.max(end, el.getBoundingClientRect().right);
  const padR = parseFloat(getComputedStyle(header).paddingRight) || 0;
  return end <= nr.right + 0.5 && rr.right <= hr.right - padR + 0.5;
}

/** Pose le palier sur l'en-tête (data-nav, data-navicons, data-compact) ; essai après essai jusqu'à ce que tout tienne. */
export function applyNavFit(header, width, fits = headerFits) {
  const set = s => {
    header.setAttribute("data-nav", s.tier);
    header.toggleAttribute("data-navicons", s.icons);
    header.toggleAttribute("data-compact", s.compact);
  };
  const best = fitNav(width, s => { set(s); return s.tier === "tab" || fits(header); });
  set(best);
  return best;
}
