# Manager mode — subsystem map and audit (branch `sprint-8`)

Scope: everything that produces or consumes a Manager match. I read these files in full: `shared/manager/engine.js` (684 lines), `shared/manager/ai.js`, `shared/manager/season.js`, `shared/rooms/managerRoom.js`, `shared/rooms/base.js`, `shared/lobby.js`, `shared/challenges.js`, `shared/progression.js`, `shared/data/content.js`, `shared/data/enrichment.js`, all of `src/pages/manager/*`, `src/render2d/pitch.js`, `src/three/managerAdapter.js`, the five named tests, and the Manager parts of `tests/security|loadout-switch|gameplay6|uat2-fixes|server.test.js` and `scripts/smoke-*.mjs`. I also read `shared/action/sim.js` and `shared/action/bot.js` (the target engine) and the relevant parts of `src/three/arenaView.js` and `src/three/visual/avatar/anim.js`.

No project file was modified. The numbers below marked "measured" come from throw-away scripts in `scratchpad/exp/*.mjs` (speeds, matchup matrix, formations, possession, bots, teleports, Arena cost). They import the real modules read-only.

---

## 1. ManagerEngine public surface

### 1.1 Module exports (`shared/manager/engine.js`)

| Export | Line | Value / role | Imported by |
|---|---|---|---|
| `TICKS_PER_SEC` | 13 | `10` (1 tick = 0.1 s of game time) | nobody outside (implicit `/10` in MatchView:219) |
| `DEFAULT_HALF_TICKS` | 14 | `1200` (120 s game time = "20 minutes" shown) | managerRoom.js:4,23 |
| `TICKS_PER_MIN` | 15 | `60` (displayed minute = 60 ticks) | MatchView.jsx:10,150 ; ReportView.jsx:8,118 |
| `MATCHUP` | 24-31 | xG multiplier table, attacker strategy → defender strategy | manager-engine.test.js:3,68 |
| `matchupFactor(a,d)` | 32 | `MATCHUP[a]?.[d] ?? 1` | ai.js:4,65 ; MatchView.jsx:205 ; Help.jsx:5,72 |
| `ManagerEngine` | 38-676 | the engine class | managerRoom.js:206 ; tests |
| `simulateMatch(setup,{seed,onTick})` | 679-684 | runs `tick()` until it returns false (guard 20000) | season.js:93 ; manager-engine.test.js:25,41 |

Constants that are not exported but leak into consumers: `PU_DURATION_SCALE = 2` (line 17, hard-coded again as `pu.duree * 2` in MatchView.jsx:217), `MAX_SUBS = 3` (18), `GOAL_Y = 30, GOAL_HALF = 6` (16, the goal mouth is y ∈ [24, 36]), and the dead `EXCLUSION_TICKS = 120` (19).

### 1.2 Constructor input (`TeamSetup`, engine.js:39-74)

`new ManagerEngine({ home, away, seed = 1, halfTicks = 1200, halftimeTicks = 60 })`. Each side is:

```
{ name, colors:[c1,c2], crest, lineup:string[5] (index 0 = goalkeeper), bench:string[],
  formation:"2-2"|"1-2-1"|"2-1-1"|"1-1-2", strategy:id,
  loadouts?:{charId:[puId,puId]}, stats?:{charId: 9-stat allocation} }
```

- The room adds extra keys that the engine ignores: `pseudo`, `bot`, `looks` (managerRoom.js:199).
- The bench is filtered to drop lineup ids, then cut to 3 entries (line 58).
- A bad formation falls back to `"2-2"` and a bad strategy to `STRATEGIES[0]` (equilibre) (line 59).
- `withStats(getPlayer(id), stats[id])` applies the manager's own point allocation (line 64). An unknown id throws `"Joueur inconnu"`.
- `sanitizeLoadout(id, loadouts[id]).map(getPowerUp)` keeps 2 power-ups per player (line 65).

Per-player runtime state `pl[id]` (line 66):

```
{ id, p (frozen player, p.attributs), side, pus:[PU defs], x, y, tx, ty, bx, by, slot,
  stamina 0..100, onPitch, yellow, red, stats:newStats(), rating }
```

Per-team runtime state `teams[side]` (lines 56-62):

```
{ side, name, colors, crest, lineup, bench, used, formation, strategy (STRATEGY object),
  score, subsLeft, excluded[], pending, synergy {attr:+n}, synergies [ids], talk?,
  stats {shots,onTarget,xg,passes,passesOk,tackles,fouls,yellow,red,saves,powerups,subs,corners} }
```

### 1.3 Time model, phases, half-time, speed

- **Units.** 1 tick = 0.1 s of game time. `time` counts ticks and does not advance during `halftime` (lines 192-197). It does advance in every other phase (kickoff, foul, penalty, goal): stoppages run the clock.
- **Phases.** `"kickoff" | "play" | "foul" | "penalty" | "goal" | "halftime" | "ended"`.
  - Kickoff lasts 20 ticks. A goal pause lasts 30 ticks (611). A foul lasts 12 ticks (534). A penalty lasts 25 ticks (533).
  - Half-time lasts `halftimeTicks` (204). The room sets it to `100 × speed`, so half-time is always 10 s of real time (managerRoom.js:206). When every connected human has chosen a team talk, the room cuts it to `15 × speed` ticks, i.e. 1.5 s real (managerRoom.js:226).
- **Half-time.** It starts when `time === halfTicks` (204). Every player gets +18 stamina and a `HALFTIME` event fires. At the end of half-time: `half = 2`, `kickoff("away")`, `SECOND_HALF` event (193). Teams do not swap ends.
- **End.** The match ends when `time >= maxTime` (= `2 × halfTicks`). `finish()` computes the ratings and emits `END` (205, 627-639). `tick()` returns `false` from then on.
- **Durations.** `halfTicks` options are 600 (Short), 1200 (Normal) and 2400 (Long) (ManagerHub.jsx:31). The room clamps the value to 300..2400 (managerRoom.js:23). Season background matches use 600 (season.js:93).
- **Speed ×1/×2/×4.**
  - The engine knows nothing about speed. The room calls `tick()` every `max(25, round(100/speed))` ms (managerRoom.js:217): 10, 20 or 40 ticks per real second.
  - `m.speed` is accepted only when one seat is a bot and the sender is the host (managerRoom.js:84). It also resets `halftimeTicks`.
  - Online rooms are created at `speed: 2` (ManagerHub.jsx:43-44) and cannot be changed.
- **Displayed clock.** MatchView maps any `halfTicks` onto 0..40 minutes: `minOf(tk) = min(40, floor(tk/60 × 1200/halfTicks))` (MatchView.jsx:150). ReportView uses `e.t/60 × 2400/duration` (ReportView.jsx:118). The xG chart axis is fixed at 0..40' (ReportView.jsx:24).

### 1.4 Commands (lines 129-176)

- `command(side, cmd)` queues the command. The queue is bounded at 64 (`queue`; security.test.js:47 checks this). Queued commands are applied at the start of the next `tick()` (line 190) and replay deterministically.
- `applyCommand({side, type, ...})` returns `true/false`. It returns `false` on every command once the match has ended. Tests call it directly.

| `type` | Payload | Rules | Effect | Event |
|---|---|---|---|---|
| `strategy` | `id` | id must exist in the prototype-less `STRATEGY_BY_ID` | `t.strategy = obj` (applies the stat modifiers, speedMod, shootBias, drain, and the targeting/decision branch) | `STRATEGY {strat}`, emitted **even when the strategy is unchanged** |
| `formation` | `id` | id must exist in `FORMATIONS` | `placeFormation` (new base positions and roles) | none |
| `powerup` | `pid`, `pu?` | see `activatePowerUp` below | buffs, heal, debuff | `POWERUP {pu}` + narration `power_up` |
| `sub` | `out`, `in` | `out` on the pitch and on the right side; `in` on the bench; `subsLeft > 0` | swap into the same slot; incoming stamina = 100; `subsLeft--`; `stats.subs++`; re-place; refresh synergies | `SUB {pid: in, pid2: out}` |
| `talk` | `id` | only during `halftime`, only once per team | `t.talk = TEAM_TALK` (attribute mods, `drain`, `fouls`, `stamina`) | `TALK {talk}` |

`activatePowerUp(side, pid, puId?)` (149-163):

- Checks: the player is on the pitch and on that side. If `puId` is not in the loadout, the first loadout PU is used instead (loadout-switch.test.js:176 relies on this). The cooldown `cooldowns[pu.id] > time` must have expired, and the same `pu.id` must not be active already.
- Effects:
  - Pushes `{pid, puId, until: time + duree×2, buffs, side}` into `activePU` and sets `cooldowns[pu.id] = time + pu.cooldown`.
  - `healStamina` heals the whole team. `debuffOpponents` pushes `{pid: oppId, puId: id+"_debuff", buffs, debuff: true}` for each opponent.
- The power-up's Arena effect (`pu.arena.effect`: firewall, dash…) is **not used** in Manager mode. Only `buffs` apply, plus four implicit special cases:
  - `perfect` pass: Vision buff ≥ 10 → +0.08 pass success (483).
  - `glue` dribble: Dribble buff ≥ 8 → +0.1 dribble success (502).
  - `perfect` shot: Finition buff ≥ 8 → xG ×1.15 and +0.1 on target (547).
  - `noDrain`: Endurance buff > 0 → drain ×0.6 (230).
