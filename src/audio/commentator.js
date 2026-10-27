// Canal vocal de l'application (W-041 + W-059) : UN commentateur et les répliques des joueurs se partagent la
// synthèse vocale du navigateur (une seule voix à la fois), avec sous-titres et bulles.
//
//   file de priorités (commentary.js) ─┐                     ┌─► speechSynthesis (voices.js) : voix choisie, débit,
//   répliques des joueurs (barks.js) ──┼─► canal (tick 150 ms)┤    volume = général × voix (mix.js), atténuation
//                                      │                     │    de la foule et de la musique pendant la parole
//                                      │                     ├─► sous-titres : onSubtitle(sub | null)  (toujours
//                                      │                     │    alimentés si activés, même sans voix)
//                                      │                     └─► bulles : onBubble(slot, text, ms)
//
// Portes : voix coupée (`voice` = false), sourdine, volume 0, onglet masqué, synthèse absente → rien n'est dit,
// la file continue de rythmer les sous-titres (durée de lecture). Pause solo : la parole s'arrête et la file
// attend (les lignes trop vieilles expirent). Seul un but coupe une ligne (ou une réplique) en cours.
//
// Ordre d'un même événement : la réaction du joueur d'abord (réplique courte, si la voix est libre), puis la ligne
// du commentateur, qui attend la fin de la réplique (sa durée de vie est allongée d'autant) ; un but, lui, passe
// toujours en premier et la célébration n'est alors qu'une bulle. Sans cet ordre, la ligne du même événement
// (power-up : priorité 50) occupait la voix et la réplique expirait : en mode « few », aucune réplique n'était
// jamais dite sur un vrai match de bots (0 pour 28 power-ups ; test « vrai match de bots » de
// tests/audio-commentator.test.js).
//
// ── API d'intégration (Arène : ArenaGame.jsx via useMatchCommentary ; Manager : vague 2) ─────────────────────
//   const channel = getVoiceChannel();               // singleton de l'application
//   channel.setSettings(settings)                     // voice, subtitles, voiceRate, voiceFr, voiceEn, barks,
//                                                     // reducedAudio / reducedFx (appelé par la session)
//   const off = channel.onSubtitle(sub => …)          // sub = { id, text, prio, kind } | null
//   const offB = channel.onBubble((slot, text, ms) => view.showBubble?.(slot, text, ms))   // bulle 3D (vague 2)
//   const offL = channel.onLip((slot, strength) => view.lipPulse?.(slot, strength))       // bouche de l'avatar (mots)
//   const match = createMatchCommentary(channel, {
//     getT: () => t, getLang: () => lang,             // i18n courante
//     charOf: slot => charId, teamOf: slot => 0|1,     // composition EN DIRECT (pas celle du début : B12)
//     nameOf: slot => nom affiché, teamName: team => nom du club, puName: (puId, slot) => nom du power-up,
//   });
//   match.event(ev)        // chaque événement du moteur (sim.js : GOAL, SAVE, SHOT, POWERUP, CALL, FOUL, …)
//   match.hud({ mySlot, owner, phase, clock, half, score, players: [{x, z}], ball: [x, z], speed })
//   match.setPaused(bool)  // pause solo
//   match.dispose()        // fin du match : file vidée, parole coupée, sous-titre retiré
//   Manager (vague 2) : même appel avec speed = 1/2/4 dans hud() (×2/×4 : lignes ≥ 60 et répliques
//   « célébration » / « power-up » seulement). La façade historique voice.js speak() (vague 1) est supprimée depuis
//   l'intégration (audio B11) : l'Arène et le Manager passent tous deux par useMatchCommentary.

import { createCommentaryQueue, normVoiceSettings, subtitleMs, PRIO, PREEMPT_PRIO, HALFTIME_GRACE_MS } from "./commentary.js";
import { createBarkScheduler, barksForEvent, barkMode, BUBBLE_MS } from "./barks.js";
import { lineForEvent } from "./commentaryLines.js";
import { toSpeech } from "./speech.js";
import { createSpeech, pickVoice, playerVoicePool, assignVoice, watchdogMs } from "./voices.js";
import { resolveReducedAudio } from "./mix.js";
import { voiceProfile } from "../../shared/data/voices.js";
import { getPlayer, getPowerUp, pText, puText } from "../../shared/data/content.js";
import { getAudioEngine } from "./engine.js";
import { reducedFxOn } from "../ui/reducedFx.js";

