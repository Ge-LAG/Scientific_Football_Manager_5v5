```json
{
 "verdict": "Stage 4/6 (lot ui), adversarial review of `git diff ce2cb1e HEAD` on lot/ui @ 9b3c3e5, done 2026-10-27 by Claude (agent). No files in the worktree were modified; `git status` is clean.\n\nTo answer the relayed question (\"Avais-tu finalisé ?\"): no. The lot's work is in place and its tests pass, but this review found two medium layout defects in the header (findings 1 and 2) and one medium performance trap (finding 3). These need the fixes stage before the lot is merged.\n\n**What I ran**\n- `npm test`: 876/876, 140 s.\n- `npm run build`: green.\n- `smoke-online` on port 8793: 7/7.\n- `smoke-input` pad, mouse and nav groups: all pass (P1–P11, M0–M11, N1–N3).\n- Custom headless-Chrome probes on port 8793.\n- A scratch build of ce2cb1e, for bundle comparison.\n\n**Checks that passed**\n- No horizontal overflow at 130 % text on 12 pages at 360, 390 and 1280 px.\n- Skip link works (Enter moves focus to `#main`).\n- Visible focus outlines in the Tab order.\n- Phone \"Plus\" sheet: focus is trapped inside, Escape closes it, focus returns to the button.\n- With prefers-reduced-motion, `html.reduced-fx` is set and animations are cut.\n- CSP is `font-src 'self'`, with no Google domains.\n- FR/EN parity: 133 new keys, no parameter mismatch, no untranslated English.\n- Every icon name used is defined.\n- The touch HUD at 844×390 and 740×360 has no collisions, even at 130 % text.\n- File ownership: the `shared/rooms/managerRoom.js` edit was declared as a cross-lot edit.\n- D-001 and Vision: no disciplinary cards; foil is cosmetic; cards show fit %, not an overall rating.\n\n**Main problems**\n1. The header navigation overlaps the header-right controls in two cases. Both come from px width breakpoints that do not track content width.\n   - Any user at 115 % or 130 % text.\n   - A logged-in user with a long pseudo at 100 % text.\n2. Scientist-card portraits load three.js and render avatars on the main thread on Home, Roster and Draft. Under software GL this produced 6–8 s of long tasks.\n\nThe other findings are low: payload growth, font caching, a minimap overlap at 130 %, the \"Jouer maintenant\" flow preference, screen-reader announcement of route changes, source-grep tests and a minor ARIA naming issue.\n\nEvidence (JPEG < 200 KB, plus JSON and logs) is in C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/evidence/ui/review/.\n\n**Cleanup**\n- Test server stopped; port 8793 is free.\n- Scratch baseline build deleted after removing only its `node_modules` junction; the main repo's `node_modules` is intact.\n- Chrome profiles removed; smoke PNG captures deleted (logs kept).\n- A disposable test account with a 20-character pseudo is left in the worktree's ignored `.test-data/`.",
 "findings": [
  {
   "severity": "medium",
   "title": "Header nav overlaps language select and account button at 115/130 % text (A8 text size breaks A3 header)",
   "file": "src/styles.css",
   "line": 102,
   "criterion": "W-045 A8 (text size 100/115/130 % applied everywhere without breakage); W-062 A3 (no clipping of header-right, 'Plus' menu between 681 and 1250 px)",
   "detail": "Which nav links stay in the bar depends only on the viewport width in px (`@media (max-width: 1250px)` and `999px`, `NAV_BREAKPOINTS` in src/ui/nav.js). The links themselves are sized in rem and grow with `--text-scale`. `.nav` is `flex: 1; min-width: 0` with no overflow handling, and `.header-right` is `flex: none`, so at larger text the links run under the right-hand controls.\n\nFailure scenario: Settings → Taille du texte 130 %, viewport 1440×900, logged out.\n- 'Classement' and 'Aide' are drawn under the FR select and the 'Connexion' button. At the centre of 'Aide', `elementFromPoint` returns the Connexion button's label.\n- At 1366×768 (130 %) and at 1251/1440 (115 %), 'Aide' overlaps the select.\n- At 1000 (115 %) and at 681/768 (115 and 130 %), the 'Plus' menu button overlaps the select and Connexion. At 681 px and 130 %, two of three probe points on 'Plus' hit the user button.\n- EN at 115 % on 1440 px fails the same way.\n\nEvidence: review/hdr-1.3-1440.jpg, hdr-1.3-681.jpg, hdr-1.15-*.jpg, hdr-en-1.15-1440.jpg, probe-header.json.\n\nNo test or smoke runs the header at a text scale above 100 %. smoke-screens A12 only checks horizontal overflow at 100 %."
  },
  {
   "severity": "medium",
   "title": "Header nav overlaps right-hand controls at 100 % text for a logged-in user with a long pseudo",
   "file": "src/ui/AppHeader.jsx",
   "line": 109,
   "criterion": "W-062 A3 (header-right never clips or overlaps; real links usable)",
   "detail": "The server accepts pseudos of up to 20 characters (server/auth.js:28). `.user-btn` may grow to 14rem (styles.css:114), or 9rem at 1250 px and below (styles.css:117). The nav-tier breakpoints were tuned for 'Connexion', which is about 98 px wide.\n\nFailure scenario: register a 20-character pseudo (tested with 'WwMmWwMmWwMmWwMm50Wq') and view the home page at 100 % text.\n- At 1440×900, 'Aide' sits under the FR select and the pseudo button.\n- At 1251–1300 px, 'Classement' and 'Aide' sit under the select.\n- At 681 px, the 'Plus' button sits under the FR select.\n\nIt is the same root cause as the previous finding: px breakpoints instead of measuring overflow, or capping the user button tighter.\n\nEvidence: review/hdr-longpseudo-1440.jpg, hdr-longpseudo-681.jpg, hdr-longpseudo-1251.jpg.\n\nThe A12 captures used a short test pseudo, so they did not reveal this."
  },
  {
   "severity": "medium",
   "title": "Card portraits pull three.js (≈246 KB gz) and block the main thread for seconds on Home, Roster and Draft",
   "file": "src/ui/headshot.js",
   "line": 108,
   "criterion": "Performance traps (W-062 A5 portraits 'rendered offscreen once per look'); initial-experience responsiveness",
   "detail": "Any ScientistCard that comes within 240 px of the viewport (`rootMargin` at ScientistCard.jsx:40) triggers `import('./headshotRenderer.js')`. That chunk imports `three` and `three/visual` (headshotRenderer.js:5-6, the `effects-*.js` chunk: 859 KB raw, about 246 KB gz). It then builds and renders full avatars plus a WebP encode, one per card, on the main thread. Before the lot, Home and Roster did not load three.js at all.\n\nMeasured on a fresh profile at 1440×900, headless SwiftShader:\n- Roster: 16 renders, 8.3 s of long tasks in total (longest 2.4 s, then about 300 ms each).\n- Home, after scrolling to the carousel: 8 renders, 6.3 s of long tasks (longest 2.9 s).\n\nThe same happens in the Manager draft pool, with 16 cards rendered while the pick timer is running. The Arena EndScreen MVP card can also open a second WebGL context while the 3D view is still alive.\n\nFailure scenario: a low-end phone on its first visit opens Scientifiques or a draft. Scrolling and taps lag for several seconds. In a draft, a delayed click can let the turn time out into an auto-pick. On the home page, about 246 KB gz of extra download is spent as soon as the user scrolls.\n\nPending: measurement on a real GPU or phone. Evidence: review/probe-perf.json."
  },
  {
   "severity": "low",
   "title": "Initial payload grew about 10 % for JS and about 3× for CSS",
   "file": "src/styles.css",
   "line": 1,
   "criterion": "Performance traps (initial bundle size)",
   "detail": "The same vite build was run on a scratch copy of ce2cb1e and on the lot, and the files loaded at startup were compared.\n- Initial JS (entry plus modulepreloads): 811 KB raw at ce2cb1e versus 894 KB raw in the lot.\n- `index-*.js`: 144.2 KB gz → 163.6 KB gz.\n- `index-*.css`: 34 KB → 97.6 KB raw (7.7 KB gz → 21.0 KB gz).\n\nAudio code stays out of the initial bundle (the loader chunk is unchanged). No budget is defined, so this is reported as information. The A12 smoke does not track it."
  },
  {
   "severity": "low",
   "title": "Self-hosted fonts served with `cache-control: no-cache`",
   "file": "server/index.js",
   "line": 177,
   "criterion": "Performance traps (fonts)",
   "detail": "`/fonts/*.woff2` have unhashed names, so the static handler sends `no-cache` with a weak ETag (checked with curl on port 8793).\n\nFailure scenario: every page load revalidates the 2 preloaded fonts and every other font face used (304 round trips) before text can switch to the final font. Google Fonts files used to be cached for a long time.\n\nThe fix belongs to the platform lot's server code, or to fingerprinting the font file names. Low impact."
  },
  {
   "severity": "low",
   "title": "Arena HUD at 130 % text: minimap overlaps the player/stamina block on desktop",
   "file": "src/styles.css",
   "line": 545,
   "criterion": "W-045 A8 (text size everywhere); A7 HUD layout without overlap",
   "detail": "`.minimap` is placed with `bottom: 100px` in fixed px. `.hud-me` (styles.css:497) is sized in rem, so it grows taller with the text scale.\n\nAt 130 %, 1366×768 and 1280×720:\n- player block 'me' spans y 660–752 at 1366×768;\n- the minimap ends at y 668 (8 px overlap);\n- at 100 % there is a 4 px gap.\n\nThe touch HUD at 844×390 and 740×360 is clean at 130 %.\n\nEvidence: review/hud-1.3-1366x768.jpg, hud-1-1366x768.jpg."
  },
  {
   "severity": "low",
   "title": "'Jouer maintenant' ignores and overwrites the remembered Manager flow",
   "file": "src/pages/Home.jsx",
   "line": 50,
   "criterion": "W-062 A4/A6 (remembers the last mode; consistent CTA semantics)",
   "detail": "`playNow = () => launch(prefs.mode)` calls `quickPlayPlan` with its default `flow = 'instant'` (quickPlay.js:45). `launchPlan` then saves `managerFlow: 'instant'` (quickPlay.js:78). The Home poster button, by contrast, passes `flow: prefs.managerFlow`.\n\nFailure scenario: the user picks 'Lancer la draft complète' in the Labo hub, which stores `managerFlow = draft`. They then press 'Jouer maintenant' on Home. An instant match starts, and from then on the hub highlights 'Match instantané'.\n\nA 'Continuer' training row also overwrites the last mode with 'arena' (`remember` defaults to true)."
  },
  {
   "severity": "low",
   "title": "Route changes are silent for screen readers (no focus move, no announcement, fixed document.title)",
   "file": "src/ui/router.js",
   "line": 49,
   "criterion": "Accessibility (screen readers); A3 navigation rewrite",
   "detail": "`useHashRoute` swaps the page and scrolls to the top, but it never moves focus to `#main`, never updates `document.title` (no `document.title` anywhere in src/), and has no live region.\n\nFailure scenario: an NVDA or VoiceOver user activates 'Labo Tactique' in the nav or tab bar. Focus stays on the link and nothing announces that the page changed. After choosing a link in the phone 'Plus' sheet, focus returns to the 'Plus' button on the old tab bar.\n\nThe old router behaved the same way, but A3 rewrote the router and navigation without addressing it."
  },
  {
   "severity": "low",
   "title": "Some acceptance fixes are checked by source-text greps, and the broken header states have no test",
   "file": "tests/ui-ux-fixes.test.js",
   "line": 113,
   "criterion": "Definition of done: behaviour tests in tests/*.test.js, not source-text greps",
   "detail": "Several checks read source files instead of exercising behaviour:\n- The Leave-button `#[object Object]` fix is asserted with `doesNotMatch(readFileSync(ManagerRoomPage.jsx), /onClick=\\{leave\\}/)`.\n- The `.btn.cyan` fix is a CSS regex (line 48).\n- The Bench TXT removal (line 89) and the dead-code checks (lines 127-129) are greps.\n- tests/ui-a11y.test.js, ui-design-system.test.js and ui-sounds.test.js also parse source or CSS text.\n\nThe defects found by this review are not covered by any test or smoke: header overlap at larger text scale or with a long pseudo, HUD at 130 %, and portrait cost."
  },
  {
   "severity": "low",
   "title": "Help: `aria-label` on a generic span is not reliably exposed",
   "file": "src/pages/Help.jsx",
   "line": 42,
   "criterion": "Accessibility (screen readers)",
   "detail": "The camera row without mouse look renders `<span className=\"muted\" aria-label={t('controls.none')}>—</span>`. ARIA forbids naming the generic role, so many screen readers read the dash, or nothing, instead of 'Aucune' / 'None'.\n\nFix: use visible text, or sr-only text plus an aria-hidden dash."
  },
  {
   "severity": "low",
   "title": "Known open UX issue: on a phone, the Arena lobby puts the scientist picker after the 10 slots and the kick-off button",
   "file": "src/pages/arena/ArenaRoomPage.jsx",
   "line": 97,
   "criterion": "W-062 A12 / A7 (overflow and phone layout items)",
   "detail": "This was reported as left open at lot stage 3 and is still unaddressed.\n\nFailure scenario: at 390×844 the player must scroll past both team cards and the options card to choose a scientist. The kick-off button is reachable before the scientist is chosen.\n\nThis is a UX issue, not a functional bug."
  }
 ]
}
```
