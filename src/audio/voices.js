// Voix de la synthèse vocale du navigateur (W-041 A3, W-059) :
//   - classement pur des voix disponibles (rankVoices) : région exacte (fr-FR / en-GB), même langue, voix de
//     qualité (« Natural », « Neural », « Online », Google…), voix locale (latence), indice de voix masculine ;
//     voix « gadget » de macOS écartées ;
//   - voix du commentateur : choix du joueur (voiceURI par langue), sinon la mieux classée ;
//   - voix des joueurs : réserve des 4 meilleures voix masculines (ou de genre inconnu : les 16 scientifiques sont
//     des hommes), sans la voix du commentateur s'il en reste d'autres ; voix féminines en dernier recours ;
//   - adaptateur speechSynthesis (createSpeech) qui contourne les bizarreries connues :
//       1. référence conservée sur l'énoncé en cours (Chrome peut le libérer et ne jamais appeler onend) ;
//       2. après cancel(), speak() au tour suivant (setTimeout 0) ;
//       3. lignes bornées (~200 caractères) ;
//       4. iOS : amorçage par un énoncé vide pendant le premier geste ;
//       5. chien de garde si onend / onerror ne viennent jamais ;
//       6. liste des voix remplie en différé (voiceschanged + interrogation pendant 2 s).
//     Sans speechSynthesis : available = false, rien ne lève (sous-titres seuls).

import { MAX_SPEECH_CHARS } from "./speech.js";

export const QUALITY_RE = /natural|neural|online|premium|enhanced|google|wavenet|siri/i;
export const NOVELTY_RE = /bad news|good news|bells|whisper|zarvox|bubbles|cellos|organ|trinoids|albert|bahh|boing|deranged|hysterical|jester|superstar|wobble/i;
export const MALE_RE = /\b(henri|paul|thomas|r[eé]my|guy|ryan|daniel|george|arthur|male|homme|claude|nicolas|antoine|jean|mathieu|gilles|olivier|mark|james|oliver|alex|liam|brian|aaron|christopher|eric|guillaume|jacques|yves|vincent|didier|gerard|g[eé]rard|fabrice|thierry|alain|andrew|william|guy|davis|tony|jason|roger|steffan|connor|elliot|noah|sebastien|s[eé]bastien|lucien|maxime|xavier)\b/i;
export const FEMALE_RE = /\b(female|femme|am[eé]lie|audrey|aur[eé]lie|julie|marie|c[eé]line|hortense|virginie|denise|elo[iï]se|vivienne|brigitte|zira|hazel|susan|libby|sonia|samantha|karen|moira|tessa|fiona|victoria|alice|serena|kate|emma|jenny|aria|ava|allison|joanna|amy|salli|kimberly|ivy|l[eé]a|chantal|sylvie|charlotte|elsa|catherine|clara|ana|natasha|maisie|mia|sara|jessa|michelle|nancy|monica|isabelle|josephine|yvette|coralie|jacqueline|ariane)\b/i;

const REGION = { fr: "fr-fr", en: "en-gb" };
export const normLang = l => String(l || "").toLowerCase().replace(/_/g, "-");
const baseOf = l => normLang(l).split("-")[0];
const nameOf = v => `${v?.name || ""} ${v?.voiceURI || ""}`;

// score d'une voix pour une langue de jeu (fr | en) ; -Infinity si autre langue
export function scoreVoice(v, lang) {
  if (!v || typeof v !== "object") return -Infinity;
  const L = lang === "en" ? "en" : "fr";
  const vl = normLang(v.lang);
  if (baseOf(vl) !== L) return -Infinity;
  const n = nameOf(v);
  let s = vl === REGION[L] ? 40 : 20;
  if (L === "en" && vl === "en-us") s += 10;     // deuxième meilleur accent anglais
  if (QUALITY_RE.test(n)) s += 15;
  if (v.localService) s += 8;
  if (MALE_RE.test(n)) s += 6;
  if (NOVELTY_RE.test(n)) s -= 50;
  return s;
}

export function rankVoices(list, lang) {
  if (!Array.isArray(list)) return [];
  return list.map(v => ({ v, s: scoreVoice(v, lang) })).filter(x => x.s > -Infinity)
    .sort((a, b) => b.s - a.s || String(a.v.name).localeCompare(String(b.v.name)))
    .map(x => x.v);
}

// voix du commentateur : choix enregistré (s'il existe encore et parle la bonne langue), sinon la mieux classée
export function pickVoice(list, lang, uri = null) {
  const ranked = rankVoices(list, lang);
  if (uri) { const u = ranked.find(v => v.voiceURI === uri || v.name === uri); if (u) return u; }
  return ranked[0] || null;
}

