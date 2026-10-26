// Lobby : clients, salles, codes, partie rapide. Isomorphe (serveur Node et navigateur pour le solo).
import { ManagerRoom } from "./rooms/managerRoom.js";
import { ArenaRoom } from "./rooms/arenaRoom.js";
import { makeCode, BaseRoom } from "./rooms/base.js";
import { profileUpdate, combineProfileUpdates, applyProfileUpdate } from "./profile.js";

const ROOM_TYPES = new Map([["manager", ManagerRoom], ["arena", ArenaRoom]]);
const MAX_FAILED_JOINS = 20; // codes erronés par connexion
export const MAX_ROOMS = 500;
export const CREATE_INTERVAL_MS = 2000; // une création/recherche de salle toutes les 2 s par connexion
export const LIST_INTERVAL_MS = 2000;   // room.list : une réponse toutes les 2 s par connexion (B4)
export const PROFILE_INTERVAL_MS = 500; // profil : au plus 2 applications par seconde, mises à jour réunies

export class Lobby {
  /**
   * @param {{ onResults?: (entries)=>Promise<any[]>, closeDelayMs?: number, maxRooms?: number,
   *   maxRoomsPerOwner?: number, now?: () => number }} o
   * maxRoomsPerOwner (B7) : salles vivantes créées par un même propriétaire (adresse IP côté serveur, sinon identité).
   */
  constructor(o = {}) {
    this.rooms = new Map(); this.clients = new Map();
    this.onResults = o.onResults || null;
    this.closeDelayMs = o.closeDelayMs ?? 30000;
    this.maxRooms = o.maxRooms ?? MAX_ROOMS;
    this.maxRoomsPerOwner = o.maxRoomsPerOwner ?? Infinity;
    this.now = typeof o.now === "function" ? o.now : () => Date.now();
  }

  // client = { id, pseudo, userId?, guestId?, ip?, elo?, club?, send(msg) } — `ip` ne sort jamais du serveur
  connect(client) { this.clients.set(client.id, { client, room: null }); }

  disconnect(clientId) {
    const c = this.clients.get(clientId); if (!c) return;
    clearTimeout(c.profileTimer);
    if (c.room) c.room.leave(clientId); // déconnexion : la salle reste ouverte closeDelayMs (reconnexion possible)
    this.clients.delete(clientId);
  }

  handle(clientId, msg) {
    const c = this.clients.get(clientId); if (!c || !msg || typeof msg.t !== "string") return;
    const reply = m => c.client.send(m);
    switch (msg.t) {
      case "room.create": case "room.quick": {
        // anti-abus : une création/recherche de salle toutes les 2 s par connexion
        const now = this.now(); if (c.lastCreate && now - c.lastCreate < CREATE_INTERVAL_MS) return reply({ t: "error", code: "RATE_LIMITED" }); c.lastCreate = now;
        this.flushProfile(c); // le profil reçu juste avant (connexion) est appliqué avant d'entrer
        if (msg.t === "room.quick") return this.quick(c, msg);
        if (!ROOM_TYPES.has(msg.mode)) return reply({ t: "error", code: "BAD_MODE" });
        const err = this.creationError(c); if (err) return reply({ t: "error", code: err });
        this.enter(c, this.createRoom(msg.mode, msg.opts || {}, Lobby.ownerOf(c.client)));
        break;
      }
      case "room.join": {
        if ((c.failedJoins || 0) >= MAX_FAILED_JOINS) return reply({ t: "error", code: "RATE_LIMITED" });
        const room = this.rooms.get(String(msg.code || "").toUpperCase().trim().slice(0, 12));
        if (!room || room.closed) { c.failedJoins = (c.failedJoins || 0) + 1; return reply({ t: "error", code: "ROOM_NOT_FOUND" }); }
        this.flushProfile(c);
        this.enter(c, room);
        break;
      }
      case "room.leave": if (c.room) { const room = c.room; room.leave(clientId); c.room = null; reply({ t: "room.left" }); this.closeIfAbandoned(room); } break;
      case "room.list": { // diffusion coûteuse (toutes les salles publiques) : bornée par connexion (B4)
        const now = this.now(); if (c.lastList && now - c.lastList < LIST_INTERVAL_MS) break; c.lastList = now;
        reply({ t: "room.list", rooms: this.publicRooms() }); break;
      }
      case "ping": reply({ t: "pong", c: Number(msg.c) || 0 }); break;
      case "profile": { // apparences, power-ups et répartitions de SES scientifiques (nettoyés) — complet ou différentiel (B1)
        // au plus 2 applications par seconde ; les mises à jour reçues entre-temps sont RÉUNIES (aucune différence perdue)
        c.pendingProfile = combineProfileUpdates(c.pendingProfile, profileUpdate(msg));
        const wait = PROFILE_INTERVAL_MS - (this.now() - (c.lastProfile || 0));
        if (wait <= 0) { this.flushProfile(c); break; }
        if (!c.profileTimer) { c.profileTimer = setTimeout(() => { c.profileTimer = null; this.flushProfile(c); }, wait); c.profileTimer.unref?.(); }
        break;
      }
      default: if (c.room) c.room.handle(clientId, msg);
    }
  }

