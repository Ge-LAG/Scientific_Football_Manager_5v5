# LOT controls (W-060): final lot report (stage 4/4)

Date 2026-10-20. Author: Claude (agent). Worktree `C:/Users/gllme/0-DEV/pss-wt/controls`, branch `lot/controls`, final commit `8649d07`. Not pushed.

All six medium findings and all eight low findings from the review are fixed, except the parts that only the engine lot can do; those are listed under "Integration". `npm test` passes 211 of 212 (0 fail, 1 test skipped on purpose until the engine lot is merged). The build is green. A full `scripts/smoke-input.mjs` run passed all 34 steps (exit 0). `scripts/smoke-browser.mjs` passed 8/8 on its second run; its first run failed once, see open issues.

## summary (per criterion, whole lot)

| Criterion | Status | What the lot delivers |
|---|---|---|
| **A1** Gestures | done (one part waits for the engine merge) | All 7 gestures work on keyboard, pad, touch and mouse (mouse buttons 4/5 and the wheel can be bound). HUD cooldown ring. 150 ms press buffer. Help and training texts use directions relative to the run, with the player's own keys and pad glyphs. The client's gesture table now follows the engine lot's `classifyGesture` rule. |
| **A2** Gamepad | done; progressive sprint is **partial** | Standard pads only, radial deadzone setting, drift guard, most recently active pad, hot-plug notices, stick aim (B6/B7), button capture (B14), vibration strength. Pad menu navigation: D-pad/stick, A, B, Start, LB/RB, right-stick scrolling. |
| **A3** Mouse | done | Pointer released at full time (B3). First Esc opens the menu (B5). Lock with `unadjustedMovement` plus fallback and a notice. Held buttons reset on blur/unlock (B8). Back/forward buttons blocked in a match (B17). No middle-click autoscroll (B18). Mouse activity hands control back from the pad (B19). |
| **A4** Keyboard | done | No Ctrl in presets plus a modifier warning (B2). Keyup never filtered (B9). Neutral inputs while a menu is open (B10). Replay-skip key consumed (B11). Tab/Space usable in menus (B12): keys held when a menu or the end screen opens no longer click the focused button. Menu and movement always bound (B15). Capture cancel (B16). Label tables (B21). Sticky Keys note (B22). Pad glyphs (B23). |
| **A5** Server and touch | done | An input with no news for 500 ms is treated as neutral, and so is the client's new `idle` message. Neutral now **cancels** a charged shot instead of firing it. The client re-sends held input every 150 ms and sends a neutral input on tab hide, page leave, dispose and full time. Touch stick `onTouchCancel` (B13). |
| **A6** Tests | done; touch tier D is partial | `tests/input.test.js` (33 tests). `scripts/smoke-input.mjs`: P1–P12, M0–M12, D1–D2, N1–N3. |

### What this stage changed (review findings)

1. **Accidental restart at full time (medium).**
   - **Keyboard:** keys still held when a menu or the end screen opens are now blocked, auto-repeat and release included, until they are released (`uiHeld` in `input.js`).
   - **End screen:** its buttons stay disabled for 1 s, then focus moves to "Rejouer" (`END_GRACE_MS`, a disabled `<fieldset>` in `ArenaGame.jsx`). Pad A, Space and clicks during that second do nothing.
2. **Neutral input fired the charged shot (medium).**
   - **Server:** `arenaRoom` now resets the charge (`charging` and `charge` set to 0) whenever an input is stale.
   - **Client:** its neutral messages carry `idle: true`, so the server treats them as stale at once.
   - **Refactor:** the client's sending logic moved out of `arenaView` into a new controls-owned module, `src/three/inputLink.js`. It handles the 150 ms re-send, tab hide / page leave / dispose, the B10 bit rule and the B11 replay skip, and it is unit-tested.
3. **RB/LB changed a setting (medium).** LB/RB now act only when focus is inside a `.seg` or `[role=tablist]`.
4. **Language list trapped the D-pad (medium).**
   - A starts editing a dropdown; the D-pad then changes its value; A or B ends editing.
   - Moving across a dropdown no longer changes it.
   - A slider at either end lets focus move on to the next element.
   - CSS: one line marks a list being edited.
