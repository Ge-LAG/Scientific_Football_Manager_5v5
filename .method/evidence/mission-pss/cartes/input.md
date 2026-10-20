# Input subsystem audit (branch `sprint-8`)

Scope read in full: `src/three/input.js` (113 l.), `src/three/controls.js` (126), `src/ui/bindings.js` (16), `src/ui/ControlsPanel.jsx` (155), `src/pages/Settings.jsx` (49), `src/pages/arena/ArenaGame.jsx` (318), `src/pages/Help.jsx` (86), `tests/controls.test.js`, `tests/touch-menu.test.js`, `tests/uat2-fixes.test.js`, `.method/work/W-018/029/033/044.html`. Read as consumers: `src/three/arenaView.js` (462, all of it), `src/three/cameraRig.js` (169), `shared/rooms/arenaRoom.js` (input path), `shared/action/sim.js` (movement, `stepPlayer`, `skillMove`, `passTarget`), `shared/action/bot.js` (skill branch), `src/pages/manager/MatchView.jsx` (shortcuts), `src/App.jsx` (routing), `src/net/connection.js`, `src/game/GameProvider.jsx`, `src/styles.css` (HUD/touch rules), `scripts/smoke-uat2.mjs` (CDP harness).

No project file was modified. Two throw-away probes were run from the scratchpad (stubbed DOM for `createInput`; direct `ArenaSim` for skill selection); their output is quoted where used.

## Top findings (summary)

1. **Two of the seven skill moves (cut and roulette) cannot be done from a standstill or a slow dribble, and only work in a timing window of 0 to 200 ms when running.** The server measures the stick direction against `p.facing` *after* that tick's `stepMovement` has already turned the player toward the stick (`sim.js:230` then `:250`, `:686-696`). A probe confirmed it (see section 4).
2. **A gamepad that is non-standard or has stick drift takes over the controls.** `mapping` is never checked and the deadzone is axial (0.15). With an idle trigger reported as `axes[2]=-1`, the camera spins at 2.6 rad/s. A drift of 0.2 cancels the keyboard movement completely and forces `usingPad=true`, which changes how aiming works (probe confirmed).
3. **The `wasd` preset puts tackle on `ControlLeft`**, next to W / T / Tab. Browsers do not let a page cancel Ctrl+W, Ctrl+T or Ctrl+Tab, so a player can close the tab in the middle of a match (`controls.js:25`).
4. **At full time the pointer stays locked in mouse mode.** `EndScreen` renders but nothing calls `unlock()`, so a click cannot reach "Rematch" or "Back".
5. **The server keeps the last input when a tab is hidden or when you navigate away (online).** `a.in` is only sent from rAF, and `ArenaRoom` has no staleness timeout, so the avatar keeps running or pressing.
6. **A pad player aims with the camera, not the left stick** (`aimFace = locked || usingPad`). Passes and shots follow the camera yaw, and the camera never follows the player on its own.
7. **The gamepad cannot operate any menu.** Start only toggles the in-game menu, and nothing on the end screen, hub or settings pages can be reached with a pad. While the view is alive, Tab and Space are always swallowed, so the in-game menu and end screen cannot be navigated with the keyboard either.
8. **There are no unit tests for `createInput`** (keyboard, mouse, pad or touch). Existing tests only cover `controls.js` tables, labels and static JSX/CSS regexes.

---

## 0. Data flow (end to end)

```
DOM events ──► createInput(canvas) state (input.js:8-113)
                 keydown/keyup (window) · mousemove (document) · mousedown (canvas) · mouseup (window)
                 wheel (canvas, passive:false) · pointerlockchange (document) · contextmenu (canvas) · blur (window)
                 + navigator.getGamepads() polled in read() · + st.touch written by <TouchControls>/HUD buttons
        │ read(dt) once per rAF (arenaView.js:216)
        ▼
{ fwd, right ∈[-1,1] (camera space), shoot, sprint, press, board, passHeld, edges:Set }   (input.js:83-84)
        │ arenaView frame(): camera-relative → world mx/mz (arenaView.js:221-226), context keys (278-281)
        ▼ every 1/30 s (arenaView.js:284-308), deduped unless bits≠0 (307)
conn.send({ t:"a.in", mx, mz, aim, b })   b = BTN bitmask
        ▼ ArenaRoom.handle "a.in" (arenaRoom.js:165) → onInput (254-260): clamp, b&2047, EDGE bits OR-latched until next tick
        ▼ ArenaRoom.step (291-301) → sim.setInput(slot, {mx,mz,aim,sprint,shoot,pass,lob,tackle,pu,pu2,press,aimFace,call,skill})
        ▼ ArenaSim.stepPlayer (sim.js:211-256) → stepMovement (65) · shoot/pass (246-249) · skillMove (250→684) · tackle/dive (251-255)
```

Other client messages produced by input: `a.switch {to:"auto"|slot}` (switch edge or HUD click; client throttle 300 ms `arenaView.js:362-367`, server 250 ms `SWITCH_MS`), `a.pause {on}` (menu open/close, `arenaView.js:190-194` → `ArenaGame.jsx:48`; honoured only in solo, `arenaRoom.js:43-51`), `emote {e}` (Digit1-5 → `EMOTE_KEY` local event → `ArenaGame.jsx:54`), `a.drill` (training buttons).

`BTN` (`shared/rooms/arenaRoom.js:12`): `sprint 1, shoot 2, pass 4, lob 8, tackle 16, pu 32, aimFace 64, call 128, skill 256, pu2 512, press 1024`. `EDGE` = pass|lob|tackle|pu|call|skill|pu2 (`:13`). `shoot`, `press` and `sprint` are level-triggered, and `shoot` is read from the raw `i.b` (`:299`).

`read()` output (`input.js:83-84`): `fwd`, `right`, `shoot`, `edges`, `sprint`, `board`, `press`, `passHeld`. The synthetic edge `shootPress` is added on the rising edge of `shoot` (`:78`).

