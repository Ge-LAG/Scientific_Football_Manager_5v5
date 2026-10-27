// Miroir accessible des bulles de parole (W-059 A3, intégration vague 2 : I2). Une bulle dessinée dans la vue 3D (ou
// sur le terrain 2D du Manager) n'existe pas pour un lecteur d'écran : chaque réplique est aussi écrite dans une
// région « journal » (role="log", aria-live="polite") visuellement masquée, placée dans le conteneur de la vue.
// « Marie Curie : « Ici ! » » (FR) / « Marie Curie: “Here!” » (EN), libellés fournis par l'appelant (i18n).
//
// Module LÉGER (aucun import) : utilisé par arenaView.js et par le terrain 2D du Manager (paquet initial).
//
//   const mirror = createBubbleMirror(container, { label: t("comm.bubbles") });
//   mirror.show(t("comm.bubble", { name, text })) ; mirror.setLabel(…) ; mirror.dispose()

export const MIRROR_MAX = 4; // dernières répliques gardées dans le journal

// masqué à l'écran, lu par les lecteurs d'écran (technique « visually hidden »)
const HIDDEN = "position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;";

/**
 * @param {Element|null} container parent du journal (conteneur de la vue)
 * @param {{label?:string, max?:number, doc?:Document}} [o]
 */
export function createBubbleMirror(container, { label = "", max = MIRROR_MAX, doc = typeof document !== "undefined" ? document : null } = {}) {
  const lines = [];
  let el = null;
  if (container && doc && typeof doc.createElement === "function") {
    try {
      el = doc.createElement("div");
      el.setAttribute("role", "log");
      el.setAttribute("aria-live", "polite");
      el.setAttribute("aria-relevant", "additions");
      el.setAttribute("aria-atomic", "false");
      if (label) el.setAttribute("aria-label", label);
      el.className = "bubble-mirror";
      el.setAttribute("style", HIDDEN);
      container.appendChild(el);
    } catch { el = null; }
  }
  return {
    /** Ajoute une ligne (texte déjà formaté) ; les plus anciennes au-delà de max sont retirées. */
    show(line) {
      const s = String(line ?? "").trim();
      if (!s) return false;
      lines.push(s); while (lines.length > max) lines.shift();
      if (el) {
        try {
          const p = doc.createElement("p");
          p.textContent = s;
          el.appendChild(p);
          while (el.childNodes.length > max) el.removeChild(el.firstChild);
        } catch { /* rien */ }
      }
      return true;
    },
    setLabel(l) { if (el && l) { try { el.setAttribute("aria-label", l); } catch { /* rien */ } } },
    get lines() { return lines.slice(); },
    get element() { return el; },
    dispose() {
      lines.length = 0;
      if (el) { try { el.remove ? el.remove() : el.parentNode?.removeChild(el); } catch { /* rien */ } el = null; }
    },
  };
}
