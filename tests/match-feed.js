// Aide de test (pas un test) : un son de match (createMatchAudio, matchAudio.js) nourri comme par une vue de match.
// Remplace la façade createSfx() de la vague 1, supprimée à l'intégration (audio B11) : une vue réclame la foule en
// créant son son de match, puis lui donne une image par instantané (phase « en jeu », tension voulue).
import { createMatchAudio } from "../src/audio/matchAudio.js";

// image « en jeu » (forme de sim.snapshot()) dont la tension de foule vaut `tension` (0..1, crowdInput) : ballon au
// pied du joueur 0 (équipe 0, attaque x = +20) à 20·T − 4 m de la ligne médiane, sur l'axe
export function playFrame(k, tension = 0.3, ph = "play") {
  const x = Math.max(-20, Math.min(16, 20 * tension - 4));
  const p = Array.from({ length: 10 }, (_, i) => [i === 0 ? x : -10 + i, 0, 0, 0, 0, 100, 0]);
  return { k, t: k / 30, ph, h: 1, c: 60, s: [0, 0], sp: null, b: [x, 0.11, 0, 0, 0, 0, 0], p };
}

// matchFeed(eng) : { audio, play(tension) → image suivante, dispose() }
export function matchFeed(eng, o = {}) {
  const audio = createMatchAudio({ engine: eng, ...o });
  let k = 0;
  return {
    audio,
    play(tension = 0.3, ph = "play") { audio.frame(playFrame(++k, tension, ph)); return audio; },
    dispose: () => audio.dispose(),
  };
}