Settings persistence: `settings.controls` (shape `DEFAULT_CONTROLS`, `controls.js:44-54`), plus `settings.sensitivity` and `settings.invertY` (`session.jsx:12`), are stored in `localStorage["ll.settings"]` (`session.jsx:25,60`), per device and not synced to the account. Live update: `ArenaGame.jsx:71` → `arenaView.setSettings` (`:443`) → `input.setSensitivity` / `input.setControls` (`input.js:100-101`, which also clears held keys).

---

## 1. Keyboard

### 1.1 Actions and presets (`src/three/controls.js`)
- `ACTIONS` (`:5`): up, down, left, right, sprint, shoot, pass, lob, skill, tackle, press, switch, call, pu1, pu2, cam, board, menu.
- `EDGE_ACTIONS` (`:8`): pass, lob, skill, tackle, switch, call, pu1, pu2, cam, menu. The rest are held.
- Keys are physical `KeyboardEvent.code` values, so the bindings work on any layout and only the labels change.

| Action | `arrows` (default, `:15-20`) | `wasd` (`:22-27`) | Pad default (`:33-36`, Xbox names) | Sent as |
|---|---|---|---|---|
| move | Arrow keys | KeyW/A/S/D | left stick (analog) | `mx,mz` |
| sprint (held) | Space, ShiftLeft | ShiftLeft | 7 RT | BTN.sprint |
| shoot (held, charge 0→1 in 0.85 s, fire on release) | KeyD | Space (+ mouse L) | 1 B | BTN.shoot (+`shootPress`) |
| pass (edge; held = context press) | KeyS | KeyE (+ mouse R) | 0 A | BTN.pass |
| lob | KeyA | KeyF | 2 X | BTN.lob |
| skill | KeyF | KeyQ | 3 Y, 10 L3 | BTN.skill |
| tackle (keeper: dive) | KeyX | KeyC, ControlLeft | 15 D-pad → | BTN.tackle |
| press (held) | KeyZ | KeyV | 14 D-pad ← | BTN.press |
| switch | KeyQ | KeyX (+ mouse middle) | 4 LB | `a.switch` |
| call | KeyW | KeyZ | 11 R3, 12 D-pad ↑ | BTN.call |
| pu1 / pu2 | KeyE / KeyR | KeyR / KeyT | 5 RB / 6 LT | BTN.pu / BTN.pu2 |
| cam | KeyC | KeyB | 8 View | client `rig.cycle()` near→far→broadcast |
| board (held) | Tab | Tab | 13 D-pad ↓ | client scoreboard |
| menu | Escape | Escape | 9 Menu/Start | client menu + `a.pause` |

Fixed and unbindable: F1 toggles the help overlay (`ArenaGame.jsx:39`), F3 toggles the perf overlay (`arenaView.js:49`), Digit1-5 send emotes only if the key is not bound to an action (`input.js:5,19`). The Manager view has its own fixed shortcuts: C changes camera, 1-6 pick strategies, Space pauses in solo (`MatchView.jsx:121-130`). Its free spectator camera hard-codes Arrow/KeyW/A/S/D move and KeyQ/E or PageUp/PageDown rotate (`cameraRig.js:48,124-129`).

### 1.2 Contextual keys (`contextKeys`, default true)
When an opponent owns the ball, `latest.ph==="play"` and I do not have the ball:
- holding pass (key, pad A or mouse R) sets `BTN.press` (`arenaView.js:280,289`);
- a rising edge on shoot adds a `tackle` edge (`:281`).

The tackle edge also fires for a keeper, in play or when facing a penalty (`gkDive`, `:279`). The pass bit is still sent, but the server ignores it without the ball (`sim.js:249`).

### 1.3 Layouts and labels
- Each `KeyboardEvent.code` stays bound to the same physical key; the `LAYOUTS` deltas only change the label shown (`controls.js:87-91`): azerty (Q↔A, W↔Z, M, punctuation, Digit1-5 `& é " ' (`), qwertz (Y↔Z, umlauts, ß).
- `detectLayout()` (`:95-109`) uses `navigator.keyboard.getLayoutMap()` (Chrome/Edge, secure context) to choose `KeyQ==="a"` → azerty or `KeyY==="z"` → qwertz. Otherwise it falls back to `navigator.language` (`fr`, `fr-FR/BE/LU/MC` → azerty; `de`, `fr-CH`, `cs`, `sk`, `hu`, `sl`, `hr` → qwertz).
- `detectLayout()` runs at module import (`:125`) and caches `guessedLayout`. In "auto" mode, `codeLabel` prefers the real `layoutMap` (`:115`).
- `useBindings()` (`src/ui/bindings.js:5-15`) is the single source for every displayed label (`keyOf`, `padOf`, `moveKeys`, `mouse`). It is used by `Help.jsx`, the HUD, training, the replay badge and the scoreboard (W-029). `tests/uat2-fixes.test.js:135-160` forbids hard-coded key letters in the FR/EN catalogs.

### 1.4 Remapping (`src/ui/ControlsPanel.jsx`)
- Scheme seg (`:95`): changing the preset resets `keys: null` but keeps `mouseCamera` and `pad`.
- Layout seg (`:99`), visual keyboard (`:103-115`, left block + arrows only, `KB_ROWS :15-21`), conflicts warning (`:33,119`, keys only).
- Per action: up to 2 chips are shown (`:126`); `resolveBindings` stores up to 3 (`controls.js:64`).
- Key capture (`:46-62`) is a window keydown listener in the capture phase with `preventDefault` and `stopPropagation`. Esc cancels, except for `menu`. Backspace/Delete clears the slot. The list is de-duplicated and capped at 3.
- Reset keys and reset pad buttons (`:118`).
- Validation (`controls.js:59-71`): keys must be strings (max 3); pad buttons must be integers in [0, 17) (max 3).

### 1.5 Keyboard event handling (`input.js:13-25`)
- `typing(e)` ignores INPUT, TEXTAREA, SELECT and contentEditable targets, **for both keydown and keyup**.
- `preventDefault` applies when the key is bound, or is Space, Tab or an arrow (`ALWAYS_PREVENT :6`), or is ControlLeft (`:17`).
- An edge is recorded only on the first keydown, so key repeat is ignored (`:19`). Every key event sets `usingPad=false` (`:22`).
- `blur` clears held keys and `mouseL` (`:39`).

