// Commentaire d'un match côté React (W-041 A4 / W-059) : branche les événements et l'état du HUD d'une vue de
// match sur le canal vocal unique, et expose le sous-titre courant. Utilisé par l'Arène (ArenaGame.jsx) et le
// Manager (MatchView.jsx) avec la même forme (événements du moteur unique). onBubble(slot, text, ms) : bulle de la
// réplique (vue 3D : showBubble) ; onLip(slot, strength) : impulsion de parole par mot (vue 3D : lipPulse).
//
//   const comm = useMatchCommentary({ t, lang, paused, getSlots: () => slots, teams, onBubble, onLip });
//   comm.event(ev) ; comm.hud(h) ; <Subtitles sub={comm.subtitle} label={t("comm.region")} />
//
// Module LÉGER : aucun import statique du canal vocal ni du moteur (MatchView.jsx est dans le paquet initial) ; la
// pile audio arrive par loader.js. Avant son chargement, les derniers événements (PENDING_MAX) et le dernier état du
// HUD sont gardés puis rejoués (HUD d'abord : le filtre de pertinence des répliques en dépend).
import { useEffect, useMemo, useRef, useState } from "react";
import { loadAudio, audioLoaded } from "./loader.js";
import { getPlayer } from "../../shared/data/content.js";

export const PENDING_MAX = 16;

// Liaison sans React (testée sous Node). live() → { t, lang, getSlots, teams, onBubble, onLip }, relu à chaque appel.
// env : { load, loaded } (loader.js par défaut), onSubtitle(sub)
export function bindMatchCommentary(live, { load = loadAudio, loaded = audioLoaded, onSubtitle } = {}) {
  let m = null, dead = false, paused = false, lastHud = null, offS = null, offB = null, offL = null;
  let q = [];
  const L = () => (typeof live === "function" ? live() || {} : {});
  const slotOf = s => (typeof L().getSlots === "function" ? L().getSlots()?.[s] : null);
  function start(mods) {
    if (dead || m || !mods || !mods.voice || typeof mods.commentator?.createMatchCommentary !== "function") return;
    const ch = mods.voice;
    // B12 : noms et équipes lus dans la composition EN DIRECT (un remplacement de personnage est suivi)
    m = mods.commentator.createMatchCommentary(ch, {
      getT: () => L().t, getLang: () => L().lang,
      charOf: s => slotOf(s)?.charId || null,
      teamOf: s => { const tm = slotOf(s)?.team; return tm === 0 || tm === 1 ? tm : null; },
      nameOf: s => getPlayer(slotOf(s)?.charId)?.nom || "",
      teamName: tm => L().teams?.[tm]?.name || "",
    });
    m.setPaused(paused);
    offS = ch.onSubtitle(s => { try { onSubtitle?.(s); } catch { /* rien */ } });
    offB = ch.onBubble((slot, text, ms) => { try { L().onBubble?.(slot, text, ms); } catch { /* rien */ } });
    offL = typeof ch.onLip === "function" ? ch.onLip((slot, w) => { try { L().onLip?.(slot, w); } catch { /* rien */ } }) : null;
    if (lastHud) m.hud(lastHud);
    for (const ev of q.splice(0)) m.event(ev);
    lastHud = null;
  }
  const now = loaded();
  if (now) start(now);
  else new Promise(r => r(load())).then(start, () => { /* hors ligne : pas de commentaire, aucune erreur */ });
  return {
    event(ev) { if (dead) return; if (m) return m.event(ev); q.push(ev); if (q.length > PENDING_MAX) q.shift(); },
    hud(h) { if (dead) return; if (m) return m.hud(h); lastHud = h; },
    setPaused(v) { paused = !!v; if (m) m.setPaused(paused); },
    get ready() { return !!m; },
    get pending() { return q.length; },
    dispose() {
      if (dead) return;
      dead = true; q = []; lastHud = null;
      try { offS?.(); offB?.(); offL?.(); } catch { /* rien */ }
      if (m) m.dispose();
      m = null;
    },
  };
}

export function useMatchCommentary({ t, lang, paused = false, getSlots, teams, onBubble, onLip }) {
  const [subtitle, setSubtitle] = useState(null);
  const live = useRef({});
  live.current = { t, lang, getSlots, teams, onBubble, onLip };
  const bindRef = useRef(null);
  useEffect(() => {
    const b = bindMatchCommentary(() => live.current, { onSubtitle: setSubtitle });
    bindRef.current = b;
    return () => { b.dispose(); bindRef.current = null; setSubtitle(null); };
  }, []);
  useEffect(() => { bindRef.current?.setPaused(paused); }, [paused]);
  const api = useMemo(() => ({
    event: ev => bindRef.current?.event(ev),
    hud: h => bindRef.current?.hud(h),
  }), []);
  return { ...api, subtitle };
}

// Sous-titre courant (pour les composants qui ne pilotent pas de match, ex. un aperçu) ; null sinon.
export function useSubtitle() {
  const [s, setS] = useState(() => audioLoaded()?.voice?.subtitle ?? null);
  useEffect(() => {
    let off = null, dead = false;
    const sub = mods => { if (!dead && mods?.voice) { setS(mods.voice.subtitle ?? null); off = mods.voice.onSubtitle(setS); } };
    const m = audioLoaded();
    if (m) sub(m); else loadAudio().then(sub, () => {});
    return () => { dead = true; if (off) off(); };
  }, []);
  return s;
}
