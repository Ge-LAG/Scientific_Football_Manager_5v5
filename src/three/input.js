// Entrées de l'Arène : clavier (touches réaffectables, positions physiques), souris (verrouillage du pointeur,
// caméra et visée, boutons 4/5 et molette affectables), manette (mapping « standard » seulement, zone morte radiale,
// garde contre la dérive, manette la plus récemment active, vibrations dosées) et commandes tactiles.
// État lu à chaque image par la vue 3D (read). Module sans dépendance au rendu : testé avec un DOM simulé.
import { resolveBindings, EDGE_ACTIONS, KEY_ONLY_ACTIONS, PAD_BUTTONS, padPressed, isStandardPad, radialDeadzone, padDisplayName, ANALOG_SPRINT_ON, ANALOG_SPRINT_OFF } from "./controls.js";

const EMOTE_KEYS = { Digit1: "emote1", Digit2: "emote2", Digit3: "emote3", Digit4: "emote4", Digit5: "emote5" };
// touches dont le comportement par défaut gênerait le jeu (défilement, focus) — libérées dans les menus
const GAME_KEYS = new Set(["Space", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
const TEXT_INPUTS = new Set(["", "text", "search", "email", "password", "number", "tel", "url", "date", "time", "datetime-local", "month", "week"]);
// saisie de texte : les touches restent au champ (curseurs, cases à cocher et boutons ne bloquent rien, B12)
export const isTyping = t => !!t && (t.tagName === "TEXTAREA" || t.tagName === "SELECT" || !!t.isContentEditable || (t.tagName === "INPUT" && TEXT_INPUTS.has(String(t.type ?? "").toLowerCase())));
// boutons tactiles maintenus ; « passHold » = bouton Passe tenu (pressing contextuel en défense, W-044)
const HELD_TOUCH = ["shoot", "sprint", "press", "passHold"];
const WHEEL_GAP_MS = 140;   // un cran de molette affecté = une action (pavés tactiles : pas de rafale)
const ENGAGE = 0.5;         // stick poussé au-delà (ou bouton appuyé) = vraie activité de la manette
const NOTICE_GAP_MS = 1500; // même avis (branchement, verrouillage refusé…) au plus une fois par 1,5 s
// souris verrouillée : la manette ne perd la main qu'à un vrai geste de la souris (> 12 px en ~250 ms), pas à un
// effleurement du bureau (A2)
const MOUSE_ENGAGE_PX = 12, MOUSE_DECAY_MS = 250;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const defaultNow = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

// Visée envoyée au serveur, reprise telle quelle par la prédiction (B7). Direction (mx, mz) dans le repère du terrain.
// - souris verrouillée : la caméra, et le joueur à l'arrêt se tourne vers elle (aimFace) ;
// - manette : le stick gauche s'il est incliné (B6) ; stick au neutre, le regard actuel du joueur vu par le serveur,
//   SANS forcer l'orientation : un regard prédit périmé (roulette, appui mural, remise en jeu…) ne doit pas retourner le joueur ;
// - clavier : la direction de course, sinon la caméra (sans forcer l'orientation).
export function composeAim({ locked = false, usingPad = false, mx = 0, mz = 0, yaw = 0, facing } = {}) {
  if (locked) return { aim: yaw, aimFace: true };
  const m = Math.hypot(mx, mz);
  if (usingPad) return m > 0.2 ? { aim: Math.atan2(mz, mx), aimFace: true } : { aim: Number.isFinite(facing) ? facing : yaw, aimFace: false };
  return { aim: m > 0.1 ? Math.atan2(mz, mx) : yaw, aimFace: false };
}

export function createInput(canvas, { sensitivity = 1, invertY = false, controls = null, reducedFx = false, onNotice = null, onLockLost = null, now = defaultNow } = {}) {
  const win = globalThis.window, doc = globalThis.document;
  let cfg = resolveBindings(controls);
  const down = new Set();          // touches du clavier enfoncées (KeyboardEvent.code)
  const mouseDown = new Set();     // boutons de souris enfoncés (« MouseN »), pointeur verrouillé
  const suppressed = new Set();    // touches / boutons maintenus à la fermeture du menu : ignorés jusqu'au relâchement
  const padSuppressed = new Set(); // idem pour les boutons de la manette
  const prevPad = new Map();       // manette → boutons enfoncés à la lecture précédente (fronts)
  const uiHeld = new Set();        // touches enfoncées quand un menu / l'écran de fin s'ouvre : leur répétition et leur
                                   // relâchement n'activent pas le bouton qui vient de prendre le focus (Espace → « Rejouer »)
  const warned = new Set(), lastNotice = new Map(), wheelAt = {};
  let unlockRequested = false, analogSprintOn = false, mouseTravel = 0, mouseAt = -Infinity;
  // requestPointerLock renvoie une promesse (Chrome, Edge, Firefox récents) : elle seule décide de l'avis « souris non
  // capturée » ; l'événement pointerlockerror qui accompagne un refus (essai sans mouvements bruts compris) est ignoré
  let lockByPromise = false, lockAsking = false;
  const st = {
    yaw: 0, pitch: 0.28, zoom: 0, sens: sensitivity, invertY, locked: false, edges: new Set(), touch: { mx: 0, mz: 0, btn: new Set() },
    pad: null, padId: null, padIndex: null, padStatus: "none", usingPad: false, padEngaged: false, shootWasDown: false,
    uiMode: false, ended: false, reducedFx: !!reducedFx,
    get mouseL() { return mouseDown.has("Mouse0"); }, get mouseR() { return mouseDown.has("Mouse2"); },
  };

  function notice(kind, params = {}) {
    const k = kind + ":" + (params.name || ""); const t = now();
    if (t - (lastNotice.get(k) ?? -Infinity) < NOTICE_GAP_MS) return;
    lastNotice.set(k, t);
    try { onNotice?.({ kind, ...params }); } catch { /* affichage facultatif */ }
  }
  // clavier ou souris utilisés : la manette n'a plus la main (glyphes, visée) tant qu'elle ne bouge pas vraiment
  const kbmActivity = () => { st.usingPad = false; st.padEngaged = false; mouseTravel = 0; };

  // ── Clavier ──
  const onKeyDown = e => {
    if (isTyping(e.target)) return;
    const c = e.code; if (!c) return;
    const acts = cfg.keyToActions.get(c);
    if (!st.uiMode && (acts || GAME_KEYS.has(c))) e.preventDefault(); // menus / fin de match : Tab, Espace, flèches restent à l'interface
    else if (st.uiMode && uiHeld.has(c)) e.preventDefault();         // …sauf une touche du jeu encore tenue depuis l'ouverture
    if (!down.has(c)) { // pas de répétition automatique
      for (const a of acts || []) if (EDGE_ACTIONS.includes(a)) st.edges.add(a);
      if (EMOTE_KEYS[c] && !acts && !st.uiMode) st.edges.add(EMOTE_KEYS[c]);
    }
    down.add(c);
    // seule une touche du jeu (déplacement, action) reprend la main à la manette : une émote, F1, F3, « couper le son »
    // (action du clavier seulement, traitée par le moteur audio) ou une touche libre ne coupe pas la course d'un joueur au
    // stick ; Échap simulé par la navigation à la manette non plus
    if (acts && !e.padNav && acts.some(a => !KEY_ONLY_ACTIONS.includes(a))) kbmActivity();
  };
  const onKeyUp = e => { down.delete(e.code); suppressed.delete(e.code); if (uiHeld.delete(e.code)) e.preventDefault(); }; // jamais filtré (B9)
  const held = a => cfg.keys[a].some(c => down.has(c) && !suppressed.has(c)) || (st.locked && cfg.mouse[a].some(c => mouseDown.has(c) && !suppressed.has(c)));

  // ── Souris ──
  const onMouseMove = e => {
    if (!st.locked) return;
    const mx = +e.movementX || 0, my = +e.movementY || 0;
    st.yaw += mx * 0.0024 * st.sens; st.pitch = clamp(st.pitch + my * 0.0018 * st.sens * (st.invertY ? -1 : 1), 0.05, 0.9);
    const t = now(); mouseTravel = mouseTravel * Math.exp(-Math.max(0, t - mouseAt) / MOUSE_DECAY_MS) + Math.abs(mx) + Math.abs(my); mouseAt = t;
    if (mouseTravel > MOUSE_ENGAGE_PX) kbmActivity();
  };
  const onMouseDown = e => {
    if (e.button === 1 || e.button === 3 || e.button === 4) e.preventDefault(); // ni défilement automatique (B18), ni navigation
    canvas.focus?.(); kbmActivity();
    if (!st.locked) { if (cfg.mouseCamera && !st.uiMode && !st.ended) requestLock(); return; } // le clic qui verrouille ne joue pas
    const code = "Mouse" + e.button; if (mouseDown.has(code)) return;
    mouseDown.add(code);
    for (const a of cfg.mouseToActions.get(code) || []) if (EDGE_ACTIONS.includes(a)) st.edges.add(a);
  };
  // boutons latéraux (précédent / suivant) : pas de navigation pendant le match (B17)
  const sideButton = e => (e.button === 3 || e.button === 4) && !st.ended;
  const onWinMouseDown = e => { if (sideButton(e)) e.preventDefault(); };
  const onWinMouseUp = e => { const code = "Mouse" + e.button; mouseDown.delete(code); suppressed.delete(code); if (sideButton(e)) e.preventDefault(); };
  const onAuxClick = e => { if (sideButton(e) || (e.button === 1 && e.target === canvas)) e.preventDefault(); };
  const onWheel = e => {
    if (!st.locked && !cfg.mouseCamera) return;
    e.preventDefault();
    if (!e.deltaY) return;
    const code = e.deltaY < 0 ? "WheelUp" : "WheelDown";
    const acts = st.locked ? cfg.mouseToActions.get(code) : null;
    if (acts?.length) { // molette affectée : un cran = une action ponctuelle
      const t = now(); if (t - (wheelAt[code] ?? -Infinity) >= WHEEL_GAP_MS) { wheelAt[code] = t; for (const a of acts) st.edges.add(a); }
      return;
    }
    st.zoom = clamp(st.zoom + Math.sign(e.deltaY) * 0.15, -1, 1);
  };
  // verrouillage : mouvements bruts (sans accélération du système) si le navigateur le permet, sinon verrouillage simple
  // Avis seulement au refus FINAL : le premier essai refusé faute de mouvements bruts (NotSupportedError, avec son
  // pointerlockerror) est repris sans option, en silence.
  function requestLock() {
    if (!canvas.requestPointerLock) return;
    const fail = () => { if (!st.locked) notice("lockError"); };
    const isPromise = p => { const ok = !!p && typeof p.then === "function"; if (ok) lockByPromise = true; return ok; };
    const ask = opts => { lockAsking = true; try { return opts ? canvas.requestPointerLock(opts) : canvas.requestPointerLock(); } finally { lockAsking = false; } };
    let p;
    try { p = ask({ unadjustedMovement: true }); } catch { try { p = ask(); } catch { fail(); return; } }
    if (isPromise(p)) p.catch(err => {
      if (err?.name !== "NotSupportedError") { fail(); return; }
      let q; try { q = ask(); } catch { fail(); return; }
      if (isPromise(q)) q.catch(fail); // sinon (ancienne API) : l'événement pointerlockerror décide
    });
  }
  const onLockChange = () => {
    const was = st.locked; st.locked = !!doc && doc.pointerLockElement === canvas;
    if (was && !st.locked) {
      mouseDown.clear(); // plus de bouton « coincé » (B8)
      const expected = unlockRequested; unlockRequested = false;
      if (!expected && !st.uiMode && !st.ended) onLockLost?.(); // Échap du navigateur, perte de focus : le menu s'ouvre (B5)
    }
    if (st.locked) { unlockRequested = false; kbmActivity(); }
  };
  const onLockError = () => { if (!lockByPromise && !lockAsking && !st.locked) notice("lockError"); };
  const noCtx = e => e.preventDefault();
  const onBlur = () => { // fenêtre quittée : plus aucune entrée maintenue (B8)
    down.clear(); mouseDown.clear(); suppressed.clear(); uiHeld.clear(); st.shootWasDown = false;
    for (const b of HELD_TOUCH) st.touch.btn.delete(b);
    st.touch.mx = 0; st.touch.mz = 0;
  };

  // ── Manette ──
  const listPads = () => { try { return [...(globalThis.navigator?.getGamepads?.() || [])].filter(p => p && p.connected !== false); } catch { return []; } };
  const ts = p => +p?.timestamp || 0;
  // Sonde toutes les manettes standard : boutons enfoncés, amplitude des sticks et « vraie activité » récente
  // (bouton qui s'enfonce, stick qui franchit la moitié de sa course). Un stick bloqué ou qui dérive n'est
  // jamais une activité : il ne prend pas la main (B1).
  function scanPads() {
    const all = listPads();
    for (const p of all) if (!isStandardPad(p) && !warned.has(p.id)) { warned.add(p.id); notice("padNonStandard", { name: padDisplayName(p.id) }); }
    const std = all.filter(isStandardPad);
    st.padStatus = std.length ? "ok" : all.length ? "nonstandard" : "none";
    return std.map(p => {
      const key = p.id + "#" + p.index; const old = prevPad.get(key);
      const n = Math.max(PAD_BUTTONS, p.buttons?.length || 0);
      const pressed = Array.from({ length: n }, (_, i) => padPressed(p.buttons?.[i]));
      const ax = p.axes || []; const l = Math.hypot(+ax[0] || 0, +ax[1] || 0), r = Math.hypot(+ax[2] || 0, +ax[3] || 0);
      const cross = (v, was) => v > ENGAGE && was != null && was <= ENGAGE;
      // première lecture : ce qui est déjà enfoncé (A ou Start qui viennent de lancer le match…) n'est ni un front
      // ni une prise en main ; il faudra le relâcher puis l'enfoncer à nouveau
      const fresh = !!old && (pressed.some((v, i) => v && !old.pressed[i]) || cross(l, old.l) || cross(r, old.r));
      prevPad.set(key, { pressed, l, r });
      return { p, pressed, prev: old ? old.pressed : pressed, fresh };
    });
  }
  const currentPad = () => listPads().find(p => p.index === st.padIndex && p.id === st.padId) || null;
  function padGone() { st.padId = null; st.padIndex = null; st.pad = null; st.usingPad = false; st.padEngaged = false; padSuppressed.clear(); }

  function pollPad(dt) {
    const info = scanPads();
    let cur = info.find(x => x.p.index === st.padIndex && x.p.id === st.padId) || null;
    if (st.padId != null && !cur) { notice("padDisconnected", { name: padDisplayName(st.padId) }); padGone(); }
    // la manette la plus récemment active (horodatage) prend la main, si elle bouge vraiment
    const taker = info.filter(x => x !== cur && x.fresh).sort((a, b) => ts(b.p) - ts(a.p))[0];
    if (taker) cur = taker;
    if (!cur && info.length) cur = info.reduce((a, b) => (ts(b.p) > ts(a.p) ? b : a));
    if (!cur) { st.pad = null; return; }
    const pad = cur.p;
    if (pad.id !== st.padId || pad.index !== st.padIndex) { st.padId = pad.id; st.padIndex = pad.index; st.padEngaged = false; padSuppressed.clear(); }
    const { pressed, prev } = cur; const n = pressed.length;
    for (const i of [...padSuppressed]) if (!pressed[i]) padSuppressed.delete(i);
    const on = i => pressed[i] && !padSuppressed.has(i);
    const rising = i => on(i) && !prev[i];
    const ax = pad.axes || [];
    const L = radialDeadzone(+ax[0] || 0, +ax[1] || 0, cfg.deadzone), R = radialDeadzone(+ax[2] || 0, +ax[3] || 0, cfg.deadzone);
    // garde contre la dérive (B1) : la manette ne prend la main qu'après une vraie activité
    if (cur.fresh) { st.padEngaged = true; st.usingPad = true; }
    if (!st.padEngaged) { st.pad = null; return; }
    for (const a of EDGE_ACTIONS) if (cfg.pad[a].some(rising)) st.edges.add(a);
    st.yaw += R.x * 2.6 * dt * st.sens; st.pitch = clamp(st.pitch + R.y * 1.4 * dt * (st.invertY ? -1 : 1), 0.05, 0.9);
    const any = a => cfg.pad[a].some(on);
    // pression analogique (gâchette) ; un bouton numérique sans valeur compte pour 1 s'il est enfoncé
    const pressure = i => { const b = pad.buttons?.[i]; const v = +b?.value || 0; return v > 0 ? Math.min(1, v) : b?.pressed === true ? 1 : 0; };
    const sprintValue = Math.max(0, ...cfg.pad.sprint.map(i => (i >= n || padSuppressed.has(i) ? 0 : pressure(i))));
    st.pad = { lx: L.x, ly: L.y, shoot: any("shoot"), sprint: any("sprint"), sprintValue, board: any("board"), press: any("press"), pass: any("pass"), up: any("up"), down: any("down"), left: any("left"), right: any("right") };
  }
  const onPadConnected = e => {
    const p = e?.gamepad; if (!p) return;
    if (isStandardPad(p)) notice("padConnected", { name: padDisplayName(p.id) });
    else if (!warned.has(p.id)) { warned.add(p.id); notice("padNonStandard", { name: padDisplayName(p.id) }); }
  };
  const onPadDisconnected = e => { const p = e?.gamepad; if (p && p.id === st.padId && p.index === st.padIndex) { notice("padDisconnected", { name: padDisplayName(p.id) }); padGone(); } };

  // Lecture de l'intention du joueur en coordonnées « caméra » : avant/droite ∈ [-1, 1]
  function read(dt) {
    pollPad(dt);
    let fwd = (held("up") ? 1 : 0) - (held("down") ? 1 : 0);
    let right = (held("right") ? 1 : 0) - (held("left") ? 1 : 0);
    const P = st.pad;
    if (!fwd && !right) { // le clavier a la priorité : une dérive de stick ne l'annule jamais (B1)
      if (st.touch.mx || st.touch.mz) { fwd = st.touch.mz; right = st.touch.mx; }
      else if (P && (P.lx || P.ly)) { fwd = -P.ly || 0; right = P.lx || 0; }
      else if (P && (P.up || P.down || P.left || P.right)) { fwd = (P.up ? 1 : 0) - (P.down ? 1 : 0); right = (P.right ? 1 : 0) - (P.left ? 1 : 0); }
    }
    let sprint = held("sprint") || st.touch.btn.has("sprint");
    // sprint « gâchette profonde » (option) : une pression légère = course normale, sans fatigue ; le sprint ne part
    // qu'au-delà de mi-course, à pleine vitesse (hystérésis). Pas d'accélération partielle : le serveur décompte
    // l'endurance du sprint entier, une demi-accélération coûterait autant qu'un sprint complet.
    const v = P ? P.sprintValue || 0 : 0;
    analogSprintOn = v >= ANALOG_SPRINT_ON || (analogSprintOn && v > ANALOG_SPRINT_OFF);
    if (!sprint && P) sprint = cfg.analogSprint ? analogSprintOn : P.sprint;
    const shoot = held("shoot") || !!P?.shoot || st.touch.btn.has("shoot");
    const edges = new Set(st.edges); st.edges.clear();
    if (shoot && !st.shootWasDown) edges.add("shootPress"); // front du tir (touches contextuelles en défense)
    st.shootWasDown = shoot;
    for (const b of [...st.touch.btn]) if (!HELD_TOUCH.includes(b)) { edges.add(b); st.touch.btn.delete(b); }
    return { fwd, right, shoot, edges, sprint: !!sprint, board: held("board") || !!P?.board,
      press: held("press") || !!P?.press || st.touch.btn.has("press"), passHeld: held("pass") || !!P?.pass || st.touch.btn.has("passHold") };
  }

  // fermeture d'un menu : ce qui est encore enfoncé (Espace qui a validé « Reprendre », B qui a fermé le menu…)
  // n'agit pas tant que ce n'est pas relâché
  function suppressHeld() {
    for (const c of down) suppressed.add(c);
    for (const c of mouseDown) suppressed.add(c);
    const pad = currentPad(); (pad?.buttons || []).forEach((b, i) => { if (padPressed(b)) padSuppressed.add(i); });
    for (const b of HELD_TOUCH) st.touch.btn.delete(b);
    st.edges.clear(); st.shootWasDown = false;
  }

  // vibration de la manette (si le navigateur et la manette le permettent), dosée par le réglage d'intensité
  // et divisée par deux en effets réduits
  function rumble(strong = 0.5, weak = 0.3, ms = 120) {
    const k = cfg.vibration ? cfg.vibrationIntensity * (st.reducedFx ? 0.5 : 1) : 0;
    if (!(k > 0) || !st.usingPad) return false;
    const pad = currentPad(); const act = pad?.vibrationActuator;
    const s = clamp(strong * k, 0, 1), w = clamp(weak * k, 0, 1);
    try {
      if (act?.playEffect) {
        const fx = Array.isArray(act.effects) ? act.effects : null;
        const type = !fx || fx.includes("dual-rumble") ? "dual-rumble" : fx.includes("trigger-rumble") ? "trigger-rumble" : "dual-rumble";
        act.playEffect(type, { startDelay: 0, duration: ms, strongMagnitude: s, weakMagnitude: w })?.catch?.(() => {});
        return true;
      }
      if (pad?.hapticActuators?.[0]?.pulse) { pad.hapticActuators[0].pulse(s, ms); return true; }
    } catch { /* non pris en charge */ }
    return false;
  }

  win?.addEventListener("keydown", onKeyDown); win?.addEventListener("keyup", onKeyUp); win?.addEventListener("blur", onBlur);
  win?.addEventListener("mousedown", onWinMouseDown); win?.addEventListener("mouseup", onWinMouseUp); win?.addEventListener("auxclick", onAuxClick);
  win?.addEventListener("gamepadconnected", onPadConnected); win?.addEventListener("gamepaddisconnected", onPadDisconnected);
  doc?.addEventListener("mousemove", onMouseMove); doc?.addEventListener("pointerlockchange", onLockChange); doc?.addEventListener("pointerlockerror", onLockError);
  canvas.addEventListener("mousedown", onMouseDown); canvas.addEventListener("wheel", onWheel, { passive: false }); canvas.addEventListener("contextmenu", noCtx);

  return {
    state: st, read, rumble, suppressHeld,
    get bindings() { return cfg; },
    setSensitivity: (s, inv) => { st.sens = s; st.invertY = inv; },
    setControls: c => { cfg = resolveBindings(c); down.clear(); mouseDown.clear(); suppressed.clear(); },
    setReducedFx: v => { st.reducedFx = !!v; },
    // menu ouvert ou fin de match : Tab / Espace / flèches à l'interface ; les touches encore tenues à l'ouverture
    // (Espace = sprint ou tir au coup de sifflet final) restent au jeu jusqu'à leur relâchement
    setUiMode: v => { v = !!v; if (v && !st.uiMode) { uiHeld.clear(); for (const c of down) uiHeld.add(c); } else if (!v) uiHeld.clear(); st.uiMode = v; },
    setEnded: v => { st.ended = !!v; },
    lock: () => { if (cfg.mouseCamera && !st.locked && !st.ended && !st.usingPad) requestLock(); canvas.focus?.(); },
    unlock: () => { if (doc?.pointerLockElement === canvas) { unlockRequested = true; doc.exitPointerLock?.(); } },
    touch: st.touch,
    dispose() {
      win?.removeEventListener("keydown", onKeyDown); win?.removeEventListener("keyup", onKeyUp); win?.removeEventListener("blur", onBlur);
      win?.removeEventListener("mousedown", onWinMouseDown); win?.removeEventListener("mouseup", onWinMouseUp); win?.removeEventListener("auxclick", onAuxClick);
      win?.removeEventListener("gamepadconnected", onPadConnected); win?.removeEventListener("gamepaddisconnected", onPadDisconnected);
      doc?.removeEventListener("mousemove", onMouseMove); doc?.removeEventListener("pointerlockchange", onLockChange); doc?.removeEventListener("pointerlockerror", onLockError);
      canvas.removeEventListener("mousedown", onMouseDown); canvas.removeEventListener("wheel", onWheel); canvas.removeEventListener("contextmenu", noCtx);
      if (doc?.pointerLockElement === canvas) { unlockRequested = true; doc.exitPointerLock?.(); }
    },
  };
}