---

## 2. Mouse (what it does today)

| Input | Behaviour | Where |
|---|---|---|
| Any button, pointer not locked | `canvas.focus()`. If `mouseCamera` is on, `requestPointerLock()` (promise rejection swallowed). **The click itself does nothing.** | `input.js:28-30` |
| Move, locked | `yaw += movementX·0.0024·sens`, `pitch = clamp(0.05..0.9, pitch + movementY·0.0018·sens·(invertY?-1:1))` | `:27` |
| Left button, locked | `mouseL` held = shoot (charge, fire on release) | `:31,76` |
| Right button, locked | `pass` edge, and `mouseR` held = `passHeld` (context press) | `:32,84` |
| Middle button, locked | `switch` edge (preventDefault) | `:33` |
| Wheel | `zoom = clamp(-1..1, zoom ± 0.15)` when locked **or** `mouseCamera`, with preventDefault. Applied only to the `near`/`far` cameras (`cameraRig.js:65-66`). | `input.js:36` |
| Context menu | always prevented on the canvas | `:38,43` |
| Buttons 3/4 (back/forward) | not handled | none |
| HUD | power-up buttons (`ArenaGame.jsx:121`) inject `pu1`/`pu2` into `touch.btn` (read as edges); teammate buttons call `switchTo(slot)` (`:133`); training "↻" buttons send `a.drill`. Clickable only while unlocked. `.hud{pointer-events:none}` with `.hud>*{auto}` (`styles.css:177-178`); `.hud-center`, `.minimap` and `.crosshair` are click-through. | |

- `mouseCamera` defaults to null, meaning "on only for `wasd`" (`controls.js:69`). With the default `arrows` preset the mouse does nothing on the canvas: no camera, no aim, no shoot/pass, no wheel.
- Aiming: with the pointer locked, `aimFace` (BTN 64) is set and `aim = camera yaw` (`arenaView.js:302-304`). The server then faces the player toward `aim` when nearly still (`sim.js:83`), and shots and passes use `aim` (`sim.js:243-249`, `passTarget :496` cone 0.75 to 1.25 rad). The crosshair is shown when locked (`ArenaGame.jsx:158`).
- Pointer lock lifecycle:
  - acquired on a canvas click, or by `lock()` when the menu closes (`arenaView.js:192`, `input.js:102`);
  - released by `unlock()` when the menu opens (menu key, ☰ button, hidden tab) or by the browser's Esc;
  - `onLock` only mirrors the state (`input.js:37`);
  - the help overlay says "Click to play (mouse lock)" while unlocked (`ArenaGame.jsx:149-151`).
- devicePixelRatio: no input code converts coordinates (no raycast or picking). The touch stick uses CSS-pixel `clientX` and `getBoundingClientRect` (`ArenaGame.jsx:293-297`). Pointer-lock `movementX` is used raw, without the `unadjustedMovement` option.
- Event models: `input.js` uses mouse events. `cameraRig.js` uses pointer events with `setPointerCapture` (`:28-53`), but its handlers only act in `free` mode, which an interactive player never reaches (`PLAYER_CAMS`, `:9`), so the two do not interfere.

---

## 3. Gamepad

- **Polling only.** `pollPad(dt)` runs inside `read()` every animation frame (`input.js:50-65`). `input.js` has no `gamepadconnected` listener; `ControlsPanel` listens for one plus a 2 s interval, but only to show the pad name (`:37-42`). Hot-plug works through polling. Note that `navigator.getGamepads` is only exposed in a secure context (https or localhost), so testing over `http://<LAN-IP>` disables the pad entirely; pointer lock and `keyboard.getLayoutMap` also need a secure context.
- **Selection** (`:45-48`): the first connected pad whose `id === st.padId` (sticky), otherwise the first connected pad. Only one pad is used; a second pad is ignored while the first stays connected, even if it is idle.
- **Mapping:** the W3C "standard" indices are assumed (`PAD_DEFAULT`, labels `PAD_NAMES` for xbox and ps, `controls.js:33-42`). `pad.mapping` is never checked, and button 16 (Home) is unbound.
- **Deadzone:** axial, per axis, 0.15 with rescale (`input.js:54`). There is no radial deadzone and no response curve.
- **Buttons:** pressed when `pressed || value > 0.35` (`:55`). Edges are rising edges against `st.lastPadButtons` (`:58-59`).
- **Left stick:** analog, so magnitude gives walking speed through the sim target velocity. It overrides keyboard movement whenever it is non-zero. D-pad movement (`:74`) is unreachable by default (see B20).
- **Right stick:** `yaw += rx·2.6·dt·sens`, `pitch += ry·1.4·dt` (`:60-61`). It is camera only; skills on the right stick are **not** implemented.
- **Triggers** are digital: RT = sprint (held), LT = pu2 (edge). There is no analog sprint and no trigger-pressure shot power.
- **`usingPad`** (`:64`) switches the HUD and help to pad glyphs (`hud.usingPad`, `arenaView.js:410`) and turns on `aimFace`, meaning the camera aims (`:302`).
- **Vibration:** `rumble(strong, weak, ms)` (`input.js:88-95`) calls `vibrationActuator.playEffect("dual-rumble"|"trigger-rumble")`, with `hapticActuators[0].pulse` as a fallback. It is gated by `cfg.vibration && st.usingPad`. Call sites (`arenaView.js`):

  | Event | strong, weak, ms |
  |---|---|
  | Goal for my team (`:137`) | 0.8, 0.6, 450 |
  | My shot (`:142`) | 0.35, 0.5, 110 |
  | Tackled, as the victim (`:144`) | 0.9, 0.4, 220 |
  | My tackle (`:144`) | 0.4, 0.3, 120 |
  | My power-up (`:146`) | 0.3, 0.7, 180 |
  | Frozen, as the victim (`:148`) | 0.6, 0.6, 300 |

  A "test vibration" button exists in Settings (`ControlsPanel.jsx:150`).