// voix féminines par défaut de Chrome dont le nom ne dit pas le genre
export const KNOWN_FEMALE_RE = /google fran[cç]ais|google us english/i;
// genre apparent d'une voix d'après son nom : 0 masculine, 1 inconnu, 2 féminine
export function voiceGender(v) {
  const n = nameOf(v);
  if (MALE_RE.test(n)) return 0;
  return FEMALE_RE.test(n) || KNOWN_FEMALE_RE.test(n) ? 2 : 1;
}

// réserve des voix de joueurs (au plus 4, sans voix gadget) : les 16 scientifiques sont des hommes, donc voix
// masculines puis de genre inconnu, sans celle du commentateur ; une voix féminine n'y entre que s'il n'existe
// aucune autre voix dans la langue (sinon, mieux vaut partager la voix du commentateur : la hauteur et le débit
// de chaque profil font la différence). Avant, la réserve se complétait avec des voix féminines dès qu'il y avait
// moins de 4 voix masculines (ex. Windows : « Merci bien ! » de Théo dit par Microsoft Hortense).
export function playerVoicePool(list, lang, commentator = null) {
  const ranked = rankVoices(list, lang).filter(v => scoreVoice(v, lang) > 0);
  const byGender = [...ranked].sort((a, b) => voiceGender(a) - voiceGender(b) || ranked.indexOf(a) - ranked.indexOf(b));
  const notCom = v => !commentator || (v !== commentator && v.voiceURI !== commentator.voiceURI);
  const notFemale = v => voiceGender(v) < 2;
  for (const keep of [v => notFemale(v) && notCom(v), notFemale, notCom, () => true]) {
    const pool = byGender.filter(keep);
    if (pool.length) return pool.slice(0, 4);
  }
  return [];
}
export const assignVoice = (pool, idx) => (pool && pool.length ? pool[(Math.abs(idx | 0)) % Math.min(4, pool.length)] : null);

// ── Adaptateur speechSynthesis ──────────────────────────────────
export const VOICE_POLL_MS = 250, VOICE_POLL_FOR_MS = 2000, WATCHDOG_MS = 45000;
// Chien de garde (moteur bloqué, onend jamais reçu) : durée estimée de la ligne — 90 ms par caractère au débit 1
// (la parole réelle est plus rapide, ≈ 70 ms) divisé par le débit — + 2 s, plafond absolu WATCHDOG_MS. Il ne coupe
// jamais une ligne normale, même longue et à débit lent (ligne de but de 151 caractères à ×0,7 ≈ 15,4 s ; l'ancien
// plafond fixe de 12 s la coupait en pleine phrase).
export const watchdogMs = (len, rate = 1) => {
  const r = typeof rate === "number" && Number.isFinite(rate) && rate > 0 ? Math.max(0.5, rate) : 1;
  return Math.min(WATCHDOG_MS, 2000 + (90 * Math.max(0, len | 0)) / r);
};
const GESTURES = ["pointerdown", "keydown", "touchstart"];
const KEEP = new Set(); // énoncés en cours : référence forte (bizarrerie 1)

