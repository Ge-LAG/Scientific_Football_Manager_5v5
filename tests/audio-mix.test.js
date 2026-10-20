// W-058 A1 : mixage pur — curseurs en dB, cibles des bus (sourdine, étouffement du menu, atténuation sous la voix,
// mode réduit), réglages persistés rétrocompatibles et hostiles, volume de la synthèse vocale, panoramique.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sliderToDb, sliderToGain, masterGain, gainToDb, dbToGain, busTargets, settingsToMix, resolveReducedAudio, speechVolume,
  spatial, normListener, DEFAULT_AUDIO, DEFAULT_MASTER, MUFFLE, DUCK, BUS_RANGE_DB, MASTER_RANGE_DB, MASTER_TRIM_DB,
} from "../src/audio/mix.js";

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test("curseurs en dB : 0 coupe, 1 = 0 dB, pas égaux = écarts égaux en dB, monotone", () => {
  assert.equal(sliderToGain(0), 0);
  assert.equal(sliderToDb(0), -Infinity);
  assert.ok(near(sliderToGain(1), 1));
  const steps = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map(v => gainToDb(sliderToGain(v)));
  for (let i = 1; i < steps.length; i++) {
    assert.ok(steps[i] > steps[i - 1]);
    assert.ok(near(steps[i] - steps[i - 1], BUS_RANGE_DB / 10, 1e-9), "écart constant en dB");
  }
  // l'ancien réglage linéaire changeait à peine dans la moitié haute : 0,5 → 1 = 6 dB ; désormais 15 dB
  assert.ok(gainToDb(sliderToGain(1)) - gainToDb(sliderToGain(0.5)) >= 14.9);
  assert.equal(sliderToGain(-3), 0); assert.ok(near(sliderToGain(7), 1)); assert.equal(sliderToGain(NaN), 0);
});

test("volume général : plage de 40 dB + compensation ; le défaut 0,7 reste proche de l'ancien niveau (≈ -3 dB)", () => {
  assert.equal(masterGain(0), 0);
  assert.ok(near(gainToDb(masterGain(1)), MASTER_TRIM_DB, 1e-9));
  assert.ok(near(gainToDb(masterGain(0.5)) - gainToDb(masterGain(1)), -MASTER_RANGE_DB / 2, 1e-9));
  const def = gainToDb(masterGain(DEFAULT_MASTER)), old = gainToDb(DEFAULT_MASTER);
  assert.ok(Math.abs(def - old) <= 1.5, `défaut ${def.toFixed(2)} dB vs ancien ${old.toFixed(2)} dB`);
});

test("cibles des bus : sourdine, étouffement du menu pause, atténuation sous la voix, mode réduit", () => {
  const mix = { master: 0.7, ...DEFAULT_AUDIO };
  const base = busTargets(mix);
  assert.ok(base.master > 0);
  assert.equal(base.muffleHz, MUFFLE.openHz); assert.equal(base.muffleGain, 1);
  assert.equal(busTargets(mix, { muted: true }).master, 0, "sourdine = général à 0");
  assert.equal(busTargets(mix, { muted: true }).sfx, base.sfx, "la sourdine ne touche pas aux volumes des bus");
  const muff = busTargets(mix, { muffled: true });
  assert.equal(muff.muffleHz, 900);
  assert.ok(near(gainToDb(muff.muffleGain), -6, 1e-9));
  const duck = busTargets(mix, { ducked: true });
  assert.ok(near(duck.crowd, base.crowd * DUCK.crowd) && near(duck.music, base.music * DUCK.music) && near(duck.sfx, base.sfx * DUCK.sfx));
  assert.equal(duck.ui, base.ui);
  const red = busTargets(mix, { reduced: true });
  assert.ok(near(gainToDb(red.sfx) - gainToDb(base.sfx), -4, 1e-9) && near(gainToDb(red.crowd) - gainToDb(base.crowd), -4, 1e-9));
  assert.equal(red.music, base.music);
  assert.equal(busTargets({ ...mix, crowd: 0 }).crowd, 0, "curseur de bus à 0 = silence");
});

