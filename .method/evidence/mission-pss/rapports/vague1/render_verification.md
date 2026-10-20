**summary**

Stage 4 is finished and committed on `lot/render` as `229e558`. Unit tests, the build, both smoke scripts and the budget script all pass, with one caveat: TD-004 at high failed once while I was running another browser check at the same time, then passed when run alone. Frame time at low is +9.1 % against the base `3a7ff54`, under the 15 % limit. The checks found two real bugs, now fixed:

- **Black frames when quality or window size changes (regression from stage 2, B10).**
  - Stage 2 moved `qm.sample()` after `pipeline.render()`. So when adaptive quality changes level or scale, the canvas is resized right after it is drawn, which clears it. The browser then shows a black frame until the next render, which takes hundreds of milliseconds on SwiftShader.
  - Window resizes (ResizeObserver) did the same thing; that part was already true on the base.
  - The smoke run showed this as an all-black Arena capture (`16-arene-course`), and the stage-2 run had one too (`15-arene-jeu`).
  - Fix: a new `createFrameDeferred` in `src/three/render/quality.js` holds the quality or size change until the start of the next frame, just before its render. If several changes arrive between frames, only the last one is applied.
- **Manager 3D view shrinks to 60–85 % of its panel (already present on the base).**
  - The CSS rule `.mv-pitch canvas { width: auto }` sizes the canvas by its internal resolution, so when adaptive quality lowers the resolution, the 3D view gets smaller inside its panel.
  - Fix: `arenaView.js` now sets the canvas to `display:block; width:100%; height:100%`. Only the internal resolution changes; the displayed size stays the full panel.

No other failures were found: all tiers are within budget, there were no console errors, and FR/EN parity and D-001 are unchanged.

**evidence** (2026-10-20, author "Claude (agent)"; server `PORT=8793 node scripts/test-server.mjs`; SwiftShader; reference build of `3a7ff54` at `/base/`, pre-fix `af6ceff` build at `/head/`)

- **Unit tests and build:**
  - `npm test`: 265/265 before the fix (129.5 s), 266/266 after (125.7 s).
  - `npm run build`: green both times.
- **`SMOKE_SLOW=2 node scripts/smoke-browser.mjs http://localhost:8793 …`:** all 7 steps pass, before and after the fix.
  - Arena after the fix: arrow up moves the player x −1.6 → 6.5, player switch 4 → 3, 4 frames/s, no console errors.
  - Manager 3D canvas: 691×432 shown at 691×432 before the fix; after the fix the same 691×432 resolution fills the full 960×600 panel.
  - JPEG copies of the before/after captures are in `s4/smoke-*.jpg`.
- **`SMOKE_SLOW=2 node scripts/smoke-uat2.mjs http://localhost:8793 <ev>/s4/uat2-td004 td004`:**
  - low passes (176 s, 51 draw calls); medium passes (359 s, 76 calls).
  - high failed in that run: at 1366×768, far camera, corner position, the camera stayed exactly on the previous position's target. I was running another browser check at the same time.
  - Re-run alone (copy with a tier filter and diagnostics, `TD_LEVELS=high`): passes in 375 s, 91 calls.
  - Probable cause, not confirmed: the 3-minute-half match clock (about 360 s of play) runs out when the machine is loaded, which freezes the snapshots.
- **In-page black-frame detector** (`node <scratch>/render-s4/blankcheck.mjs http://localhost:8793 head,new,base <ev>/s4/blankcheck arena,manager 70`). It counts canvas resizes that are not followed by a render before the browser shows the frame. Each run: high with adaptive quality, then 2 window resizes.

  | Build | Black frames | Manager canvas fill (min) |
  |---|---|---|
  | `af6ceff` (before fix) | 6 of 6 (4 adaptive steps high→medium→low→0.85→0.72, plus 2 resizes) | 0.60 |
  | fixed | 0 (16 resize calls, same quality steps) | 1.00 (874×420 panel, 629×302 at scale 0.72) |
  | base `3a7ff54` | 2 (the 2 window resizes only) | 0.60 |

- **Budgets** (`SMOKE_SLOW=2 BUDGET_BASE=base BUDGET_AB_ROUNDS=4 node scripts/render-budget.mjs http://localhost:8793 <ev>/s4/budget low,medium,high,ultra arena,manager`): exit 0, maximum over 3 cameras, 24 captures.

  | Tier | Arena calls / triangles | Manager calls / triangles | Budget |
  |---|---|---|---|
  | low | 67 / 123.2k | 64 / 125.3k | 90 / 150k |
  | medium | 97 / 229k | 97 / 229.8k | 110 / 250k |
  | high | 102 / 392.3k | 112 / 419.7k | 130 / 450k |
  | ultra (indicative only) | 166 / 874.7k | 155 / 873.9k | 150 / 550k |

  - Frame rate and CPU time per frame (frames/s, ms):

    | Tier | Arena | Manager |
    |---|---|---|
    | low | 1.32, 4226 | 2.15, 2654 |
    | medium | 0.48, 8902 | 0.99, 4775 |
    | high | 0.49, 11738 | 0.81, 5576 |
    | ultra | 0.16, 22858 | 0.65, 8475 |

  - **Comparison at low against `3a7ff54`** (interleaved, 8 samples each): 3581.2 vs 3283.4 ms CPU per frame, **+9.1 %** (limit 15 %). Draw calls 50–59 vs 65–68 for the base. Earlier stages measured +4.3, +5.5 and +7.7 %; base samples alone vary from 2892 to 3427 ms.
