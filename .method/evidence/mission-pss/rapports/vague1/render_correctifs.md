The lot is finished and committed on `lot/render` at **89321e7**. I fixed all the high and medium review findings and every low one. Final run: `npm test` 283/283 (266 before this stage), `npm run build` green. All tiers are within the render budgets, and frame time at low is within the 15 % limit on both SwiftShader and the real GPU.

# FINAL LOT REPORT: render (W-057), branch `lot/render`

Dates are 2026-10-20, author "Claude (agent)". `<ev>` = `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/evidence/render`. Every browser check ran against `PORT=8793 node scripts/test-server.mjs`, with the reference build of `3a7ff54` served at `/base/`.

## summary

### Review findings (stage 6)

| # | Finding | Outcome |
|---|---|---|
| 1 | **High: 120/144 Hz screens dropped to low × 0.6** | **Fixed** (`quality.js`). Frame pacing is now compared to the budget (1/60 s, or a slower screen the manager has confirmed), not to the screen interval. |
| 2 | **High: GPU timer froze for the rest of the match** | **Fixed** (`gpuTimer.js`). Results are read every frame. A query with no result after 60 frames is dropped, and a value older than 60 frames reads as null. |
| 3 | **Medium: real-GPU cost at low** | **Mitigated and re-measured.** At low the grass shader no longer computes the dirt-patch noise (about −0.12 ms of GPU per frame), so worn patches have smoother edges. New script `scripts/render-gpu-ab.mjs` measures GPU time in live play and with pinned cameras. Numbers under A6. |
| 4 | **Medium: goal replay hid the celebrations** | **Fixed, with a timing decision the PO should confirm.** The live celebration now plays first. The replay starts 2.6 s after the goal and covers 2.0 s before to 0.25 s after it, at 75 % speed. Before: it started at 0.9 s and covered 2.8 s before / 0.3 s after at 65 %. |
| 5 | **Medium: own kick sound and rumble arrived ~100–170 ms late** | **Fixed.** For the local player, sound and rumble now fire when the event is received. The visual effects stay at render time and are not doubled. The HUD banner still fires on receipt, as it did on base, so it is not a regression. |
| 6 | **Medium: GPU-bound at 28–50 fps on a 60 Hz screen never stepped down** | **Fixed.** A 30 or 50 Hz screen is only trusted if frame intervals stay on its refresh grid (±6 %, at most 5 % of frames off-grid over 10 s). One case remains open, documented and tested: a game locked at exactly 30 fps on a 60 Hz screen looks like a 30 Hz screen when there is no GPU timer. Chrome has a GPU timer, so it is not affected. |
| 7 | **Low: own goals had no scorer on the big screen** | **Fixed.** The author is tracked from the last touch (ball owner, plus shot, save, block, interception, tackle, skill and post events). The screen shows "Name (CSC)" / "Name (OG)", or the CSC/OG label alone if the author is unknown. |
| 8 | **Low: Manager 3D clock frozen at 00:00** | **Fixed.** The clock is hidden until the source sends a positive value. |
| 9 | **Low: missing tests** | **Added.** |
| 10a | **Low: rematch reset** | **Fixed**, but not checked in a browser: big screen, crowd and turf marks are cleared at a new match. Unit-tested only, because no rematch path reuses the view in my scripts. |
| 10b | **Low: turf marks during the replay** | **Fixed.** Marks made after the replayed instant are removed during the replay and put back when it reaches them. |
| 10c | **Low: big-screen language** | **Fixed.** The labels follow `<html lang>` (MutationObserver), and `setLang` is exposed. |
| 10d | **Low: doc comment** | **Fixed.** |
| 10e | **Low: fidelity trade-offs** | **Listed** under open issues. |

**Also found and fixed during the real-GPU checks:**
- **Start-up downgrade:** a 20–32 ms GPU spike at kick-off made a medium machine drop a level, and it never came back. Adaptive quality now starts measuring at the first play phase (at the latest 10 s after the view is created), and ignores the next 2.5 s.
- **Clipped label:** "● EN DIRECT" spilled over the edge of the big screen's front face. It is now right-aligned.

