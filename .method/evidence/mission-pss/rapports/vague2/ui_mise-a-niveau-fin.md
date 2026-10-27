**Stage 1/6 (lot ui): sprint-8 is merged into lot/ui. `npm test` passes 868/868 and `npm run build` is green.**

To answer the relayed question: no, the lot was not finished. Stage 4 had stopped partway (WIP commit `b2d8983`). That WIP is kept as it was in this merge and still needs finishing in a later stage.

## summary
- Ran `git -C C:/Users/gllme/0-DEV/pss-wt/ui merge sprint-8` (ce2cb1e). There were 5 content conflicts. Each one was resolved by keeping both sides:
  - **`src/App.jsx`**:
    - Kept from the lot: AppHeader, TabBar, `has-tabbar`/`inRoom`, the `id="main"` skip target, `useTextScale`, `useUiSounds`, `useSessionPhase`, `JoinRoom`.
    - Kept from sprint-8: `VersionBanner` (just above `<main>`), the lazy `#/legal/<doc>` route, and the footer version span with the `nav.footer-links` (notice / privacy / licences).
    - The footer's inline `style={{display:"inline"}}` became a `.footer-links` class in `src/styles.css` (inline, muted colour, underlined, cyan on hover).
  - **`src/pages/Account.jsx`**: kept the lot's lock icon and `lh-relaxed note` layout, and added sprint-8's `#/legal/privacy` link (`legal.privacyMore`).
  - **`src/pages/Settings.jsx`**: kept both sets of imports (`a11yPrefs` and `touchModel`, plus `versionLabel`). In the "About" card from sprint-8, the emoji became `<Kicker icon="info">`.
  - **`src/i18n/fr.js`, `en.js`**: both key blocks appended (cards, plans and challenge recap from the lot; guest, version, settings.about, ROOM_QUOTA, legal and LOGIN_LOCKED from W-064). FR and EN have the same 977 keys, with no duplicates.
- The auto-merged files were checked by hand. All of these keep both sides:
  - `server/index.js`: W-064 hardening, plus the lot's CSP with no Google Fonts.
  - `index.html`: brand changes from sprint-8, plus the lot's font preloads.
  - `src/three/arenaView.js`: sprint-8's `onEvent` skill cooldowns, `createSlotCooldowns`, `routeFrameEdges`/`inputDue` and the visibility handler, plus the lot's `setTeamPatterns`, `canvasFont`/`fontsReady` and pattern disposal.
  - `src/three/input.js`: sprint-8's mouse-engage and pointer-lock fixes, plus the lot's `passHold`.
  - `src/ui/ControlsPanel.jsx`: sprint-8's wheel-on-held-action refusal.
- Three integration fixes:
  - **`src/pages/legal/texts.js`**: the privacy storage table did not list the lot's new storage keys, which failed `tests/platform-legal.test.js`. It now lists `ll.lastMode`, `ll.setupSync` (sessionStorage) and `ll.headshots` (IndexedDB), in FR and EN. The intro sentence now mentions IndexedDB.
  - **`docs/PRODUCTION.md`**: two sentences said fonts still came from Google Fonts. They now say fonts are self-hosted (W-062).
  - **`scripts/smoke-input.mjs` (N1)**: the draft loop pressed down blindly and ended up on the newly focusable "Licences" footer link. It now steers the d-pad towards a draft card.

## evidence (2026-10-26, Claude (agent))
- `npm test`: 868/868. The first run had 1 failure (the `ll.setupSync` privacy key), which is fixed.
- `npm run build`: green. `SMOKE_ONLY=bundle,held node scripts/smoke-audio.mjs … dist`: OK, no audio code in the initial bundle.
- Test server on port 8793:
  - CSP shows `font-src 'self'` alongside the W-064 Permissions-Policy and COOP headers; `/fonts/inter-latin.woff2` is served as `font/woff2`.
  - `smoke-legal.mjs`: 8/8. Fonts variant `fonts:local`; 4 fonts on the Licences page.
  - `UI_STEPS=base,stage2 smoke-ui.mjs`: 50/51. The one failure is U10 (`navMs` 2018 > 400 ms); see open issues.
  - `smoke-input.mjs`:
    - `nav`: N1–N3 pass after the fix.
    - `touch,hud,settings`: M12, D1, D2, P12 pass.
    - `pad`: all pass on the third run (`SMOKE_SLOW=3`). In the first full run P9 timed out twice; it passes on its own and as P8+P9. The second run failed at setup. The CPU was at 99% at the time because the integ lot's smoke was running in parallel.
  - Footer capture at 1440 and 390 px: one inline line, no horizontal overflow, and the footer ends exactly at the top of the tab bar.
- Captures are in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/evidence/ui/` (`footer-1440.jpg`, `footer-390.jpg`, `merge-ui/`, `merge-legal/`, `merge-input/`).

## tests
- No new test files. The final suite is 868/868 and the build is green.

## cross-lot edits
- `src/pages/legal/texts.js` and `docs/PRODUCTION.md` (platform lot): the storage keys and the self-hosted fonts note.
- `scripts/smoke-input.mjs` (controls lot): the N1 d-pad steering.

## open issues / not done
- **Stage 4 WIP (`b2d8983`) is not finished**: W-045, W-044, the UX fixes and the UI sounds. Stages 4–7 remain.
- **U10 page transition (pending)**: the new page takes more than 400 ms to appear under SwiftShader. This is not caused by the merge: a scratch build of the commit before the merge (`b2d8983`) also measured 624–907 ms. Long main-thread tasks of up to 5.7 s were recorded on the home and Roster pages, most likely the card portrait renders (`ll.headshots`); this was not confirmed. To look at in the verification stage.
- **Draft focus after a pick (to check)**: in N1, the name read just after a card got focus came from `<body>`, so focus may drop on a re-render. Seven picks were made by pad instead of the eight reported at stage 3.
- `smoke-ui.mjs` is not yet a step in `scripts/ci-local.mjs`.
- Smoke-script labels that are now out of date (left as they are):
  - `smoke-legal.mjs` still says "auto-hébergement en cours".
  - A `server/index.js` comment still says the CSP "évolue avec les polices auto-hébergées".
- Not re-run on the merged build: `smoke-input` mouse group, `smoke-browser`, `smoke-online`, `smoke-uat2`, `smoke-brand`, the full `smoke-ui` U14–U33.

## commit
- Branch `lot/ui`, merge commit `d859526881ba0f013acb6c430dd705fd2d81fe8d` (parents `b2d8983` and `ce2cb1e`). Not pushed.
- The worktree is clean, and no test server or Chrome instance of mine is still running.
- The two scratch builds (`premerge/`, `s8build/`) were deleted after their `node_modules` junctions were removed with `rmdir`; the main repo's `node_modules` is intact.