5. **Right-stick drift scrolled pages (medium).**
   - Scrolling now uses the player's deadzone setting (`usePadNavigation(settings)`).
   - It only starts after a real push (the stick goes from rest to past half travel).
   - The left stick must also pass through rest before it moves focus.
   - Scroll actions no longer scan the page for focusable elements.
6. **Progressive sprint cost a full sprint (medium).** The option is now a "half-pull" sprint:
   - Light trigger pressure is a normal run with no fatigue.
   - Above 0.6 (turning off below 0.45) it is a full sprint.
   - There is no partial speed any more.
   - A truly proportional sprint needs a sim change (engine lot).
7. **Pad buttons held when the match starts (low).** On the first read they no longer count as a press and do not hand control to the pad.
8. **Cooldown estimate (low).**
   - The skill buffer now re-sends the press until the server confirms the gesture or the 150 ms window ends. An estimate that is slightly early no longer loses the press.
   - No duplicate gesture is possible: the shortest cooldown, 0.8 s, is far longer than the window.
   - The arrival-time estimate now adds the full round-trip time; the cooldown is counted from the event time.
9. **Gesture rule (low).**
   - The client table now matches the engine: a nutmeg needs a defender right in front **and** either sprint held or that defender standing still.
   - Help and training texts are updated in FR and EN.
   - A parity test runs automatically once the engine is merged.
10. **Missing tests (low).**
    - The navigation smoke steps now move focus only with the pad; the two JavaScript `.focus()` calls are gone.
    - New step N3 includes a negative control for M10.
    - New unit tests cover the keep-alive / neutral link, B10 and B11.
11. **Mouse remap capture (low).** A left click outside the armed slot cancels the capture. Left click is bound by clicking the armed slot itself.
12. **B could leave the site (low).** Each in-app history entry records its depth (`history.state.llDepth`). B only goes back within the app; otherwise it goes to `#/`.
13. **Scope and merge conflicts (low).** The `arenaView.js` diff against base shrank to +83/−41 (from about 127 changed lines). Conflicts are listed under "Integration".
14. **Hints (low).** The HUD hints, menu camera hint and scoreboard key now show keyboard + mouse (`kbmOf`). The ArenaHub card does too.

## evidence (2026-10-20, Claude (agent))

**Unit tests**
- `npm test` → tests 212, pass 211, fail 0, skipped 1. The skipped test is the parity test; it runs only once `classifyGesture` exists in the engine.
- The D-001 and i18n parity tests are green.
- `node --test tests/input.test.js` → 33 tests, 32 pass, 1 skipped.

**Build:** `npm run build` → built OK.

**Gesture parity, checked offline** against the engine lot's `classifyGesture` (`lot/engine` @ `bdefb3a`): 3,060 cases, 0 differences (`scratchpad/controls/s4/parity.mjs`).

**Reviewer probes rerun on the fixed code**

| Probe | Before | After |
|---|---|---|
| `probe-input.mjs`: buttons held at start | edges `["pass","menu"]` | edges `[]`, `usingPad: false` |
| `probe-input.mjs`: right-stick drift 0.3 | 60 scroll actions | 0 |
| `probe-input.mjs`: stale input while charging | 1 shot | 0 shots, ball kept |
| `probe-padnav.mjs` (port 8795): RB on Settings | language switched to EN | `lang` stays `fr` |
| `probe-padnav.mjs`: header, D-pad → | stuck on the list | Aide › SELECT=fr › Connexion › Réglages, still `fr` |
| `probe-padnav.mjs`: drift on the Help page | scrolled 649 px | `scrollY` 0 → 0 |

**Browser smoke:** `PORT=8795 node scripts/test-server.mjs`, then `SMOKE_SLOW=2 node scripts/smoke-input.mjs http://localhost:8795 <evidence> all`. Log: `scratchpad/controls/s4/run-all-1.log`, 34 steps ✔, exit 0, rendering at 0.5 fps.

