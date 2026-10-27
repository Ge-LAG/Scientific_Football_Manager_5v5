The lot was not finished: the review found 3 medium issues and 8 low ones. All three medium issues are now fixed, along with 6 of the low ones; the rest are open issues below. The lot is complete and committed as `e8a0a58` on `lot/ui`, not pushed. `npm test` passes 882/882 and `npm run build` is green. All smoke scripts pass except one step of `smoke-audio`, which fails on a known server issue owned by another lot.

# FINAL LOT REPORT — lot `ui` (W-062 A1–A12, W-045, W-044, W-049, W-052)

## summary — fixes from the stage-4 review

| # | Finding | Result |
|---|---|---|
| 1 | **Medium.** Header nav runs under the language select and account button at 115 / 130 % text | **fixed** |
| 2 | **Medium.** Same overlap at 100 % for a logged-in user with a 20-character pseudo | **fixed** |
| 3 | **Medium.** Card portraits load three.js and block the main thread on Home, Roster and Draft | **fixed** |
| 4 | Low. Initial download grew (JS and CSS) | **not changed**, measured (see open issues) |
| 5 | Low. Fonts served with `no-cache` | **fixed** |
| 6 | Low. Arena HUD at 130 %: minimap overlaps the player block | **fixed** |
| 7 | Low. "Jouer maintenant" ignores and overwrites the remembered Labo flow | **fixed** |
| 8 | Low. Page changes are silent for screen readers | **fixed** |
| 9 | Low. Some fixes are checked by reading source text, not behaviour | **partly addressed** |
| 10 | Low. Help: `aria-label` on a plain `<span>` | **fixed** |
| 11 | Low. Arena lobby on a phone puts the scientist picker last | **fixed** |

**Findings 1 and 2 – header.**
- The window width still sets the widest possible layout. The header then measures its own content and steps down while the links would run under the right-hand controls (pure logic in `src/ui/nav.js`, measurement in `src/ui/navFit.js`, `useNavFit` in `AppHeader.jsx`).
- The steps, in order:
  1. all 9 links, with icons from 1440 px;
  2. all 9 links without icons;
  3. 6 links and a "Plus" menu;
  4. 3 main links and "Plus";
  5. the same 3 links in a compact header: small logo, language select hidden (it stays in Settings), account shown as an icon with the pseudo in its tooltip and accessible name;
  6. every page in "Plus".
- `styles.css` now reads a `data-nav` attribute on the header instead of media queries. The "Plus" menu lists all 9 pages and shows only the ones the current step removed.
- It re-measures when the window, text size, language, pseudo or fonts change.
- One visible change: from 681 px to about 740 px at 100 % text, the old 3-link layout already overlapped. It now uses the compact header.

**Finding 3 – portraits.**
- three.js and the avatar now render in a Web Worker using an offscreen canvas (`headshotWorker.js`, shared scene code in `headshotScene.js`). The page only receives the finished WebP image.
- The worker is checked once before use, stops after 8 s without a render and restarts when needed.
- If the browser has no WebGL in workers, rendering falls back to the page (`headshotRenderer.js`).
- The renderer now imports only the avatar, not the stadium, effects or audio.
- Same probe, fresh profile, 1440×900, software rendering:

| Page | Long tasks before (`9b3c3e5`) | Long tasks after |
|---|---|---|
| Roster | 19 tasks, 9,366 ms total, longest 4,012 ms | 0 after page load (2 during page start, 219 ms) |
| Home, after scrolling to the carousel | 5,290 ms total, longest 2,072 ms | 0 after page load (343 ms total) |

**Other fixes.**
- **Finding 5 – fonts:** the font files moved to `src/assets/fonts/`. The build now publishes them as `/assets/<name>-<hash>.woff2` with a one-year immutable cache, and the preload and `@font-face` rules point to the same file. Licence texts and the font register stay in `public/fonts/`.
- **Finding 6 – HUD:** the minimap's bottom offset and the left column now follow the text size. At 130 % on 1366×768 there is a 4 px gap above the player block.
- **Finding 7 – "Jouer maintenant":**
  - It relaunches the remembered Labo flow, so a user who chose the full draft gets the full draft again. The note under the button says so: new FR/EN key `home.playNowManagerDraft`.
  - The daily-challenge "Go" button remembers the mode without changing the flow (`keepFlow`).
  - "Continuer" on a training module no longer changes what is remembered.
- **Finding 8 – screen readers:** each page now sets `document.title` (`routeTitle` in `nav.js`). A polite live region announces the new page; focus stays where it was, so pad navigation is unaffected.
- **Finding 10 – Help:** the dash is now hidden from screen readers and "Aucune" / "None" is visible to them as screen-reader-only text.
- **Finding 11 – lobby on a phone:** from 680 px and below the order is scientist picker, then settings and kick-off, then the two teams (new `useMedia` hook). DOM order matches the visual order.

