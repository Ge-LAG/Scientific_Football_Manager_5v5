// Faux WebAudio / fenêtre / document pour tester le moteur audio sous Node (aide de test, pas un test).
// Enregistre nœuds, connexions et automatisations ; applique les contraintes réelles de l'API qui révèlent des
// bogues : valeurs finies, rampe exponentielle vers une valeur non nulle, start/stop uniques, tampon non vide.

const finite = (v, what) => { if (typeof v !== "number" || !Number.isFinite(v)) throw new TypeError(`${what}: valeur non finie ${v}`); };

export class FakeParam {
  constructor(v = 0) { this._v = v; this.events = []; }
  get value() { return this._v; }
  set value(v) { finite(v, "AudioParam.value"); this._v = v; this.events.push(["value", v]); }
  setValueAtTime(v, t) { finite(v, "setValueAtTime"); finite(t, "setValueAtTime t"); this.events.push(["set", v, t]); return this; }
  linearRampToValueAtTime(v, t) { finite(v, "linearRamp"); finite(t, "linearRamp t"); this.events.push(["lin", v, t]); return this; }
  exponentialRampToValueAtTime(v, t) {
    finite(v, "exponentialRamp"); finite(t, "exponentialRamp t");
    if (v === 0) throw new RangeError("exponentialRampToValueAtTime vers 0");
    this.events.push(["exp", v, t]); return this;
  }
  setTargetAtTime(v, t, tau) { finite(v, "setTarget"); finite(t, "setTarget t"); finite(tau, "setTarget tau"); if (tau < 0) throw new RangeError("tau < 0"); this.events.push(["target", v, t, tau]); return this; }
  cancelScheduledValues(t) { finite(t, "cancel t"); this.events.push(["cancel", t]); return this; }
  // dernière valeur visée (cible d'automatisation ou valeur directe)
  get last() { for (let i = this.events.length - 1; i >= 0; i--) { const e = this.events[i]; if (e[0] !== "cancel") return e[1]; } return this._v; }
}

class FakeNode {
  constructor(ctx, kind) { this.ctx = ctx; this.kind = kind; this.outputs = []; ctx.nodes.push(this); }
  connect(dest) { if (!dest || (!(dest instanceof FakeNode) && !(dest instanceof FakeParam))) throw new TypeError("connect: destination invalide"); this.outputs.push(dest); return dest; }
  disconnect() { this.outputs = []; }
}
class Scheduled extends FakeNode {
  constructor(ctx, kind) { super(ctx, kind); this.startedAt = null; this.stoppedAt = null; this.onended = null; }
  start(t = 0, offset = 0) { finite(t, "start t"); finite(offset, "start offset"); if (this.startedAt != null) throw new Error("InvalidStateError: start() deux fois"); this.startedAt = t; this.offset = offset; }
  stop(t = 0) { finite(t, "stop t"); if (this.startedAt == null) throw new Error("InvalidStateError: stop() avant start()"); this.stoppedAt = t; }
}
class FakeBuffer {
  constructor(ch, len, sr) {
    if (!(ch >= 1) || !(len >= 1) || !(sr > 0)) throw new Error("NotSupportedError: tampon invalide");
    this.numberOfChannels = ch; this.length = len; this.sampleRate = sr; this.duration = len / sr;
    this.data = Array.from({ length: ch }, () => new Float32Array(len));
  }
  getChannelData(i) { return this.data[i]; }
  copyToChannel(src, i) { this.data[i].set(src.subarray(0, this.length)); }
}