| Step | Observed result |
|---|---|
| M9 | End-screen buttons disabled for 1,682 ms. "Rejouer" activated during that time did nothing. Space held with 9 auto-repeats, then released: phase still `ended`, still on `#/arena/play`. Focus "🔄 Rejouer"; D-pad → "Retour au menu"; click → `#/arena`. |
| M3 | 0 early shots, power bar seen. Largest gap between messages 1,066 ms; under software rendering the charge restarted after the stall. |
| N1 | Home → "Jouer" reached with the D-pad, then A. 8 draft picks with the pad. RB with focus outside the selector: option 2 → 2. D-pad to the selector, then RB: 2 → 3. |
| N2 | D-pad reaches the sensitivity slider: 1 → 1.1, saved. Checkbox toggled. B → `#/`. |
| N3 | RB from the main nav on Settings: language stays `fr`. Header path Arène › … › Aide › LISTE=fr › Connexion › Réglages, still `fr`. A, ↓ → `en` ("Settings"); A, ← leaves the list; back to `fr`. Drift 0.3 for 2 s → 0 px; push 0.9 → 273 px. Deep link `#/leaderboard`, B → `/?r=…#/` (stays on the site). Outside a match, the CDP "back" button goes `#/help` → `#/`: the negative control for M10. |
| P12 | Mouse capture armed, then left click elsewhere → binding stays `["Mouse4"]`, capture cancelled. |

All other steps (pad P1–P11, mouse M0–M12, touch D1–D2) passed with results matching stage 2.

**Earlier failed attempts this stage**
- N3 first failed because of a scope error in the script (`move` is not defined).
- It then failed once on timing: Start was pressed before the pad loop had seen the pad at rest. It now waits 3 frames and retries.

**Regression smoke:** `SMOKE_SLOW=2 node scripts/smoke-browser.mjs http://localhost:8795 …`
- First run (`run-smoke-browser.log`): 7/8; the Arena step timed out waiting for the Esc menu.
- Rerun (`run-smoke-browser-2.log`): 8/8, exit 0.

**Captures and cleanup**
- Screenshots (JPEG, each < 150 KB) are in `scratchpad/evidence/controls/s4/`. They include `m9-fin-de-match.jpg` (end screen, "Rejouer" focused), `nav-*`, `p12-*`, `p1`, `p4`, `p6`, `p9`, `m3`, `m7`, `m12` and `d2`.
- The test server is stopped and port 8795 is free.
- The worktree and the main repo are clean, and `.method/` is untouched.

## tests

**New this stage, in `tests/input.test.js`:**
- Space held at full time.
- Pad buttons held at the first read.
- Half-pull sprint, checked against the real `stepMovement`: light pressure gives normal speed and no stamina loss.
- Engine parity test (auto-skipped for now).
- Buffer re-send, and the buffer against the real `ArenaRoom` with a 60 ms early estimate: exactly 1 gesture.
- `inputBits` / `takeReplaySkip`.
- Keep-alive timer, `visibilitychange` / `pagehide` neutral messages and dispose.
- Right-stick deadzone and drift guard, and a stuck left stick.
- History depth for B.
- `idle` message is neutral.
- Charged shot cancelled when the input is stale or `idle`, and fired on a normal release.

**Updated:** pad tests now take a first read at rest; the gesture mapping now includes the nutmeg rule; buffer semantics changed.

**`scripts/smoke-input.mjs`:** N1/N2 are fully pad-driven, N3 is new, and M9 and P12 are extended.

**Final:** 212 tests: 211 pass, 0 fail, 1 skipped. Build green.

## cross-lot edits (whole lot)
- **`shared/rooms/arenaRoom.js`:**
  - `STALE_INPUT_MS` and the injectable `inputClock`;
  - the `idle` flag;
  - the stale-input hunk, which now resets `charging` and `charge` on the sim player.
- **`src/three/arenaView.js`** (+83/−41). This goes beyond input composition:
  - a `noteSkill` call in `pushSnapshot`;
  - the `hudState.me.skill` field;
  - the `setEnded` API;
  - `padOwner` registration;
  - wiring to `inputLink`, which replaced the base `onHidden` listener;
  - the unused `BTN` import removed.
