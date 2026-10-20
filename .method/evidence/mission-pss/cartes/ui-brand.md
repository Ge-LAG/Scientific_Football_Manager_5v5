# UI, design system and branding audit (branch `sprint-8`)

Read-only audit. No project files were modified.

Files read in full: `index.html`, `public/favicon.svg`, `src/main.jsx`, `src/App.jsx`, `src/styles.css`, `src/ui/*` (components, profile, CamBar, ControlsPanel, LoadoutPicker, Rematch, StatsEditor, bindings, reducedFx), all `src/pages/*.jsx`, `src/pages/manager/*.jsx`, `src/pages/arena/ArenaHub.jsx`, `ArenaRoomPage.jsx` and `ArenaGame.jsx`, `src/i18n/index.jsx`, `fr.js` and `en.js`, `package.json`, `server/index.js` and `README.md`.
Read for context: `src/store/session.jsx`, `src/game/GameProvider.jsx`, `src/net/connection.js`, `src/net/reload.js`, `src/audio/voice.js`, `shared/rooms/managerRoom.js` (head), `tests/i18n.test.js`, the smoke scripts (brand checks), `.method/work/W-042/043/045/049` and the smoke screenshots in `smoke-out/`.

Checks I ran:
- A Node script compared the FR and EN catalogues: 768 keys each, full parity, every dynamic key family present.
- It also listed keys that no code uses and scanned the catalogues for U+FFFD.
- A grep found every brand occurrence and every `ll.*` storage key.

---

## 1. Current design system

### 1.1 Tokens (`src/styles.css:2-9`, theme "Neon Glassmorphism Lab")

| Group | Tokens |
|---|---|
| Backgrounds | `--bg #050508`, `--bg-panel #0a0a12` (1 use), `--bg-card #0f0f1a` (1 use: `<option>` bg), `--surface #1a1a2e` (0 uses) |
| Neon accents | `--cyan #00f0ff`, `--magenta #ff00e5`, `--lime #b8ff00`, `--coral #ff3366` (36 uses), `--violet #8b5cf6` (9), `--gold #ffd700` (66) |
| Text | `--white #f0f0f0`, `--muted #8a93a6` |
| Glass | `--line rgba(0,240,255,.15)`, `--glass rgba(16,24,56,.62)`, `--glass-strong rgba(16,24,56,.82)` |
| Shape | `--radius 16px` (1 use, cards only), `--shadow` (outer shadow plus inset top highlight) |
| Fonts | `--f-title Orbitron`, `--f-ui Rajdhani`, `--f-num Chakra Petch`, `--f-body Inter` |

Not tokenised:
- Spacing (raw px everywhere).
- Radii: 6, 7, 8, 9, 10, 11, 12, 14 and 999 px are hard-coded per class.
- z-index: header 50 (`:31`), arena-root and Bench 100 (`:175`, `Bench.jsx:273`), modal 200 (`:116`), toasts 300 (`:118`).
- Durations and easings.

Backgrounds:
- `body::before` (`:13-14`) paints three radial glows (cyan, magenta, lime) over a diagonal gradient.
- `body::after` (`:15-16`) draws a 48 px cyan lab grid, masked top and bottom.

Colour-handling quirk: `components.jsx:16` keeps a `HEX` map from `var(--x)` to hex, because `StatBar` builds `${c}88` gradients by string concatenation. `color-mix()` is already used elsewhere (`.chip :99`, `.lo-item :233-234`) and would remove that map. There is also small drift: `#8a93a8` in `ControlsPanel.jsx:12` versus `--muted #8a93a6`.

### 1.2 Typography

- **Loading:** `index.html:10-12` loads 4 Google families (Orbitron 600/800, Rajdhani 500/600/700, Chakra Petch 500/700, Inter 400-700) with `display=swap`, from the Google CDN.
  - The CSP explicitly allows `fonts.googleapis.com` and `fonts.gstatic.com` (`server/index.js:20`).
- **Weights requested but not loaded** (the browser substitutes the nearest weight):
  - `.h2` uses Orbitron 700 (`:46`).
  - `.lo-key`, `.stat-budget`, `.archetype-badge`, `.pcard .name` and `.hud-pus .hud-pu` use Rajdhani 800.
  - Many inline `fontWeight: 800` use Inter, but only 400-700 is loaded.
- **Type scale:**
  - `.hero-title` clamp(34px, 6.5vw, 72px) in a cyan→magenta→lime gradient (`:123`).
  - `.h1` clamp(24, 4vw, 38) uppercase cyan with glow (`:45`).
  - `.h2` 20 px uppercase (`:46`).
  - `.kicker` 12 px, tracking 2 px (`:47`).
  - `.lead` 15 px (`:48`).
  - `.small` 12, `.tiny` 11 (`:49`).
  - `.num` Chakra Petch 700 (`:50`).
- **No `rem` anywhere:** about 90 px font sizes in CSS and JSX, plus **321 inline `style={{…}}` objects** in `src/pages`, `src/ui` and `App.jsx`. The text-size option of W-045 (100/115/130 %) therefore needs a migration to `rem` (or a root `font-size` driven by a setting).

### 1.3 Layout utilities (`:52-57`)

- `.row` is a wrap flex with gap 12, plus `.between`, `.nowrap` and `.col` (gap 10).
- `.grid` (gap 16) with `.g2`, `.g3`, `.g4` and `.auto-fill` (minmax 210 px).
- Margins: `.mt8`, `.mt16`, `.mt24`, `.mb8`, `.mb16`, `.mb24`. There is no `.mt4`, but two places use it (see 5.1).
- `.page`: max 1320 px, padding 24/20/48, `rise` entrance (`:40`). `.page.mid` is 1040 px and `.page.narrow` 760 px.
- `.split` is forced to one column at ≤1000 px with `!important` (`:207`).

### 1.4 Components

**CSS components:**
- `.card`: glass, blur 16, `--line` border, radius 16. Modifiers: `.clickable` (hover lift −3 px plus cyan glow), `.elevated`, `.tight`, `.selected`, `.disabled` (`:60-65`).
- `.btn` (`:69-81`): Rajdhani 700 uppercase, radius 12.
  - Variants: `primary` (cyan gradient), `magenta` (magenta→violet), `lime`, `gold`, `danger`, `ghost`.
  - Sizes: `small`, `big`, `block`, `icon`.
  - Also `.linkbtn`.
  - **There is no `.btn.cyan`, but one place uses it** (see 5.1).
