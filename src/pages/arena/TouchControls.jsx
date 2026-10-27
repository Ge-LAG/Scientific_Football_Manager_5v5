// Commandes tactiles de l'Arène (W-044) : joystick flottant dans la moitié gauche (il apparaît sous le pouce et le
// suit), grappe de boutons sous le pouce droit avec libellés contextuels (Tir → Tacle / Plongeon, Passe maintenue →
// Pressing quand l'adversaire a le ballon, comme au clavier), 2 power-ups et geste technique avec anneau de recharge,
// boutons menu et caméra, tailles S / M / L, vibration courte facultative ; invitation à passer en paysage.
// Écouteurs tactiles natifs { passive: false } : React les pose en passif, preventDefault y serait sans effet
// (défilement de la page, clic fantôme). Logique pure dans touchModel.js.
import { useEffect, useRef, useState } from "react";
import { getPowerUp, puText } from "../../../shared/data/content.js";
import { Icon } from "../../ui/icons.jsx";
import { TYPE_ICON } from "../../ui/LoadoutPicker.jsx";
import { TOUCH_SIZES, touchButtons, touchContext, touchLayout, stickVector, stickOrigin, inStickZone, buzz } from "./touchModel.js";

const TONES = { coral: "var(--coral)", cyan: "var(--cyan)", lime: "var(--lime)", magenta: "var(--magenta)", gold: "var(--gold)", violet: "var(--violet)", white: "var(--white)" };
const viewH = () => (typeof window !== "undefined" ? window.innerHeight || 800 : 800);

