// Contrôles de l'Arène : préréglages de touches (positions physiques KeyboardEvent.code), boutons de souris
// (clics, boutons latéraux 4/5, molette), libellés selon la disposition du clavier (AZERTY / QWERTY / QWERTZ,
// détection automatique), manette (mapping « standard »), zone morte, vibrations, réaffectation.

// Actions affectables (ordre d'affichage dans les réglages).
export const ACTIONS = ["up", "down", "left", "right", "sprint", "shoot", "pass", "lob", "skill", "tackle", "press", "switch", "call", "pu1", "pu2", "cam", "board", "menu"];
export const MOVE_ACTIONS = ["up", "down", "left", "right"];
// Actions ponctuelles (front montant) ; les autres sont maintenues (déplacement, sprint, tir chargé, pressing, tableau).
export const EDGE_ACTIONS = ["pass", "lob", "skill", "tackle", "switch", "call", "pu1", "pu2", "cam", "menu"];
// Toujours au moins une touche : sans elles, plus de déplacement ni d'accès au menu (souris verrouillée).
export const ESSENTIAL_ACTIONS = ["up", "down", "left", "right", "menu"];
// Touches de modification : Ctrl+W, Ctrl+T, Ctrl+Tab… ne peuvent pas être bloquées par une page (onglet fermé en plein match).
export const MODIFIER_KEYS = new Set(["ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight", "OSLeft", "OSRight"]);
// Raccourcis fixes de l'Arène (aide, mesures) : une action affectée à ces touches les déclencherait aussi.
export const RESERVED_KEYS = new Set(["F1", "F3"]);

// Préréglages clavier. « arrows » : déplacement aux flèches (main droite), actions sous la main gauche posée
// sur la rangée de repos (auriculaire → index : lob, passe, tir, crochet), rangée du haut pour les actions
// « méta » (changer de joueur, appel, power-ups), pouce sur Espace pour le sprint maintenu.
// En défense (touches contextuelles), les mêmes doigts servent : Passe maintenue = pressing, Tir = tacle.
export const KEY_PRESETS = {
  arrows: {
    up: ["ArrowUp"], down: ["ArrowDown"], left: ["ArrowLeft"], right: ["ArrowRight"],
    sprint: ["Space", "ShiftLeft"], shoot: ["KeyD"], pass: ["KeyS"], lob: ["KeyA"], skill: ["KeyF"],
    tackle: ["KeyX"], press: ["KeyZ"], switch: ["KeyQ"], call: ["KeyW"], pu1: ["KeyE"], pu2: ["KeyR"],
    cam: ["KeyC"], board: ["Tab"], menu: ["Escape"],
  },
  // clavier + souris (style tir à la 3e personne) : ZQSD / WASD, souris pour la caméra et la visée
  // (plus de Ctrl gauche pour le tacle : Ctrl+W / Ctrl+T fermaient ou ouvraient un onglet en plein match)
  wasd: {
    up: ["KeyW"], down: ["KeyS"], left: ["KeyA"], right: ["KeyD"],
    sprint: ["ShiftLeft"], shoot: ["Space"], pass: ["KeyE"], lob: ["KeyF"], skill: ["KeyQ"],
    tackle: ["KeyC"], press: ["KeyV"], switch: ["KeyX"], call: ["KeyZ"], pu1: ["KeyR"], pu2: ["KeyT"],
    cam: ["KeyB"], board: ["Tab"], menu: ["Escape"],
  },
};

// Souris (active quand le pointeur est verrouillé, c.-à-d. caméra à la souris) : codes « MouseN » (N = MouseEvent.button :
// 0 gauche, 1 milieu, 2 droit, 3 latéral arrière « bouton 4 », 4 latéral avant « bouton 5 ») et crans de molette.
// Par défaut : clic gauche tir, clic droit passe, clic milieu changer de joueur, bouton 4 geste technique, bouton 5 lob ;
// la molette reste le zoom tant qu'aucune action ne lui est affectée.
export const MOUSE_CODES = ["Mouse0", "Mouse1", "Mouse2", "Mouse3", "Mouse4", "WheelUp", "WheelDown"];
export const isWheel = code => code === "WheelUp" || code === "WheelDown";
export const MOUSE_DEFAULT = { shoot: ["Mouse0"], pass: ["Mouse2"], switch: ["Mouse1"], skill: ["Mouse3"], lob: ["Mouse4"] };
// la molette ne peut rien « maintenir » ; le déplacement reste au clavier
export const mouseBindable = (a, code) => MOUSE_CODES.includes(code) && !MOVE_ACTIONS.includes(a) && (!isWheel(code) || EDGE_ACTIONS.includes(a));