- Forms (`:84-96`): `.input`, `.select`, `.label`, `.code-input` (Orbitron 30 px, tracking 12), `.error`, `.success` (unused), `.seg` (segmented control), `.swatch` (**defined twice**: `:94-95` round, then `:315-317` square; the later one wins), `.range`.
- Elements (`:99-113`): `.chip` (currentColor tinted), `.badge`, `.avatar` with `.num-tag`, `.statbar`, `.pill-tabs` (unused), `.table` with `tr.me`, `.progress` (cyan→lime XP bar), `.spinner`, `.kbd`, `.dot`.
- `.modal-back`, `.modal` and `.toasts` (`:116-119`).
- Page-specific blocks:
  - Home: `.hero`, `.hero-title`, `.hero-sub`, `.mode-card` (radial currentColor blob `::after`), `.ticker` (overflow hidden, **no animation**).
  - Players: `.pcard` (4 px top bar in `--pc`), `.prow`.
  - Pitch and match: `.pitch-wrap`, `.mv-pitch`, `.scoreboard`, `.crest`, `.feed`, `.feed-item`, `.pu-btn`, `.strat-btn`, `.goal-flash`.
  - Draft: `.draft-pool`, `.draft-card`, `.turn-banner`.
  - Arena HUD (`:175-204`, `:253-271`).
  - Camera bar (`:218-227`), loadout (`:230-250`), controls UI (`:274-291`), locker room (`:294-321`), stats editor (`:327-347`).

**React components** (`src/ui/components.jsx`):

| Component | Location | Notes |
|---|---|---|
| `Card` | `:8-11` | Adds `role="button"`, `tabIndex` and Enter/Space handling when `onClick` is set |
| `Kicker` | `:13` | |
| `StatBar` | `:17-26` | Auto colour ≥80 lime, ≥65 cyan, else coral |
| `RadarChart` | `:28-43` | SVG, 9 axes from `ATTRS`, optional dashed magenta compare polygon |
| `Avatar` | `:46-54` | **Two initials in a coloured circle**, plus `num-tag` |
| `PlayerCard` | `:56-73` | Position chip, archetype badge, avatar 70, name, domain, role fit, slogan, trait chips |
| `PlayerRow` | `:75-84` | |
| `Crest` | `:86-89` | **Emoji** crest in a coloured rounded square |
| `Seg` | `:91-93` | `role="radiogroup"` of `role="radio"` buttons, **no arrow-key navigation** |
| `Modal` | `:95-102` | Esc and backdrop close; **no focus trap, no initial or restored focus**; `role="dialog"` sits on the backdrop |
| `Spinner` | `:104` | |
| `ToastProvider` / `useToast` | `:107-113` | `aria-live="polite"`, max 5, default 3.8 s |
| `fmtClock` | `:115` | **Unused export** |
| `fmtSec` | `:116` | |
| `GuestName` | `:119-128` | |

Other UI components:
- `src/ui/profile.jsx`: `useMyPlayer` (applies `statAlloc`), `ArchetypeBadge`, `RoleFit` (best role %, or all roles as bars).
- `src/ui/CamBar.jsx`: emoji `CAM_ICONS` at `:5`.
- `src/ui/LoadoutPicker.jsx`: emoji `TYPE_ICON` at `:5`; always exactly 2 picks, newer replaces older.
- `src/ui/Rematch.jsx`, `src/ui/StatsEditor.jsx`, and `src/ui/ControlsPanel.jsx` (visual keyboard, rebinding, gamepad).

There is no Tabs, Tooltip, Icon, Button or Table component. Pages compose class names and inline styles directly, and icons are **emoji** everywhere (they render differently on Windows, macOS and Android).

### 1.5 Motion

- **Keyframes** (`:22-27`): `pulse`, `glow`, `rise`, `pop`, `slideIn`, `spin`.
- **Uses:**
  - Page entrance `rise .35s` (`:40`).
  - Hover lift on cards and buttons.
  - `slideIn` on toasts and feed items.
  - `pop` on the goal flash, set-piece banner and emotes.
  - `glow` on my draft turn and ready power-ups.
  - `pulse` on the replay badge and inline "waiting" texts (`ManagerRoomPage.jsx:71,84,96`, `SetupView.jsx:31`, `ArenaRoomPage.jsx:73`).
- **Reduced motion:**
  - A global CSS kill switch under `prefers-reduced-motion` (`:215`).
  - The 3D effects use `reducedFxOn(settings)` (`src/ui/reducedFx.js:2`, setting `reducedFx`).
  - The CSS animations ignore the in-app `reducedFx` setting: no root class is applied.

### 1.6 Responsive behaviour

| Breakpoint | What changes |
|---|---|
| ≤1000 px | `.g3` and `.g4` go to 2 columns; `.split` goes to 1 column (`:207`) |
| ≤900 / ≥901 px | Locker room switches between 1 and 2 columns, with a sticky preview at ≥901 (`:303-305`) |
| ≤760 px | `.hud-team` moves to the top, power-up buttons shrink to 76 px (`:271`) |
| ≤680 px | Header wraps (nav on its own scrollable row), all grids go to 1 column, `.hud-feed` is hidden (`:208-214`) |
| ≤640 / 560 / 520 px | Camera labels, loadout grid, keyboard keys and stat rows adapt |

Viewport handling:
- `.app` uses `min-height: 100vh` (not `dvh`).
- `.mv-pitch canvas` uses `100svh` (`:146`).
- `index.html:5` sets `viewport-fit=cover`, but no `env(safe-area-inset-*)` is used, so notch and home-indicator overlap is possible in the Arena HUD on iOS.

### 1.7 Theme

- Dark only.
- `<meta name="theme-color" content="#050508">` (`index.html:8`).
- **No `color-scheme: dark`**, so native controls (select popups, checkboxes, number and colour inputs, Firefox scrollbars) may render light.
- No light theme is planned; this is fine for the neon universe.

### 1.8 Accessibility (current)

Good:
- Global `:focus-visible` cyan outline (`:21`), plus gold outlines on many custom controls.
- Avatars and crests are `aria-hidden`.
- Labels on most inputs.
- `aria-pressed` and `aria-checked` on toggles.
- `role="status"` on the HUD score and `aria-live` on the feed.
- `document.documentElement.lang` follows the language (`i18n/index.jsx:27`).
- Reduced motion is respected.

