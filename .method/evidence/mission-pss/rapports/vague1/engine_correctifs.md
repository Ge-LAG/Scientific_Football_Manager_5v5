## FINAL LOT REPORT: lot engine (W-055 and W-056)

All high and medium review findings are fixed, plus most of the low ones. Two low findings were not changed: one is a balance question for the PO, the other is integration work. Both are explained under **open issues**. On HEAD `9fbe062`: `npm test` passes 269/269, the build is green, and the browser smoke on port 8792 passes every step. Nothing is pushed.

Dates: the spec asks for 2026-10-19, but the runs below happened on 2026-10-20. Author of all evidence: Claude (agent).

Evidence folders:
- `S8` = `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/engine-s8/`
- `EV` = `…/scratchpad/evidence/engine/`

### summary: what stage 8 fixed (review findings)

**High: the final whistle cut a shot or penalty still in the air (W-055 A8 B5, W-056 A6 B15). Fixed.**
- `shared/manager/engine.js`: the engine no longer ends the match itself when the simulation is in half 2 and either a shot or free kick is in flight, or a goal is being celebrated. The simulation blows the final whistle.
- Reviewer probe `penalty-end.mjs`, seeds 1–5: before, every seed gave `SHOT,END`. Now:
  - seeds 1, 3, 5: `SHOT,BEATEN,GOAL,END`
  - seeds 2, 4: `SHOT,SAVE,END`
- Reviewer probe `grace.mjs` (60 matches): shots cut by the final whistle went from 3 to 0.

**Medium: replaying a room match from (seed, log) diverged (W-055 A1). Fixed.**
- New `ManagerEngine.control()` handles two room settings: shortening the current half-time and changing the half-time length. Both are logged in `cmdLog` under the author `ROOM`, and `replay()` applies them.
- Clients cannot send these: `command()`/`execCommand` reject them.
- `shared/rooms/managerRoom.js` uses `control()` both for the shortened half-time and for `m.speed`.

**Medium: power-up texts still described the old Manager effects (W-055 A4). Fixed.**
- New `shared/manager/puInfo.js` builds the texts from the actual engine data:
  - on-pitch effect
  - caster bonuses, negative ones included
  - opponent penalties and team energy that apply only in the Tactics Lab
  - the Arena-only aura penalty
  - real duration and cooldown, in game time
- These texts now appear in four places:
  - the Manager setup picker (`src/ui/LoadoutPicker.jsx`, Manager mode)
  - the player sheet (`src/pages/PlayerDetail.jsx`)
  - the power-up library (`src/pages/PowerUps.jsx`)
  - the MatchView tooltip
- The old timings (40 s / 460 s) are no longer shown anywhere.
- The FR and EN text `pu.lead` and the player-sheet labels are updated.

**Low findings, all fixed:**
- **Opponent penalties in the Arena.** Power-up penalties on opponents now apply only in Manager matches (new sim option `opponentDebuffs`, which the Manager engine sets). The Arena is back to its behaviour before the lot, with the B9 fix kept: only the slow aura applies Composure −8, and only within its radius. The constant is `ARENA_AURA_MALUS` in `shared/action/tactics.js`.
- **Penalty feed line.** The PENALTY event now carries `pid2` = the fouled player. FR/EN key `ev.penaltyTaker` names both the fouled player and the designated taker. Probe: the event now carries both players, `pid` = taker and `pid2` = fouled.
- **Report dribbles.** A dribble now counts only when the gesture beats a defender, which matches the DRIBBLE events in the feed. Probe: 98 dribbles in the report = 98 DRIBBLE events (before: 217 against 103).
- **MatchView countdown.** It uses `TICKS_PER_SEC` instead of the literal `/ 10`.
- **Back-pass to the keeper.** When the ball is outside the box, a field player now chases it; inside the box the keeper still takes it alone (`shared/action/ai/teamplan.js`). Probe: steps with no field chaser while the ball is outside the box went from 71 to 0.
- **3D view after reconnection.** The room remembers who watches in 3D by identity, so the goal phase still plays at ×1 after a reconnection.
- **Bandwidth.** The raw Arena snapshot and its raw events are only sent when someone watches in 3D. A 2D-only snapshot is at least 400 B smaller (test).
- **Help.jsx.** Now listed under cross-lot edits.

**Recalibration.** The keeper-chaser and full-time changes alter Manager matches, so `TACTICS_VERSION` was bumped to `2026.10.20-s8`, the matrix was measured again and the background-match estimator was refitted.

### summary and evidence per criterion

**W-055: Manager matches on the Arena engine**

