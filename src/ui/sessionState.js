// État « session en cours de chargement » (A7) : avec un jeton enregistré, le compte n'est connu qu'à la réponse de
// /api/me ; en attendant, l'interface ne doit pas afficher « Se connecter » ni « Connectez-vous pour voir votre
// profil ». Le chargement s'arrête à la réponse, si le serveur est injoignable, ou au plus tard après
// SESSION_LOADING_MAX_MS (réponse perdue : on retombe sur l'affichage invité, jamais d'attente infinie).
// Si la session expose elle-même `loading` (lot plateforme), cette valeur fait foi.
import { useEffect, useState } from "react";
import { useSession } from "../store/session.jsx";

export const SESSION_LOADING_MAX_MS = 8000;

/** "user" (connecté) | "loading" (jeton, compte pas encore reçu) | "guest". */
export function sessionPhase({ token, user, serverUp, loading } = {}, elapsedMs = 0) {
  if (user) return "user";
  if (typeof loading === "boolean") return loading ? "loading" : "guest";
  if (!token || serverUp === false || elapsedMs >= SESSION_LOADING_MAX_MS) return "guest";
  return "loading";
}

export function useSessionPhase() {
  const s = useSession() || {};
  const waiting = !s.user && !!s.token && typeof s.loading !== "boolean";
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!waiting) { setExpired(false); return undefined; }
    const h = setTimeout(() => setExpired(true), SESSION_LOADING_MAX_MS);
    return () => clearTimeout(h);
  }, [waiting, s.token]);
  return sessionPhase(s, expired ? SESSION_LOADING_MAX_MS : 0);
}