- Units: `duree` is 30–50, so a PU lasts 60–100 ticks (6–10 s game time). `cooldown` is 400–650 ticks (40–65 s).

`attr(id, a)` (91-101) is the single stat accessor:

```
value = base attribute + strategy.modifiers + team synergy + talk.mods + active PU buffs (incl. debuffs)
if stamina < 70: value ×= 0.75 + 0.25 × stamina/70
clamped to [1, 99]
```

### 1.5 Snapshot (sent as `m.snap.s`, lines 648-661)

```
{ t: ticks, max: maxTime, half: 1|2, phase,
  score: [home, away],
  ball: { x, y (1 decimal, units 0..100 × 0..60), o: charId|null,
          k: "pass"|"shot"|"loose"|null, tx?, ty? (target, undefined if none) },
  p:    { [charId]: [x, y, stamina] }    // ONLY the 10 players on the pitch (server.test.js:61 asserts 10 keys)
  pu:   [{ pid, id: puId, until }]       // active non-debuff PUs
  debuff: [pid, ...],
  cd:   { [puId]: tick when ready },     // absolute ticks; keyed by PU id
  poss: [h%, a%],
  live: [[shots, onTarget, xG 1dp] home, [...] away],
  teams: { home|away: { talk: id|null, lineup, bench, strategy: id, formation, subsLeft,
                        synergies: [ids], cards: {} /* always empty */ } } }
```

The coordinate frame: home defends x = 0 and attacks x = 100. The y axis runs 0..60 across the pitch. The goal mouth is y ∈ [24, 36].

### 1.6 Events (`engine.events`, sent in increments as `m.snap.ev`, and in full in `m.init.events` on reconnect)

Every event has the shape `{ t: tick, type, side: "home"|"away"|null, pid: charId|null, pid2: charId|null, n?: narrKey, ...extra }`, built by `event()` (179-185). `n = narrKey(category, scorerDomain, rng)` returns `{c, d, i}`. Clients render it in their own language through `narrText` (content.js:115-127). `narrKey` **consumes the engine RNG**, which matters for determinism.

| Type | Emitted at | side / pid / pid2 / extra | Narration category |
|---|---|---|---|
| GOAL | 610 | scoring side; scorer; assist or null; `score:[h,a]`, `kind:"open"/"freekick"/"penalty"` | `but_marque` |
| MISS | 589 | shooting side; shooter | `tir_rate` |
| POST | 588 | shooting side; shooter | — |
| SAVE | 599, 623 | keeper's side; keeper; shooter; `penalty?:true` | `arret` |
| BLOCK | 553 | **defending** side; null; shooter | — |
| TACKLE | 523 (45% of tackles) | defender side; defender; victim | `tacle_reussi` |
| INTERCEPT | 412 | interceptor side; interceptor | `tacle_reussi` |
| DRIBBLE | 507 (35% of successful dribbles) | dribbler side; dribbler; beaten defender | `dribble_reussi` |
| PASS | 493 (passes > 30 units, or 12%) | passer side; passer; receiver | `passe_decisive` |
| FOUL | 529 | fouler side; fouler; victim | `faute` |
| PENALTY | 533 | **fouled** side; victim | — |
| POWERUP | 161 | side; activator; `pu` | `power_up` |
| SUB | 174 | side; in; out | — |
| STRATEGY | 134 | side; `strat` | — |
| TALK | 142 | side; `talk` | — |
| HALFTIME / SECOND_HALF | 204 / 193 | null | — |
| END | 638 | null; `score` | — |
| RETURN, YELLOW, RED | never emitted (dead, see §6) | | |

`report().events` filters with `type !== "PASS" || n`. That filter is a no-op: every PASS event carries `n`.

Measured event frequency (equilibre vs equilibre, halfTicks 1200, 60 matches), per match: GOAL 5.15, MISS 6.65, SAVE 8.75, PASS 13.6, INTERCEPT 13.7, DRIBBLE 10.3, TACKLE 6.5, BLOCK 2.1, POST 0.87, FOUL 1.05, PENALTY ≈0.01.

### 1.7 Statistics, ratings, xG and man of the match

**xG model** (`shoot`, 541-568). Distance is in metres: `d = dist × 0.4`.

```
pressure = 0.7 if the nearest opponent is < 3 units, 0.85 if < 6, otherwise 1
xg0 = clamp(0.55·e^(−max(0,d−2)/8.5) · cos(angle)^1.3 · pressure, 0.02, 0.7)   (direct free kick: xg0 = 0.1)
skill = (Finition·0.7 + Sang-froid·0.3) / 100
blockers = defenders inside the shooter→posts triangle   (blockersFor, 571-581)
iso = (open play and 0 blockers ? 1.25 : 0.7^blockers) · matchupFactor(myStrat, oppStrat)
xG = clamp(xg0 · (0.6 + 0.75·skill) · (perfect ? 1.15 : 1) · iso, 0.01, 0.85)
pOnTarget = clamp(0.3 + 0.45·skill·pressure + perfect·0.1 − 0.05·blockers, 0.2, 0.9)
P(goal | on target) = clamp(xG / pOnTarget, 0.05, 0.95)
```

- Before the shot resolves, an open-play shot is blocked with probability `0.3 × blockers` (`BLOCK`, ball becomes loose).
- At resolution (`resolveShot`, 583-602):
  - `pGoal' = clamp(pGoal · (1.55 − ref/100·0.8) · (keeperOut ? 1.35 : 1), .04, .96)`, where `ref = Réflexes·0.75 + Sang-froid·0.25` and `keeperOut` means the keeper is more than 12 units from the line.
  - On a save, the keeper catches the ball 55% of the time and parries it otherwise.
  - An off-target shot becomes a POST 12% of the time and a MISS otherwise. Either way the keeper gets the ball immediately.
- Penalty (615-624):
  - The xG is recorded as 0.7 and the shot is always counted on target.
  - `p = clamp(0.7 + (Fin+SF−150)/200·0.4 − (Réflexes_gk−55)/100·0.35, 0.45, 0.93)`.
- `xgTimeline` collects `[tick, 0|1, xg 2dp]` for every shot and penalty (563, 619).

**Team and player stats.**

- `teams[s].stats` holds `shots, onTarget, xg, passes, passesOk, tackles (incl. interceptions), fouls, yellow, red, saves, powerups, subs, corners`. `corners` is always 0.
- `report()` adds `possession`, computed from `possTicks` (201-202): the owner's side gets the tick, or the last possessing side if the ball is loose.
- Player stats (`newStats`, line 36): `goals, assists, shots, onTarget, xg, passes, passesOk, tackles, interceptions, dribbles, saves, conceded, fouls, yellow, red, powerups, minutes`. `minutes` grows by 1/60 per tick on the pitch.
- Assist (608): the last completed pass of the same side, by another player, within 60 ticks.

**Ratings** (`finish`, 634):

```
r = 6 + goals·1.0 + assists·0.6 + onTarget·0.12 + passesOk·0.015 + (tackles+interceptions)·0.15
      + dribbles·0.1 + (keeper ? saves·0.3 − conceded·0.22 : 0) − fouls·0.1 − yellow·0.3 − red·1.5
      + result·0.4 + powerups·0.05
keeper with a clean sheet: +0.6
clamped to 3..10, rounded to 1 decimal
```

"Keeper" here means `lineup[0]` at the final whistle. The Arena uses a different formula (sim.js:853).

**MVP** (`mvp()`, 641-643): the highest rating among players with minutes > 0; ties go to the player with more goals.

**`report()`** (665-675):

```
{ teams: { home|away: { name, colors, crest, score, formation, strategy (FINAL id), synergies,
           stats: {...team stats, xg 2dp, possession} } },
  players: [{ id, side, rating, stamina, stats:{...player stats, xg 2dp, minutes int} }]  // minutes>0 only (subs included)
  mvp, events, duration: time (= maxTime), xgTimeline }
```

### 1.8 Fouls, penalties, cards

- **Duels.** `duel()` (511-524) succeeds with `pTackle = clamp(.38 + (Tacle_d − Dribble_a)·.008 + (Force_d − Force_a)·.003 + (after dribble .15), .1, .85)`.
- **Foul chance** when the tackle succeeds: `pFoul = (0.1 + pressing 0.1 + park_bus 0.03) × discipline × talk.fouls`, with `discipline = clamp(1.4 − (Tacle·.6 + SF·.3 + Vision·.1)/99·1.05, .3, 1.3)`.
- **Free kicks and penalties** (`foul()`, 526-537):
  - The fouled player keeps the ball.
  - In the box (`|x − ownGoal| < 14` and `12 < y < 48`) → `penalty` phase (25 ticks) and a `PENALTY` event.
  - Otherwise → `foul` phase (12 ticks). If the victim is within 30 units of goal, there is a 50% direct free-kick shot when play resumes (211).