export const TICK_MS = 150;
export const LINGER_MS = 700;      // le sous-titre reste un peu après la fin de la voix
export const BARK_GAIN = 0.85;     // répliques un peu sous le commentateur
export const BARK_MAX_MS = 3000;   // chien de garde minimal d'une réplique (allongé selon sa longueur et son débit)
export const BARK_LATENCY_MS = 600; // délai de démarrage d'une voix (voix en ligne : jusqu'à ~0,5 s)
// durée estimée d'une réplique (démarrage + ~80 ms par caractère au débit 1) : temps pendant lequel une ligne du
// commentateur mise en attente derrière elle garde sa chance
export const barkEstMs = (len, rate = 1) => BARK_LATENCY_MS + (80 * Math.max(0, len | 0)) / (typeof rate === "number" && rate > 0 ? Math.max(0.5, rate) : 1);

const fin = v => typeof v === "number" && Number.isFinite(v);
// amplitude d'une impulsion de parole : mot long → bouche plus ouverte (charLength, sinon mot lu à charIndex)
export function lipStrength(e, text = "") {
  let n = fin(e?.charLength) && e.charLength > 0 ? e.charLength : 0;
  if (!n && fin(e?.charIndex)) n = (/^[\p{L}\p{N}'’-]+/u.exec(String(text).slice(e.charIndex))?.[0] || "").length;
  return Math.max(0.45, Math.min(1, 0.45 + 0.09 * (n || 4)));
}

export function createVoiceChannel(env = {}) {
  const engineOf = typeof env.engine === "function" ? env.engine : () => env.engine || null;
  const speech = env.speech || createSpeech(env.speechEnv || {});
  const nowMs = env.now || (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  const timers = {
    setInterval: env.setInterval || ((f, ms) => setInterval(f, ms)), clearInterval: env.clearInterval || (h => clearInterval(h)),
    setTimeout: env.setTimeout || ((f, ms) => setTimeout(f, ms)), clearTimeout: env.clearTimeout || (h => clearTimeout(h)),
  };
  const reducedFx = env.reducedFx || (() => false);
  const queue = createCommentaryQueue(env.queue);
  const barks = createBarkScheduler(env.barks);
  let st = normVoiceSettings({}), reduced = false, muteFlag = false;
  let ctx = { mySlot: null, myTeam: null, owner: -1, focus: null, speed: 1 };
  let active = null, paused = false, tickH = null, subtitle = null, subH = null, seq = 0, disposed = false;
  const subL = new Set(), bubL = new Set(), lipL = new Set();

  const volume = () => { try { const e = engineOf(); return e ? Math.max(0, Math.min(1, e.speechVolume())) : 1; } catch { return 0; } };
  const duck = v => { try { engineOf()?.duck(v); } catch { /* rien */ } };
  const speakable = () => speech.available && st.voice && !paused && volume() > 0;
  const voicesFor = lang => { try { return speech.voices(); } catch { return []; } };
  const commentatorVoice = lang => pickVoice(voicesFor(lang), lang, lang === "en" ? st.voiceEn : st.voiceFr);

  function emitSub(s) {
    subtitle = s;
    for (const f of subL) { try { f(s); } catch { /* abonné défaillant */ } }
  }
  function showSub(item, id) {
    if (subH != null) { timers.clearTimeout(subH); subH = null; }
    if (!st.subtitles || item.subtitle === false) { if (subtitle) emitSub(null); return; }
    emitSub({ id, text: item.text, prio: item.prio, kind: item.kind || null });
  }
  function hideSub(id, after = 0) {
    if (!subtitle || subtitle.id !== id) return;
    if (subH != null) timers.clearTimeout(subH);
    subH = timers.setTimeout(() => { subH = null; if (subtitle && subtitle.id === id) emitSub(null); }, after);
  }
  function emitBubble(slot, text, ms) { for (const f of bubL) { try { f(slot, text, ms); } catch { /* rien */ } } }
  // synchronisation labiale (intégration vague 2 : I2) : une impulsion par frontière de mot de la réplique en cours
  let lips = 0;
  function emitLip(slot, strength) { lips++; for (const f of lipL) { try { f(slot, strength); } catch { /* rien */ } } }

  function finish(id) {
    if (!active || active.id !== id) return;
    const a = active; active = null;
    if (a.kind === "line") { queue.ended(nowMs()); hideSub(a.id, a.real ? LINGER_MS : 0); }
    if (a.real) duck(false);
    ensureTick();
  }
  function stopActive() {
    if (!active) return;
    const a = active; active = null;                    // avant cancel() : son onend est alors ignoré
    if (a.real) { try { speech.cancel(); } catch { /* rien */ } duck(false); }
    if (a.kind === "line") { queue.ended(nowMs()); hideSub(a.id, 0); }
  }

  function startLine(item, t) {
    queue.started(item, t);
    const id = ++seq, lang = item.lang === "en" ? "en" : "fr";
    const real = speakable();
    const text = real ? item.speech || toSpeech(item.text, lang) : "";
    // filet de sécurité au-delà du chien de garde de l'adaptateur (proportionnel à la longueur et au débit : une longue
    // ligne dite lentement n'est jamais abandonnée en pleine phrase)
    active = { id, kind: "line", item, real, start: t, until: t + (real ? watchdogMs(text.length, st.voiceRate) + 1000 : subtitleMs(item.text)) };
    showSub(item, id);
    if (!real) return;
    const r = speech.speak(text, {
      lang, voice: commentatorVoice(lang), rate: st.voiceRate, pitch: 1, volume: volume(),
      onstart: () => { if (active && active.id === id && active.real) duck(true); },
      onend: () => { if (active && active.id === id && active.real) finish(id); },
    });
    if (r == null && active && active.id === id) { active.real = false; active.until = t + subtitleMs(item.text); }
  }
  function startBark(b, t) {
    const id = ++seq, lang = b.lang === "en" ? "en" : "fr";
    barks.spoke(b, t);
    const prof = voiceProfile(b.charId);
    const pool = playerVoicePool(voicesFor(lang), lang, commentatorVoice(lang));
    // texte prononcé normalisé comme le commentaire (« Ctrl+Z », « 100 % » dans les noms de power-up) ; la bulle
    // garde le texte affiché
    const text = toSpeech(b.text, lang) || b.text;
    const rate = Math.max(0.6, Math.min(1.8, prof.rate * st.voiceRate / 1.1));
    // filet de sécurité proportionnel (un cri « slogan ! power-up ! » de 45 caractères dure plus de 3 s avec une
    // voix en ligne : l'ancien plafond fixe le laissait couper en pleine phrase par la ligne suivante)
    active = { id, kind: "bark", item: b, real: true, start: t, est: barkEstMs(text.length, rate), until: t + Math.max(BARK_MAX_MS, watchdogMs(text.length, rate) + 1000) };
    const r = speech.speak(text, {
      lang, voice: assignVoice(pool, prof.voiceIdx), pitch: prof.pitch, rate,
      volume: volume() * prof.vol * BARK_GAIN,
      onstart: () => { if (active && active.id === id && active.real) duck(true); },
      // frontières de mots (si la voix les fournit) → impulsions de la bouche de l'avatar qui parle
      onboundary: e => { if (active && active.id === id && active.real && Number.isInteger(b.slot) && (!e?.name || e.name === "word")) emitLip(b.slot, lipStrength(e, text)); },
      onend: () => { if (active && active.id === id && active.real) finish(id); },
    });
    if (r == null && active && active.id === id) active = null;
  }

  const barkCtx = t => ({
    now: t, mode: st.barks, reduced, speed: ctx.speed, speech: speech.available, voiceOn: st.voice, muted: muteFlag, volume: volume(),
    speaking: !!active, mySlot: ctx.mySlot, myTeam: ctx.myTeam, owner: ctx.owner, focus: ctx.focus,
    commentary: { maxPrio: queue.maxPrio(t), dueInMs: queue.dueIn(t) },
  });

  function tick() {
    if (disposed) return;
    const t = nowMs();
    if (active) {
      // B4 : sourdine, volume à 0 ou onglet masqué pendant une phrase → la voix se tait (le sous-titre reste)
      if (active.real && (volume() <= 0 || !st.voice)) {
        const a = active;
        a.real = false;                                   // onend de la phrase coupée ignoré
        if (a.kind === "bark") active = null; else a.until = a.start + subtitleMs(a.item.text);
        try { speech.cancel(); } catch { /* rien */ }
        duck(false);
      }
      if (active && t >= active.until) finish(active.id);
    }
    if (!paused) {
      const item = queue.next(t, { speaking: !!active });
      if (item) { if (active) stopActive(); startLine(item, t); }
      else if (!active) { const b = barks.poll(barkCtx(t)); if (b) startBark(b, t); }
    }
    if (!active && !queue.size && !barks.pending) stopTick();
  }
  function ensureTick() {
    if (tickH != null || disposed) return;
    tickH = timers.setInterval(tick, env.tickMs || TICK_MS);
  }
  function stopTick() { if (tickH != null) { timers.clearInterval(tickH); tickH = null; } }

  const channel = {
    get speech() { return speech; },
    get subtitle() { return subtitle; },
    get settings() { return { ...st }; },
    setSettings(s) {
      st = normVoiceSettings(s);
      let rfx = false;
      try { rfx = reducedFx(s); } catch { rfx = false; }
      reduced = resolveReducedAudio(s, rfx);
      muteFlag = !!(s && s.muted === true);
      if (!st.subtitles && subtitle) emitSub(null);
      if (st.barks === "off") barks.reset();
    },
    // fin d'une phase : les lignes de ce type encore en attente ont jusqu'à maintenant + ms pour commencer
    expire(kind, ms = 0) { return disposed ? 0 : queue.expire(kind, nowMs() + Math.max(0, fin(ms) ? ms : 0)); },
    // ligne de commentaire : { prio, text, key?, kind?, lang, ttl?, speech?, subtitle? } → résultat de la file
    say(item) {
      if (disposed || !item) return { accepted: false, reason: "disposed" };
      const t = nowMs();
      const it = { ...item, lang: item.lang === "en" ? "en" : "fr", at: t };
      // une réplique de joueur parle encore : la ligne attend sa fin sans vieillir pendant ce temps
      if (active && active.kind === "bark" && active.real && fin(active.est)) {
        const wait = Math.max(0, active.start + active.est - t);
        if (wait > 0) it.ttl = (fin(item.ttl) ? item.ttl : queue.ttlFor(item.prio)) + wait;
      }
      const r = queue.push(it, { now: t, speed: ctx.speed });
      if (r.accepted) { ensureTick(); tick(); }
      return r;
    },
    // réplique d'un joueur : { kind, slot, charId, team, text, lang, x?, z? } → { bubble, pending, spoken, reason }
    // (spoken : la réplique a pris la voix tout de suite)
    bark(b) {
      if (disposed || !b) return { bubble: false, pending: false, spoken: false, reason: "disposed" };
      const t = nowMs();
      const r = barks.offer({ ...b, at: t }, barkCtx(t));
      if (r.bubble) emitBubble(b.slot, b.text, BUBBLE_MS);
      const before = seq;
      if (r.pending) { ensureTick(); tick(); }
      return { ...r, spoken: !!(active && active.kind === "bark" && active.id > before) };
    },
    // contexte des répliques : joueur contrôlé, équipe, porteur, point suivi (spectateur), vitesse (Manager)
    setContext(c) {
      if (!c || typeof c !== "object") return;
      ctx = {
        mySlot: Number.isInteger(c.mySlot) ? c.mySlot : null, myTeam: c.myTeam === 0 || c.myTeam === 1 ? c.myTeam : null,
        owner: Number.isInteger(c.owner) ? c.owner : -1, focus: c.focus && fin(c.focus.x) && fin(c.focus.z) ? { x: c.focus.x, z: c.focus.z } : null,
        speed: fin(c.speed) && c.speed > 0 ? c.speed : 1,
      };
    },
    get context() { return { ...ctx }; },
    get barkMode() { return barkMode(st.barks, reduced); },
    get lastKey() { return queue.lastKey; },
    setPaused(v) {
      const p = !!v;
      if (p === paused) return;
      paused = p;
      if (p) { stopActive(); if (subtitle) emitSub(null); } else ensureTick();
    },
    get paused() { return paused; },
    // essai depuis les réglages : la file est vidée et la ligne est dite tout de suite
    test(text, lang = "fr") { channel.clear(); queue.reset(); return channel.say({ prio: PRIO.GOAL, text, lang, kind: "test", key: "test:" + (++seq), subtitle: false }); },
    clear() {
      queue.clear(); barks.reset();
      if (active) stopActive();
      if (subH != null) { timers.clearTimeout(subH); subH = null; }
      if (subtitle) emitSub(null);
      stopTick();
    },
    onSubtitle(fn) { if (typeof fn !== "function") return () => {}; subL.add(fn); return () => subL.delete(fn); },
    onBubble(fn) { if (typeof fn !== "function") return () => {}; bubL.add(fn); return () => bubL.delete(fn); },
    // impulsions de parole d'une réplique : fn(slot, strength 0..1), une par mot quand la voix fournit ses frontières
    onLip(fn) { if (typeof fn !== "function") return () => {}; lipL.add(fn); return () => lipL.delete(fn); },
    get lips() { return lips; },
    tick,
    debug() {
      return { settings: { ...st }, reduced, paused, active: active ? { kind: active.kind, real: active.real, text: active.item?.text } : null, queue: queue.items().map(i => ({ prio: i.prio, text: i.text })),
        subtitle, ticking: tickH != null, context: { ...ctx }, speech: speech.available, voices: (() => { try { return speech.voices().length; } catch { return 0; } })(), pendingBark: barks.pending?.text || null };
    },
    dispose() { channel.clear(); disposed = true; subL.clear(); bubL.clear(); lipL.clear(); try { speech.dispose?.(); } catch { /* rien */ } },
  };
  return channel;
}

// ── Commentaire d'un match : événements du moteur → lignes + répliques ─────────────────────────
export function createMatchCommentary(channel, o = {}) {
  const getT = typeof o.getT === "function" ? o.getT : () => k => k;
  const getLang = typeof o.getLang === "function" ? o.getLang : () => "fr";
  const rng = typeof o.rng === "function" ? o.rng : Math.random;
  const goals = new Map(), used = new Set();
  let hud = null, saves = 0, disposed = false;
  const charOf = s => (typeof o.charOf === "function" ? o.charOf(s) : null);
  const teamOf = s => (typeof o.teamOf === "function" ? o.teamOf(s) : null);
  const nameOf = s => (typeof o.nameOf === "function" ? o.nameOf(s) : getPlayer(charOf(s))?.nom) || "";
  const teamName = tm => (typeof o.teamName === "function" ? o.teamName(tm) : "") || "";
  const puName = (id, s) => {
    if (typeof o.puName === "function") return o.puName(id, s) || "";
    const pu = getPowerUp(id) || getPlayer(charOf(s))?.powerUp;
    return pu ? puText(pu, getLang()).nom : "";
  };
  const posOf = s => { const p = hud?.players?.[s]; return p && fin(p.x) && fin(p.z) ? { x: p.x, z: p.z } : null; };

  return {
    event(ev) {
      if (disposed || !ev || typeof ev !== "object" || ev.local) return;
      const lang = getLang();
      if (ev.type === "GOAL" && !ev.own && ev.slot >= 0) goals.set(ev.slot, (goals.get(ev.slot) || 0) + 1);
      if (ev.type === "SAVE") saves++;
      // seconde période relancée : le score de la mi-temps encore en attente (derrière l'annonce d'un but) n'est plus
      // annoncé passé le coup d'envoi — il le serait en plein jeu
      if (ev.type === "SECOND_HALF") channel.expire?.("HALFTIME", HALFTIME_GRACE_MS);
      const line = lineForEvent(ev, {
        t: getT(), lang, nameOf, teamName, puName, rng, goals, n: saves,
        domainOf: s => getPlayer(charOf(s))?.domaine || null,
        clock: hud?.clock, half: hud?.half, score: hud?.score, lastKey: channel.lastKey,
      });
      const list = barksForEvent(ev, {
        lang, mode: channel.barkMode, charOf, teamOf, nameOf, posOf, puName, rng, used,
        slogan: id => { const p = getPlayer(id); return p ? pText(p, lang).slogan : ""; },
      });
      // un but : la ligne d'abord (elle coupe tout) ; sinon la réaction du joueur d'abord, puis la ligne qui l'attend
      const goalFirst = !!line && line.prio >= PREEMPT_PRIO;
      if (goalFirst) channel.say({ ...line, lang });
      for (const b of list) channel.bark({ ...b, lang });
      if (line && !goalFirst) channel.say({ ...line, lang });
    },
    hud(h) {
      if (disposed || !h || typeof h !== "object") return;
      hud = h;
      const ms = Number.isInteger(h.mySlot) ? h.mySlot : null;
      channel.setContext({
        mySlot: ms, myTeam: ms != null ? teamOf(ms) : null, owner: h.owner,
        focus: Array.isArray(h.ball) ? { x: h.ball[0], z: h.ball[1] } : null, speed: h.speed,
      });
    },
    setPaused: v => channel.setPaused(v),
    dispose() { if (disposed) return; disposed = true; channel.setPaused(false); channel.clear(); channel.setContext({}); },
  };
}

let shared = null;
export function getVoiceChannel() {
  if (!shared) {
    // volume et atténuation : moteur audio unique ; mode réduit : suit les effets réduits comme le reste de l'audio
    shared = createVoiceChannel({ engine: () => getAudioEngine(), reducedFx: s => reducedFxOn(s) });
    if (typeof window !== "undefined") { try { window.__llVoice = shared; } catch { /* lecture seule */ } }
  }
  return shared;
}