- **`src/App.jsx`:** one import, and `const { settings } = useSession(); usePadNavigation(settings);`.
- **`package.json`** (brand lot owns it): the `smoke:input` script.
- **`tests/smoke-slow.test.js`:** `FILES` list and npm-script check extended.
- **`tests/uat2-fixes.test.js`:** the one-character TD-008 regex fix (`\b`).
- **Files not owned by any lot:**
  - `src/styles.css`: skill ring, focus outline, and the "list being edited" cue;
  - `src/pages/arena/ArenaHub.jsx`: one line, `keyOf` → `kbmOf`.
- **`src/i18n/fr.js` / `en.js`:**
  - `ctl.*` keys;
  - help and training gesture texts;
  - `ctl.analogSprint`, `ctl.padNav` and `ctl.bindHelp` reworded.

## Integration notes (for the orchestrator)
- **Merge conflicts** (`git merge-tree`):
  - **With `lot/engine` and `lot/audio`:** none.
  - **With `lot/render`, 3 hunks in `arenaView.js`:**
    - imports: keep both;
    - `window.__ll3d`: keep render's `get stadium()` and controls' `updatePadOwner()`;
    - `dispose()`: take the controls line and add render's `overlays.dispose()`. Do not keep render's `removeEventListener("visibilitychange", onHidden)`, because `onHidden` no longer exists.
  - **With `lot/brand`:** `App.jsx` imports (keep both) and `package.json` scripts (keep both).
- **For the engine lot:**
  - Tests that run `ArenaRoom.step()` with held inputs for more than 500 ms of real time must set `room.inputClock`.
  - Possible engine improvements:
    - a `sim.cancelCharge(slot)` method, to replace the room's direct reset;
    - the remaining skill cooldown in the snapshot, because on `lot/engine` the HUD ring estimate ignores energy, team modifiers and debuffs. With the buffer change this can no longer lose a press; only the ring display can be early;
    - a sprint-intensity input in `stepMovement`, to bring back a truly progressive sprint.
  - The parity test switches on automatically once `classifyGesture` lands.
- **Gesture texts:** the nutmeg wording describes the engine rule after the merge. On this branch's base sim, any defender ahead gives a nutmeg.

## open issues / not done
- **Regression smoke failure not explained:** `smoke-browser` failed once on its Arena "Esc → menu" wait, then passed. Cause not established. A plausible explanation is that a goal replay was running, and by design (B11) Esc only skips the replay.
- **Online stall during a held shot:** a main-thread stall over 500 ms now resets the charge rather than firing it (it restarts if the button is still held). This is by design, and is what M3 showed under software rendering.
- **Pad A during the end-screen grace** was checked in the page with `element.click()`, the same path pad activation uses. A real pad press inside the 1 s window cannot be timed reliably at 0.5 fps.
- **Not testable headless:**
  - the 150 ms skill buffer (P4), covered by unit tests including one against the real server;
  - real pointer lock (M0 shows WrongDocumentError), so M1–M10 use the lock stub.
- **Progressive sprint:** partial; it needs the engine sim support described under "Integration".
- **Touch tier D** covers D1–D2 only. W-044 (native non-passive touch listeners) was not done.
- **ArenaHub controls card:** shows keyboard + mouse but no pad glyphs.
- **P5 / P6 engine items:** P5 matched 9 of 18 cases (B0), and P6 still emits a duplicate `SKILL` (B2). Both are engine-lot items on this branch's base sim.

## commit
`lot/controls` @ `8649d07ef1cff2407a02ddd4d83e70b35c55c8cc`. Earlier lot commits: `d9d9df9` (stage 1), `e3be7cd` (WIP), `c2c4f31` (stage 2). Not pushed.

Files: `C:/Users/gllme/0-DEV/pss-wt/controls/src/three/inputLink.js` (new), `src/three/input.js`, `src/ui/padNav.js`, `src/three/skillAssist.js`, `shared/rooms/arenaRoom.js`, `src/pages/arena/ArenaGame.jsx`, `tests/input.test.js`, `scripts/smoke-input.mjs`. Logs are in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/controls/s4/`.