  // Applique la mise à jour de profil en attente (s'il y en a une) et prévient la salle courante.
  flushProfile(c) {
    if (c.profileTimer) { clearTimeout(c.profileTimer); c.profileTimer = null; }
    const u = c.pendingProfile; if (!u) return;
    c.pendingProfile = null; c.lastProfile = this.now();
    if (this.clients.get(c.client.id) !== c) return; // déconnecté entre-temps
    Object.assign(c.client, applyProfileUpdate(c.client, u));
    c.room?.onProfile?.(c.client.id);
  }

  // Propriétaire d'une salle pour le quota (B7) : l'adresse IP (posée par le serveur) sinon l'identité stable.
  static ownerOf(client) { return client?.ip ? "ip:" + client.ip : client ? BaseRoom.identity(client) : null; }

  // Raison du refus d'une nouvelle salle, ou null : serveur plein, ou trop de salles vivantes pour ce propriétaire.
  creationError(c) {
    if (this.rooms.size >= this.maxRooms) return "SERVER_FULL";
    const owner = Lobby.ownerOf(c.client);
    if (owner && Number.isFinite(this.maxRoomsPerOwner)) {
      let n = 0; for (const r of this.rooms.values()) if (!r.closed && r.owner === owner) n++;
      if (n >= this.maxRoomsPerOwner) return "ROOM_QUOTA";
    }
    return null;
  }

  quick(c, msg) {
    if (!ROOM_TYPES.has(msg.mode)) return c.client.send({ t: "error", code: "BAD_MODE" });
    const room = [...this.rooms.values()].find(r => r.mode === msg.mode && !r.closed && r.opts.quick && r.isPublicJoinable());
    if (room) return this.enter(c, room);
    const err = this.creationError(c); if (err) return c.client.send({ t: "error", code: err });
    this.enter(c, this.createRoom(msg.mode, { ...(msg.opts || {}), public: true, quick: true }, Lobby.ownerOf(c.client)));
  }

  // null quand le plafond global est atteint (la revanche y est soumise aussi : B7)
  createRoom(mode, opts, owner = null) {
    if (this.rooms.size >= this.maxRooms) return null;
    let code; do code = makeCode(); while (this.rooms.has(code));
    const Room = ROOM_TYPES.get(mode); const room = new Room({ code, opts: opts && typeof opts === "object" ? opts : {}, lobby: this });
    room.owner = owner;
    this.rooms.set(code, room);
    return room;
  }

  enter(c, room) {
    if (c.room && c.room !== room) { const old = c.room; old.leave(c.client.id); c.room = null; this.closeIfAbandoned(old); }
    if (room.closeTimer) { clearTimeout(room.closeTimer); room.closeTimer = null; }
    const seat = room.join(c.client);
    c.room = room; // seulement après un join réussi
    c.client.send({ t: "room.joined", code: room.code, mode: room.mode, seat });
  }

  // Départ volontaire (room.leave, autre salle) : une salle vide jamais lancée est fermée tout de suite (B7) — sinon
  // une connexion qui enchaîne les créations garderait chaque salle 30 s. Une déconnexion garde le délai de grâce.
  closeIfAbandoned(room) {
    if (room && !room.closed && room.members.size === 0 && room.phase === "lobby") this.closeRoom(room);
  }

  scheduleClose(room) {
    if (room.closeTimer) clearTimeout(room.closeTimer);
    room.closeTimer = setTimeout(() => { room.closeTimer = null; if (room.members.size === 0) this.closeRoom(room); }, this.closeDelayMs);
    room.closeTimer.unref?.();
  }

  closeRoom(room) {
    if (room.closeTimer) { clearTimeout(room.closeTimer); room.closeTimer = null; }
    if (this.rooms.get(room.code) !== room) { if (!room.closed) room.close(); return; } // déjà fermée
    room.close(); this.rooms.delete(room.code);
    for (const c of this.clients.values()) if (c.room === room) { c.room = null; c.client.send({ t: "room.closed" }); }
  }

  publicRooms() { return [...this.rooms.values()].filter(r => r.opts.public && !r.closed && r.phase !== "ended").map(r => r.info()); }

  shutdown() { for (const r of this.rooms.values()) { if (r.closeTimer) clearTimeout(r.closeTimer); r.close(); } this.rooms.clear(); }
}