- **No cards.** The comment at line 530 confirms it, gameplay6.test.js:144-152 asserts it, and Vision §3 (Vision.md:75, "sans cartons") requires it. However, the card and exclusion machinery is still present as dead code (see §6, D12).

### 1.9 Halftime team talk, synergies, stamina

- **TEAM_TALKS** (content.js:149-154). Each team picks one, which lasts for the whole second half:
  - `brainstorm`: Vision +3, Sang-froid +2.
  - `deadline`: Vitesse +3, Finition +2, drain ×1.15.
  - `peer_review`: Tacle +3, Force +2, fouls ×0.6.
  - `coffee`: +12 stamina, applied immediately on top of the +18 everyone gets at half-time.
- **Synergies** (enrichment.js:47-73). `activeSynergies(players)` counts the starters whose `domaine` contains one of the `match` fragments; at least 2 are needed. `PLURI` applies when all 5 domains differ (+1 to every attribute). The bonuses are summed into `teams.synergy` and applied in `attr()` to every player of the team. They are recomputed after each substitution (`refreshSynergy`, 84-89).
- **Stamina** (`updateStamina`, 223-235). Drain per tick:

  ```
  (0.016 + 0.005·rng) × strategy.drain × talk.drain × (1.3 − Endurance/100·0.6) × (keeper 0.4) × (Endurance-buff PU 0.6)
  ```

  Stamina hits play twice: `attr()` (×0.75..1 below 70) and the speed formula (×0.55..1).

### 1.10 Room protocol (`shared/rooms/managerRoom.js`)

Client → server:

- `m.club {club}` (lobby)
- `m.bot {level}` (host, lobby)
- `m.start` (host)
- `m.pick {id}`, `m.autopick`, `m.autodraft`
- `m.setup {lineup, formation, strategy, ready, loadouts?}`
- `m.loadout {id, ids}`
- `m.cmd {cmd}`. `sanitizeCmd` (278-282) keeps only `{type, id, pid, pu, out, in}`, each a string of at most 32 characters.
- `m.speed {speed}`, `m.pause {paused}`
- `m.rematch`, `emote {e}`

Server → client:

- `room.state`: `stateFor`, 254-265.
- `m.picked {side, id}`.
- `m.init {setup: matchSetup(), events}`: at kick-off with `events: []`; on reconnect with the full event list (48).
- `m.snap {s: snapshot, ev: new events}`: once per tick (229).
- `m.report {report, progression: {home?, away?}}`: each progression entry is the result of `applyMatchResult`, i.e. `{userId, xpGained, eloDelta, newAchievements, grade, gradeUp}` (248).

Loop (`step`, 221-231): every `BotManager.think(e)` command goes through `e.command`, then the half-time shortcut, then `e.tick()`, then the snapshot and event broadcast. When the match ends, `end()` (233-251) builds progression entries (`mode:"manager"`, result, `goalsFor/Against`, `shots`, `vsHuman`, `oppElo`, `abandoned`) for each seat with a `userId`.

Bots: an empty seat at draft start gets `seat.bot = level` (122). A seat whose human is disconnected at kick-off gets a `BotManager` (207). A human who leaves mid-match is replaced by a Chercheur bot (64), and gets control back on rejoin (44).

---

## 2. Consumers (file:line)

### 2.1 Engine object API

| Consumer | What it uses |
|---|---|
| `shared/rooms/managerRoom.js:206-231` | `new ManagerEngine({...matchSetup(), seed, halfTicks, halftimeTicks})`, `command`, `tick`, `events`, `snapshot()`, `report()`, `phase`, `phaseTimer` (written, 226), `halftimeTicks` (written, 84), `teams[sd].talk` (226) |
| `shared/manager/ai.js:75-119` (`BotManager.think`) | `eng.phase`, `eng.time`, `eng.maxTime`, `eng.teams[s].{talk, score, strategy.id, subsLeft, bench, formation}`, `eng.onPitch(s)`, `eng.opp(s)`, `eng.keeperOf(s)`, `eng.pl[id].{stamina, pus[].{id,type,healStamina}, slot}`, `eng.ball.x` (manager units, thirds at 38/62), `eng.activePU[].pid`, `eng.cooldowns[puId]` |
| `shared/manager/season.js:93` | `simulateMatch({home, away, halfTicks: 600}, {seed}).report().teams.{home,away}.score`, called synchronously twice per matchday from `recordDay` (in the browser via ManagerRoomPage.jsx:32) |
| `shared/manager/ai.js:64-66` | `matchupFactor` → `bestResponse` (Nobel counter-pick; MatchView hint) |
| `src/pages/Help.jsx:72` | `matchupFactor` (matrix table) |
| `shared/rooms/arenaRoom.js:8,157` | `ROLE_SCORE` from ai.js (Arena bot character choice) |

### 2.2 Snapshot consumers (`m.snap.s`)

| File:line | Fields |
|---|---|
| MatchView.jsx:95 | `s.teams[side].lineup` (mutates `meta.keeper`, `meta.ids`) |
| MatchView.jsx:96 | `rend.push(s, 100/speed)` (2D) |
| MatchView.jsx:97 | `adapter.convert(s, m.ev, 0.1/speed)` → `v3.setSlots`, `v3.pushSnapshot` (3D) |
| MatchView.jsx:117 | `s.phase`, `s.ball.x` (crowd volume); UI state throttled to one update per 180 ms |
| MatchView.jsx:147-163 | `s.teams[me]`, `s.t` → clock, `s.phase === "halftime"`, `s.poss`, `s.live[side][0..2]`, `s.score` |
| MatchView.jsx:178-188 | half-time overlay, `myTeam.talk`, sends `{type:"talk"}` |
| MatchView.jsx:205-208 | `s.teams[oppSide].strategy`, `myTeam.strategy` + `matchupFactor` ▲▼ |
| MatchView.jsx:213-219 | PU buttons: `myTeam.lineup`, `s.pu[].id/.until`, `s.cd[puId]`, `s.t`, **`pu.duree*2`**, `pu.cooldown`, **`/10`** ticks→seconds |
| MatchView.jsx:227-233 | `myTeam.subsLeft`, `.bench`, `.lineup`, `s.p[id][2]` (stamina colour) |
| MatchView.jsx:241, 270-276 | `s.teams[side].synergies` (names hard-coded at 274) |
| render2d/pitch.js:17-19 | `push(snap, tickMs)` interpolation |
| render2d/pitch.js:41-72 | `cur.ball.{x,y,tx,ty,o,k}`, `cur.p[id][0..2]`, `cur.pu[].pid`, `cur.debuff`, `cur.teams[side].cards[id]`; pitch 100×60 at 10 px/unit, goal y 24..36 (line 89), box 15 units deep and 14..46 wide (131) |
| three/managerAdapter.js:25-66 | `s.teams.{home,away}.lineup`, `s.p`, `s.pu[].{pid,id}`, `s.ball.{x,y,o,k,tx}`, `s.phase`, `s.half`, `s.score`, `s.t` |
| tests/server.test.js:60-61 | `snap.s.p` has exactly 10 keys |
| tests/rooms.test.js:49 | reconnect receives `m.init` then `m.snap` |
| scripts/smoke-browser.mjs:82 | `window.__ll3d.latest.b/.p` (adapter output) |

### 2.3 Event consumers

| File:line | Use |
|---|---|
| MatchView.jsx:17-18 | `EV_COLORS`, `SHOWN` (TALK, GOAL, MISS, SAVE, TACKLE, INTERCEPT, FOUL, YELLOW, RED, DRIBBLE, PASS, POWERUP, SUB, STRATEGY, POST, PENALTY, BLOCK, HALFTIME, SECOND_HALF, END, RETURN) |
| MatchView.jsx:20-38 | `eventText(ev)`: `ev.n` → `narrText(n, {joueur, pu})` (+ assist for GOAL); fallbacks per type using `pid/pid2/strat/talk`; i18n keys `ev.*` (fr.js:117,140-142) |
| MatchView.jsx:98-115 | `pitch.fx(ev)`; `speak()` on GOAL, and on SAVE/POWERUP/RED when `ev.n` (50%); goal banner `{side, pid}`; sfx per type; STRATEGY by the opponent → `bestResponse` toast; feed (keeps the last 80) |
| MatchView.jsx:246 | `evtype.*` label, `setup[ev.side].name`, `minOf(ev.t)` |
| render2d/pitch.js:20-33 | GOAL (side), SAVE/POWERUP/TACKLE/INTERCEPT/FOUL/YELLOW/RED (pid position), POST/BLOCK (ball position) |
| three/managerAdapter.js:35-38, 58-64 | gestures for TACKLE/INTERCEPT/SAVE; mapping to Arena types: GOAL, SAVE, TACKLE, INTERCEPT→TACKLE, POWERUP, FOUL, POST, HALFTIME, END, SECOND_HALF, MISS→SHOT; plus a synthetic SHOT when `ball.k` becomes `"shot"` |
| ReportView.jsx:19,27 | GOAL markers on the xG chart (`g.t`, `g.side`) |
| ReportView.jsx:55,71 | scorers for the summary (`g.pid`) |
| ReportView.jsx:118 | highlights GOAL/POWERUP/RED/PENALTY/SUB with the minute formula |
| tests | manager-engine.test.js:21 (`type+t` sequence), :27 (HALFTIME), :120 (TALK); gameplay6.test.js:150 (FOUL > 0, YELLOW/RED = 0) |

