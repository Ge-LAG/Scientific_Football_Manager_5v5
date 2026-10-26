// Bandeau « Nouvelle version — recharger » (W-064 A2) : protocole du serveur différent (jeu en ligne arrêté
// proprement) ou nouveau build disponible (conseillé). Rendu par l'application au-dessus de toutes les pages.
import { useSyncExternalStore } from "react";
import { useI18n } from "../i18n/index.jsx";
import { getVersionState, subscribeVersion, dismissUpdate } from "./version.js";

const reload = () => { try { location.reload(); } catch { /* environnement sans page */ } };

export default function VersionBanner() {
  const { t } = useI18n();
  const v = useSyncExternalStore(subscribeVersion, getVersionState, getVersionState);
  if (!v.outdated && !v.update) return null;
  return (
    <div className="version-banner" role="alert" style={{ position: "fixed", top: 8, left: "50%", transform: "translateX(-50%)", zIndex: 1000, maxWidth: "calc(100vw - 32px)", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "10px 14px", borderRadius: 12, background: "rgba(10,10,18,.94)", border: "1px solid var(--gold, #ffd166)", boxShadow: "0 8px 30px rgba(0,0,0,.5)" }}>
      <button type="button" className="btn small gold" onClick={reload} data-testid="version-reload">🔄 {t("version.reload")}</button>
      <span className="small">{t(v.outdated ? "version.outdatedText" : "version.updateText")}</span>
      {!v.outdated && <button type="button" className="btn small ghost" onClick={dismissUpdate}>{t("version.later")}</button>}
    </div>
  );
}