| Criterion | Status | Evidence |
|---|---|---|
| A1: engine, formations, strategy, team talk, synergies, command validation, replay | **done** | `manager-engine.test.js` (determinism and replay). New room test in `manager-room.test.js` (manager bot, team talk, speed change mid-match): replay is identical and room settings are logged. `S8/replay-room-unlogged.mjs` reproduces the old room path, which diverges at event 25, against identical events with the fix. Reviewer probe adapted to the new API: identical events (`S8/probes-after.txt`). The reviewer's original probe still writes `phaseTimer` directly, as the old room did, so it still diverges; that is expected. |
| A2: players really run in 3D, actions, replay, 2D still works | **done** | Stage 6 browser run: median 5.86 m/s, 54.6 % of samples > 5.5 m/s. Goal replay at ×1/×2/×4 (`manager-view.test.js`). 3D view kept after reconnection (new test). Smoke on 8792: 3D canvas fills its 960×600 box, 7 cameras OK (`S8/smoke.log`). |
| A3: report contract C1, xG at each shot | **done** | C1 pin test is green. New `manager-stats.test.js`: report dribbles = DRIBBLE events. |
| A4: power-ups trigger Arena effect + buffs; durations from the snapshot; texts | **done** | New `powerup-texts.test.js`: for every power-up and both modes, the engine applies exactly the bonuses, penalties, energy, duration and cooldown the texts announce. The FR/EN texts checked. A mutation check (team-wide penalties put back in the Arena) makes it fail. Browser check (`S8/pu-texts-check.txt`, no console errors); screenshots `EV/s8-01-fiche-aurelien-pu.jpg`, `s8-02-bibliotheque.jpg` (unfiltered list), `s8-03-composition-power-ups.jpg`. |
| A5: substitutions, match-long fatigue | **done** | Stage 6: Nobel bots substituted in 12/12 full-length matches. Tests `manager-fatigue` and `sim-fatigue`. |
| A6: measured tactics matrix | **done** | `node scripts/calibrate-tactics.mjs --n 160 --nf 48 --workers 6 --json S8/final.json --write`: 3072 matches in 4 min 51 s, all 6 acceptance checks OK (`S8/calib.txt`). Possession vs equilibre 56.9 %. Formations: 1-1-2 two strikers high 0.501 vs 0.18 for 2-2; 2-1-1 two holders back 0.824 vs 0.43. 9 established advantages. Toast advice: vs pressing → counter, vs counter → possession, vs possession → pressing, vs attack → counter, vs park_bus → pressing; vs equilibre no clear counter. Estimator refit with `--estimator --n 360 --write`. `tactics-matrix.test.js` passes. |
| A7: performance | **done** | Room cost test passes (≤ 2 ms per game tick at ×4; stage 6 measured 0.39–0.42 ms CPU). At most 20 snapshots per second. 2D-only snapshots now carry no 3D data. `npm test` takes 143.9 s against a 154 s baseline. |
| A8: Manager bugs B1–B15 | **done** | B5 at full time is now covered by a new test in `manager-motion.test.js`: last-second penalty resolved before END, a goal is celebrated, feed names fouled player and taker. With the old engine check put back, this test fails. |
| A9: FR/EN, test, build, smoke | **done** | i18n parity test passes. `npm test` 269/269. `npm run build` green. `SMOKE_SLOW=2 node scripts/smoke-browser.mjs http://localhost:8792 S8/smoke`: all 8 steps pass, Manager steps included. |

**W-056: bot AI v2 and simulation fixes**

| Criterion | Status | Evidence |
|---|---|---|
| A1: team shape, marking, runs, back-pass chaser | **done** | New test in `ai-behaviour.test.js` for the back-pass chaser; a mutation check makes it fail. |
| A2: all 7 gestures, none above 45 % | **done** | `--arena --n 10 --level normal`: all 7 gestures, highest share feint at 39 % (`S8/arena-normal.txt`). |
| A3: slide tackles, pressing, power-ups, keeper | **done** | Unchanged since stage 3; tests pass. |
| A4: realistic shooting | **done** | Normal level, 10 seeds: 5.0 goals per match, 54.8 % of shots on target, median speed 5.7 m/s. |
| A5: gesture classification | **done** | Help text for the nutmeg rule belongs to the controls lot. |
| A6: sim bugs B3–B16 | **done** | B15 grace is now also respected by the Manager engine. B9 in the Arena: aura penalty only within its radius. |
| A7: determinism and speed ≤ 0.12 ms per step | **done** | `--bench --n 4`, machine at 79 % load: CPU per step 59.6 µs normal, 64.5 µs hard, 54.4 µs Manager variant; wall time 34–49 µs; snapshot ≤ 722 B (`S8/bench.txt`). |
| A8: difficulty levels differ tactically | **done** | Unchanged since stage 3; tests pass. |
| A9: existing Arena tests keep passing | **done** | `arena-sim` and `gameplay6` were not modified. Every fixed bug has its test. |

