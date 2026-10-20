# Backlog & method records audit — W-040…W-054, AC-008, UAT-001/002, TD-001…008, W-030/031

Repository: `C:/Users/gllme/0-DEV/Scientific_Football_Manager_5v5`, branch `sprint-8`, HEAD `e147a94` (plus uncommitted `.method/records/D-002.html`, `.method/index*.html`, `.claude/launch.json`, `.gitignore`, `scripts/test-server.mjs`). This was a read-only audit: no project file was modified.

Sources read in full: `.method/docs/roadmap.html`, `.method/work/W-030.html`, `W-031.html`, `W-040.html`…`W-054.html`, `.method/records/AC-008.html` (and AC-006/AC-007 for carried-over items), `UAT-001.html`, `UAT-002.html`, `TD-001.html`…`TD-008.html`, `D-001.html`, `D-002.html`.
Code read in full to check the backlog: `shared/rooms/{base,arenaRoom,managerRoom}.js`, `shared/action/{sim,bot}.js`, `shared/manager/{engine,ai,season}.js`, `shared/{challenges,lobby,profile,progression}.js`, `shared/data/enrichment.js`, `server/api.js`, `src/three/{arenaView,input,managerAdapter}.js`, `src/audio/voice.js`, `src/pages/arena/{ArenaGame.jsx,ArenaHub.jsx,ArenaRoomPage.jsx,training.js}`, `src/pages/manager/{MatchView,ReportView,DraftView,SetupView,SeasonPage,ManagerRoomPage}.jsx`, `src/pages/{Home,Club,Settings}.jsx`, `src/store/{session.jsx,challenges.js}`, `src/game/GameProvider.jsx`, `src/net/connection.js`, `src/ui/Rematch.jsx`, `index.html`, `src/main.jsx`, `vite.config.js`, `package.json`. I also ran targeted greps over `styles.css`, `tests/`, `scripts/`, `server/db.js`, `stadium.js`, `avatar.js` and `quality.js`.

---

## 1. Key takeaways

1. **None of W-040…W-054 is implemented.** I grepped for highlights, `shareCard`, manifest or service worker, commentary or subtitles, `tiebreak`/golden goal, series, `ll.tactics`, `playerStats`, colour-blind support and text scale, and found nothing. Every new module the records name is missing: `src/three/highlights.js`, `src/audio/commentary.js`, `src/ui/shareCard.js`, `shared/colors.js`, `public/manifest.webmanifest`. All existing entry points named in the records do exist. Line numbers are given below.
2. **The method records are out of step with D-002 (19/10).**
   - `W-046` and `W-053` are still `data-status="draft"`, although D-002 already settled them: guest scientists for W-046, and golden goal *then* penalties for W-053.
   - The W-053 criteria still say "Match nul / But en or" only, with no shootout criterion.
   - `W-047` (tournament) is `draft`, and **D-002 does not decide it**. Format, ELO effect and reward are still open, so a new decision record is needed before any work starts.
   - `TD-005` is still `active`, although D-002 makes it a PO-only action.
   - `.method/project.json` still holds the name "Lab League — …".
3. **The unified Manager engine (D-002 §1) changes the inputs of 6 backlog items.** W-042, W-049, W-051, W-054, W-047 and W-048 all read today's Manager `report`, snapshot, events or room options. That rework can be avoided by **freezing a "Manager report contract"** (§3) before the engine is rewritten, and by adapting the new engine's output to that contract.
4. **No defect listed in AC-008 is still open in the code.** I checked every fix (§5). Open items are:
   - **acceptance and validation only:** AC-008 in review, TD-004 A2 visual check on a real GPU, UAT-001 never run, UAT-002 unfinished, TD-005 a PO action;
   - **AC-006 carry-overs:** a 31 s real wait in `npm test` and passive React touch listeners;
   - **new bugs found in this pass:** listed in §6.

---

## 2. Decisions that frame the backlog (D-002, 19/10/2026)

- **One engine.** Manager matches run on `shared/action/sim.js`. Ten bots are driven by formation, strategy, power-ups and subs. Stats, ratings, xG and the report are recomputed from events.
- **Assets.** CC0 sounds and Google Fonts are allowed, with a licence registry. Player voices use browser speech synthesis, varied per character.
- **Git.** One commit per lot on `sprint-8`, no push.
- **RPG.** Horizontal progression: XP and levels per scientist, a specialisation tree that changes play style but not the point budget (`STAT_BUDGET = 612`, `shared/data/stats.js:6`), cosmetics and titles.
- **W-046.** The 16 originals stay untouched; fictional "guest" scientists are added in new domains.
- **W-053.** When the option is on: golden goal, then penalties if still level.
- **Rename.** The visible brand becomes "Pro Scientific Soccer"; the names Labo Tactique, Arène and Championnat du Labo stay.
- **TD-005.** Documented as a PO action.
- **Gamepad.** Checked with an emulated pad; the final physical check is a PO action.

Roadmap placement (`roadmap.html`):
- Sprint 9 = W-040, W-041, W-042, W-048.
- Sprint 10 = W-043, W-044, W-045.
- Sprint 11 = W-046, W-047, TD-005 (drafts).
- Post-AC-008 backlog = W-049…W-054 (not yet scheduled).

Stated dependencies:
- W-033 before W-044.
- W-034 and W-035 before W-047 and W-048.
- W-032 before W-043.

---

## 3. Current contracts the backlog depends on (what the engine change will touch)

