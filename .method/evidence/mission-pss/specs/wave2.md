# Mission "Pro Scientific Soccer" — Wave 2 lot specifications

Base commit for every wave-2 worktree: `sprint-8` at `2ee265a` (wave 1 fully merged: W-061 brand, W-060 controls,
W-055/W-056 engine, W-057 render, W-058/W-041/W-059 audio; 626 tests green, build green).
The **Common rules of `specs/wave1.md`** apply unchanged (work only in your worktree with absolute paths; node_modules
junction; never edit `C:/Users/gllme/0-DEV/Scientific_Football_Manager_5v5` (main repo) nor `.method/`; no push; commit
at the end of each stage on your lot branch; FR/EN parity; behaviour tests; no real wait > 5 s in npm test; D-001;
Vision: no cards, same stat budget; compatibility ids `ll.*`, `__ll3d`, `__llGame`, `__llLocal`, `__llAudio`,
`data/lableague.json`; evidence JPEG < 200 KB under `scratchpad/evidence/<lot>/`; final report per Common rule 7).

Wave-1 facts every lot must respect:
- **Tactics calibration lock**: `shared/action/tactics.js` `TACTICS_VERSION` + `shared/manager/tactics-matrix.json` +
  `shared/manager/estimate.data.js` are checked by `tests/tactics-matrix.test.js`. ANY behaviour change in
  `shared/action/sim.js`, `shared/action/bot.js`, `shared/action/ai/*` or `shared/action/tactics.js` requires bumping
  `TACTICS_VERSION` and re-running `node scripts/calibrate-tactics.mjs --n 160 --nf 48 --workers 6 --write` (~5 min)
  and `node scripts/calibrate-tactics.mjs --estimator --n 360 --write` (~25 s). Prefer keeping new code OUT of those
  files (e.g. drills in a separate module) when it does not change match behaviour.
- **Audio**: one engine (`src/audio/engine.js`), never `new AudioContext` in a view; the audio stack must stay out of the
  initial bundle (`scripts/smoke-audio.mjs` "bundle" step). Integration guide: `scratchpad/specs/audio-integration.md`.
- **Brand**: `shared/brand.js`, `src/ui/Logo.jsx`, canvas helpers `src/ui/brandCanvas.js` (`drawBrandMark`,
  `drawWordmark`, `drawBrandLockup`, `brandMarkPath2D`); regenerate brand files with `npm run brand`.
- **Controls**: input sending lives in `src/three/inputLink.js`; pad UI navigation in `src/ui/padNav.js`
  (`usePadNavigation`, `registerPadOwner`); keys always through `useBindings()` / `kbmOf`.
- **Render**: `arenaView` plays events at render time (`render/eventTimeline.js`), replay plan in
  `render/matchMoments.js` (REPLAY = live celebration first, replay from 2.6 s — accepted by the PO-by-delegation),
  `setBrandDrawer(fn)`, `setBench`, `setLang`, budgets checked by `scripts/render-budget.mjs`.

| Lot | Worktree | Branch | Port |
|---|---|---|---|
| integ (wave-1 integration + W-050) | `C:/Users/gllme/0-DEV/pss-wt/integ` | `lot/integ` | 8792 |
| ui (W-062 + W-045 + W-044 + W-049 + W-052) | `C:/Users/gllme/0-DEV/pss-wt/ui` | `lot/ui` | 8793 |
| platform (W-064) | `C:/Users/gllme/0-DEV/pss-wt/platform` | `lot/platform` | 8794 |

## File ownership (wave 2)
- **integ**: `src/three/arenaView.js`, `src/three/visual/stadium.js` + `jumbotron.js` (brand drawing only),
  `src/three/visual/overlays.js` (bubbles), `src/pages/manager/MatchView.jsx` (audio/commentary/3D wiring — NOT its
  visual restyle), `src/pages/arena/ArenaGame.jsx` (bubbles, Training drill buttons — small hunks),
  `src/render2d/pitch.js` (brand watermark), `shared/rooms/arenaRoom.js` (drill kinds), a new pure module for drills
  (e.g. `shared/action/drills.js`, keep `sim.js` untouched unless unavoidable), `src/pages/arena/training.js`,
  `src/audio/*` (integration fixes only), `src/ui/bindings.js` + `src/three/controls.js` (mute as a bindable action),
  `scripts/smoke-audio.mjs` (Manager step update), tests.
