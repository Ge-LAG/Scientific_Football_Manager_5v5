// Primitives d'interface (W-062 A1) : boutons, onglets, sélecteur segmenté, puces, fenêtre modale, info-bulle,
// barre de progression, badge de niveau, en-tête de section, conteneur de tableau défilant.
// Toutes utilisables au clavier ; la navigation à la manette (padNav.js) les traite comme des boutons ordinaires
// (A = activer, LB / RB = option précédente / suivante d'un sélecteur ou d'une barre d'onglets).
import { Children, cloneElement, isValidElement, useEffect, useId, useRef } from "react";
import { useI18n, translate } from "../i18n/index.jsx";
import { Icon } from "./icons.jsx";
import { rovingTarget, trapTarget, initialTarget, TABBABLE } from "./a11y.js";

const cx = (...a) => a.filter(Boolean).join(" ");
// traduction même hors fournisseur (tests de rendu, composants isolés) : français par défaut
const useT = () => useI18n()?.t ?? ((k, p) => translate("fr", k, p));

// ── Boutons ───────────────────────────────────────────────
// variant : primary | magenta | lime | gold | danger | ghost | subtle ; size : sm | md | lg ; href → lien <a>
export function Button({ variant = "ghost", size = "md", block, icon, iconRight, href, className, children, type = "button", ...rest }) {
  const cls = cx("btn", variant, size === "sm" && "small", size === "lg" && "big", block && "block", className);
  const body = <>{icon && <Icon name={icon} />}{children != null && children !== false && <span className="btn-label">{children}</span>}{iconRight && <Icon name={iconRight} />}</>;
  if (href) return <a className={cls} href={href} {...rest}>{body}</a>;
  return <button type={type} className={cls} {...rest}>{body}</button>;
}

// Bouton à icône seule : le libellé devient le nom accessible et l'info-bulle native.
export function IconButton({ icon, label, variant = "ghost", size = "md", className, title, ...rest }) {
  return (
    <button type="button" className={cx("btn icon", variant, size === "sm" && "small", size === "lg" && "big", className)} aria-label={label} title={title ?? label} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

// ── Sélecteur segmenté (choix exclusif) ───────────────────
// Groupe de boutons radio : un seul arrêt de tabulation (l'option choisie), flèches / Début / Fin pour changer.
// options : [{ value, label, icon?, disabled?, title? }]
export function Segmented({ value, options, onChange, label, size, className, name }) {
  const refs = useRef([]);
  const sel = options.findIndex(o => o.value === value);
  const onKeyDown = e => {
    const i = refs.current.indexOf(document.activeElement);
    const j = rovingTarget(e.key, i < 0 ? sel : i, options.length, { orientation: "both", disabled: k => !!options[k].disabled });
    if (j == null || j === i) return;
    e.preventDefault();
    refs.current[j]?.focus();
    onChange?.(options[j].value);
  };
  return (
    <div className={cx("seg", size === "sm" && "sm", className)} role="radiogroup" aria-label={label} data-name={name} onKeyDown={onKeyDown}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button key={String(o.value)} ref={el => { refs.current[i] = el; }} type="button" role="radio" aria-checked={on} className={on ? "on" : undefined}
            tabIndex={on || (sel < 0 && i === 0) ? 0 : -1} disabled={o.disabled} title={o.title} onClick={() => !on && onChange?.(o.value)}>
            {o.icon && <Icon name={o.icon} />}{o.label}
          </button>
        );
      })}
    </div>
  );
}
export const Seg = Segmented;