| # | Contract | Producer | Consumers relevant to backlog |
|---|---|---|---|
| C1 | **Manager report** `{ teams:{home/away:{name,colors,crest,score,formation,strategy,synergies,stats:{shots,onTarget,xg,passes,passesOk,tackles,fouls,yellow,red,saves,powerups,subs,corners,possession}}}, players:[{id,side,rating,stamina,stats:{goals,assists,shots,onTarget,xg,…,minutes}}], mvp:charId, events:[…], duration:ticks, xgTimeline:[[t,side01,xg]] }` | `ManagerEngine.report()` `shared/manager/engine.js:665-675` | `ReportView.jsx` (whole file), challenges (`ReportView.jsx:41-53`), season (`ManagerRoomPage.jsx:27-33`), XP entries (`managerRoom.js:236-244`), **W-042, W-049, W-054, W-048** |
| C2 | **Manager snapshot** `{t,max,half,phase,score,ball:{x,y,o,k,tx,ty},p:{charId:[x,y,stamina]},pu:[{pid,id,until}],debuff,cd:{puId:t},poss,live,teams:{side:{talk,lineup,bench,strategy,formation,subsLeft,synergies,cards}}}` | `engine.js:648-661` | `MatchView.jsx` (score, `s.teams[side]…`, `s.pu`, `s.cd`, `s.p[id][2]`, `s.poss`, `s.live`), `render2d/pitch.js`, `src/three/managerAdapter.js` (3D) |
| C3 | **Manager events** `{t (ticks @10 Hz), type, side, pid, pid2, n, pu, strat, talk, score, kind}` against **Arena events** `{id, t (s), type, slot, team, assist, n, …}` | `engine.js:179-185` / `sim.js:156-162` | `eventText` `MatchView.jsx:20-38`, report highlights minutes `ReportView.jsx:118` (`TICKS_PER_MIN`), `XgChart` (`r.duration`, `r.xgTimeline`), **W-041** (narration keys `ev.n`), **W-040**, **W-042** (scorers via `GOAL.pid`) |
| C4 | **Manager room options** `halfTicks` (300–2400), `speed` 1/2/4, `bot`, `botClub`, `season{id,day}`, `autostart` | `managerRoom.js:23`, `m.speed` `:84`, `restartLoop` `:214-219`, half-time talk `:226` | **W-051** (speed and duration choices), **W-047**, **W-048** |
| C5 | **Background fixtures** `recordDay` simulates the AI-vs-AI games with `simulateMatch(..., {halfTicks:600})` | `season.js:86-95` | **W-054**, **W-051**. "One engine" needs either a headless ArenaSim run or a deliberately kept quick estimator. |
| C6 | **Tactical modifiers** (strategy `modifiers`, synergies, half-time talks) applied only in `ManagerEngine.attr` | `engine.js:91-101` | **W-052** (synergy badges mean nothing if ArenaSim ignores synergies); `statOf` in `sim.js:39-46` knows none of them |
| C7 | **Formations** `FORMATIONS[f].roles/positions` | `shared/data/content.js:130-136` | The ArenaSim uses fixed `BASE`/`ROLES` per slot (`sim.js:21-22`). The unified engine needs a formation per team. Relevant to W-052 plans and to the shootout taker order in W-053. |

**Recommendation:** before the engine rewrite, add one behaviour test that pins C1 (report keys and types) and keep the report as an adapter output of the new ArenaSim-based Manager room. W-042, W-049 and W-054 can then be built at any time without rework. C2 and C3 are internal to `MatchView`, `pitch.js` and `managerAdapter`, which the engine lot rewrites anyway.

---

## 4. Backlog items W-040…W-054

Legend: ✓ entry point exists (file:line) · ✗ missing (to be created). Sizes are agent effort including tests: S ≤ ½ day, M 1–2 days, L ≥ 3 days.

### Summary table

| Item | Status (record) | Size | Risk | Engine dependence | Suggested phase |
|---|---|---|---|---|---|
| W-040 Highlights (Arena) | ready | M | Low-Med | Low (gains Manager 3D replays after the engine change) | 6 |
| W-041 Subtitles + priority voice | ready | M (M-L with per-player voices) | Low | **Medium** (Manager event source changes) | 6 |
| W-042 Shareable PNG card | ready | S-M | Low | **Medium** (report C1 and brand) | 6 |
| W-043 PWA offline | ready | M | Med | Low (but after the asset and brand changes) | 9 (last) |
| W-044 Touch controls | ready | M | Med | None (HUD redesign first) | 7 |
| W-045 Visual accessibility | ready | M-L | Med | None (CSS or premium UI first) | 7 |
| W-046 Guest scientists | **draft** (decided in D-002) | L | Med | Low (needs RPG trees and voices) | 8 |
| W-047 Friends tournament | **draft** (NOT decided) | L | High | **High** (ManagerRoom rewritten) | 4 |
| W-048 Best-of series | ready | M | Med | Medium (Manager room) | 4 |
| W-049 Challenges quick access + end recap | ready | S | Low | Low (C1 only) | 1 |
| W-050 Training drills (skills / defence) | ready | S-M | Low | None | 1 |
| W-051 Career settings / opponent style / account sync | ready | M | Low-Med | **High** (C4 duration and speed units) | 5 |
| W-052 Game plans + draft synergy badges | ready | S-M | Low | Low (C6 for meaning) | 1 |
| W-053 Golden goal / shootout | **draft** (decided in D-002) | M-L | Med-High | Medium (sim.js is shared with the engine lot) | 4 |
| W-054 Season player stats / awards | ready | S-M | Low | **Medium** (C1 `players[]`, C5) | 5 |

### W-040 — Post-match highlights (Arena)
- **Expected:** at the end of an Arena match, a "Temps forts" button replays each goal (up to 8) with the slow-motion camera and a scorer / assister caption, with next and stop.
- **Acceptance criteria:**
  - A1: button shown when there is at least 1 goal.
  - A2: slow-mo camera, caption, next and stop work.
  - A3: at most 8 goals, 5 s window each (pure test).
  - A4: works for spectators; FR/EN; tests and build green.
- **Dependencies:** none. **Status:** ready.
- **Entry points checked:**
  - ✓ `REPLAY = {before:2.8, after:0.3, speed:0.65, delay:0.9}` `src/three/arenaView.js:21`.
  - ✓ snapshot `buffer` with 8 s retention `:114`, `:121`.
  - ✓ goal → `replay` state `:138`.
  - ✓ `sample(rtOverride)` `:167-175`.
  - ✓ replay drive and skip `:211-217`.
  - ✓ `hudState().replay` `:410`.
  - ✓ `EndScreen` `src/pages/arena/ArenaGame.jsx:252-289`.
  - ✓ `window.__llLocal` `src/net/connection.js:18`.
  - ✗ `src/three/highlights.js`.