- **ui**: `src/styles.css`, `src/ui/**` (except `padNav.js` logic, `bindings.js`; may restyle), `src/pages/**`
  visual/JSX structure (keep logic and data flow; for `MatchView.jsx` only class names/layout outside the 3D/audio
  wiring; for `ArenaGame.jsx` the HUD layout + `TouchControls` + EndScreen layout), `src/App.jsx`, `index.html` (fonts
  preload only — the brand splash stays), `public/fonts/**`, `LICENCES.md` (fonts section), `server/index.js` CSP font/
  style sources only, `src/i18n/*`, `shared/challenges.js` (pure helpers for W-049), `shared/data/enrichment.js`
  (`potentialSynergies` for W-052), tests.
- **platform**: `server/**` (except CSP lines owned by ui, and keep `htmlTransform`/byte-range logic intact),
  `shared/lobby.js`, `shared/profile.js`, `src/net/**`, `src/store/session.jsx` (profile delta push, session-loading
  state — keep the audio settings sync intact), `deploy/**`, `Dockerfile`, `.dockerignore`, `.env.example`,
  `package.json` scripts/engines (not name/version), new `scripts/ci-local.mjs`, `scripts/backup-offsite.mjs`,
  `scripts/load-test.mjs`, new legal pages `src/pages/legal/*.jsx` + a minimal route hunk in `src/App.jsx` + footer link,
  new `docs/PRODUCTION.md` (French), tests.

---

## LOT integ — wave-1 integration + W-050
- **I1 Audio single owner** — apply `scratchpad/specs/audio-integration.md` §2 (arenaView) and §3 (MatchView) exactly:
  `createMatchAudio` per match, events at render time, replay "TV" filter + replayed ball sounds, listener pose
  panning, kickoff/half-time whistles, penalty hush, team-side crowd reactions, post clang; MatchView creates ONE match
  audio passed to the 3D view (fix audio B1: `window.__llAudio.debug().owners === 1` with the 3D view open, one horn per
  goal), Manager commentary + barks + `<Subtitles placement="pitch">`, report jingle via `loadAudio()`; delete
  `createSfx`/`NOOP_NAMES`/the `visual/index.js` re-export once both call sites are migrated (audio B11); update the
  Manager step of `scripts/smoke-audio.mjs` (§5) and make it pass.
- **I2 Player voices in 3D** — `showBubble(slot, text, ms)` in the arenaView API (sprite above the avatar ~1.5 s +
  accessible text mirror, FR/EN), wired from `useMatchCommentary`'s `onBubble` in Arena and Manager; lip-sync pulses on
  the avatar mouth bones (`mouthO`/`mouthS`) from utterance boundary events when available (graceful no-op otherwise).
- **I3 Brand in 3D** — LED ribbons, jumbotron idle screen and centre-circle decal drawn with `brandCanvas.js` via
  `setBrandDrawer` (and the stadium LED texture); Manager 2D pitch watermark; no remaining "LAB LEAGUE" or French-only
  strings in 3D textures (FR/EN by `lang`); keep render budgets (`scripts/render-budget.mjs` low/medium/high green).
- **I4 W-050** (record `.method/work/W-050.html`) — on-demand Skills situations (ball facing a defender / near a wall)
  and Defence situations (opposing carrier facing the player) in the training room; accepted only in training and only
  in phases play/kickoff/setpiece (fixes map/backlog.md §6 B4); training objectives detect them; FR/EN; tests
  (refused outside training, refused in goal/halftime phases, placement correct).
- **I5 Manager 3D end to end on the new engine + new renderer** — verify and fix: real arena snapshots, `ev.ts`
  replay scaling at ×1/×2/×4, skill choreography visible, celebrations/dejection, substitutions visible on the bench
  (`setBench`) and avatar swap without hitch, pause freezes 3D, report screen silences the crowd. Headless check with
  speed sampling (median ≥ 4 m/s) + 3 screenshots.
- **I6 Mute as a bindable action** (controls follow-up): `mute` action in `controls.js`/bindings with default `KeyM`,
  shown in help and remappable; the audio engine yields to the binding.
- **I7** All smoke scripts green on port 8792: `smoke-browser`, `smoke-audio`, `smoke-input`, `smoke-brand`,
  `smoke-uat2` (td002,td003,td006,td007,td008,w033,w037,w038,w039), plus `npm test` / build.