- **Crowd captures** (`VIEWS=kickoffTifoHome,goalHomeScarves,awayDismay,olaWide,jumbotron,dugouts node scripts/render-views.mjs http://localhost:8793 <tier> <ev>/s4/views-<tier>`): low, medium and high, 6 captures each, no errors. Shader programs 42 / 53 / 56; environment map off / on / on. The tifo, scarves and ola are visible.
- **Live goal per tier** (`node <scratch>/render-s4/goalshots.mjs http://localhost:8793 low,medium,high <ev>/s4/goal`): I forced a goal in a real match.
  - low and high: captures of the live celebration, the replay and after the replay (LED "BUT ! / GOAL !", tifo cards, scarves, ola started).
  - medium: the goal fired 1.47 s late under SwiftShader, so the replay was skipped (known stage-2 behaviour). The stadium still celebrates.
  - No console errors.
- All 106 JPEGs under `<ev>/s4/` are under 195 KB.

**tests**
- Changed: `tests/render-quality.test.js` gets a new behaviour test. With the old order, every quality change leaves the canvas cleared when the frame is shown (5 changes, 5 blank frames). With the new order there are none; the same changes are applied in the same order, and only the last request is applied.
- `npm test`: 266/266. `npm run build`: green. `tests/uat2-fixes.test.js` (D-001) and `tests/i18n.test.js`: green.

**cross-lot edits**
- None. The changes are in `src/three/arenaView.js` (render-owned): the import line, the canvas style after creation, quality-manager setup, the start of `frame()` and the ResizeObserver line. Expect possible small merge conflicts with the controls and engine hunks in the same file.

**open issues / not done**
- **Stray empty folders at `C:\c\Users\…\render-s4\`.** A `vite --outDir` path mix-up under Git Bash created them at 11:47. I moved the files into the scratchpad; the permission system blocked deleting the now-empty tree. It contains 0 files and can be deleted by hand.
- **Leftover build copies:** `dist/head` and `dist/base` remain in the worktree's ignored `dist/` folder. They are only for comparison.
- **TD-004 fragility:** under machine load the 3-minute match can run out before the last position. The cause is probable, not confirmed. `smoke-uat2.mjs` is not owned by this lot, so I did not change it.
- **Frame-time trend at low:** +9.1 % now, up from +4.3 % after stage 1. The measurement is noisy (about ±5 %). Real-GPU frame times are still not measured.
- **Celebration animations not re-checked:** my goal script did not happen to sample the celebration states; stage-2 evidence covers them.
- **Manager 3D view is on the base engine adapter:** W-055 is not merged into this lot, so the Manager captures show the base match logic in the new stadium.
- **Other open items:**
  - Ultra stays above its indicative target.
  - Two proposals are still waiting for a PO decision: the near-camera crowd fade (D-001) and the replay window.
- The comparison and capture scripts are not committed; they are in `<scratch>/render-s4/`.

**commit**
- Branch `lot/render`: `229e558`, on top of `af6ceff`, `08ea5de`, `3665d9d`, `28e8b26` and `e19cf02`. Not pushed. The test server on port 8793 is stopped.

Files (`<ev>` = `C:\Users\gllme\AppData\Local\Temp\claude\C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5\79df28bc-74e5-4b3d-aa3c-108d2c545f62\scratchpad\evidence\render`, `<scratch>` = its `scratchpad` folder):
- C:\Users\gllme\0-DEV\pss-wt\render\src\three\render\quality.js
- C:\Users\gllme\0-DEV\pss-wt\render\src\three\arenaView.js
- C:\Users\gllme\0-DEV\pss-wt\render\tests\render-quality.test.js
- `<ev>\s4\budget\render-budget.json`, `<ev>\s4\budget.log`
- `<ev>\s4\blankcheck\blankcheck.json`, `<ev>\s4\blankcheck.log`
- `<ev>\s4\uat2-td004.log`, `<ev>\s4\uat2-td004-high.log`
- `<ev>\s4\smoke-browser.log`, `<ev>\s4\smoke-browser-fixed.log`
- `<ev>\s4\views-low\`, `<ev>\s4\views-medium\`, `<ev>\s4\views-high\`
- `<ev>\s4\goal\goalshots.json`
- `<scratch>\render-npmtest-s4.log`, `<scratch>\render-npmtest-s4b.log`
- `<scratch>\render-s4\blankcheck.mjs`, `<scratch>\render-s4\goalshots.mjs`, `<scratch>\render-s4\uat2-diag.mjs`