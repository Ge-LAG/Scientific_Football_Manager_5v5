## W-061 brand lot: final report (stages 1 to 3)

All high and medium review findings are fixed, and every low one is addressed; none was rejected. The lot is committed on `lot/brand` and not pushed: `npm test` passes 204/204, `npm run build` is green, and the new browser check passes 22/22 on port 8796.

The stage-1 report named the wrong regeneration command. The correct one is `npm run brand`, or `npm run brand -- --svg-only` to skip the PNGs.

### How each review finding was handled

| # | Finding | Fix | Proof |
|---|---|---|---|
| M1 | Inline rule gave `html` a background, so the glows and grid behind every page disappeared | The rule now applies to `body` only; `html` has no background | Browser: html background is transparent. Pixel colours at four points are back to the original look (11,7,17 / 19,8,25 / 7,7,13 / 14,20,41) instead of the flat 5,5,8. Grid and magenta glow are visible again in `brand-3-accueil-bureau.jpg` |
| M2 | With JavaScript off, the loading screen hid the noscript message | A noscript rule in `<head>` hides the loading screen. The message is now generated: static logo plus FR and EN text taken from the i18n catalogues (`boot.noscript`) | Browser with scripts disabled: loading screen hidden, message on top, logo loaded (`brand-1-noscript.jpg`) |
| M3 | `og:image` was a relative URL and `og:url` was missing | `og:url` added. New `server/shareMeta.js` makes both URLs absolute when the server sends index.html: it uses `PUBLIC_URL` if set, otherwise the request's Host header. The Host value must look like a hostname, otherwise the URLs stay relative. https is detected from the connection or `X-Forwarded-Proto` (ignored when `TRUST_PROXY=0`) | 2 new tests (unit rules, plus a real server serving `/`, `/index.html` and an app route). Browser: `og:url` = `http://localhost:8796/`, `og:image` absolute and served as PNG |
| L4 | "PRO" could not be read in the 40 px header | New small-size version of the full logo, used at 48 px or less. The PRO plate grows from 17 to 25 units and its letters from ×0.3 to ×0.45, same width. Header logo is now 44 px | At 1× screen: plate 8.6 px, letters 6.2 px (the old layout gave 3.75 px). Visible in `brand-4-entete-44px-x4.jpg` |
| L5 | Logo component and page wiring untested | New `tests/brand-ui.test.js` (5 tests) renders the real app through Vite and `react-dom/server`, with a minimal browser stand-in (storage, URL hash, reduced-motion setting). It checks the header, the home logo (animated, or still with "Effets réduits" or system reduced motion), unique ids on 3 pages, the FR/EN footer through the real `translate()`, and `useId` ids per Logo instance. `Logo.jsx` now reads the reduced-motion setting during server rendering too, so this is testable. New `scripts/smoke-brand.mjs` covers the browser side | 5/5 tests; 22/22 browser checks |
| L6 | Start-up cost and a CSS filter on the animated home logo | Build-only code moved from `brandArt.js` to `src/ui/brandFiles.js`, which the app never imports. The number formatter and the unused-definition pruning were rewritten (formatter output proven identical on 10 million random values; the 10 published SVGs come out byte-identical). Filter removed from the home logo | Main bundle has no build-only code left. Measured in Node, before → after: module import 26–40 → 15–23 ms; header logo 12–20 → 6–9 ms; mark 5–14 → 1–3 ms; home logo 6–14 → 2–4 ms. Main chunk 435,752 → 434,407 bytes. Computed filter on the home logo is `none` |
| L7 | Loading screen stays forever if the app fails to start | A "Recharger la page / Reload the page" link appears after 15 s, in CSS only (no inline script, so the content security policy is unchanged). It is invisible and not clickable before then, and still appears under reduced motion | Browser with the main script blocked: hidden at first, visible later (`brand-2-demarrage-bloque.jpg`) |
| L8 | Edits outside the lot's files, partly unreported | The two comment-only edits in `server/index.js` were reverted. Full list below | `git diff 3a7ff54..HEAD` |
| L9 | Brand night colour did not match the site; unused CSS class | `BRAND.colors.night` is now `#050508`, `ink` added, and `brandArt.js` takes its colours from `BRAND.colors`. New `footerParams(lang)` puts the tagline from `shared/brand.js` into the footer. Unused `.sr-only` removed | Test "couleurs de marque : une seule source" |
| L10 | Wrong command in the stage-1 report | Corrected above. README and the build script's usage line now give `npm run brand [-- --svg-only]` | — |