## LOT ui — W-062 Interface premium (+ W-045, W-044, W-049, W-052)
Read `scratchpad/map/ui-brand.md` fully and the records `.method/work/W-062.html`, `W-045.html`, `W-044.html`,
`W-049.html`, `W-052.html`.
- **A1 Design system**: tokens (spacing 4 px scale, radii, elevation, z-index, motion durations/easings, rem type scale,
  `color-scheme: dark`, safe-area insets, `100dvh`), primitives in `src/ui/` (Button, IconButton, Tabs with arrow keys,
  Segmented with roving tabindex, Chip, Dialog with focus trap/initial/restore focus and `role=dialog` on the panel,
  Tooltip, Progress, LevelBadge, SectionHeader, TableWrap), SVG icon set replacing emoji in navigation, kickers, camera
  bar, controls actions, loadout types, mode cards (crests may stay emoji), `color-mix()` instead of the `HEX` map,
  inline styles reduced (shared patterns moved to classes).
- **A2 Typography**: self-hosted OFL fonts in `public/fonts/` (download from the official Google Fonts GitHub repos —
  OFL — into a fresh scratch dir first, verify licence, then copy woff2 latin + latin-ext subsets): display for titles
  (Unbounded or keep Orbitron), UI condensed (Saira Condensed), numbers (Saira or Chakra Petch, tabular-nums), body
  (Inter); `@font-face` + preload of 2 critical files; Google Fonts links and CSP Google domains removed;
  `LICENCES.md` fonts section; canvas text (3D, share card) waits for `document.fonts`.
- **A3 Header and navigation**: `Logo` component, real `<a href="#/…">` links, no clipping at 360 px (header-right),
  overflow "Plus" menu between 681 and 1250 px, bottom tab bar ≤ 680 px; page transitions with the View Transitions
  API (fallback `rise`); staggered grid entrance; `html.reduced-fx` class mirrors the app setting (CSS animations
  honour it). Pad navigation (`padNav.js`) must keep working on every new control (test with `scripts/smoke-input.mjs`
  N1–N3).
- **A4 Home**: hero with the animated logo and ONE primary CTA "Jouer maintenant" (instant Arena vs bots with auto
  kick-off, remembers the last mode) + "Choisir un mode"; mode posters with key art; status strip (grade/level/XP bar,
  daily challenges with direct "Go" buttons = W-049 A1, "Continuer" card); accessible roster carousel (scroll-snap).
- **A5 Scientist cards** (FIFA-like, `src/ui/ScientistCard.jsx`, sizes S/M/L, 5:7): domain gradient frame, cosmetic foil
  hook (for RPG later, `foil` prop), 3D headshot portrait rendered offscreen once per look and cached (memory +
  IndexedDB) with initials fallback, best-role fit %, role code, archetype icon, 6-stat grid from `useMyPlayer`, 2
  equipped power-up chips, flip back with bio and 4 power-ups; states hover tilt/selected/taken/mine; used in Roster,
  Draft pool, Arena lobby picker, Setup bench, Report/EndScreen MVP, Home star of the day.
- **A6 Flows**: Manager "Match instantané" (auto-draft + auto line-up + kick-off) as the first-time default with "Draft
  complète" available; one `ScoreBug` component for MatchView, ReportView, Arena HUD and EndScreen (report shows the
  score once); same CTA semantics for both modes.
- **A7 UX bugs** of `map/ui-brand.md` §5.1–§5.6 fixed (Leave button `#[object Object]`, U+FFFD in tipFouls,
  `.btn.cyan`, `mt4`, `.swatch` conflict, hard-coded French strings, synergy names from data, join-by-link
  timeout/cancel, Club form stale data, session-loading state, scroll jumps on same-page hash changes, local day for
  star of the day, Arena lobby custom stats, a11y items, overflow items, dead code, Bench TXT into catalogs, ArenaHub
  controls card with pad glyphs, and the sticky header that overlaps the room bar ("Quitter", room code) after the Manager kick-off auto-scroll — seen in the wave-1 smoke capture 12-match-3d.png).
- **A8 W-045**: colour-blind option (team fallback colours + patterns: solid/dashed ground rings, circle/square minimap
  markers — the 3D marker needs a small `setTeamPatterns(on)` in arenaView: coordinate by adding the method in a minimal
  hunk and list it as a cross-lot edit), text size 100/115/130 % applied everywhere (rem), visible focus everywhere,
  secondary text contrast ≥ 4.5:1 (scripted contrast check on main screens), off by default with no rendering change.