## summary — whole lot, per criterion

| Criterion | Status | Content (stage) |
|---|---|---|
| **A1** design system | done | Tokens; primitives (Tabs, Segmented, Dialog with focus trap…); 81+ SVG icons; `color-mix`; inline styles 331 → 142 lines (stage 1) |
| **A2** typography | done | Unbounded, Saira Condensed, Saira, Inter under OFL, self-hosted, 2 files preloaded; CSP `font-src 'self'`; `LICENCES.md` (stage 1); hashed files with long cache (this stage) |
| **A3** header and navigation | done | Real links, skip link, "Plus" menu, phone tab bar and sheet, view transitions with 100 ms guard, `reduced-fx` (stages 2 and A12); measured tiers, page title and announcement (this stage) |
| **A4** home | done | One "Jouer maintenant" button, mode posters, status strip with daily-challenge "Go" and "Continuer", carousel (stage 2); flow kept (this stage) |
| **A5** scientist cards | done; real GPU pending | Sizes S/M/L, foil, fit %, 6 stats, flip side, portraits cached in IndexedDB, used on all target screens (stage 3); portraits rendered in a worker (this stage) |
| **A6** flows | done | Manager instant match (`instant` room option), one ScoreBug in 4 places, same CTA wording in both modes (stage 2) |
| **A7** UX bugs | done | Map §5.1–§5.6, sticky header over the room bar, draft focus, HUD column (stage 4); A12 retouches; lobby order on phone (this stage) |
| **A8** W-045 | done | Colour-blind option in Arena and Manager (2D, 3D, minimap, end screens), text size 100/115/130 %, visible focus, contrast ≥ 4.5:1 checked by script (stages 4 and A12); header and HUD at 130 % (this stage) |
| **A9** W-044 | done; real devices pending | Floating joystick, contextual buttons, sizes S/M/L, camera button, rotate prompt (phones only), vibration, no collisions at 844×390 and 740×360 (stages 4 and A12) |
| **A10** W-049 and W-052 | done | Challenge "Go" (stage 2); pure `diff` recap; `potentialSynergies` badges; 3 game plans; B3 fix (stage 3) |
| **A11** UI sounds | done | One delegated listener, `uiSound` loaded on demand, respects mute and reduced audio, not in the initial bundle (stage 4) |
| **A12** evidence | done | `smoke-screens` (4 sizes, FR/EN, overflow, contrast, HUD), now also 120 header cases and HUD at 130 % (this stage) |

## evidence (2026-10-26/27, Claude (agent), test server `PORT=8793`, `SMOKE_SLOW=2`)

| Command | Result |
|---|---|
| `npm test` | **882/882** (876 before) |
| `npm run build` | green; initial `index-*.js` 163.6 KB gz, `index-*.css` 21.2 KB gz, worker 215 KB gz (loaded only when a portrait is not cached) |
| `node scripts/smoke-screens.mjs http://localhost:8793 <ev>/screens` | **275/275 checks, 286 captures** (largest 167 KB), 0 console errors. The new header passes are 61/61 in FR and 61/61 in EN: 100/115/130 % text, guest and 20-character pseudo, 10 widths from 1440 to 681 px; no overlap, no control hidden under another (`elementFromPoint`), 9 pages reachable. HUD at 130 % on 1366×768, 1280×720 and 1440×900: no overlap |
| `smoke-ui.mjs` (all steps) | **87/87**. U14b: portraits from the worker, no three.js on the page, long tasks after load 235 + 53 ms. U1: fonts from `/assets/*-hash.woff2` with `public, max-age=31536000, immutable`. U10: 128 ms |
| `smoke-input.mjs … all` | P1–P12, M0–M12, D1, D2, N1–N3 all pass |
| `smoke-online` | 7/7 |
| `smoke-legal` | 8/8 |
| `smoke-brand` | 24/24 |
| `smoke-browser` | 8/8 |
| `smoke-uat2` (td003, td006, td007, td008, w033, w037, w038, w039) | 19/19 |
| `smoke-audio` | every step OK except "server" (see open issues) |
| `probe-perf.mjs` (scratch probe) | before/after figures in the table above |

## tests
- **Behaviour tests added** (882 total):
  - `tests/ui-nav.test.js`: fit steps, the attributes the header ends up with, `routeTitle`, the announcement region in the rendered header.
  - `tests/ui-cards.test.js`: worker engine (check, render, stop and restart, error codes, fallback when the worker has no WebGL, crashes or never answers), and the cache using it.
  - `tests/ui-home.test.js`: "Jouer maintenant" keeps the remembered flow; the challenge and training launches do not change it.