// Manette (mapping « standard » de l'API Gamepad, noms Xbox) : A passe, B tir, X lob, Y geste technique,
// LB changer de joueur, RB / LT power-ups, RT sprint, R3 appel, Select caméra, Start menu ;
// en défense : A maintenu = pressing, B = tacle (touches contextuelles), sinon croix ← pressing / → tacle.
export const PAD_DEFAULT = {
  sprint: [7], shoot: [1], pass: [0], lob: [2], skill: [3, 10], tackle: [15], press: [14], switch: [4], call: [11, 12],
  pu1: [5], pu2: [6], cam: [8], board: [13], menu: [9],
};
export const PAD_BUTTONS = 17;
// Seuil commun (jeu, capture de la réaffectation, navigation dans les menus) : gâchettes analogiques comprises.
export const PAD_THRESHOLD = 0.35;
export const padPressed = b => !!b && (b.pressed === true || (+b.value || 0) > PAD_THRESHOLD);
// Seules les manettes au mapping « standard » pilotent le jeu (volants, joysticks, manettes virtuelles mal décrites : ignorés).
export const isStandardPad = p => !!p && p.connected !== false && p.mapping === "standard";
const PAD_NAMES = {
  xbox: ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu", "L3", "R3", "↑", "↓", "←", "→", "Xbox"],
  ps: ["✕", "○", "□", "△", "L1", "R1", "L2", "R2", "Share", "Options", "L3", "R3", "↑", "↓", "←", "→", "PS"],
};
export const padLabel = (i, style = "xbox") => (PAD_NAMES[style] || PAD_NAMES.xbox)[i] ?? "#" + i;
// nom lisible d'une manette (identifiant du navigateur sans les détails techniques entre parenthèses)
export const padDisplayName = id => String(id || "").replace(/\(.*?\)/g, "").replace(/\s+/g, " ").trim().slice(0, 48) || "Gamepad";

// Zone morte radiale (et extérieure) d'un stick : supprime la dérive sans écraser les diagonales ;
// la course utile est remise à l'échelle [0, 1]. raw = amplitude brute (détection d'une vraie activité).
export function radialDeadzone(x, y, inner = 0.2, outer = 0.95) {
  x = Number.isFinite(x) ? x : 0; y = Number.isFinite(y) ? y : 0;
  const raw = Math.hypot(x, y);
  if (raw <= inner || raw === 0) return { x: 0, y: 0, m: 0, raw };
  const m = Math.min(1, (raw - inner) / Math.max(0.01, outer - inner));
  return { x: (x / raw) * m, y: (y / raw) * m, m, raw };
}

export const DEFAULT_CONTROLS = {
  preset: "arrows",    // arrows | wasd
  layout: "auto",      // auto | azerty | qwerty | qwertz (libellés des touches)
  keys: null,          // réaffectations personnalisées { action: [codes] } (null = préréglage)
  mouse: null,         // réaffectations souris { action: ["Mouse3", "WheelUp"…] } (null = par défaut)
  pad: null,           // réaffectations manette { action: [boutons] }
  padStyle: "xbox",    // xbox | ps (libellés)
  contextKeys: true,   // adversaire au ballon : Passe maintenue = pressing, Tir = tacle
  mouseCamera: null,   // null = selon le préréglage (activé pour « wasd »)
  autoSwitch: "off",   // off | pass (suivre le ballon après une passe) | assist (+ défense)
  vibration: true,
  vibrationIntensity: 1, // 0..1 (divisée par deux en effets réduits)
  deadzone: 0.2,       // zone morte radiale des sticks
  analogSprint: false, // sprint à la gâchette enfoncée au-delà de mi-course (pression légère = course, sans fatigue)
};
// Sprint « gâchette profonde » : marche au-delà de ON, s'arrête sous OFF (hystérésis, pas de clignotement).
export const ANALOG_SPRINT_ON = 0.6, ANALOG_SPRINT_OFF = 0.45;
export const DEADZONE_RANGE = [0.05, 0.45];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function controlsOf(settings) { return { ...DEFAULT_CONTROLS, ...(settings?.controls || {}) }; }