### tests
- **New this stage:** `tests/powerup-texts.test.js` (2), `tests/manager-stats.test.js` (1).
- **Tests added to existing files:**
  - `manager-motion.test.js`: full-time penalty
  - `manager-room.test.js`: 3D view kept after reconnection, and room replay
  - `ai-behaviour.test.js`: back-pass chaser
- **Existing tests changed, with reasons:**
  - `manager-room.test.js` "diffusion": the raw Arena snapshot is now only sent to 3D viewers, so the test turns the 3D view on and also checks that a 2D-only snapshot carries no 3D data.
  - `sim-fatigue.test.js`: compares energy lost per second of play. The raw loss also measured how much play time a goal stoppage left, which varies by seed. Per second of play, pressing loses about 2.0–2.08 × as much as park_bus on seeds 1–12 (`S8/fatigue-ratio.mjs`).
- **Full suite at HEAD:** 269/269 pass in 143.9 s, machine at 37 % load at start (`S8/npm-test-head.txt`). An earlier run at 67 % load: 269/269 in 165.9 s. Lot baseline was 178 tests in 154 s, budget 184 s.
- **Build:** `npm run build` green at HEAD (`S8/build-head.txt`).

### cross-lot edits (whole lot)
- `src/three/arenaView.js` (render lot):
  - stage 4: `timeScale` and `interpDelay` options
  - stage 6: goal-replay window divided by `ev.ts` (2 lines)
- `src/styles.css` (shared): `.mv-pitch > canvas` rules (stage 6).
- `src/i18n/fr.js` and `src/i18n/en.js` (shared):
  - card keys removed, own-goal keys added
  - help and matrix texts
  - stage 8: `ev.penaltyTaker`, `pu.bonus`, `pu.oppNear`, `pu.oppAll`, `pu.energy`, `pu.timing`, `player.arenaExtra`, and new values for `pu.lead`, `player.managerEffect`, `player.arenaEffect`
- `src/pages/Help.jsx` (controls lot owns the controls parts): measured-matrix table, stage 5. Not listed in earlier reports.
- `shared/data/narration.fr.js` and `narration.en.js`: one line each (no card wording), stage 4.
- `scripts/smoke-browser.mjs`: the Manager step now checks that the 3D canvas fills its box (stage 6).
- No lot owns these three; stage 8 power-up texts: `src/pages/PlayerDetail.jsx`, `src/pages/PowerUps.jsx`, `src/ui/LoadoutPicker.jsx`.

### open issues / not done
1. **Merge with `sprint-8`.** `git merge-tree --write-tree sprint-8 HEAD` reports exactly 2 textual conflicts, both resolved by keeping both sides:
   - `src/three/arenaView.js` around line 29, options destructuring: keep W-060's `onNotice` and this lot's `timeScale = null, interpDelay = INTERP_DELAY`.
   - `src/pages/manager/ReportView.jsx` line 11, imports: keep W-061's `shareLine` and this lot's `reportModel.js`.
   - The stage-6 replay change must also be applied on top of the render lot's `evT` rework.
2. **Matrix goes stale with later changes.** Any wave-2 change to `sim.js`, `bot.js`, `ai/*` or `tactics.js` must bump `TACTICS_VERSION` and re-run `--n 160 --nf 48 --workers 6 --write` (4 min 51 s measured today) and `--estimator --n 360 --write` (23 s). Otherwise `tactics-matrix.test.js` fails.
3. **Balance, for the PO (no change made).** "pressing" is equal or better than "attack" against every opponent: pressing [+0.00, +0.29, −0.57, +1.23, +0.27, +0.46] against attack [−0.34, −0.27, −0.64, +0.64, +0.26, −0.29]. Against "equilibre" no strategy is measurably better: the toast says there is no clear counter, and the Nobel bot keeps equilibre. Acceptance checks still pass.
4. **Arena balance.** The slow aura now penalises Composure −8 only within its radius (B9). The freeze power-ups no longer penalise any opponent in the Arena, which is the pre-lot behaviour.
5. **Small accounting detail.** A player's minutes include end-of-half stoppage time, so a full-match player can show 41 minutes.
6. **Carried over from earlier stages:**
   - Help text for the nutmeg rule: controls lot.
   - First-goal stall under software GL: render lot.
   - Wallkick never seen in the browser runs; it is rare (2.3 % of gestures in headless runs).
   - `auth.test.js` timing fragility: not this lot.

### commit
Branch `lot/engine`, final commit **`9fbe062`** ("engine: étape 8 — correctifs de la revue …"), on top of `772a04c`. The worktree is clean, the test server on 8792 is stopped, and nothing is pushed.