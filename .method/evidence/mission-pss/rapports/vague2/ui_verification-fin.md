**Stage 3/6 (lot ui): A12 verification is done and committed as `9b3c3e5` on `lot/ui`. On the final build, `npm test` passes 876/876, `npm run build` is green, and every smoke run requested passed.**

To answer the relayed question: no, the lot was not finished yet. This stage was the verification of every screen. Review, fixes and the merge are still to come.

## summary
**A12 evidence.** New script `scripts/smoke-screens.mjs`, which runs in headless Chrome.
- **Screens covered:**
  - home, Tactics Lab hub, draft, line-up, match 2D and 3D, report;
  - Arena hub, lobby, HUD (plus phone landscape 844×390 and phone portrait), end screen;
  - roster, player sheet, power-ups, club, locker room, leaderboard, profile (on a test account it creates), account, settings, help;
  - the three legal pages.
- **Sizes and languages:**
  - French at 1440×900, 1280×720, 768×1024 and 390×844.
  - English at 1280 and 390, for 10 static pages plus the Manager and Arena flows.
  - 768 and 390 are emulated as touch devices.
- **Checks on every capture:**
  - no horizontal overflow (elements clipped inside a scrolling container are allowed);
  - text contrast at least 4.5:1 (3:1 for large text);
  - digits in titles drawn normally;
  - on touch screens, no HUD elements overlapping.
- It also captures the bottom of long pages.

**Fixes made after looking at the captures:**
- **Circled digits in titles.** "LES ⓵⓺", and the profile pseudo shown as "A①②D…". The body text style switched on a font setting (`ss03`) that the title font Unbounded draws as circled digits. That setting is removed; only Inter's `cv11` remains.
- **Profile:** the pseudo keeps its original case. Stats show in 3 columns on phones.
- **Locked achievements** were at 2:1 contrast. They are now readable, with a dashed border and a lock icon read out as "À débloquer" / "Locked". Completed daily challenges were at 3.99:1; they are now struck through in grey with a green counter.
- **Purple text** was at 4.26–4.41:1. `--violet` is now `#a07cff`. Power-up button text in the match is lightened (it was 3.92:1).
- **Header and phone tab bar** are more opaque, so scrolled content no longer shows through. On the player sheet, the stats card stays in place while you scroll instead of stretching to the height of the next column.
- **Phone layout:**
  - Score bar: crest above the name, name on up to 2 lines (instead of "Labo Alp…").
  - Daily-challenge recap: text wraps onto its own line.
  - Draft: the scientists to pick come first.
  - Line-up and report: extra space before "Remplaçants", and the two rating columns are further apart.
- **3D camera bar:** one scrollable row on phones. Labels are hidden when the 3D view is narrower than 820 px (CSS container query), which fixes the second row covering the view at 768.
- **Touch HUD:**
  - In phone portrait, the scoreboard ran under the camera button and the team bar covered the endurance block. Now the menu is on the left, the camera on the right with the score between them, and the team bar is hidden.
  - The "Tournez votre appareil" prompt now shows only on phones (portrait and under 700 px wide), not on a tablet in portrait.
- **Small fixes:**
  - Emoji replaced by icons: match view switch, commentary label, "Tester".
  - Help: the camera row no longer shows a fake "—" key.
  - Empty leaderboard: trophy plus a button to the mode.
  - Accents on card names (É) were cut off; fixed.
- **Home page at rest.** `smoke-brand` was failing: 22 layouts in 3 s after the intro. The decorative loops (button glow, poster art) now play 2 cycles, then again only on hover or focus.
- **Page transition (U10).** The page took 437 ms to appear under software rendering. The transition timeout is now 100 ms instead of 150 ms, and the page appears in 150–262 ms.
- **Smoke scripts:**
  - `smoke-legal` now fails on any third-party resource, Google Fonts included.
  - `smoke-uat2` W-033 online waits for the ☰ button and leaves the online room if it fails. Before, a failure there made 6 later steps fail too.
  - `ci-local` accepts `--smoke ui,screens` on request; the quick/full presets are unchanged.

## evidence (2026-10-27, Claude (agent)), test server on port 8793, `SMOKE_SLOW=2`
| Run | Result |
|---|---|
| `npm test` | 876/876 |
| `npm run build` | green |
| `smoke-screens.mjs` | 236 captures, largest 167 KB; 145/145 checks; 12,615 texts measured, 0 below the threshold; 0 console errors |
| `smoke-browser` | 8/8 |
| `smoke-input nav,touch,hud,settings` | N1–N3, D1, D2, M12, P12 all pass |
| `smoke-brand` | all OK (at rest: 0.2 % busy, 0 layouts) |
| `smoke-legal` | 8/8, strict third-party check |
| `smoke-uat2` (td003, td006, td007, td008, w033, w037, w038, w039) | 19/19 |
| `smoke-ui` (all steps) | 86/86, U10 at 262 ms |

The `smoke-ui` run was done just before the last two CSS-only changes (finished-challenge style, accent fix on card names). `smoke-screens` and `smoke-brand` were re-run after them.

Evidence is in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/evidence/ui/a12/`:
- `screens/` holds the captures and `a12-results.json`; the log is `screens.log`.
- `final-smokes/` holds the browser, input, legal, brand and ui runs.
- `final-smokes2/` holds the final `npm test`, brand and uat2 runs.

## tests
- **New** `tests/ui-a12-polish.test.js` (5 tests): achievement tile, empty leaderboard, help camera row, view labels without emoji, ci-local smoke options.
- **Changed** `tests/ui-touch.test.js`: media queries are now evaluated against a simulated window; covers phone, tablet and landscape.
- **Changed** `tests/ui-nav.test.js`: timeout now 100 ms.

## cross-lot edits
- `src/audio/AudioSettingsCard.jsx`: two emoji replaced by icons.
- `scripts/smoke-legal.mjs`, `scripts/smoke-uat2.mjs`, `scripts/ci-local.mjs` (platform/shared scripts).
- `server/index.js`: one comment only.
- `src/pages/manager/MatchView.jsx`: view switch icons and power-up text colour.
- `src/pages/arena/TouchControls.jsx`: rotate prompt condition.

## open issues / not done
- **Arena lobby on a phone:** the 10 team slots and the kick-off button come before the scientist picker. Left as is; possible follow-up.
- **"LAB LEAGUE" on the 3D stadium boards:** the brand swap belongs to `lot/integ`, which is not merged into `lot/ui`.
- **Odd report numbers in the Manager captures** (up to 50 shots, xG 12): they come from the script switching a Long match to ×4 mid-game. Not a UI issue; not investigated.
- **Not re-run this stage:** `smoke-input` pad and mouse groups (they passed at stage 2 and nothing they cover changed), `smoke-online`, `smoke-audio` (its server ETag step is still open, outside this lot).
- **Pre-existing slow tests:** two tests in `tests/server.test.js` (platform lot) wait about 31 s each, against the "no wait > 5 s" rule.
- **Real devices not checked:** no real GPU, phone or tablet.
- **Evidence cleanup:**
  - The smoke-browser PNG captures were deleted to respect the JPEG < 200 KB rule; their logs are kept.
  - A leftover headless Chrome from `smoke-input` was killed.
  - Deleting my temporary Chrome profiles in %TEMP% was refused by the permission check, so they are still there.
- **Remaining lot stages:** review, fixes, merge.

## commit
`lot/ui` @ `9b3c3e5a629558654821dcdc88a91753510fd69f`, not pushed. The worktree is clean and the test server is stopped.