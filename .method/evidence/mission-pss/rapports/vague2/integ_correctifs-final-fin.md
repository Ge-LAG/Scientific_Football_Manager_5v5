**Final report: lot integ, stage 2/2 (review fixes and whole-lot report)**

The lot is finished: I1 to I7 are all done and every finding from the independent review is fixed. All 11 fixes were already in the interrupted WIP commit `2f285fb`. I re-read it on top of the sprint-8 merge (`f7db7d7`) and found nothing to redo or reject, so this stage changed no code. I re-ran every check on 2026-10-26 and committed an empty marker commit, `3bed989`, which records that the WIP is finished and verified. `npm test` passes 817/817 and the build is green. All five I7 smokes passed on the first run on port 8792 with `SMOKE_SLOW=2`. The browser checks for the review fixes and the render budgets are also green. Nothing is pushed.

### Review findings (`rapports/vague2/integ_revue.md`): all fixed, none rejected
| # | Finding | Fix (in `2f285fb`) | Proof, 2026-10-26 on the final build |
|---|---|---|---|
| M1 | Switching the Manager from 3D to 2D drops events the view has not played yet, including the goal horn | On `dispose()`, a view that does not own the audio hands its unplayed events back to the match audio (`handoffEvents` in `matchAudio.js`). As a safety net, the page plays any event the view still has not played 600 ms after receipt (`createAudioBackstop` in `managerFeed.js`). Duplicates are dropped by `id:type`. | `toggle3`: 2 forced goals, each followed by an immediate switch to 2D → 2 horns (before the fix: 0). `toggle`: four 2D/3D switches → 4 goals, 4 horns, one audio owner, one AudioContext. A unit test (`audio-manager`) shows that without these fixes a horn is lost. |
| M2 | Remapping any action fixes the mute shortcut to one physical key | `keysWith` no longer saves `mute` unless mute itself was remapped. `muteRemapped` treats a saved mute equal to the layout's default key as not remapped. Both in `controls.js`, used by `hotkey.js` and `ControlsPanel.jsx`. | `verify-s6` D4: AZERTY chosen, QWERTY keyboard, Shoot remapped to G → `mute` not saved, and the M key mutes on both QWERTY and AZERTY. New I6 test in `audio-settings`. |
| L1 | A burst of stored sounds plays when the tab becomes visible again | A late event is only heard if the page stayed visible for its whole delay (`visibleFor`). While the tab is hidden, due events are played as they arrive, so nothing piles up. | Unit test on the review's 12-event scenario: no GOAL or FOUL sound on return. |
| L2 | The horn waits for the 3D view's first frame (up to 7.9 s) | The page feeds the events itself until the view is drawing frames (`audioLive`, `pageAudioFeed`). | `toggle2`: horn 17 ms after the goal while the 3D view was starting (subtitle 270 ms after). Second round: horn 656 ms after the subtitle (before the fix: 7.9 s). |
| L3 | The training free kick no longer whistles | `FREEKICK` whistles unless a `FOUL` happened in the same simulation step (`foulAt`). | `verify-s6` D2: replaying the free kick from the menu gives 0 fouls and 1 foul whistle. Test with a real `ArenaRoom` drill. |
| L4 | The half-time line can be spoken up to 17 s late, during the second half | `expire(kind, at)`: a half-time line still waiting is dropped 1.5 s after the second-half kickoff (`HALFTIME_GRACE_MS`). | Tests in `audio-commentary` and `audio-commentator`. |
| L5 | The FR text pointed to "Réglages › Commandes" | Now "Réglages › Contrôles". | FR/EN parity: 874/874 keys. |
| L6 | Drill buttons usable only with the mouse | Drills added to the in-match menu (Escape / Start), reachable with keyboard and gamepad (`drillMenu` in `training.js`, `ArenaGame.jsx`). The menu card scrolls when space is short. | `verify-s6` D1 (keyboard: Escape, Tab, Enter → `DRILL`) and D3 (gamepad: Start, D-pad, A → defend drill) both OK. |
| L7 | Merge risk with lot/ui | No code change; merge hints below, from a trial merge. | `git merge-tree` against lot/ui (`d859526`) |
| L8 | Dead code: `speak()`, `sayLegacy`, `isGoalLine` | `src/audio/voice.js`, `sayLegacy` and `isGoalLine` deleted, tests updated. | `grep`: no references left in src, scripts or shared. |
| L9 | Test gaps | Page/3D routing extracted into pure functions and tested over a whole simulated match (switches, 3D start-up, frozen rendering). New full-match bandwidth test: raw events are under 3 % of 2D traffic, and a 2D message is under 0.8× the size of a 3D one. | `npm test` |

