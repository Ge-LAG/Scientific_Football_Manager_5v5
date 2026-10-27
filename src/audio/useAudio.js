// Crochets React de l'audio pour les pages chargées à la demande (Réglages, Arène) : sons d'interface, voix de
// synthèse disponibles, texte du raccourci « couper le son ». La liaison réglages ↔ moteur montée par la session
// vit dans lazy.js (chargement différé : rien d'audio dans le paquet initial) et reste réexportée ici.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getAudioEngine, crowdSession } from "./engine.js";
import { getVoiceChannel } from "./commentator.js";
import { muteKeyInfo, muteBinding } from "./hotkey.js";
import { useBindings } from "../ui/bindings.js";
import { useI18n } from "../i18n/index.jsx";
import { codeLabel } from "../three/controls.js";

export { useAudioSettingsSync } from "./lazy.js";

// Sons d'interface (click, hover, confirm, back, toggle, error) sur le bus « ui ».
export function useUiSound() {
  return useCallback(kind => getAudioEngine().uiSound(kind), []);
}

// Foule d'une page de match (ArenaGame) : la page la tient dès son montage (engine.js crowdSession) ; ended = fin
// du match (applaudissements, murmure, puis silence ; même si la page est montée sur l'écran de fin), false après une
// fin = revanche (la foule repart). Démontage : foule libérée.
export function useMatchCrowd(ended) {
  const ref = useRef(null);
  useEffect(() => {
    const s = crowdSession(getAudioEngine());
    ref.current = s;
    return () => { s.dispose(); ref.current = null; };
  }, []);
  useEffect(() => { ref.current?.setEnded(ended); }, [ended]);
}

// Voix de synthèse disponibles (la liste arrive en différé dans Chrome : voiceschanged) ; [] sans synthèse.
export function useSpeechVoices() {
  const speech = getVoiceChannel().speech;
  const [list, setList] = useState(() => speech.voices());
  useEffect(() => { setList(speech.voices()); return speech.onVoices(v => setList([...v])); }, [speech]);
  return { available: speech.available, voices: list };
}

// Raccourci « couper le son » d'après les commandes réelles (useBindings) : action « mute » (M par défaut, réaffectable),
// libellé dans la disposition affichée ; inactif si sa touche sert aussi une action du jeu ; aucun si le joueur l'a retirée.
export function useMuteKey() {
  const { controls } = useBindings();
  const { t, lang } = useI18n();
  return useMemo(() => {
    const k = muteKeyInfo(muteBinding(controls), c => codeLabel(c, controls.layout, lang));
    return { ...k, text: !k.bound ? t("settings.muteKeyNone") : t(k.active ? "settings.muteKey" : "settings.muteKeyOff", { key: k.label }) };
  }, [controls, lang, t]);
}
