// Session joueur : compte (pseudo + mot de passe, jeton), club, préférences, connexion de jeu active.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createLocalConnection, createWsConnection } from "../net/connection.js";
import { useAudioSettingsSync } from "../audio/lazy.js"; // pile audio chargée à la demande (hors paquet initial)
import { withAudioDefaults } from "../audio/settings.js";
import { translate } from "../i18n/index.jsx";
import { localizeMessage, localizeGuests } from "../net/guestNames.js";
import { noteServerBuild } from "../net/version.js";
import { profileFrames, profileDeltaFrames, PROFILE_FIELDS } from "../../shared/profile.js";
import { healthReachable } from "../net/health.js";
import { recheckSession, staleTokenCleanup } from "../net/session-check.js";

const SessionCtx = createContext(null);
const ls = {
  get: (k, d = null) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
};

export const DEFAULT_CLUB = { name: "Labo Alpha", colors: ["#00f0ff", "#0a0a12"], crest: "🧬", formation: "2-2", strategy: "equilibre" };
export const DEFAULT_SETTINGS = {
  volume: 0.7, quality: "auto", adaptiveQuality: true, sensitivity: 1, invertY: false, camera: "near", showHelp: true, voice: true, hints: true,
  // audio (W-058) : `volume` reste le volume général ; volumes par bus, sourdine (touche M en match), onglet masqué,
  // mode réduit (null = suit les effets réduits)
  muted: false, muteWhenHidden: true, reducedAudio: null, audio: { music: 0.5, sfx: 0.9, crowd: 0.8, ui: 0.6, voice: 0.9 },
  // commentaire (W-041) : `voice` = voix du commentateur, sous-titres, débit, voix choisie par langue (voiceURI,
  // null = la mieux classée) ; répliques des joueurs (W-059) : "off" | "few" | "all"
  subtitles: true, voiceRate: 1.1, voiceFr: null, voiceEn: null, barks: "few",
};
// réglages enregistrés par une version antérieure : les volumes par bus absents prennent leur valeur par défaut
const loadSettings = s => withAudioDefaults(s, DEFAULT_SETTINGS);

// Pseudos d'invités (B9) : traduits dans la langue courante de l'interface au moment de la réception.
const uiLang = () => { try { return document.documentElement.lang === "en" ? "en" : "fr"; } catch { return "fr"; } };
const guestFmt = (kind, v) => translate(uiLang(), kind === "anon" ? "guest.anon" : "guest.named", kind === "anon" ? { id: v } : { name: v });
const emptyDirty = () => ({ looks: new Set(), loadouts: new Set(), statAlloc: new Set() });
// différences à envoyer (B1) : { delta: true, looks: { id: valeur | null }, … } — champs vides omis
function deltaBody(profile, dirty) {
  const body = { delta: true };
  for (const f of PROFILE_FIELDS) if (dirty[f].size) body[f] = Object.fromEntries([...dirty[f]].map(id => [id, profile[f]?.[id] ?? null]));
  return Object.keys(body).length > 1 ? body : null;
}