### Status per criterion (whole lot)
| Criterion | Status | Where | Notes |
|---|---|---|---|
| I1 One audio owner per match | done | `6538d00` + `2f285fb` | One `createMatchAudio` per match, shared by the Manager 2D and 3D views (`owners === 1`). Raw events are always sent so the 2D view has sound. `createSfx` and `sfx.js` deleted. Manager commentary and subtitles, report jingle. |
| I2 Player voices in 3D | done | `0503780` | Speech bubbles (one draw call), screen-reader text log (FR/EN), lip-sync from word boundaries, Manager 2D bubble. Lip-sync with real system voices not checked (left to the PO). |
| I3 Brand in 3D | done | `0503780` | LED ribbon, jumbotron idle screen, centre-circle logo, Manager 2D watermark. Render budgets re-run today: all green. |
| I4 W-050 drills | done | `f8afac9` + `2f285fb` | Dribble, space, wall and defend drills; training only; phase check (B4). Now also reachable from the in-match menu with keyboard or gamepad. `sim.js`, AI and tactics untouched, so no recalibration. |
| I5 Manager 3D end to end | done | `f8afac9` | Real snapshots, `ts` replay scaling at ×1/×2/×4, skill moves, bench and substitutions, pause, report screen. The Manager pause check left pending in stage 3 is now done (`pause-mgr`, below). |
| I6 Mute as a bindable action | done | `6538d00` + `2f285fb` + `f7db7d7` | Default `KeyM`, adapted to the keyboard layout; shown in Help and in the controls table. Remap fix (M2). Since the merge, the mute key no longer takes control away from a gamepad in use. |
| I7 All smokes, tests and build | done | today | See evidence. |

### Evidence (2026-10-26, Claude (agent), worktree `C:/Users/gllme/0-DEV/pss-wt/integ`)
| Command | Result |
|---|---|
| `npm test` | 817/817, 0 failures, 203 s |
| `npm run build` | green, `index` 466.91 kB (gzip 150.85 kB) |
| `PORT=8792 PUBLIC_URL=http://localhost:8792 node scripts/test-server.mjs` (background) | started for the checks below, stopped afterwards; port 8792 is free |
| `SMOKE_SLOW=2 node scripts/smoke-browser.mjs http://localhost:8792 <ev>/browser` | 8/8 |
| `SMOKE_SLOW=2 node scripts/smoke-audio.mjs http://localhost:8792 <ev>/audio dist` | 15/15, no console errors; Manager step: 1 owner, one horn per goal |
| `SMOKE_SLOW=2 node scripts/smoke-input.mjs http://localhost:8792 <ev>/input all` | 34/34 steps, exit 0 (includes P7, M7, M12 and N1–N3) |
| `SMOKE_SLOW=2 PUBLIC_URL=http://localhost:8792 node scripts/smoke-brand.mjs http://localhost:8792 <ev>/brand` | 24/24 |
| `SMOKE_SLOW=2 node scripts/smoke-uat2.mjs http://localhost:8792 <ev>/uat2 td002,td003,td006,td007,td008,w033,w037,w038,w039` | 22/22, exit 0 |
| `SMOKE_SLOW=2 node scripts/render-budget.mjs http://localhost:8792 <ev>/budget low,medium,high arena,manager` | exit 0, all in budget. Highest values: low 65 calls / 125.7k triangles (budget 90 / 150k); medium 98 / 230.6k (110 / 250k); high 107 / 413.2k (130 / 450k) |
| Review re-checks (`integ-s6/toggle.mjs`, `toggle2.mjs`, `toggle3.mjs`, `verify-s6.mjs`, new `integ-s6b/pause-mgr.mjs`) | all exit 0, no console errors. `pause-mgr`: in 2D and in 3D, pausing muffles the sound and freezes the simulation (and the 3D render clock); resuming restores both, with one audio owner |

All captures are JPEG under 200 KB; the `smoke-browser` PNGs were converted.

