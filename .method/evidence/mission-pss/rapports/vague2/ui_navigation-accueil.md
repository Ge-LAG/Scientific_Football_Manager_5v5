**Stage 2/7 report: lot `ui` (W-062 A3, A4 and A6, plus W-049 A1)**

Stage 2 is done and committed as `83c329c` on `lot/ui`. A3, A4 and A6 are in, along with the daily-challenge "Go" buttons (W-049 A1). `npm test` passes 668 of 668 (644 before, plus 24 new) and `npm run build` is green. Every browser check I ran passed, including pad navigation N1–N3; smoke-online and smoke-audio were not run this stage.

## summary

**A3 – Header and navigation**
- **Real links:** the logo, the 9 pages, the account button and the settings button are now `<a href="#/…">`. A skip link was added, and `<main id="main">` can take focus.
- **Width tiers:** a pure model in `src/ui/nav.js` decides which pages show in the bar, and `styles.css` uses the same breakpoints:

| Width | What shows |
|---|---|
| ≥ 1251 px | all 9 pages, no "Plus" menu |
| 1000–1250 px | 5 pages + "Plus" |
| 681–999 px | 3 pages + "Plus" |
| ≤ 680 px | bottom tab bar (Home, Labo, Arène, Scientifiques, Plus) |

- **"Plus" menu (681–1250 px):** a disclosure button with `aria-controls`. Escape closes it and returns focus; a click outside or a page change also closes it.
- **Phone "Plus" sheet:** a modal dialog anchored at the bottom with the other pages, settings, account and FR/EN.
- **Header right side:** at ≤ 680 px it shows icons only and the language select moves to the sheet, so nothing is cut at 360 px.
- **Tab bar in matches:** it is hidden on `/manager/play` and `/arena/play`, so the pitch keeps the full height.
- **Page transitions (`src/ui/router.js`):**
  - The View Transitions API runs between pages. It is off with reduced effects, inside a game room, and between tabs of the same page.
  - **Departure from the plan:** I added a 150 ms guard. In headless Chrome the old-page capture took about 1.7 s, which held back navigation. If the capture is not done in 150 ms, the page shows at once and the transition is dropped.
  - Scroll position is kept within the same page (locker room tabs, player detail), which fixes A7 item 11.
- **Other:** card grids enter in a staggered cascade (`.stagger`), and `html.reduced-fx` from stage 1 covers all the new animations.

**A4 – Home**
- **Hero:** animated logo, a backdrop and **one** primary button, "Jouer maintenant", plus "Choisir un mode".
  - "Jouer maintenant" relaunches the last mode played (stored in `ll.lastMode`, Arena by default) as an instant match. A note under the button says which mode it will launch.
- **Status strip:**
  - Grade, level badge and XP bar, or the account pitch for guests.
  - Daily challenges with a "Go" button (W-049 A1). It picks the right mode and pre-selects the bot level, the strategy, or a scientist from the required domain. A completed challenge has no button.
  - "Continuer": match in progress, next league matchday, or a guided training module.
- **Mode posters:** original SVG art (a tactics board and a night stadium). Each has three actions:
  - "Contre des bots", one click to kick-off.
  - "En ligne rapide", disabled until the server has answered (part of A7 item 8).
  - "Plus d'options", a link to the hub.
- **Roster carousel:** 16 links to the player pages, with scroll-snap and previous/next buttons linked to the list.
- **Scientist of the day** is now chosen by local date (A7 item 12).

**A6 – Instant match and single ScoreBug**
- **Manager "Match instantané":** a new room option `instant` in `shared/rooms/managerRoom.js`.
  - The room does an automatic draft for both sides, builds the line-up with `autoLineup`, applies the club's formation and strategy, and kicks off. In the browser this took 2.9 s from one click.
  - Formation and strategy are validated without inherited keys, so `__proto__` or `constructor` are refused. They are kept out of the public options.
  - The option is ignored for public and quick rooms.
- **Hubs:** the Labo Tactique hub offers "Match instantané" and "Lancer la draft complète", and remembers the chosen flow. The Arena hub has the same pair: instant match or the lobby.
- **Arena auto kick-off:** a one-shot intent (15 s lifetime) that the Arena lobby uses only after the 3D chunk has loaded. A spinner shows meanwhile, with a 5 s fallback back to the normal lobby.
- **One ScoreBug** (`src/ui/ScoreBug.jsx`) now serves the Manager match ("live"), the Arena HUD ("hud", keeps the `.hud-top` / `.c` classes the smoke scripts read) and the end screens ("final"). The Manager report shows the score only once.

