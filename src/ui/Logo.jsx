// Logo Pro Scientific Soccer (SVG en ligne) : variantes « full » (emblème + nom), « compact » (emblème + PSS), « mark ».
// L'animation (grands formats seulement) est une entrée en scène de 7,2 s : le ballon fait un tour, une étincelle
// parcourt deux fois le tir, puis le logo est fixe (aucun coût au repos). Elle est facultative et coupée si le
// système demande de réduire les animations ; la page appelante coupe aussi selon le réglage « Effets réduits ».
// Le niveau de détail suit la taille (size = hauteur en px) : en-tête 40 px = version icône, favicon ≤ 20 px.
import { cloneElement, createElement, useId, useMemo, useSyncExternalStore } from "react";
import { logoNode, treeToReact } from "./logoElement.js";
import "./logo.css";

const RM = "(prefers-reduced-motion: reduce)";
const subscribe = cb => {
  if (typeof matchMedia !== "function") return () => {};
  const m = matchMedia(RM);
  m.addEventListener?.("change", cb);
  return () => m.removeEventListener?.("change", cb);
};
// Lu aussi pour le rendu serveur (tests sous Node, matchMedia simulé) : l'application n'hydrate pas, aucun écart possible.
const reducedNow = () => typeof matchMedia === "function" && matchMedia(RM).matches;

export default function Logo({ variant = "full", size, theme = "dark", animated = false, title, decorative = false, className = "", detail, style }) {
  const idBase = useId();
  const reduced = useSyncExternalStore(subscribe, reducedNow, reducedNow);
  const live = animated && !reduced;
  const node = useMemo(() => logoNode({ variant, size, theme, animated: live, title, decorative, idBase, className, detail }),
    [variant, size, theme, live, title, decorative, idBase, className, detail]);
  const el = treeToReact(createElement, node);
  return style ? cloneElement(el, { style }) : el;
}