Gaps:
- The modal has no focus management.
- `Seg` has no roving tabindex or arrow keys.
- Navigation uses `<button>`s, not links (`App.jsx:80`), so there is no "open in new tab" and no link semantics. The brand is a `div role="link"` (`:79`).
- Clickable non-buttons:
  - Home ticker avatars are `div onClick` (`Home.jsx:91`).
  - Leaderboard `tr onClick` (`Leaderboard.jsx:23`).
  - Lobby code `div onClick` (`ManagerRoomPage.jsx:65`; a real button exists next to it).
- 11 px `.tiny` muted text is used for important help.
- No skip link.

### 1.9 i18n system

- `src/i18n/index.jsx`: FR by default (never browser-detected, enforced by `tests/i18n.test.js:52-56`), persisted in `ll.lang` (`:10`, `:28`).
- `translate(lang, key, params)` (`:13-23`) handles `{name}` parameters, `.one`/`.other` plurals and falls back to FR, then to the key.
- `I18nProvider` exposes `t`, `fmtDate` and `fmtNum`.
- Catalogues: `fr.js` and `en.js`, 768 keys each, 100 % parity. `tests/i18n.test.js` enforces parity, matching parameters, static keys used in code, and dynamic key families.
- Language is also saved to the account through `onChange={saveLang}` (`App.jsx:113-119`).
- `Bench.jsx:22-41` has its **own `TXT` FR/EN dictionary** outside the catalogues.

---

## 2. Navigation map and first-minute flow

### 2.1 Router (`src/App.jsx`)

`useHashRoute` (`:27-33`) reads `location.hash`, re-renders and scrolls to the top on every `hashchange`. `navigate(p)` sets `location.hash = p`.

| Route | Component | Notes |
|---|---|---|
| `#/` | `Home` | Hero, two mode cards, daily challenges, join code, scientist of the day, account/career card, roster ticker, 4 feature tiles |
| `#/manager` | `ManagerHub` | vs bot (level, speed, length), online (quick, private, public, code), open rooms (polled every 5 s), links to Club and Help |
| `#/manager/season` | `SeasonPage` | Solo career, 3 divisions; `ll.season` |
| `#/manager/play` | `ManagerRoomPage` | lobby → `DraftView` → `SetupView` → `MatchView` (2D canvas or lazy 3D stadium) → `ReportView` |
| `#/arena` | `ArenaHub` | bot level, half length, practice, guided training module, online, rooms, controls summary |
| `#/arena/play` | `ArenaRoomPage` (lazy, pulls three.js) | `ArenaLobby` → `ArenaGame` full screen (header and footer hidden while `phase==="playing"`, `App.jsx:73`); EndScreen inside the HUD menu |
| `#/roster` | `Roster` | search, domain filter, sort (role fit, keeper, attribute) |
| `#/player/:id` | `PlayerDetail` | prev/next, radar with compare, power-ups (4), synergies |
| `#/powerups` | `PowerUps` | type and scientist filters |
| `#/club` | `Club` | name, colours, crest (grade unlocks), formation, strategy, career record |
| `#/look[/:id[/stats]]` | `LookEditor` (lazy) | Locker room: 3D preview, appearance tabs, stats editor, favourite loadout |
| `#/leaderboard` | `Leaderboard` | manager or arena, rows link to `#/u/:pseudo` |
| `#/u/:pseudo` | `Profile` | another player's profile |
| `#/profile` | `Profile` | own profile (logout, password, delete modals) |
| `#/account` | `Account` | login or register, guest name |
| `#/settings` | `Settings` | language, audio and voice, graphics and Bench link, `ControlsPanel`, cameras, help and hints |
| `#/bench` | `Bench` (lazy) | Full-screen graphics benchmark |
| `#/help` | `Help` | |
| `#/join/:code` | Spinner | Effect `App.jsx:51` calls `game.join(CODE)` |
| anything else | `Home` | |

Header (`App.jsx:77-88`):
- Brand `🧬 LAB LEAGUE 5v5`.
- 9 nav items (`:40-50`): Home, Tactics Lab, Arena, Scientists, Power-ups, My club, Locker room, Leaderboard, Help.
- Right cluster:
  - "● Back to match" when a room is joined and the path does not contain `/play`.
  - FR/EN `<select>`.
  - Login button, or `👤 pseudo`.
  - ⚙ Settings.

Footer: `t("footer.text")` (`App.jsx:90`).

There is no route to Settings, Profile, Account or Bench in the nav: they are reached only from the header buttons and from links inside pages.

### 2.2 Message and event vocabulary seen in the UI layer

- **Client → server** (`game.send` / `conn.send`):
  - Rooms: `room.create {mode, opts}`, `room.quick`, `room.join {code}`, `room.leave`.
  - Manager: `m.club`, `m.bot {level}`, `m.start`, `m.pick {id}`, `m.autopick`, `m.autodraft`, `m.loadout {id, ids}`, `m.setup {lineup, formation, strategy, ready}`, `m.cmd {cmd:{type: strategy|powerup|sub|talk, …}}`, `m.pause {paused}`, `m.speed {speed}`, `m.rematch`.
  - Arena: `a.opts {teams|botLevel|halfSeconds}`, `a.slot`, `a.char {charId, loadout}`, `a.loadout {ids}`, `a.start`, `a.in`, `a.switch {to}`, `a.pause {on}`, `a.drill {kind, for}`, `a.rematch`.
  - Other: `emote {e}`, `profile`, `hello`, `ping`.
- **Server → client:** `welcome`, `pong`, `room.joined`, `room.state`, `room.left`, `room.closed`, `m.init`, `m.snap {s, ev}`, `m.report`, `a.init`, `a.snap`, `a.end`, `emote`, `error {code}`, and local `conn.status`. `GameProvider.jsx:23-37` caches `m.init`, `m.report`, `a.init` and `a.end`.
- **Manager feed event types** (`MatchView.jsx:17-18`): TALK, GOAL, MISS, SAVE, TACKLE, INTERCEPT, FOUL, YELLOW, RED, DRIBBLE, PASS, POWERUP, SUB, STRATEGY, POST, PENALTY, BLOCK, HALFTIME, SECOND_HALF, END, RETURN.
- **Arena feed event types** (`ArenaGame.jsx:18`): GOAL, SAVE, TACKLE, POWERUP, FOUL, FREEKICK, PENALTY, POST, FIREWALL, SKILL, HALFTIME, SECOND_HALF, END. `EMOTE_KEY` is local.