export function TouchControls({ touch, t, lang = "fr", hud, slots, mySlot, contextKeys = true, canSwitch = false, size = "M", vibrate = true, color, onMenu }) {
  const rootRef = useRef(null), baseRef = useRef(null), knobRef = useRef(null);
  const [vh, setVh] = useState(viewH);
  useEffect(() => { const f = () => setVh(viewH()); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const z = TOUCH_SIZES[size] || TOUCH_SIZES.M;
  const me = hud?.me; const pus = (me?.pus || []).slice(0, 2);
  const ctx = touchContext({ hud, slots, mySlot, contextKeys });
  const buttons = touchButtons({ contextKeys, canSwitch, ctx, pus: pus.length });
  const { cells, shape } = touchLayout({ buttons, size, height: vh });
  const cellOf = id => cells.find(c => c.id === id);
  const live = useRef(null); live.current = { touch, vibrate, onMenu, radius: z.stick / 2 };

  useEffect(() => {
    const root = rootRef.current; if (!root) return undefined;
    const L = () => live.current;
    let stick = null; const held = new Map(); // doigt → { el, acts }
    const idle = () => { const b = baseRef.current; if (b) { b.classList.add("idle"); b.style.left = ""; b.style.top = ""; } if (knobRef.current) knobRef.current.style.transform = ""; };
    const placeBase = (x, y) => { const b = baseRef.current, r = root.getBoundingClientRect(); if (!b) return; b.classList.remove("idle"); b.style.left = `${x - r.left}px`; b.style.top = `${y - r.top}px`; };
    const press = (el, id) => {
      const act = el.dataset.act, T = L().touch;
      if (act === "menu") { L().onMenu?.(); return; }
      buzz(globalThis.navigator, el.dataset.main ? "strong" : "tap", L().vibrate);
      el.classList.add("down");
      T.btn.add(act);
      if (el.dataset.hold) { const acts = [act]; if (el.dataset.holdAs) { T.btn.add(el.dataset.holdAs); acts.push(el.dataset.holdAs); } held.set(id, { el, acts }); }
      else setTimeout(() => el.classList.remove("down"), 140);
    };
    const release = id => { const h = held.get(id); if (!h) return; for (const a of h.acts) L().touch.btn.delete(a); h.el.classList.remove("down"); held.delete(id); };
    const endStick = () => { stick = null; const T = L().touch; T.mx = 0; T.mz = 0; idle(); };
    const steer = (x, y) => {
      const v = stickVector(stick.ox, stick.oy, x, y, L().radius);
      if (v.ox !== stick.ox || v.oy !== stick.oy) { stick.ox = v.ox; stick.oy = v.oy; placeBase(v.ox, v.oy); } // la base suit le pouce
      const T = L().touch; T.mx = v.mx; T.mz = v.mz;
      if (knobRef.current) knobRef.current.style.transform = `translate(${v.dx}px, ${v.dy}px)`;
    };
    // centre de la base au repos (anneau visible en bas à gauche) : s'y poser l'utilise comme un joystick fixe
    const restCenter = () => { const b = baseRef.current; if (!b?.classList.contains("idle")) return null; const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; };
    const onStart = e => {
      let used = false; const r = root.getBoundingClientRect();
      for (const tt of e.changedTouches) {
        const btn = tt.target?.closest?.("[data-act]");
        if (btn && root.contains(btn)) { used = true; press(btn, tt.identifier); continue; }
        if (!stick && tt.target?.closest?.(".touch-zone") && inStickZone(tt.clientX - r.left, tt.clientY - r.top, r.width, r.height)) {
          used = true; const o = stickOrigin(tt.clientX, tt.clientY, restCenter(), L().radius);
          stick = { id: tt.identifier, ox: o.x, oy: o.y }; placeBase(o.x, o.y); steer(tt.clientX, tt.clientY);
        }
      }
      if (used && e.cancelable) e.preventDefault();
    };
    const onMove = e => {
      if (!stick) return;
      for (const tt of e.changedTouches) {
        if (tt.identifier !== stick.id) continue;
        steer(tt.clientX, tt.clientY);
        if (e.cancelable) e.preventDefault();
      }
    };
    // fin du contact, y compris interrompu par le système (notification, appel, geste : B13)
    const onEnd = e => { for (const tt of e.changedTouches) { if (stick && tt.identifier === stick.id) endStick(); release(tt.identifier); } };
    const opts = { passive: false };
    root.addEventListener("touchstart", onStart, opts); root.addEventListener("touchmove", onMove, opts);
    root.addEventListener("touchend", onEnd, opts); root.addEventListener("touchcancel", onEnd, opts);
    return () => {
      root.removeEventListener("touchstart", onStart, opts); root.removeEventListener("touchmove", onMove, opts);
      root.removeEventListener("touchend", onEnd, opts); root.removeEventListener("touchcancel", onEnd, opts);
      for (const id of [...held.keys()]) release(id); endStick();
    };
  }, []);

  const label = b => (b.pu != null ? puText(getPowerUp(pus[b.pu]?.id), lang)?.nom || t("touch.pu", { n: b.pu + 1 }) : t(b.label));
  return (
    <div className={`touch-ui touch-${size.toLowerCase()} touch-${shape}`} ref={rootRef} style={{ "--tb": `${z.btn}px`, "--tm": `${z.main}px`, "--ts": `${z.stick}px`, "--pc": color }} data-context={ctx.keeper ? "keeper" : ctx.defending ? "defend" : "attack"}>
      <div className="touch-zone" aria-hidden="true" />
      <div className="touch-stick idle" ref={baseRef} aria-hidden="true"><div className="knob" ref={knobRef} /></div>
      <div className="touch-top">
        <button type="button" className="touch-menu" data-act="menu" aria-label={t("touch.menu")} onClick={onMenu}><Icon name="more" /></button>
        <button type="button" className="touch-cam" data-act="cam" aria-label={t("touch.cam")}><Icon name="video" /></button>
      </div>
      <div className="touch-btns" role="group" aria-label={t("touch.group")}>
        {buttons.map(b => {
          const c = cellOf(b.id); const u = b.pu != null ? pus[b.pu] : null; const pu = u ? getPowerUp(u.id) : null;
          const sk = b.id === "skill" ? me?.skill : null;
          const cd = u ? (u.active ? 0 : u.cd) : sk ? sk.cd || 0 : 0;
          const max = u ? pu?.arena?.cooldown || 45 : sk ? sk.max || 0 : 0;
          const pct = u?.active || !max || cd <= 0.05 ? 1 : Math.max(0, 1 - cd / max);
          const icon = pu ? TYPE_ICON[pu.type] || "bolt" : b.icon;
          return (
            <button key={b.id} type="button" className={"tbtn" + (b.main ? " main" : "") + (u?.active ? " active" : "") + (pct < 1 ? " cooling" : "") + (b.swapped ? " ctx" : "")}
              data-act={b.act} data-id={b.id} data-hold={b.hold ? "1" : undefined} data-hold-as={b.holdAs} data-main={b.main ? "1" : undefined}
              style={{ "--x": `${c.x}px`, "--y": `${c.y}px`, "--d": `${c.d}px`, "--tc": TONES[b.tone] || "var(--cyan)", "--pct": pct }} aria-label={label(b)}>
              <Icon name={icon} />
              <span className="tbtn-label">{u && pct < 1 && !u.active ? `${Math.ceil(cd)}s` : label(b)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Téléphone en portrait : invitation à tourner l'appareil (le match se joue en paysage) ; « Continuer » la masque.
// Une tablette en portrait (≥ 700 px de large) a la place pour le joystick et les boutons : pas d'invitation (A12).
export const ROTATE_QUERY = "(orientation: portrait) and (max-width: 699px)";
export function RotatePrompt({ t }) {
  const q = typeof window !== "undefined" && window.matchMedia ? window.matchMedia(ROTATE_QUERY) : null;
  const [portrait, setPortrait] = useState(() => !!q?.matches);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => { if (!q) return undefined; const f = () => setPortrait(q.matches); q.addEventListener?.("change", f); return () => q.removeEventListener?.("change", f); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!portrait || dismissed) return null;
  return (
    <div className="rotate-prompt" role="dialog" aria-modal="false" aria-labelledby="rotate-title">
      <div className="rotate-card">
        <Icon name="rotate" className="rotate-ic" />
        <p id="rotate-title" className="h2">{t("touch.rotate")}</p>
        <p className="small muted">{t("touch.rotateNote")}</p>
        <button type="button" className="btn ghost" onClick={() => setDismissed(true)}>{t("touch.rotateDismiss")}</button>
      </div>
    </div>
  );
}
