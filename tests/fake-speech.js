// Faux speechSynthesis / temps virtuel pour tester le commentaire et les voix sous Node (aide de test, pas un test).

// Temps virtuel : setTimeout / setInterval exécutés par advance(ms), dans l'ordre chronologique.
export function fakeTime(start = 1000) {
  let now = start, n = 0;
  const tasks = new Map();
  const api = {
    now: () => now,
    setTimeout(f, ms = 0) { const h = ++n; tasks.set(h, { f, at: now + Math.max(0, ms || 0), every: 0 }); return h; },
    clearTimeout(h) { tasks.delete(h); },
    setInterval(f, ms = 0) { const h = ++n; tasks.set(h, { f, at: now + Math.max(1, ms || 0), every: Math.max(1, ms || 0) }); return h; },
    clearInterval(h) { tasks.delete(h); },
    advance(ms = 0) {
      const end = now + ms;
      for (let guard = 0; guard < 100000; guard++) {
        let next = null;
        for (const [h, t] of tasks) if (t.at <= end && (!next || t.at < next[1].at || (t.at === next[1].at && h < next[0]))) next = [h, t];
        if (!next) break;
        const [h, t] = next;
        now = Math.max(now, t.at);
        if (t.every) t.at += t.every; else tasks.delete(h);
        t.f();
      }
      now = end;
    },
    get pending() { return tasks.size; },
  };
  return api;
}

export class FakeUtterance {
  constructor(text = "") { this.text = text; this.lang = ""; this.voice = null; this.rate = 1; this.pitch = 1; this.volume = 1; this.onstart = null; this.onend = null; this.onerror = null; }
}

// speechSynthesis factice : enregistre les énoncés ; start() / end() simulent le moteur ; cancel() déclenche
// onerror("interrupted") comme Chrome.
export function fakeSynth(voices = []) {
  const ls = new Map();
  const s = {
    speaking: false, pending: false, paused: false, spoken: [], cancels: 0, current: null, _voices: voices,
    getVoices() { return s._voices; },
    speak(u) { s.spoken.push(u); if (s.current) { s.pending = true; return; } s.current = u; s.speaking = true; },
    cancel() { s.cancels++; const u = s.current; s.current = null; s.speaking = false; s.pending = false; if (u && typeof u.onerror === "function") u.onerror({ error: "interrupted" }); },
    resume() { s.paused = false; }, pause() { s.paused = true; },
    addEventListener(e, f) { if (!ls.has(e)) ls.set(e, new Set()); ls.get(e).add(f); },
    removeEventListener(e, f) { ls.get(e)?.delete(f); },
    dispatch(e) { for (const f of ls.get(e) || []) f({ type: e }); },
    start() { s.current?.onstart?.({}); },
    end() { const u = s.current; s.current = null; s.speaking = false; u?.onend?.({}); },
    get last() { return s.spoken.at(-1); },
  };
  return s;
}

// speechSynthesis factice « réaliste » : chaque énoncé démarre après `latency` ms et dure `msPerChar` ms par
// caractère divisé par son débit (temps virtuel de fakeTime). Journal : énoncés (t, texte, hauteur), énoncés
// coupés par cancel(), et chevauchements (speak() alors qu'un énoncé parle encore, sans cancel() avant).
export function timedSynth(time, voices = [], { latency = 250, msPerChar = 68 } = {}) {
  const s = {
    speaking: false, pending: false, paused: false, current: null, log: [], cut: [], overlaps: 0,
    getVoices: () => voices,
    speak(u) {
      s.log.push({ t: time.now(), text: u.text, pitch: u.pitch, rate: u.rate, u });
      if (s.current) { s.overlaps++; return; }
      s.current = u; s.speaking = true;
      time.setTimeout(() => { if (s.current === u) u.onstart?.({}); }, latency);
      u._h = time.setTimeout(() => {
        if (s.current !== u) return;
        s.current = null; s.speaking = false; u.onend?.({});
      }, latency + (msPerChar * u.text.length) / (u.rate || 1));
    },
    cancel() {
      const u = s.current; s.current = null; s.speaking = false; s.pending = false;
      if (u) { s.cut.push({ t: time.now(), text: u.text, pitch: u.pitch }); time.clearTimeout(u._h); u.onerror?.({ error: "interrupted" }); }
    },
    resume() { s.paused = false; }, addEventListener() {}, removeEventListener() {},
  };
  return s;
}

export const voice = (name, lang, extra = {}) => ({ name, lang, voiceURI: extra.voiceURI || name, localService: !!extra.local, default: false });

// moteur audio factice : volume de la voix et atténuation
export function fakeEngine(vol = 0.8) {
  return { vol, ducks: [], speechVolume() { return this.vol; }, duck(v) { this.ducks.push(!!v); }, get ducked() { return this.ducks.at(-1) === true; } };
}

// dictionnaire i18n minimal à partir des catalogues (paramètres {nom})
export const tOf = cat => (k, p) => { let s = cat[k] ?? k; for (const [a, b] of Object.entries(p || {})) s = s.split(`{${a}}`).join(String(b)); return s; };
