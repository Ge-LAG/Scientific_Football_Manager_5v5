// Musique (W-058 A5) : boucle des menus et jingles de résultat (victoire, défaite, nul, niveau gagné), diffusés en
// continu par des éléments <audio preload="none"> branchés sur le bus « musique » du moteur (jamais décodés en
// mémoire). Règles :
//   - la boucle ne joue que dans les menus (aucune vue de match ne tient la foule), contexte démarré, son audible
//     (ni sourdine, ni onglet masqué, curseur musique > 0) ; sinon elle s'efface puis se met en pause (plus aucun
//     téléchargement inutile). Le premier départ attend `startDelayMs` (un clic qui lance aussitôt un match ne
//     déclenche pas le téléchargement de 2,2 Mo) ;
//   - mode audio réduit : la boucle et les jingles jouent 4 dB plus bas (la musique n'est pas coupée) ;
//   - économie de données (`saveData`) : la boucle n'est jamais téléchargée, la nappe procédurale la remplace ;
//   - un jingle atténue la boucle le temps de sa lecture ;
//   - fichier absent ou illisible : repli procédural (nappe douce répétée, jingles synthétisés).
// kit : { ctx() → AudioContext démarré | null, dest() → bus musique, url(file) → URL | null, createAudio() → élément
//         | null, synth(id, opts) → bool, gainOf(id) → gain du manifeste, onBlocked() (lecture refusée faute de geste :
//         le moteur réarme ses écouteurs de geste), saveData() → bool, startDelayMs, setTimeout, clearTimeout,
//         setInterval, clearInterval }.
import { STINGERS } from "./manifest.js";
import { dbToGain, REDUCED_DB } from "./mix.js";

export const LOOP_FILE = "music/menu.mp3";
export const PAD_PERIOD_MS = 8000;      // nappe de repli : une phrase de 8 s, rejouée tant que la boucle est voulue
export const FADE_IN_S = 1.5, FADE_OUT_S = 0.6, PAUSE_AFTER_MS = 2500;
export const DUCK_LEVEL = 0.25, DUCK_MS = 2200;