- **Implementation notes:**
  - `sample()` reads the closure `buffer`. Add a buffer parameter so it can sample a stored clip.
  - Capture the window `[t−4, t+1]` once `latest.t ≥ ev.t + 1`, and before `t + 4`, when the 8 s retention drops `t − 4`.
  - The in-match replay is cancelled when `latest.ph !== "goal"` (`:213`). Post-match playback must bypass this check.
  - Player inputs must be ignored during playback. The `.hud-menu` overlay holding `EndScreen` covers the 3D view, so it needs a collapsed state while the clip plays.
  - After END, `sample()` extrapolates up to `k = 1.2` (`:173`); this is harmless, but clips must not use extrapolation.
  - Memory: about 100 snapshots per 5 s at roughly 20 Hz, times 8 goals.
  - A spectator who joined late, or a player after F5, only has the goals their client saw. Mention this in the evidence.
- **Engine interaction:**
  - The Manager 3D view already reuses `createArenaView` with `replays:false` (`MatchView.jsx:84`), fed by `managerAdapter`.
  - Once Manager matches stream real ArenaSim snapshots, the same highlights module can serve Manager. The record keeps Manager out of scope, which is fine for now, but the module should be written mode-agnostic.
  - **Interacts with W-053:** a golden goal must keep the `GOAL_PAUSE` phase (6.2 s, `sim.js:14`) before `ended`. Otherwise the `t+1` part of the window and the in-match replay are lost.

### W-041 — Live commentary: subtitles and prioritised voice
- **Expected:**
  - Subtitles that can be toggled separately from the voice.
  - A voice priority queue: goal > penalty/free kick > save > power-up > rest.
  - At least 2.5 s between lines, no immediate repeat, and a goal pre-empts the current line.
  - Settings for volume, rate and voice.
  - Applies to both Arena and Manager.
- **Acceptance criteria:**
  - A1: subtitles are independent of the voice.
  - A2: queue rules covered by pure tests.
  - A3: settings persisted; without `speechSynthesis`, subtitles only and no error.
  - A4: both modes; FR/EN.
- **Status:** ready, no dependencies.
- **Entry points checked:**
  - ✓ `speak()` `src/audio/voice.js:3-14`: a global 2.5 s throttle *before* `cancel()`, voice chosen by language only, `rate 1.12`, `pitch 1.05`.
  - ✓ Arena call site, goals only: `ArenaGame.jsx:56`.
  - ✓ Manager call site, goal plus 50 % of SAVE/POWERUP/RED: `MatchView.jsx:102`.
  - ✓ `Settings.jsx:22`: only one "voice" checkbox.
  - ✓ `DEFAULT_SETTINGS` `src/store/session.jsx:12`.
  - ✓ narration keys `narrKey`/`narrText` `shared/data/content.js:115-128`, `shared/data/narration.{fr,en}.js`.
  - ✗ `src/audio/commentary.js`.
- **Notes:**
  - Events carry `n` (`{c,d,i}`) in both engines, so the queue can stay engine-agnostic: it takes `{type, n, actor}` and returns the lines to speak or display.
  - `RED` is dead code: no cards are emitted (`engine.js:530`).
  - `getVoices()` is asynchronous in Chromium; listen for `voiceschanged`.
  - The Arena HUD feed is hidden under 680 px (`styles.css:213`), so subtitles need their own element.
- **Mission tie-in:** do the PO's "player voices via speechSynthesis" in **this same lot**. Add per-character voice profiles (pitch, rate and voice seeded by `charId`) and keep the commentator separate from player shouts. The queue is the right place to arbitrate between them.
- **Engine interaction:** the Manager call site and event shape change with the unified engine (events become slot-based, `t` in seconds). Implement it after the engine, or write the adapter in the engine lot.

### W-042 — Shareable match-summary card (PNG 1200×630)
- **Expected:** "Partager l'image" generates a PNG with:
  - score, team names, colours and crests;
  - man of the match and scorers;
  - mode and localised date.
  It is copied to the clipboard when possible, otherwise downloaded.
- **Acceptance criteria:**
  - A1: button in Manager and Arena.
  - A2: 1200×630 image with the required data (pure test of the data).
  - A3: clipboard, else download.
  - A4: no network request; FR/EN.
- **Status:** ready, no dependencies.
- **Entry points checked:**
  - ✓ `ReportView.jsx:73` `share()`: text-only copy with the hard-coded brand `"Lab League 5v5"`.
  - ✓ buttons row `:126-133`.
  - ✓ `EndScreen` `ArenaGame.jsx:252`.
  - ✗ `src/ui/shareCard.js`.
- **Notes:**
  - Write a pure `cardData(kind, payload, lang)` normaliser from Arena `a.end` (`score, teams, ratings, mvp, stats, personal, slots`) and from Manager C1.
  - Draw only after `document.fonts.ready`: the fonts are Google Fonts (`index.html:12`).
  - Emoji crests render in the canvas.
  - The clipboard needs `ClipboardItem` and a secure context.
  - **The MVP rule is inconsistent today** (§6 B2). Pick one rule before printing "homme du match" on a public card.
- **Dependencies (implicit):**
  - the rename and logo, which go on the card;
  - the C1 report contract, because of the engine change.

### W-043 — Installable offline PWA
- **Expected:** after one online visit, the site reloads offline and solo play works in both modes; the app is installable; online features say "hors ligne"; a new deploy shows a "Recharger" banner.
- **Acceptance criteria:**
  - A1: record the current offline behaviour first, as an AC record.
  - A2: offline reload → home, solo Arena and solo Manager playable.
  - A3: clear offline message.
  - A4: valid manifest (192 and 512 icons, `standalone`) and an update banner.
  - A5: `/api/` and WS never cached.
- **Dependency:** W-032 (done). **Status:** ready.
- **Entry points checked:**
  - `public/` contains only `favicon.svg`.
  - ✗ manifest, ✗ service worker.
  - ✗ manifest link in `index.html`.
  - ✗ registration in `src/main.jsx`.
  - ✓ `.webmanifest` MIME already served (`server/index.js:15`).
  - Online state today: `serverUp` from polling `/api/health` every 30 s (`session.jsx:37-41`), used by `Home.jsx:37,49,63,65`.
  - ✓ `src/net/connection.js` (the local lobby runs in the browser).
