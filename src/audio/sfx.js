// Façade rétrocompatible des effets sonores : mêmes méthodes qu'avant (arenaView.js, MatchView.jsx inchangés),
// mais tout passe par le moteur unique de l'application (engine.js) : un seul AudioContext, bus et curseurs en dB,
// sourdine (+ touche M tant que la vue de match existe), foule à 8 couches, sons procéduraux enrichis.
// Paramètres supplémentaires facultatifs (ignorés par les appels existants) : équipe, variante, position (x, z).
// Ne lève jamais d'exception ; sans WebAudio, renvoie une façade muette exposant exactement NOOP_NAMES.
// Module léger (la page Manager du premier écran l'importe) : le moteur est chargé à la demande (loader.js) ; tant
// qu'il ne l'est pas, les appels sont mis en attente (16 au plus, la dernière mise à jour de foule seulement) puis
// rejoués dans l'ordre — le coup de sifflet du coup d'envoi n'est pas perdu.
import { loadAudio, audioLoaded } from "./loader.js";

export const NOOP_NAMES = ["unlock", "setVolume", "kick", "pass", "whistle", "goal", "save", "tackle", "powerUp", "bounce", "click", "crowd", "dispose"];

function noopSfx() {
  const o = {};
  for (const n of NOOP_NAMES) o[n] = () => {};
  o.available = false;
  return o;
}

const hasWebAudio = () => typeof window !== "undefined" && !!(window.AudioContext || window.webkitAudioContext);
const c01 = (v, d) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);
const obj = v => (v && typeof v === "object" ? v : {});
// options de lecture transmises au moteur (position, gain, panoramique) — rien d'autre
const playOpts = o => { const r = {}; for (const k of ["x", "z", "gain", "pan"]) if (typeof o[k] === "number" && Number.isFinite(o[k])) r[k] = o[k]; return r; };
const teamOf = v => (v === 0 || v === 1 ? v : undefined);

// L'intensité historique de la foule (0,25..0,8 : 0,3 + |x du ballon|/40 dans l'Arène) devient une tension 0..1.
export const intensityToTension = v => Math.min(1, Math.max(0, (c01(v, 0.3) - 0.28) / 0.5));

export const DEFERRED_MAX = 16;

export function createSfx(engine) {
  if (engine) return engine.available ? facade(engine) : noopSfx();
  if (!hasWebAudio()) return noopSfx();
  const m = audioLoaded();
  if (m) return m.engine && m.engine.available ? facade(m.engine) : noopSfx();
  return deferredSfx(loadAudio);
}

// Façade en attente du moteur : load() → Promise<{ engine }> (loader.js ; injectable pour les tests).
export function deferredSfx(load) {
  let real = null, dead = false;
  const q = [];
  const o = { available: true };
  for (const n of NOOP_NAMES) {
    o[n] = (...args) => {
      if (dead) return;
      if (real) { try { real[n](...args); } catch { /* silencieux */ } return; }
      if (n === "dispose") { dead = true; q.length = 0; return; }
      if (n === "crowd") { const i = q.findIndex(c => c[0] === "crowd"); if (i >= 0) q.splice(i, 1); }
      if (q.length < DEFERRED_MAX) q.push([n, args]);
    };
  }
  Promise.resolve().then(load).then(m => {
    if (dead) return;
    real = m && m.engine && m.engine.available ? facade(m.engine) : noopSfx();
    for (const [n, a] of q.splice(0)) { try { real[n](...a); } catch { /* silencieux */ } }
  }, () => { if (!dead) { real = noopSfx(); q.length = 0; } });
  return o;
}

function facade(eng) {
  const owner = { sfx: true };
  let disposed = false;
  eng.attachHotkey(owner);
  const safe = fn => (...args) => { if (disposed) return; try { fn(...args); } catch { /* silencieux */ } };

  return {
    available: true,
    unlock: safe(() => { eng.unlock(); }),
    setVolume: safe(v => { eng.setMix({ master: c01(v, 0.7) }); }),
    // tir / ballon frappé : variante intérieur du pied (< 0,4) ou cou-de-pied ; la foule retient son souffle
    kick: safe((power = 0.7, o) => {
      const p = c01(power, 0.7), x = obj(o);
      eng.play("kick", { ...playOpts(x), power: p });
      eng.crowd.react("shot", { team: teamOf(x.team), strength: p });
    }),
    pass: safe(o => { eng.play("pass", playOpts(obj(o))); }),
    // kind : start | kickoff | foul | penalty | halftime (2 coups) | end (3 coups)
    whistle: safe((kind = "start", o) => {
      const x = obj(o);
      eng.play("whistle", { ...playOpts(x), kind: typeof kind === "string" ? kind : "start" });
      if (kind === "foul") eng.crowd.react("foul", { team: teamOf(x.team) });
      else if (kind === "end" || kind === "halftime") eng.crowd.react("applause", { strength: 0.7 });
    }),
    goal: safe(o => { const x = obj(o); eng.play("goal", playOpts(x)); eng.crowd.react("goal", { team: teamOf(x.team) }); }),
    // kind : catch | parry (ou objet { kind, team, x, z })
    save: safe(k => {
      const x = typeof k === "string" ? { kind: k } : obj(k);
      eng.play("save", { ...playOpts(x), kind: x.kind });
      eng.crowd.react("save", { team: teamOf(x.team) });
    }),
    // kind : slide | poke | press
    tackle: safe(k => { const x = typeof k === "string" ? { kind: k } : obj(k); eng.play("tackle", { ...playOpts(x), kind: x.kind }); }),
    // effet Arène du power-up (famille sonore), sinon montée générique
    powerUp: safe(e => { const x = typeof e === "string" ? { effect: e } : obj(e); eng.play("powerUp", { ...playOpts(x), effect: x.effect }); }),
    // rebonds signalés par l'Arène = parois vitrées de la cage
    bounce: safe((k = 0.5, o) => { eng.play("glass", { ...playOpts(obj(o)), k: c01(k, 0.5) }); }),
    click: safe(() => { eng.play("ui.click"); }),
    // appelée à chaque image (Arène) ou instantané (Manager) pendant le match : le jeu est réputé « en cours », ce
    // qui ouvre au directeur ses chants / applaudissements rythmés / tambour spontanés (L5) ; la façade ne connaît
    // ni l'équipe qui attaque ni les coups de pied arrêtés (pression, silence du penalty, réactions par tribune :
    // createMatchAudio, vague 2). La fin du match (crowd.end) fige ensuite la foule.
    crowd: safe((intensity = 0.3) => { eng.crowd.claim(owner); eng.crowd.update({ tension: intensityToTension(intensity), phase: "play" }); }),
    // ne ferme pas le contexte partagé : libère la foule (elle s'éteint s'il n'y a plus de vue de match) et la touche M
    dispose: safe(() => { disposed = true; eng.detachHotkey(owner); eng.crowd.release(owner); }),
  };
}
