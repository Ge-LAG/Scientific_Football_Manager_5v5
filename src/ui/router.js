// Routeur minimal par ancre (#/chemin) : liens partageables, rechargement sûr (W-062 A3).
// Changement de page : transition « fondu glissé » par la View Transitions API quand elle existe (sinon l'entrée
// « rise » de .page sert de repli), coupée avec les effets réduits ; défilement remis en haut sauf à l'intérieur
// d'une même page (onglets du vestiaire, fiche précédente / suivante : A7, saut de défilement).
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { resetScrollOn, transitionKind } from "./nav.js";

// 100 ms (A12, était 150) : un vrai GPU capture l'ancienne page en 1 à 3 images ; une machine lente (rendu logiciel)
// affiche la nouvelle page sans attendre — la tâche longue de la capture ne repousse plus l'affichage au-delà de 400 ms
export const VT_GUARD_MS = 100;
const readHash = () => (typeof location === "undefined" ? "/" : location.hash.replace(/^#/, "") || "/");

/**
 * Un changement de chemin : render(next) affiche la page (synchrone), scrollTop() remonte en haut.
 * Avec transition : l'affichage se fait dans le rappel de document.startViewTransition ; si le navigateur n'a pas
 * capturé l'ancienne page en VT_GUARD_MS (machine lente, rendu logiciel), la page s'affiche quand même et la
 * transition est abandonnée — la navigation n'attend jamais. Retourne "page" ou "none".
 */
export function changeRoute(prev, next, { doc, render, scrollTop, reduced = false, schedule = setTimeout, cancel = clearTimeout }) {
  let applied = false;
  const apply = () => { if (applied) return; applied = true; render(next); if (resetScrollOn(prev, next)) scrollTop(); };
  const supported = typeof doc?.startViewTransition === "function";
  if (transitionKind(prev, next, { reduced, supported }) !== "page") { apply(); return "none"; }
  const root = doc.documentElement;
  root.classList.add("vt-page"); // .page n'a plus d'animation d'entrée propre : la transition s'en charge
  let guard = 0, timer = 0;
  const done = () => { cancel(timer); cancel(guard); root.classList.remove("vt-page"); };
  try {
    const vt = doc.startViewTransition(apply);
    vt.finished.then(done, done);
    vt.ready?.catch?.(() => {}); // transition abandonnée (garde-fou, navigation rapide) : rejet attendu, pas une erreur
    vt.updateCallbackDone?.catch?.(() => {});
    guard = schedule(() => { if (!applied) { apply(); try { vt.skipTransition(); } catch { /* déjà terminée */ } } }, VT_GUARD_MS);
    timer = schedule(done, 1500); // filet : jamais de classe restée en place (image figée, onglet masqué)
  } catch { done(); apply(); }
  return "page";
}

export function useHashRoute({ reduced = false } = {}) {
  const [path, setPath] = useState(readHash);
  const cur = useRef(path);
  const red = useRef(reduced); red.current = reduced;
  useEffect(() => {
    const onHash = () => {
      const next = readHash(), prev = cur.current;
      if (next === prev) return;
      cur.current = next;
      changeRoute(prev, next, { doc: document, render: p => flushSync(() => setPath(p)), scrollTop: () => window.scrollTo(0, 0), reduced: red.current });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const navigate = useCallback(p => { if (readHash() !== p) location.hash = p; }, []);
  return [path, navigate];
}
