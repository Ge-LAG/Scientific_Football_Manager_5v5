// En-tête et navigation (W-062 A3) : logo (lien vers l'accueil), vrais liens <a href="#/…">, menu « Plus » entre 681 et
// 1250 px (les pages qui ne tiennent pas dans la barre), barre d'onglets en bas à 680 px et moins avec un volet « Plus »
// (fenêtre modale : focus piégé, Échap, retour du focus), zone de droite qui ne déborde jamais (360 px : icônes seules).
// Palier de la barre (attribut data-nav lu par styles.css) : celui de la largeur (nav.js), resserré par la MESURE tant
// que les liens passeraient sous la zone de droite (texte à 115 / 130 %, pseudo long, anglais) — useNavFit.
// Manette (padNav.js) : liens et boutons ordinaires ; Start donne le focus à la page active de la barre visible ;
// B (Échap) ferme le menu ou le volet.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useI18n, LANGS } from "../i18n/index.jsx";
import { Button, Dialog, Segmented } from "./primitives.jsx";
import { Icon } from "./icons.jsx";
import Logo from "./Logo.jsx";
import { BRAND } from "../../shared/brand.js";
import { NAV, activeNav, overflowNav } from "./nav.js";
import { applyNavFit } from "./navFit.js";

const cx = (...a) => a.filter(Boolean).join(" ");
const href = to => "#" + to;

// Lien de navigation (barre, menu, onglet) : page active marquée par aria-current.
function NavLink({ item, active, className, onClick, t }) {
  const on = item.id === active;
  return (
    <a href={href(item.to)} className={cx(className, "pri-" + item.pri, on && "active")} aria-current={on ? "page" : undefined} onClick={onClick}>
      <Icon name={item.icon} /><span className="nav-label">{t(item.key)}</span>
    </a>
  );
}

// Menu « Plus » de la barre (681–1250 px) : bouton de divulgation + liste de liens (les pages masquées dans la barre).
function MoreMenu({ active, path, t }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null), btn = useRef(null);
  const id = useId().replace(/:/g, "") + "-more";
  useEffect(() => { setOpen(false); }, [path]); // changement de page : menu refermé
  useEffect(() => {
    if (!open) return undefined;
    const away = e => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("focusin", away); };
  }, [open]);
  const onKeyDown = e => { if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
  // toutes les pages (CSS : seulement celles que le palier courant retire de la barre ; palier « xs » : toutes)
  const cur = NAV.find(n => n.id === active); // page active : « Plus » surligné quand elle y est (CSS, selon le palier)
  return (
    <div className={cx("nav-more", open && "open")} ref={box} onKeyDown={onKeyDown}>
      <button ref={btn} type="button" className={cx("nav-more-btn", cur && "act-" + cur.pri)} aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}>
        <Icon name="more" /><span className="nav-label">{t("nav.more")}</span><Icon name="chevron-down" className="nav-caret" />
      </button>
      <div id={id} className="nav-more-menu" hidden={!open}>
        {NAV.map(n => <NavLink key={n.id} item={n} active={active} className="nav-menu-link" t={t} onClick={() => setOpen(false)} />)}
      </div>
    </div>
  );
}

// Volet « Plus » du téléphone : pages hors barre d'onglets, compte, réglages, langue.
function MoreSheet({ active, onClose, user, t, lang, setLang }) {
  const extra = [
    { id: "settings", to: "/settings", icon: "settings", label: t("nav.settings") },
    user ? { id: "profile", to: "/profile", icon: "user", label: user.pseudo } : { id: "account", to: "/account", icon: "user", label: t("nav.login") },
  ];
  return (
    <Dialog title={t("nav.more")} onClose={onClose} className="sheet" closeLabel={t("common.close")}>
      <nav className="sheet-nav" aria-label={t("nav.more")}>
        {overflowNav("tab").map(n => <NavLink key={n.id} item={n} active={active} className="sheet-link" t={t} onClick={onClose} />)}
        {extra.map(x => <a key={x.id} href={href(x.to)} className="sheet-link" onClick={onClose}><Icon name={x.icon} /><span className="nav-label">{x.label}</span></a>)}
      </nav>
      <div className="label mt16">{t("settings.language")}</div>
      <Segmented value={lang} onChange={setLang} label={t("settings.language")} options={LANGS.map(l => ({ value: l.id, label: l.id.toUpperCase(), title: l.label }))} />
    </Dialog>
  );
}