export class FakeAudioContext {
  static instances = [];
  static startState = "suspended";
  static failOn = null; // nom d'une méthode create* qui lève (graphe impossible à construire)
  constructor() {
    this.state = FakeAudioContext.startState; this.currentTime = 0; this.sampleRate = 8000;
    this.nodes = []; this.onstatechange = null; this.resumeCalls = 0; this.suspendCalls = 0; this.closed = false;
    this.destination = new FakeNode(this, "destination");
    FakeAudioContext.instances.push(this);
  }
  _set(s) { if (this.state === s) return; this.state = s; if (typeof this.onstatechange === "function") this.onstatechange(); }
  resume() { this.resumeCalls++; if (this.closed) return Promise.reject(new Error("closed")); this._set("running"); return Promise.resolve(); }
  suspend() { this.suspendCalls++; if (!this.closed) this._set("suspended"); return Promise.resolve(); }
  close() { this.closed = true; this._set("closed"); return Promise.resolve(); }
  _mk(name, make) { if (FakeAudioContext.failOn === name) throw new Error("échec simulé " + name); return make(); }
  createGain() { return this._mk("createGain", () => Object.assign(new FakeNode(this, "gain"), { gain: new FakeParam(1) })); }
  createOscillator() { return this._mk("createOscillator", () => Object.assign(new Scheduled(this, "osc"), { type: "sine", frequency: new FakeParam(440), detune: new FakeParam(0) })); }
  createBufferSource() { return this._mk("createBufferSource", () => Object.assign(new Scheduled(this, "src"), { buffer: null, loop: false, playbackRate: new FakeParam(1) })); }
  createBiquadFilter() { return this._mk("createBiquadFilter", () => Object.assign(new FakeNode(this, "biquad"), { type: "lowpass", frequency: new FakeParam(350), Q: new FakeParam(1), gain: new FakeParam(0) })); }
  createDynamicsCompressor() { return this._mk("createDynamicsCompressor", () => Object.assign(new FakeNode(this, "comp"), { threshold: new FakeParam(-24), knee: new FakeParam(30), ratio: new FakeParam(12), attack: new FakeParam(0.003), release: new FakeParam(0.25) })); }
  createConvolver() { return this._mk("createConvolver", () => Object.assign(new FakeNode(this, "conv"), { buffer: null, normalize: true })); }
  createStereoPanner() { return this._mk("createStereoPanner", () => Object.assign(new FakeNode(this, "pan"), { pan: new FakeParam(0) })); }
  createWaveShaper() { return this._mk("createWaveShaper", () => Object.assign(new FakeNode(this, "shaper"), { curve: null, oversample: "none" })); }
  createBuffer(ch, len, sr) { return new FakeBuffer(ch, len, sr); }
  // décodage : FakeAudioContext.decoder(arrayBuffer) → FakeBuffer (par défaut : 1 octet = 1 trame, mono, 8 kHz) ;
  // un octet 0xEE en tête simule un fichier illisible. Forme promesse ET rappels, comme l'API réelle.
  decodeAudioData(ab, ok, err) {
    this.decodes = (this.decodes || 0) + 1;
    const p = new Promise((res, rej) => {
      const u8 = new Uint8Array(ab || new ArrayBuffer(0));
      if (!u8.length || u8[0] === 0xee) { rej(new Error("EncodingError")); return; }
      res(FakeAudioContext.decoder ? FakeAudioContext.decoder(ab, this) : new FakeBuffer(1, u8.length, 8000));
    });
    p.then(b => ok && ok(b), e => err && err(e));
    return p;
  }
  createMediaElementSource(el) {
    return this._mk("createMediaElementSource", () => { if (el._source) throw new Error("InvalidStateError: déjà relié"); const n = new FakeNode(this, "media"); n.element = el; el._source = n; return n; });
  }
  count(kind, pred = () => true) { return this.nodes.filter(n => n.kind === kind && pred(n)).length; }
}

function listeners() {
  const map = new Map();
  return {
    map,
    addEventListener(type, fn) { if (!map.has(type)) map.set(type, new Set()); map.get(type).add(fn); },
    removeEventListener(type, fn) { map.get(type)?.delete(fn); },
    count(type) { return map.get(type)?.size || 0; },
    dispatch(type, init = {}) {
      const e = { type, defaultPrevented: false, repeat: false, ctrlKey: false, altKey: false, metaKey: false, target: null, ...init };
      e.preventDefault = () => { e.defaultPrevented = true; };
      for (const fn of [...(map.get(type) || [])]) fn(e);
      return e;
    },
  };
}

