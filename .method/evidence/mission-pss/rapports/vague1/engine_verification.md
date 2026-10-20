**summary**

Stage 6 checked the whole engine lot (W-055, W-056) end to end. `npm test`, the build and the browser smoke on port 8792 (Manager and Arena) were all green at the start. The headless 3D check then found two defects in the Manager "Vue Stade 3D". Both are fixed and committed as `772a04c`.

1. **Goal replay at ×2/×4 was not a slow motion (W-055 A2).**
   - The view replays a window of 2.8 s before the goal, measured on its accelerated display clock.
   - At ×4 that showed the last 11.2 s of game at 2.4× speed; at ×2, the last 5.6 s at 1.24×. Measured by `replay-window.mjs`, output in `replay-window-before.txt`.
   - A second cause showed up in the browser. When the room catches up and one snapshot covers both ×4 play and the ×1 goal phase, the old time conversion mis-mapped that whole snapshot interval. The replay then only showed the last ~0.5 s.
   - Fix:
     - `shared/rooms/managerRoom.js` keeps a playback clock: 1/30 s per 33 ms interval of simulation (one slice), whatever the speed. Every snapshot carries it (`s.pt`), and every Arena event carries its slice's clock value and step count (`pt`, `ts`).
     - `shared/manager/engine.js`: `snapshot({ts, pt})` accepts the clock value.
     - `src/three/managerAdapter.js` uses that clock as the on-screen time and passes `ts` on each event.
     - `src/three/arenaView.js`: the replay window and speed are divided by `ev.ts`. Arena events have no `ts`, so the Arena is unchanged.
2. **The 3D canvas did not fill the pitch box.**
   - The `.mv-pitch canvas` CSS rule meant for the 2D canvas also caught the WebGL canvas. When adaptive resolution dropped below 1, the 3D image shrank to 72 % or 60 % of the box. This was already in the base code.
   - Fix: the rule is scoped to the 2D canvas, and a new rule makes the 3D canvas fill the box (`src/styles.css`). The smoke now checks this.

**evidence** (Claude (agent), 2026-10-20 — the spec asks for 2026-10-19, but this is the actual run date. Files are in `scratchpad/engine-s6/` and `scratchpad/evidence/engine/`.)

