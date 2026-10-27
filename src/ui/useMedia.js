// Requête média suivie par React (matchMedia) : vrai / faux, mis à jour quand la fenêtre change. Sans matchMedia (rendu
// sous Node, vieux navigateur) : `fallback`.
import { useSyncExternalStore } from "react";

export function useMedia(query, fallback = false) {
  const mql = () => (typeof matchMedia === "function" ? matchMedia(query) : null);
  return useSyncExternalStore(
    cb => { const m = mql(); if (!m?.addEventListener) return () => {}; m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => { const m = mql(); return m ? !!m.matches : fallback; },
    () => fallback,
  );
}

// même borne que la barre d'onglets du téléphone (nav.js NAV_BREAKPOINTS.tabbar, styles.css)
export const PHONE_QUERY = "(max-width: 680px)";