- **Notes:**
  - Google Fonts are cross-origin (`index.html:10-12`): self-host them (D-002 allows the fonts, add them to the licence registry) or runtime-cache them.
  - The precache list must come from the Vite build output (a plugin).
  - Version and clean the caches. Never intercept `/api/*` or `/ws`. Keep the Vite dev server unaffected (register in production only).
- **Order:** do it **last**: the manifest name and icons depend on the rename and logo, and the precache list on the final CC0 sound and font assets.

### W-044 — Reworked touch controls
- **Expected:**
  - a floating joystick in the left half;
  - contextual buttons: Shoot→Tackle, held Pass→Press;
  - button size S/M/L, at least 56 px in M;
  - a camera button and a rotate-to-landscape prompt;
  - optional short vibration.
- **Acceptance criteria:**
  - A1: floating stick.
  - A2: same context mapping as the keyboard.
  - A3: size persisted, camera button, landscape prompt.
  - A4: no keyboard or pad regression.
- **Dependency:** W-033 (done). **Status:** ready.
- **Entry points checked:**
  - ✓ `TouchControls` `ArenaGame.jsx:291-318`: fixed stick `.touch-stick` `styles.css:201`, 64 px buttons `:204`.
  - ✓ `st.touch` `src/three/input.js:11,75-84`.
  - ✓ `contextKeys` in `arenaView.js:276-281`.
  - Settings has no touch section.
- **Open defects inside the scope:**
  - React touch handlers call `preventDefault` on passive listeners (`ArenaGame.jsx:300-305`, AC-006).
  - Touch "pass" is a tap edge (`input.js:81-82`) and is excluded from `passHeld` (`:84`), so **held Pass → Press cannot work on touch**. Shoot → Tackle already works, because touch "shoot" is held and produces a `shootPress` edge (`input.js:76-78`).
  - Rumble is pad-only (`input.js:88-95`); add `navigator.vibrate`.
- **Order:** after the premium HUD redesign, so the layout is not done twice.

### W-045 — Visual accessibility (colour-blind safety, text size, focus)
- **Expected:**
  - a colour-blind option: fallback colour plus patterns (solid or dashed ground ring, circle or square on the minimap);
  - text size 100, 115 or 130 %;
  - visible focus everywhere;
  - secondary text contrast ≥ 4.5:1.
- **Acceptance criteria:**
  - A1: pure tests of the colour logic.
  - A2: scale applied everywhere and persisted.
  - A3: focus visible and contrast met.
  - A4: off by default with no rendering change.
- **Status:** ready, no dependencies.
- **Entry points checked:**
  - ✗ `shared/colors.js`.
  - ✓ `MiniMap` `ArenaGame.jsx:227-238`: both teams drawn as circles, colour only.
  - ✓ global `:focus-visible` already exists (`styles.css:21`, plus 8 specific rules).
  - ✓ `Settings.jsx`.
  - **No per-team ground ring exists.** Only the controlled-player rings exist (`avatar.js:235` `hlRing`, `arenaView.js:54` `meRing`), so the "solid or dashed ring" pattern means new geometry, ideally instanced.
- **Notes:**
  - **Text scaling is not cheap.** `styles.css` declares 73 font sizes in `px` and 1 in `rem`; JSX has 30 inline `fontSize` numbers. A root-font-size switch will not work without converting to `rem` (or using CSS `zoom`).
  - Contrast: `--muted #8a93a6` measures 6.6:1 on `--bg` and about 6.1:1 on glass cards. That passes, but the `opacity` dimming (`.lo-type` .8, done challenges .7, done training lines .55) can drop below 4.5.
- **Order:** merge with the premium UI CSS rewrite (rem) and the premium avatar pass (team rings).

### W-046 — New (guest) scientists
- **Expected:** new scientists, each with domain, position, slogan, bio, profile, 4 domain power-ups, default look, FR/EN narration and synergies.
- **Acceptance criteria:**
  - A1: content validated by Guillaume. Per D-002, Claude now acts as PO: fictional "guests".
  - A2: playable in both modes, originals unchanged (test).
  - A3: draft consistent with the new count.
- **Status:** **draft**, but decided by D-002. Update the record (status ready, A1 rewritten) before starting.
- **Entry points checked:** ✓ all exist:
  - `shared/data/roster.js` (`PLAYERS` built at `content.js:27`), `roster.en.js`, `powerups.extra.js`;
  - `enrichment.js` (`EXTRA`, `ARENA_EFFECTS`, `SYNERGIES`, `DOMAIN_COLORS`);
  - `narration.{fr,en}.js`, `appearance.js`.
- **Tests that will break by design:**
  - `tests/appearance.test.js:54` asserts `PLAYERS.length === 16`.
  - `tests/data.test.js:21` asserts `ROSTER.length === 16`.
  Keep `ROSTER` (originals) separate from a `GUESTS` list and assert that the originals are unchanged.
- **Other impacts:**
  - The draft is fixed at 16 picks (`DRAFT_ORDER`, `managerRoom.js:12`) over `PLAYERS` (`:130`). More players means leftovers, which is acceptable but must be decided.
  - `challenges.DOMAINS` (`shared/challenges.js:8`).
  - Face-combination uniqueness test (`appearance.test.js:69-72`).
  - Each new power-up needs an `ARENA_EFFECTS` entry.
- **Order:** after the RPG system (guests need specialisation trees) and the per-character voices.

### W-047 — Friends tournament (Manager, 4 seats)
- **Expected:** host-created 4-seat bracket shared by code, bots fill the empty seats, a bracket view and a trophy.
- **Acceptance criteria:**
  - A1: format, reward and ELO decided by Guillaume.
  - A2: tested end to end with bots.
  - A3: FR/EN.
