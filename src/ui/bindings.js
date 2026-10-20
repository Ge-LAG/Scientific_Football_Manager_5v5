// Libellés des commandes selon les réglages (disposition du clavier, réaffectations, souris, style de manette).
import { useMemo } from "react";
import { useI18n } from "../i18n/index.jsx";
import { useSession } from "../store/session.jsx";
import { controlsOf, bindingLabels } from "../three/controls.js";

// keyOf (clavier), mouseOf (souris, si elle joue), kbmOf (clavier + souris), padOf (manette), moveKeys
export function useBindings() {
  const { settings } = useSession(); const { lang } = useI18n();
  return useMemo(() => { const controls = controlsOf(settings); return { controls, ...bindingLabels(controls, lang) }; }, [settings, lang]);
}
