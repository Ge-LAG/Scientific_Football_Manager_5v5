// Lits continus de la foule (WebAudio) pilotés par le directeur (crowdLogic.js) :
//   L1 murmure : bruit rose 8 s → trois paires de formants de voyelles (/a/ 800/1200, /o/ 500/900,
//      /e/ 400/2000 Hz) dont l'amplitude varie au hasard (« walla »), corps large et grondement en bruit brun ;
//   L2 lit « excité » : autre lecture du bruit rose, formants plus hauts, trémolo plus rapide.
// Les lectures démarrent à des positions et vitesses différentes : aucune périodicité audible (≠ ancienne boucle
// de 2 s). Quand l'échantillon CC0 d'un lit est décodé (manifest.js : crowd.bed / crowd.excited), il le remplace
// par un fondu enchaîné de 2 s (les sources procédurales de ce lit s'arrêtent ensuite) ; le lit procédural reste le
// repli. kit : { ctx, rng, buffer(name) }.

export const BED_IDS = Object.freeze(["crowd.bed", "crowd.excited"]);
export const SAMPLE_XFADE_S = 2;
const FORMANTS = [[800, 1200], [500, 900], [400, 2000]];
const LAYER = { "crowd.bed": "bed", "crowd.excited": "excited" };

export function createCrowdBeds(kit, dest) {
  const { ctx } = kit;
  const R = kit.rng || Math.random;
  let n = null;
  const samples = { bed: null, excited: null }; // { buffer, start, end, gain }

  function loop(name, rate) {
    const s = ctx.createBufferSource();
    s.buffer = kit.buffer(name);
    s.loop = true;
    s.playbackRate.value = rate;
    return s;
  }
  function bp(freq, Q, type = "bandpass") { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = Q; return f; }

  function start() {
    if (n) return;
    const t = ctx.currentTime;
    const bed = ctx.createGain(); bed.gain.value = 0; bed.connect(dest);
    const excited = ctx.createGain(); excited.gain.value = 0; excited.connect(dest);
    // sous-groupes procéduraux (atténués quand l'échantillon prend le relais)
    const procBed = ctx.createGain(); procBed.gain.value = 1; procBed.connect(bed);
    const procExcited = ctx.createGain(); procExcited.gain.value = 1; procExcited.connect(excited);
    const pinkA = loop("pink", 0.985), pinkB = loop("pink", 1.03), brown = loop("brown", 1);
    // L1 : formants de voyelles (walla)
    const formants = FORMANTS.map(([f1, f2]) => {
      const g = ctx.createGain(); g.gain.value = 0.5;
      const a = bp(f1, 3), b = bp(f2, 4);
      pinkA.connect(a); pinkA.connect(b); a.connect(g); b.connect(g); g.connect(procBed);
      return g;
    });
    const body = bp(520, 0.6), bodyLp = bp(2400, 0.7, "lowpass"), bodyG = ctx.createGain(); bodyG.gain.value = 0.55;
    pinkA.connect(body); body.connect(bodyLp); bodyLp.connect(bodyG); bodyG.connect(procBed);
    const rumble = bp(380, 0.7, "lowpass"), rumbleG = ctx.createGain(); rumbleG.gain.value = 0.45;
    brown.connect(rumble); rumble.connect(rumbleG); rumbleG.connect(procBed);
    // L2 : lit excité avec trémolo
    const e1 = bp(1400, 0.9), e2 = bp(2600, 1.2), trem = ctx.createGain(); trem.gain.value = 0.8;
    pinkB.connect(e1); pinkB.connect(e2); e1.connect(trem); e2.connect(trem); trem.connect(procExcited);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.7 + R() * 0.3;
    const lfoG = ctx.createGain(); lfoG.gain.value = 0.2;
    lfo.connect(lfoG); lfoG.connect(trem.gain);
    const len = s => s.buffer?.duration || 8;
    pinkA.start(t, R() * len(pinkA)); pinkB.start(t, R() * len(pinkB)); brown.start(t, R() * len(brown)); lfo.start(t);
    n = {
      bed, excited, formants, sources: [pinkA, pinkB, brown, lfo],
      proc: { bed: { gain: procBed, sources: [pinkA, brown] }, excited: { gain: procExcited, sources: [pinkB, lfo] } },
      sample: { bed: null, excited: null },
    };
    for (const layer of ["bed", "excited"]) attach(layer, 0);
  }

  // échantillon en boucle sur un lit : fondu enchaîné (fade s) puis arrêt des sources procédurales de ce lit
  function attach(layer, fade) {
    const s = samples[layer];
    if (!n || !s || n.sample[layer]) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = s.buffer;
    src.loop = true;
    src.loopStart = s.start; src.loopEnd = s.end;
    const g = ctx.createGain();
    if (fade > 0) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(s.gain, t + fade); } else g.gain.value = s.gain;
    src.connect(g); g.connect(n[layer]);
    const span = Math.max(0, s.end - s.start - 0.1);
    src.start(t, s.start + R() * span); // départ décorrélé à chaque match
    n.sample[layer] = src; n.sources.push(src);
    const proc = n.proc[layer];
    if (fade > 0) { proc.gain.gain.setValueAtTime(1, t); proc.gain.gain.linearRampToValueAtTime(0, t + fade); } else proc.gain.gain.value = 0;
    for (const p of proc.sources) {
      try { p.stop(t + fade + 0.05); } catch { /* déjà arrêtée */ }
      n.sources = n.sources.filter(x => x !== p);
    }
    proc.sources = [];
  }

  // id : "crowd.bed" | "crowd.excited" ; points : { start, end } (samples.js loopPoints) ; gain du manifeste
  function useSample(id, buffer, points, gain = 1) {
    const layer = LAYER[id];
    if (!layer || !buffer || !points || !(points.end > points.start)) return false;
    samples[layer] = { buffer, start: points.start, end: points.end, gain: typeof gain === "number" && Number.isFinite(gain) ? Math.max(0, gain) : 1 };
    attach(layer, SAMPLE_XFADE_S);
    return true;
  }

  // retour prolongé dans les menus (éviction du moteur) : les lits oublient leurs échantillons décodés, sinon ils
  // gardaient ces tampons en mémoire et le match suivant les rattachait pendant que la banque en décodait une copie
  // (deux exemplaires résidents) ; les sources d'un lit en cours ne sont pas touchées (éviction : aucun match)
  function dropSamples() { samples.bed = null; samples.excited = null; }

  function apply({ bed = 0, excited = 0, tau = 0.5 } = {}) {
    if (!n) return;
    const t = ctx.currentTime, k = Math.max(0.02, tau);
    n.bed.gain.setTargetAtTime(Math.max(0, bed), t, k);
    n.excited.gain.setTargetAtTime(Math.max(0, excited), t, k);
  }

  // amplitudes aléatoires lentes des formants (une voix de foule qui vit) — inutile une fois l'échantillon en place
  function walla() {
    if (!n || n.sample.bed) return;
    const t = ctx.currentTime;
    for (const g of n.formants) if (R() < 0.6) g.gain.setTargetAtTime(0.25 + R() * 0.75, t, 0.35);
  }

  // fondu puis arrêt des sources (plus aucun nœud actif après `fade` × 4)
  function stop(fade = 0.6) {
    if (!n) return;
    const t = ctx.currentTime, end = t + Math.max(0.05, fade) * 4;
    for (const g of [n.bed, n.excited]) { try { g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, Math.max(0.02, fade)); } catch { /* déjà arrêté */ } }
    for (const s of n.sources) { try { s.stop(end); } catch { /* déjà arrêté */ } }
    n = null;
  }

  return {
    start, apply, walla, stop, useSample, dropSamples,
    get running() { return !!n; },
    get nodes() { return n; },
    get sampled() { return { bed: !!samples.bed, excited: !!samples.excited }; },
  };
}