- **Status:** **draft, not decided in D-002.** Write a decision record (format, ELO effect, reward, forfeit) before starting.
- **Dependencies:** W-034 and W-035 (done).
- **Entry points checked:** ✓ `shared/lobby.js` (`ROOM_TYPES` `:7`), ✓ `shared/rooms/managerRoom.js`, ✗ tournament room.
- **Engine interaction:**
  - **High.** It builds on a `ManagerRoom` that the unified-engine lot rewrites.
  - A knockout needs a winner, so the W-053 golden-goal and shootout machinery, once Manager runs on ArenaSim, is the natural tiebreak. Do it after the engine, W-053 and W-048 (which share the rematch and continuation plumbing).
- **Size and risk:** L, high (multi-match orchestration, reconnection, bot substitution).

### W-048 — Best-of-3/5 series between friends
- **Expected:** in a private online lobby (Arena or Manager), the host chooses single match, best of 3 or best of 5. The series score is carried across rematches and shown in the lobby, during the match and at the end, and the winner is announced at the majority.
- **Acceptance criteria:**
  - A1: refused in public rooms (test).
  - A2: score carried and displayed.
  - A3: majority ends the series; an Arena draw gives no point.
  - A4: FR/EN.
- **Dependencies:** W-034, W-035 (done). **Status:** ready.
- **Entry points checked:**
  - ✓ `BaseRoom.rematchOpts` `shared/rooms/base.js:87`, `rematchPrepare` `:88`, `rematchSeat` `:89`, `createRematch` `:71-81`.
  - ✓ `ArenaRoom.rematchPrepare` `arenaRoom.js:37`.
  - ✓ `ManagerRoom.rematchOpts` `managerRoom.js:94` and `rematchSeat` `:95`.
  - ✓ `src/ui/Rematch.jsx`, `EndScreen`, `ReportView`.
  - ✗ any series option in the opts whitelists (`arenaRoom.js:24`, `managerRoom.js:23`).
- **Notes:**
  - Keep the series state in **`rematchPrepare(room)` (room property), not in opts.** Opts come from the client at `room.create`, and both constructors rebuild them from a whitelist.
  - Validate `bestOf ∈ {1,3,5}` and force 1 when `public`.
  - "A non-voter ends the series" already follows from `createRematch` moving only voters (`base.js:73`).
  - Sides are kept: by slot in Arena (`rematchSeats`) and by side in Manager.
- **Engine interaction:**
  - Manager draws are not specified: decide them, ideally no point, as in Arena.
  - With W-053 decided (golden goal then shootout), series matches can always be decisive. Recommend forcing the tiebreak in series and implementing **W-053 first**.

### W-049 — Daily challenges: quick access and end-of-match recap
- **Expected:**
  - Each unfinished challenge on Home gets a direct-launch button, preselecting the bot level or strategy when relevant.
  - The end screens (Arena and Manager) show the challenges that progressed or completed, and the streak.
- **Acceptance criteria:**
  - A1: launch from Home.
  - A2: progress shown on the end screens.
  - A3: FR/EN.
- **Dependency:** W-038 (done). **Status:** ready.
- **Entry points checked:**
  - ✓ `ChallengesCard` `src/pages/Home.jsx:104-130`.
  - ✓ `recordMatchResult` `src/store/challenges.js:27-31`: returns the whole new state, **no delta**. Add a pure `diff(before, after)`.
  - ✓ `applyMatch` `shared/challenges.js:90-110`.
  - ✓ Manager hook `ReportView.jsx:41-53`; ✓ Arena hook `ArenaGame.jsx:255-267` (spectator and training already excluded `:256`, as the record requires).
  - ✓ launch helpers `game.create` as used in `Home.jsx:36,48`.
- **Notes:**
  - Preselect `def.level` for `m_beat_bot` and `def.strategy` for `m_strategy_win` (`shared/challenges.js:46-47`).
  - `SetupView` takes its strategy from `club.strategy` (`SetupView.jsx:20`), so the preselection must travel through the room opts or a one-shot client state.
- **Engine interaction:** only through C1 (`my.stats.onTarget`, `possession`, `r.players`). Safe to do now.

### W-050 — Guided training: on-demand situations for Skills and Defence
- **Expected:**
  - Skills module: a button gives the ball facing a defender, or near a wall.
  - Defence module: a button sets an opposing ball carrier facing the player.
- **Acceptance criteria:**
  - A1: skills drill.
  - A2: defence drill.
  - A3: refused outside training (test); FR/EN.
- **Dependency:** W-039 (done). **Status:** ready.
- **Entry points checked:**
  - ✓ `ArenaRoom.drill` `arenaRoom.js:191-215` handles only `penalty` and `freekick`, gated by `opts.training` at `:177`.
  - ✓ `Training` component `ArenaGame.jsx:206-224`, whose `DRILL_OF` (`:205`) covers only the set-piece goals.
  - ✓ `tests/training.test.js`.
  - Usable sim helpers: `giveBall` `sim.js:422-436`, `defenderAhead` `:760-766`, `nearWall` `:754-758`.
- **Notes:**
  - Add a **sim-phase guard** (see §6 B4).
  - Clear `pendingShot` and `pendingPass`, set `sim.phase = "play"`, and call `brain.forget()` for the moved bots.
  - Wall drill: put the player at `|z| ≈ HZ − 1.5`.
- **Engine interaction:** none. AI upgrades from the engine lot will change how the "defend" drill feels, but not the API.

### W-051 — Career: match settings, opponent style, account sync
- **Expected:**
  - speed (×1/×2/×4) and length (Short or Normal) chosen on the season page and remembered;
  - each virtual club shows a favourite strategy, applied at kick-off;
  - the career palmarès is synced to the account when logged in, with no XP or ELO effect.
- **Acceptance criteria:**
  - A1: settings remembered.
  - A2: favourite strategy shown and applied.
  - A3: account sync without XP or ELO change (API test).
  - A4: FR/EN.
