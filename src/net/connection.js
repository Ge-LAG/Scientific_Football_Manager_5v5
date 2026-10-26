// Connexions de jeu : en ligne (WebSocket vers le serveur) ou locale (lobby exécuté dans le navigateur, solo contre bots).
// Les deux exposent la même interface : send(msg), subscribe(fn) → désabonnement, close(), kind.
import { Lobby } from "../../shared/lobby.js";
import { PROTOCOL_VERSION } from "../../shared/protocol.js";
import { profileFrames } from "../../shared/profile.js";
import { APP_VERSION, noteServerBuild } from "./version.js";

// Diffuseur : les messages reçus avant le premier abonné sont conservés puis rejoués (évite de perdre room.joined).
function emitter() {
  const subs = new Set(); let backlog = [];
  const emit = m => { if (!subs.size) { backlog.push(m); if (backlog.length > 200) backlog.shift(); return; } for (const f of [...subs]) { try { f(m); } catch (e) { console.error(e); } } };
  const subscribe = f => { subs.add(f); if (backlog.length) { const b = backlog; backlog = []; queueMicrotask(() => b.forEach(emit)); } return () => subs.delete(f); };
  return { subs, emit, subscribe };
}

export function createLocalConnection({ pseudo = "Joueur", club = null, getProfile = null } = {}) {
  const ev = emitter();
  const lobby = new Lobby({ closeDelayMs: 1000 });
  const client = { id: "local", pseudo, guestId: "local0000", club, send: m => queueMicrotask(() => ev.emit(m)) };
  lobby.connect(client);
  if (typeof window !== "undefined") window.__llLocal = lobby; // inspection (diagnostic) : parties locales uniquement, sans XP ni classement
  if (getProfile) lobby.handle("local", JSON.parse(JSON.stringify({ t: "profile", ...getProfile() })));
  queueMicrotask(() => ev.emit({ t: "welcome", id: "local", pseudo, guest: true, local: true }));
  return {
    kind: "local", status: "open", rtt: 0,
    send: m => lobby.handle("local", JSON.parse(JSON.stringify(m))),
    subscribe: ev.subscribe,
    close: () => { lobby.disconnect("local"); lobby.shutdown(); },
    lobby,
  };
}

// File d'attente hors ligne (B8) : messages envoyés avant le welcome d'une (re)connexion, rejoués ensuite. Les messages
// transitoires n'y entrent pas (une entrée de l'Arène vieille de 8 s ne veut plus rien dire, et 240 trames a.in à
// 30 Hz dépassaient la rafale admise par le serveur, qui jetait alors aussi de vraies commandes) ; le profil non plus
// (il est renvoyé en entier à chaque welcome). La file est bornée : les plus anciens messages tombent.
export const QUEUE_MAX = 64;
export const UNQUEUED = new Set(["a.in", "ping", "room.list", "emote", "profile"]);
export function enqueue(queue, m, max = QUEUE_MAX) {
  if (!m || UNQUEUED.has(m.t)) return queue;
  queue.push(m);
  if (queue.length > max) queue.splice(0, queue.length - max);
  return queue;
}

export const reconnectDelay = retry => Math.min(8000, 500 * 2 ** retry);