### 2.4 Report and result consumers

| File:line | Use |
|---|---|
| managerRoom.js:236-248 | `report.teams.{home,away}.score`, `teams[side].stats.shots` → progression entries → `lobby.onResults` → server/api.js:237-251 `reportResults` → shared/progression.js:104-145 `applyMatchResult` (stats.manager, XP via `xpForEntry`, ELO only when `vsHuman` and `oppElo` is a number, achievements `clean_sheet`/`beat_human`/`rout`) |
| ReportView.jsx:34-39 | result W/D/L from scores; `msg.progression[mySide]` chips (85-92) |
| ReportView.jsx:41-53 | `recordMatchResult` (src/store/challenges.js:27 → shared/challenges.js `applyMatch`): `{id:"m:CODE:side", mode, win, goalsFor, onTarget, possession, strategy (FINAL strategy), bot: setup[opp].bot, domaines (players with minutes>0), scorerDomaines}` |
| ReportView.jsx:54-58 | `r.mvp`, `r.players` (sorted by rating), stat rows `possession, xg, shots, onTarget, passesOk/passes, tackles, saves, fouls, powerups, subs` |
| ReportView.jsx:61-68 | coach tips: `p.stamina < 35`, accuracy, fouls > 3, possession < 40, powerups 0, `xg > score + 1.2` |
| ReportView.jsx:13-30 | XgChart: `r.duration`, `r.xgTimeline`, `teams.*.colors/score` |
| ManagerRoomPage.jsx:26-33 | season: `report.report.teams[me].score` → `recordDay(season, gf, ga)` → `saveSeason` (localStorage `ll.season`) |
| SeasonPage.jsx:22-26 | `game.create("local","manager",{bot: levelOf(season), autostart, speed:1, botClub, season:{id,day}})` |
| shared/challenges.js:68-76 | `m_win`, `m_goals` (goalsFor), `m_shots` (**on-target** shots), `m_possession` (best single match ≥ n = 55), `m_strategy_win` (final strategy), `m_beat_bot`, `sci_*` |
| src/pages/Club.jsx:7,15,54-66 | season `career` (DIVISIONS, clubOf, ME) |
| src/pages/Home.jsx:111-112 | challenge text (`STRATEGY_BY_ID`, `DIFFICULTIES`) |

### 2.5 Smoke scripts (rely on the UI flow and timing, not on engine internals)

- `scripts/smoke-browser.mjs:71-97` clicks "×4", "Courte", "Lancer", "Draft automatique", "Prêt, coup d'envoi", then waits for "Fil du match".
  - It then opens "Vue Stade 3D", reads `window.__ll3d.latest.b/.p`, cycles the cameras while paused, and waits up to 150 s for "Homme du match".
  - A ×4 short match currently takes about 30 s plus half-time.
- `scripts/smoke-online.mjs:75-130` plays an online match at speed 2. It clicks the "Fission Nucléaire" strategy button and waits up to 240 s for "Homme du match", then checks XP and the rematch.
- `scripts/smoke-uat2.mjs:161-221` checks TD-003/TD-006: `.mv-top`, `.mv-pitch`, `.score`, `window.__llGame.room.phase`.
- `scripts/smoke-uat2.mjs:432-476` (W-037) plays a day at ×4 and expects "Montée en Laboratoire". It imports `newSeason/recordDay` directly, line 9.
- `scripts/smoke-uat2.mjs:478-505` (W-038) checks that the seeded `m_possession n=30` challenge progresses after a match.

---

## 3. Engine units → 3D (managerAdapter) and why players walk

### 3.1 Exact mapping (`src/three/managerAdapter.js`)

- **Space.** `SX = 0.4` m per unit (line 3). `toX(x) = (x − 50)·0.4` maps to [−20, 20] and `toZ(y) = (y − 30)·0.4` maps to [−12, 12] (line 4). This matches the Arena `FIELD` (L 40 × W 24, HX 20, HZ 12; sim.js:12).
  - The goal mouth y ∈ [24, 36] becomes z ∈ [−2.4, 2.4] (Arena `GOAL_HW` = 2.5).
  - The drawn box (15 units = 6 m deep, y 14..46 → ±6.4 m) matches the Arena `BOX_D 6`/`BOX_HW 6`. The engine's penalty test (`|x − own| < 14`, 12 < y < 48) is slightly different: 5.6 m deep and ±7.2 m wide.
- **Home/away.** home = team 0 (slots 0-4, `lineup` order, slot 0 = keeper) and attacks +x. away = slots 5-9 (14-15).
- **Time.** The caller passes `dt = 0.1/speed` seconds of **real** time (MatchView.jsx:97). Velocities are position deltas divided by real `dt` (42-43).
- **Per-player row.** It mimics `ArenaSim.snapshot().p` (13 fields): `[x, z, vx, vz, facing, stamina, flags, 0, action, 0, diveSign, 0, puMask]` (49).
  - `flags`: bit 1 = "sprint" if speed > **5.5 m/s** (48); bit 4 = dive; bit 8 = PU active.
  - `action`: `kick`/`pass` (0.4 s) when `ball.k` switches to shot/pass (33-34); `tackle` (0.55 s) on TACKLE/INTERCEPT; `dive` (0.7 s) on SAVE (35-38).
- **Ball.** `[x, shot ? 0.6 : 0.11, z, vx, 0, vz, ownerSlot]` (51-54). The ball never leaves the ground except at a fixed 0.6 m during shots. There are no lobs.
- **Phase.** `goal | halftime | ended`; everything else maps to `play` (55). There is no `setpiece` and no `sp` field, and the clock `c` is 0.

### 3.2 Real speeds (computed from `moveAll`, engine.js:368-378)

```
units/tick = ((V'/99)·0.62 + 0.18) · (0.55 + 0.45·stamina/100) · strategy.speedMod · factor · (carrier ? 0.85 + 0.15·Dribble/99 : 1)
V' = attr(Vitesse), already reduced by ×(0.75 + 0.25·st/70) when stamina < 70
m/s at ×1 = units/tick × 10 ticks/s × 0.4 m
```

Full stamina, equilibre (default profiles, `STAT_BUDGET` 612):

| Player | Vitesse | m/s |
|---|---|---|
| mederic | 92 | 3.02 |
| guillaume | 87 | 2.90 |
| david | 83 | 2.80 |
| theo | 76 | 2.62 |
| loic | 75 | 2.60 |
| joffrey, thibault | 67 | 2.40 |
| roland | 63 | 2.30 |
| romain | 60 | 2.22 |
| lucien | 58 | 2.17 |
| henry, djilani | 54 | 2.07 |
| aurelien | 53 | 2.05 |
| yacine | 49 | 1.95 |
| franck | 47 | 1.90 |
| patrice | 44 | 1.82 |

- Strategy multipliers: pressing ×1.15 (max ≈ 3.5 m/s), attack ×1.1, counter ×0.9, possession ×0.85, park_bus ×0.8. At 50% stamina: ≈ ×0.72.
- Measured over a full equilibre match (all players, play phase, 10 Hz samples): mean **1.86 m/s**, max **3.1–3.3 m/s**. Distribution: 16% below 1 m/s, 12% at 1–2 m/s, 71% at 2–3 m/s, **0% above 4 m/s**. park_bus: mean 1.39 m/s.
- Arena reference (sim.js:48-60, 70): `maxSpeed = 4.6 + 3.0·V/99` m/s (4.6–7.6), ×1.35 when sprinting (6.2–10.3), acceleration 16–26 m/s². Measured with an ArenaBrain bot match: median **5.06 m/s**, p90 7.6 m/s, sprinting 22% of the time.
- Ball speeds in the engine are realistic: pass 2.9 u/tick = 11.6 m/s, long pass 14.4 m/s, shot 16–23 m/s, loose ball 9–10 m/s. The ball moves 4–8× faster than the players, against roughly 3× in real football.

### 3.3 Why the avatars "walk"

1. The constants were tuned for a 2D canvas (100×60 units, ~0.5 u/tick looks lively at 10 px/unit). The 0.4 m/unit conversion was then applied without retuning. The result is a top speed of 1.8–3.0 m/s, against 4.6–10 m/s in the Arena.
2. The animation blends by speed (`anim.js`):
   - Locomotion: `poseMove` run weight = `smoothstep(1.8, 4.2, v)` (line 108). At 2.2 m/s the weight is ≈ 0.07, i.e. a walk pose.
   - Stride = `0.5 + 0.2·v` (477): a long walking stride.
   - Sprint pose: only when `flags & 1`, which the adapter sets above 5.5 m/s. That is never reached at ×1.