// Tables effectives : touche → actions, bouton de souris → actions, action → touches / boutons de manette.
export function resolveBindings(controls) {
  const c = { ...DEFAULT_CONTROLS, ...(controls || {}) };
  const preset = KEY_PRESETS[c.preset] || KEY_PRESETS.arrows;
  const keys = {}, pad = {}, mouse = {};
  for (const a of ACTIONS) {
    const k = c.keys?.[a]; keys[a] = Array.isArray(k) ? [...new Set(k.filter(x => typeof x === "string" && x && !MOUSE_CODES.includes(x)))].slice(0, 3) : [...(preset[a] || [])];
    if (ESSENTIAL_ACTIONS.includes(a) && !keys[a].length) keys[a] = [...(preset[a] || [])]; // déplacement et menu toujours accessibles
    const b = c.pad?.[a]; pad[a] = Array.isArray(b) ? [...new Set(b.filter(x => Number.isInteger(x) && x >= 0 && x < PAD_BUTTONS))].slice(0, 3) : [...(PAD_DEFAULT[a] || [])];
    const ms = c.mouse && typeof c.mouse === "object" ? c.mouse[a] : undefined;
    mouse[a] = Array.isArray(ms) ? [...new Set(ms.filter(x => typeof x === "string" && mouseBindable(a, x)))].slice(0, 2) : [...(MOUSE_DEFAULT[a] || [])];
  }
  const keyToActions = new Map(), mouseToActions = new Map();
  for (const a of ACTIONS) for (const code of keys[a]) { if (!keyToActions.has(code)) keyToActions.set(code, []); keyToActions.get(code).push(a); }
  for (const a of ACTIONS) for (const code of mouse[a]) { if (!mouseToActions.has(code)) mouseToActions.set(code, []); mouseToActions.get(code).push(a); }
  const mouseCamera = c.mouseCamera ?? c.preset === "wasd";
  const dz = c.deadzone != null && Number.isFinite(+c.deadzone) ? clamp(+c.deadzone, DEADZONE_RANGE[0], DEADZONE_RANGE[1]) : DEFAULT_CONTROLS.deadzone;
  const vi = c.vibrationIntensity != null && Number.isFinite(+c.vibrationIntensity) ? clamp(+c.vibrationIntensity, 0, 1) : 1;
  return { keys, pad, mouse, keyToActions, mouseToActions, mouseCamera, contextKeys: c.contextKeys, autoSwitch: c.autoSwitch, vibration: c.vibration !== false, vibrationIntensity: vi, deadzone: dz, analogSprint: c.analogSprint === true, padStyle: c.padStyle, preset: c.preset };
}

// Conflits : touches affectées à plusieurs actions, ou à un raccourci fixe (F1 aide, F3 mesures). reserved : raccourcis
// fixes en plus, selon la disposition (intégration audio : touche « couper le son » de MUTE_KEY_CODES, M en QWERTY).
export function conflicts(keys, reserved = []) {
  const seen = new Map(), out = new Set(), fixed = new Set([...RESERVED_KEYS, ...reserved]);
  for (const a of ACTIONS) for (const k of keys[a] || []) { if (fixed.has(k)) out.add(k); if (seen.has(k) && seen.get(k) !== a) { out.add(k); } else seen.set(k, a); }
  return out;
}
// Même contrôle pour les boutons de manette ou de souris (index ou codes affectés à plusieurs actions).
export function bindingConflicts(map) {
  const seen = new Map(), out = new Set();
  for (const a of ACTIONS) for (const b of map[a] || []) { if (seen.has(b) && seen.get(b) !== a) out.add(b); else seen.set(b, a); }
  return out;
}
// Touches de modification affectées (avertissement dans les réglages).
export const modifierKeysIn = keys => [...new Set(ACTIONS.flatMap(a => (keys[a] || []).filter(k => MODIFIER_KEYS.has(k))))];

