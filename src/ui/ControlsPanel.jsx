// Réglages des contrôles : schéma (flèches + main gauche / clavier + souris), disposition du clavier,
// clavier visuel, réaffectation des touches, des boutons de souris (4/5, molette) et de la manette,
// options (souris, touches contextuelles, changement de joueur automatique, zone morte, vibrations, sprint progressif).
import { useEffect, useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { useSession } from "../store/session.jsx";
import { reducedFxOn } from "./reducedFx.js";
import { registerPadOwner } from "./padNav.js";
import { Seg, TableWrap } from "./primitives.jsx";
import { Icon } from "./icons.jsx";
import { ACTIONS, MOVE_ACTIONS, KEY_ONLY_ACTIONS, ESSENTIAL_ACTIONS, KEY_PRESETS, PAD_BUTTONS, DEADZONE_RANGE, controlsOf, resolveBindings, codeLabel, padLabel, padPressed, isStandardPad, padDisplayName, mouseBindable, conflicts, bindingConflicts, modifierKeysIn, detectLayout, keysWith } from "../three/controls.js";

// icônes SVG des actions (src/ui/icons.jsx), identiques sur tous les systèmes
export const ACTION_ICONS = { up: "arrow-up", down: "arrow-down", left: "arrow-left", right: "arrow-right", sprint: "runner", shoot: "target", pass: "pass", lob: "lob", skill: "sparkles", tackle: "boot", press: "magnet", switch: "cycle", call: "chat", pu1: "bolt", pu2: "bolt", cam: "video", board: "clipboard", menu: "pause", mute: "volume" };
const GROUP = { up: "move", down: "move", left: "move", right: "move", sprint: "move", shoot: "ball", pass: "ball", lob: "ball", skill: "ball", tackle: "def", press: "def", switch: "meta", call: "meta", pu1: "pu", pu2: "pu", cam: "sys", board: "sys", menu: "sys", mute: "sys" };
const GROUP_COLOR = { move: "var(--lime)", ball: "var(--cyan)", def: "var(--violet)", meta: "var(--gold)", pu: "var(--magenta)", sys: "var(--muted)" };
const CAPTURE_MS = 8000; // une capture sans réponse s'annule (B16)

// clavier visuel (bloc gauche + flèches), positions physiques
const KB_ROWS = [
  ["Escape", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6"],
  ["Tab", "KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyY"],
  ["CapsLock", "KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH"],
  ["ShiftLeft", "KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "KeyN"],
  ["ControlLeft", "AltLeft", "Space"],
];
const WIDE = { Tab: 1.4, CapsLock: 1.7, ShiftLeft: 2.1, ControlLeft: 1.4, AltLeft: 1.2, Space: 5.2, Escape: 1 };

// après la capture d'un bouton de souris : ni menu contextuel, ni navigation, ni clic sur l'élément situé dessous
function swallowMouse(ms = 600) {
  const stop = e => { e.preventDefault(); e.stopPropagation(); };
  const types = ["mouseup", "click", "auxclick", "contextmenu"];
  for (const ty of types) window.addEventListener(ty, stop, true);
  setTimeout(() => { for (const ty of types) window.removeEventListener(ty, stop, true); }, ms);
}
const standardPads = () => { try { return [...(navigator.getGamepads?.() || [])].filter(isStandardPad); } catch { return []; } };
const latestPad = () => standardPads().reduce((x, y) => (!x || (+y.timestamp || 0) > (+x.timestamp || 0) ? y : x), null);

export function ControlsPanel() {
  const { t, lang } = useI18n();
  const { settings, setSettings } = useSession();
  const c = controlsOf(settings); const b = resolveBindings(c);
  const [detected, setDetected] = useState(null);
  const [capture, setCapture] = useState(null); // { action, kind: "key" | "mouse" | "pad", index }
  const [capMsg, setCapMsg] = useState(null);
  const [padInfo, setPadInfo] = useState(null); // { name, standard }
  const set = patch => setSettings({ controls: { ...c, ...patch } });
  const L = code => codeLabel(code, c.layout, lang);
  const P = i => padLabel(i, c.padStyle);
  const dup = conflicts(b.keys), dupMouse = bindingConflicts(b.mouse), dupPad = bindingConflicts(b.pad);
  const mods = modifierKeysIn(b.keys);
  const shiftBound = ACTIONS.some(a => b.keys[a].some(k => k === "ShiftLeft" || k === "ShiftRight"));

  useEffect(() => { detectLayout().then(setDetected); }, []);
  // manette détectée (standard ou non)
  useEffect(() => {
    const scan = () => {
      let all = []; try { all = [...(navigator.getGamepads?.() || [])].filter(x => x && x.connected); } catch { /* API absente */ }
      const p = all.find(isStandardPad) || all[0];
      setPadInfo(p ? { name: padDisplayName(p.id), standard: isStandardPad(p) } : null);
    };
    scan(); window.addEventListener("gamepadconnected", scan); window.addEventListener("gamepaddisconnected", scan);
    const h = setInterval(scan, 2000);
    return () => { window.removeEventListener("gamepadconnected", scan); window.removeEventListener("gamepaddisconnected", scan); clearInterval(h); };
  }, []);

  // capture d'une touche, d'un bouton de souris ou de manette pour la réaffectation
  useEffect(() => {
    if (!capture) return undefined;
    const { action, kind, index } = capture;
    const done = () => setCapture(null);
    const offs = [];
    const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); offs.push(() => target.removeEventListener(type, fn, opts)); };
    const timer = setTimeout(done, CAPTURE_MS);
    on(window, "blur", done);
    // clavier : « couper le son » non réaffecté reste lié à la lettre M de la disposition (controls.js keysWith)
    const setList = (field, list) => set({ [field]: field === "keys" ? keysWith(c, b.keys, action, list) : { ...b[field], [action]: list } });
    if (kind === "key") {
      on(window, "keydown", e => {
        e.preventDefault(); e.stopPropagation();
        if (e.code === "Escape" && action !== "menu") return done();
        const list = [...(b.keys[action] || [])];
        if (e.code === "Backspace" || e.code === "Delete") {
          list.splice(index, 1);
          if (ESSENTIAL_ACTIONS.includes(action) && !list.filter(Boolean).length) { setCapMsg(t("ctl.essential")); return done(); } // B15
        } else list[index] = e.code;
        setList("keys", [...new Set(list.filter(Boolean))].slice(0, 3)); setCapMsg(null); done();
      }, true);
      on(window, "pointerdown", e => { if (!e.target?.closest?.("[data-capture]")) done(); }, true); // clic ailleurs : annulé
    } else if (kind === "mouse") {
      const bind = code => {
        if (!mouseBindable(action, code)) return;
        const list = [...(b.mouse[action] || [])]; list[index] = code;
        setList("mouse", [...new Set(list.filter(Boolean))].slice(0, 2)); setCapMsg(null); done();
      };
      // clic gauche ailleurs que sur la case armée : capture annulée, le clic suit son cours (B16) ;
      // le clic gauche s'affecte en cliquant sur la case armée elle-même ; les autres boutons s'affectent partout
      on(window, "mousedown", e => {
        if (e.button === 0 && !e.target?.closest?.("[data-armed]")) { done(); return; }
        e.preventDefault(); e.stopPropagation();
        if (e.button >= 0 && e.button <= 4) { swallowMouse(); bind("Mouse" + e.button); }
      }, true);
      // molette sur une action maintenue (tir, sprint, pressing, tableau) : refusée avec une explication, et la page
      // défile normalement (la capture reste armée pour un clic)
      on(window, "wheel", e => {
        if (!e.deltaY) return;
        const code = e.deltaY < 0 ? "WheelUp" : "WheelDown";
        if (!mouseBindable(action, code)) { setCapMsg(t("ctl.wheelHeld", { action: t("controls." + action) })); return; }
        e.preventDefault(); bind(code);
      }, { capture: true, passive: false });
      on(window, "keydown", e => {
        if (e.code === "Escape") { e.preventDefault(); done(); }
        else if (e.code === "Backspace" || e.code === "Delete") { e.preventDefault(); const list = [...(b.mouse[action] || [])]; list.splice(index, 1); setList("mouse", list); done(); }
      }, true);
    } else {
      // manette : on attend l'appui d'un NOUVEAU bouton (seuil commun, boutons hors mapping ignorés : B14)
      const owner = registerPadOwner("capture"); owner.set(true); offs.push(() => owner.release()); // pas de navigation pendant la capture
      let raf = 0, base = null, key = null;
      const poll = () => {
        const p = latestPad();
        if (p) {
          const k = p.id + "#" + p.index; if (k !== key) { key = k; base = null; }
          const pressed = Array.from({ length: PAD_BUTTONS }, (_, i) => padPressed(p.buttons?.[i]));
          if (!base) base = pressed;
          const i = pressed.findIndex((v, j) => v && !base[j]);
          if (i >= 0) { const list = [...(b.pad[action] || [])]; list[index] = i; setList("pad", [...new Set(list.filter(x => x != null))].slice(0, 3)); setCapMsg(null); done(); return; }
          base = base.map((v, j) => v && pressed[j]);
        }
        raf = requestAnimationFrame(poll);
      };
      raf = requestAnimationFrame(poll); offs.push(() => cancelAnimationFrame(raf));
      on(window, "keydown", e => { if (e.code === "Escape") { e.preventDefault(); done(); } }, true);
      on(window, "pointerdown", e => { if (!e.target?.closest?.("[data-capture]")) done(); }, true);
    }
    return () => { clearTimeout(timer); offs.forEach(f => f()); };
  }, [capture]); // eslint-disable-line react-hooks/exhaustive-deps

  const actionsOfKey = code => b.keyToActions.get(code) || [];
  const chip = (a, i, kind, label, ariaKey, dupSet, value) => {
    const cap = capture?.kind === kind && capture.action === a && capture.index === i;
    return <button key={kind + i} type="button" data-capture="" data-armed={cap ? "" : undefined} className={"kbd bind" + (kind === "key" ? "" : " " + kind) + (cap ? " cap" : "") + (value != null && dupSet.has(value) ? " dup" : "")} onClick={() => { setCapMsg(null); setCapture({ action: a, kind, index: i }); }} aria-label={t(ariaKey, { action: t("controls." + a) })}>{cap ? t(kind === "key" ? "ctl.pressKey" : kind === "mouse" ? "ctl.pressMouse" : "ctl.pressButton") : label ?? "+"}</button>;
  };
  const keyChip = (a, i) => { const code = b.keys[a][i]; return chip(a, i, "key", code ? L(code) : null, "ctl.rebind", dup, code); };
  const mouseChip = (a, i) => { const code = b.mouse[a]?.[i]; return chip(a, i, "mouse", code ? L(code) : null, "ctl.rebindMouse", dupMouse, code); };
  const padChip = (a, i) => { const btn = b.pad[a]?.[i]; return chip(a, i, "pad", btn != null ? P(btn) : null, "ctl.rebindPad", dupPad, btn); };
  // essai : même dosage qu'en match (intensité, effets réduits)
  const testVibration = () => {
    const k = (b.vibration ? b.vibrationIntensity : 0) * (reducedFxOn(settings) ? 0.5 : 1);
    if (k > 0) latestPad()?.vibrationActuator?.playEffect?.("dual-rumble", { duration: 300, strongMagnitude: 0.8 * k, weakMagnitude: 0.5 * k })?.catch?.(() => {});
  };

  return (
    <div className="controls-panel">
      <div className="label">{t("ctl.scheme")}</div>
      <Seg value={c.preset} onChange={v => set({ preset: v, keys: null })} options={Object.keys(KEY_PRESETS).map(k => ({ value: k, label: t("ctl.scheme." + k) }))} />
      <p className="tiny muted mt8">{t("ctl.scheme." + c.preset + ".desc")}</p>

      <div className="label mt16">{t("ctl.layout")}</div>
      <Seg value={c.layout} onChange={v => set({ layout: v })} options={["auto", "azerty", "qwerty", "qwertz"].map(k => ({ value: k, label: k === "auto" ? t("ctl.layout.auto", { l: (detected || "…").toUpperCase() }) : k.toUpperCase() }))} />
      <p className="tiny muted mt8">{t("ctl.layoutNote")}</p>

      {/* clavier visuel : main gauche + flèches */}
      <div className="kb-visual mt16" aria-hidden="true">
        <div className="kb-left">
          {KB_ROWS.map((row, r) => <div key={r} className="kb-row">{row.map(code => { const acts = actionsOfKey(code); const g = acts[0] && GROUP[acts[0]];
            return <div key={code} className={"kb-key" + (acts.length ? " on" : "")} style={{ flex: WIDE[code] || 1, "--kc": g ? GROUP_COLOR[g] : undefined }}>
              <span className="kb-cap">{L(code)}</span>{acts.length > 0 && <span className="kb-act">{acts.map(a => <span key={a}><Icon name={ACTION_ICONS[a]} />{a === "pu1" ? <sub>1</sub> : a === "pu2" ? <sub>2</sub> : null}</span>)}</span>}
            </div>; })}</div>)}
        </div>
        <div className="kb-arrows">
          {[["", "ArrowUp", ""], ["ArrowLeft", "ArrowDown", "ArrowRight"]].map((row, r) => <div key={r} className="kb-row">{row.map((code, i) => code ? <div key={code} className={"kb-key" + (actionsOfKey(code).length ? " on" : "")} style={{ "--kc": actionsOfKey(code).length ? GROUP_COLOR.move : undefined }}><span className="kb-cap">{L(code)}</span></div> : <div key={i} className="kb-key ghost" />)}</div>)}
          <div className="tiny muted center mt8">{c.preset === "arrows" ? t("ctl.rightHand") : ""}</div>
        </div>
      </div>
      <div className="kb-legend">{Object.entries(GROUP_COLOR).map(([g, col]) => <span key={g} className="tiny" style={{ "--kc": col }}><span className="dot" /> {t("ctl.group." + g)}</span>)}</div>

      <div className="row between mt16"><div className="label m0">{t("ctl.bindings")}</div>
        <div className="row gap-2"><button className="btn small ghost" onClick={() => set({ keys: null })}><Icon name="reset" />{t("ctl.resetKeys")}</button><button className="btn small ghost" onClick={() => set({ mouse: null })}><Icon name="reset" />{t("ctl.resetMouse")}</button><button className="btn small ghost" onClick={() => set({ pad: null })}><Icon name="reset" />{t("ctl.resetPad")}</button></div></div>
      {dup.size > 0 && <p className="tiny note t-coral"><Icon name="alert" />{t("ctl.conflicts", { keys: [...dup].map(L).join(", ") })}</p>}
      {dupMouse.size > 0 && <p className="tiny note t-coral"><Icon name="alert" />{t("ctl.mouseConflicts", { buttons: [...dupMouse].map(L).join(", ") })}</p>}
      {dupPad.size > 0 && <p className="tiny note t-coral"><Icon name="alert" />{t("ctl.padConflicts", { buttons: [...dupPad].map(P).join(", ") })}</p>}
      {mods.length > 0 && <p className="tiny note t-gold"><Icon name="alert" />{t("ctl.modifierWarn", { keys: mods.map(L).join(", ") })}</p>}
      {capMsg && <p className="tiny note t-gold" role="status"><Icon name="alert" />{capMsg}</p>}
      <TableWrap>
        <table className="table bind-table">
          <thead><tr><th>{t("help.action")}</th><th>{t("ctl.col.keys")}</th><th>{t("ctl.col.mouse")}</th><th>{t("help.gamepad")}</th></tr></thead>
          <tbody>{ACTIONS.map(a => (
            <tr key={a}>
              <td className="small" style={{ "--kc": GROUP_COLOR[GROUP[a]] }}><span className="bind-action"><span className="dot" /><Icon name={ACTION_ICONS[a]} />{t("controls." + a)}</span></td>
              <td><div className="bind-chips">{[0, 1].map(i => (i < b.keys[a].length + 1 ? keyChip(a, i) : null))}</div></td>
              <td>{MOVE_ACTIONS.includes(a) || KEY_ONLY_ACTIONS.includes(a) ? <span className="tiny muted">—</span> : <div className={"bind-chips" + (b.mouseCamera ? "" : " off")}>{[0, 1].map(i => (i < (b.mouse[a]?.length || 0) + 1 ? mouseChip(a, i) : null))}</div>}</td>
              <td>{MOVE_ACTIONS.includes(a) ? <span className="tiny muted">{t("controls.leftStick")}</span> : KEY_ONLY_ACTIONS.includes(a) ? <span className="tiny muted">—</span> : <div className="bind-chips">{[0, 1].map(i => (i < (b.pad[a]?.length || 0) + 1 ? padChip(a, i) : null))}</div>}</td>
            </tr>))}</tbody>
        </table>
      </TableWrap>
      <p className="tiny muted">{t("ctl.bindHelp")}</p>
      {!b.mouseCamera && <p className="tiny muted">{t("ctl.mouseOff")}</p>}
      {shiftBound && <p className="tiny muted note"><Icon name="info" />{t("ctl.stickyNote", { key: L("ShiftLeft") })}</p>}

      <div className="label mt16">{t("ctl.mouse")}</div>
      <Seg value={c.mouseCamera == null ? "auto" : c.mouseCamera ? "on" : "off"} onChange={v => set({ mouseCamera: v === "auto" ? null : v === "on" })} options={["auto", "on", "off"].map(v => ({ value: v, label: t("ctl.mouse." + v) }))} />
      <p className="tiny muted mt8">{t("ctl.mouseNote", { menu: b.keys.menu.map(L).join(" / ") })}</p>
      <label className="label mt16" htmlFor="sens">{t("settings.sensitivity")} — {settings.sensitivity.toFixed(1)}</label>
      <input id="sens" className="range" type="range" min="0.3" max="2.5" step="0.1" value={settings.sensitivity} onChange={e => setSettings({ sensitivity: +e.target.value })} />
      <div className="row mt8"><label className="row small"><input type="checkbox" checked={settings.invertY} onChange={e => setSettings({ invertY: e.target.checked })} /> {t("settings.invertY")}</label></div>

      <div className="row mt16"><label className="row small"><input type="checkbox" checked={c.contextKeys} onChange={e => set({ contextKeys: e.target.checked })} /> {t("ctl.context", { pass: b.keys.pass.map(L).join("/"), shoot: b.keys.shoot.map(L).join("/") })}</label></div>
      <div className="label mt16">{t("settings.autoSwitch")}</div>
      <Seg value={c.autoSwitch} onChange={v => set({ autoSwitch: v })} options={["off", "pass", "assist"].map(v => ({ value: v, label: t("settings.autoSwitch." + v) }))} />
      <p className="tiny muted mt8">{t("settings.autoSwitch.note")}</p>

      <div className="label mt16"><Icon name="gamepad" />{t("ctl.gamepad")}</div>
      <p className={"small " + (padInfo ? (padInfo.standard ? "t-lime" : "t-gold") : "t-muted")}>{padInfo ? (padInfo.standard ? t("ctl.padFound", { name: padInfo.name }) : t("ctl.padNonStandard", { name: padInfo.name })) : t("ctl.padNone")}</p>
      <Seg value={c.padStyle} onChange={v => set({ padStyle: v })} options={[{ value: "xbox", label: "Xbox" }, { value: "ps", label: "PlayStation" }]} />
      <label className="label mt16" htmlFor="deadzone">{t("ctl.deadzone", { pct: Math.round(b.deadzone * 100) })}</label>
      <input id="deadzone" className="range" type="range" min={DEADZONE_RANGE[0]} max={DEADZONE_RANGE[1]} step="0.01" value={b.deadzone} onChange={e => set({ deadzone: +e.target.value })} />
      <p className="tiny muted">{t("ctl.deadzoneNote")}</p>
      <div className="row mt8"><label className="row small"><input type="checkbox" checked={b.analogSprint} onChange={e => set({ analogSprint: e.target.checked })} /> {t("ctl.analogSprint", { pad: b.pad.sprint.map(P).join(" / ") || "—" })}</label></div>
      <div className="row mt8">
        <label className="row small"><input type="checkbox" checked={b.vibration} onChange={e => set({ vibration: e.target.checked })} /> {t("ctl.vibration")}</label>
        <button className="btn small ghost" disabled={!padInfo?.standard} onClick={testVibration}><Icon name="vibrate" />{t("ctl.testVibration")}</button>
      </div>
      <label className="label mt8" htmlFor="vibint">{t("ctl.vibrationIntensity", { pct: Math.round(b.vibrationIntensity * 100) })}</label>
      <input id="vibint" className="range" type="range" min="0" max="1" step="0.1" value={b.vibrationIntensity} disabled={!b.vibration} onChange={e => set({ vibrationIntensity: +e.target.value })} />
      <p className="tiny muted">{t("ctl.vibrationNote")}</p>
      <p className="tiny muted mt8">{t("ctl.padNav", { a: P(0), b: P(1), lb: P(4), rb: P(5), start: P(9) })}</p>
      <p className="tiny muted mt8">{t("ctl.padNote")}</p>
    </div>
  );
}