3. Fatigue is counted twice: in `attr` (Vitesse) and in the stamina factor of `moveAll`.
4. Many players sit on their target. `d <= spd` snaps to the target, and 16% of samples are below 1 m/s, so players idle often.
5. Velocity is divided by **real** `dt`, so animation speed depends on playback speed. At ×2, V = 60 gives 4.4 m/s (light run). At ×4 it gives 8.9 m/s, so everyone "sprints".
6. Visual teleports (measured):
   - A successful dribble moves the player 5 units = **2 m in one tick** (a 20 m/s spike). 65% of these jumps carry no event.
   - A goal snaps every player to kickoff spots **in the same tick** (jumps of up to 24.8 m measured). The ball is never shown crossing the line (see bugs B3/B4).

---

## 4. Contract for a replacement engine built on `ArenaSim` (D-002)

Goal: keep `managerRoom`, MatchView, ReportView, pitch.js, managerAdapter (or its successor), season, challenges, progression and the tests working. "MUST" items break something today if violated. "SHOULD" items need an equally simple consumer change.

### 4.1 Module and API (MUST)

- Keep `shared/manager/engine.js` exporting `ManagerEngine`, `simulateMatch(setup, {seed, onTick})`, `TICKS_PER_SEC = 10`, `TICKS_PER_MIN = 60`, `DEFAULT_HALF_TICKS = 1200`, `MATCHUP`, `matchupFactor`. A facade class wrapping `ArenaSim` + a tactics-aware brain is enough.
- Constructor: the same `TeamSetup` (§1.2).
  - Ignore extra keys. Throw on an unknown charId.
  - `lineup[0]` is the keeper.
  - Bench: filter out lineup ids, keep at most 3.
  - Fall back to formation `"2-2"` and strategy `equilibre`.
  - Apply `stats` with `withStats` and `loadouts` with `sanitizeLoadout`.
  - `ArenaSim.makePlayer` already accepts `{charId, stats, loadout}` (sim.js:115-131).
- `tick()` advances the match by 1 tick = 0.1 s of game time (3 `ArenaSim.step()` at 30 Hz) and returns `false` once ended. The room calls it at 10×speed Hz. `while (e.tick())` must terminate (`simulateMatch`, security.test.js:48, loadout-switch.test.js:181).
- Writable fields with today's semantics:
  - `time`, `maxTime`, `phase`, `phaseTimer`, `halftimeTicks`, `halfTicks`. Tests force the end with `engine.time = engine.maxTime; engine.phase = "play"; engine.phaseTimer = 0` (rooms.test.js:138, 263). The next `tick()` must then finish.
  - The room shortens half-time through `phaseTimer` (managerRoom.js:226) and changes `halftimeTicks` (84).
- Half-time at `time === halfTicks`: emit `HALFTIME`, set `phase = "halftime"`, keep `time` frozen during half-time, then emit `SECOND_HALF` with `half = 2`.
  - Today the clock runs during stoppages. If you adopt the Arena "play-clock only" rule, a 1200-tick half lasts longer in real time; the smoke timeouts in §2.5 must still pass.
- `command(side, cmd)` queue: bounded (`queue.length ≤ 64`), applied at the start of the next tick.
- `applyCommand({side, type, ...})` stays synchronous and returns a boolean for `strategy | formation | powerup | sub | talk` with the §1.4 rules.
  - It must return `false` for hostile ids (`"constructor"`, `"__proto__"`): keep the prototype-less lookups. It must return `false` after the match ends.
  - **Every command emitted by `BotManager.think` must be accepted** (manager-engine.test.js:94 asserts each one).
- `activatePowerUp(side, pid, puId?)` → boolean. Fall back to the first loadout PU when `puId` is not in the loadout. Refuse on cooldown and when already active.
- `substitute(side, out, in)` → boolean. Limit 3. Incoming stamina = 100. Same slot (formation role). The outgoing player cannot return.
- `attr(id, key)`: the effective attribute, base + strategy modifiers + synergy + talk + PU buffs, clamped to 1..99.
  - Tests assert exact deltas: pressing Tacle +6 (manager-engine.test.js:56), PU buff (65), brainstorm Vision +3 (116), custom Vitesse 92 (gameplay6.test.js:156-157).
  - `ArenaSim.statOf` must therefore gain team-level modifiers (strategy, synergy, talk), and `attr` should delegate to it.
- State read by `BotManager` and tests, which must keep these shapes:
  - `teams[side]`: `{lineup, bench, formation, strategy:{id,...}, score, subsLeft, talk?, synergies}`.
  - `pl[id]`: `{p:{attributs}, side, pus:[{id,type,healStamina?}], stamina, onPitch, slot}`.
  - `activePU[]`: `{pid, puId, until (ticks)}`.
  - `cooldowns[puId]` in ticks.
  - `ball.x` in manager units.
  - `events[]`.
  - `onPitch(side)`, `keeperOf(side)`, `opp(side)`.

### 4.2 Snapshot (MUST, unless the consumers in §2.2 change together)

- Keep the §1.5 shape.
- `p` is keyed by charId and holds **exactly the 10 players on the pitch**, as `[x, y, stamina, ...]` in **manager units**. Convert from Arena metres with `x = X/0.4 + 50`, `y = Z/0.4 + 30`. Slots 0-4 are home in lineup order and slots 5-9 are away.
- `ball.k ∈ {"pass","shot","loose",null}` and `ball.o` = charId. Derive `k` from `pendingShot`/`pendingPass`.
- `tx/ty` may be omitted (pitch.js then draws no trajectory). An extrapolated target is better: the adapter uses `tx != null` to detect a shot start (managerAdapter.js:64).
- `pu/debuff/cd` in ticks.
- `poss`, `live`.
- `teams.*.{talk, lineup, bench, strategy, formation, subsLeft, synergies, cards: {}}`.
- **SHOULD:** add the raw Arena snapshot, e.g. `s.arena = sim.snapshot()`: slot-indexed `p` rows with real velocity, facing, action (`kick`/`pass`/`tackle`/`roulette`/`nutmeg`/…), flags and setpiece `sp`. MatchView can then push it straight to `arenaView`, and `managerAdapter` shrinks to a pass-through. This is what makes the avatars run, dribble and show skill moves. At ×1 that is 10 Hz × ~2 KB per room.
  - Online play is fixed at ×2, i.e. 20 Hz. The Arena itself sends ~20 Hz (arenaRoom.js:308).

### 4.3 Events (MUST)

- Translate Arena events into the Manager event shape: `{t: ticks, type, side, pid: charId, pid2, n, ...}`. Convert slot→charId and team→side.
- **Types consumers need:**
  - `GOAL`: `pid` = scorer, `pid2` = assist, `score`, `kind: "open"|"freekick"|"penalty"`.
    - Arena own goals have `slot −1`. Emit `pid: null` and add `own: true`. The banner (MatchView.jsx:177) and the summary already tolerate a missing name; the scorer filters must skip null.
  - `MISS`: derive it from `pendingShot` expiring without SAVE/GOAL/BLOCK. The Arena has no MISS event, and the feed, the narration `tir_rate` and the 3D "SHOT" sfx rely on it.
  - `POST`, `SAVE` (`pid` = keeper, `pid2` = shooter), `BLOCK` (`side` = defending side, `pid2` = shooter), `TACKLE` (`pid2` = victim), `INTERCEPT`.
  - `DRIBBLE`: map from `SKILL` with `ok`. Keep `move` as an extra field (roulette/nutmeg/…) for the commentary.
  - `PASS`: emit it sparingly for long or key passes, so that `passe_decisive` narration survives. The Arena has no PASS event.
  - `FOUL`, `PENALTY` (`side` = fouled side), `POWERUP {pu}`, `SUB`, `STRATEGY {strat}`, `TALK {talk}`, `HALFTIME`, `SECOND_HALF`, `END {score}`.
  - `FREEKICK` is new but already has a translation (`evtype.FREEKICK`, fr.js:314).
- **Types to drop or never emit:** `YELLOW`, `RED`, `RETURN` (Vision: no cards), `BEATEN`, `BOUNCE`, `CALL`.
- Narration keys come from `narrKey(category, domaine, rng)` with the categories `but_marque, tir_rate, tacle_reussi, dribble_reussi, passe_decisive, faute, arret, power_up` (the only ones in narration.*.js).

### 4.4 Report and statistics (MUST)

- Keep the §1.7 `report()` shape: `teams.*.stats` keys including `possession` (integer, home + away = 100, asserted at manager-engine.test.js:31) and `xg` (2 decimals); `players[]` for minutes > 0, including subs; `rating` 3..10; `mvp`; `events`; `duration = maxTime`; `xgTimeline [[tick, 0|1, xg]]`.
- The Arena tracks stats **per slot** (`sim.stats[slot]`, sim.js:111). Manager mode needs them **per charId** and per side, because substitutions change slot occupants.
- Compute xG at each Arena `SHOT` from the shooter's position: the §1.7 formula already works in metres (`d = hypot(gx − X, Z)`, angle to the goal centre). Keep `matchupFactor` in it (see §5).
- Possession: accumulate ticks per side (owner, or last owner when the ball is loose).
- Ratings: keep the Manager formula, or switch to the Arena formula. Both must stay within 3..10.

### 4.5 Gaps in `ArenaSim` / `ArenaBrain` that the facade must fill