// contexte hors ligne (décodage à une autre fréquence) : même contrat de décodage, tampons à SA fréquence ;
// FakeOfflineAudioContext.fail = true simule un décodeur dédié défaillant (repli sur le contexte principal)
export class FakeOfflineAudioContext {
  static instances = [];
  static fail = false;
  constructor(ch, len, rate) {
    const o = ch && typeof ch === "object" ? ch : { numberOfChannels: ch, length: len, sampleRate: rate };
    if (!(o.sampleRate >= 3000 && o.sampleRate <= 768000) || !(o.length >= 1)) throw new Error("NotSupportedError");
    this.sampleRate = o.sampleRate; this.decodes = 0;
    FakeOfflineAudioContext.instances.push(this);
  }
  decodeAudioData(ab, ok, err) {
    this.decodes++;
    const p = new Promise((res, rej) => {
      const u8 = new Uint8Array(ab || new ArrayBuffer(0));
      if (FakeOfflineAudioContext.fail || !u8.length || u8[0] === 0xee) { rej(new Error("EncodingError")); return; }
      res(FakeAudioContext.decoder ? FakeAudioContext.decoder(ab, this) : new FakeBuffer(1, u8.length, this.sampleRate));
    });
    p.then(b => ok && ok(b), e => err && err(e));
    return p;
  }
}

export function fakeWindow() { return { ...listeners(), AudioContext: FakeAudioContext }; }
export function fakeDocument() {
  const d = { ...listeners(), visibilityState: "visible", hidden: false };
  d.setHidden = h => { d.visibilityState = h ? "hidden" : "visible"; d.hidden = h; d.dispatch("visibilitychange"); };
  return d;
}
// élément <audio> factice : play() / pause(), erreurs simulables (fail = "network" | "notallowed" | "abort")
export function fakeAudioElement() {
  const el = { ...listeners(), src: "", preload: "auto", loop: false, paused: true, currentTime: 0, plays: 0, pauses: 0, fail: null };
  el.play = () => {
    el.plays++;
    if (el.fail === "notallowed") return Promise.reject(Object.assign(new Error("geste requis"), { name: "NotAllowedError" }));
    if (el.fail === "abort") return Promise.reject(Object.assign(new Error("interrompue par pause()"), { name: "AbortError" }));
    if (el.fail === "network") { el.dispatch("error"); return Promise.reject(Object.assign(new Error("source"), { name: "NotSupportedError" })); }
    el.paused = false; return Promise.resolve();
  };
  el.pause = () => { el.pauses++; el.paused = true; };
  el.removeAttribute = k => { if (k === "src") el.src = ""; };
  return el;
}
export function fakeTimers() {
  let n = 0;
  const fns = new Map();
  return {
    setInterval(f) { fns.set(++n, f); return n; },
    clearInterval(h) { fns.delete(h); },
    fire(times = 1) { for (let i = 0; i < times; i++) for (const f of [...fns.values()]) f(); },
    get active() { return fns.size; },
    // délais : exécutés seulement quand le test le demande
    timeouts: new Map(),
    setTimeout(f, ms = 0) { const h = ++n; this.timeouts.set(h, { f, ms }); return h; },
    clearTimeout(h) { this.timeouts.delete(h); },
    runTimeouts(maxMs = Infinity) { let k = 0; for (const [h, t] of [...this.timeouts]) if (t.ms <= maxMs) { this.timeouts.delete(h); t.f(); k++; } return k; },
  };
}
export function fakeClock(ms = 1000) { const c = { ms, now: () => c.ms, advance(d) { c.ms += d; } }; return c; }

// Environnement complet prêt à l'emploi pour createAudioEngine(env)
export function fakeEnv({ startState = "suspended", seed = 7 } = {}) {
  FakeAudioContext.instances = []; FakeAudioContext.startState = startState; FakeAudioContext.failOn = null;
  const win = fakeWindow(), doc = fakeDocument(), timers = fakeTimers(), clock = fakeClock();
  let s = seed >>> 0;
  const rng = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  FakeAudioContext.decoder = null; FakeOfflineAudioContext.instances = []; FakeOfflineAudioContext.fail = false;
  return { win, doc, timers, clock, rng, env: { window: win, document: doc, AudioContext: FakeAudioContext, now: clock.now, rng, setInterval: timers.setInterval, clearInterval: timers.clearInterval, setTimeout: (f, ms) => timers.setTimeout(f, ms), clearTimeout: h => timers.clearTimeout(h) } };
}
// microtâches (promesses resume/suspend) écoulées
export const flush = () => new Promise(r => setImmediate(r));