- **Remapping:** button capture in Settings (`ControlsPanel.jsx:63-79`) polls rAF, uses a threshold of 0.5 and builds a baseline so buttons already held are ignored. Axes cannot be remapped, pad conflicts are not detected, and buttons ≥ 17 are dropped (B14).
- **Menus:** Start (9) toggles the in-game menu. Nothing else in the app can be driven by the pad (no focus navigation, no A to activate, no B to go back). This covers the menu items, the end screen (Rematch/Back), lobby, hub and Settings.

---

## 4. Dribble / skill moves: how each of the 7 is triggered

The server decides which move happens (`sim.js:684-737`). The client only sends the `skill` edge together with `mx/mz`. In `skillMove(p, inp)`:
- `m = |stick|`;
- `rel = angle(stick) − p.facing`, or null if `m ≤ 0.2`;
- `wall = nearWall(p)` (`:754`, the side walls plus the end walls outside the goal mouth);
- `q = Dribble/99`;
- the cooldown is `skillCd = 1.5 − 0.6q` (+0.4 for roulette and nutmeg) (`:735`). The move is blocked when stunned or during set pieces (`:250`).

| Move | Server condition (priority order) | Keyboard | Mouse | Gamepad | Touch |
|---|---|---|---|---|---|
| wallpass | own ball, wall within 3.2 m, stick toward the wall (dot < −0.5) (`:691`) | skill + direction key toward the wall | – | Y/L3 + stick toward the wall | Skill + stick |
| wallkick | own ball: wall within 1.1 m, stick away from the wall (`:692`). No ball: wall within 1.3 m, **any** direction including none (`:689`) | idem | – | idem | idem |
| feint | own ball, no direction (`:693`) | skill with no movement key held | – | Y with the stick centred (L3 is awkward because clicking it tends to deflect the stick) | release the stick, tap Skill |
| roulette | \|rel\| > 2.2 rad (`:694`) | skill + key opposite to the running direction | – | Y + stick back | Skill + stick back |
| stepover | \|rel\| < 0.7 rad, no defender ahead (`:695`, `defenderAhead :760` within 2.4 m, ±0.6 rad) | skill + same direction | – | Y + stick forward | Skill + stick forward |
| nutmeg | as stepover, but with a defender ahead | idem | – | idem | idem |
| cut | otherwise (0.7 to 2.2 rad) (`:696`) | skill + perpendicular key | – | Y + stick sideways | Skill + stick sideways |

Device bindings: skill is KeyF (arrows), KeyQ (wasd, shown as "A" on AZERTY), Y or L3 on the pad, the "Skill" button on touch. **The mouse cannot trigger a skill**: no button is bound, buttons 3/4 are ignored and the remapper cannot capture mouse buttons. Every move can be reached with the keyboard, the gamepad and touch **in principle**, but in practice cut and roulette are mostly unreachable (bug B0).

**B0: cut and roulette do not work from a standstill, and when running they only work in a timing window of a few ticks.** In `stepPlayer` (`sim.js:230`), `stepMovement` runs before `skillMove` (`:250`). One tick of acceleration (16 to 26 m/s² × 1/30 s ≈ 0.5 to 0.9 m/s) already exceeds the 0.3 m/s facing threshold (`sim.js:82`), so `p.facing` snaps to the stick direction and `rel ≈ 0`, which produces stepover. A probe on `ArenaSim` (scratchpad `probe-skill.mjs` and `probe-skill2.mjs`) gave:

```
standstill, stick back (expect roulette)          -> stepover
standstill, stick right (expect cut)              -> stepover
running 6 m/s +x, stick back same tick            -> roulette
running 6 m/s +x, stick back 300 ms before skill  -> stepover
running 6 m/s +x, diagonal fwd-right same tick    -> stepover
lead 0..10 ticks (33 ms) before the skill press, r=roulette c=cut s=stepover:
back 2 m/s rrsssssssss | back 4 m/s rrrrrssssss | back 6 m/s rrrrrrrssss
side 2 m/s ccsssssssss | side 4 m/s ccccsssssss | side 6 m/s cccccssssss
```

Humans usually press the direction first and then the skill key, which is what the Help text "Skill + backwards" invites (`en.js:326-332`). Unless they are sprinting, this gives a stepover. The fix belongs in the sim: snapshot `face0 = p.facing` before `stepMovement` and pass it to `skillMove`, or keep a smoothed "carry heading" (for example the velocity heading about 250 ms ago, or the last heading above 1 m/s) and compute `rel` against it. With the ball and nearly stopped, use that heading or `aim`.

Other dribble notes:
- Help wording: "forwards/backwards/left/right" means relative to the running direction (`p.facing`), not to the ↑ key or the camera. A diagonal press acts as stepover in practice (probe), not as a cut.
- If skill is pressed during the cooldown, the press is dropped silently, but the client still pauses prediction for 0.6 s (`arenaView.js:300`), which causes visible correction jitter. There is no cooldown indicator on the HUD.
- Bots (`bot.js:155-163`) only roll a skill when an opponent is within 2 m. They choose wallpass (wall < 2.5 m, 35%), nutmeg (defender ahead and Dribble > 72), feint (the bulk), roulette or cut. **Bots never perform stepover or wallkick**, with or without the ball, so the mission goal "AI uses every skill" is not met yet. Bots set the stick and skill in the same tick, so B0 does not affect them.
- Training: the "skills" module needs these situations to arise naturally; W-050 adds drills for them.

---

## 5. Touch (W-033 delivered, W-044 pending)
- `isTouch = matchMedia("(pointer: coarse)")` (`ArenaGame.jsx:31`). Hybrid devices (an iPad with trackpad, a touch laptop) report a fine pointer, so they get no touch controls and no ☰ button. `(any-pointer: coarse)` would be better.
- `TouchControls` (`:291-318`):
  - stick: `touchstart`/`touchmove` set `touch.mx/mz` (radius normalised), `touchend` resets;
  - held buttons: shoot, sprint, press (`hold`, `:300`); edge buttons: pass, tackle, skill, call, switch (`tap`, `:301`);
  - ☰ calls `setMenu(true)` (`:304`).
  - Not available on touch: lob, cam, board. The HUD power-up buttons are tappable.