- **Dependency:** W-037 (done). **Status:** ready.
- **Entry points checked:**
  - ✓ `DIVISIONS` `shared/manager/season.js:11-33`, no strategy field.
  - ✓ `SeasonPage.play()` `SeasonPage.jsx:23-26`, which hard-codes `speed:1` and no length.
  - ✓ room opts accept `speed` and `halfTicks` (`managerRoom.js:23`).
  - ✗ any bot strategy option: `startSetup` sets the bot strategy to `stagiaire ? random : "equilibre"` (`managerRoom.js:170`), and `BotManager.think` may change it later (`ai.js:89-96`).
  - ✓ `sanitizePatch` `server/api.js:100-128` has no `career` field; `publicProfile` `:130-134` would expose it (decide).
  - ✓ `adoptProfile` `session.jsx:64-73` is the pattern to reuse for server/local merging.
- **Engine interaction:** **high** for the "length" and "speed" parts. Today those are `halfTicks` (600 or 1200) and the loop interval (`restartLoop`). On ArenaSim they become `halfSeconds` and steps per tick. Use an abstract room option `duration: "short"|"normal"` mapped by the room, and implement **after the engine**. The favourite strategy and the account sync are engine-independent.

### W-052 — Saved game plans and draft synergy badges
- **Expected:**
  - Draft cards show a badge when the candidate activates or strengthens a synergy with the scientists already picked.
  - On the composition screen, up to 3 game plans (formation, strategy, preferred order) can be saved and applied in one click.
- **Acceptance criteria:**
  - A1: badge in the draft.
  - A2: 3 plans.
  - A3: FR/EN.
- **Status:** ready, no dependencies.
- **Entry points checked:**
  - ✓ `DraftView.jsx:32-39` (cards); `Picks` already lists active synergies (`:60,66`).
  - ✓ `SYNERGIES` `shared/data/enrichment.js:47-55`, `PLURI` `:57`, `activeSynergies` `:59-67`. Add a pure `potentialSynergies(picks, candidateId)`.
  - ✓ `SetupView.jsx`.
  - ✗ the `ll.tactics` key named by the record exists nowhere: it is a new localStorage key.
- **Notes:**
  - Apply a plan as: preferred order filtered to the picks, completed with `autoLineup` (`ai.js:22-31`).
  - The PLURI "potential" is ambiguous (all 5 starters must have distinct domains). Define it in the test.
  - Fix §6 B3 (strategy overwritten on remount) in this lot.
  - Reuse `SYNERGIES[*].fr/en` instead of the hard-coded names in `MatchView.jsx:270-276`.
- **Engine interaction:** low. But synergies (C6) must also be applied by the unified engine, or the badges promise a bonus that no longer exists.

### W-053 — Arena tiebreak: golden goal, then shootout
- **Expected:** a "En cas d'égalité" option in solo and in private lobbies: draw (default), golden goal (60 s) or shootout (3 kicks).
- **Acceptance criteria (record):**
  - A1: option offered, default draw.
  - A2: golden goal ends at the first goal within 60 s (pure test).
  - A3: carried to rematches; FR/EN.
  - **D-002 changes A1/A2 to "golden goal, then penalties if still level"**; the record must be updated.
- **Status:** **draft**, but decided in D-002.
- **Entry points checked:**
  - ✓ end-of-match check `sim.js:192-195`.
  - ✓ `clock()` `:209`, which assumes 2 halves.
  - ✓ snapshot `c` `:866`.
  - ✓ `startSetPiece("penalty")` `:608-635`, `autoTakeSetPiece` `:674-678`, `holdSetPiece` `:655-669`.
  - ✓ bot set-piece logic `bot.js:175-203`.
  - ✓ opts whitelist `arenaRoom.js:24` and host `a.opts` `:179-184`; the rematch inherits opts through `base.js:87`.
  - ✓ UI `ArenaHub.jsx:20`, `ArenaRoomPage.jsx:65-72`.
  - ✓ HUD clock `ArenaGame.jsx:108` and kick-off banner `:170` (it relies on `halfSeconds`).
- **Notes:**
  - Keep the `GOAL_PAUSE` celebration before `ended`, for W-040 and the replay (`arenaView.js:213`).
  - The shootout needs a separate tally (`pens:[a,b]`), alternating takers by slot, and the keeper at slot `team*5`.
  - Decide how a shootout result maps to the W/L/D used for XP, achievements, challenges (`a_win`) and W-048 series points (`arenaRoom.js:327`).
- **Engine interaction:**
  - `sim.js` is the core of the engine lot, so this is a merge risk if done in parallel.
  - The same mechanism can settle Manager knockouts (W-047) once Manager runs on ArenaSim.
  - Ensure that Manager career and league matches never enable it.

### W-054 — Career: season player stats and awards
- **Expected:**
  - goals, assists and ratings of the user's scientists accumulated over the 5 match days;
  - top players shown on the season page;
  - MVP / Golden Boot in the season summary and in the "Mon club" palmarès.
- **Acceptance criteria:**
  - A1: accumulation and display.
  - A2: MVP in the summary and history.
  - A3: backward compatible with `migrateSeason` and with 3-argument `recordDay`.
  - A4: FR/EN.
- **Dependency:** W-037 (done). **Status:** ready.
- **Entry points checked:**
  - ✓ `recordDay(season, myGoals, oppGoals)` `season.js:82-102`; no 4th parameter yet.
  - ✓ `foldCareer` `:122-133`, `migrateSeason` `:145-159`.
  - ✓ the call `ManagerRoomPage.jsx:27-33` passes only the scores; `report.players[]` with `id, side, rating, stats.goals/assists` is available (`engine.js:671`).
  - ✓ `SeasonPage.jsx`; ✓ `Club.jsx:53-72` (career history).
  - ✓ `tests/season.test.js`: the existing tests call `recordDay(s, gf, ga)` and must stay green.
- **Engine interaction:** depends on C1 `players[]` (pin it). C5 (background fixtures) is unaffected, since only the user's players are tracked.

---

## 5. Records and findings: what is still open (verified in code)

### AC-008 (sprint-8 audit, status `review`)
Every listed fix is present in the code:
- **W-039 drill fixes:**
  - goalkeeper switch for `for:"against"` (`arenaRoom.js:196-203`);
  - back to an outfield player for `for:"me"` (`:204-208`);
  - free kick at 13 m (`:209-213`) with a 2-man wall (`sim.js:625-631`).