| Criterion | Command | Result |
|---|---|---|
| W-055 A9 / W-056 A9 smoke, start of stage (Manager + Arena + rest) | `SMOKE_SLOW=2 node scripts/smoke-browser.mjs http://localhost:8792 …/smoke` | all 8 steps ✔, no console errors (`smoke.log`) |
| Same after the fixes | same, output `…/smoke2` | all 8 steps ✔: Manager (draft, setup, match, 7 cameras, report) and Arena (lobby, 3D, movement, switch, menu). The 3D canvas now fills its box (960×600) at resolution ×0.72 (`smoke2.log`) |
| W-055 A2 player speeds in the browser | `manager3d-check.mjs` samples `window.__ll3d.latest` for 60 s, Manager vs bot at ×1, normal length (final run `m3d3`) | 53.4 s of game covered, 2 672 field-player samples. Median 5.86 m/s; 54.6 % > 5.5 m/s; 68.4 % ≥ 4 m/s. Cross-check from position changes: median 5.7, 53.2 % > 5.5. Two earlier runs: 5.97 / 56.4 % and 5.93 / 54.7 % |
| W-055 A2 / W-056 A2 actions shown in 3D | same | Action strings seen: pass, kick, poke, tackle, dive, press, plus skill moves cut, feint, stepover and roulette. Across three runs, 6 of the 7 gestures appeared (adding nutmeg and wallpass); wallkick did not appear in any ~50 s browser run. 13 SKILL events reached the view in the final run |
| W-055 A2 goal replay at ×4 | same, then `analyze-replay.mjs` on `m3d3/goal-frames.json` | The goal phase was sent at ×1 (147 snapshots, all ts=1). The GOAL event carried `ts=4`. Replay frames showed the ball 2.78 s → 0.02 s before the goal, each within 0.07 m of the real ball path, over 4.68 s real time. Average rate 0.59 game-s per real second (0.70 on the pure ×4 part; nominal 0.65). Before the fix, the node probe measured 11.2 s at 2.42× |
| 3D canvas fill | `manager3d-check.mjs … fill-only` (old build) vs final run | Old build: 816×510, then 691×432 in a 960×600 box. Fixed: 960×600 at resolution ×0.6 |
| Screenshots | — | `s6-01-3d-play-x1.jpg` (192 KB), `s6-02-3d-skill-stepover.jpg` (155 KB), `s6-03-3d-goal-replay.jpg` (155 KB) |
| W-055 A7 performance | `perf-a7.mjs` (machine loaded by another lot's Chrome, so CPU time is the reliable figure) | see table below (`perf-a7-2.json`) |
| W-056 A7 sim + AI cost | `node scripts/calibrate-tactics.mjs --bench --n 4` | CPU 68 µs per step (normal), 60 µs (hard), 60 µs (Manager variant); target ≤ 120 µs. Wall time 125–144 µs, inflated by the load (`bench-s6.txt`) |
| W-055 A5 substitutions | `nobel-subs.mjs` | The Nobel bot substituted in 12 of 12 full-length matches, 3 substitutions each on average |

A7 detail:

| Measure | Result | Target |
|---|---|---|
| Watched match at ×4, CPU per 0.1 s game tick | 0.39–0.42 ms (wall 0.59–0.83 ms) | ≤ 2 ms |
| Same at ×1 / ×2 | 0.67 ms / 0.42 ms | — |
| Snapshots per second at ×1, ×2, ×4 | 20.01 | ≤ 20 |
| Snapshot alone | mean 1.54 KB, max 1.67 KB | ≤ 2.2 KB |
| Whole snapshot message including events | mean 2.0 KB, max 3.2 KB | — |
| Headless match, short | 0.36 s CPU | ≤ 0.6 s |
| Headless match, normal | 0.48 s CPU (1.23 s wall under load) | ≤ 1.1 s |
| Background-match estimator | 172 µs CPU per match | — |

**tests**
- Changed: `tests/manager-view.test.js` gains one test, "ralenti d'un but … à ×1, ×2 et ×4, même en rattrapage". It drives a fixed-seed room through the adapter, at each speed, with and without catch-up. It checks 2.8 s of game before the goal (±0.15), 4.77 s of real time, about 0.65 game-s per real second, and that the goal phase is played at ×1.
- I checked that the test catches the bug: with the old adapter it fails ("×2, retard 9 : 2.57 s").
- `scripts/smoke-browser.mjs`: the Manager step now fails if the 3D canvas does not fill its box. `tests/smoke-slow.test.js` still passes 6/6.

| Run | Result | `duration_ms` |
|---|---|---|
| Start of stage (`7b68ca3`, load 36 %) | 261/261 | 134 575 |
| HEAD `772a04c`, machine idle at start (23 %) | 262/262 | 136 419 |

That is within the 184 s budget. Under heavy load from another lot's Chrome, two other runs took 284 s (262/262) and 382 s (261/262). The one failure was `auth.test.js` "renouvellement glissant de session", a timing test outside this lot; it passes 13/13 when run alone.

`npm run build`: green at HEAD.

**cross-lot edits**
- **`src/three/arenaView.js` (render lot), 2 lines.**
  - The GOAL replay object becomes `{ start: ev.t − REPLAY.before/k, end: ev.t + REPLAY.after/k, rate: REPLAY.speed/k, … }`, with `k = ev.ts > 1 ? ev.ts : 1`.
  - `replayRt` advances with `replay.rate` instead of `REPLAY.speed`.
  - Merge note: the render lot reworked these same lines (`evT`, around their line 192 and line 304). Apply the `/k` scaling to their `evT` version and keep their `animDt`/`ball.update` multiplied by `REPLAY.speed`. Stage 4's `timeScale`/`interpDelay` hunks also need merging.
- **`src/styles.css` (shared file).** The `.mv-pitch canvas` rules become `.mv-pitch > canvas`, plus one new rule `.mv-pitch > div > canvas { width: 100%; height: 100% }`. The controls and brand lots add lines elsewhere in this file.

**open issues / not done**
- **First goal under software GL.** The main thread stalled 2–3 s at the first goal, apparently first-time warm-up of the goal effects. That goal's replay was mostly lost in the headless run; the second goal's replay was complete. This is render-side, probably shader warm-up for the goal effects, so it belongs to the render lot. Not seen with a GPU, and not verified on one.
- **End of the ×4 replay.** The 0.3 s shown after the goal is also divided by `k`, so it covers about 0.1 s of game. Linear interpolation over the snapshot that mixes ×4 and ×1 makes the last ~0.4 s before the goal look slightly slower (hence the measured 0.59).
- **Small W-055 / W-056 criteria not re-checked in the browser.** A1, A3, A4, A5 (coffee talk and healing power-ups), A6 and A8, and W-056 A1, A3–A6 and A8, rely on the test suite, which is all green.
- **`tests/auth.test.js` timing fragility.** It uses a 600 ms session lifetime with a 350 ms wait, so it fails under heavy load. It is not this lot's file and was not changed.

**commit**
Branch `lot/engine`, commit `772a04c`. Worktree clean, test server stopped, nothing pushed.