### Status by criterion

- **A1, logo: done.**
  - C3 "Kinetic Formula" with the jury's refinements: no filter anywhere, readable favicon, the helix and lettering corrections, light and mono variants.
  - Variants `full`, `compact` and `mark`, plus the small-size full logo for the header.
  - `Logo.jsx` animates the ball spin and the spark along the shot. The animation stops under system reduced motion and under "Effets réduits".
  - Checked: sharp at 16 px and 512 px (stage-1 sheets), PRO readable in the header (stage 3).
- **A2, single brand source and renames: done.**
  - `shared/brand.js` feeds the header, home, footer (name, former name and tagline), Manager share text, server log line, index.html and the logo colours.
  - Reserved pseudos are tested.
  - The `smoke-online` wait string, package name/version and lock file are updated.
  - Compatibility identifiers are unchanged (`ll.*`, `__ll3d`, `__llGame`, `__llLocal`, `data/lableague.json`).
- **A3, assets: done.**
  - Favicon SVG and ICO, icons 192/512/maskable 512, Apple 180, and the 1200×630 share image.
  - index.html carries the title, French description, `og:*` tags (now absolute when served), `application-name` and `apple-mobile-web-app-title`.
  - The animated loading screen is removed when the app mounts, and the boot-failure link is new.
  - The noscript message is now visible.
- **A4, canvas helper: done.** `drawBrandMark`, `drawWordmark`, `drawBrandLockup` and `brandMarkPath2D` in `brandCanvas.js` are tested with a stub context.
- **A5, docs: done.**
  - README title, the "anciennement Lab League" note and the brand guide (small-size logo, share previews, browser check).
  - Vision, HOSTINGER prose (`lableague` operational names kept and explained, `PUBLIC_URL` row added), Dockerfile and `.env.example` (`PUBLIC_URL` added).
- **A6, tests and evidence: done.**
  - `tests/brand.test.js` (21 tests) and `tests/brand-ui.test.js` (5 tests, which render the real app instead of searching source text).
  - i18n parity is green.
  - Build is green.
  - Screenshots of the header, home and favicon exist from stages 1 and 3.

### Evidence (2026-10-20, Claude (agent))

The common rules give 2026-10-19, but the runs happened on 2026-10-20.

| Command | Result |
|---|---|
| `npm test` | 204/204 pass (195 at stage 1, minus 17 old brand tests, plus 21 + 5) |
| `node --test tests/brand.test.js` / `tests/brand-ui.test.js` | 21/21 and 5/5 |
| `npm run build` | green, vite 8.3.1; main chunk `index-BuTIrV_-.js` 434.40 kB (gzip 137.61 kB) |
| `node scripts/build-brand.mjs --svg-only` | 10 SVG files rewritten with no change; index.html loading screen and noscript block regenerated |
| `PORT=8796 node scripts/test-server.mjs` + `SMOKE_SLOW=2 node scripts/smoke-brand.mjs http://localhost:8796 <evidence dir>` | 22/22 checks; server stopped afterwards |
| Timing script in the scratchpad (`brand-s3-perf.mjs`) | timings listed in L6 |