- React attaches touch listeners as passive, so every `e.preventDefault()` in this component does nothing. W-044 already notes this. The ghost click calls `onMenu` a second time, which is harmless because `setMenuOpen` is idempotent.
- CSS: `touch-action:none` is set on `.touch-stick`, `.touch-btns` and `.touch-menu` (`styles.css:200-203`), but **not on the canvas or `.arena-root`**, so pinch or double-tap zoom on the field is possible. Buttons lack `-webkit-touch-callout:none` and `user-select:none`, so a long press on Sprint can trigger iOS selection.

---

## 6. Bugs with evidence (separate from suggestions)

Severity: H high, M medium, L low. "Probe" means reproduced with the scratchpad probes; "code" means established by reading the code.

| # | Sev | Bug | Evidence | Why / effect | Fix sketch |
|---|---|---|---|---|---|
| B0 | **H** | Cut and roulette unreachable from a standstill; tight timing window when running | `sim.js:230` → `:250`, `:686-696`, `:82` | See section 4 (probe) | Use the pre-movement facing or a smoothed carry heading in `skillMove` |
| B1 | **H** | Non-standard or drifting pad hijacks input | `input.js:47` (no `mapping` check), `:54` axial dz 0.15, `:60-61`, `:64`, `:73` | Probe: idle pad with `mapping:""`, `axes[2]=-1` gives yaw −2.600 rad after 1 s. Left-stick drift 0.2 with ArrowUp held gives `fwd=0` (keyboard ignored) and `usingPad=true`, so aim becomes the camera yaw for a keyboard player (`arenaView.js:302`). Racing wheels, flight sticks and virtual pads (Steam, DS4Windows) behave the same. | Accept only `mapping==="standard"`, or calibrate rest values at connect. Use a radial deadzone of about 0.2 plus an outer deadzone. Only take over movement after real activity (magnitude above 0.5 or a button press). Add movement from several sources instead of letting the pad override. |
| B2 | **H** | Ctrl tackle in `wasd` can close the tab | `controls.js:25` (`tackle: ["KeyC","ControlLeft"]`) next to W (up), T (pu2), Tab (board); `input.js:17` preventDefault on ControlLeft | Chrome treats Ctrl+W, Ctrl+T, Ctrl+N and Ctrl+Tab as reserved and not cancellable (except in fullscreen with `navigator.keyboard.lock()`). Tackling, then pressing W while Ctrl is still down, closes the tab and the match is lost. | Remove ControlLeft from the preset, or have the remapper warn about modifier keys. Optionally use Fullscreen plus Keyboard Lock. |
| B3 | **H** (mouse mode) | Pointer stays locked on the end screen | `ArenaGame.jsx:174-176` renders `EndScreen` when `ended` without calling `setMenu`/`unlock`; `input.unlock()` is only called from `setMenuOpen(true)` (`arenaView.js:190-194`) | With the mouse camera on, the cursor stays hidden at full time and clicks still go to the canvas, so Rematch and Back cannot be clicked until the player presses Esc | When `room.phase==="ended"`, call `viewRef.current.setMenu(true)` or an `unlock()` method |
| B4 | **M** | Stale input kept on the server (online) | Inputs are only sent from rAF (`arenaView.js:284-308`); `onHidden` opens the menu but does not flush a neutral input (`:200`); rAF stops in hidden tabs; `ArenaRoom.inputs[slot]` persists with no timeout (`arenaRoom.js:254-260,294-301`); only pause, leave or switch clear it (`:49,147,236`). Hash navigation (`App.jsx:28-31`, for example Alt+← or a mouse back button) unmounts `ArenaGame` without `game.leave()` (`ArenaRoomPage.jsx:17`). | The avatar keeps running in the last direction, or keeps pressing, while the tab is hidden or after the player navigates away | On visibilitychange/pagehide/dispose, send `{mx:0,mz:0,b:0}` right away. On the server, treat an input as neutral after about 500 ms without `a.in`. |
| B5 | M (verify in headed Chrome) | First Esc while locked only releases the lock | `input.js:37` `onLock` mirrors the state only; Chrome consumes the Esc keydown to exit pointer lock, so `menu` never fires | Mouse players need two Esc presses to reach the menu, and a solo match is not paused on the first one | On an unexpected unlock (not triggered by `unlock()`), open the menu |
| B6 | M (design defect) | Pad aims with the camera, not the left stick | `arenaView.js:302-304,314`; camera yaw only changes with the right stick (`input.js:60-61`); `passTarget` cone ≤ 1.25 rad (`sim.js:496-508`) | Pad players cannot pass sideways or backwards, or shoot where they run, without rotating the camera first | For the pad, aim with the left stick when it is deflected (otherwise use the facing). Add an optional auto-follow camera. |
| B7 | L-M | Prediction and server disagree on `aimFace` | `predictStep` passes `aimFace: input.state.locked` (`arenaView.js:399`), the server gets `locked \|\| usingPad` (`:302`) | For a standing pad user the predicted facing differs from the server's, so the ball drawn at `pred.facing` (`:247`) snaps | Use the same expression in both places |
| B8 | L-M | Right mouse button stuck | `blur` and `onLock` reset only `mouseL` (`input.js:37,39`); `passHeld` uses `mouseR` (`:84`) | Probe: after blur plus lock loss, `passHeld=true`. On defence with context keys, `BTN.press` stays on and the player auto-chases (`arenaView.js:280`; `sim.js:219-229` steers toward the ball carrier) | Also reset `mouseR` (and `shootWasDown`, `touch.btn`) |
| B9 | L | A key released over a form field stays held | `typing()` also filters keyup (`input.js:15`) | Probe: ArrowUp down, then keyup with target INPUT, leaves `fwd=1`. In the in-game menu (sliders, checkbox) the player then runs after resuming. | Never filter keyup |
| B10 | L-M | Actions still sent while the menu is open (online) | Only shoot is gated with `!menuOpen` (`arenaView.js:290`); pass, lob, tackle, pu, call, skill, sprint and press are not (`:288-300`). `mx/mz` are zeroed but `press` still auto-steers (`sim.js:219`). | A pad user pressing A or B in the "match goes on" menu passes or tackles. Solo is paused, so it is harmless there. | Send neutral bits while `menuOpen` |
| B11 | L | The menu key skips a replay and also opens the menu | `arenaView.js:217` skips, then `:219` toggles the menu on the same edge; the badge advertises the menu key as a skip key (`ArenaGame.jsx:159`) | Pressing Esc to skip a replay opens the menu (and pauses in solo) | Consume the edge when it skips the replay |
| B12 | L (a11y) | In-game menu and end screen cannot be used from the keyboard, and not at all from a pad | Tab and Space are always `preventDefault` (`input.js:6,17`) while the view lives, which includes the end screen; Esc is ignored when focus is on a slider or checkbox (`:13-15`); Start toggles the menu but nothing else is pad-navigable | Keyboard-only users cannot Tab to Resume, Leave, Rematch or Back. Pad users must switch to mouse or keyboard. | Do not block Tab and Space while `menuOpen` or `ended`. Add a pad focus-navigation layer (section 7). |
| B13 | L | Touch stick has no `onTouchCancel` | `ArenaGame.jsx:305` (the hold buttons do have it, `:300`) | After a system gesture, notification or call, `touch.mx/mz` stay set and the player keeps running | Add `onTouchCancel={endStick}` and use native `{passive:false}` listeners (W-044) |
| B14 | L | Pad buttons ≥ 17 are captured, then silently dropped | Capture stores any index (`ControlsPanel.jsx:70-71`); `resolveBindings` filters `< PAD_BUTTONS` (`controls.js:37,65`) | Probe: `pad.skill=[17]` resolves to `[]`, so a DualShock touchpad press empties the slot. The capture threshold is also 0.5 against 0.35 in game (`ControlsPanel.jsx:68` vs `input.js:55`). | Reject out-of-range buttons at capture time, or raise `PAD_BUTTONS`. Share one threshold. |
| B15 | L | Essential actions can be left unbound | Backspace clears any slot (`ControlsPanel.jsx:55-57`); `menu: []` is accepted (probe) | With no menu key and the mouse locked there is no keyboard path to the menu. Conflicts ignore F1, F3, Digit1-5 and the pad. | Require at least one key for menu and movement. Extend `conflicts()`. |
| B16 | L | Key capture stays armed | `ControlsPanel.jsx:46-62`; clicking elsewhere does not cancel | The next key typed anywhere on Settings (for example ← on the sensitivity slider) becomes a binding | Cancel on blur, outside click or after a timeout |
| B17 | L (verify) | Mouse back/forward buttons not neutralised | `input.js:28-35` ignores buttons 3/4 and never calls preventDefault on mouseup or auxclick | Chrome navigates back on mouseup (cancellable); with hash routing that leaves `/arena/play` mid-match (see B4) | `preventDefault` on mouseup and auxclick for buttons 3/4 during the match. Optionally make them bindable. |
| B18 | L | Middle click when not locked | preventDefault only in the locked branch (`input.js:30` returns first) | The Windows autoscroll cursor can start | preventDefault for `button===1` always |
| B19 | L | `usingPad` heuristics | `ry` is not counted (`input.js:64`); mouse movement never resets `usingPad` | Pad glyphs keep showing to a mouse user until a key is pressed | Also reset on locked mousemove and on mousedown |
| B20 | Info | D-pad movement path is dead | `PAD_DEFAULT` has no up/down/left/right (`controls.js:33-36`); the remap UI shows "left stick" text for move rows (`ControlsPanel.jsx:127`) | `input.js:74` is unreachable | Expose it, or remove it |
| B21 | L | AZERTY label table incomplete | `controls.js:89` lacks Digit6-0, Minus, Equal, BracketRight, Backslash, IntlBackslash; `KB_ROWS` includes Digit6 (`ControlsPanel.jsx:16`) | The visual keyboard shows "6" where an AZERTY key reads "-" (unless "auto" mode has a `layoutMap`) | Complete the table |
| B22 | L | Sticky Keys | ShiftLeft is sprint in both presets (`controls.js:17,23`) | Five quick Shift taps on Windows open the Sticky Keys dialog, which steals focus | Document it, or prefer Space for sprint |
| B23 | Info | Help and labels are keyboard-only in places | `Help.jsx:48` (skills lead) and `:56` (defense text) use `keyOf` only; `ArenaGame.jsx:189` camHint shows the key even for pad users | Pad users see keyboard keys | Show both, or follow `usingPad` |

