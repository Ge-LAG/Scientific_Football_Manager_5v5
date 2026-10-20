// Liaison des entrées de l'Arène avec le serveur (module sans rendu, testé sans navigateur) :
// - bits envoyés : menu ouvert ou fin de match = aucun bouton, ni maintenu ni ponctuel (B10) ;
// - passer le ralenti d'un but : la touche est consommée (Échap ne rouvre pas le menu, la passe ne part pas, B11) ;
// - renvoi périodique de l'entrée maintenue : le serveur neutralise une entrée sans nouvelle depuis ~500 ms (B4) ;
// - entrée « neutre » immédiate (idle) quand l'onglet est masqué, la page quittée, le match fini ou la vue fermée (B4) :
//   le serveur relâche tout et annule un tir en cours de charge au lieu de le frapper.
import { BTN } from "../../shared/rooms/arenaRoom.js";

export const KEEPALIVE_MS = 150;
// bits maintenus (renvoyés pour garder l'entrée « fraîche » côté serveur) ; les autres sont des fronts
export const HELD_BITS = BTN.sprint | BTN.shoot | BTN.press | BTN.aimFace;
const EDGE_BITS = [["pass", BTN.pass], ["lob", BTN.lob], ["tackle", BTN.tackle], ["pu1", BTN.pu], ["pu2", BTN.pu2], ["call", BTN.call]];
export const REPLAY_SKIP_EDGES = ["pass", "shootPress", "menu"];
const defaultNow = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

// Bits du message a.in. skill = appui du geste technique libéré par le tampon (skillAssist).
export function inputBits({ sprint = false, press = false, shoot = false, edges = null, skill = false, aimFace = false, uiBlocked = false } = {}) {
  let b = aimFace ? BTN.aimFace : 0;
  if (uiBlocked) return b;
  if (sprint) b |= BTN.sprint;
  if (press) b |= BTN.press;
  if (shoot) b |= BTN.shoot;
  if (skill) b |= BTN.skill;
  for (const [e, bit] of EDGE_BITS) if (edges?.has(e)) b |= bit;
  return b;
}

// Pendant le ralenti : la passe, le tir ou le menu le passent, et la touche ne sert à rien d'autre.
export function takeReplaySkip(edges) {
  let hit = false;
  for (const e of REPLAY_SKIP_EDGES) if (edges.delete(e)) hit = true;
  return hit;
}

// canSend : un joueur contrôlé (vue interactive) ; keepAliveOn : match en cours (pas de renvoi après la fin).
export function createInputLink({ send, canSend = () => true, keepAliveOn = () => true, onNeutral = null, onHidden = null, now = defaultNow,
  keepaliveMs = KEEPALIVE_MS, timers = globalThis, doc = globalThis.document, win = globalThis.window } = {}) {
  let last = null, lastAt = -Infinity, closed = false;
  const out = msg => { send(msg); last = msg; lastAt = now(); return msg; };
  // renvoi des bits maintenus et de la direction, entre deux images aussi (rendu lent : images > 0,5 s)
  function keepAlive() {
    if (closed || !last || last.idle || !canSend() || !keepAliveOn() || now() - lastAt <= keepaliveMs) return false;
    out({ ...last, b: last.b & HELD_BITS });
    return true;
  }
  function neutral() {
    if (closed || !canSend()) return null;
    const msg = { mx: 0, mz: 0, aim: last?.aim ?? 0, b: 0, idle: true };
    try { out(msg); } catch { last = msg; lastAt = now(); } // connexion fermée
    try { onNeutral?.(msg); } catch { /* affichage facultatif */ }
    return msg;
  }
  const timer = timers.setInterval?.(() => { if (!doc?.hidden) keepAlive(); }, keepaliveMs);
  const onVisibility = () => { if (doc?.hidden && neutral()) onHidden?.(); };
  const onPageHide = () => { neutral(); };
  doc?.addEventListener?.("visibilitychange", onVisibility);
  win?.addEventListener?.("pagehide", onPageHide);
  return {
    send: out, keepAlive, neutral,
    get last() { return last; },
    get lastAt() { return lastAt; },
    dispose() {
      if (closed) return; closed = true;
      timers.clearInterval?.(timer);
      doc?.removeEventListener?.("visibilitychange", onVisibility);
      win?.removeEventListener?.("pagehide", onPageHide);
    },
  };
}