// options : token, guestId, name, onStatus, getProfile (profil complet, envoyé en trames à chaque welcome),
// localize(msg) (pseudos d'invités traduits, B9), onRevoked() (sessions du compte révoquées, code 4001 : B13) ;
// injections pour les tests : WebSocketImpl, location, storage, backoff
export function createWsConnection({ token = null, guestId = null, name = "", onStatus, getProfile = null, localize = null, onRevoked = null,
  WebSocketImpl = globalThis.WebSocket, location: loc = globalThis.location, storage = globalThis.localStorage, backoff = reconnectDelay } = {}) {
  const ev = emitter();
  const url = `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}/ws`;
  let ws = null, closed = false, retry = 0, queue = [], welcome = null, rejoin = null, outdated = false;
  const conn = {
    kind: "online", status: "connecting", rtt: 0.08, send, subscribe: ev.subscribe, close,
    get welcome() { return welcome; }, get outdated() { return outdated; }, get queued() { return queue.length; },
    setRejoin: code => { rejoin = code; },
    setToken: t => { token = t || null; }, // nouveau jeton (changement de mot de passe) : utilisé au prochain hello
  };
  // mesure du ping (moyenne glissante) : sert à compenser la latence dans la prédiction de l'Arène
  const pinger = setInterval(() => { if (ws && ws.readyState === 1 && welcome) ws.send(JSON.stringify({ t: "ping", c: performance.now() })); }, 2000);

  function setStatus(s) { conn.status = s; onStatus?.(s); ev.emit({ t: "conn.status", status: s }); }
  function open() {
    setStatus(retry ? "reconnecting" : "connecting");
    const sock = ws = new WebSocketImpl(url);
    sock.onopen = () => { sock.send(JSON.stringify({ t: "hello", token, guestId, name, proto: PROTOCOL_VERSION, app: APP_VERSION })); };
    sock.onmessage = e => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === "welcome") {
        // A2 : protocole différent (serveur mis à jour) → « Nouvelle version — recharger », plus aucune reconnexion
        if (m.outdated || (typeof m.proto === "number" && m.proto !== PROTOCOL_VERSION)) {
          outdated = true; closed = true; clearInterval(pinger); queue = []; rejoin = null;
          noteServerBuild({ proto: m.proto, version: m.version, commit: m.commit, outdated: true });
          setStatus("outdated");
          // demande de salle en attente (création, jonction, reprise) : abandonnée proprement — sans cet événement,
          // « Connexion à la salle… » restait affiché sous le bandeau (correctif de revue)
          ev.emit({ t: "room.closed", reason: "outdated" });
          try { sock.close(); } catch { /* déjà fermée */ }
          return;
        }
        welcome = m; retry = 0; setStatus("open");
        noteServerBuild({ proto: m.proto, version: m.version, commit: m.commit });
        if (m.guestId) { guestId = m.guestId; try { storage?.setItem("ll.guestId", m.guestId); } catch { /* stockage indisponible */ } }
        if (getProfile) for (const f of profileFrames(getProfile())) sock.send(JSON.stringify(f)); // avant de (re)joindre une salle (B1 : découpé)
        if (rejoin) sock.send(JSON.stringify({ t: "room.join", code: rejoin }));
        const q = queue; queue = [];
        for (const x of q) sock.send(JSON.stringify(x));
      }
      if (m.t === "pong") { const r = (performance.now() - m.c) / 1000; if (r >= 0 && r < 5) conn.rtt = conn.rtt * 0.7 + r * 0.3; return; }
      if (m.t === "room.joined") rejoin = m.code;
      if (m.t === "room.left" || m.t === "room.closed") rejoin = null;
      ev.emit(localize ? localize(m) : m);
    };
    sock.onclose = e => {
      if (ws !== sock) return; // ancienne socket
      welcome = null; // B8 : jusqu'au prochain welcome, les messages vont dans la file (le serveur n'a pas encore traité hello)
      if (closed) return;
      if (e?.code === 4001) { try { onRevoked?.(); } catch { /* rien */ } } // sessions révoquées : jeton à revérifier
      setStatus("reconnecting");
      const delay = Math.max(e?.code === 4001 ? 1000 : 0, backoff(retry++));
      setTimeout(() => !closed && open(), delay);
    };
    sock.onerror = () => {};
  }
  function send(m) { if (ws && ws.readyState === 1 && welcome) ws.send(JSON.stringify(m)); else if (!closed) queue = enqueue(queue, m); }
  function close() { closed = true; clearInterval(pinger); queue = []; if (!outdated) setStatus("closed"); try { ws?.close(); } catch { /* déjà fermé */ } }
  open();
  return conn;
}