- **Formations:** `ArenaSim.basePos` uses the fixed `BASE`/`ROLES` by `slot % 5` (sim.js:21-22, 149). It needs per-team base positions and roles from `FORMATIONS`. The current Manager base positions in Arena metres (home, attacking +x; mirror x for away) are:

  | Formation | gk | def | mid / def | mid / att | att |
  |---|---|---|---|---|---|
  | 2-2 | (−17.7, 0) | def (−14.6, ∓5) | — | mid (−9.1, 0) | att (−4.5, 0) |
  | 1-2-1 | (−17.7, 0) | def (−13.7, 0) | mid (−10.0, −5) | mid (−10.0, +5) | att (−4.8, 0) |
  | 2-1-1 | (−17.7, 0) | def (−14.6, ∓4) | — | mid (−10.0, 0) | att (−4.8, 0) |
  | 1-1-2 | (−17.7, 0) | def (−14.0, 0) | mid (−10.4, 0) | att (−7.2, −5) | att (−5.4, +5) |

  In 2-2 and 2-1-1 the "def (∓)" cell is the pair of defenders (slots 1-2). In the Manager engine, away keeps the same y (it is not mirrored; placeFormation line 108-109). The Arena mirrors z. Pick one rule.
- **Strategy, synergy and talk modifiers:** `statOf` must add the team modifiers.
- **Substitutions:** `setSlot` copies the outgoing stamina (sim.js:136). For a sub, incoming stamina must be 100, and stats must follow the charId.
- **Long-term fatigue:** Arena stamina is sprint energy that regenerates (sim.js:85-87). Substitutions, the coffee talk, the `healStamina` PU and the bot subs need a separate match-long `fatigue` value that caps the regenerable stamina. The snapshot stamina should expose that capped value.
- **Power-ups:** `activatePowerUp(p, k)` uses the loadout index and Arena seconds (`duration`, `cooldown`). The facade must translate `(pid, puId)` to `k` and expose `cooldowns`/`activePU` in ticks.
  - Or MatchView (213-219) changes together: today it uses `pu.duree*2`, `pu.cooldown` and `/10`.
  - The semantics change: in Manager mode, PUs gain their Arena effect (firewall, dash, shockwave…). This matches D-002's "one engine" decision. Update the `effets` descriptions and the Help text accordingly.
- **Team talks, pressRange, shootBias, drain:** none exist in the Arena. They become brain parameters (see §5.4).
- **Clock and phases:** Arena phases are `kickoff, play, setpiece, goal, halftime, ended`. Expose the Manager `phase` ("setpiece" may be kept as a new value; the consumers only test `halftime`, `ended` and `goal`). Kickoff order: home in the 1st half, away in the 2nd. The Arena `GOAL_PAUSE` is 6.2 s, against 3 s in the Manager engine.
- **Determinism:** `ArenaBrain` already uses only `sim.rng` (bot.js). The manager-level bot and the commands must be applied at fixed ticks.
- **Performance (measured):** a full `ArenaSim` + `ArenaBrain("hard")` match with 2 × 60 s halves costs **≈ 290 ms** (60 µs/step). The current engine costs ≈ 44 ms for halfTicks 600.
  - At the default halfTicks 1200 (2 × 120 s), that is ≈ 0.6 s per match.
  - `season.recordDay` runs **2 background matches synchronously on the browser main thread** after each player match (season.js:86-95, called from ManagerRoomPage.jsx:32). That would freeze the UI for 0.6–1.2 s.
  - Test suites using `simulateMatch` in loops (manager-engine.test.js:39 = 30 matches at 1200; the bot test = 14 at 600; season.test.js plays dozens of seasons → hundreds of background matches) would take minutes.
  - Provide a fast path: `simulateMatch(setup, {fast:true})` with a lower step rate or a statistical model for background fixtures. The season only needs scores (W-054 will also want per-player goals, assists and ratings for **my** team only).
- **Room:** `ManagerRoom` has no wall-clock catch-up, unlike `ArenaRoom` after AC-008 (arenaRoom.js:281-300). With a heavier tick, add bounded catch-up.

### 4.6 Tests: what they assert

| Test | Asserts | Kind |
|---|---|---|
| manager-engine "déterminisme" (12-22) | same seed + same commands at the same ticks ⇒ identical `report().teams` and event `type+t` sequence | behaviour (needs a deterministic facade) |
| "match complet" (24-32) | ends, HALFTIME, ratings in 3..10, mvp set, possession sums to 100 | behaviour |
| "équipe bien construite" (34-49) | strong lineup wins > 1.5× as often as the weak one over 30 matches; average goals 2..9 (halfTicks 1200) | behaviour; costly with ArenaSim |
| "stratégies… et 16 power-ups" (51-69) | `attr` delta exactly +6 Tacle for pressing; each original PU's first buff applied exactly; second activation refused; `Object.keys(MATCHUP).length === 6` | **internal** (stat arithmetic) |
| "remplacements" (71-82) | `substitute` true ×3 then false; `pl.*.onPitch`; incoming stamina 100; `subsLeft === 0` | API + internals |
| "manager virtuel" (84-99) | **every** bot command accepted by `applyCommand`; Nobel beats Stagiaire over 14 matches (halfTicks 600) | coupling + behaviour |
| "composition automatique…" (101-107) | `autoLineup` puts djilani in goal; `bestResponse("attack") === "park_bus"` | pure ai.js (independent of the engine) |
| "causerie" (109-121) | talk refused in the 1st half, accepted once at half-time; `attr` Vision +3; stamina; TALK event | internal + behaviour |
| security.test.js:36-49 | hostile command ids → false; `queue.length ≤ 64`; ends | API + internal (`queue`) |
| loadout-switch.test.js:168-182 | `pl.loic.pus` ids; fallback to the first PU; `activePU.at(-1).puId`; per-PU cooldown; `snapshot().cd[id] > time` | **internal** |
| gameplay6.test.js:141-158 | FOUL > 0 over 6 matches (halfTicks 600) and no YELLOW/RED; `pl.loic.p.attributs.Vitesse === 92`; `attr > 85` | behaviour + internal |
| rooms.test.js:33-51, 125-144, 250-280 | room flow, bot takeover, reconnect `m.init` + `m.snap`, report broadcast, abandon flag; **forced end through `engine.time/maxTime/phase/phaseTimer`** | room behaviour + internal poke |
| rematch.test.js | room only (`phase = "ended"`) | room |
| server.test.js:44-71, 128-138 | online draft → match → report; `Object.keys(snap.s.p).length === 10`; ELO sum conserved | protocol |
| uat2-fixes.test.js:100-130 | setup without a time limit vs a bot | room |
| season.test.js | standings, promotion/relegation, migration; uses `simulateMatch` indirectly through `recordDay` | pure, performance-sensitive |
| challenges.test.js | pure evaluation | none |

D-002 asks for the internal tests to be rewritten as behaviour tests. Suggested replacements:

- "strategy X makes the team press higher / keep the ball / shoot more": measured as averages over N matches.
- "PU activation makes its Arena effect observable".
- "a substitute enters with full energy".
- "a forced end through a dedicated `engine.forceEnd()`" instead of poking fields.

---

## 5. Strategies, formations, and tactical identity

### 5.1 Data (content.js:138-145)

| id | Name (FR) | modifiers | speedMod | shootBias | drain | pressRange (unused) |
|---|---|---|---|---|---|---|
| equilibre | Équilibre Thermodynamique | — | 1.00 | 0 | 1.0 | 25 |
| pressing | Pression Osmotique | Tacle +6, Endurance −4 | 1.15 | 0 | 2.0 | 40 |
| counter | Réaction en Chaîne | Vitesse +5, Sang-froid +4, Dribble −4 | 0.90 | +5 | 1.0 | 18 |
| possession | Réplication d'ADN | Vision +8, Dribble +4, Vitesse −6 | 0.85 | −5 | 0.9 | 20 |
| attack | Fission Nucléaire | Finition +8, Vitesse +4, Tacle −8, Sang-froid −4 | 1.10 | +10 | 1.3 | 35 |
| park_bus | Effet Faraday | Tacle +8, Sang-froid +6, Finition −8, Dribble −4 | 0.80 | −8 | 0.7 | 15 |

`pressRange` exists in the data but no code reads it. It is a natural "press trigger radius" for the bot version: 15–40 units = 6–16 m.

### 5.2 How strategies act today

- **Stats:** `modifiers` are added in `attr`.
- **Speed:** `speedMod` multiplies `moveAll`.
- **Fatigue:** `drain` multiplies stamina loss.
- **Shooting:** `shootBias` shifts the shot probability in `decide` (450-453).
- **xG:** `matchupFactor(myStrat, oppStrat)` multiplies xG (559).
- **Fouls:** pressing adds +0.10 and park_bus +0.03 to `pFoul` (519).
- **Keeper position** (`keeperTarget`, 298-307), when the team has the ball:
  - possession: sweeper keeper up to x = 26 units (10.4 m off the line).
  - attack: up to x = 38 units (15.2 m off the line, near the halfway line).
  - When the keeper is more than 12 units out, opponents' shots score ×1.35 (595).
