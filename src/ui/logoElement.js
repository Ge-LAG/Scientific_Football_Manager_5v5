// Logo en ligne : construction de l'arbre SVG (brandArt.js) et conversion en éléments React, sans JSX
// (testable sous Node avec react-dom/server). Logo.jsx n'ajoute que les hooks (identifiant unique, mouvement réduit).
import { logoTree, detailFor, LAYOUT, SMALL_LOCKUP_PX } from "./brandArt.js";

const camel = k => k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

/** Arbre neutre → élément React (attributs SVG en camelCase, class → className). */
export function treeToReact(createElement, node) {
  if (typeof node === "string") return node;
  const props = {};
  for (const [k, v] of Object.entries(node.a)) props[k === "class" ? "className" : /^(aria|data)-/.test(k) ? k : camel(k)] = v;
  return createElement(node.t, props, ...node.c.map(c => treeToReact(createElement, c)));
}

/**
 * Arbre du logo prêt pour un affichage en ligne (niveau de détail figé, aucune feuille de style dans le SVG).
 * variant : "full" | "compact" | "mark" ; size : hauteur en px (facultatif : taille par CSS, détail complet) ;
 * theme : "dark" | "light" ; animated : ballon qui tourne et étincelle le long du tir (grands formats seulement) ;
 * idBase : suffixe unique des identifiants SVG (plusieurs logos dans la même page).
 * Logo complet affiché à SMALL_LOCKUP_PX (48 px) ou moins (en-tête) : version des petites tailles, « PRO » agrandi.
 */
export function logoNode({ variant = "full", size, theme = "dark", animated = false, title, decorative = false, idBase = "", className = "", detail } = {}) {
  const v = variant === "mark" || variant === "compact" ? variant : "full";
  const d = detail || detailFor(v, size);
  const prefix = `pss${String(idBase).replace(/[^A-Za-z0-9]/g, "")}${v[0]}-`;
  const live = !!animated && (d === "full" || d === "lite");
  const small = v === "full" && size > 0 && size <= SMALL_LOCKUP_PX;
  const tree = logoTree(v, { prefix, theme, detail: d, animated: live, decorative, small, ...(title ? { title } : {}) });
  tree.a.class = ["pss-logo", `pss-logo--${v}`, live ? "pss-anim" : "", className].filter(Boolean).join(" ");
  if (size > 0) {
    const W = v === "mark" ? 128 : LAYOUT[small ? "fullSmall" : v].W;
    tree.a.height = Math.round(size);
    tree.a.width = Math.round((size * W) / 128);
  }
  return tree;
}
