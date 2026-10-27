// Carte « Audio » des réglages (W-058 A7, W-041 A3, W-059) : volume général et volumes par bus (curseurs en dB),
// sourdine (+ raccourci en match), son coupé quand l'onglet est masqué, audio réduit, bouton « Tester » ;
// commentaire : voix, sous-titres, débit, voix française et anglaise (liste classée, mise à jour à l'arrivée
// des voix), répliques des joueurs. Tout est persisté dans ll.settings (valeurs par défaut rétrocompatibles).
import { useI18n } from "../i18n/index.jsx";
import { useSession } from "../store/session.jsx";
import { Kicker, Seg, Icon } from "../ui/components.jsx";
import { getAudioEngine } from "./engine.js";
import { getVoiceChannel } from "./commentator.js";
import { useSpeechVoices, useMuteKey } from "./useAudio.js";
import { rankVoices } from "./voices.js";
import { DEFAULT_AUDIO, DEFAULT_MASTER, num01 } from "./mix.js";
import { normVoiceSettings, RATE_MIN, RATE_MAX } from "./commentary.js";

const BUS_ORDER = ["music", "sfx", "crowd", "ui", "voice"];
const pct = v => `${Math.round(v * 100)} %`;

export function AudioSettingsCard() {
  const { t, lang } = useI18n();
  const { settings, setSettings } = useSession();
  const audio = { ...DEFAULT_AUDIO, ...(settings.audio && typeof settings.audio === "object" ? settings.audio : {}) };
  const master = num01(settings.volume, DEFAULT_MASTER);
  const vs = normVoiceSettings(settings);
  const { available, voices } = useSpeechVoices();
  const muteKey = useMuteKey();
  const setBus = (k, v) => setSettings({ audio: { ...audio, [k]: v } });
  const reduced = settings.reducedAudio === true ? "on" : settings.reducedAudio === false ? "off" : "auto";

  const test = () => {
    const a = getAudioEngine();
    a.unlock();
    // le clic vient de déverrouiller le contexte (reprise asynchrone) : on laisse 150 ms avant de jouer
    setTimeout(() => { a.play("kick", { power: 0.8 }); a.play("whistle", { kind: "start" }); }, 150);
    getVoiceChannel().test(t("settings.audioTestLine"), lang);
  };

  const voicePicker = (L, key, label) => {
    const ranked = rankVoices(voices, L);
    const id = "voice-" + L;
    return (
      <div className="mt8">
        <label className="label" htmlFor={id}>{label}</label>
        <select id={id} className="select" disabled={!available || !ranked.length} value={vs[key] || ""} onChange={e => setSettings({ [key]: e.target.value || null })}>
          <option value="">{ranked.length ? t("settings.voiceAuto", { name: ranked[0].name }) : t("settings.voiceNone")}</option>
          {ranked.map(v => <option key={v.voiceURI || v.name} value={v.voiceURI || v.name}>{v.name} ({v.lang})</option>)}
        </select>
      </div>
    );
  };

  return (
    <>
      <Kicker icon="volume">{t("settings.audio")}</Kicker>
      <label className="label" htmlFor="vol">{t("settings.volume")} — {pct(master)}</label>
      <input id="vol" className="range" type="range" min="0" max="1" step="0.05" value={master} onChange={e => setSettings({ volume: +e.target.value })} />
      <div className="row mt8" style={{ flexWrap: "wrap", gap: 12 }}>
        <label className="row small"><input type="checkbox" checked={!!settings.muted} onChange={e => setSettings({ muted: e.target.checked })} /> {t("settings.mute")}</label>
        <span className="tiny muted">{muteKey.text}</span>
        <button type="button" className="btn small ghost" onClick={test}><Icon name="play" />{t("settings.audioTest")}</button>
      </div>
      <div className="grid g2 mt8">
        {BUS_ORDER.map(k => (
          <div key={k}>
            <label className="label" htmlFor={"bus-" + k}>{t("settings.bus." + k)} — {pct(num01(audio[k], DEFAULT_AUDIO[k]))}</label>
            <input id={"bus-" + k} className="range" type="range" min="0" max="1" step="0.05" value={num01(audio[k], DEFAULT_AUDIO[k])} onChange={e => setBus(k, +e.target.value)} />
          </div>
        ))}
      </div>
      <div className="row mt8"><label className="row small"><input type="checkbox" checked={settings.muteWhenHidden !== false} onChange={e => setSettings({ muteWhenHidden: e.target.checked })} /> {t("settings.muteHidden")}</label></div>
      <div className="label mt16">{t("settings.reducedAudio")}</div>
      <Seg value={reduced} onChange={v => setSettings({ reducedAudio: v === "on" ? true : v === "off" ? false : null })} label={t("settings.reducedAudio")}
        options={["auto", "on", "off"].map(v => ({ value: v, label: t("settings.reducedAudio." + v) }))} />
      <p className="tiny muted mt8">{t("settings.reducedAudioNote")}</p>

      <div className="label mt16 row nowrap gap-1"><Icon name="mic" />{t("settings.commentary")}</div>
      <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
        <label className="row small"><input type="checkbox" checked={vs.voice} onChange={e => setSettings({ voice: e.target.checked })} /> {t("settings.voice")}</label>
        <label className="row small"><input type="checkbox" checked={vs.subtitles} onChange={e => setSettings({ subtitles: e.target.checked })} /> {t("settings.subtitles")}</label>
      </div>
      {!available && <p className="tiny muted mt8" role="note">{t("settings.noSpeech")}</p>}
      <label className="label mt8" htmlFor="voice-rate">{t("settings.voiceRate")} — ×{vs.voiceRate.toFixed(2)}</label>
      <input id="voice-rate" className="range" type="range" min={RATE_MIN} max={RATE_MAX} step="0.05" value={vs.voiceRate} disabled={!available} onChange={e => setSettings({ voiceRate: +e.target.value })} />
      <div className="grid g2">
        {voicePicker("fr", "voiceFr", t("settings.voiceFr"))}
        {voicePicker("en", "voiceEn", t("settings.voiceEn"))}
      </div>
      <div className="label mt16">{t("settings.barks")}</div>
      <Seg value={vs.barks} onChange={v => setSettings({ barks: v })} label={t("settings.barks")} options={["off", "few", "all"].map(v => ({ value: v, label: t("settings.barks." + v) }))} />
      <p className="tiny muted mt8">{t("settings.barksNote")}</p>
    </>
  );
}