---

## 7. Suggestions for the premium-input mission (not bugs)

**Gamepad**
- **Pad UI navigation.** One hook at App level polls the pad and moves focus (D-pad or left stick), with A = click, B = Escape or back, Start = menu, and LB/RB to switch tabs or segments. Pair it with `:focus-visible` (W-045). Cover the in-game menu, end screen (Rematch/Back) and hub.
- **Skill stick (option).** Add a "Camera: auto-follow" mode in which the camera trails the running direction. The right stick is then free for flicks: forward = stepover/nutmeg, back = roulette, side = cut, R3 = feint, and a flick toward a nearby wall = wallpass. Send the flick direction relative to facing as a new field (for example `sk:{dx,dz}`) so the server does not depend on stick timing (this also avoids B0).
- **Aim and analog controls.**
  - Aim with the left stick on the pad (B6).
  - Analog RT for sprint intensity, or RT-hold for shot power with the trigger value.
  - A radial deadzone setting.
  - Separate pad and mouse sensitivity, plus invert X.
  - Detect the most recently active pad by `timestamp`.
- **Better haptics.** Use `effects.includes("trigger-rumble")` to drive trigger rumble on shot charge. Add an intensity slider and tie haptics to `reducedFx`.

**Keyboard and mouse**
- **Mouse bindings.** Allow binding mouse buttons 3/4 and wheel up/down, for example to skill and lob, because today the mouse cannot do either.
- **Pointer lock.** Use `requestPointerLock({unadjustedMovement:true})` with a fallback. Handle `pointerlockerror` with a toast. Re-lock on the first click after the menu.
- **Fullscreen.** Add a fullscreen toggle with `navigator.keyboard.lock(["Escape","KeyW","Tab"])`, so a premium "game mode" can capture Esc and Ctrl+W.
- **Input buffer.** Keep a skill press for about 150 ms, until the cooldown ends, and show a cooldown ring on the HUD.