## evidence (2026-10-20, Claude (agent))
All runs used the disposable test server on port 8793 with `SMOKE_SLOW=2`. Captures are in `scratchpad/evidence/ui/stage2/` (all JPEG under 200 KB).
- **`npm test`:** 668 tests, 668 passing.
- **`npm run build`:** green.
- **`node scripts/smoke-ui.mjs`:** 51/51.
  - The header is correct at 1440, 1280, 1024, 900, 768, 390 and 360 px, in FR and EN.
  - The "Plus" menu and the phone sheet open, close with Escape and return focus.
  - Page transitions run; the new page appears in 257 ms.
  - "Jouer maintenant" starts an Arena match in one click, and again a Manager instant match when that was the last mode.
  - The hub's "Match instantané" goes all the way to the report, which shows a single final ScoreBug.
  - The full draft is still available.
  - The challenge "Go" button opens a match against a Nobel bot.
  - No console errors.
- **`smoke-input.mjs … nav`:** N1, N2 and N3 pass, with no browser exceptions. The first run logged an `AbortError` from skipped transitions; I fixed that before the final run.
- **`smoke-brand.mjs`:** 22/22.
- **`smoke-browser.mjs`:** exit 0 on every step.
- **`smoke-uat2.mjs … td006,w038`:** all pass. The 62 s TD-003 wait was skipped because `td003` was not selected.

## tests
- **New `tests/ui-nav.test.js` (8 tests):** width tiers and where each page lands, active page, the scroll and transition rules, the router's transition and its 150 ms guard (fake document), the rendered header and tab bar markup in FR/EN, and pad Start on the visible bar.
- **New `tests/ui-home.test.js` (10 tests):** `ll.lastMode` handling, launch plans, challenge → mode and pre-selection (checked over a year of generated challenges), the one-shot intent and its expiry, the launch itself, scientist of the day, "Continuer", and the rendered hero, posters, status strip and carousel.
- **New `tests/ui-scorebug.test.js` (3 tests):** the three ScoreBug variants, a live Manager match, and a report built from a real engine match with exactly one ScoreBug.
- **New `tests/manager-instant.test.js` (3 tests, simulated clock):** lobby to kick-off in under 1 s with no further message, hostile preferences refused, and a full-draft room still waiting for the player.
- **Updated:**
  - `tests/ui-design-system.test.js` now expects links and poster icons.
  - `tests/brand-ui.test.js` now expects the brand as an `<a href="#/">`.
  - `scripts/smoke-ui.mjs` gained steps U7–U13.
  - `scripts/smoke-input.mjs` (see the next section).

## cross-lot edits
- **`shared/rooms/managerRoom.js`** (no wave-2 owner): the `instant` option and validated preferences in the constructor, an `instantDraft()` method, and about 4 lines in `startSetup`. No tactics or simulation file was touched, so the calibration lock still holds.
- **`src/ui/padNav.js`** (controls logic): one line. Start now targets the active link of whichever bar is visible, including the tab bar.
- **`scripts/smoke-input.mjs`:**
  - **What changed:** in N1, the pad now goes Home → "Plus d'options" (Labo) → "Lancer la draft complète" → draft.
  - **Why:** on the new home, the first primary button launches an Arena match.
- **`shared/challenges.js`:** the new pure helper `challengeLaunch`, which wave 2 assigns to this lot.

## open issues / not done
- **Flaky test, already there before this stage:** `tests/manager-room.test.js`, "diffusion …", assertion "instantané 2D plus léger". It depends on the random match state: it failed 2 times out of 12 on the base code and 4 out of 12 here, with the same failure. It belongs to the engine/integ area and I did not change it.
- **Screenshot artifacts in headless Chrome:** elements using `backdrop-filter` sometimes show stale rectangles over dialogs (the phone sheet, and also the stage-1 password dialog). This looks like a software-rendering artifact. The sheet background is now opaque. Checking on a real GPU is pending.
- **Sticky header covering the room bar after the Manager kick-off scroll (A7):** still visible in `ui-jouer-maintenant-labo.jpg`. A fix has to keep the TD-006 smoke check (score at most 40 px below the header) green, so it is planned for the A7 stage, for example by moving "Quitter" into the ScoreBug card.
- **Poster art:** hand-made SVG rather than rendered 3D stills.
- **Mini cards:** the carousel and the scientist of the day will switch to `ScientistCard` in A5.
- **W-049 still open:** the end-of-match challenge recap and `diff(before, after)` come with A10.
- **Unused keys:** `mh.play` and `home.playBots` are no longer used but kept, to reduce merge conflicts.
- **Not run this stage:** smoke-online and smoke-audio.

## commit
`lot/ui` @ `83c329c`. The test server on 8793 is stopped.