// ── Libellés des touches selon la disposition ───────────────────────
const SPECIAL = {
  fr: { Space: "Espace", ShiftLeft: "Maj G", ShiftRight: "Maj D", ControlLeft: "Ctrl G", ControlRight: "Ctrl D", AltLeft: "Alt", AltRight: "Alt Gr", MetaLeft: "Win", MetaRight: "Win D", Tab: "Tab", Escape: "Échap", Enter: "Entrée", Backspace: "Retour", CapsLock: "Verr. Maj",
    Mouse0: "Clic G", Mouse1: "Clic milieu", Mouse2: "Clic D", Mouse3: "Souris 4", Mouse4: "Souris 5", WheelUp: "Molette ↑", WheelDown: "Molette ↓" },
  en: { Space: "Space", ShiftLeft: "L-Shift", ShiftRight: "R-Shift", ControlLeft: "L-Ctrl", ControlRight: "R-Ctrl", AltLeft: "Alt", AltRight: "AltGr", MetaLeft: "Win", MetaRight: "R-Win", Tab: "Tab", Escape: "Esc", Enter: "Enter", Backspace: "Backspace", CapsLock: "Caps",
    Mouse0: "L-Click", Mouse1: "M-Click", Mouse2: "R-Click", Mouse3: "Mouse 4", Mouse4: "Mouse 5", WheelUp: "Wheel ↑", WheelDown: "Wheel ↓" },
};
const ARROWS = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" };
// différences par rapport au QWERTY (positions physiques → caractère gravé)
const LAYOUTS = {
  qwerty: {},
  azerty: { KeyQ: "A", KeyA: "Q", KeyW: "Z", KeyZ: "W", KeyM: ",", Semicolon: "M", Comma: ";", Period: ":", Slash: "!", Quote: "ù", Backquote: "²",
    Digit1: "&", Digit2: "é", Digit3: "\"", Digit4: "'", Digit5: "(", Digit6: "-", Digit7: "è", Digit8: "_", Digit9: "ç", Digit0: "à",
    Minus: ")", Equal: "=", BracketLeft: "^", BracketRight: "$", Backslash: "*", IntlBackslash: "<" },
  qwertz: { KeyY: "Z", KeyZ: "Y", Semicolon: "Ö", Quote: "Ä", BracketLeft: "Ü", BracketRight: "+", Minus: "ß", Equal: "´", Backquote: "^", Backslash: "#", IntlBackslash: "<", Slash: "-" },
};
let layoutMap = null; // disposition réelle fournie par le navigateur (Keyboard API, Chrome/Edge)

// Détection : Keyboard API si disponible, sinon langue du navigateur.
export async function detectLayout() {
  if (typeof navigator === "undefined") return "qwerty";
  try {
    const m = await navigator.keyboard?.getLayoutMap?.();
    if (m && m.size) {
      layoutMap = m;
      const q = m.get("KeyQ"), y = m.get("KeyY");
      return q === "a" ? "azerty" : y === "z" ? "qwertz" : "qwerty";
    }
  } catch { /* API indisponible (Firefox, Safari, iframe) */ }
  const lang = (navigator.language || "").toLowerCase();
  if (/^fr(-(fr|be|lu|mc))?$/.test(lang)) return "azerty";
  if (/^de|^fr-ch|^cs|^sk|^hu|^sl|^hr/.test(lang)) return "qwertz";
  return "qwerty";
}

// majuscule seulement si elle reste un seul caractère (« ß » ne devient pas « SS »)
const upper = s => { const u = s.toUpperCase(); return u.length === s.length ? u : s; };
export function codeLabel(code, layout = "qwerty", lang = "fr") {
  if (!code) return "—";
  if (ARROWS[code]) return ARROWS[code];
  const sp = (SPECIAL[lang] || SPECIAL.fr)[code]; if (sp) return sp;
  if (layout === "auto" && layoutMap?.get(code)) return upper(layoutMap.get(code));
  const L = LAYOUTS[layout === "auto" ? guessedLayout : layout] || {};
  if (L[code]) return upper(L[code]);
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code.startsWith("Numpad")) return "Pav " + code.slice(6);
  if (code.startsWith("F") && /^F\d+$/.test(code)) return code;
  return code.replace(/(Left|Right)$/, "");
}
let guessedLayout = "qwerty";
detectLayout().then(l => { guessedLayout = l; }).catch(() => {});
export const effectiveLayout = layout => (layout === "auto" ? guessedLayout : layout);

// Libellés affichés (aide, HUD, entraînement) pour une configuration et une langue : une seule source (useBindings).
export function bindingLabels(controls, lang = "fr") {
  const b = resolveBindings(controls);
  const L = c => codeLabel(c, controls?.layout || "auto", lang);
  const keyOf = a => (b.keys[a]?.length ? b.keys[a].map(L).join(" / ") : "—");
  const padOf = a => (b.pad[a]?.length ? b.pad[a].map(i => padLabel(i, controls?.padStyle)).join(" / ") : "—");
  // boutons de souris : seulement quand la souris joue (caméra à la souris, pointeur verrouillé)
  const mouseOf = a => (b.mouseCamera && b.mouse[a]?.length ? b.mouse[a].map(L).join(" / ") : "");
  const kbmOf = a => [...(b.keys[a] || []).map(L), ...(mouseOf(a) ? [mouseOf(a)] : [])].join(" / ") || "—";
  const moveKeys = ["up", "left", "down", "right"].map(a => b.keys[a]?.[0]).map(L).join(" ");
  return { bindings: b, keyOf, padOf, mouseOf, kbmOf, moveKeys, mouse: b.mouseCamera };
}