- **Off-ball targets** (`fieldTarget`, 309-366). With the ball (hasBall) and without it:
  - **pressing:** with the ball, step 4 units ahead of the marked opponent. Without it, man-mark opponent `lineup[idx]`, the nearest player charges the carrier, and marking tightness scales with stamina/70.
  - **counter:** with the ball, `att` runs in behind (x ≥ 70 or ball + 15) and the others hold at x ≤ 34. Without it, the nearest player presses within 20 units, the second covers when the ball is within 35 units of goal, and the others sit deep (x ≤ 24) in their lane.
  - **possession:** with the ball, a staircase of support 4 + 4·idx ahead of the ball and spread by lane. Without it, press within 22 units, the second covers, and the others sit halfway between ball and goal.
  - **attack:** with the ball, everyone pushes 8 + 5·idx beyond the ball (x 40..94). Without it, the nearest player presses and the rest stay around the ball.
  - **park_bus:** `att` stays as an outlet (x ≥ 52). Everyone else forms a compact block 7 + 2.2·idx units off the goal; the nearest player engages only within 8 units.
  - **equilibre (default):** role-based (att runs, mid supports, def holds); press within 26 units; second covers within 30; defenders step out within 16 units or pick up the nearest lurking forward.
- **On-ball decisions** (`decide`, 441-465). Shared rules first:
  - Shoot if < 14 units (5.6 m).
  - If 14–26 units: shoot with p = 0.42 + bias + (att role 0.18) + (space 0.15).
  - If 26–38 units: shoot with p = 0.06 + bias + (Finition > 84: 0.08).
  - Under pressure: dribble with p = 0.35 + Dribble/250, otherwise a short pass.
  - The most advanced carrier keeps running (75%) under counter, park_bus or the att role.

  Then per strategy:
  - possession: 78% short passes.
  - counter: 75% long passes from its own half.
  - park_bus: 70% long passes.
  - attack: 55% short passes, 20% dribbles.
  - pressing: 60% short passes.
  - equilibre: 50% short passes, 15% dribbles.

  The keeper hits long under counter and holds the ball 40% of the time under possession.

### 5.3 Designed matrix vs observed results

**Designed.** `MATCHUP` (engine.js:24-31) is the attacker's xG multiplier against the defender's strategy. The comment describes the cycle: Faraday > Fission > Réplication > Faraday; Chain reaction punishes high blocks; Osmotic pressure smothers possession and equilibrium. The UI shows ▲/▼ from the ratio `f(a,d)/f(d,a)` (MatchView.jsx:205), and `bestResponse` picks the maximum ratio:

| row vs col | equilibre | pressing | counter | possession | attack | park_bus |
|---|---|---|---|---|---|---|
| equilibre | 1.00 | 1.00 | 0.77▼ | 0.87▼ | 1.00 | 0.54▼ |
| pressing | 1.00 | 1.00 | 0.41▼ | 1.29▲ | 1.00 | 0.75▼ |
| counter | 1.30▲ | 2.43▲ | 1.00 | 1.00 | 1.45▲ | 0.80▼ |
| possession | 1.15▲ | 0.77▼ | 1.00 | 1.00 | 0.83▼ | 1.40▲ |
| attack | 1.00 | 1.00 | 0.69▼ | 1.20▲ | 1.00 | 0.44▼ |
| park_bus | 1.85▲ | 1.33▲ | 1.25▲ | 0.71▼ | 2.25▲ | 1.00 |

`bestResponse`: equilibre → park_bus, pressing → **counter**, counter → park_bus, possession → pressing, attack → park_bus, park_bus → possession.

**Observed.** Goal difference per match for the row strategy, 40 matches per cell (halfTicks 600). Squads A and B alternate between strategy and side, so only the strategy differs on average. Noise is about ±0.4, so treat |GD| < 0.5 as neutral.

| row vs col | equilibre | pressing | counter | possession | attack | park_bus |
|---|---|---|---|---|---|---|
| equilibre | (0.33) | −1.15 | 0.13 | 0.22 | −0.30 | **+0.55** |
| pressing | **+1.38** | (−0.18) | **+1.20** | +1.80 | −0.33 | **+2.45** |
| counter | −0.25 | **−1.82** | (0.22) | −0.28 | +0.70 | 0.40 |
| possession | −0.27 | −1.82 | 0.38 | (−0.05) | −1.47 | 0.28 |
| attack | 0.57 | 0.88 | −0.63 | +1.48 | (0.02) | −1.38 |
| park_bus | **−0.57** | **−1.52** | −0.12 | −1.10 | +1.65 | (−0.10) |

- Win/loss percentages: pressing beats equilibre 68/13, counter 65/15, possession 80/8 and park_bus 85/3. Counter vs pressing is 8/83.
- Full-length matches (halfTicks 1200): counter vs pressing GD −1.38 (13 W / 25 L); park_bus vs attack +3.02; possession vs park_bus +0.78.
- Averages over all opponents (goals for / against / xG / possession / shots):

  | Strategy | GF | GA | xG | Possession | Shots |
  |---|---|---|---|---|---|
  | pressing | 2.04 | 0.99 | 2.21 | 50.3 | 9.7 |
  | attack | 1.87 | 1.72 | 1.93 | 46.3 | 9.5 |
  | equilibre | 1.16 | 1.20 | 1.22 | 50.2 | 7.1 |
  | counter | 1.05 | 1.22 | 1.00 | 49.8 | 5.5 |
  | possession | 1.00 | 1.50 | 0.97 | **51.2** | 4.6 |
  | park_bus | 0.71 | 1.00 | 0.73 | **52.2** | 3.5 |

What matches the design:

- The Faraday/Fission/Réplication cycle works: attack > possession, possession > park_bus (weakly), park_bus > attack.
- Pressing beats possession; attack loses to counter.

What does not:

- **Pressing dominates** everything except attack. Its +6 Tacle, ×1.15 speed and man-marking outweigh the xG matrix, and its drain ×2 barely bites (stamina ends around 50).
- Counter's designed edge over pressing (×2.43) and park_bus's edges over equilibre, pressing and counter are **reversed** on the pitch.
- The "possession" strategy produces no more possession than any other strategy (51% vs 50–52%).
- Formations barely matter. Measured GD of each formation vs 2-2 under the same strategy, 40 matches each: all within ±0.5, i.e. noise. Formations only shift base spots and roles (roles are used only by counter, park_bus and equilibre).

### 5.4 Identity to preserve in the bot-driven version

Recommendation: keep `MATCHUP` as the **contract** for which strategy beats which, and make it emerge from movement instead of an xG multiplier only. Concretely:

1. Map each strategy to `ArenaBrain` parameters per team:

   | Strategy | Block depth (defensive-line x, m from own goal) | Press trigger radius | Pressers | Tackle eagerness | Pass style | Shot range | Skill-move rate | Runs in behind | Sprint / effort | Keeper |
   |---|---|---|---|---|---|---|---|---|---|---|
   | equilibre | ~10 | 10 m | 1 | medium | mixed | baseline | medium | balanced | balanced | normal |
   | pressing | ~16 | 16 m | 2 (man-marking) | high | short | baseline | baseline | — | high sprint share, ×2 fatigue | normal |
   | counter | ~6 | 7 m | 1 | baseline | long/lob on turnover | +5 % bias | low | yes (att) | sprint only in transition | quick long distribution |
   | possession | ~12 | 8 m | 1 | baseline | short, many recycles, lane-safe | −5 % | high (Dribble +4) | no | low | sweeper |
   | attack | ~14 | 14 m | 2 | low (Tacle −8) | forward | +10 % | high | 3 forwards | high fatigue | far out (exploitable) |
   | park_bus | ~5 | 6 m | 1 | baseline | long clearances | −8 % | low | att = outlet | low fatigue | normal |

   - Press trigger radius: `pressRange × 0.4` m (25 → 10 m, 40 → 16 m, 18 → 7.2 m, 20 → 8 m, 35 → 14 m, 15 → 6 m).
   - Keep the stat modifiers, `drain`, and pressing's foul penalty.
2. Keep `matchupFactor` as a small finishing modifier on the Arena shot error/power (or on keeper `pSave`). Rely on the structural counters for the rest:
   - counter's long balls exploit a high line, so pressing and attack become punishable;
   - park_bus's low block plus blockers reduce attack's xG;
   - possession's lane-safe passing beats park_bus's sit-back.
3. Calibrate with a harness like `scratchpad/exp/matrix.mjs`. Accept the engine when each ▲/▼ sign in §5.3's designed table holds (GD > 0.3 for ▲, < −0.3 for ▼), no strategy has a positive average GD against all five others, and possession share under "possession" is ≥ 56% against equilibre.
4. Formations must change base positions and roles in the brain (`support()` uses `p.role` and `basePos`, bot.js:205-216). Then 1-1-2 means two strikers running and 2-1-1 means two defenders holding.
5. The `BotManager` (ai.js) must keep working: it emits commands only. Recompute `bestResponse` from the calibrated matrix so the hint toast and the Nobel counter-pick are true.

---

## 6. Bugs found (evidence) and suggestions

### 6.1 Bugs