async function api(path, { method = "GET", body, token } = {}) {
  const r = await fetch(path, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch { /* réponse vide */ }
  if (!r.ok) { const e = new Error(data?.error || "NETWORK"); e.code = data?.error || "NETWORK"; e.status = r.status; throw e; }
  return data;
}

export function SessionProvider({ children }) {
  const [token, setToken] = useState(() => ls.get("ll.token"));
  const [user, setUser] = useState(null);
  const [club, setClubState] = useState(() => ls.get("ll.club", DEFAULT_CLUB));
  const [settings, setSettingsState] = useState(() => loadSettings(ls.get("ll.settings", {})));
  const [guestName, setGuestNameState] = useState(() => ls.get("ll.guestName", ""));
  // personnalisation de SES scientifiques : apparence (visible de tous) et 2 power-ups emportés
  const [looks, setLooksState] = useState(() => ls.get("ll.looks", {}));
  const [loadouts, setLoadoutsState] = useState(() => ls.get("ll.loadouts", {}));
  // répartition des points de caractéristiques de chaque scientifique (budget identique pour tous)
  const [statAlloc, setStatAllocState] = useState(() => ls.get("ll.statAlloc", {}));
  const [customChars, setCustomCharsState] = useState(() => ls.get("ll.customChars", []));
  const customCharsRef = useRef(customChars); customCharsRef.current = customChars;
  const profileRef = useRef({ looks, loadouts, statAlloc }); // toujours à jour (modifié par les setters, hors rendu)
  const [serverUp, setServerUp] = useState(null);
  const [conn, setConn] = useState(null);
  const connRef = useRef(null);
  const tokenRef = useRef(token); tokenRef.current = token;

  const [online, setOnline] = useState(null);
  useEffect(() => {
    // 503 « DEGRADED » (W-064 A3 : la dernière sauvegarde des données a échoué) : le serveur répond, le jeu en ligne
    // reste ouvert ; seule une absence de réponse le ferme
    const f = () => api("/api/health").then(h => { setServerUp(true); setOnline(h.online ?? null); noteServerBuild(h); }, e => setServerUp(healthReachable(e)));
    f(); const h = setInterval(f, 30000); return () => clearInterval(h);
  }, []);
  useEffect(() => {
    if (!token) { setUser(null); return; }
    // 401 : n'effacer QUE ce jeton, s'il est toujours en place (un autre onglet a pu écrire un jeton plus récent : B13)
    api("/api/me", { token }).then(d => { setUser(d.user); if (d.user.club) setClubState(c => ({ ...c, ...d.user.club })); adoptProfile(d.user, token); }, e => {
      if (e.status !== 401) return;
      const c = staleTokenCleanup(token, { current: () => tokenRef.current, stored: () => ls.get("ll.token") });
      if (c.clearStored) ls.set("ll.token", null);
      if (c.clearCurrent) { tokenRef.current = null; setToken(null); }
    });
  }, [token]);

  const login = useCallback(async (pseudo, password, register = false) => {
    const d = await api(register ? "/api/auth/register" : "/api/auth/login", { method: "POST", body: { pseudo, password } });
    dropConn(); ls.set("ll.token", d.token); setToken(d.token); setUser(d.user); adoptProfile(d.user, d.token);
    if (d.user.club) setClubState(c => ({ ...c, ...d.user.club }));
    else api("/api/me", { method: "PATCH", token: d.token, body: { club: toServerClub(ls.get("ll.club", DEFAULT_CLUB)) } }).catch(() => {});
    return d.user;
  }, []);
  const logout = useCallback(async () => { try { await api("/api/auth/logout", { method: "POST", token }); } catch { /* hors ligne */ } ls.set("ll.token", null); setToken(null); setUser(null); dropConn(); }, [token]);
  const deleteAccount = useCallback(async password => { await api("/api/me", { method: "DELETE", token, body: { password } }); ls.set("ll.token", null); setToken(null); setUser(null); dropConn(); }, [token]);
  // le serveur ferme les connexions de jeu de l'ancienne session (B13) : la connexion ouverte se reconnecte avec le nouveau jeton
  const changePassword = useCallback(async (oldPassword, newPassword) => { const d = await api("/api/me/password", { method: "POST", token, body: { oldPassword, newPassword } }); if (d?.token) { ls.set("ll.token", d.token); tokenRef.current = d.token; setToken(d.token); connRef.current?.setToken?.(d.token); } return d; }, [token]);
  const refreshUser = useCallback(() => token && api("/api/me", { token }).then(d => setUser(d.user)).catch(() => {}), [token]);

  const setClub = useCallback(c => { setClubState(c); ls.set("ll.club", c); if (token) api("/api/me", { method: "PATCH", token, body: { club: toServerClub(c) } }).catch(() => {}); }, [token]);
  const setSettings = useCallback(patch => setSettingsState(s => { const n = { ...s, ...patch }; ls.set("ll.settings", n); return n; }), []);
  useAudioSettingsSync(settings, setSettings); // moteur audio unique : mixage, sourdine (touche M) persistée
  const setGuestName = useCallback(n => { setGuestNameState(n); ls.set("ll.guestName", n); }, []);

  // profil du compte : le serveur fait foi s'il a des données, sinon on y envoie les préférences locales
  function adoptProfile(u, tk) {
    const hasLooks = u.looks && Object.keys(u.looks).length, hasLo = u.loadouts && Object.keys(u.loadouts).length, hasSt = u.statAlloc && Object.keys(u.statAlloc).length; // (u.stats = progression, à ne pas confondre)
    const hasCustom = Array.isArray(u.customChars) && u.customChars.length;
    const body = {}; if (!hasLooks && Object.keys(profileRef.current.looks).length) body.looks = profileRef.current.looks; if (!hasLo && Object.keys(profileRef.current.loadouts).length) body.loadouts = profileRef.current.loadouts;
    if (!hasSt && Object.keys(profileRef.current.statAlloc || {}).length) body.statAlloc = profileRef.current.statAlloc;
    if (!hasCustom && (customCharsRef.current || []).length) body.customChars = customCharsRef.current;
    if (hasSt) { profileRef.current = { ...profileRef.current, statAlloc: u.statAlloc }; setStatAllocState(u.statAlloc); ls.set("ll.statAlloc", u.statAlloc); }
    if (hasLooks) { profileRef.current = { ...profileRef.current, looks: u.looks }; setLooksState(u.looks); ls.set("ll.looks", u.looks); }
    if (hasLo) { profileRef.current = { ...profileRef.current, loadouts: u.loadouts }; setLoadoutsState(u.loadouts); ls.set("ll.loadouts", u.loadouts); }
    if (hasCustom) { customCharsRef.current = u.customChars; setCustomCharsState(u.customChars); ls.set("ll.customChars", u.customChars); }
    if (Object.keys(body).length) api("/api/me", { method: "PATCH", token: tk, body }).catch(() => {});
    if (hasLooks || hasLo || hasSt) for (const f of profileFrames(profileRef.current)) connRef.current?.send(f); // connexion déjà ouverte (B1 : découpé)
  }
  // envoi différé des seules DIFFÉRENCES (B1) : connexion de jeu après 300 ms de calme, compte après 800 ms ;
  // chaque canal garde ses scientifiques modifiés depuis son dernier envoi (rien n'est perdu entre deux envois)
  const wsTimer = useRef(null), apiTimer = useRef(null);
  const wsDirty = useRef(emptyDirty()), apiDirty = useRef(emptyDirty());
  const pushProfile = useCallback((field, charId) => {
    wsDirty.current[field].add(charId); apiDirty.current[field].add(charId);
    clearTimeout(wsTimer.current); clearTimeout(apiTimer.current);
    wsTimer.current = setTimeout(() => { const d = wsDirty.current; wsDirty.current = emptyDirty(); for (const f of profileDeltaFrames(profileRef.current, d)) connRef.current?.send(f); }, 300);
    if (token) apiTimer.current = setTimeout(() => { const d = apiDirty.current; apiDirty.current = emptyDirty(); const body = deltaBody(profileRef.current, d); if (body) api("/api/me", { method: "PATCH", token, body }).catch(() => {}); }, 800);
  }, [token]);
  const setLook = useCallback((charId, look) => {
    const n = { ...profileRef.current.looks }; if (look) n[charId] = look; else delete n[charId];
    profileRef.current = { ...profileRef.current, looks: n };
    setLooksState(n); ls.set("ll.looks", n); pushProfile("looks", charId);
  }, [pushProfile]);
  const setCharStats = useCallback((charId, st) => {
    const n = { ...(profileRef.current.statAlloc || {}) }; if (st) n[charId] = st; else delete n[charId];
    profileRef.current = { ...profileRef.current, statAlloc: n };
    setStatAllocState(n); ls.set("ll.statAlloc", n); pushProfile("statAlloc", charId);
  }, [pushProfile]);
  const setLoadout = useCallback((charId, ids) => {
    const n = { ...profileRef.current.loadouts, [charId]: ids };
    profileRef.current = { ...profileRef.current, loadouts: n };
    setLoadoutsState(n); ls.set("ll.loadouts", n); pushProfile("loadouts", charId);
  }, [pushProfile]);
  const saveCustomChar = useCallback(charDef => {
    const list = [...(customCharsRef.current || [])];
    const idx = list.findIndex(c => c.id === charDef.id);
    if (idx >= 0) list[idx] = charDef; else list.push(charDef);
    customCharsRef.current = list;
    setCustomCharsState(list); ls.set("ll.customChars", list);
    if (token) api("/api/me", { method: "PATCH", token, body: { customChars: list } }).catch(() => {});
  }, [token]);
  const deleteCustomChar = useCallback(id => {
    const list = (customCharsRef.current || []).filter(c => c.id !== id);
    customCharsRef.current = list;
    setCustomCharsState(list); ls.set("ll.customChars", list);
    if (token) api("/api/me", { method: "PATCH", token, body: { customChars: list } }).catch(() => {});
  }, [token]);
  const saveLang = useCallback(lang => { if (token) api("/api/me", { method: "PATCH", token, body: { lang } }).catch(() => {}); }, [token]);

  function dropConn() { connRef.current?.close(); connRef.current = null; setConn(null); }
  // Connexion de jeu : locale (solo) ou en ligne ; une seule active à la fois.
  const openConnection = useCallback(kind => {
    const cur = connRef.current;
    if (cur && cur.kind === kind && cur.status !== "closed") return cur;
    cur?.close();
    const pseudo = user?.pseudo || guestName || "Manager";
    const getProfile = () => profileRef.current;
    // en ligne : pseudos d'invités traduits à la réception (B9) ; sessions révoquées (B13) → jeton revérifié, le plus
    // récent d'abord (stockage partagé : nouveau jeton écrit par l'onglet qui a changé le mot de passe), invité si refusé
    const onRevoked = () => {
      const st = ls.get("ll.token");
      if (st !== tokenRef.current) connRef.current?.setToken?.(st); // la reconnexion (≥ 1 s) part avec le jeton le plus récent
      recheckSession({ current: () => tokenRef.current, stored: () => ls.get("ll.token"), check: tk => api("/api/me", { token: tk }) }).then(r => {
        if (r.action === "adopt") {
          if (tokenRef.current !== r.token) { tokenRef.current = r.token; setToken(r.token); }
          connRef.current?.setToken?.(r.token);
          if (r.user) setUser(r.user);
        } else if (r.action === "drop") {
          if (r.clearStored) ls.set("ll.token", null);
          if (r.clearCurrent) { tokenRef.current = null; setToken(null); setUser(null); }
          connRef.current?.setToken?.(null);
        }
      }, () => {});
    };
    const c = kind === "local" ? createLocalConnection({ pseudo, club, getProfile }) : createWsConnection({ token, guestId: readGuestId(), name: guestName, getProfile, localize: m => localizeMessage(m, guestFmt), onRevoked });
    connRef.current = c; setConn(c);
    return c;
  }, [user, guestName, club, token]);

  const value = useMemo(() => ({ token, user, club, settings, guestName, serverUp, online, conn, looks, loadouts, statAlloc, customChars, setLook, setLoadout, setCharStats, saveCustomChar, deleteCustomChar, login, logout, deleteAccount, changePassword, refreshUser, setClub, setSettings, setGuestName, saveLang, openConnection, closeConnection: dropConn, api: (p, o = {}) => api(p, { ...o, token }).then(d => (p.startsWith("/api/rooms") ? localizeGuests(d, guestFmt) : d)) }),
    [token, user, club, settings, guestName, serverUp, online, conn, looks, loadouts, statAlloc, customChars, setLook, setLoadout, setCharStats, saveCustomChar, deleteCustomChar, login, logout, deleteAccount, changePassword, refreshUser, setClub, setSettings, setGuestName, saveLang, openConnection]);
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

function readGuestId() { try { return localStorage.getItem("ll.guestId"); } catch { return null; } }
function toServerClub(c) { return { name: c.name, colors: c.colors, crest: c.crest, formation: c.formation, strategy: c.strategy, squad: [] }; }

export const useSession = () => useContext(SessionCtx);

// Abonnement aux messages de la connexion active.
export function useConnMessages(conn, handler) {
  const ref = useRef(handler); ref.current = handler;
  useEffect(() => (conn ? conn.subscribe(m => ref.current(m)) : undefined), [conn]);
}