Stage-3 captures are in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/evidence/brand/stage3/`:
- `brand-1-noscript.jpg`
- `brand-2-demarrage-bloque.jpg`
- `brand-3-accueil-bureau.jpg`
- `brand-4-entete-44px-x4.jpg`
- `brand-5-mobile-390.jpg`
- `smoke-brand.json`

Stage-1 captures (sheets 16–512 px, helix crossings, browser-tab favicon) are in `…/evidence/brand/stage1/`.

### Edits outside the lot's files (complete list for the whole lot)

- **`server/index.js`** (audio lot):
  - `BRAND` import and the log line, as allowed.
  - Beyond "log line only": the `shareMeta` import and one line in `serveStatic` (`if (ext === ".html") body = absolutizeShareMeta(...)`). The audio lot rewrites this function for byte ranges, so expect a small, easy merge conflict.
- **`package.json`**: name, version and description as allowed, plus a `"brand"` script, which is not in the ownership list.
- **`package-lock.json`**: name and version fields only, edited by hand.
- **`src/pages/Home.jsx`**: the hero logo, plus a `settings` read from `useSession` and an import of `reducedFxOn` from the render lot's `src/ui/reducedFx.js`.
- **`src/App.jsx`**: header brand and footer parameters.
- **`src/i18n/fr.js` / `en.js`**: `footer.text`, plus three new keys `boot.slow`, `boot.reload` and `boot.noscript`, used only for the loading screen and noscript text.
- **`src/pages/manager/ReportView.jsx`**: share line only, as allowed.
- **`shared/data/enrichment.js` and `shared/data/powerups.extra.js`**: first-line comment only.
- **New files**: `server/shareMeta.js`, `src/ui/brandFiles.js`, `scripts/build-brand.mjs`, `scripts/smoke-brand.mjs`.

### Open issues

- **"LAB LEAGUE" still shows in the 3D stadium** (`src/three/visual/stadium.js:141,197`). That file belongs to the render lot; the swap to `brandCanvas.js` is wave 2. A few code comments in other lots' files still say Lab League (`src/three/visual/index.js`, `src/styles.css`, `shared/manager/engine.js`).
- **Share previews not tried with real crawlers** (no network test). In production, set `PUBLIC_URL` to fix the canonical domain; without it, the request's host is used.
- **Main bundle is still about 21 KB larger than the base commit.** That is the drawing code the header needs at first paint, so geometry is not lazy-loaded.
- **Canvas has no small-size lockup.** `drawBrandLockup` has no equivalent of the header's small-size logo; wave 2 may want one.
- **PNG icons not rebuilt in stage 3.** Geometry and colours are unchanged, so they were not regenerated. `og-image.png` uses the Segoe UI system font, so it may differ if rebuilt on Linux.
- **Other browsers not tested:** checked in headless Chrome only, not Safari or Firefox.
- **No PWA manifest** (that is W-043).
- **`.method/` records not updated**; that is left to the orchestrator.

### Commit

Branch `lot/brand`, final commit **`5455da9`** (on top of `466e165` and `b3117cf`, base `3a7ff54`). Not pushed, worktree clean.

Key files:
- `C:/Users/gllme/0-DEV/pss-wt/brand/index.html`
- `C:/Users/gllme/0-DEV/pss-wt/brand/server/shareMeta.js`
- `C:/Users/gllme/0-DEV/pss-wt/brand/src/ui/brandArt.js`
- `C:/Users/gllme/0-DEV/pss-wt/brand/src/ui/brandFiles.js`
- `C:/Users/gllme/0-DEV/pss-wt/brand/src/ui/Logo.jsx`
- `C:/Users/gllme/0-DEV/pss-wt/brand/src/ui/logoElement.js`
- `C:/Users/gllme/0-DEV/pss-wt/brand/shared/brand.js`
- `C:/Users/gllme/0-DEV/pss-wt/brand/tests/brand.test.js`
- `C:/Users/gllme/0-DEV/pss-wt/brand/tests/brand-ui.test.js`
- `C:/Users/gllme/0-DEV/pss-wt/brand/scripts/smoke-brand.mjs`