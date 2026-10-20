// Liaison React ↔ pile audio chargée à la demande (loader.js) : rien d'audio dans le paquet initial. Le fournisseur
// de session monte useAudioSettingsSync, qui lance l'import dynamique juste après le premier rendu (le contexte
// audio, lui, ne démarre qu'au premier geste).
//
//   useAudioSettingsSync(settings, setSettings)  réglages → mixage et commentaire ; sourdine (touche M) persistée
//   uiSound(kind) / useUiSound()                  sons d'interface pour les composants du premier écran (lot
//                                                 interface) : n'embarquent pas le moteur ; tant qu'il n'est pas
//                                                 chargé, le premier appel lance le chargement (ce son-là est perdu)
import { useCallback, useEffect, useRef } from "react";
import { loadAudio, audioLoaded } from "./loader.js";

export { loadAudio, audioLoaded };

function apply(m, settings) {
  try { m.engine.applySettings(settings); } catch { /* moteur indisponible */ }
  try { m.voice.setSettings(settings); } catch { /* synthèse vocale indisponible */ }
}

export function useAudioSettingsSync(settings, setSettings) {
  const latest = useRef(settings);
  latest.current = settings;
  useEffect(() => {
    let off = null, dead = false;
    loadAudio().then(m => {
      if (dead) return;
      apply(m, latest.current);
      off = m.engine.onMuteChange(x => setSettings({ muted: x }));
    }, () => { /* hors ligne au chargement : l'application reste muette */ });
    return () => { dead = true; if (off) off(); };
  }, [setSettings]);
  useEffect(() => { const m = audioLoaded(); if (m) apply(m, settings); }, [settings]);
}

export function uiSound(kind) {
  const m = audioLoaded();
  if (m) return m.engine.uiSound(kind);
  loadAudio().catch(() => {});
  return false;
}
export function useUiSound() { return useCallback(kind => uiSound(kind), []); }
