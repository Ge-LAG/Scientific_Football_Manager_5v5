**Report: lot integ, stage 4/6 (I7)**

Everything on the I7 list passes on the stage-4 commit. `npm test` passes 663/663, the build is green, and all five smoke scripts pass on port 8792 with `SMOKE_SLOW=2`. The first pass found four failures:
- **Product bug (fixed):** one flaky unit test was a real commentary bug, now fixed in product code.
- **Script timing (fixed in the scripts):** two failures were timing problems in the smoke scripts, not product bugs. I fixed them in the scripts without loosening any assertion.
- **Not explained:** one failure did not come back on any rerun. I could not find its cause.

The work is committed on `lot/integ` as `c5ed910` (not pushed). The test server is stopped and port 8792 is free.

### summary
- **Product fix: commentary queue (`src/audio/commentary.js`).**
  - **Bug:** at Manager ×4, goal calls last up to about 9 s, and a goal call never interrupts another goal call. A second goal, or the half-time or full-time line, queued behind a goal call ran out of time and was dropped. The fan heard no announcement for that goal, or no half-time or final score.
  - **Effect:** this made `tests/audio-manager.test.js` "mi-temps et fin annoncées" fail at random. On 300 seeded matches it failed 14 times before the fix and 0 times after.
  - **Rule:** goal, half-time and full-time lines (`HOLD_PRIO` = 85) no longer age while they wait behind a line they cannot interrupt. They are still dropped once more than `MAX_HOLD_MS` (12 s) past their normal time limit.
  - **Delays:** typical delays are almost unchanged. Before the fix, the 95th-percentile delays were goal 3.75 s, half-time 6.0 s and full-time 5.9 s. After the fix they are goal 3.8 s, half-time 6.85 s and full-time 6.35 s.
  - **Worst case:** a half-time line can now be said up to 16.8 s late, early in the second half. Before, it was not said at all.
- **`scripts/smoke-audio.mjs`, Arena end of match.**
  - **What failed:** the check on the crowd murmur under the end screen.
  - **Cause:** the murmur lasts 12 s of real time after the whistle. The script read it after a wait that `SMOKE_SLOW` doubles (3.5 s became 7 s), and after a screenshot that took several seconds on the loaded machine.
  - **Fix:** it now reads the murmur exactly 3.5 s of real time after the end screen, before the screenshot.
- **`scripts/smoke-input.mjs`, check P1.**
  - **What failed:** P1 compares the aim sent with a neutral stick to the player's facing. It failed with a 2.22 rad gap.
  - **Cause:** the bots scored during the check (the screenshot shows "BUUUT !"). The kickoff reset turned the player between the last input message and the measurement.
  - **Fix:** P1 now measures on a frozen scene, using a new `calm` option in its setup that stuns every other player. The players are released in a `finally` block, and the tolerance stays at 0.05 rad.
- **`scripts/smoke-input.mjs`, check N3: not explained.**
  - **What failed:** "D-pad stuck on the language list", in the first full run only.
  - **Reruns:** it passed 3 times: alone, with the whole nav group, and in the full rerun. I found no cause in `padNav.js`, and the header always has Login and Settings to the right of the list.
  - **Next time:** I made the failure message print the path the focus took, so a repeat will show where it stopped.

### evidence (2026-10-20, Claude (agent))
- **Tests:** `npm test` in the worktree.
  - First run: 661/662. The failure was `audio-manager` "Manager vue 2D : commentaire…" (`logs/npmtest-1.log`).
  - After the fix: **663/663**, 174 s (`logs/npmtest-2.log`).
  - The new test fails without the fix and passes with it.
  - Seed sweep script: `scratchpad/integ-s4/repro-ht.mjs` and `repro-lag.mjs`, 300 seeds.
- **Build:** `npm run build` is green. `index` is 460.97 kB (gzip 148.16 kB), the same as the bundle the smoke scripts used.
- **Server:** `PORT=8792 node scripts/test-server.mjs`, then each script below:

| Script | First run | Final run |
|---|---|---|
| `smoke-browser.mjs` | 8/8, no console errors | (no rerun needed) |
| `smoke-audio.mjs` | 14/15, end-of-match murmur missed | **15/15**, including the Manager step (owners 1, 2 goals and 2 horns, half-time and end whistles) and no console errors |
| `smoke-input.mjs` (all groups) | 2 failures: P1 and N3 | **34/34**, exit 0 |
| `smoke-brand.mjs` | 22/22 | (no rerun needed) |
| `smoke-uat2.mjs` (td002, td003, td006, td007, td008, w033, w037, w038, w039) | 22/22, no console errors | (no rerun needed) |

- **Targeted reruns:** P1 passed 4 of 4 times (the last one with the new frozen scene). N3 passed 3 of 3 times. The end-of-match audio step passed 3 of 3 times with timing probes.
- **Screenshots:** all JPEG and under 200 KB. The `smoke-browser` PNGs were converted.

### tests
- **Changed:** `tests/audio-commentary.test.js` has 1 new test for the waiting rule and its limit.
- **Final counts:** `npm test` 663/663, build green.

### cross-lot edits
- `scripts/smoke-input.mjs` (owned by the controls lot): the `calm` and `release()` helpers, P1 frozen before measuring, and more detailed failure messages for P1 and N3.
- `src/audio/commentary.js` and `scripts/smoke-audio.mjs` are within integ's ownership in wave 2.

### open issues / not done
- **N3:** the cause of the first-run failure is not explained (see summary).
- **Machine load:** another lot's server and Chrome were running on 8793 during these runs. Every first-run failure happened under that load.
- **Late half-time line:** with the new rule, a half-time line can be said shortly after the second half has started (worst case 16.8 s late at ×4). The PO may want to judge this against the old behaviour, which dropped it.

### commit
`lot/integ` at `c5ed910`, not pushed.

Files are in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/`:
- **Evidence** (`evidence/integ/s4/`):
  - `browser/`
  - `audio/`, including `smoke-audio.txt`
  - `input/`
  - `brand/`, including `smoke-brand.json`
  - `uat2/`, including `resultats.txt`
  - `logs/`
- **Seed sweep scripts** (`integ-s4/`):
  - `repro-ht.mjs`
  - `repro-lag.mjs`