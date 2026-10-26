// Pseudos d'invités traduits côté client (W-064 B9). Le serveur diffuse un pseudo neutre (« ~Alice », « ~#A1B2 »,
// shared/protocol.js) ; il est remplacé dès la réception, dans la langue de l'interface, par « Alice (invité) » /
// « Alice (guest) » ou « Invité-A1B2 » / « Guest-A1B2 ». Seuls les champs qui portent un pseudo sont touchés
// (pseudo, host, from, spectators) : les noms de clubs ou d'équipes, choisis librement, restent tels quels.
import { parseGuestPseudo } from "../../shared/protocol.js";

const PSEUDO_KEYS = new Set(["pseudo", "host", "from"]);
const SKIP_TYPES = new Set(["a.snap", "m.snap", "pong"]); // fréquents et sans pseudo

/** fmt(kind, value) : kind "named" (value = nom) ou "anon" (value = 4 caractères) → texte affiché. */
export function displayPseudo(p, fmt) {
  const g = parseGuestPseudo(p);
  if (!g) return p;
  return g.anon != null ? fmt("anon", g.anon) : fmt("named", g.name);
}

/** Copie de `value` où les pseudos d'invités sont traduits (l'original n'est jamais modifié). */
export function localizeGuests(value, fmt, depth = 0) {
  if (depth > 10 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    let out = null;
    value.forEach((v, i) => { const n = localizeGuests(v, fmt, depth + 1); if (n !== v) { out ||= value.slice(); out[i] = n; } });
    return out || value;
  }
  let out = null;
  for (const [k, v] of Object.entries(value)) {
    let n = v;
    if (typeof v === "string") { if (PSEUDO_KEYS.has(k)) n = displayPseudo(v, fmt); }
    else if (k === "spectators" && Array.isArray(v)) { const m = v.map(x => (typeof x === "string" ? displayPseudo(x, fmt) : x)); if (m.some((x, i) => x !== v[i])) n = m; }
    else if (v && typeof v === "object") n = localizeGuests(v, fmt, depth + 1);
    if (n !== v) { out ||= { ...value }; out[k] = n; }
  }
  return out || value;
}

export const localizeMessage = (m, fmt) => (m && typeof m === "object" && !SKIP_TYPES.has(m.t) ? localizeGuests(m, fmt) : m);