### 2.3 First minute: a new player launches a match against bots

The visitor has no account, the language is FR, and the default settings come from `session.jsx:12`.

**A. Arena (Home "▶ Jouer contre les bots", magenta card), `Home.jsx:48`:**
1. `game.create("local","arena",{botLevel:"normal",halfSeconds:180})` runs `openConnection("local")`. The room code runs in the browser (`GameProvider.jsx:42-45`).
2. `room.joined` triggers `navigate("/arena/play")` (`GameProvider.jsx:29`). The lazy chunk (three.js) loads behind a Spinner (`App.jsx:69`).
3. `ArenaLobby` (`ArenaRoomPage.jsx:24-99`) shows two team columns of bot slots; the player already owns a slot and scientist. Nothing starts automatically in a local non-quick room, so the player **must click "⚽ Coup d'envoi !"** (`:71`), which sends `a.start`.
4. `a.init` arrives and `ArenaGame` mounts full screen (header hidden). The controls help overlay shows for 15 s (`ArenaGame.jsx:36-41`).
5. Default scheme "arrows + left hand". Kick-off.

Total: 2 clicks plus a three.js download.

**B. Manager (Home "▶ Jouer contre les bots", cyan card), `Home.jsx:36`:**
1. `game.create("local","manager",{bot:"chercheur",speed:1,autostart:true})`; the server room calls `startDraft()` after 250 ms (`shared/rooms/managerRoom.js:50`).
2. `DraftView`: a 16-pick snake draft with a 20 s timer per pick (`managerRoom.js:13`). The player picks 8, or uses "⚡ Draft automatique".
3. `SetupView`: no time limit against a bot. The player must click **"⚽ Prêt, coup d'envoi !"** (`SetupView.jsx:98`).
4. `MatchView` (2D by default) auto-scrolls to the scoreboard (`MatchView.jsx:135-141`).

Total: at least 3 clicks (Play, Auto draft, Ready), or 10 with manual picks, plus reading two dense screens before the ball moves.

**Observations for the redesign:**
- The same CTA label ("Play against bots") behaves differently: the Manager starts by itself, while the Arena stops in a lobby.
- The Manager first match has heavy friction. A first-time "Instant match" path (auto-draft plus auto line-up plus immediate kick-off, with a "learn the draft later" tip) would fix this.
- The home screen also offers 2 quick-online buttons that are enabled while `serverUp === null` (the health check has not answered yet).

---

## 3. Brand occurrences for the rename to "Pro Scientific Soccer"

### 3.1 Code, UI, HTML, server, package, README and tests (must or should change)

| File:line | Current text | Kind | Action |
|---|---|---|---|
| `index.html:6` | `<title>Lab League — Scientific Football Manager 5v5</title>` | HTML | change (also add OG and manifest tags) |
| `index.html:7` | meta description (FR only, no brand) | HTML | rewrite with the new brand |
| `index.html:16` | `<noscript>Lab League nécessite JavaScript. / Lab League requires JavaScript.</noscript>` | HTML | change |
| `src/App.jsx:79` | `🧬 LAB LEAGUE <small>5v5</small>` header brand | UI | replace with a `<Logo/>` component |
| `src/pages/Home.jsx:23` | `<h1 className="hero-title">Lab League</h1>` | UI | replace with the hero logo |
| `src/pages/manager/ReportView.jsx:73` | clipboard share text `Lab League 5v5 — …` | UI | change (use the brand constant) |
| `src/i18n/fr.js:4` | `"footer.text": "Lab League — Scientific Football Manager 5v5 · …"` | i18n | change (prefer a `{brand}` parameter) |
| `src/i18n/en.js:4` | `"footer.text": "Lab League — Scientific Football Manager 5v5 · …"` | i18n | change |
| `src/three/visual/stadium.js:141` | LED banner `"LAB LEAGUE"` (plus `"L'ARÈNE DU LABO"`) | 3D texture | change; draw the logo |
| `src/three/visual/stadium.js:142` | LED banner `"SCIENTIFIC FOOTBALL 5v5"` | 3D texture | change |
| `src/three/visual/stadium.js:197` | jumbotron `g.fillText("LAB LEAGUE", …)` | 3D texture | change |
| `src/styles.css:1` | comment `/* Lab League — thème … */` | comment | cosmetic |
| `src/three/visual/index.js:1` | comment | comment | cosmetic |
| `shared/data/enrichment.js:1`, `shared/data/powerups.extra.js:1`, `shared/manager/engine.js:2` | comments | comment | cosmetic |
| `server/index.js:1` | comment | comment | cosmetic |
| `server/index.js:102` | log `Lab League en ligne sur http://…` | server log | change |
| `package.json:2` | `"name": "lab-league"` | package | rename to `pro-scientific-soccer` (private; regenerate the lock) |
| `package.json:4` | description `Lab League — Scientific Football Manager 5v5 : …` | package | change |
| `package-lock.json:2,8` | `"name": "lab-league"` | lock | regenerated by `npm install` |
| `README.md:1` | `# ⚽🧬 Lab League — Scientific Football Manager 5v5` | doc | change, plus a line about the former name |
| `scripts/smoke-online.mjs:67` | `await P.waitFor(P.has("Lab League"))` | e2e | **must change**, or the smoke breaks |
| `Dockerfile:1`, `.env.example:1` | comments | ops doc | change |
| `.env.example:6` | `# DATA_FILE=/var/lib/lableague/lableague.json` | ops doc | keep the path (see 3.2) |
| `deploy/HOSTINGER.md:1,3,5,25,46,59,60,64,68,86,94,101,103,110,112,115-121,148,149,153` | brand plus `lableague` paths, pm2 name, nginx site, docker image and volume | ops doc | change the prose; keep or migrate the paths explicitly |
| `Vision/Vision.md:1,10,102` | brand | product doc | PO decision |

Also:
- `.method/` holds 11 files mentioning the brand; update them through the method tooling.
- `archive/` holds 14 files (old Rust and prototype); leave them.
- `dist/` holds 4 built files; they are regenerated.
- **No PWA manifest or service worker exists yet.** Create them under W-043 with the new name from the start: `name: "Pro Scientific Soccer"`, `short_name: "PSS"` or "Pro Sci Soccer".