**Server and testing**
- **Input staleness on the server** (B4), plus a neutral input on `blur`/`pagehide`.
- **Unit tests** for `createInput` (section 8, tier A) and for skill selection (B0 regression).

---

## 8. Test plan: gamepad and mouse in headless Chrome

Use the existing CDP harness style (`scripts/smoke-uat2.mjs`: `--headless=new`, `cmd()`, `evaluate()`, `localRoom` = `[...window.__llLocal.rooms.values()].find(r => r.mode === "arena")`). A local solo match runs the whole `ArenaRoom` in the page (`connection.js:13-25`), so the inputs are directly observable.

### Tier A: Node unit tests (fast, no browser), proposed `tests/input.test.js`
Stub `window`, `document` and `canvas` as minimal event targets, define `navigator` with `getGamepads: () => pads`, `import("../src/three/input.js")`, fire events and call `read(1/60)`. This is what the scratchpad probe did. Cases:
1. Keyboard:
   - bound keys produce held values or one edge per press (no repeat);
   - `keyToActions` after `setControls`;
   - `typing` keyup regression (B9).
2. Mouse:
   - lock flow: the first mousedown only calls `requestPointerLock`;
   - L/R/M buttons map to `shoot` / `pass` edge with `passHeld` / `switch`;
   - `movementX = 100` and `sens = 1` move yaw by exactly 0.24;
   - the pitch clamp holds;
   - the wheel clamps;
   - `blur` resets `mouseR` (B8).
3. Pad:
   - Y (3) and L3 (10) produce the `skill` edge once;
   - held RT gives `sprint`;
   - analog `axes [0.5, 0, 0, 0]` gives `right ≈ 0.41`;
   - deadzone;
   - `mapping:""` with an idle trigger at -1 gives no yaw drift (B1, after the fix);
   - drift 0.2 does not override ArrowUp (B1);
   - `rumble()` calls `playEffect` only when `usingPad && vibration`.
4. `ArenaSim` skill selection (after the B0 fix): standstill + back gives roulette, side gives cut, plus the lead-tick matrix from `probe-skill2.mjs`.

### Tier B: headless Chrome with a fake gamepad (CDP)
Inject the fake **before** any page script:
```js
await cmd("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
  const B = () => ({ pressed: false, touched: false, value: 0 });
  const pad = { id: "Fake Xbox Controller (STANDARD GAMEPAD Vendor: 045e Product: 02ea)", index: 0, connected: true,
    mapping: "standard", timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, B),
    vibrationActuator: { type: "dual-rumble", effects: ["dual-rumble", "trigger-rumble"], calls: [],
      playEffect(type, p) { this.calls.push({ type, ...p, at: performance.now() }); return Promise.resolve("complete"); },
      reset() { return Promise.resolve("complete"); } } };
  const slots = [null, null, null, null];
  Object.defineProperty(Navigator.prototype, "getGamepads", { configurable: true, value() { return slots.slice(); } });
  const fire = (type) => { const e = new Event(type); Object.defineProperty(e, "gamepad", { value: pad }); window.dispatchEvent(e); };
  window.__fakePad = { pad, slots,
    connect() { slots[0] = pad; pad.connected = true; fire("gamepadconnected"); },
    disconnect() { slots[0] = null; pad.connected = false; fire("gamepaddisconnected"); },
    press(i, v = 1) { pad.buttons[i] = { pressed: v > 0.5, touched: v > 0, value: v }; pad.timestamp = performance.now(); },
    release(i) { pad.buttons[i] = B(); pad.timestamp = performance.now(); },
    axes(a) { pad.axes = a.slice(); pad.timestamp = performance.now(); } };
})();` });
```
Notes:
- `GamepadEvent`'s constructor rejects a non-`Gamepad` object, hence `new Event` plus `defineProperty`.
- `input.js` only reads `.connected`, `.id`, `.axes[]`, `.buttons[i].pressed/.value` and `.vibrationActuator`, so a plain object is enough.
- Hold every press for at least 2 rendered frames. Under swiftshader a frame can take 100 ms or more (`arenaView.js:356`), so hold for 300 ms × `SMOKE_SLOW` before releasing.
- Serve from `localhost` (secure context).

Spy on everything the client sends (local match):
```js
await evaluate(`(() => { const L = window.__llLocal; if (L.__spy) return; L.__log = [];
  const h = L.handle.bind(L); L.handle = (id, m) => { L.__log.push({ ...m, at: performance.now() }); return h(id, m); }; L.__spy = 1; })()`);
