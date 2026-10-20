// W-057 A4 (B6, B14) : changement de niveau sans recompilation (lumières et ombres constantes), point de penalty.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { FIELD, PEN_D } from "../shared/action/sim.js";

const any = () => new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : k === "width" || k === "height" || k === "length" ? 0 : any()), apply: () => any(), set: () => true });
let createStadium, PITCH_SPOTS;
before(async () => {
  globalThis.document ??= { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => any() }) };
  ({ createStadium, PITCH_SPOTS } = await import("../src/three/visual/stadium.js"));
});

// signature des lumières telle que la voient les programmes de shaders : (type, nombre, ombres) des lumières visibles
function lightSignature(scene) {
  const sig = {};
  scene.traverseVisible(o => { if (!o.isLight) return; const k = o.type + (o.castShadow ? "+shadow" : ""); sig[k] = (sig[k] || 0) + 1; });
  return JSON.stringify(Object.entries(sig).sort());
}

test("B6 : même signature de lumières / ombres à tous les niveaux atteignables (aucune recompilation)", () => {
  for (const initial of ["ultra", "high", "medium", "low"]) {
    const scene = new THREE.Scene();
    const shadowMap = { autoUpdate: true, needsUpdate: false };
    const st = createStadium(scene, { quality: initial, renderer: { shadowMap } });
    const sig0 = lightSignature(scene);
    const reachable = ["low", "medium", "high", "ultra"].slice(0, ["low", "medium", "high", "ultra"].indexOf(initial) + 1).reverse();
    for (const q of [...reachable, ...reachable.slice().reverse()]) {
      st.setQuality(q);
      assert.equal(lightSignature(scene), sig0, `départ ${initial}, niveau ${q}`);
      const sun = st.parts.sun;
      if (initial === "high" || initial === "ultra") {
        assert.equal(sun.castShadow, true, "le soleil garde son ombre");
        const hi = q === "high" || q === "ultra";
        assert.equal(shadowMap.autoUpdate, hi, `${q} : carte d'ombre ${hi ? "vivante" : "figée"}`);
        if (!hi) assert.ok(sun.shadow.mapSize.x <= 256, "carte d'ombre réduite sous high");
        // aucun projecteur d'ombre du stade sous high
        let casters = 0; scene.traverse(o => { if (o.isMesh && o.castShadow) casters++; });
        if (!hi) assert.equal(casters, 0, `${q} : plus de projecteurs`);
      } else assert.equal(sun.castShadow, false);
      const home = st.parts.lights.home;
      if (initial !== "low") assert.equal(home.intensity, q === "low" ? 0 : 10, `${q} : lumière du but éteinte en low (mais présente)`);
    }
    st.dispose();
  }
});

test("B14 : points de penalty peints là où la simulation place le ballon (PEN_D de la ligne de but)", () => {
  assert.deepEqual(PITCH_SPOTS, [0, -(FIELD.HX - PEN_D), FIELD.HX - PEN_D]);
  assert.equal(FIELD.HX - PEN_D, 14.8);
});