### 3.2 Must NOT change (or change only with a migration)

- **localStorage keys:**
  - `ll.token`: `session.jsx:22,44,49,54-56`
  - `ll.club`: `:24,51,59`
  - `ll.settings`: `:25,60` and `Bench.jsx:263-264`
  - `ll.guestName`: `:26,61`
  - `ll.looks`: `:28,69,84`
  - `ll.loadouts`: `:29,70,94`
  - `ll.statAlloc`: `:31,68,89`
  - `ll.guestId`: `:116` and `net/connection.js:47`
  - `ll.lang`: `i18n/index.jsx:10,28`
  - `ll.season`: `SeasonPage.jsx:10-11`
  - `ll.challenges`: `store/challenges.js:5`
  - `ll.training`: `pages/arena/training.js:67`
- **sessionStorage keys:** `ll.lastRoom` (`GameProvider.jsx:10-11`) and `ll.reloaded` (`main.jsx:8`, `net/reload.js:4`).
- Renaming any of these logs users out and wipes club, looks, stat allocations, career, challenges and training progress. **Keep the `ll.` prefix.** If a new prefix is ever wanted, add a read-old/write-new shim.
- **`window.__llGame`** (`GameProvider.jsx:51`) is used 17 times in `scripts/smoke-online.mjs` and 9 times in `scripts/smoke-uat2.mjs`. Keep it.
- **Server data file** `data/lableague.json` (`server/index.js:23,120`) and backups `lableague-YYYY-MM-DD.json` (named from the basename; see `tests/backup.test.js:21-57`).
  - Renaming the default would start production on an **empty database**: every account lost.
  - Keep the default, or add a fallback: if the new file is missing and the old one exists, use or rename the old one.
  - The Docker volume `lableague-data`, the pm2 process and the nginx site (`deploy/HOSTINGER.md`) are operational identifiers. Rename them only in a coordinated ops step.
- **Reserved pseudo `lableague`** (`server/auth.js:8`, tested in `tests/auth.test.js:35`): keep it, and **add** `proscientificsoccer`, `pss` and `prosoccer` to `RESERVED` with a test.
- Temp-dir prefixes `lableague-` in tests (`auth.test.js:118,147,164`, `server.test.js:12`) and `ll-smoke-*` (README, `smoke.yml:22`, `smoke-browser.mjs:18`) are harmless. They can stay.
- **In-universe names are not the brand** and should stay unless the PO says otherwise:
  - "Le Labo Tactique" / "The Tactics Lab" (mode name)
  - "Labo Alpha" / "Labo Oméga" (default clubs: `session.jsx:11`, `managerRoom.js:15`)
  - "Championnat du Labo" / "Lab Championship"
  - "L'Arène du Labo", division names
  - Smoke scripts depend on "Le Labo Tactique", "Lab career" and "Laboratoire" (`smoke-browser.mjs:58`, `smoke-uat2.mjs:457-467`).

### 3.3 Recommended rename mechanics

- **One brand module**, `shared/brand.js`, exporting `{ name: "Pro Scientific Soccer", short: "PSS", legacy: "Lab League", tagline: {fr, en} }`. Consume it from:
  - `App.jsx` (via `<Logo/>`)
  - `Home.jsx`
  - `ReportView.jsx:73`
  - `server/index.js:102`
  - `stadium.js` textures
  - the W-042 share card
  - the W-043 manifest generation
- The footer becomes `t("footer.text", { brand })`. Remove the hard-coded brand from both catalogues; parameter parity stays tested.
- `index.html` is static: either edit it once, or use a tiny Vite `transformIndexHtml` plugin that injects `BRAND` (title, `og:title`, `application-name`, `apple-mobile-web-app-title`).
- Keep the brand in English in both languages (proper noun). In FR body copy, keep "football".

---

## 4. Premium redesign proposals (keeping the neon lab universe)

### 4.1 Typography (Google Fonts pairing; self-host the woff2 files)

| Role | Proposal | Why |
|---|---|---|
| Logo and display (hero, H1, scores on result screens) | **Unbounded** 700/800 (variable) | Wide, geometric, premium esports feel; more distinctive than Orbitron |
| UI and headings (nav, buttons, kickers, card names, tabs) | **Saira Condensed** 600/700/800 | Sports-broadcast condensed; **fixes nav overflow** (9 items) and long EN labels |
| Numbers (HUD, ratings, clocks, stats) | **Saira** 600/700 with `font-variant-numeric: tabular-nums` (or keep Chakra Petch) | Tabular figures stop clock and score jitter |
| Body | **Inter** (variable 400-700, keep) | Readability |

- **Alternative closer to today:** keep **Orbitron** only for the PSS monogram and wordmark, **Exo 2** for headings, **Rajdhani** for UI and **Inter** for body.
- **Self-host** the files in `public/fonts/` (the server MIME table already has `.woff2`, `server/index.js:15`):
  - `@font-face` with `font-display: swap`, latin plus latin-ext subsets.
  - `<link rel="preload">` for the 2 critical files.
  - Drop `fonts.googleapis.com` and `fonts.gstatic.com` from the CSP (`server/index.js:20`).
