**summary** (lot audio, stage 4 of 6, retry; records W-058, W-041 and W-059)

Earlier work on this branch includes the first stage 4 (`b123b0b`), the unfinished WIP commit `1d17ae0`, and the retries of stages 2 and 3. I checked the whole lot again at HEAD, all the way through, and fixed the 3 real defects I found. All checks now pass.

- **Fix 1, W-058 A1: output peak above the limit at maximum volume.** This was the one failing check left open in the stage 2 retry report. I reproduced it in Chrome: the output peaked at 0.9875 against a 0.985 limit.
  - Cause: the soft clipper used `oversample = "2x"`, and its resampling filter overshoots the clipping curve.
  - Fix in `src/audio/engine.js`: oversampling set to `"none"`. The output now peaks at 0.978 (-0.19 dBFS) on 3 runs.
- **Fix 2, W-058 A1: no sound after returning to a hidden tab, under strict autoplay rules** (iOS, Chrome "gesture required").
  - Cause: after a tab hide, the engine re-armed its gesture listeners only if `resume()` failed. Under those rules the `resume()` call can wait forever without failing, so menus and the Manager stayed silent. The Arena recovered only through its own unlock on every key press.
  - Fix in `engine.js`: the gesture listeners are re-armed before `resume()`, and removed once the context is running.
  - This came from reading the code. Chrome did not show the stuck state (it resumed on its own in the menus probe), so the unit test is the proof.
- **Fix 3, wave-2 integration: following the old integration note would have put the audio engine in the first download.**
  - Cause: `MatchView.jsx` loads with the app's first download (`App.jsx:17` → `ManagerRoomPage.jsx:9` → `MatchView`). The note told it to import `matchAudio.js` and `useCommentary.js` directly, and those pulled in `engine.js` and `commentator.js`.
  - I measured it with a test build: 183.8 KB with the engine and voice channel inside, before the fix.
  - Fix: both modules now reach the audio stack through `loader.js`. The same test build drops to 100.8 KB, and the engine and voice channel load in separate chunks only when needed.
  - Until the stack is loaded, `createMatchAudio` returns an object with the same API. It keeps the last frame, the menu and replay state, the unlock request and up to 32 events no older than 1.5 s, then replays them once.
  - `useMatchCommentary` now uses a new `bindMatchCommentary` and does the same with the last HUD state and up to 16 events.
- **`scripts/smoke-audio.mjs` fixes:**
  - The hidden-page step now reports the page and engine state when it fails. It failed once in run 1 and did not happen again in 4 later runs.
  - The forced end of match now places the ball at the centre. In run 3, a bot goal in the last half-second added its own delayed applause, so the "exactly one applause" check counted two.
- **Integration note for wave 2 rewritten:** `…/scratchpad/specs/audio-integration.md`. It covers:
  - §0: which audio modules may be imported from code in the first download.
  - The `createMatchAudio` API, including `cueDelayMs`: 100 ms in the Arena, 150 ms in the Manager.
  - The exact `arenaView.js` edits, with line numbers for `sprint-8`, `lot/render` (events played at render time) and `lot/engine`.
  - The exact `MatchView.jsx` deletions and additions that remove B1 (one match audio, passed to the 3D view, fed by one path at a time). These are given against both `sprint-8` and the W-055 version.
  - The full table mapping each event to its sound, crowd reaction, commentary line with priority, and player bark.
  - Acceptance checks for the integration lot.

**evidence** (2026-10-20, Claude (agent))
- `npm test`: 358/358 at the start, 362/362 after the fixes (about 160 s). `npm run build` succeeded.
- `node --test tests/server-static.test.js tests/server.test.js tests/reload.test.js`: 19/19, including MIME types, 206 / suffix range / 416, If-Range, 304, and a plain-text 404 for a missing `/assets/` file. Saved in `server-tests.txt`.
- **Before/after checks:**
  - Peak: `SMOKE_ONLY="menus,Arena: ONE,peak" … scripts/smoke-audio.mjs` gave FAIL at 0.9875 before the fix (`s4-retry/peak-before/`).
  - First download: `node scratchpad/audio-s4r/check-lazy.mjs scratchpad/audio-s4r/lazy-entry`, results in `lazy-entry-check.txt`.
  - Each new test fails on the old code (checked with `git stash`).