export function createMusic(kit) {
  const st = { scene: "menu", audible: false, running: false, reduced: false, failed: false, failReason: null, playing: false, blocked: false, ducked: false, padTicks: 0 };
  let loop = null;        // { el, gain }
  let sting = null;       // { el, gain }
  let pauseT = null, duckT = null, padH = null, startT = null, delayDone = !(kit.startDelayMs > 0), disposed = false;

  const ctx = () => (disposed ? null : kit.ctx());
  const wanted = () => st.scene === "menu" && st.running && st.audible;
  const reducedGain = () => (st.reduced ? dbToGain(REDUCED_DB) : 1);
  const loopLevel = () => (kit.gainOf ? kit.gainOf("music.menu") : 1) * (st.ducked ? DUCK_LEVEL : 1) * reducedGain();
  const saving = () => { try { return !!(kit.saveData && kit.saveData()); } catch { return false; } };

  function element(file, isLoop) {
    const url = kit.url(file);
    const c = ctx();
    if (!url || !c || typeof c.createMediaElementSource !== "function") return null;
    const el = kit.createAudio ? kit.createAudio() : null;
    if (!el) return null;
    el.preload = "none";
    el.loop = !!isLoop;
    el.src = url;
    const gain = c.createGain();
    gain.gain.value = 0;
    try { c.createMediaElementSource(el).connect(gain); } catch { return null; }
    gain.connect(kit.dest());
    return { el, gain };
  }

  function ramp(node, v, tau) {
    const c = ctx(); if (!c || !node) return;
    try { node.gain.cancelScheduledValues(c.currentTime); node.gain.setTargetAtTime(v, c.currentTime, tau); } catch { node.gain.value = v; }
  }

  function fail(reason = "erreur") {
    if (st.failed) return;
    st.failed = true; st.failReason = String(reason);
    if (loop) { try { loop.el.pause(); } catch { /* rien */ } }
    sync();
  }

  function startLoop() {
    if (!kit.url(LOOP_FILE)) return; // banque non branchée (tests, Node) : pas de musique de menu
    if (st.failed || saving()) { startPad(); return; }
    // premier départ différé : on revérifie ensuite que la boucle est toujours voulue
    if (!loop && !delayDone) {
      if (startT == null) startT = kit.setTimeout(() => { startT = null; delayDone = true; sync(); }, kit.startDelayMs);
      return;
    }
    if (!loop) {
      loop = element(LOOP_FILE, true);
      if (!loop) { st.failed = true; startPad(); return; }
      // erreur du flux (réseau, décodage, format) ; une interruption volontaire (code 1, ABORTED) n'en est pas une
      const el = loop.el;
      el.addEventListener?.("error", () => { const code = el.error && el.error.code; if (code !== 1) fail("media:" + (code || "?")); });
    }
    if (pauseT != null) { kit.clearTimeout(pauseT); pauseT = null; }
    ramp(loop.gain, loopLevel(), FADE_IN_S / 3);
    if (!st.playing) {
      st.playing = true; st.blocked = false;
      try {
        const p = loop.el.play();
        // refusée faute de geste (politique stricte : iOS, ou départ différé hors de l'activation transitoire du
        // geste) : `blocked`, le moteur réarme ses écouteurs et réessaiera au geste suivant ; interrompue par une
        // pause (AbortError, changement de scène rapide) : rien d'anormal ; autre erreur : repli procédural
        if (p && p.catch) p.catch(e => {
          st.playing = false;
          const name = e && e.name;
          if (name === "NotAllowedError") { st.blocked = true; if (kit.onBlocked) kit.onBlocked(); } else if (name !== "AbortError") fail(name || "play");
        });
      } catch (e) { st.playing = false; fail(e && e.name); }
    }
  }
  function stopLoop() {
    stopPad();
    if (!loop || !st.playing) return;
    ramp(loop.gain, 0, FADE_OUT_S / 3);
    if (pauseT == null) pauseT = kit.setTimeout(() => { pauseT = null; if (!wanted() && loop) { try { loop.el.pause(); } catch { /* rien */ } st.playing = false; } }, PAUSE_AFTER_MS);
  }

  // repli : nappe procédurale (pas de fichier, ou fichier illisible)
  function startPad() {
    if (padH != null) return;
    const phrase = () => { if (wanted()) kit.synth("music.pad", { step: st.padTicks++, gain: (st.ducked ? DUCK_LEVEL : 1) * reducedGain() }); };
    phrase();
    padH = kit.setInterval(phrase, PAD_PERIOD_MS);
  }
  function stopPad() { if (padH != null) { kit.clearInterval(padH); padH = null; } }

  function sync() {
    if (disposed) return;
    if (wanted()) startLoop(); else stopLoop();
  }

  return {
    // « menu » (aucune vue de match) | « match » | « none »
    setScene(s) { const v = s === "match" || s === "none" ? s : "menu"; if (v === st.scene) return; st.scene = v; sync(); },
    // état du moteur : contexte démarré, son audible, mode réduit
    update({ running, audible, reduced } = {}) {
      const r = !!running, a = !!audible, red = !!reduced;
      // inchangé : rien à faire, sauf relancer une lecture refusée faute de geste
      if (r === st.running && a === st.audible && red === st.reduced) { if (wanted() && !st.playing && !st.failed) sync(); return; }
      const reChanged = red !== st.reduced;
      st.running = r; st.audible = a; st.reduced = red;
      if (reChanged && loop && st.playing) ramp(loop.gain, loopLevel(), 0.3);
      // contexte suspendu ou son coupé : pause immédiate (aucun téléchargement en arrière-plan)
      if ((!r || !a) && loop && st.playing) { try { loop.el.pause(); } catch { /* rien */ } st.playing = false; stopPad(); }
      sync();
    },
    // jingle de résultat ; renvoie vrai s'il est lancé (fichier ou synthèse)
    stinger(kind) {
      if (disposed || !STINGERS.includes(kind) || !st.running || !st.audible) return false;
      const id = "music." + kind;
      const level = (kit.gainOf ? kit.gainOf(id) : 1) * reducedGain();
      st.ducked = true;
      if (loop) ramp(loop.gain, loopLevel(), 0.08);
      if (duckT != null) kit.clearTimeout(duckT);
      duckT = kit.setTimeout(() => { duckT = null; st.ducked = false; if (loop && wanted()) ramp(loop.gain, loopLevel(), 0.4); }, DUCK_MS);
      const fallback = () => kit.synth(id, { gain: level });
      const file = `music/${kind}.mp3`;
      if (!kit.url(file)) return fallback();
      if (!sting) sting = element(file, false);
      else sting.el.src = kit.url(file);
      if (!sting) return fallback();
      try {
        sting.gain.gain.value = level;
        try { sting.el.currentTime = 0; } catch { /* flux pas encore ouvert */ }
        const p = sting.el.play();
        if (p && p.catch) p.catch(() => { fallback(); });
        return true;
      } catch { return fallback(); }
    },
    get state() { return { ...st, loop: !!loop, pad: padH != null, waiting: startT != null }; },
    dispose() {
      disposed = true; stopPad();
      for (const h of [pauseT, duckT, startT]) if (h != null) kit.clearTimeout(h);
      for (const x of [loop, sting]) if (x) { try { x.el.pause(); x.el.removeAttribute?.("src"); } catch { /* rien */ } }
      loop = sting = null;
    },
  };
}
