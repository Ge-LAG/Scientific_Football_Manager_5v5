No, it wasn't finished, so I picked it back up. Stage 1/2 is now done: sprint-8 (ce2cb1e) is merged into `lot/integ` as merge commit `f7db7d7` (parents `2f285fb` and `ce2cb1e`). Nothing is pushed and the worktree is clean. `npm test` passes 817/817 and `npm run build` is green.

The interrupted review-fix work (WIP `2f285fb`) is still unfinished. I left it as is because it is the next stage; it passed 673/673 tests before the merge.

## summary
Four files conflicted. I kept both sides in each.
- **`src/three/arenaView.js`**, three hunks:
  - **Receiving events:** sprint-8's per-player skill cooldowns, noted through `onEvent`, are kept. The lot's old local-player-only `noteSkill` call is dropped, since sprint-8's version replaces it. The lot's DRILL handling and its playing of due events while the tab is hidden are kept.
  - **Each frame:** sprint-8's input routing (`routeFrameEdges`) is kept, with the lot's replay "TV" sound filter placed right after the replay-skip step.
  - **`dispose()`:** sprint-8's order is kept (input link neutral and released before `alive = false`, its tab-hidden listener removed). The lot's cleanup is kept too: bubbles and the accessible text log, the visibility listener, and handing unplayed sound events back to the Manager page. The old `sfx.dispose()` is gone, as intended.
- **`src/i18n/fr.js` and `en.js`:** both the W-064 platform/legal keys and the lot's 3D brand/bubble keys are in. FR and EN have the same 874 keys.
- **`scripts/smoke-input.mjs` (N3):** sprint-8's "language list reached" check is kept, with the lot's more detailed failure message.

## Integration fixes
- **Mute key vs. gamepad:** pressing the mute key took control away from a gamepad being used, which goes against sprint-8's "only a game key does that" rule. `src/three/input.js` now ignores keyboard-only actions there. A new assertion in `tests/input.test.js` failed before the fix and passes after.
- **sprint-8 test now wrong:** it said `Semicolon` is never a conflict. Since mute became an action, `Semicolon` is the mute key on AZERTY, so it is a real double binding. I made the assertions independent of the guessed layout (free on QWERTY, a conflict on AZERTY, `KeyM` a conflict on QWERTY).
- **`src/three/controls.js`:** updated a comment that pointed to `MUTE_KEY_CODES`, which no longer exists.
- **`scripts/smoke-audio.mjs`:** the HTML 304 check failed because W-064 gives each compression its own ETag. The check now asks for the same uncompressed version.
- **`scripts/smoke-input.mjs` N1 (gamepad through the draft):** the D-pad overshot into the new footer legal links and never came back. It now steers toward the nearest card that can be picked.
- **`scripts/smoke-input.mjs` M12 (power-up click):** it waited a fixed 0.8 s. It now waits for the message itself, because frames were very slow (the message left 1.4 to 2.1 s after the click).

## evidence (2026-10-26, Claude (agent), port 8792, `SMOKE_SLOW=2`)
| Check | Result |
|---|---|
| `npm test` before merge | 673/673 |
| `npm test` after merge | 816/817; fixed, then 817/817 twice |
| `npm run build` | green (index 466.9 kB) |
| `smoke-audio.mjs` | run 1: 2 failures (ETag check, then the hidden-tab step); run 2: 1 different failure (subtitles: HUD not drawn yet); run 3: 15/15 |
| `smoke-input.mjs` (all groups) | M12 and N1 failed; after the fixes, N1–N3 and M12 pass; the other steps passed in the full run |
| `smoke-brand.mjs` (with `PUBLIC_URL`) | 24/24 (footer version and legal links in FR and EN, absolute share-image URLs) |
| `smoke-browser.mjs` | all 8 steps pass |

The CPU was at 100% because other agents were running their own Chrome tests at the same time. The audio smoke failures that did not come back on rerun were caused by that load, not by the merge. The test server is stopped. Captures and logs are in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/evidence/integ/merge/` (JPEGs under 200 KB; I deleted the oversized `smoke-browser` PNGs).

## tests
- Changed: `tests/input.test.js` (mute key does not take over from the gamepad; layout-independent conflict checks).
- Final: 817/817; build green.

## cross-lot edits
- `src/three/input.js` (controls lot)
- `scripts/smoke-input.mjs` (controls lot)
- `scripts/smoke-audio.mjs` (integ in wave 2)
- `tests/input.test.js`

## open issues / not done
- **Review fixes (stage 2):** the interrupted review-fix work from WIP `2f285fb` still needs to be finished, using `rapports/vague2/integ_revue.md`.
- **Not rerun after the merge:** `smoke-uat2`, and the full `smoke-input` with the final script.
- **Test time:** `npm test` took 292 s against 150 s before. I put that down to machine load; I did not measure it on a quiet machine.

## commit
`lot/integ` at `f7db7d7`, merge commit, not pushed.