// Barre d'onglets du bas (≤ 680 px) : quatre pages principales et « Plus ».
export function TabBar({ path, user }) {
  const { t, lang, setLang } = useI18n();
  const [sheet, setSheet] = useState(false);
  const active = activeNav(path);
  useEffect(() => { setSheet(false); }, [path]);
  const moreActive = !!active && !NAV.find(n => n.id === active)?.tab;
  return (
    <>
      <nav className="tabbar" aria-label={t("nav.tabbar")}>
        {NAV.filter(n => n.tab).map(n => <NavLink key={n.id} item={n} active={active} className="tab-link" t={t} />)}
        <button type="button" className={cx("tab-link", (moreActive || sheet) && "active")} aria-haspopup="dialog" aria-expanded={sheet} onClick={() => setSheet(true)}>
          <Icon name="grid" /><span className="nav-label">{t("nav.more")}</span>
        </button>
      </nav>
      {sheet && <MoreSheet active={active} user={user} t={t} lang={lang} setLang={setLang} onClose={() => setSheet(false)} />}
    </>
  );
}

// Palier mesuré : avant le premier affichage, puis à chaque changement de taille (fenêtre, zone de droite, libellés :
// langue, taille du texte, polices chargées), recalculé à l'image suivante (pas de boucle de ResizeObserver).
function useNavFit(ref, deps) {
  useLayoutEffect(() => {
    const header = ref.current;
    if (!header || typeof window === "undefined") return undefined;
    const run = () => applyNavFit(header, window.innerWidth);
    run();
    let raf = 0;
    const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(run); };
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(later) : null;
    if (ro) { ro.observe(header); for (const el of header.querySelectorAll(".header-right, .nav-link, .nav-more-btn")) ro.observe(el); }
    window.addEventListener("resize", later);
    document.fonts?.addEventListener?.("loadingdone", later);
    return () => { cancelAnimationFrame(raf); ro?.disconnect(); window.removeEventListener("resize", later); document.fonts?.removeEventListener?.("loadingdone", later); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

// En-tête : logo, barre de navigation (+ menu « Plus »), retour au match, langue, compte, réglages.
export function AppHeader({ path, user, loading = false, backTo, onBack }) {
  const { t, lang, setLang } = useI18n();
  const active = activeNav(path);
  const ref = useRef(null);
  useNavFit(ref, [lang, user?.pseudo, loading, !!backTo]);
  const skip = () => { const m = document.getElementById("main"); m?.focus(); m?.scrollIntoView?.({ block: "start" }); };
  return (
    <header className="header" ref={ref}>
      <button type="button" className="skip-link" onClick={skip}>{t("nav.skip")}</button>
      <a className="brand" href="#/" aria-label={BRAND.name} title={BRAND.name}><Logo variant="full" size={44} decorative /><Logo variant="mark" size={38} decorative /></a>
      <nav className="nav" aria-label={t("nav.label")}>
        {NAV.map(n => <NavLink key={n.id} item={n} active={active} className="nav-link" t={t} />)}
        <MoreMenu active={active} path={path} t={t} />
      </nav>
      <div className="header-right">
        {backTo && <Button variant="magenta" size="sm" icon="live" className="back-match" onClick={onBack} aria-label={t("nav.backToMatch")} title={t("nav.backToMatch")}><span className="lbl-long">{t("nav.backToMatch")}</span><span className="lbl-short">{t("nav.backShort")}</span></Button>}
        <select className="select lang-select" value={lang} onChange={e => setLang(e.target.value)} aria-label={t("settings.language")}>{LANGS.map(l => <option key={l.id} value={l.id}>{l.id.toUpperCase()}</option>)}</select>
        {/* session en cours de chargement (jeton enregistré, compte pas encore reçu) : ni « Se connecter » ni pseudo */}
        {loading && !user ? <Button size="sm" icon="user" href="#/profile" className="user-btn is-loading" aria-busy="true" title={t("nav.sessionLoading")} aria-label={t("nav.sessionLoading")}>{t("nav.sessionLoadingShort")}</Button>
          : <Button size="sm" icon="user" href={user ? "#/profile" : "#/account"} className="user-btn" title={user ? user.pseudo : t("nav.login")} aria-label={user ? t("nav.profileOf", { pseudo: user.pseudo }) : t("nav.login")}>{user ? user.pseudo : t("nav.login")}</Button>}
        <a className="btn icon ghost small" href="#/settings" aria-label={t("nav.settings")} title={t("nav.settings")}><Icon name="settings" /></a>
      </div>
    </header>
  );
}