export function createSpeech(env = {}) {
  const win = "window" in env ? env.window : typeof window !== "undefined" ? window : null;
  const synth = "synth" in env ? env.synth : win?.speechSynthesis || null;
  const Utterance = "Utterance" in env ? env.Utterance : win?.SpeechSynthesisUtterance || null;
  const timers = { setTimeout: env.setTimeout || ((f, ms) => setTimeout(f, ms)), clearTimeout: env.clearTimeout || (h => clearTimeout(h)) };
  const available = !!(synth && typeof synth.speak === "function" && typeof Utterance === "function");
  let list = [], current = null, pollH = null, pollUntil = 0, cancelTick = false, primed = false, seq = 0;
  const listeners = new Set();
  const nowMs = env.now || (() => Date.now());

  function readVoices() {
    let v = [];
    try { v = synth.getVoices() || []; } catch { v = []; }
    const changed = v.length !== list.length || v.some((x, i) => x !== list[i]);
    list = Array.from(v);
    if (changed) for (const f of listeners) { try { f(list); } catch { /* abonné défaillant */ } }
    return list;
  }
  function poll() {
    pollH = null;
    readVoices();
    if (!list.length && nowMs() < pollUntil) pollH = timers.setTimeout(poll, VOICE_POLL_MS);
  }
  const onVoicesChanged = () => readVoices();
  if (available) {
    try {
      if (typeof synth.addEventListener === "function") synth.addEventListener("voiceschanged", onVoicesChanged);
      else synth.onvoiceschanged = onVoicesChanged;
    } catch { /* rien */ }
    pollUntil = nowMs() + VOICE_POLL_FOR_MS;
    poll();
  }

  // iOS : amorcer la synthèse pendant le premier geste (énoncé vide, muet)
  const onGesture = () => { prime(); };
  function prime() {
    if (primed || !available) return;
    primed = true;
    if (win && typeof win.removeEventListener === "function") for (const e of GESTURES) win.removeEventListener(e, onGesture, { capture: true });
    try { if (!synth.speaking && !synth.pending) { const u = new Utterance(""); u.volume = 0; synth.speak(u); } } catch { /* rien */ }
  }
  if (available && win && typeof win.addEventListener === "function") for (const e of GESTURES) win.addEventListener(e, onGesture, { capture: true, passive: true });

  function finish(rec, ok) {
    if (!rec || rec.done) return;
    rec.done = true;
    timers.clearTimeout(rec.watch);
    KEEP.delete(rec.u);
    if (current === rec) current = null;
    try { rec.onend?.(ok); } catch { /* rien */ }
  }

  return {
    available,
    voices: () => (available ? (list.length ? list : readVoices()) : []),
    onVoices(fn) { if (typeof fn !== "function") return () => {}; listeners.add(fn); return () => listeners.delete(fn); },
    get speaking() { return !!current || (available && !!(synth.speaking || synth.pending)); },
    prime,
    // énoncé : { lang, voice, rate, pitch, volume, onstart, onend(ok), onboundary(e) } ; renvoie un identifiant ou null.
    // onboundary : frontières de mots / phrases quand la voix les fournit (voix locales ; souvent absentes des voix en
    // ligne) — synchronisation labiale des répliques, simple absence d'effet sinon
    speak(text, o = {}) {
      if (!available) return null;
      const t = String(text || "").slice(0, MAX_SPEECH_CHARS + 20).trim();
      if (!t) return null;
      let u;
      try { u = new Utterance(t); } catch { return null; }
      const clamp = (v, a, b, d) => (typeof v === "number" && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d);
      // chaque propriété séparément : une voix refusée par le navigateur ne doit pas faire perdre le volume (B4),
      // le débit ni la hauteur
      const set = (k, v) => { try { u[k] = v; return true; } catch { return false; } };
      set("lang", o.lang === "en" ? "en-GB" : "fr-FR");
      if (o.voice && set("voice", o.voice) && o.voice.lang) set("lang", o.voice.lang);
      set("rate", clamp(o.rate, 0.5, 2, 1)); set("pitch", clamp(o.pitch, 0, 2, 1)); set("volume", clamp(o.volume, 0, 1, 1));
      const rec = { id: ++seq, u, done: false, onend: o.onend, watch: null };
      const est = watchdogMs(t.length, u.rate || 1);
      u.onstart = () => { try { o.onstart?.(); } catch { /* rien */ } };
      if (typeof o.onboundary === "function") u.onboundary = e => { if (!rec.done) { try { o.onboundary(e); } catch { /* rien */ } } };
      u.onend = () => finish(rec, true);
      u.onerror = () => finish(rec, false);
      if (current) { const old = current; current = null; finish(old, false); }
      current = rec;
      KEEP.add(u);
      // bizarrerie 5 : moteur bloqué (onend jamais reçu) → on le débloque et la ligne se termine
      rec.watch = timers.setTimeout(() => {
        if (rec.done) return;
        if (current === rec) current = null;
        try { if (synth.speaking || synth.pending) { synth.cancel(); cancelTick = true; timers.setTimeout(() => { cancelTick = false; }, 0); } } catch { /* rien */ }
        finish(rec, false);                             // une seule fois, même si cancel() a rappelé onerror
      }, est);
      const go = () => {
        if (rec.done) return;
        try { if (synth.paused) synth.resume(); synth.speak(u); } catch { finish(rec, false); }
      };
      // bizarrerie 2 : jamais cancel() puis speak() dans le même tour
      if (cancelTick || synth.speaking || synth.pending) {
        if (!cancelTick) { try { synth.cancel(); } catch { /* rien */ } }
        timers.setTimeout(go, 0);
      } else go();
      return rec.id;
    },
    cancel() {
      if (!available) return;
      const rec = current; current = null;
      try { synth.cancel(); } catch { /* rien */ }
      cancelTick = true;
      timers.setTimeout(() => { cancelTick = false; }, 0);
      finish(rec, false);
    },
    dispose() {
      if (pollH != null) timers.clearTimeout(pollH);
      listeners.clear();
      if (available) {
        try { if (typeof synth.removeEventListener === "function") synth.removeEventListener("voiceschanged", onVoicesChanged); } catch { /* rien */ }
        if (win && typeof win.removeEventListener === "function") for (const e of GESTURES) win.removeEventListener(e, onGesture, { capture: true });
      }
    },
  };
}
