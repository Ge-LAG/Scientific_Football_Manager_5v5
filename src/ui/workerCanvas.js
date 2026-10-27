// Dans un worker, il n'y a pas de document : les rares canevas 2D de l'avatar (étiquettes, décalques —
// three/visual/util.js makeCanvas) deviennent des OffscreenCanvas. Importé AVANT la scène par headshotWorker.js.
// Sans effet sur la page (document existe) ni sans OffscreenCanvas.
if (typeof document === "undefined" && typeof OffscreenCanvas === "function") {
  const createElement = tag => {
    if (String(tag).toLowerCase() !== "canvas") throw new Error(`worker : élément <${tag}> indisponible`);
    return new OffscreenCanvas(1, 1);
  };
  globalThis.document = { createElement, createElementNS: (_ns, tag) => createElement(tag) };
}