const sent = (t, since) => evaluate(`window.__llLocal.__log.filter(m => m.t === ${JSON.stringify(t)} && m.at > ${since})`);
```
(`connection.js:23` looks up `lobby.handle` at call time, so the wrapper is picked up.) BTN bits: skill 256, pass 4, lob 8, tackle 16, pu 32, pu2 512, sprint 1, shoot 2, press 1024, aimFace 64.

Pad steps (solo arena, `halfSeconds: 60`, after kick-off; force the state through `localRoom` when needed: `r.sim.phase="play"; r.sim.ball.owner = mySlot; r.sim.players[mySlot].skillCd = 0`):

| # | Action | Expected |
|---|---|---|
| P1 | `connect()`, press A (0) | `.hud-help` / HUD key chips switch to pad glyphs (`hud.usingPad`); `a.in` with `b & 64` (aimFace) |
| P2 | `axes([0,-1,0,0])` for 500 ms | `a.in.mx > 0.9` (team 0, yaw 0); the player's x increases (`r.sim.players[me].x`) |
| P3 | Hold RT (7) at 1.0 with the stick forward | `b & 1`; `flags & 1` in snapshots |
| P4 | Y (3) with stick centred, with ball | an `a.in` with `b & 256`; last `SKILL` event `move === "feint"` |
| P5 | Y with stick back / side / forward, at standstill and at speed (vary the delay between stick and Y: 0, 100, 300 ms) | Matrix documents B0; after the fix: roulette / cut / stepover |
| P6 | Y next to a wall (set `p.z = FIELD.HZ - 2`, stick toward the wall) | `wallpass`; at `HZ - 0.9` with stick away: `wallkick` |
| P7 | Right stick `axes([0,0,1,0])` for 1 s | `aim` in `a.in` grows by about 2.6·sens rad/s (aim = yaw while `aimFace`) |
| P8 | Shoot (B held, release) | `pad.vibrationActuator.calls` gets `{dual-rumble, strongMagnitude:0.35, weakMagnitude:0.5, duration:110}` |
| P9 | Start (9) | `.hud-menu` visible; `__llGame.room.paused === true` (solo); Start again resumes |
| P10 | `disconnect()`, then press ArrowUp via `Input.dispatchKeyEvent` | keyboard moves the player; labels return to keys |
| P11 | B1 regression: `pad.mapping=""; axes([0,0,-1,0])` idle, plus `axes([0.2,0,0,0])` with ArrowUp | `aim` stable over 2 s; `mx > 0.9` from ArrowUp |
| P12 | Settings remap: `#/settings`, click the pad chip for "skill", `press(1)` | chip label "B"; `localStorage["ll.settings"]` `controls.pad.skill` contains 1 |

### Tier C: mouse and pointer lock in headless Chrome
Real pointer lock in headless mode depends on page focus and is not reliable. Try `Emulation.setFocusEmulationEnabled({enabled:true})` with a real `Input.dispatchMouseEvent` click, which carries user activation. If `document.pointerLockElement` stays null, use this stub (also injected before load):
```js
await cmd("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { let el = null;
  Object.defineProperty(Document.prototype, "pointerLockElement", { configurable: true, get() { return el; } });
  Element.prototype.requestPointerLock = function () { el = this; window.__lockReq = (window.__lockReq || 0) + 1;
    queueMicrotask(() => document.dispatchEvent(new Event("pointerlockchange"))); return Promise.resolve(); };
  Document.prototype.exitPointerLock = function () { if (!el) return; el = null; queueMicrotask(() => document.dispatchEvent(new Event("pointerlockchange"))); };
  window.__browserEsc = () => document.exitPointerLock(); /* what Chrome does on Esc while locked (keydown not delivered) */ })();` });
```
Set `settings.controls = { preset: "wasd" }` (mouse camera on) through `prefs()` before starting the match.

| # | Action (CDP) | Expected |
|---|---|---|
| M1 | `Input.dispatchMouseEvent` mousePressed/Released `button:"left"` at the canvas centre | `__lockReq === 1`; **no** shoot bit; `.crosshair` rendered; help overlay hidden after 15 s |
| M2 | Synthetic look: `document.dispatchEvent(new MouseEvent("mousemove", { movementX: 100, movementY: 0, bubbles: true }))` | next `a.in.aim` − previous ≈ 0.24·sens; `__ll3d.camera` moves |
| M3 | Left press, hold 600 ms, release (with ball) | `b & 2` during the hold; `hud-charge` bar visible; then `SHOT` event |
| M4 | Right click | one `a.in` with `b & 4`; with an opponent on the ball and context keys on, `b & 1024` while held |
| M5 | Middle click | one `a.switch {to:"auto"}` in `__llLocal.__log` |
| M6 | `type:"mouseWheel", deltaY:120` on the canvas | camera distance grows (`__ll3d.camera.position` vs avatar); page not scrolled |
| M7 | `__browserEsc()` | lock lost; current behaviour: no menu (B5). After the fix: `.hud-menu` visible |
| M8 | Hold right, then `Page.bringToFront` another target or dispatch `window.blur`, then re-lock | no `b & 1024` without a held button (B8 regression) |
| M9 | Drive the clock to `phase==="ended"` (as TD-002 in smoke-uat2) | `document.pointerLockElement === null` and a real click on "Back to menu" works (B3) |
| M10 | `button:"back"` mousePressed/Released during the match | `location.hash` still `#/arena/play` (B17) |
| M11 | Default `arrows` preset: click the canvas | no lock request, no input bits (documents the mouse-off default) |
| M12 | Overlap: real clicks at the centres of `.hud-pu`, `.hud-mate` and the training "↻" (unlocked) | the expected element receives the click (`pu` edge `b & 32`, `a.switch {to:slot}`, `a.drill`) |

### Tier D: touch (complements the existing w033 step)
Use `Input.dispatchTouchEvent` with `touchStart` and `touchMove` on `.touch-stick`, then `touchCancel`. Expect `mx/mz` to return to 0 in the next `a.in` (B13). Then a two-finger case: hold the stick and tap Skill. Expect one `b & 256` with a non-zero `mx/mz`.

---

## 9. Existing tests: what they cover and where the gaps are

What is covered:
- `tests/controls.test.js`: presets cover every action without conflicts, key-to-action tables round-trip, remap and hostile-value sanitisation, AZERTY/QWERTY/QWERTZ labels, pad defaults for all non-move actions, `press` is not an edge action.
- `tests/touch-menu.test.js`: regex checks that `.touch-menu` calls `setMenu(true)`, has an i18n `aria-label` and is at least 44 px.
- `tests/uat2-fixes.test.js`: TD-002 pause semantics (inputs cleared on pause), TD-008 no hard-coded key letters, FAQ key interpolation.

Gaps:
- Nothing tests `createInput`: no event handling, no mouse, no gamepad (including deadzone, edges, mapping and rumble), no `read()` contract, no context keys or `aimFace` composition in `arenaView`.
- No test for `skillMove` selection under realistic input timing (B0).
- No test for the ControlsPanel capture logic.