- **Updated:** `ui-fonts.test.js` (font location, hashed path, immutable cache from the server), `ui-a12-polish.test.js` (Help row).
- **Smoke scripts:** `smoke-screens.mjs` (header passes, HUD at 130 %), `smoke-ui.mjs` (U14b, U1).

## cross-lot edits and merge hints (whole lot)
- **This stage:**
  - `vite.config.js`: `worker: { format: "es" }`.
  - `docs/PRODUCTION.md` (platform lot): one sentence about the font location.
  - `scripts/build-fonts.py`: new optional `--woff2-out`.
  - `src/pages/arena/ArenaRoomPage.jsx`: lobby order on phones.
- **Earlier stages:**
  - `shared/rooms/managerRoom.js`: the `instant` option.
  - `src/ui/padNav.js`: 1 line.
  - `src/three/arenaView.js`: name-tag font and `setTeamPatterns`; new `src/three/visual/teamPatterns.js`.
  - `src/three/input.js`: `passHold`.
  - `src/render2d/pitch.js`: canvas fonts and square tokens.
  - `src/pages/manager/MatchView.jsx` and `src/pages/arena/ArenaGame.jsx`: HUD left column, end-screen layout, icons, adapted colours.
  - Also: `src/audio/AudioSettingsCard.jsx`, `src/store/challenges.js`, `src/game/GameProvider.jsx`, `src/pages/legal/texts.js`, a comment in `server/index.js`.
  - Smoke scripts: `smoke-input`, `smoke-uat2`, `smoke-legal`, `ci-local`.
- **Merge hint:** `lot/integ` also touches `arenaView.js`, `ArenaGame.jsx`, `MatchView.jsx`, `src/i18n/*.js` and `styles.css`. Keep both sides. `integ` must not reintroduce `/fonts/*.woff2` URLs, and should keep the `.hud` variables `--mm-bottom` and `--hud-left-bottom`.

## open issues / not done
- **`smoke-audio` "server" step** (platform lot / W-064, same as earlier stages): a conditional request for the HTML page returns 200 instead of 304 because of the `-br` suffix on the ETag.
- **Not checked on real hardware:** GPU, phone, tablet, gamepad, and Safari's use of a worker for portraits. The fallback path that renders on the page is covered by unit tests only, not in a browser.
- **Trade-off:** the worker has its own copy of three.js. On a first visit, a player who views cards and then opens the Arena downloads three twice (about 215 + 200 KB gz). After that, portraits come from IndexedDB.
- **Finding 4 (download size), information only:** at `ce2cb1e` the review measured 144.2 KB gz JS and 7.7 KB gz CSS; it is now 163.6 and 21.2 KB gz. No budget is defined. Possible follow-up: move the Arena HUD and touch CSS into the lazy-loaded Arena chunk.
- **Finding 9:** existing source-text tests (Leave button, `.btn.cyan`, Bench TXT, dead code, parts of `ui-a11y`, `ui-design-system`, `ui-sounds`) are not converted, because they would need a real DOM. Every new defect is covered by behaviour tests and the smoke scripts.
- **Flaky:** in one full `smoke-ui` run, U25 (camera button, then Escape opens the HUD menu) timed out. The stage-4 rerun passed 26/26 and the next full run 87/87. `tests/manager-room.test.js` "diffusion" is a known random failure; it did not fail this time.
- **Arena EndScreen portrait:** it still creates a second WebGL context, now inside the worker, while the 3D view is alive. It no longer blocks the page.
- **Reported earlier, not this lot's code:**
  - two slow tests in `tests/server.test.js` (about 31 s each);
  - "LAB LEAGUE" on the 3D stadium boards (`lot/integ`);
  - the colour-blind fallback in the 3D Tactics Lab (U24b) was never triggered in the browser, because the bot club's colour is random; unit tests cover it.
- **Leftovers:** disposable test accounts remain in the ignored `.test-data/` of the worktree.

## commit
- Branch `lot/ui`, final commit `e8a0a58c75085e6efba2dcae6eb68fed5d045250`, on top of `9b3c3e5` and merge `d859526`. Not pushed.
- Worktree is clean. The test server on 8793 is stopped and no Chrome is left running.
- The scratch baseline build was deleted after removing only its `node_modules` junction; the main repo's `node_modules` is intact.

Files are in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/evidence/ui/fixes/` (all JPEG under 200 KB):
- `screens/`
- `header/`
- `perf/probe-perf-before-9b3c3e5.json`
- `perf/probe-perf-after.json`
- smoke logs `*.log` and `summary.txt`