- **Browser test setup:** headless Chrome on port 8794, `PORT=8794 node scripts/test-server.mjs`, `SMOKE_SLOW=2`.
- **Stage 4 smoke** (scratch script, 3-minute match): all 9 checks pass.
  - Server MIME, ranges and 404.
  - Exactly one AudioContext.
  - Queue by priority: MISS, SAVE, POWERUP, then GOAL. Gaps of 2534 and 2584 ms, the tackle line dropped by its lifetime, and the goal cut in after 0 ms.
  - 49 mp3 files fetched with status 200/206 and type audio/mpeg; all 49 decode and none is silent.
  - Goal forced through `window.__llLocal`: score 0-0 → 1-0, GOAL subtitle at priority 100 with `aria-live`, and the goal line spoken 0 ms after the subtitle.
  - Over 25 s of play: 9 lines, never 2 lines less than 2.4 s apart, no overlap. No player bark was spoken in that window; this is consistent with the "few" setting, measured at stage 3 as 3–6 barks per match.
  - Hidden tab, using a real second tab: context suspended and speech volume 0, then running again when visible.
  - Leaving the match: 0 crowd owners, still one context.
  - No console errors.
- **Repo smoke `scripts/smoke-audio.mjs`, final run:** 14/14 OK, including the first-download check, the peak (0.9781), end of match and the Manager.
- **`createMatchAudio` probe on real WebAudio:** 9/9. The object was in its waiting state at creation. Each event fed twice played once (18 events, 18 duplicates). Whistles came as kickoff, halftime, kickoff ×3, end. Levels: play -27.8 dB, goal -22.1 dB, peak -6 dBFS. Replay filter at 3.2 kHz / -3 dB.
- Port 8794 is free; all servers were stopped.
- Files are in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/evidence/audio/s4-retry/`:
  - Results: `smoke-audio.txt`, `smoke-audio-s4r.txt`, `probe-match-s4r.txt`, `probe-hidden-before.txt`, `lazy-entry-check.txt`.
  - Logs: the `npm-test-*` and `build-*` logs, and the two flaky-run logs.
  - 6 JPEGs, all under 131 KB.

**tests**
- `tests/audio-engine.test.js`: +1 test, returning to a hidden tab under strict autoplay rules.
- `tests/audio-resources.test.js`: +1 assertion that oversampling is `"none"`.
- `tests/audio-match.test.js`: +2 tests for the waiting state before the stack loads (replay, queue limit, view destroyed first, load failure, end of match).
- `tests/audio-commentator.test.js`: +1 test for `bindMatchCommentary` (HUD applied before events, names read from the live line-up, queue limit, clean-up).
- Final counts: `npm test` 362/362, build OK.

**cross-lot edits**
- None. Only `src/audio/*`, `tests/*` and `scripts/smoke-audio.mjs` changed. `arenaView.js` and `MatchView.jsx` were not touched.

**open issues / not done**
- The hidden-page failure in run 1 happened once and did not come back in 4 runs; the step now reports details if it does.
- The strict-autoplay fix is proven by a unit test only. No real iOS device was used (pending).
- The listen by ear is still pending (PO): headless Chrome has no audio output.
- The Manager step of the repo smoke still describes the wave-1 façade. The note asks the integration lot to update it.
- The WIP commit `1d17ae0` (review-fix stage) is still on the branch. Its changes were verified here but its stage is not formally closed.

**commit**: branch `lot/audio`, SHA `e2ce155859b1d1319df7c13408ff45f9dbbe5d91`.