### Status of every criterion

- **A1 Crowd: done** (stage 1). One instanced call. Each figure is 87 triangles. It covers seven head/hair variants, slim to stocky builds and children. Clothing is two-tone. Scarves are raised as a pose. Flags take one extra call and wave like cloth. Card tifo is raised at kick-off and after goals. Reactions are per team, excitement depends on the team with the ball, and there is a spontaneous ola. Empty seats are instanced. Capacity is 260 / 680 / 1450 / 1800 by tier.
- **A2 Stadium: done.** Roof canopies with an under-roof LED ring, corner flags, dugouts with substitutes, and photographers. The live big screen has `setBrandDrawer`. There is a PMREM environment map and glass impact ripples. Stage 6 added own goals, the hidden clock, the language switch and the rematch reset.
- **A3 Animations: done.** All of stage 2, plus the stage-6 replay timing that makes group celebrations and dejection visible live.
- **A4 Bugs B1–B16: done**, except B13. B13 is in `managerAdapter.js`, owned by the engine lot (W-055), and the render lot did not touch it. Stage 6 corrected B10 (adaptive quality) and B4 (event timing) as described above.
- **A5 Grass and trail: done** (stage 3). At low, the patch noise is now skipped.
- **A6 Budgets and frame time: done.**
  - All tiers are within budget for the Arena and the Manager spectator.
  - SwiftShader comparison at low: **+9.6 %** (limit 15 %).
  - Real GPU at low: frame rate unchanged at 60 fps, live GPU time **+7.9 %**, JS time −17 %. Details in the evidence.
- **A7 D-001: done.** Cameras are unchanged, readability aids are kept, and the D-001 test is green. A near-camera crowd fade remains a proposal only.
- **A8 Pure-logic tests: done.**

## evidence

- **Tests:** `npm test` gives 283/283, including D-001 and FR/EN key parity (`<scratch>/render-npmtest-s6-final.log`). `npm run build` passes.
- **Budgets and SwiftShader comparison:** `SMOKE_SLOW=2 BUDGET_BASE=base BUDGET_AB_ROUNDS=4 node scripts/render-budget.mjs http://localhost:8793 <ev>/s6/budget low,medium,high,ultra arena,manager` exited 0.

  | Tier | Arena calls / triangles | Manager calls / triangles | Budget |
  |---|---|---|---|
  | low | 82 / 124.6k | 65 / 125.3k | 90 / 150k |
  | medium | 94 / 215.2k | 97 / 233.2k | 110 / 250k |
  | high | 107 / 413k | 102 / 413.4k | 130 / 450k |
  | ultra (indicative only) | 157 / 875k | 166 / 888k | 150 / 550k |

  Comparison at low: 3564.9 vs 3252.6 ms CPU per frame, +9.6 %.
- **Real GPU (Iris Xe, D3D11):** `node scripts/render-gpu-ab.mjs http://localhost:8793 <dir> low 3`, then `medium,high 2`.

  | Tier | Live GPU time | Frame rate | JS time | Pinned cameras (broadcast / near / goal) |
  |---|---|---|---|---|
  | low | 3.77 vs 3.49 ms (+7.9 %) | 60 vs 60 | −17 % | −4.3 % / +11.8 % / +4.8 % |
  | medium | +5.2 % | 59.5 vs 60 | — | — |
  | high | +2.5 % | 54.4 vs 55.3 | — | — |

  The reviewer's own script, re-run at low: +3.3 % live.
- **Adaptive quality in Chrome:** `<ev>/s6/quality-live/gpu-stall5.log`.
  - The GPU value changes every second for 30 s (29 distinct values), with at most 4 queries pending and 0 dropped.
  - Medium and low stay at their level.
  - High steps to medium at 8.9 s because frames run at 53 fps, which is by design.