test("réglages persistés : rétrocompatibles (anciens ll.settings) et robustes aux valeurs hostiles", () => {
  const old = settingsToMix({ volume: 0.4, voice: true });
  assert.equal(old.mix.master, 0.4);
  for (const k of Object.keys(DEFAULT_AUDIO)) assert.equal(old.mix[k], DEFAULT_AUDIO[k]);
  assert.equal(old.muted, false); assert.equal(old.muteWhenHidden, true);
  const empty = settingsToMix(undefined);
  assert.equal(empty.mix.master, DEFAULT_MASTER);
  const hostile = settingsToMix(JSON.parse('{"volume":"9","muted":"yes","muteWhenHidden":0,"audio":{"__proto__":{"sfx":0.01},"crowd":-4,"music":42,"ui":null}}'));
  assert.equal(hostile.mix.master, DEFAULT_MASTER, "chaîne refusée");
  assert.equal(hostile.muted, false, "seul true active la sourdine");
  assert.equal(hostile.muteWhenHidden, true, "seul false désactive la suspension");
  assert.equal(hostile.mix.sfx, DEFAULT_AUDIO.sfx, "clé héritée du prototype ignorée");
  assert.equal(hostile.mix.crowd, 0); assert.equal(hostile.mix.music, 1); assert.equal(hostile.mix.ui, DEFAULT_AUDIO.ui);
  assert.equal({}.sfx, undefined, "aucune pollution de prototype");
  assert.equal(settingsToMix({ muted: true, muteWhenHidden: false }).muted, true);
  assert.equal(settingsToMix({ muteWhenHidden: false }).muteWhenHidden, false);
});

test("mode audio réduit : choix explicite, sinon suit les effets réduits", () => {
  assert.equal(resolveReducedAudio({ reducedAudio: null }, true), true);
  assert.equal(resolveReducedAudio({}, false), false);
  assert.equal(resolveReducedAudio({ reducedAudio: false }, true), false);
  assert.equal(resolveReducedAudio({ reducedAudio: true }, false), true);
  assert.equal(resolveReducedAudio({ reducedAudio: "yes" }, false), false);
});

test("volume de la synthèse vocale : suit général × voix, nul en sourdine, à volume 0 ou onglet masqué (B4)", () => {
  const mix = { master: 0.7, ...DEFAULT_AUDIO };
  const v = speechVolume(mix);
  assert.ok(v > 0.2 && v <= 1);
  assert.equal(speechVolume({ ...mix, master: 0 }), 0);
  assert.equal(speechVolume({ ...mix, voice: 0 }), 0);
  assert.equal(speechVolume(mix, { muted: true }), 0);
  assert.equal(speechVolume(mix, { hidden: true }), 0);
  assert.ok(speechVolume({ ...mix, master: 0.3 }) < v, "suit le volume général");
  assert.ok(speechVolume({ ...mix, master: 1, voice: 1 }) <= 1);
});

test("panoramique stéréo depuis l'espace caméra et atténuation selon la distance", () => {
  const L = { x: 0, z: 10, yaw: 0 }; // regard vers -z : droite = +x
  assert.ok(spatial(8, 0, L).pan > 0.3);
  assert.ok(spatial(-8, 0, L).pan < -0.3);
  assert.ok(near(spatial(0, 0, L).pan, 0));
  for (const x of [-100, -3, 0, 3, 100]) assert.ok(Math.abs(spatial(x, 0, L).pan) <= 0.75 + 1e-12);
  const back = { x: 0, z: 10, yaw: Math.PI }; // regard vers +z : droite = -x
  assert.ok(spatial(8, 20, back).pan < -0.3);
  assert.equal(spatial(1, 9, L).gain, 1, "pleine intensité près de la caméra");
  assert.ok(spatial(0, -30, L).gain < spatial(0, 0, L).gain, "plus loin = plus faible");
  assert.equal(spatial(0, -30, L, { atten: false }).gain, 1, "arbitre / foule : pas d'atténuation");
  // variante vecteur de regard (fx, fz) équivalente au lacet
  const f = normListener({ x: 0, z: 0, fx: 1, fz: 0 }); // regard +x → droite = +z
  assert.ok(spatial(0, 5, f).pan > 0.3);
  assert.deepEqual(normListener(null), { x: 0, z: 26, yaw: 0 });
  assert.ok(Number.isFinite(spatial(NaN, 0, L).pan));
  assert.equal(dbToGain(-Infinity), 0);
});