- **Training tracker:** `ctx.sp` purge (`src/pages/arena/training.js:39-51`).
- **W-038 challenges:**
  - cumulative counters (`shared/challenges.js:99`; only `m_possession` uses max, `:27`);
  - dedupe by `match.id` (`:92,108`);
  - `dailyFor` hardened (`:83-85`);
  - `m_beat_bot` accepts a higher-ranked bot (`:26,73`);
  - personal Arena stats per slot (`arenaRoom.js:331-339`);
  - training excluded (`ArenaGame.jsx:256`);
  - Manager subs counted via `r.players` (`ReportView.jsx:44`).
- **Real-time:**
  - bounded wall-clock catch-up (`arenaRoom.js:281-288`);
  - 60 ms breathing after a slow frame (`arenaView.js:356`);
  - quality scaling under 2 fps (`quality.js:60`);
  - bots relieve an idle human (`bot.js:80,89`).
- **UX:**
  - `module` passed on "Rejouer" (`ArenaGame.jsx:176`);
  - keeper dive on the contextual shoot key (`arenaView.js:279-281`);
  - `.training` width (`styles.css:195`);
  - `clubOf` guard (`season.js:45`).

→ **No open defect.** Open: the PO's acceptance, and the 6 backlog items W-049…W-054.

### UAT-001 (PO acceptance test, status `ready`)
- **Not executed:** "Testeur : En attente". All 23 steps are open, as is the product decision.
- The public release waits on it.
- **Engine interaction:**
  - Steps 3 and 13 describe the Manager parity the unified engine must keep: live strategy change, power-up, sub, 2D/3D toggle, ×1/×2/×4, pause, full report, cameras.
  - Step 4 and the controls steps describe the Arena controls.
  - Use them as the **parity checklist** of the engine lot.
- Step 1 does not mention the brand, but every step will run under the new name.

### UAT-002 / W-030 (exploratory player test, `draft` / `active`)
Still open:
- the run is unfinished: it needs 3 effective hours;
- **not validated:** held inputs, gamepad, audio listening, 10 humans, remote network, online end and rematch, full championship, Manager half-time talk, auto-follow after a pass, summary copy, progression with an account;
- the TD fixes need a retest in Edge;
- the Edge profile on 127.0.0.1:8787 still has "call for the ball" remapped to B. This is an environment chore, not code.

### W-031 (UAT-002 fixes, `review`)
Code verified present:
- **TD-002:** `canPause`/`setPaused` `arenaRoom.js:41-51`, `a.pause` `:176`, tick gating `:282,292`, view freeze `ArenaGame.jsx:48,66,179-180`.
- **TD-003:** `managerRoom.js:160-181`, `SetupView.jsx:25,47`.
- **TD-006:** `MatchView.jsx:133-141`.
- **TD-007:** sticky preview only at ≥ 901 px, `styles.css:303`.
- **TD-008:** FAQ keys injected `Help.jsx:20`.
- **TD-004:** adaptive bloom `arenaView.js:340-343`, reduced FX `:105-111`, glass and net fade in `stadium.js`.

Remaining: TD-004 A2 (visual check on a real GPU in Edge), the UAT-002 resume, TD-005, the B remap.

