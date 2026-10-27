import { lazy, Suspense } from "react";
import { useI18n, LANGS } from "../i18n/index.jsx";
import { useSession } from "../store/session.jsx";
import { reducedFxOn } from "../ui/reducedFx.js";
import { Card, Kicker, Seg, Icon } from "../ui/components.jsx";
import { ControlsPanel } from "../ui/ControlsPanel.jsx";
import { reloadOnChunkError } from "../net/reload.js";
import { TEXT_SCALES, textScaleOf, colorBlindOn } from "../ui/a11yPrefs.js";
import { TOUCH_SIZE_IDS, touchSizeOf } from "./arena/touchModel.js";
import { versionLabel } from "../net/version.js";

// carte Audio chargée à la demande : la pile audio (moteur, voix) reste hors du paquet initial
const AudioSettingsCard = lazy(() => import("../audio/AudioSettingsCard.jsx").then(m => ({ default: m.AudioSettingsCard })).catch(reloadOnChunkError));

export default function Settings({ navigate }) {
  const { t, lang, setLang } = useI18n();
  const { settings, setSettings } = useSession();
  return (
    <div className="page narrow">
      <h1 className="h1">{t("settings.title")}</h1>
      <Card className="mb16">
        <Kicker icon="globe">{t("settings.language")}</Kicker>
        <Seg value={lang} onChange={setLang} label={t("settings.language")} options={LANGS.map(l => ({ value: l.id, label: l.label }))} />
        <p className="tiny muted mt8">{t("settings.languageNote")}</p>
      </Card>
      <Card className="mb16">
        <Suspense fallback={<Kicker icon="volume">{t("settings.audio")}</Kicker>}><AudioSettingsCard /></Suspense>
      </Card>
      <Card className="mb16">
        <Kicker icon="tv">{t("settings.graphics")}</Kicker>
        <Seg value={settings.quality || "auto"} onChange={v => setSettings({ quality: v })} label={t("settings.quality")} options={["auto", "low", "medium", "high", "ultra"].map(q => ({ value: q, label: t("settings.q." + q) }))} />
        <p className="tiny muted mt8">{t("settings.qualityNote")}</p>
        <div className="row mt8"><label className="row small"><input type="checkbox" checked={settings.adaptiveQuality !== false} onChange={e => setSettings({ adaptiveQuality: e.target.checked })} /> {t("settings.adaptive")}</label></div>
        <div className="row mt8"><label className="row small"><input type="checkbox" checked={reducedFxOn(settings)} onChange={e => setSettings({ reducedFx: e.target.checked })} /> {t("settings.reducedFx")}</label></div>
        <p className="tiny muted">{t("settings.reducedFxNote")}</p>
        <div className="row mt8 gap-2">{navigate && <button className="btn small ghost" onClick={() => navigate("/bench")}><Icon name="chart" />{t("settings.bench")}</button>}<span className="tiny muted">{t("settings.statsHint")}</span></div>
      </Card>
      {/* accessibilité visuelle (W-045) : taille du texte de l'interface, couleurs d'équipe adaptées au daltonisme */}
      <Card className="mb16" id="settings-a11y">
        <Kicker icon="access">{t("settings.a11y")}</Kicker>
        <div className="label"><Icon name="text-size" />{t("settings.textSize")}</div>
        <Seg name="textScale" value={textScaleOf(settings)} onChange={v => setSettings({ textScale: v })} label={t("settings.textSize")} options={TEXT_SCALES.map(v => ({ value: v, label: `${Math.round(v * 100)} %` }))} />
        <p className="tiny muted mt8">{t("settings.textSizeNote")}</p>
        <div className="row mt16"><label className="row small"><input type="checkbox" name="colorBlind" checked={colorBlindOn(settings)} onChange={e => setSettings({ colorBlind: e.target.checked })} /> {t("settings.colorBlind")}</label></div>
        <p className="tiny muted">{t("settings.colorBlindNote")}</p>
      </Card>
      <Card>
        <Kicker icon="gamepad">{t("settings.controls")}</Kicker>
        <ControlsPanel />
      </Card>
      {/* écran tactile (W-044) : taille des boutons de l'Arène, vibration courte */}
      <Card className="mt16" id="settings-touch">
        <Kicker icon="touch">{t("settings.touch")}</Kicker>
        <div className="label">{t("settings.touchSize")}</div>
        <Seg name="touchSize" value={touchSizeOf(settings)} onChange={v => setSettings({ touchSize: v })} label={t("settings.touchSize")} options={TOUCH_SIZE_IDS.map(v => ({ value: v, label: t("settings.touchSize." + v) }))} />
        <div className="row mt16"><label className="row small"><input type="checkbox" name="touchVibrate" checked={settings.touchVibrate !== false} onChange={e => setSettings({ touchVibrate: e.target.checked })} /> {t("settings.touchVibrate")}</label></div>
        <p className="tiny muted mt8">{t("settings.touchNote")}</p>
      </Card>
      <Card className="mt16">
        <Kicker icon="video">{t("settings.cameras")}</Kicker>
        <div className="label">{t("settings.camera")}</div>
        <Seg value={settings.camera} onChange={v => setSettings({ camera: v })} options={[{ value: "near", label: t("settings.cam.near") }, { value: "far", label: t("settings.cam.far") }, { value: "broadcast", label: t("settings.cam.broadcast") }]} />
        <div className="label mt16">{t("settings.specCam")}</div>
        <Seg value={settings.specCam || "auto"} onChange={v => setSettings({ specCam: v })} options={["auto", "tv", "tactical", "goal", "ball", "player", "free"].map(v => ({ value: v, label: t("cam." + v) }))} />
        <p className="tiny muted mt8">{t("settings.specCamNote")}</p>
        <div className="row mt16"><label className="row small"><input type="checkbox" checked={settings.showHelp} onChange={e => setSettings({ showHelp: e.target.checked })} /> {t("settings.showHelp")}</label></div>
        <div className="row mt8"><label className="row small"><input type="checkbox" checked={settings.hints !== false} onChange={e => setSettings({ hints: e.target.checked })} /> {t("settings.hints")}</label></div>
      </Card>
      <Card className="mt16">
        <Kicker icon="info">{t("settings.about")}</Kicker>
        <p className="small" data-testid="app-version">{t("version.label", { version: versionLabel() })}</p>
      </Card>
    </div>
  );
}