### Tests
- **New over the lot:**
  - `tests/integ-voices3d.test.js` (8)
  - `tests/integ-brand3d.test.js` (8)
  - `tests/integ-manager3d.test.js` (4)
  - `tests/training-drills.test.js` (11)
  - helper `tests/match-feed.js`
- **Changed:** `audio-manager`, `audio-match`, `audio-commentary`, `audio-commentator`, `audio-settings`, `audio-engine`, `audio-music`, `audio-resources`, `audio-samples`, `controls`, `i18n`, `input`, `manager-room`, `manager-view`.
- **Final:** 817/817, build green.

### Cross-lot edits
- **ui lot:** `src/ui/ControlsPanel.jsx`, `src/pages/Help.jsx`, `src/i18n/fr.js` and `en.js`, the in-match menu card in `src/pages/arena/ArenaGame.jsx`.
- **render lot:** `src/three/visual/avatar.js`, `visual/avatar/anim.js`, `render/avatarState.js`, `render/matchMoments.js`, `src/three/managerAdapter.js`.
- **controls lot:** `scripts/smoke-input.mjs`, `src/three/input.js`, `tests/input.test.js`.
- **engine lot:** `shared/rooms/managerRoom.js`, `tests/manager-room.test.js`.
- **Other:** `README.md`.

### Merge hints for lot/ui
A trial merge (`git merge-tree --write-tree 3bed989 lot/ui`, lot/ui at `d859526`, which is still in progress) conflicts in 6 files. All are "keep both sides":
- **`src/three/arenaView.js` (2 hunks):**
  - Imports: keep both sides' names (`goalReplay` from lot/integ; `createTeamPatternMarkers`, `REPLAY`, `replayPlan` from lot/ui), then drop any that are no longer used.
  - Declarations: keep the bubble, text-log and `bubbleLog` lines and the ui lot's `let patterns`.
- **`src/pages/arena/ArenaGame.jsx` (1 hunk):** take the ui lot's restyled menu card. Then put the drill group (`drillMenu(mod)` buttons with `data-drill`) back after "Reprendre", plus `maxHeight` / `overflowY` on the card.
- **`src/ui/ControlsPanel.jsx` (2 hunks):** take the ui lot's layout, then add back:
  - the `KEY_ONLY_ACTIONS` and `keysWith` imports;
  - "—" in the mouse and gamepad columns for mute;
  - `mute: "volume"` in the ui lot's `ACTION_ICONS` (that icon exists in its `icons.jsx`).
- **`src/i18n/fr.js` and `en.js` (2 hunks each):** keep both key sets.
- **`scripts/smoke-input.mjs` (1 hunk, N1):** both lots fixed the same footer-link problem; keep lot/integ's nearest-enabled-card version.
- **After the merge:** run `npm test` (i18n parity included), smoke-audio (Manager step) and smoke-input N1–N3.

### Open issues
- **Things only the PO can check:**
  - lip-sync with real system voices;
  - a real gamepad on the drill menu. In the headless run, one D-pad tap moved the focus two steps because slow frames trigger the 0.38 s auto-repeat. The focus was then brought back, and the unit test on measured positions passes.
  - The half-time rule needs PO approval. It now drops the half-time line if it has not started 1.5 s after the second-half kickoff.
- **Small known behaviour:**
  - In Manager 3D, the horn can come up to about 0.6 s after the commentary (the safety-net delay).
  - At ×4, the replay animation runs about 12 % slow in the last 0.2 s or less before a goal.
  - The crowd tifo centre is still plain white (outside I3).
  - A key table saved by the old, never-shipped lot code still fixes the mute key to one physical position if the layout changes later.
- **Machine:** while I ran the render budget, another agent started its own headless `smoke-input` Chrome (profile `ll-input-1793056596145`, started 00:16). It is not mine, so I left it alone.

### Commit
Branch `lot/integ`, final commit `3bed98939050a691119693c2f4ec4905e75196b4` (empty marker commit; its parents are merge `f7db7d7` → WIP `2f285fb`). Worktree clean, not pushed.

Files are in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/`:
- **Captures and logs:** `evidence/integ/final/` (`browser`, `audio`, `input`, `brand`, `uat2`, `budget`, `review`, `logs`)
- **Test and build logs, pause check script:** `integ-s6b/` (`npmtest-1.log`, `build.log`, `server.log`, `pause-mgr.mjs`)