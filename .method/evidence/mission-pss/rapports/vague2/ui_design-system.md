**Stage 1/7 report: lot `ui` (W-062 A1 and A2)**

Stage 1 is done and committed as `4564a28` on `lot/ui`. Both A1 (design system) and A2 (self-hosted fonts) are in. `npm test` passes 644 of 644 (626 before, plus 18 new tests) and `npm run build` is green. The browser checks I ran all pass. smoke-online, smoke-uat2 and smoke-audio were not run this stage.

## summary
**A1 – Design system**
- **Tokens** (`src/styles.css`, rewritten on the same class names):
  - spacing on a 4 px scale, radii, three elevation levels, a z-index scale, motion durations and easings;
  - a rem type scale, with an optional `--text-scale` hook ready for W-045;
  - `color-scheme: dark`, safe-area insets and `100dvh`.
- **Visual direction:** still very dark neon (cyan, magenta, lime) on frosted glass, with softer glows, gradient buttons and consistent radii.
- **Reduced effects:** `html.reduced-fx` now follows the in-game "Effets réduits" setting (wired in `App.jsx`), and CSS animations obey it.
- **Primitives** (`src/ui/primitives.jsx`, keyboard logic in `src/ui/a11y.js`):
  - Button, IconButton, Chip, Tooltip, Progress, LevelBadge, SectionHeader, TableWrap.
  - Tabs and TabPanel: arrow keys, Home and End.
  - Segmented: only the selected option is reachable by Tab; it keeps the `.seg` and `.on` classes that pad navigation and the smoke scripts rely on.
  - Dialog: `role=dialog` sits on the panel, the title is linked, focus starts inside, stays trapped and returns to the opener; Escape closes it.
  - `Seg` and `Modal` stay as aliases so existing pages keep working.
- **SVG icons** (`src/ui/icons.jsx`, 81 original drawings, not copied from an icon library): they replace the emoji in the navigation, header, all section labels, mode cards, home feature tiles, camera bar, control actions and power-up types. Club crests stay emoji.
- **`color-mix()`** replaces the HEX map in StatBar, Avatar, Crest and the radar chart.
- **Inline styles:** reduced from 331 to 142 lines. Most of what remains is in ArenaGame, Bench and MatchView, which later stages cover.

**A2 – Typography**
- **Families** (all OFL 1.1, from the official google/fonts repo):

| Role | Family |
|---|---|
| Titles | Unbounded |
| Interface | Saira Condensed (built from Saira variable at width 75) |
| Numbers | Saira (tabular figures) |
| Body text | Inter |

- **Download and licence:** the files were downloaded into `scratchpad/downloads/fonts-*` first and treated as data only. I checked each licence file: none of the files I used reserves a font name.
  - The 2016 static Saira Condensed files do reserve the name "Saira", so I rejected them. They would have needed renaming once subset.
- **Build:** `scripts/build-fonts.py` (fontTools 4.55, run through uv) produces 8 WOFF2 files, latin and latin-ext for each family, in `public/fonts/`. The licence texts and a `CREDITS.json` register (with source hashes) sit next to them.
- **Loading:**
  - `@font-face` with `font-display: swap` is declared in `src/ui/fonts.css`, and `index.html` preloads two files.
  - The Google Fonts links are removed, and the CSP now allows fonts and styles from the site itself only.
- **Canvas text:** `src/ui/fonts.js` provides `fontsReady()` and `canvasFont()`. The 2D pitch and the 3D pseudo tags now use the new fonts, and the tags are redrawn once fonts are loaded.
- **Licence record:** the fonts section of `LICENCES.md` is complete.

## evidence (2026-10-20, Claude (agent))
- **`npm test`:** 644 tests, 644 passing, 0 failing.
- **`npm run build`:** green; `dist/fonts/*` is present and the CSS points to `/fonts/*.woff2`.
- **`SMOKE_SLOW=2 node scripts/smoke-ui.mjs http://localhost:8793 <evidence>/ui`:** 32/32.
  - No request goes to a third-party domain (18 requests, all local); fonts load from `/fonts/` and both preloads are used.
  - The segmented control and the tabs work with arrow keys.
  - The dialog keeps focus through 8 Tab and 8 Shift+Tab presses, and Escape returns focus to the opener. This step used a throwaway test account on the local server.
  - `reduced-fx` works.
  - Nine main pages show no horizontal overflow at 1440×900 or 390×844, and there are no console errors.
- **`smoke-input.mjs … nav` (N1–N3):** all pass.
  - The first run failed N2: the narrower font made the binding chips wrap, which doubled the number of D-pad moves needed. They are now kept on one line, and N2 passes.
- **`smoke-brand.mjs`:** 22/22.
- **`smoke-browser.mjs`:** exit 0. Home, content pages, the English switch, a Manager match against a bot, the Arena, settings, the locker room and the 390 px mobile check all pass.
- **Screenshots** (JPEG, all under 200 KB) are in `scratchpad/evidence/ui/` (`ui-*`, `input/`, `brand/`).

## tests
- New `tests/ui-fonts.test.js` (7 tests): real WOFF2 files, register, licence, `@font-face` declarations and Unicode ranges, preload, `LICENCES.md`, the server's CSP and font MIME type, and `fontsReady` (including its timeout).
- New `tests/ui-design-system.test.js` (11 tests): roving focus and focus trap logic, the rendered markup and ARIA attributes of every primitive, all icons, `color-mix`, no emoji across 10 rendered pages, and the English version.
- New browser script `scripts/smoke-ui.mjs`. I did not add an npm script for it because `package.json` scripts belong to the platform lot.

## cross-lot edits
- `src/three/arenaView.js` (integ): the pseudo tag font and its redraw after fonts load (about 5 lines).
- `src/render2d/pitch.js` (integ): two canvas font strings.
- `src/audio/AudioSettingsCard.jsx`: one section-label icon.
- `src/pages/manager/MatchView.jsx`: four section-label lines only.
- `server/index.js`: the CSP line only, which is assigned to the ui lot.

## open issues / not done
- **Header and navigation (A3, a later stage):**
  - Nav icons show only at 1440 px and wider.
  - The nav still scrolls sideways between 681 and 1250 px.
  - The sticky header still covers the room bar on the Manager report (`13-rapport.png`).
  - The locker room's character strip uses `role=tab` without arrow-key support.
- **Emoji kept on purpose:** "👤" in the Arena lobby seats and "⚔" on the rematch vote, because `scripts/smoke-online.mjs` searches for them. ArenaGame HUD and Bench emoji are left for A9 and A7.
- **Fix without a test yet:** the Manager room "Leave" button now returns to the Manager hub instead of a blank route (A7 bug 1). It was a one-line change while I was in that file; its test comes with A7.
- **Not yet used in pages:** Tooltip, LevelBadge and SectionHeader are built and tested only.
- **Font choices:** Inter's optical size is fixed at text size, and hinting is kept, so each latin file is about 43–53 KB.

## commit
`lot/ui` @ `4564a28`. The test server on 8793 is stopped.