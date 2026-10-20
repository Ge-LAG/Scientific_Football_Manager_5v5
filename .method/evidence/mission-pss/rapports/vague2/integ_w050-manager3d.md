**Report: lot integ, stage 3/6 (I4 W-050 + I5)**

I4 and I5 are done and committed on `lot/integ` as `f8afac9` (not pushed). `npm test` passes 662/662 on the commit, the build is green, `smoke-audio` passes 15/15 and the stage-3 browser check passes every step on port 8792. `sim.js`, the AI and `tactics.js` are untouched, so `TACTICS_VERSION` stays the same and no recalibration was needed.

### summary

**I4 (W-050): drill buttons in the Skills and Defence training modules**
- **New pure module** `shared/action/drills.js`, with three drills:
  - **`dribble`:** ball at your feet, a standing defender 2 m ahead. Feint, cut, roulette and nutmeg all work straight away.
  - **`dribble` "far" variant:** defender 5 m away, open space ahead, so stepover works instead of nutmeg.
  - **`wall`:** ball at your feet, 1 m from a side wall. Wall one-two and wall bounce both work.
  - **`defend`:** an opposing bot carrier faces you 6 m away, holds 0.8 s, then tries to go round you. You are placed between it and your goal.
- **Scripted window.** The defender stands still until your gesture, for at most 4 s. All other outfield bots hold their position, so nobody presses you and your teammates don't win the ball for you. After that, the bots take over again.
  - **Change made after the first browser run:** the window was 1.2 s and only the defender held. That was too short to move from the mouse to the keyboard, and other bots reached the ball first.
- **`ArenaRoom.drill`:**
  - The accepted drill types are a fixed list (`"__proto__"` and similar values are refused).
  - Drills only work in training rooms, as before.
  - **Phase check (B4) for every drill type,** including free kick and penalty: drills are only allowed in play, kick-off or set-piece phases.
  - Each drill emits a `DRILL` event.
- **Objective tracking (`training.js`):** a new `drillFor` gives every Skills and Defence objective a "↻ Situation" button. A `DRILL` event resets "without a foul" and any set piece in progress, so "without a foul" is judged per drill.
- **3D view:** a ring marks the start of the drill, and your own position prediction is reset.
- **Text:** 5 new FR/EN keys (`training.situation`, `training.drill.*`). The buttons have tooltips and an `aria-label`.

**I5: Manager 3D match end to end**
- **Bug found and fixed (replay animation at ×2/×4).** During a replay of play shown at ×4, legs and ball animated 4× too slowly, because the animation used the current speed (the goal phase runs at ×1).
  - The adapter now tags each snapshot with `ts`, the real game time per presentation second, counted from simulation steps.
  - The view animates at the speed of the slice actually on screen.
- **Bug found and fixed (skill moves cut short at ×4).** At ×4 a skill move was cut to a quarter. `activeAt(i, rt, scale)` now measures the move in game time.
- **Replay:** the replay window now comes from `matchMoments.goalReplay`. The test now calls that same function; before, it hard-coded old constants (2.8 s / 0.65) that no longer matched the view.
- **Bench:** `setBench` is now wired in `MatchView`. The bench shows the substitutes still available and loses one figure per substitution.
- **Pause and report screen:** both were already wired and are verified (freeze, crowd silent).
- New debug fields on `__ll3d`: `swaps` and `bench`.

### evidence (2026-10-20, Claude (agent))

**Test runs**
- `npm test`: 662/662, run 3 times.
  - One run on the final commit had one failure: `auth.test.js` "renouvellement glissant de session". It waits 350 ms on a 600 ms session, and the machine was loaded (236 s total). It passed 3/3 on its own, and the next full run passed 662/662. Neither the test nor the server code changed in this lot.
- `tests/training-drills.test.js` run 25 times in a row: 0 failures.
  - It had first shown two problems in the test itself. The test was missing the DRILL event when tracking objectives, and a failed assertion left a room open so the test process hung. Rooms are now always closed in an `after` hook.
- `npm run build`: green, `index` 460.97 kB.

**Browser check**
With `PORT=8792 node scripts/test-server.mjs` running, `SMOKE_SLOW=2 node scratchpad/integ-s3/verify-s3.mjs http://localhost:8792 <ev>`, plus a rerun of some steps against the final build. No console errors.

- **I4, Skills drill:**
  - All 7 buttons are shown.
  - The dribble drill gives the ball to me with the defender 2 m directly ahead at speed 0.
  - Real ↑ + F keys produced a successful nutmeg and the objective ✅ appeared.
