// Accessibilité au clavier (W-062 A1) : logique pure, sans DOM ni React, testée sous Node.
// - rovingTarget : focus itinérant des groupes (sélecteur segmenté, onglets) aux flèches, Début et Fin ;
// - trapTarget : piège du focus d'une fenêtre modale (Tab / Maj+Tab bouclent à l'intérieur).

// éléments que Tab peut atteindre (les boutons d'un groupe à focus itinérant ont tabindex="-1" sauf l'actif)
export const TABBABLE = 'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, summary, [contenteditable="true"], [tabindex]';

const KEYS = {
  horizontal: { next: ["ArrowRight"], prev: ["ArrowLeft"] },
  vertical: { next: ["ArrowDown"], prev: ["ArrowUp"] },
  both: { next: ["ArrowRight", "ArrowDown"], prev: ["ArrowLeft", "ArrowUp"] },
};

// Indice suivant d'un groupe pour une touche, en sautant les options désactivées ; null si la touche ne concerne
// pas le groupe (elle suit alors son cours normal).
export function rovingTarget(key, index, count, { orientation = "horizontal", loop = true, disabled = () => false } = {}) {
  if (!(count > 0)) return null;
  const k = KEYS[orientation] || KEYS.horizontal;
  const ok = i => i >= 0 && i < count && !disabled(i);
  const scan = (from, step) => {
    for (let n = 0, i = from; n < count; n++, i += step) {
      if (loop) i = (i + count) % count; else if (i < 0 || i >= count) return null;
      if (ok(i)) return i;
    }
    return null;
  };
  const cur = Number.isInteger(index) && index >= 0 && index < count ? index : -1;
  if (key === "Home") return scan(0, 1);
  if (key === "End") return scan(count - 1, -1);
  if (k.next.includes(key)) return cur < 0 ? scan(0, 1) : scan(cur + 1, 1);
  if (k.prev.includes(key)) return cur < 0 ? scan(count - 1, -1) : scan(cur - 1, -1);
  return null;
}

// Piège du focus : élément à focaliser quand Tab (ou Maj+Tab) quitterait la fenêtre, sinon null (Tab normal).
// list = éléments atteignables dans l'ordre ; "container" quand il n'y en a aucun (le panneau garde le focus).
export function trapTarget(list, active, shiftKey) {
  if (!list.length) return "container";
  const first = list[0], last = list[list.length - 1];
  const inside = list.includes(active);
  if (shiftKey) return !inside || active === first ? last : null;
  return !inside || active === last ? first : null;
}

// Élément à focaliser à l'ouverture : [autofocus], sinon le premier champ de saisie, sinon le premier élément
// atteignable qui n'est pas le bouton de fermeture, sinon le panneau lui-même.
export function initialTarget(list, { isAutofocus = el => el?.hasAttribute?.("autofocus"), isField = el => /^(INPUT|SELECT|TEXTAREA)$/.test(el?.tagName || ""), isClose = el => el?.hasAttribute?.("data-dialog-close") } = {}) {
  return list.find(isAutofocus) || list.find(isField) || list.find(el => !isClose(el)) || list[0] || "container";
}