- Self-hosting also:
  - honours the footer promise "No personal data collected" (the Google CDN receives every visitor's IP);
  - makes the fonts available offline for W-043;
  - lets canvas textures and the share card use the brand fonts. In that case, `await document.fonts.load(...)` before drawing; `stadium.js:132` currently uses `"Segoe UI", "Arial Black"`.
- **Type scale in rem:** `--fs-xs .6875rem` (11), `--fs-sm .75rem`, `--fs-md .9375rem`, `--fs-lg 1.25rem`, `--fs-xl clamp(1.5rem,4vw,2.375rem)`, `--fs-hero clamp(2.25rem,7vw,5rem)`. W-045 can then set `html { font-size: calc(100% * var(--text-scale)) }` with 1, 1.15 or 1.3.

### 4.2 Logo and placement

- **Emblem:** a ball whose pentagon pattern doubles as a benzene hexagon or atom. Two elliptical orbits (cyan and magenta) cross the ball, a lime "electron" spark sits on one orbit, and the outline has a soft neon bloom.
- **Wordmark:** "PRO SCIENTIFIC SOCCER" in Unbounded, with "PRO" in a small lime pill. The monogram "PSS" serves narrow and icon uses.
- **Deliver as SVG** in `src/ui/Logo.jsx`, with variants `full`, `compact` and `mark`, sizes, and an `animated` prop (orbit rotation and electron trail, disabled under reduced motion).
- **Placements:**
  1. Header left: 28 px mark plus wordmark; mark only at ≤680 px.
  2. Home hero: large animated logo, revealed with a stroke-draw.
  3. **Inline SVG splash in `index.html`** before React mounts. Today the page is blank until JS loads.
  4. Arena: LED ribbon and jumbotron (`stadium.js:141-142,197`, drawn from the same SVG path through `Path2D`), centre-circle decal, kick-off and goal overlays.
  5. Manager 2D pitch: watermark in the centre circle (`render2d/pitch.js`).
  6. Result screens and the W-042 share card (1200×630).
  7. Favicon (replace `public/favicon.svg`, today a cyan disc with a magenta helix).
  8. PWA icons (192 and 512, plus maskable and Apple touch).
  9. `og:image`.
  10. Footer and `noscript`.

### 4.3 Motion system

- **Tokens:** `--ease-out cubic-bezier(.2,.8,.2,1)`, `--ease-spring cubic-bezier(.34,1.56,.64,1)`, `--dur-1 120ms`, `--dur-2 220ms`, `--dur-3 420ms`.
- **Page transitions:** use the View Transitions API (`document.startViewTransition`) in `useHashRoute`'s `hashchange` handler; fall back to the current `rise`.
- **Staggered entrance** for card grids (`animation-delay: calc(var(--i) * 40ms)`).
- **Scientist card hover:** 3D tilt from pointer-driven `--mx/--my` plus a holographic sheen (conic gradient with `mix-blend-mode: color-dodge`).
- **Count-up** for XP, ratings and score changes; an animated XP bar fill and a level-up burst on result screens.
- **Goal moment (2D Manager):** chromatic-split "GOAL" with a particle burst and a brief pitch-edge flash.
- **One reduced-motion switch:** add `html.reduced-fx` when `reducedFxOn(settings)` is true, and reuse it in CSS. Today CSS only follows the OS setting while 3D follows the app setting.

### 4.4 Hero home screen

- **Full-bleed hero:**
  - Animated background built from the existing `avatarPreview` and stadium at low quality: "Scientist of the day" in a celebration pose under a slow camera orbit. Load it lazily on idle; skip it under reduced-fx or "low" quality, and show a static poster (webp) instead.
  - Logo, tagline, and **one primary CTA "Jouer maintenant"** (instant Arena vs bots with auto kick-off; remembers the last mode).
  - A secondary "Choisir un mode" button that scrolls to the two mode posters.
- **Mode posters:** replace `mode-card` emoji with key art (rendered 3D stills): "Labo Tactique" (tactical board look) and "Arène" (stadium). Each has three buttons: Play vs bots, Quick online, More options.
- **Status strip:**
  - Grade, level and XP bar (horizontal RPG progression).
  - Daily challenges with direct "Go" buttons (W-049).
  - "Continue" card (next season matchday, last training module).
  - Online count.
- **Roster carousel:** replace the static clipped `.ticker` (`Home.jsx:91`) with a scroll-snap carousel of mini scientist cards (keyboard-accessible links).

### 4.5 FIFA-like scientist cards (`src/ui/ScientistCard.jsx`)

- **Sizes:** S (draft pool, lobby picker), M (roster), L (detail, MVP, share card). Ratio 5:7.
- **Layers:**
  1. Frame: domain colour gradient plus a **cosmetic rarity foil** tied to level or specialisation (Bronze, Silver, Gold, Holo). It is purely visual, so the "same stat budget" rule holds.
  2. **Portrait:** a 3D headshot from `avatarPreview` (`setZoom(1)` face frame, as in `LookEditor.jsx:57`), rendered offscreen once per look. Cache it as a data URL keyed by `charId + hash(look)` (memory plus IndexedDB). Fall back to today's initials `Avatar`.
  3. Top-left: **best-role fit %** large in Saira 800, role code (ATT/MIL/DEF/GB, localised) and archetype icon. Keep the project rule of "no overall", per README.
  4. Top-right: domain emblem (SVG), plus a "✎ custom stats" marker.
  5. Name plate, slogan on hover or back.
  6. **Six-stat grid** with short localised codes, e.g. VIT, FIN, DRI, VIS, TAC, FOR; goalkeepers swap FOR for RÉF. Values come from `useMyPlayer`.
  7. Two equipped power-up chips with type icons.
- **States:** hover tilt and foil, `selected` (draft pick, lobby), `taken` (desaturated plus lock), `mine` (cyan ring).
- **Flip** to the back for the adaptive bio (`composeBio`) and the 4 power-ups.
- **Accessibility:** a `button` or `a` element with an `aria-label` summarising role fit, archetype and key stats.
- **Reuse in:**
  - `Roster` (replaces `PlayerCard`)
  - `DraftView` `.draft-card`
  - `ArenaLobby` character grid (today raw inline buttons, `ArenaRoomPage.jsx:79-84`)
  - `SetupView` bench
  - `ReportView` and EndScreen MVP
  - Home star of the day
  - share card

### 4.6 Consistency and system

- **Tokens:** spacing `--sp-1..8` (4 px base), radii `--r-sm 8 / --r-md 12 / --r-lg 16 / --r-xl 24 / --r-pill 999`, elevation `--e-1..3`, z-index scale, focus ring, and team-colour helpers built on `color-mix` (drop the `HEX` map).
- **Primitives:**
  - `Button` (variants and an `icon` slot), `IconButton`
  - `Tabs` (real tablist with arrow keys), `Segmented`
  - `Chip` (tone), `Stat`, `SectionHeader` (Kicker plus action)
  - `TableWrap` (overflow-x), `Dialog` (focus trap)
  - `Tooltip`, `Progress` (XP), `LevelBadge`, `Crest`
- **One `ScoreBug`** replaces the four score displays: `MatchView .scoreboard`, `ReportView` header, `ArenaGame .hud-top` and EndScreen. The report page currently shows the score twice, in the scoreboard card and again in the result card (`smoke-out/on-04-rapport-A.png`).
- **Replace emoji with an SVG icon set** (custom sprite or `lucide-react`):
  - nav and kickers
  - `CAM_ICONS` (`CamBar.jsx:5`)
  - `ACTION_ICONS` (`ControlsPanel.jsx:10`)
  - `TYPE_ICON` (`LoadoutPicker.jsx:5`)
  - crests (`CREST_ICONS`; switch to SVG shield plus symbol)
  - mode icons
- **Unify toggles:**
  - Formation picker uses `btn small primary/ghost` (`SetupView.jsx:66`).
  - Crest picker uses buttons (`Club.jsx:34-35`).
  - Look actions use buttons (`LookEditor.jsx:130`).
  - Elsewhere: `Seg`.
  - Half-length labels: "1 min" in the Hub (`ArenaHub.jsx:31`) but "1'" in the Lobby (`ArenaRoomPage.jsx:70`).
- **Move inline styles to classes:** 321 occurrences; start with the shared ones such as the halftime overlay, lobby code display and stat cells.
- **Header:**
  - ≤680 px: bottom tab bar (Home, Labo, Arène, Scientifiques, Profil) plus a "More" sheet.
  - 681–1250 px: condensed font, or an overflow "More" menu instead of a hidden-scrollbar `overflow-x` (`styles.css:34`).
  - Use real `<a href="#/…">` links.
- **Polish:** `:root { color-scheme: dark }`, `env(safe-area-inset-*)` paddings for the HUD, `min-height: 100dvh`.
- **Voices and progression UI hooks:**
  - Settings audio card (`Settings.jsx:18-23`): split into "Commentary" and "Player voices", with a voice volume slider and a voice picker.
  - `speak()` ignores the master volume (fixed `u.volume = 0.9`, `src/audio/voice.js:9`) and throttles globally to 2.5 s (`:6`), so player voices need a priority queue (W-041).
  - XP, level and specialisation entry points: Home career card (`Home.jsx:73-86`), Profile header (`Profile.jsx:23-33`), result chips (`ReportView.jsx:85-92`, `ArenaGame.jsx:280`). Club already gates cosmetics by grade (`Club.jsx:30,35`, `CREST_UNLOCKS`, `COLOR_UNLOCKS`); reuse that pattern for card foils and outfits.

---

## 5. UX bugs and inconsistencies

### 5.1 Confirmed bugs (evidence)

1. **The Manager room "✕ Leave" button navigates to `#[object Object]`, which renders Home instead of the Manager hub.**
   - `ManagerRoomPage.jsx:36` defines `const leave = (to = "/manager") => { leftTo.current = to; game.leave(); navigate(to); }`.
   - `:41` uses it directly as `onClick={leave}`, so `to` receives the click event (the default parameter does not apply).
   - `navigate` (`App.jsx:31`) does `location.hash = p`, which becomes the string `"[object Object]"`. The router falls to `default: <Home/>` (`App.jsx:71`).
   - The guard effect (`:24`) also navigates to `leftTo.current`, which is the same event.
   - The smoke scripts do not catch it: after `leaveManager` they explicitly `go("#/manager")` (`smoke-uat2.mjs:188,205`).
   - Fix: `onClick={() => leave()}`.
2. **Broken emoji (U+FFFD) in the coach tip "Beaucoup de fautes" / "Lots of fouls".** `src/i18n/fr.js:134` and `en.js:134` start `report.tipFouls` with bytes `EF BF BD`, so `ReportView` shows "�".
3. **Rematch "Join" button has no style.** `Rematch.jsx:10` uses `className="btn small cyan"`, and `.btn.cyan` does not exist in `styles.css` (only primary, magenta, lime, gold, danger and ghost, at `:72-78`). The button renders transparent with the chip's gold text and looks like plain text. Use `primary`.
4. **Undefined utility `mt4`** at `PlayerDetail.jsx:35` and `DraftView.jsx:36`, so the intended spacing is missing.
5. **The two `.swatch` definitions conflict.** `styles.css:94-95` makes them round with a currentColor glow on `.on`; `:315-317` makes them 8 px square with a cyan ring.
   - Club colour swatches (`Club.jsx:29-32`) get the square style.
   - Their selected state is a `rgba(0,240,255,.6)` ring, nearly invisible on the cyan swatch, which is the default club colour.
6. **Hard-coded French in the English UI:**
   - `Bench.jsx:285` live fps label `` `${…} i/s` ``.
   - `SeasonPage.jsx:74` matchday prefix `J{r.day + 1}`.
   - `server/index.js:87` guest pseudos `"<name> (invité)"` and `"Invité-XXXX"`, shown in lobbies, seat lines and boards for EN players.
   - `stadium.js:141-142,199` 3D texts "L'ARÈNE DU LABO", "∫ BUT · dt", "ADN".
   - `index.html:7` meta description is FR only.
   - `Club.jsx:19` falls back to "Labo Alpha" (acceptable as an in-universe name).
7. **Duplicated synergy names.** `MatchView.jsx:274` hard-codes a FR/EN name table (`lang === "en" ? 1 : 0`) instead of the `SYNERGIES`/`PLURI` data with `s[lang]` that `Help.jsx:78` and `SetupView.jsx:92` use. The names will drift when data changes or W-046 adds domains.
8. **Joining by link never fails.**
   - `#/join/CODE` with the server unreachable keeps the "Joining the room…" spinner forever (`App.jsx:51,70`).
   - `createWsConnection` retries with backoff indefinitely (`net/connection.js:57-61`) and never emits an `error`; the page has no cancel button.
   - Quick-online buttons are enabled while `serverUp === null` (`Home.jsx:37,49`, `ManagerHub.jsx:42`). A click before the first health check, with the server down, does nothing visible: `pending` stays true and no spinner shows.

### 5.2 Plausible bugs or inconsistencies (need a quick check)

9. **The Club form can overwrite the account club with stale local data.**
   - `Club.jsx:14` snapshots `useState(club)` at mount.
   - `/api/me` later merges the server club into session state (`session.jsx:44`), but not into `ll.club`.
   - On a new device, or a reload straight onto `#/club`, the form shows "Labo Alpha" and "💾 Save" PATCHes it over the real club.
10. **Logged-in users briefly look logged out.** No "session loading" state: `user` is null until `/api/me` answers even with a token (`session.jsx:22-23,42-45`). `#/profile` briefly shows "Sign in to see your profile" with a Sign-in button (`Profile.jsx:16`), and the header shows "Se connecter".
11. **Scroll jumps on same-page hash changes.** `App.jsx:30` scrolls to the top on every `hashchange`. In the Locker room on mobile (one column), switching Appearance and Stats (`LookEditor.jsx:138`, which changes the hash) or picking a scientist jumps to the top.
12. **Scientist of the day uses a UTC day** (`Home.jsx:16`, `Date.now()/86400000`), while daily challenges use `localDate()`. They roll over at different times (01:00 or 02:00 in France).
13. **The Arena lobby ignores custom stats.** `ArenaRoomPage.jsx:88` shows `p.attributs` (original profile) instead of `useMyPlayer`, unlike Roster, Draft and Setup.

### 5.3 Accessibility issues

- `Modal` (`components.jsx:95-102`) has no focus trap, no initial or restored focus, and `role="dialog"` on the backdrop.
- The Home ticker (`Home.jsx:91`) is a `div onClick` without role or tabIndex. The container is `overflow:hidden` with no scroll, so on phones most of the 16 scientists are unreachable.
- Leaderboard rows (`Leaderboard.jsx:23`) use `tr onClick` with no keyboard access.
- `Seg` (`components.jsx:91-93`) is `radiogroup` without arrow keys or a roving tabindex.
- Nav items are buttons, not links.

### 5.4 Layout overflow risks on small screens

- **Header at ≤680 px:**
  - `.header-right` (`styles.css:38`) is a non-wrapping flex holding the language select, the login or `👤 pseudo` button (pseudo up to 20 characters) and ⚙, plus "● Back to match" when it applies (`App.jsx:82`).
  - At about 360 px that cluster exceeds the width.
  - `body { overflow-x: hidden }` (`:12`) clips it, so the buttons become unreachable.
- **Header at 681–~1250 px:** 9 nav items in `.nav { overflow-x:auto; scrollbar-width:none }` (`:34`). Leaderboard and Help get cut off with no scroll affordance, worse with the longer EN labels.
- **PowerUps grid** `minmax(320px,1fr)` (`PowerUps.jsx:21`) overflows below a 352 px viewport.
- **Tables without an overflow wrapper:**
  - Profile history, 6 columns (`Profile.jsx:70`)
  - Leaderboard, 6 columns (`Leaderboard.jsx:20`)
  - Season table, 6 columns inside half a `g2` (`SeasonPage.jsx:80`)
- **Line-up pitch:** 5 absolutely positioned 46 px avatars, each with name, role and archetype badge (`SetupView.jsx:48-57`), overlap on phone widths, where the pitch is about 200 px tall.
- **Arena touch layout:**
  - `.touch-btns` (`styles.css:203-204`, bottom 140 px, 4 rows × 64 px + gaps ≈ 286 px) needs about 430 px of height. It overflows on landscape phones (360–414 px tall) and collides with `.hud-top` and `.hud-team` (top 64 at ≤760 px, `:271`).
  - `.touch-stick` (bottom 120–250, `:201`) overlaps `.minimap` (bottom 100–201, `:196`) and the `.training` panel (bottom 214, `:195`).
  - No safe-area insets.
- **Short desktop windows (<720 px tall):** `.hud-help` (top-left, `line-height:1.9`, about 15 rows, `:192`) overlaps `.training` and `.minimap`.
- **Arena lobby:** the bot-level `Seg` wraps inside the 340 px column ("Expert" drops to a second line, see `smoke-out/on-05-arene-lobby-A.png`).

### 5.5 Dead code and catalogue hygiene (suggestions)

- **Dead CSS:**
  - `.pill-tabs` (`:105`), `.success` (`:90`), `.emotes` (`:198`).
  - Legacy single `.hud-pu` absolute rules (`:185-186`), overridden by `.hud-pus .hud-pu` (`:253-259`).
- **Dead code:**
  - `LangSync` is a pass-through (`App.jsx:100-102`).
  - `fmtClock` is unused (`components.jsx:115`).
  - `MatchView.jsx:278` re-exports `attrName` for nothing.
- **Unused i18n keys:**
  - `roster.sortOverall`, `roster.overall`, `roster.overallNote`, `player.tier`, `player.powerup`, `look.mullets`.
  - `controls.power` and `controls.slide`. `slide` is required by the test family list at `tests/i18n.test.js:34`, so update the test if it is removed.
- **i18n consistency:**
  - `Bench.jsx` keeps its own `TXT` dictionary; move it into the catalogues.
  - The footer claims "No personal data collected" while Google Fonts loads from Google's CDN (`index.html:10-12`). Self-hosting resolves this (4.1).

### 5.6 Redundancies and friction (product suggestions)

- The same "Play against bots" CTA autostarts the Manager draft (`managerRoom.js:50`) but stops in a lobby for the Arena. Make both one-tap, or label the Arena path "Configure the match".
- The Manager first match takes 3–10 clicks and two dense screens before kick-off. Offer "Instant match" (auto-draft, auto line-up from `autoLineup`, kick-off).
- The Manager report shows the score twice: the `MatchView` scoreboard (`MatchView.jsx:156-167`) and the `ReportView` header (`ReportView.jsx:77-84`).
- The Manager hub's "Works even offline" promise (`mh.offlineOk`) is false on a reload without network, because there is no service worker. W-043 covers this.

---

## 6. Mission hooks for the backlog (UI side)

- **W-042 share card:** build on `ScientistCard` L and `ScoreBug`, with the brand fonts self-hosted and loaded before canvas drawing; entry points `ReportView.jsx:131` (next to "Copy summary") and `ArenaGame.jsx:286`.
- **W-043 PWA:** new `public/manifest.webmanifest` with the new name, icons from the new logo, `index.html` links, `theme-color #050508`. Fonts must be local to work offline. The server already maps `.webmanifest` (`server/index.js:15`).
- **W-044 touch:** fix the layout collisions in 5.4 first; use safe areas; scale buttons with `clamp()` and `vh`.
- **W-045 accessibility:** requires the rem migration (1.2), the `color-scheme`, `Seg` and `Modal` fixes, and contrast checks for `.tiny.muted` on glass (≥4.5:1). Team-colour fallback is needed on minimap dots (`ArenaGame.jsx:234`) and crests.
- **W-049 challenges:** turn `ChallengesCard` (`Home.jsx:104-130`) rows into CTA buttons; end-screen recap inside the `ReportView` and EndScreen result cards.
- **RPG progression:** a new "Spécialisation" tab in the Locker room (`LookEditor.jsx` mode `Seg`, `:138`) or a `#/progress` route; level badge in the header user button (`App.jsx:84`); cosmetic unlock grid reusing the Club lock pattern.
