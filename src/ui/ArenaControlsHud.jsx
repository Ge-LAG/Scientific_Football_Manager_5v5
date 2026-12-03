// HUD interactif des commandes en direct, callout de dribbles néon et tutoriel interactif des touches (T-005).
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n/index.jsx";
import { Icon, Card } from "./components.jsx";
import { resolveBindings } from "../three/controls.js";

const SKILL_STYLE = {
  elastico: { color: "#00F0FF", icon: "⚡" },
  rainbow: { color: "#FF00E5", icon: "🌈" },
  fakeshot: { color: "#FFD700", icon: "🎭" },
  roulette: { color: "#C084FC", icon: "🌀" },
  nutmeg: { color: "#B8FF00", icon: "🔥" },
  stepover: { color: "#38BDF8", icon: "✂️" },
  cut: { color: "#22D3EE", icon: "↪️" },
  feint: { color: "#FACC15", icon: "💨" },
  wallpass: { color: "#34D399", icon: "🧱" },
  wallkick: { color: "#FB923C", icon: "🦘" },
};

// Construit l'index inverse code clavier / bouton souris → liste d'actions liées (100 % dynamique selon les réglages).
function usePressedActions(controls, enabled = true) {
  const [codes, setCodes] = useState(() => new Set());
  const [btns, setBtns] = useState(() => new Set());

  useEffect(() => {
    if (!enabled) { setCodes(new Set()); setBtns(new Set()); return; }
    const onDown = e => {
      if (!e.code) return;
      setCodes(prev => { if (prev.has(e.code)) return prev; const n = new Set(prev); n.add(e.code); return n; });
    };
    const onUp = e => {
      if (!e.code) return;
      setCodes(prev => { if (!prev.has(e.code)) return prev; const n = new Set(prev); n.delete(e.code); return n; });
    };
    const onMDown = e => {
      setBtns(prev => { if (prev.has(e.button)) return prev; const n = new Set(prev); n.add(e.button); return n; });
    };
    const onMUp = e => {
      setBtns(prev => { if (!prev.has(e.button)) return prev; const n = new Set(prev); n.delete(e.button); return n; });
    };
    const onBlur = () => { setCodes(new Set()); setBtns(new Set()); };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("mousedown", onMDown);
    window.addEventListener("mouseup", onMUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("mousedown", onMDown);
      window.removeEventListener("mouseup", onMUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [enabled]);

  const resolved = useMemo(() => resolveBindings(controls), [controls]);
  const active = useMemo(() => {
    const out = new Set();
    for (const [act, list] of Object.entries(resolved.keys || {})) {
      if (Array.isArray(list) && list.some(c => codes.has(c))) out.add(act);
    }
    if (resolved.mouse) {
      for (const [act, b] of Object.entries(resolved.mouse)) {
        if (typeof b === "number" && btns.has(b)) out.add(act);
      }
    }
    return out;
  }, [resolved, codes, btns]);

  return active;
}

// Prédit le geste technique qui partirait à l'instant T selon les touches maintenues (retour immédiat sur la barre live).
function predictLiveDribble(active, me) {
  if (!me) return null;
  if (!me.hasBall) return me.nearWall ? "wallkick" : null;
  if (me.charging) return "fakeshot";
  const up = active.has("up"), down = active.has("down"), left = active.has("left"), right = active.has("right");
  const sprint = active.has("sprint") || !!me.sprinting;
  if (down && !up) return "roulette";
  if ((left || right) && !up && !down) return sprint ? "elastico" : "cut";
  if (up && !down) return sprint ? "rainbow" : "stepover";
  if (left || right) return sprint ? "elastico" : "cut";
  return "feint";
}

export function LiveControlsBar({ keys, hud, me, onOpenTutorial }) {
  const { t } = useI18n();
  const active = usePressedActions(keys.controls, true);
  const pad = !!hud?.usingPad;
  const label = a => (pad ? keys.padOf(a) : keys.kbmOf(a));
  const hasBall = !!me?.hasBall;
  const nextMove = predictLiveDribble(active, me);

  const actions = hasBall
    ? [
        { id: "sprint", lbl: t("liveHud.sprint") },
        { id: "shoot", lbl: me?.charging ? t("liveHud.releaseShoot") : t("liveHud.shoot"), lit: active.has("shoot") || !!me?.charging },
        { id: "pass", lbl: me?.charging ? t("skill.fakeshot") : t("liveHud.pass"), accent: !!me?.charging },
        { id: "lob", lbl: t("liveHud.lob") },
        { id: "skill", lbl: nextMove ? t("skill." + nextMove) : t("liveHud.skill"), accent: true },
      ]
    : [
        { id: "sprint", lbl: t("liveHud.sprint") },
        { id: "tackle", lbl: t("liveHud.tackle") },
        { id: "press", lbl: t("liveHud.press") },
        { id: "call", lbl: t("liveHud.call") },
        { id: "switch", lbl: t("liveHud.switch") },
      ];

  return (
    <div className="live-keys" role="region" aria-label={t("liveHud.aria")}>
      <span className={"live-mode " + (hasBall ? "atk" : "def")}>
        {hasBall ? t("liveHud.attack") : t("liveHud.defense")}
      </span>
      {!pad && (
        <div className="live-dpad" aria-hidden="true">
          <span className={"live-dir" + (active.has("up") ? " lit" : "")}>▲</span>
          <div className="live-dpad-row">
            <span className={"live-dir" + (active.has("left") ? " lit" : "")}>◀</span>
            <span className={"live-dir" + (active.has("down") ? " lit" : "")}>▼</span>
            <span className={"live-dir" + (active.has("right") ? " lit" : "")}>▶</span>
          </div>
        </div>
      )}
      <div className="live-keys-list">
        {actions.map(a => {
          const isLit = a.lit ?? active.has(a.id);
          return (
            <div key={a.id} className={"live-key" + (isLit ? " lit" : "") + (a.accent ? " accent" : "")}>
              <span className="kbd">{label(a.id)}</span>
              <span className="live-key-lbl">{a.lbl}</span>
            </div>
          );
        })}
      </div>
      <button type="button" className="btn xs ghost live-tut-btn" onClick={onOpenTutorial} title={t("tutorial.title")}>
        🎓 {t("tutorial.openBtn")}
      </button>
    </div>
  );
}

export function SkillCallout({ callout, reducedFx }) {
  const { t } = useI18n();
  if (!callout) return null;
  const st = SKILL_STYLE[callout.move] || { color: "#00F0FF", icon: "✨" };
  return (
    <div className={"skill-callout" + (reducedFx ? " reduced" : "")} style={{ "--sc": st.color }} role="status" aria-live="polite">
      <span className="skill-callout-ico">{st.icon}</span>
      <span className="skill-callout-name">{t("skill." + callout.move)}</span>
      {callout.combo > 1 && <span className="skill-callout-combo">×{callout.combo}</span>}
      {callout.beat && <span className="skill-callout-beat">{t("liveHud.beat")}</span>}
    </div>
  );
}

export function ControlsTutorialModal({ keys, pad, onClose }) {
  const { t } = useI18n();
  const [tab, setTab] = useState("practice");
  const active = usePressedActions(keys.controls, true);
  const [done, setDone] = useState(() => ({}));
  const k = a => (pad ? keys.padOf(a) : keys.kbmOf(a));

  const steps = useMemo(() => [
    { id: "move", actions: ["up", "down", "left", "right"], key: pad ? t("controls.leftStick") : keys.moveKeys, title: t("tutorial.step.move"), desc: t("tutorial.step.moveDesc") },
    { id: "sprint", actions: ["sprint"], key: k("sprint"), title: t("tutorial.step.sprint"), desc: t("tutorial.step.sprintDesc") },
    { id: "pass", actions: ["pass"], key: k("pass"), title: t("tutorial.step.pass"), desc: t("tutorial.step.passDesc") },
    { id: "shoot", actions: ["shoot"], key: k("shoot"), title: t("tutorial.step.shoot"), desc: t("tutorial.step.shootDesc") },
    { id: "skill", actions: ["skill"], key: k("skill"), title: t("tutorial.step.skill"), desc: t("tutorial.step.skillDesc") },
    { id: "tackle", actions: ["tackle", "press"], key: `${k("tackle")} / ${k("press")}`, title: t("tutorial.step.defense"), desc: t("tutorial.step.defenseDesc") },
  ], [pad, keys, t]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setDone(prev => {
      let changed = false;
      const next = { ...prev };
      for (const s of steps) {
        if (!next[s.id] && s.actions.some(a => active.has(a))) { next[s.id] = true; changed = true; }
      }
      return changed ? next : prev;
    });
  }, [active, steps]);

  const doneCount = steps.filter(s => done[s.id]).length;

  const dribbles = [
    { id: "elastico", combo: `${k("sprint")} + ◀/▶ + ${k("skill")}`, tip: t("tutorial.dribble.elastico") },
    { id: "rainbow", combo: `${k("sprint")} + ▲ + ${k("skill")}`, tip: t("tutorial.dribble.rainbow") },
    { id: "fakeshot", combo: `${k("shoot")} → ${k("pass")} / ${k("skill")}`, tip: t("tutorial.dribble.fakeshot") },
    { id: "roulette", combo: `▼ + ${k("skill")}`, tip: t("tutorial.dribble.roulette") },
    { id: "nutmeg", combo: `${k("sprint")} + ▲ + ${k("skill")} (${t("tutorial.vsDefender")})`, tip: t("tutorial.dribble.nutmeg") },
    { id: "stepover", combo: `▲ + ${k("skill")}`, tip: t("tutorial.dribble.stepover") },
    { id: "cut", combo: `◀/▶ + ${k("skill")}`, tip: t("tutorial.dribble.cut") },
    { id: "feint", combo: `${k("skill")}`, tip: t("tutorial.dribble.feint") },
    { id: "wallpass", combo: `→ 🧱 + ${k("skill")}`, tip: t("tutorial.dribble.wallpass") },
    { id: "wallkick", combo: `🧱 → + ${k("skill")}`, tip: t("tutorial.dribble.wallkick") },
  ];

  return (
    <div className="hud-menu" role="dialog" aria-modal="true" aria-label={t("tutorial.title")}>
      <Card elevated className="tut-modal">
        <div className="row between mb8">
          <div className="h2 m0">🎓 {t("tutorial.title")}</div>
          <button type="button" className="btn sm ghost" onClick={onClose} aria-label={t("common.close")}><Icon name="close" /></button>
        </div>
        <p className="small muted mt0 mb8">{t("tutorial.lead")}</p>
        <div className="row gap-1 mb12">
          <button type="button" className={"btn sm " + (tab === "practice" ? "primary" : "ghost")} onClick={() => setTab("practice")}>
            ⌨️ {t("tutorial.tabPractice")} ({doneCount}/{steps.length})
          </button>
          <button type="button" className={"btn sm " + (tab === "dribbles" ? "magenta" : "ghost")} onClick={() => setTab("dribbles")}>
            ⚡ {t("tutorial.tabDribbles")} ({dribbles.length})
          </button>
        </div>

        {tab === "practice" ? (
          <div className="tut-steps">
            {steps.map(s => {
              const isOk = !!done[s.id];
              const isLit = s.actions.some(a => active.has(a));
              return (
                <div key={s.id} className={"tut-step" + (isOk ? " ok" : "") + (isLit ? " lit" : "")}>
                  <span className="tut-check">{isOk ? "✅" : "⬜"}</span>
                  <div className="grow">
                    <div className="row between">
                      <strong>{s.title}</strong>
                      <span className="kbd">{s.key}</span>
                    </div>
                    <div className="tiny muted">{s.desc}</div>
                  </div>
                </div>
              );
            })}
            {doneCount === steps.length && (
              <div className="tut-done">🏆 {t("tutorial.allDone")}</div>
            )}
          </div>
        ) : (
          <div className="tut-dribbles">
            {dribbles.map(d => {
              const st = SKILL_STYLE[d.id] || { color: "#00F0FF", icon: "✨" };
              return (
                <div key={d.id} className="tut-dribble" style={{ "--sc": st.color }}>
                  <div className="row between mb4">
                    <strong>{st.icon} {t("skill." + d.id)}</strong>
                    <span className="kbd">{d.combo}</span>
                  </div>
                  <div className="tiny muted">{d.tip}</div>
                </div>
              );
            })}
          </div>
        )}

        <div className="row between mt16">
          <span className="tiny muted">{t("tutorial.footerHint")}</span>
          <button type="button" className="btn primary" onClick={onClose}><Icon name="play" />{t("arena.resume")}</button>
        </div>
      </Card>
    </div>
  );
}