- **A9 W-044**: floating joystick in the left half, contextual buttons (Shoot→Tackle, held Pass→Press — fix touch
  `passHeld`), sizes S/M/L (≥ 56 px at M) persisted, camera button, rotate-to-landscape prompt, optional
  `navigator.vibrate`, native non-passive touch listeners, no keyboard/pad regression, layout without collisions on
  landscape phones (360–414 px tall) using safe areas.
- **A10 W-049 and W-052**: challenge CTA preselecting level/strategy through room opts or one-shot state; end-of-match
  challenge recap with a pure `diff(before, after)`; draft synergy badges via pure `potentialSynergies`; 3 saved game
  plans in `ll.tactics`; fix strategy overwrite on remount (map/backlog.md §6 B3).
- **A11** UI sounds wired through the audio engine hook (`uiSound`/hook from `src/audio`), hover/click/confirm/back/
  toggle/error, respecting mute/volume/reduced audio and the initial-bundle constraint.
- **A12 Evidence**: scripted screenshots of every main screen at 1440×900, 1280×720, 768×1024 and 390×844 (JPEG < 200 KB)
  + automated "no horizontal overflow" check on each; FR and EN; all existing smoke scripts still green.

## LOT platform — W-064 Préparation à la production
Read `scratchpad/map/platform.md` fully and `.method/work/W-064.html`.
- **A1** Bugs B1–B16 of `map/platform.md` §6 fixed (profile frame size/deltas, login lockout, TRUST_PROXY default +
  documented, botClub/room.list/back-pressure (botClub may already be sanitised by W-055 — verify), stale ELO, URIError
  400, room quotas, client queue/welcome reset, guest suffix sent as a flag and rendered client-side FR/EN, listen error
  handling, deleted users scrubbed from matches, HSTS/compression doc, socket close on password change, Arena
  leaderboard sorted by wins then goals (D-003 f), Hostinger build `--include=dev`, docs hygiene incl. profile.html smoke
  port).
- **A2** Version: `__APP_VERSION__` + commit SHA injected at build, shown in Settings/footer, returned by `/api/health`
  and `welcome`; protocol version in `hello/welcome` → client shows "Nouvelle version — recharger" on mismatch.
- **A3** Health enriched (lastSaveAt/lastSaveError → 503, event-loop lag, memory, rooms, version), JSON-lines logger with
  levels (no secrets), configurable limits via env (WS per IP ≥ 16 default, API/auth limits, MAX_ROOMS), PID lock file +
  fsync in `writeAtomic`, pre-migration backup ordering, data `version` + `migrate()` scaffold (for RPG), pre-compressed
  `.br/.gz` static assets with `Accept-Encoding` negotiation compatible with the byte-range path (or documented Nginx
  gzip — choose and justify), ETag/Last-Modified for non-hashed files, `Permissions-Policy`, `COOP`.
- **A4** Ops kit: `deploy/nginx.conf` (WS upgrade, X-Forwarded-Proto, gzip, HTTP→HTTPS), `deploy/ecosystem.config.cjs`
  (fork, 1 instance), systemd unit sample, Docker/.dockerignore fixes, `scripts/backup-offsite.mjs` template
  (rclone/S3 via env, not executed), `scripts/ci-local.mjs` (test → build → method validate → test server → smoke
  subsets → exit code), `scripts/load-test.mjs` (N Manager/Arena rooms in-process on the NEW engine: event-loop lag, CPU;
  numbers recorded), Node engines `>=22` + `.nvmrc`.
- **A5** Legal drafts FR/EN as pages (mentions légales with PO placeholders, confidentialité: pseudos, IP,
  localStorage strictly necessary, retention, rights, no third-party fonts once self-hosted; licences page rendering
  `LICENCES.md`/`src/audio/assets/CREDITS.json`), linked from the footer.
- **A6** `docs/PRODUCTION.md` (French): architecture, environment variables, deploy steps (Hostinger VPS/Cloud, Docker),
  backups/restore, monitoring, capacity numbers measured, security checklist, and the explicit list of actions that
  only Guillaume can do (domain, DNS/TLS, hosting account, off-site backup account, uptime monitor, GitHub CI credits or
  self-hosted runner, physical gamepad/tablet/real GPU checks, voice checks per OS, listening to the 3 held crowd
  recordings, colleagues' consent, legal identity, Higgsfield TD-005, PWA install on devices, acceptance UAT-001).
- **A7** Tests for each fix; `npm test`, build green; `scripts/ci-local.mjs` runs green on port 8794.