- **I4, wall drill:** ball at my feet, wall 1.0 m away.
- **I4, Defence drill:** the carrier is an opposing bot and I am between it and my goal. Holding Z won the ball by pressing, and "press" and "without a foul" were ticked ✅.
- **I5, ×1 for 40 s:**
  - The median speed of outfield players is 6.1 m/s.
  - 55.4 % of samples are above 5.5 m/s, and 66.4 % are at least 4 m/s (3056 samples).
  - A rerun gave a median of 5.51 m/s with 50.4 % above 5.5 m/s.
- **I5, substitution:** one avatar was rebuilt in place, in 3.5 ms (35.5 ms in a run on a loaded machine). The home bench went from 3 to 2.
- **I5, pause:**
  - The render clock and the avatars stayed frozen for 2.5 s, then resumed.
  - The first run failed because my script read positions before a paused frame had been drawn; the code was not at fault. After fixing the script, it passed.
- **I5, ×4:**
  - Snapshots were at `ts` 4 in play and 1 in the goal phase.
  - After a real goal, players cheered and looked dejected live first. Then the replay covered 2.0 s of game before the goal at 0.75 game-s per real second, with k = 4.
  - The `cut` move was seen played up to u = 0.89.
- **I5, report screen:** the report showed, the 3D view was released, the crowd ended and went silent, and there was 1 audio owner.

**Other smoke runs**
- `smoke-audio` on 8792: 15/15, including the Manager 3D step.

**Screenshots (all under 200 KB)**
- Manager 3D:
  - `i5-01-manager3d-play-x1`
  - `i5-02-bench-after-sub`
  - `i5-03-paused`
  - `i5-04-celebration-live`
  - `i5-05-replay-x4`
  - `i5-06-report-silent`
- Training, `t1`–`t5`:
  - dribble drill
  - objective ticked
  - wall drill
  - defence drill
  - defence objectives
- The rerun copies are in `rerun/`.

### tests
- **New:**
  - `tests/training-drills.test.js` (9 tests):
    - the fixed drill list and the phase check
    - refusal outside training and in public rooms
    - B4: the kick-off still happens after a goal, HALFTIME is sent only once, a drill is accepted at kick-off and replaces a set piece
    - dribble, far and wall placement and gesture classification
    - real gestures through `a.in` ticking objectives
    - the defence drill, "without a foul" judged per drill
    - a human keeper being moved out of goal
    - determinism
  - `tests/integ-manager3d.test.js` (4 tests): `snap.ts` at ×1/×2/×4 and during catch-up; skill moves played to the end at ×2/×4; the replay in game time with the Arena unchanged; bench and in-place avatar swap.
- **Changed:**
  - `manager-view.test.js`: the replay test now uses the real `goalReplay` and checks the animation speed.
  - `i18n.test.js`: added the `training.drill.*` key family.

### cross-lot edits
- `src/three/render/avatarState.js`: `activeAt` gains an optional `scale` argument.
- `src/three/render/matchMoments.js`: `goalReplay` added.
- `src/three/managerAdapter.js`: `snap.ts` and `bench`.
- `src/i18n/fr.js` and `src/i18n/en.js`: 5 keys each.
- `tests/i18n.test.js` and `tests/manager-view.test.js`.

### open issues / not done
- **Replay rate at the goal.** Within the last ≤ 0.2 s before the goal, one snapshot interval mixes ×4 and ×1 play. The animation there runs about 12 % slow.
- **Gamepad:** no gamepad access to the drill buttons was added or tested.
- **Clicking a drill with the pause menu open:** the drill starts after the menu closes. This is not checked in the browser.
- **Not done with real keys in the browser:** the wall gestures and the defensive standing tackle. Both are covered by tests that send the same input messages the client sends.
- **Pause muffle in the Manager:** my script read the wrong debug field, so this is pending in this run.
- **Possible follow-up:** pre-build the bench avatars, if the 35 ms rebuild seen on a loaded machine matters.
- I7 (all smoke scripts) is for a later stage.

### commit
`lot/integ` at `f8afac9`, not pushed. The port-8792 test server is stopped.

Files are in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/`:
- **Evidence:** `evidence/integ/s3/` (including `verify-s3.txt` and `rerun/`)
- **Logs and scripts:** `integ-s3/`
  - `verify-s3.mjs`
  - `verify-1.log`
  - `verify-2.log`
  - `verify-3.log`
  - `smoke-audio.log`
  - `npmtest-commit2.log`