// ── Onglets ───────────────────────────────────────────────
// Barre d'onglets (role tablist) à activation automatique : flèches gauche / droite, Début, Fin.
// idBase relie chaque onglet à son panneau (<TabPanel idBase value>).
export const tabId = (idBase, v) => `${idBase}-tab-${String(v).replace(/[^\w-]/g, "_")}`;
export const panelId = (idBase, v) => `${idBase}-panel-${String(v).replace(/[^\w-]/g, "_")}`;
export function Tabs({ value, items, onChange, label, idBase, className }) {
  const auto = useId().replace(/:/g, "");
  const base = idBase || "tabs" + auto;
  const refs = useRef([]);
  const sel = items.findIndex(o => o.value === value);
  const onKeyDown = e => {
    const i = refs.current.indexOf(document.activeElement);
    const j = rovingTarget(e.key, i < 0 ? sel : i, items.length, { orientation: "horizontal", disabled: k => !!items[k].disabled });
    if (j == null || j === i) return;
    e.preventDefault();
    refs.current[j]?.focus();
    onChange?.(items[j].value);
  };
  return (
    <div className={cx("tabs", className)} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {items.map((o, i) => {
        const on = o.value === value;
        return (
          <button key={String(o.value)} ref={el => { refs.current[i] = el; }} type="button" role="tab" id={tabId(base, o.value)} aria-controls={panelId(base, o.value)}
            aria-selected={on} className={cx("tab", on && "on")} tabIndex={on || (sel < 0 && i === 0) ? 0 : -1} disabled={o.disabled} onClick={() => !on && onChange?.(o.value)}>
            {o.icon && <Icon name={o.icon} />}<span>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
export function TabPanel({ idBase, value, className, children }) {
  return <div role="tabpanel" id={panelId(idBase, value)} aria-labelledby={tabId(idBase, value)} tabIndex={0} className={cx("tab-panel", className)}>{children}</div>;
}

// ── Puce ──────────────────────────────────────────────────
// tone : nom de couleur du thème (cyan, magenta, lime, gold, coral, violet, muted) ou couleur CSS libre
const TONES = new Set(["cyan", "magenta", "lime", "gold", "coral", "violet", "muted", "white"]);
export const toneVar = tone => (!tone ? undefined : TONES.has(tone) ? `var(--${tone})` : tone);
export function Chip({ tone, icon, className, style, children, as: As = "span", ...rest }) {
  return <As className={cx("chip", className)} style={tone ? { ...style, "--tone": toneVar(tone) } : style} {...rest}>{icon && <Icon name={icon} />}{children}</As>;
}

// ── Fenêtre modale ────────────────────────────────────────
// role="dialog" sur le panneau (pas sur le fond), titre relié par aria-labelledby, focus placé à l'ouverture
// (autofocus, sinon premier champ, sinon premier bouton), piégé à l'intérieur (Tab / Maj+Tab), rendu à l'élément
// d'origine à la fermeture ; Échap et un clic sur le fond ferment. Fenêtres empilées : seule la dernière réagit.
const stack = [];
const tabbablesIn = root => [...root.querySelectorAll(TABBABLE)].filter(el => el.getAttribute("tabindex") !== "-1" && !el.disabled && !el.closest("[inert], [aria-hidden=\"true\"]") && el.getClientRects().length > 0);
export function Dialog({ title, onClose, children, className, size, label, footer, closeLabel }) {
  const t = useT();
  const panel = useRef(null);
  const titleId = useId();
  const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => {
    const el = panel.current; if (!el) return undefined;
    const me = {}; stack.push(me);
    const prev = document.activeElement;
    document.documentElement.classList.add("modal-open");
    const first = initialTarget(tabbablesIn(el));
    (first === "container" ? el : first).focus({ preventScroll: true });
    const top = () => stack[stack.length - 1] === me;
    const onKey = e => {
      if (!top()) return;
      if (e.key === "Escape") { if (closeRef.current) { e.preventDefault(); e.stopPropagation(); closeRef.current(); } return; }
      if (e.key !== "Tab") return;
      const target = trapTarget(tabbablesIn(el), document.activeElement, e.shiftKey);
      if (target) { e.preventDefault(); (target === "container" ? el : target).focus(); }
    };
    // le focus ne s'échappe jamais vers la page derrière (clic, lecteur d'écran, script)
    const onFocusIn = e => { if (top() && !el.contains(e.target)) { const f = initialTarget(tabbablesIn(el)); (f === "container" ? el : f).focus({ preventScroll: true }); } };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocusIn);
      stack.splice(stack.indexOf(me), 1);
      if (!stack.length) document.documentElement.classList.remove("modal-open");
      if (prev && prev.isConnected && typeof prev.focus === "function") prev.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div className="modal-back" onMouseDown={e => { if (e.target === e.currentTarget) closeRef.current?.(); }}>
      <div ref={panel} className={cx("card elevated modal", size && "modal-" + size, className)} role="dialog" aria-modal="true"
        aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : label} tabIndex={-1}>
        {(title || onClose) && (
          <div className="modal-head">
            {title && <h2 id={titleId} className="h2">{title}</h2>}
            {onClose && <IconButton icon="close" size="sm" variant="subtle" label={closeLabel || t("common.close")} data-dialog-close="" onClick={() => closeRef.current?.()} />}
          </div>
        )}
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
export const Modal = Dialog;

// ── Info-bulle ────────────────────────────────────────────
// Affichée au survol et au focus (CSS), reliée à l'élément par aria-describedby.
export function Tooltip({ content, children, placement = "top" }) {
  const id = useId();
  const child = Children.only(children);
  const trigger = isValidElement(child) ? cloneElement(child, { "aria-describedby": cx(child.props["aria-describedby"], id) }) : child;
  return <span className={cx("tip", "tip-" + placement)}>{trigger}<span role="tooltip" id={id} className="tip-bubble">{content}</span></span>;
}

// ── Barre de progression ──────────────────────────────────
export function Progress({ value, max = 100, label, tone, size, showValue, className, valueText }) {
  const v = Math.max(0, Math.min(max, Number(value) || 0));
  const pct = max > 0 ? (v / max) * 100 : 0;
  return (
    <div className={cx("progress-wrap", className)}>
      <div className={cx("progress", size === "sm" && "sm", size === "lg" && "lg")} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(v * 100) / 100}
        aria-valuetext={valueText} style={{ "--p": `${pct.toFixed(2)}%`, "--tone": toneVar(tone) }}>
        <div className="progress-fill" />
      </div>
      {showValue && <span className="progress-value num">{valueText ?? `${Math.round(pct)}%`}</span>}
    </div>
  );
}

// ── Badge de niveau (progression du joueur) ───────────────
export function LevelBadge({ level, size = "md", tone = "lime", title }) {
  const t = useT();
  const n = Math.max(0, Math.floor(Number(level) || 0));
  return <span className={cx("level-badge", size !== "md" && size)} style={{ "--tone": toneVar(tone) }} role="img" aria-label={t("level.badge", { n })} title={title ?? t("level.badge", { n })}><span className="num">{n}</span></span>;
}

// ── Surtitre et en-tête de section ────────────────────────
export function Kicker({ children, color, tone, icon, className, as: As = "div", ...rest }) {
  const c = toneVar(tone) || color;
  return <As className={cx("kicker", className)} style={c ? { color: c } : undefined} {...rest}>{icon && <Icon name={icon} />}{children}</As>;
}
export function SectionHeader({ kicker, icon, tone, color, title, action, className }) {
  return (
    <div className={cx("section-head", className)}>
      <div className="section-head-text">
        {kicker && <Kicker icon={icon} tone={tone} color={color}>{kicker}</Kicker>}
        {title && <h2 className="h2">{title}</h2>}
      </div>
      {action && <div className="section-head-action">{action}</div>}
    </div>
  );
}

// ── Tableau défilant ──────────────────────────────────────
// Les tableaux larges défilent dans leur cadre (jamais la page) ; avec label, la zone est atteignable au clavier
// pour défiler aux flèches.
export function TableWrap({ label, className, children }) {
  return <div className={cx("table-wrap", className)} role={label ? "region" : undefined} aria-label={label} tabIndex={label ? 0 : undefined}>{children}</div>;
}