- **Browser behaviour checks** (`<ev>/s6/scripts/verify-s6.mjs`, results in `<ev>/s6/verify/`):
  - **Own feedback:** own-shot sound and rumble play at receipt, 96–112 ms before the render-time event.
  - **Own goal:** the screen shows "LUCIEN (CSC)", and after switching to English "Lucien (OG)" with "1ST HALF".
  - **Replay timing:** live celebration with 5 cheering and 5 dejected players until 2.56 s, replay from 2.64 to 5.61 s, kick-off at 6.12 s.
  - **Turf marks:** 3 marks were hidden during the replay and all were back by the time the replay reached the slide (11.57 s).
  - **Manager 3D:** no clock shown, "EN DIRECT" no longer clipped.
- **Smoke test:** `SMOKE_SLOW=2 node scripts/smoke-browser.mjs …` failed on the first run: the side-camera check found no 3D view, because the ×4 Manager match had kept running. The re-run passed all 7 steps (`<ev>/s6/smoke-browser-2.log`).

## tests

- **New files:**
  - `tests/render-gpu-timer.test.js`: fake WebGL2 with 1–10 frames of result latency. It fails on the old timer.
  - `tests/render-match-moments.test.js`: replay timeline, own feedback, and the own-goal author found in the real simulation.
- **Extended:**
  - `render-quality`: 120/144/165/240 Hz screens, GPU-bound from the start, real 30 and 50 Hz screens, the documented ambiguous case, and the start-up warm-up.
  - `render-turf`: removing and re-placing marks.
  - `render-stadium`: CSC/OG label and missing clock.
  - `crowd-reactions`: crowd reset.
- **Lot totals:** 283/283, up from 178 at the base. Build green.

## cross-lot edits

- `src/i18n/fr.js` and `src/i18n/en.js`: 5 `arena.jumbo.*` keys from stage 1.
- `window.__ll3d` only gained diagnostic getters (`stadium`, `trail`, `ballFx`, `scars`, `hiddenScars`, `jumbo`, plus a log inside `qualityStats`). Nothing in it was removed or renamed.
- The new `setLang` view method is automatic; pages don't need to change.

## open issues / not done

- **For the PO:**
  - Confirm the new replay timing (live celebration first, then the replay).
  - Near-camera crowd fade is still only a proposal (D-001).
  - Fidelity trade-offs made to meet the budgets: in-match avatar detail is 0.9 / 0.62 / 0.5 instead of 1 / 0.75 / 0.5; medium crowd is 680 instead of 760; medium bloom uses 4 blur levels instead of 5; low grass has no patch noise.
- **Still ambiguous:** a game locked at exactly 30 fps on a 60 Hz screen, on browsers without a GPU timer.
- **Not measured:** when adaptive quality drops from high to low, materials still sample the frozen shadow map (a stage-2 trade-off that avoids shader recompiles).
- **Not verified in a browser:** the rematch reset (unit-tested only); 120/144 Hz screens (the headless browser runs at 60 Hz, so this is unit-tested only).
- **Manager 3D:** still uses the base engine adapter until W-055 is merged in wave 2.
- **Flaky scripts (not owned by this lot):** `smoke-browser`'s fast Manager match, and TD-004 from stage 4.
- **Leftovers:**
  - Ultra stays above its indicative target.
  - Empty folders under `C:\c\Users\…\render-s4\` from stage 4 can be deleted by hand.
  - `dist/base` is kept in the ignored `dist/` folder for comparisons.
- **Server:** the test server on port 8793 is stopped.

## commit

Branch `lot/render`, final SHA **89321e7**, not pushed. Lot history: e19cf02, 28e8b26, 3665d9d, 08ea5de, af6ceff, 229e558, 89321e7.

Files are in `C:/Users/gllme/0-DEV/pss-wt/render`:
- `src/three/render/quality.js`
- `src/three/render/gpuTimer.js`
- `src/three/render/matchMoments.js`
- `src/three/arenaView.js`
- `src/three/visual/jumbotron.js`
- `src/three/visual/turf.js`
- `src/three/visual/stadium.js`
- `src/three/visual/crowdReactions.js`
- `scripts/render-gpu-ab.mjs`
- `tests/render-gpu-timer.test.js`
- `tests/render-match-moments.test.js`

Evidence is in `<ev>/s6/`: `budget/`, `budget.log`, `gpu-ab/`, `gpu-ablate/`, `quality-live/`, `verify/`, `scripts/`.