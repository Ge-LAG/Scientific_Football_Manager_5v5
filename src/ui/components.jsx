// Composants d'interface partagés (thème néon du labo). Les primitives génériques (boutons, onglets, sélecteur
// segmenté, fenêtre modale…) sont dans primitives.jsx et réexportées ici pour les pages existantes.
import { createContext, useCallback, useContext, useState } from "react";
import { ATTRS, attrName } from "../../shared/data/content.js";
import { useI18n } from "../i18n/index.jsx";
import { useSession as useSessionLazy } from "../store/session.jsx";
import { Kicker, Seg, Segmented, Modal, Dialog, toneVar } from "./primitives.jsx";
import { playToastSound } from "./uiSounds.js";

export { Kicker, Seg, Segmented, Modal, Dialog };
export { Button, IconButton, Tabs, TabPanel, Chip, Tooltip, Progress, LevelBadge, SectionHeader, TableWrap } from "./primitives.jsx";
export { Icon } from "./icons.jsx";

export function Card({ children, className = "", onClick, style, elevated, selected, tight, ...rest }) {
  const cls = ["card", onClick && "clickable", elevated && "elevated", selected && "selected", tight && "tight", className].filter(Boolean).join(" ");
  return <div className={cls} onClick={onClick} style={style} role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={onClick ? e => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onClick(e)) : undefined} {...rest}>{children}</div>;
}

// Barre de caractéristique : couleur automatique (≥ 80 lime, ≥ 65 cyan, sinon corail) ou imposée (nom du thème,
// var(--x) ou couleur CSS) ; dégradé et halo en color-mix() (plus de table de correspondance vers l'hexadécimal).
export function StatBar({ label, value, max = 99, color }) {
  const c = toneVar(color) || (value >= 80 ? "var(--lime)" : value >= 65 ? "var(--cyan)" : "var(--coral)");
  return (
    <div className="statbar" style={{ "--tone": c }}>
      <div className="top"><span>{label}</span><span className="num statbar-value">{Math.round(value)}</span></div>
      <div className="track"><div className="fill" style={{ width: `${Math.min(100, (value / max) * 100)}%` }} /></div>
    </div>
  );
}

export function RadarChart({ player, size = 200, color = "#00F0FF", compare }) {
  const { lang } = useI18n();
  const cx = size / 2, cy = size / 2, r = size * 0.34, step = (2 * Math.PI) / ATTRS.length, pad = size * 0.2;
  const pt = (i, v) => { const a = i * step - Math.PI / 2; return [cx + r * v * Math.cos(a), cy + r * v * Math.sin(a)]; };
  const poly = p => ATTRS.map((k, i) => pt(i, (p.attributs[k] || 50) / 99).join(",")).join(" ");
  return (
    <svg className="radar" width="100%" viewBox={`${-pad} ${-pad / 3} ${size + pad * 2} ${size + pad * 2 / 3}`} style={{ maxWidth: size + pad * 2, "--tone": color }} role="img" aria-label={ATTRS.map(k => `${attrName(k, lang)} ${player.attributs[k]}`).join(", ")}>
      {[0.25, 0.5, 0.75, 1].map(l => <polygon key={l} className="radar-grid" points={ATTRS.map((_, i) => pt(i, l).join(",")).join(" ")} />)}
      {ATTRS.map((_, i) => { const [x, y] = pt(i, 1); return <line key={i} className="radar-axis" x1={cx} y1={cy} x2={x} y2={y} />; })}
      {compare && <polygon className="radar-compare" points={poly(compare)} />}
      <polygon className="radar-shape" points={poly(player)} />
      {ATTRS.map((k, i) => { const [x, y] = pt(i, (player.attributs[k] || 50) / 99); return <circle key={k} className="radar-dot" cx={x} cy={y} r="3" />; })}
      {ATTRS.map((k, i) => { const [x, y] = pt(i, 1.22); const a = Math.cos(i * step - Math.PI / 2); return <text key={k} className="radar-label" x={x} y={y} fontSize={size * 0.058} textAnchor={a > 0.3 ? "start" : a < -0.3 ? "end" : "middle"} dominantBaseline="middle">{attrName(k, lang)} {player.attributs[k]}</text>; })}
    </svg>
  );
}

// Avatar 2D stylisé : initiales, couleur de domaine, numéro (taille et couleurs en variables CSS).
export function Avatar({ player, size = 44, ring, showNum = true }) {
  return (
    <div className="avatar" style={{ "--pc": player.color, "--ring": ring || player.color, "--size": `${size}px` }} aria-hidden="true">
      <span className="avatar-ini">{player.nom.slice(0, 2)}</span>
      {showNum && size >= 40 && <span className="num-tag">{player.numero}</span>}
    </div>
  );
}

// Écusson du club (emoji choisi par le joueur) dans un carré aux couleurs du club.
export function Crest({ club, size = 46 }) {
  return <div className="crest" style={{ "--cc": club?.colors?.[0] || "#00F0FF", "--cc2": club?.colors?.[1] || "#0a0a12", "--size": `${size}px` }} aria-hidden="true">{club?.crest || "🧬"}</div>;
}

export function Spinner({ label }) { return <div className="spinner-row" role="status"><div className="spinner" /><span className="muted">{label}</span></div>; }

// ── Notifications ─────────────────────────────────────────
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [list, setList] = useState([]);
  const push = useCallback((text, color = "var(--cyan)", ms = 3800) => { const id = Math.random(); setList(l => [...l.slice(-4), { id, text, color }]); setTimeout(() => setList(l => l.filter(x => x.id !== id)), ms); playToastSound(color); }, []); // erreur (corail) : son d'erreur (A11)
  return <ToastCtx.Provider value={push}>{children}<div className="toasts" aria-live="polite">{list.map(x => <div key={x.id} className="toast" style={{ "--tone": x.color }}>{x.text}</div>)}</div></ToastCtx.Provider>;
}
export const useToast = () => useContext(ToastCtx);

export const fmtSec = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// Nom d'invité pour le jeu en ligne sans compte
export function GuestName() {
  const { t } = useI18n(); const { user, guestName, setGuestName } = useSessionLazy();
  if (user) return null;
  return (
    <div className="mb16">
      <label className="label" htmlFor="guest-hub">{t("account.guestName")}</label>
      <input id="guest-hub" className="input" maxLength={16} value={guestName} placeholder={t("account.guestPlaceholder")} onChange={e => setGuestName(e.target.value.replace(/[^\p{L}\p{N}_\-. ]/gu, ""))} />
    </div>
  );
}