**B1. The tactical advice is wrong. Pressing is a dominant strategy, and `bestResponse`, the ▲/▼ hints and the Nobel counter-pick recommend losing choices.** (High: misleads players; the mode's core loop)

- `MATCHUP` only scales xG (engine.js:24-31, 559). Pressing's real strength comes from `modifiers {Tacle:+6}`, `speedMod 1.15` (content.js:140) and man-marking (engine.js:314-320, 370-373), none of which the matrix accounts for.
- `bestResponse("pressing")` = counter (ai.js:64-66). Counter vs pressing measured: **8% W / 83% L**, GD −1.82 at halfTicks 600; 13 W / 25 L at 1200.
- `bestResponse("equilibre")` = park_bus. Park_bus vs equilibre: 15 W / 53 L.
- Consumers: MatchView.jsx:108-111 (toast "La matrice tactique conseille…"), MatchView.jsx:205-206 (▲/▼), Help.jsx:72, ai.js:91-92 (Nobel). The bots measurement shows Nobel picking park_bus or counter most often.

**B2. Bots never substitute, and stamina-gated features never trigger.** (Medium)

- `subStamina` is 32 for Chercheur and 45 for Nobel (ai.js:8-9).
- Stamina never drops that low: drain is about 0.016–0.021 per tick, plus 18 at half-time (engine.js:204, 231).
- Measured over 20 full Nobel-vs-Chercheur matches: **0 SUB events**, minimum stamina 56.4.
- Same cause:
  - `healStamina` PUs are rarely "useful" for bots (ai.js:104, threshold 55).
  - The coach tip "tired" (< 35, ReportView.jsx:62) never shows.
  - Under every strategy except pressing, substitutions bring nothing to humans either.

**B3. A goal teleports every player to kickoff spots in the same tick, and the ball is never shown crossing the line.** (Medium, visual)

- `goal()` sets `phase = "goal"` and immediately calls `kickoff()` → `resetPositions()` (engine.js:611-612, 115-117, 119-126).
- `resolveShot` runs inside `updateBall` in the same tick (386, 420), so the snapshot after the goal already shows the ball at the centre spot.
- Measured: a player jumps by up to 24.8 m on the GOAL tick.
- In 3D the celebration plays at kickoff positions (managerAdapter.js:55 maps `goal`; arenaView.js:260).

**B4. A successful dribble is a 2 m teleport.** (Low, visual)

- `dribble()` adds `fwd·5` units (2 m) to the position in one tick (engine.js:506): a 20 m/s spike in 3D.
- `DRIBBLE` is emitted only 35% of the time (507), so most jumps have no event. Measured: "silent jumps" of 2.2 m.

**B5. Penalties have no on-pitch representation and can be lost.** (Medium)

- `resolvePenalty` (615-624) never places the ball or the shooter on the spot and launches no shot. A goal appears from nowhere in 2D and 3D.
- The taker is the best Finition + Sang-froid among **all** players on the pitch, keeper included, not the fouled player.
- A penalty pending when `time` hits `halfTicks` or `maxTime` is silently dropped: those checks (204-205) run before the `phase !== "play"` branch (207-209).

**B6. Ball and players drift apart during stoppages.**

- In every non-play phase, `tick()` runs `moveAll(0.5)` but neither `updateTargets` nor `updateBall` (engine.js:207-208).
- In `kickoff` and `goal` the targets equal the reset positions, so nothing moves. In `foul` and `penalty` the targets are stale: the fouled carrier walks away from a frozen ball, which snaps back to his feet when play resumes (383).

**B7. Pausing a Manager match does not pause the 3D view.**

- MatchView never calls `v3Ref.current.setPaused(room.paused)`; ArenaGame does (ArenaGame.jsx:66).
- `arenaView.sample()` keeps advancing render time: interpolation extrapolates up to k = 1.2 (a 20% overshoot), then freezes. Animations and crowd keep running.

**B8. The "possession" strategy does not create possession, so the `m_possession` daily challenge (n = 55) is mostly luck.**

- Measured, fixed squads (180 matches, 3 strategies): no team ever reached 55%; the maximum was 54%.
- With a Nobel-drafted squad playing possession against bots (120 matches): 55% or more in 10% of matches (median 51%).
- See challenges.js:20, 27 and engine.js:201-202, 663.

**B9. A repeated strategy command spams events.**

- `applyCommand("strategy")` emits `STRATEGY` even when the id is unchanged (engine.js:134).
- Clicking the active strategy button or pressing its digit key adds a feed line each time, and sends the opponent a "the opponent switches to X" hint toast (MatchView.jsx:108-111, 127, 206).

**B10. Decisions use the natural position, not the formation role.**

- `decide()` uses `roleOf(e.p)` for the striker shooting bonus (+0.18) and the "carry" rule (engine.js:444, 452, 456).
- Placement uses the formation role (273).
- So a natural striker drafted as a defender shoots like a striker, and 1-1-2's second "att" slot gets no bonus unless the player is a natural forward.

**B11. A debuff blocks the victim team's bot power-ups.**

- `BotManager.think` skips any player with an `activePU` entry (ai.js:101).
- Opponents' `debuffOpponents` entries carry `pid` = the victim (engine.js:159). A debuffed player therefore cannot use his own power-ups through the bot for 6–10 s.

**B12. The card and exclusion machinery is dead code that contradicts Vision §3 ("sans cartons", Vision.md:75).** (Cleanup, not a runtime bug)

- In the engine:
  - `EXCLUSION_TICKS` (19), `excluded`/`pending` (60), `updateExclusions` and the `RETURN` event (237-252);
  - `yellow`/`red` in the stats (36, 61), in the ratings (634) and in `substitute` (167);
  - the snapshot `cards` (659).
- In consumers:
  - pitch.js:30, 62, 114 (card drawing);
  - MatchView.jsx:17-18, 26-27, 31, 102, 105 (YELLOW/RED/RETURN, `speak` on RED);
  - ReportView.jsx:118 (RED highlight);
  - i18n `ev.red` "Exclusion de 2 minutes" (fr.js:140).
- The engine header (engine.js:5) and W-004's summary still say "cartons". None of this is reachable today. The replacement should not carry it.

**B13. `ManagerRoom` stores and rebroadcasts the client's `botClub` unsanitized.**

- managerRoom.js:22-23 keeps the raw `opts.botClub` object.
- `publicOpts()` (base.js:48) sends it in every `room.state`, and `info()` exposes it in `/api/rooms` for public rooms. It is sanitized only when used (122).
- The WebSocket `maxPayload` of 8 KB bounds it (server/index.js:58). Low severity: sanitize at construction.

**B14. The MatchView power-up UI hard-codes engine internals.**

- `pu.duree * 2` (copying the unexported `PU_DURATION_SCALE`) and `/10` ticks per second (MatchView.jsx:217-219).
- At ×2/×4 the countdown shows game seconds, not real seconds.
- This breaks silently with any engine change. Expose `durationTicks` and `cooldownTicks` in the snapshot instead.

**B15. Minor biases.**

- In-flight loose balls (rebounds after saves or blocks) can only be "intercepted" by the shooter's opponents, because `checkInterception` keys on `ball.from` (engine.js:406, 552, 601). This favours the defence.
- During every 30-tick goal pause and 20-tick kickoff, possession is credited to the kickoff team (201-202).
- `report()`'s PASS filter is a no-op (674).

### 6.2 Suggestions (not bugs)

- **3D at ×1.** Manager snapshots arrive at 10 Hz while `arenaView` interpolates with `INTERP_DELAY = 0.1 s` (arenaView.js:19). Any late snapshot causes extrapolation and stutter. Broadcast Manager snapshots at ≥ 20 Hz (Arena-like), or use a larger interpolation delay for spectator views.
- **Animation must not depend on playback speed.** Pass game-time velocities, not `Δpos / realDt` (managerAdapter.js:42-43, MatchView.jsx:97). Scale the animation clock by the playback speed instead.
- **The ball needs height.** Lobs, chips and shot arcs come for free with `ArenaSim` (b.y, b.vy); today it is a fixed 0.11 m or 0.6 m (managerAdapter.js:54).
- **One synergy name source.** MatchView.jsx:274 duplicates the FR/EN names that already exist in `SYNERGIES` (enrichment.js:47-57).
- **Help texts.** With one engine, `help.statM.*` (fr.js:355-363) should merge with `help.statA.*`. PU descriptions in Manager should present the Arena effect.
- **Bot "Rejouer" loses settings.** The local "again" button drops speed and duration (ReportView.jsx:129). This matters for W-051.
- **Season background matches.** These ignore power-ups and strategy changes (season.js:91-94, static `buildBotSquad` strategy). W-051's "favourite strategy per club" should feed them.
- **W-054 needs my players' stats.** Today `recordDay(s, gf, ga)` gets only the score from ManagerRoomPage.jsx:32. The `report.players` shape above is what `myPlayers` should receive.
- **Commentary (W-041).** Keep `ev.n` narration keys and add priorities by type (GOAL > PENALTY/FREEKICK > SAVE > POWERUP). The Arena already provides `move` for skills, which gives new commentary hooks for special dribbles.
- **Determinism note.** `narrKey` draws from the simulation RNG (engine.js:182, sim.js:159). Any change in narration frequency changes the match outcome for a given seed. In the new facade, use a separate RNG for narration so commentary tweaks do not reshuffle results.