### TD records
| TD | Status | Verified in code | Still open |
|---|---|---|---|
| TD-001 shared/data ignored | review | `.gitignore` uses `/data/`; `git check-ignore shared/data/roster.js` → none; `git ls-files shared/data` → 10 files | Only the formal acceptance |
| TD-002 Arena pause | accepted | yes (see above) | Edge retest during UAT-002 |
| TD-003 Manager setup time | accepted | yes | Edge retest |
| TD-004 readability near goals and walls | **review** | yes | **A2 PO visual validation on a GPU.** D-001 accepted that the near crowd may occlude when the camera sits behind a goal. **The planned "much more detailed crowd" makes this worse:** add a near-camera crowd fade, which D-001 names as a future option, to the premium crowd lot. |
| TD-005 Higgsfield study | **active** | n/a | PO action (needs the PO's account, per D-002); move it to a PO-owned or blocked state |
| TD-006 Manager kick-off scroll | accepted | yes | Edge retest |
| TD-007 locker-room overlap | accepted | yes | Edge retest |
| TD-008 help/FAQ keys and synergy l10n | accepted | yes | Edge retest |

### Carried over from AC-006 (sprint-7 audit), still open in code
- **`npm test` contains a 31 s real wait** (`tests/server.test.js:114`, reconnection test). This breaks the roadmap Definition of Done rule: no real wait over 5 s in `npm test`; delays must be injectable.
- **Passive React touch listeners** (`ArenaGame.jsx:300-305`): moved into W-044.
- Source-text tests (for example `tests/smoke-slow.test.js:22-25`, regexes over the script source) are still there, against the Definition of Done's preference for behaviour tests.

---

## 6. Bugs found (with evidence), separate from suggestions

| # | Severity | Evidence | Problem |
|---|---|---|---|
| B1 | Low-Med | `src/audio/voice.js:6`, `MatchView.jsx:102` | `speak()` returns early when a line was spoken in the last 2.5 s, **before** the `cancel()`. Manager speaks a SAVE or POWERUP 50 % of the time, so a goal scored on the rebound of a save (under 2.5 s later) is **silently not announced**. W-041's pre-emption rule fixes this. |
| B2 | Low | `arenaRoom.js:319-320,337`, `ArenaGame.jsx:272,278`, `progression.js:67-68` | Arena MVP is inconsistent. The room credits a "human MVP" (only `userId` accounts, if the personal rating ≥ best rating − 0.4) to `personal[slot].mvp`, the XP entry `mvp` (the "Médaille Fields" achievement) and the `a_mvp` challenge. The end screen shows `end.mvp`, the sim's best-rated slot. An account player can be told a bot is "homme du match" while being credited MVP; guests never get the human rule. W-042 must choose one rule. |
| B3 | Low | `SetupView.jsx:15-20,30` | On a remount (F5 or reconnect during composition), the strategy starts from `club.strategy` before `seat.strategy`. Formation is protected by `useClub`; strategy is not. The sync effect (`:30`) then re-sends `m.setup` with the club default and **overwrites the strategy already chosen**. Fix in W-052. |
| B4 | Low (training only) | `arenaRoom.js:177`, `sim.js:183-195,608-613` | `a.drill` is accepted in any sim phase. During `goal`, `startSetPiece` replaces the phase, so the pending kick-off after the goal never happens. During `halftime`, `HALFTIME` is emitted again on the next tick. W-050 adds drill kinds: add a guard `sim.phase ∈ {play, kickoff, setpiece}`. |
| B5 | Observation | `arenaRoom.js:327` (`oppElo:null`), `progression.js:122`, `server/db.js:194` | Arena ELO never changes, so the Arena leaderboard sorts on a constant 1000 and then on wins. This looks like a design gap rather than a regression. It matters for leaderboards and RPG titles, and for W-048 ("ELO stays per match"). |
| B6 | Process | `tests/server.test.js:114` | 31 s real `setTimeout` inside `npm test` (Definition of Done violation, open since AC-006). |
| B7 | Rename risk | `scripts/smoke-online.mjs:67` | The smoke script waits for the text "Lab League". The rename will break `smoke-online` unless the script is updated in the same commit. Other brand strings: `index.html:6,16`, `App.jsx:79`, `Home.jsx:23`, `ReportView.jsx:73`, `src/i18n/{fr,en}.js:4`, `package.json:4`, `server/index.js:102`, `README.md:1`, `deploy/HOSTINGER.md`, `.method/project.json`. |
| B8 | Med (touch) | `src/three/input.js:81-84` | Touch "pass" is a one-shot edge and is excluded from `passHeld`, so the keyboard's contextual "held Pass = Press" cannot exist on touch (W-044 A2). |

**Suggestions** (not bugs):
- Remove the dead `RED`/`YELLOW` handling: no cards exist (`MatchView.jsx:17,102`, `ReportView.jsx:118`, `engine.js` stats).
- Reuse `SYNERGIES` names in `MatchView.jsx:274`.
- Move `MATCHUP`/`matchupFactor` (`engine.js:24-32`; imported by `Help.jsx:5`, `ai.js:4`, `MatchView.jsx:10`) into a tactics module that survives the engine rewrite.
- Extract an engine-neutral "minute" formatter, replacing the `TICKS_PER_MIN` uses at `MatchView.jsx:150` and `ReportView.jsx:118`.

---

## 7. Proposed implementation order (minimises rework around the engine change)

**Phase 0: method hygiene (no code).**
- Set W-046 and W-053 to `ready` with the D-002 decisions, and add the shootout criterion to W-053.
- Write a decision record for W-047 (format: 4 seats, semi-finals and final; ELO effect; reward = palmarès trophy; forfeit and bot replacement).
- Move TD-005 to PO-owned.
- Write down the **report contract C1**, plus a behaviour test that pins it.

**Phase 1: engine-independent quick wins** (they touch neither `sim.js` core nor the Manager engine):
- W-049 (S);
- W-050 (S-M, with the B4 guard);
- W-052 (S-M, with the B3 fix).
They only add UI that the premium restyle will pick up through CSS classes.

**Phase 2: rename and logo** ("Pro Scientific Soccer"). Brand tokens, update `smoke-online.mjs:67` in the same commit (B7), `.method/project.json`. Do it early because W-042 (card) and W-043 (manifest) use the brand.

**Phase 3: unified Manager engine.**
- ArenaSim gains per-team formation, roles, strategy, synergy and talk modifiers (C6, C7).
- `ManagerRoom` runs ArenaSim with `BotManager` adapted, and `MatchView`, `pitch.js` and 3D are rewired; `managerAdapter.js` goes away.
- Report adapter keeps C1.
- Decide C5: headless ArenaSim for background fixtures, or a kept estimator.
- AI upgrade: special dribbles and every skill.
- Rewrite `manager-engine`, `gameplay6`, `loadout-switch`, `security` and the server Manager flow tests.
- Use UAT-001 steps 3 and 13 as the parity checklist.

**Phase 4: decisive results and multi-match formats.**
- W-053: sim tiebreak. Golden goal keeps `GOAL_PAUSE`; the W/L mapping for shootouts is decided.
- Then W-048 (series, forced tiebreak in Arena series).
- Then W-047 (tournament on the new ManagerRoom, reusing the shootout for Manager knockouts).

**Phase 5: Manager career items on the new engine.**
- W-054 (season player stats via C1 `players[]`).
- W-051 (duration and speed as abstract room options mapped to ArenaSim, favourite club strategy, `career` in `PATCH /api/me`).

**Phase 6: spectacle.**
- W-040 (mode-agnostic highlights; can enable Manager 3D too).
- W-041 together with the **per-character player voices** (one audio lot with the CC0 sound work).
- W-042 (share card with the new logo; B2 MVP rule settled first).

**Phase 7: premium graphics, sound, detailed crowd and premium UI.**
- Include the near-camera crowd fade (TD-004 and D-001).
- Then W-045 (rem conversion, team ground rings, minimap shapes) and W-044 (touch HUD on the new layout, passive-listener and B8 fixes).

**Phase 8: horizontal RPG progression.**
- XP and levels per scientist, specialisation tree applied inside `sim.js` `statOf`/`skillMove`, cosmetics.
- Then W-046 (guest scientists with their trees, voices, looks, power-ups; split `ROSTER` from `GUESTS` so the 16-count tests keep guarding the originals).

**Phase 9: W-043 PWA last.**
- Precache the final asset list (self-hosted fonts, CC0 sounds, logo icons). Never `/api` or `/ws`.
- First record the current offline behaviour (A1).
- Then fix B6 (injectable reconnection delay), run the full smoke suite on port 8791, and hand UAT-001 to the PO.

Why this order:
- Phase 1 items are cheap and do not depend on the engine.
- Everything that reads Manager output (W-042, W-047, W-048, W-051, W-054) comes after the engine, or relies on the pinned C1.
- Everything that restyles the HUD or the CSS (W-044, W-045) comes after the premium UI.
- Everything that ships assets (W-043) comes last.
- W-053 sits right after the engine because `sim.js` is the shared hot spot, and because W-048 and W-047 need decisive results.
