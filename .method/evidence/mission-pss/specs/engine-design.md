# Engine lot (W-055 + W-056) — technical design (stage 1/9)

Worktree `C:/Users/gllme/0-DEV/pss-wt/engine`, branch `lot/engine` (base `3a7ff54`), test port 8792.
Author: Claude (agent), 2026-10-19. Sources read: `specs/wave1.md` (common rules + engine lot), `map/manager.md`
(full), `map/arena-sim.md` (full), `map/input.md` §4/§6, `map/backlog.md` §2/§3/§7, `map/render3d.md` (Manager parts),
`map/audio.md` (Manager parts), and the code: `shared/action/sim.js`, `shared/action/bot.js`, `shared/manager/*.js`,
`shared/rooms/{managerRoom,base,arenaRoom}.js`, `shared/data/{content,enrichment,rng}.js`, `src/pages/manager/{MatchView,ReportView,ManagerRoomPage}.jsx`,
`src/render2d/pitch.js`, `src/three/managerAdapter.js`, `src/three/arenaView.js`, the Manager/Arena tests, `scripts/smoke-browser.mjs`, `.method/records/D-002.html`.
Nothing in the repo was modified in this stage.

---

## 0. Baseline measured today (worktree, unmodified)

| Measure | Value | How |
|---|---|---|
| `npm test` | **178 tests, 178 pass, `duration_ms` 154 146 (wall 167 s)** | `npm test` in the worktree, output `scratchpad/engine-s1/baseline-test.txt` |
| Slowest tests | server "Manager 1v1 en ligne" 87.5 s, "Arène reconnexion tardive" 31 s, TD-003 16.5 s, "championnat…reconnexion" 10.2 s | same file |
| Budget A7 | `npm test` ≤ **184 s** (`duration_ms`) after the lot | baseline + 30 s |
| Sim + ArenaBrain cost | hard: brain 26–43 µs + sim 30–41 µs per step (≈ 60–80 µs); 12 700–14 800 steps per 2×180 s match | probe `scratchpad/engine-s1/probe/perf.mjs` (per-step hrtime, JIT warm-up 2 matches) |
| Current bots (2×180 s) | normal goals 9–14 / hard 4–10; shots 53–73 with **on-target ≈ 100 %**; median field speed 5.7–6.2 m/s; 56–59 % of samples > 5.5 m/s | same probe |
| Old Manager engine | 41 ms per match at halfTicks 600 | same probe |
| Machine | 8 logical cores (`node --test` runs files in parallel) | `os.availableParallelism()` |

---

## 1. Key decisions (binding for stages 2–5)

| # | Decision | Why |
|---|---|---|
| E1 | `shared/manager/engine.js` keeps its exports (`ManagerEngine`, `simulateMatch`, `TICKS_PER_SEC=10`, `TICKS_PER_MIN=60`, `DEFAULT_HALF_TICKS=1200`, `MATCHUP`, `matchupFactor`) and becomes a **façade over `ArenaSim` + `ArenaBrain` v2**. | manager.md §4.1 MUST. |
| E2 | **1 Manager tick = 0.1 s game time = 3 sim steps.** `time` (ticks) = **play clock** `floor(sim.playClock·10)`; it stops during stoppages (kickoff, set piece, goal, halftime) like the Arena. `maxTime = 2·halfTicks`, `sim.halfSeconds = halfTicks/10`. | One engine; "play-clock only" rule (manager.md §4.1 note). Normal match at ×1 ≈ 5.3 min real (was 4.2). |
| E3 | Commands are queued in the façade (≤ 64) and applied **at tick boundaries** (every 3rd sim step, `subStep === 0`). Every applied command is logged `[step, side, cmd]` in `cmdLog` ⇒ `(setup, seed, cmdLog)` replays a match exactly. | A1 determinism. |
| E4 | Half-time is façade-controlled (`halftime: "hold"` sim option): the sim freezes, the façade counts `phaseTimer` (ticks) exactly as today (`halftimeTicks`, room shortcut to `15×speed`), then calls `sim.startSecondHalf()`. | Keeps the room contract (`phaseTimer`, `halftimeTicks`). |
| E5 | **Match-long fatigue `energy`** (0..100) in the sim (`fatigue: true` in Manager, off in Arena). Sprint `stamina` is capped by `energy`. Manager `pl[id].stamina` and C2 `p[id][2]` expose **energy**. | A5, B2. |
| E6 | Power-ups in Manager fire their **Arena effect + buffs** through `sim.activatePowerUp(p,k)`; Manager-only fields `healStamina` (→ energy) and `debuffOpponents` (→ generic sim debuff) are implemented in the sim for both modes. The on-pitch brain exploits an active PU (shot PU ⇒ shoot sooner, sureTackle ⇒ tackle, …); in Manager mode the brain never fires PUs itself (`puUse = 0`). | A4, W-056 A3. |
| E7 | Tactical identity comes from **movement** (per-strategy team shape, pressing, pass style, runs). Strategy stat `modifiers`, `drain`, foul bias are kept (data-driven, calibratable). `speedMod` becomes brain **tempo** (not physics). No outcome multiplier from `MATCHUP`. | A6, manager.md §5.4. |
| E8 | `MATCHUP` becomes **measured**: `scripts/calibrate-tactics.mjs` writes `shared/manager/tactics-matrix.js`; `MATCHUP`, `bestResponse`, ▲/▼ and the Nobel counter-pick derive from it. `matchupFactor` only nudges **displayed xG** (`1 + 0.25·(f−1)`, clamp 0.85..1.15). | A3, A6, B1. |
| E9 | xG is computed by the sim at each SHOT from position (manager.md §1.7 formula in metres) — `shared/action/xg.js`. | A3. |
| E10 | Stats are counted **per charId in the sim** (`sim.cstats`), possession per team in play only (`sim.possSteps`). The report (C1) is an adapter over them. | manager.md §4.4, B15-Manager. |
| E11 | Narration keys and `BOUNCE` use a **separate cosmetic RNG** `sim.fxRng`. | B13, determinism. |
| E12 | Background career fixtures use a **fast deterministic estimator** (`shared/manager/estimate.js`, Poisson on team ratings, constants fitted on headless sims). `simulateMatch` stays the full headless sim. | A7, C5. |
| E13 | The room steps `speed` sim steps per 33.3 ms interval (×1 = 30 Hz), broadcasts `m.snap` on 2 of 3 intervals (**20 Hz max**), bounded catch-up (≤ 6 intervals). Goal phase plays at ×1 **only while some member watches the 3D view** (`m.view`), so replays are visible without slowing tests or 2D matches. | A2, A7. |
| E14 | MatchView feeds `s.arena` (raw Arena snapshot) + `aev` (raw Arena events) to `createArenaView({interactive:false})` through a **pass-through** `managerAdapter` that remaps sim time to **presentation time** (`Δt/ts`); velocities stay game-time. arenaView gets a 3-line hunk: `timeScale` for animation dt and `interpDelay`. | A2. Cross-lot (render) — minimal. |
| E15 | No cards anywhere (B12): `yellow/red/excluded/RETURN/cards` removed from engine, report, MatchView, ReportView, pitch.js, i18n (`ev.yellow/red/return`, `evtype.YELLOW/RED/RETURN`, `report.s.cards`) and the i18n family test. | Vision §3, A8. |
| E16 | Both Manager teams use the **same brain level** (`hard` knobs, `puUse 0`). Manager difficulty stays in the BotManager (decisions, draft). | Online fairness; same as today (one engine logic for both sides). |

---

## 2. Module / file plan

| File | Action | Content |
|---|---|---|
| `shared/action/sim.js` | modify | options (teams/formation/strategy/talk/synergy, fatigue, halftime hold, fxSeed), `statOf` team mods + debuffs + energy, formation `basePos`, kickoff taker, energy model, per-char stats & possession, events enrichment, bot-only inputs (`target`, `chip`, `curl`), `substitute`, `setTeamTactic`, `setFormation`, `addEnergy`, `startSecondHalf`, `classifyGesture` (exported pure), `predictShot`, bug fixes B1–B16. |
| `shared/action/xg.js` | **new** | `shotXg(geom, skill, kind)` pure (§3.6). |
| `shared/action/tactics.js` | **new** | `TACTICS_VERSION`, `STRATEGY_TACTICS`, `FORMATION_SHAPES`, `LEVEL_KNOBS`, `FATIGUE`, helpers `shapeOf(formation)`, `kickoffIndex(formation)`, `tacticFor(strategyId)`. Pure data. |
| `shared/action/bot.js` | rewrite (keep API) | `ArenaBrain` v2 orchestrator: per-team level/tactic, plan cache, think dispatch; exports `BOT_LEVELS` (extended), `ArenaBrain`. |
| `shared/action/ai/teamplan.js` | **new** | `planTeam(brain, team)` → shape targets, line, pressers, marking, cover, runs (§5.2). |
| `shared/action/ai/onball.js` | **new** | carrier decision (shoot / pass / through / lob / carry / gesture / shield / clear). |
| `shared/action/ai/gestures.js` | **new** | `gestureContext(sim,p)`, `chooseGesture(ctx, knobs, rnd)` pure (§5.5). |
| `shared/action/ai/shots.js` | **new** | `chooseShot(sim,p,tactic,knobs)` shot model (§5.7). |
| `shared/action/ai/keeper.js` | **new** | positioning, shot dive, smother, penalty guess, distribution (§5.6). |
| `shared/action/ai/powerups.js` | **new** | Arena autonomous PU use (smarter); Manager situational helpers reused by BotManager. |
| `shared/manager/engine.js` | rewrite | `ManagerEngine` façade (§6), `simulateMatch`, `MATCHUP` (derived), `matchupFactor`, constants. |
| `shared/manager/translate.js` | **new** | Arena→Manager event translation, unit conversions (`toUnits`, `toMetres`), C2 snapshot builder (§6.6, §6.8). |
| `shared/manager/report.js` | **new** | C1 builder + Manager ratings + MVP (§6.7). |
| `shared/manager/tactics-matrix.js` | **new (generated)** | measured matrix data + `deriveMatchup()`, `bestResponseFrom()` (§10). Provisional content until stage 5 = current designed `MATCHUP`. |
| `shared/manager/estimate.js` + `estimate.data.js` | **new** | background-fixture estimator + fitted constants (§9). |
| `shared/manager/ai.js` | modify | `bestResponse` from measured matrix; PU usefulness by Arena effect using `eng.situation(side)`; PU cadence; B11. |
| `shared/manager/season.js` | modify | `recordDay` uses `estimateMatch` (line 93). |
| `shared/rooms/managerRoom.js` | modify | loop/catch-up/decimation, `m.view`, `m.snap {s, ev, aev}`, `botClub` sanitized + not public (B13), brain level. |
| `shared/rooms/base.js` | none (ManagerRoom overrides `publicOpts`) | — |
| `shared/rooms/arenaRoom.js` | bot config only | `new ArenaBrain(this.sim, level)` unchanged signature; nothing else (controls lot owns stale-input hunk). |
| `shared/data/content.js` | tactics data only | strategy `desc` FR/EN updated to describe movement identity; no change to scientists/PUs. |
| `src/three/managerAdapter.js` | reduce | pass-through + presentation clock (§8.2). |
| `src/three/arenaView.js` | **cross-lot, 3 lines** | `timeScale`, `interpDelay` options (§8.3). |
| `src/pages/manager/MatchView.jsx` | modify (logic) | 3D wiring, `m.view`, pause (B7), PU UI from snapshot (B14), cards removal (B12), own goals, measured hints, synergy names from `SYNERGIES`. |
| `src/pages/manager/ReportView.jsx` | modify (logic) | no RED, scorer null filter, uses `reportModel.js`. |
| `src/pages/manager/reportModel.js` | **new** | pure `challengePayload(report, setup, mySide, code)` (moved from ReportView:41-53) — testable. |
| `src/render2d/pitch.js` | modify | geometry from `FIELD`/`PEN_D`, cards removed, set-piece marker, ball height shadow. |
| `src/i18n/fr.js`, `en.js` | shared, keys only | remove card keys; add `ev.ownGoal`, `mr.ownGoal`, `mr.puReal` (seconds), updated `help.matrixLead`, `mr.matrixHint`, `mr.hint`, `help.statM.*`, `help.manager.s4`. |
| `scripts/calibrate-tactics.mjs` | **new** | calibration harness + `--bench` (§10, §12). |
| tests | see §13 | |

Not touched: `src/three/visual/*`, `src/three/render/*`, `src/audio/*`, `src/three/input.js`, `.method/`.

---

## 3. ArenaSim changes (`shared/action/sim.js`)

### 3.1 Constructor options (sim.js:101-113)

```js
new ArenaSim({
  slots: [{ charId, name?, human?, loadout?, stats? }] ×10,      // unchanged
  seed = 7, halfSeconds = 180,                                    // unchanged
  fxSeed?: number,          // cosmetic RNG seed (default (seed ^ 0x5bd1e995) >>> 0)          E11/B13
  halftime?: "auto"|"hold", // "hold": phase "halftime" waits for startSecondHalf()   (default "auto", Arena)
  halftimeSeconds?: 5,      // auto mode only (unchanged value)
  fatigue?: false,          // match-long energy model (Manager: true)
  teams?: [TeamCfgIn, TeamCfgIn],
})
TeamCfgIn = {
  formation?: "2-2"|"1-2-1"|"2-1-1"|"1-1-2",   // default "1-2-1" (= today's BASE/ROLES, Arena unchanged)
  strategy?: string,        // STRATEGY id, default "equilibre"
  talk?: string|null,       // TEAM_TALK id
  synergy?: {attr:+n},      // synergyBonus(lineup players)
  penaltyTaker?: "fouled"|"best",   // Arena "fouled" (default), Manager "best" (B5)
  xgMod?: number,           // façade-set matchup nudge on SHOT.xg (default 1)
}
```

Runtime per team `sim.teamCfg[t]` = `{ formation, roles[5], shape[5]{x,z} (team-0 frame), strategy (STRATEGY obj), talk (TEAM_TALK|null),
synergy, penaltyTaker, xgMod, drainMul, foulMul }`, and `sim.teamMods[t]` = additive `{attr: n}` = `strategy.modifiers + synergy + talk.mods`.
`drainMul = strategy.drain × (talk?.drain ?? 1)`; `foulMul = STRATEGY_TACTICS[s].foul × (talk?.fouls ?? 1)`.
Mutators (all deterministic, called by the façade at tick boundaries):
- `setTeamTactic(team, { strategy?, talk?, synergy?, xgMod? })` → recompute `teamMods`, `drainMul`, `foulMul`.
- `setFormation(team, f)` → `shape`, `roles`, and `p.role` of the team's 5 slots (no teleport).
- `substitute(slot, { charId, loadout, stats })` → like `setSlot` but **energy = stamina = 100**, PU timers fresh, `cstats` entry for the new char, `inputs[slot] = emptyInput()`; position/velocity/facing kept; ball ownership kept by the slot; returns the new player.
- `addEnergy(team, v)` (coffee, halftime, healStamina).
- `startSecondHalf()` → `half = 2; playClock = halfSeconds` (so grace overrun in half 1 is "added time", not taken from half 2); `event("SECOND_HALF")`; `kickoff(1)`.

New sim state: `fxRng`, `teamCfg`, `teamMods`, `debuffs[]`, `cstats` (Map `"team:charId"` → stats), `possSteps [0,0]`, `lastPoss` (team), `lastPass` (§3.5), `fatigue`, `holdHalftime`.

### 3.2 Player state (makePlayer, sim.js:115-131)

Added: `energy: 100`, `refHeading`, `refStick` (null), `refAt` (−9), `lastMove` (gesture anti-repetition, read by brain only).
Removed: `protectedUntil` (B11, never assigned) and the unused `p.fx` closure (l.129). `role` = `teamCfg[team].roles[slot%5]` (fallback `ROLES`).

### 3.3 `statOf` (sim.js:39-46) — team mods, debuffs, energy (also used by client prediction: all reads optional)

```js
export function statOf(p, key, sim) {
  let v = p.char.attributs[key] ?? 50;
  const tm = sim.teamMods?.[p.team]; if (tm && tm[key]) v += tm[key];                    // strategy + synergy + talk
  for (const u of p.pus) if (u.until > sim.time) v += u.def.buffs?.[key] || 0;            // PU buffs (unchanged)
  for (const a of sim.auras) if (a.kind === "mind" && …) v += a.value;                     // unchanged
  const ds = sim.debuffs; if (ds) for (const d of ds)                                       // B9 + generic debuffOpponents
    if (d.team !== p.team && d.until > sim.time && d.buffs[key] && (!d.radius || hyp(d.x - p.x, d.z - p.z) < d.radius)) v += d.buffs[key];
  const e = p.energy ?? 100, tired = Math.min(p.stamina, e);
  if (tired < 40) v *= 0.82 + 0.18 * tired / 40;                                            // unchanged threshold, now min(stamina, energy)
  if (e < 50) v *= 0.9 + 0.1 * e / 50;                                                      // long fatigue: up to −10 %
  return clamp(v, 1, 99);
}
```
The hard-coded "−8 Sang-froid for every slowAura" (l.43) is **removed**; Catalyse Sociale's Manager `debuffOpponents {Sang-froid:-8}` now
comes through the generic debuff with the PU's `arena.radius` (9 m, follows the caster through getters) ⇒ B9 fixed with the same intent.
Debuff PUs without a radius (5 extra PUs) apply team-wide (Manager semantics).

### 3.4 Fatigue model (`fatigue: true`)

Constants in `shared/action/tactics.js` `FATIGUE = { perMatch: 62, halftime: 18, keeper: 0.35, drainExp: 0.8, noDrain: 0.5 }` (stage-5 calibratable).
Per step in `step()` (play phase only, after `stepPlayer`):
```
endu     = 1.3 − 0.6·statOf(p,"Endurance")/99
activity = 0.6 + 0.25·min(1, speed/5) + (p.sprinting ? 0.45 : 0) + (p.pressing ? 0.2 : 0)
rate/s   = FATIGUE.perMatch / (2·halfSeconds) · endu · drainMul^0.8 · activity · (keeper ? 0.35 : 1) · (noStaminaDrain|freeSprint active ? 0.5 : 1)
p.energy = max(0, p.energy − rate·DT)
```
Normalised by match length (Short/Normal/Long cost the same fraction, like the 0..40' display). Sprint stamina regen in `stepMovement` is capped:
`p.stamina = min(p.energy ?? 100, p.stamina + regen)` and regen uses **`statOf(p,"Endurance")`** (B12, sim.js:87). Half-time: `addEnergy(both, 18)` and
`stamina = energy` for everybody (rested). Coffee: `addEnergy(team, 12)`. `healStamina` PU: `addEnergy(team, value)` (in addition to the Arena `teamStamina` effect).
Calibration targets (stage 5, full-length 2×120 s, equilibre): median outfield end energy 50–60, **most tired outfield player < 45 in ≥ 60 % of team-matches**,
pressing: median 25–35. Measured effect targets: coffee ⇒ +≥ 8 avg 2nd-half energy vs brainstorm (same seed); Nobel subs ≥ 50 % of full matches.

### 3.5 Per-charId stats, possession, last pass

- `this.cstats` Map key `team + ":" + charId` → `{ goals, assists, shots, onTarget, xg, saves, tackles, interceptions, blocks, dribbles, passes, passesOk, keyPasses, fouls, powerups, touches }`.
- Helper `bump(p, key, n=1)` increments **both** `this.stats[p.slot][key]` (Arena, unchanged keys) and `cstats`. Every existing `this.stats[x.slot].k++` (l.362, 364, 404, 414, 420, 428, 486, 490, 532, 564, 593, 601, 785) becomes `bump`.
- Possession: `if (phase === "play") { const t = owner ? owner.team : lastPoss; if (t >= 0) possSteps[t]++ }`; `lastPoss` updated in `giveBall`.
- `lastPass = { seq, from, to, team, t, d, lob, through }` set in `giveBall` when a pass is credited (façade derives key passes).

### 3.6 Shots: geometry, xG, bot shot options (shoot, sim.js:457-494)

- Bot-only input fields (never mapped from the network; `ArenaRoom.step` builds human inputs explicitly): `chip: bool`, `curl: −1..1`, `target: {x,z}` (pass).
- **Aim assist** (`aimAssist`, l.444-455) applies **only when `p.human`**. Bots aim where the brain says (shot model + `aimErr`, §5.7). Humans unchanged.
- `chip`: `power = (8 + 6·charge)·(0.82+0.33·F/99)`, `loft = 4.5 + 2·charge` (lob over the keeper).
- `curl`: `b.curl = curl·(2 + 3·Fin/99)`; aim pre-bent like `curlShot` with `k = 0.914` using the same drift formula (l.475-478) at 40 % strength.
- **`predictShot(b)`** (new, private): integrates the loose-ball model (gravity, curl with B16 fix, drag) for ≤ 60 steps until the ball reaches the goal line; returns `{onTarget, zAt, yAt, tAt}`. Replaces the straight-line test (l.488-489) so curl shots are classified correctly (B14 relies on it).
- Geometry at release (team frame): `gx = goalX(team)`, `dist = hyp(gx − x, z)`, `angle = atan2(|z|, |gx − x|)`, `pressure` (nearest opponent: < 1.2 m 0.7, < 2.4 m 0.85, else 1 — manager.md §1.7 in metres), `blockers` (outfield opponents inside the shooter→posts triangle, port of `blockersFor` engine.js:571-581 in metres), `kind` = `"penalty"|"freekick"|"open"`.
- `xg = shotXg({dist, angle, pressure, blockers, kind}, skill = (Fin·0.7 + SF·0.3)/100) · teamCfg.xgMod`, with (`shared/action/xg.js`):
  ```
  open/freekick: xg0 = clamp(0.55·e^(−max(0,dist−2)/8.5)·cos(angle)^1.3·pressure, 0.02, 0.7) · (freekick ? 0.6 : 1)
                 iso = (open && blockers===0 ? 1.25 : 0.7^blockers);  xg = clamp(xg0·(0.6+0.75·skill)·iso, 0.01, 0.85)
  penalty:       xg = 0.7
  ```
  PU `perfectShot` multiplies xG ×1.15 (Manager parity).
- `pendingShot = { team, from, t, onTarget, curl, kind, xg, res: null, tried: {} }`; SHOT event:
  `SHOT {slot, power, onTarget, x, z, dist (1dp), angle (2dp), pressure, blockers, xg (2dp), kind, chip?, curl?}`; `bump(p,"shots")`, `bump(p,"onTarget")`, `cstats.xg += xg`.

### 3.7 Passes (pass, sim.js:496-535)

- `pass(p, aim, lob, target = null)`: when `target` (bots) is given, skip `passTarget` cone; `d = hyp(target − p)`; speed/loft formulas unchanged; `pendingPass = {from, t, through: !!target, lob, team, setPiece: phase==="setpiece"}`.
- Brain uses `target` for **through balls into space** and **lobs over a high line**. Humans unchanged (cone).

### 3.8 Events (new / enriched)

| Type | Fields | Notes |
|---|---|---|
| `KICKOFF` | `slot` (taker), `team` | new; already understood by arenaView:425 |
| `SHOT` | + `x,z,dist,angle,pressure,blockers,xg,kind,chip?,curl?` | enriched |
| `MISS` | `slot` (shooter), `n: tir_rate` | new: pending shot ends without GOAL/SAVE/BLOCK — end-wall bounce outside the mouth, or 2.5 s timeout; `pendingShot = null` |
| `SAVE` | + `shooter`, `penalty?` | only for **on-target** shots (B14) |
| `BLOCK` | `slot` = blocker, `shooter` | outfield touch of an opponent shot (control or deflection) (B14) |
| `TACKLE` | + `smother?: true` | keeper claim (B3) |
| `GOAL` | + `kind` ("open"/"freekick"/"penalty" from `pendingShot.kind`, carried goals "open") | |
| `SKILL` | `move, ok`, + `beat` (slot of a feinted/nutmegged opponent or −1) | one event per gesture (B2) |
| `POWERUP` | + `debuff: [slots]` when `debuffOpponents` applies | |
| `CALL` | unchanged; now also emitted by bots (rate-limited in brain) | |
No PASS sim event (key passes derived by the façade from `lastPass`). Arena consumers ignore unknown types (`arenaView.handleEvent` switch default, `ArenaGame` `FEED_TYPES`, `training.js`).

### 3.9 Snapshot (snapshot, sim.js:862-874)

Unchanged shape plus one appended row field: `p[i][13] = round(p.energy)` (100 in Arena). Index-based readers (arenaView, ArenaGame HUD) are unaffected.

### 3.10 Gesture classification fix (W-056 A5, sim B1 / input B0)

Exported pure helper used by `skillMove`, the selector round-trip test and the controls lot:
```js
export const GESTURE = { REF_WINDOW: 0.4, REF_TURN: 0.6, FLAT_FOOTED: 1.0 };
export function classifyGesture({ own, stick /*{x,z} world, |m|≤1*/, heading, wall /*{d,nx,nz}|null*/, ahead /*{speed}|null*/, sprint }) → move|null
  own === false:  wall && wall.d < 1.3 ? "wallkick" : null
  m = |stick|
  wall.d < 3.2 && m > .2 && dot(stick,n) < −.5 → "wallpass";   wall.d < 1.1 && m > .2 && dot > .5 → "wallkick"
  m ≤ .2 → "feint";   rel = wrap(atan2(stick) − heading)
  |rel| > 2.2 → "roulette";   |rel| < 0.7 → (ahead && (sprint || ahead.speed < FLAT_FOOTED)) ? "nutmeg" : "stepover";   else "cut"
```
**Reference heading** (in `stepPlayer`, before `stepMovement` at l.230): `face0 = p.facing`; stick direction `sd` (null if |stick| ≤ 0.2);
`if (sd != null && (p.refStick == null || angDiff(sd, p.refStick) > REF_TURN)) { p.refHeading = face0; p.refStick = sd; p.refAt = t }`;
`if (sd == null) p.refStick = null`. On the skill edge: `heading = (t − p.refAt ≤ REF_WINDOW) ? p.refHeading : face0`. `defenderAhead` uses the same `heading`.
Effect: from a standstill or running, stick back pressed 0–300 ms before skill → roulette; side → cut; forward → stepover; forward + defender ahead → nutmeg only with sprint held or a flat-footed defender (< 1 m/s) (the safe rule; Help text change requested from the controls lot).
`skillMove(p, inp, heading = p.facing)` — direct test calls (gameplay6.test.js:123-133) keep working.
`feint.ok` = at least one opponent feinted (otherwise `ok:false`, no narration). Owned `wallkick`: `wallKick(p, …, {emit:false})` from `skillMove` → **one** SKILL event and the wallkick's own cooldown `1.2 − 0.4q` (B2, l.733-737).

### 3.11 Sim bug fixes B3–B16 (approach + test)

| Bug | Fix (file:line) | Test (tests/sim-fixes.test.js unless noted) |
|---|---|---|
| **B3** keeper vs dribbler | `stepPlayer` l.251-254: keeper in own box with `tackle`: if an opponent **carrier** is within `1.6 × min(1.25, keeperWall)` m → `keeperClaim(p, opp)`: `pr = clamp(0.35 + (R − oppDribble)/100·0.8 + (opp.speed < 2 ? 0.1 : 0) + (dodging ? −0.25 : 0), 0.12, 0.85)` (0 if `tackleImmune`); success → `release(opp)`, `giveBall(p)`, `holdUntil = t+6`, `TACKLE{smother:true}` (bump `tackles`); failure → `dive()` toward the ball (existing), foul chance `0.14·foulFactor·foulMul` if d < 1.0 ⇒ penalty. Otherwise (no carrier in reach) `dive()` as today. Bot keeper uses it (§5.6). | dribbler walks at a normal bot keeper, 40 seeds: keeper wins ≥ 40 % within 3 s (was 5 %); `TACKLE.smother` emitted; keeper not stunned when he wins. |
| **B4** carrying over the line | `stepBall` owned branch (l.273-281): after computing `b.x,b.z`, if `phase==="play"` and `|b.z| < GOAL_HW − BALL_R` and `|b.x| > HX + BALL_R` → `release(o)` then `goal(b.x > 0 ? 0 : 1)` (scorer = `ball.last` = carrier; own goal if wrong side). Glued ball clamped to `|x| ≤ HX + GOAL_D − BALL_R`. Keeper holding the ball is clamped to `|x| ≤ HX − 0.3`. Loose path: compute crossing parameter `tc` (`goalCrossing(px,py,pz)`) **before** `touchBall`; `touchBall(px, pz, tc)` ignores contacts with segment parameter `> tc`; if nobody touched before `tc` → goal. In the deflect branch the ball is moved back to the contact point before reflecting. | attacker at x=19.5 in the mouth walks over the line → GOAL, scorer = carrier; ball never beyond back net; keeper standing behind the line cannot save a crossed ball; keeper touching before the line → no goal, ball outside. |
| **B5** stale pendingShot/Pass | `kickoff()` (l.164), `goal()` (l.356), half-time and `startSetPiece` reset `pendingShot = pendingPass = null`; `tried[slot] === false` honoured only while `time − ps.t < 2.5` (l.391). | after a goal, a 20 m/s back-pass to the conceding keeper is controlled 20/20 (was own goal 20/20). |
| **B6** deflection bookkeeping | `giveBall` (l.422-436): passer = `pendingPass.from`; deflect branch (l.408-417) sets `pendingPass.deflected = true` when the toucher is an opponent of the passer and keeps `pendingPass` when the toucher is a teammate (heavy first touch). Credit `passesOk` only if receiver is a passer teammate and `!deflected`; `INTERCEPT` only if receiver team ≠ passer team. | teammate receiving after an opponent deflection: no INTERCEPT, no passesOk; heavy first touch then control: passesOk +1; opponent control: INTERCEPT. |
| **B7** tackleImmune vs PU | `activatePowerUp` `shielded(q)` (l.783) also true when `activeFx(q,"tackleImmune")` (skipped entirely: no push, stun or ball loss); `checkFirewalls` (l.828-841) skips an immune carrier and a keeper holding in his box. | immune carrier hit by shockwave / freeze / firewall keeps the ball. |
| **B8** bot kickoff taker | `stepPlayer`: during `kickoff`, a **non-human** ball owner gets neutral movement and cannot pass/shoot/skill/tackle/PU (actions gated); the phase still switches at `phaseUntil` or on a human taker's shoot/pass (l.197). | 30 bot kickoffs: owner keeps the ball until `phase` becomes `play`. |
| **B9** slowAura SF malus | §3.3 (radius-limited generic debuff). | opponent 33 m away keeps 87 SF; within 9 m gets −8. |
| **B10** holdUntil | `release()` (l.438) sets `p.holdUntil = 0`. | snapshot flag 32 cleared right after the keeper's throw. |
| **B11** protectedUntil | removed (field + checks l.124, 561, 590, 783; comment l.782). | state: players have no `protectedUntil`; tackles right after a free-kick restart can succeed. |
| **B12** recovery stat | `stepMovement` l.87 uses `statOf(p,"Endurance",sim)`; `p.energy` cap. | Endurance-buff PU active ⇒ faster recovery than without (same seed). |
| **B13** cosmetic RNG | `event()` l.159 and `bounceEvt` l.314 use `this.fxRng`; MISS narration too. | two sims, same `seed`, different `fxSeed`: identical gameplay events (ignoring `n` and `BOUNCE`) and final state. |
| **B14** SAVE/BLOCK/touches | `touchBall` l.402-416: `shotOnGoal` additionally requires `pendingShot.onTarget`; outfield touch of an opponent shot (any) → `BLOCK{shooter}` + bump `blocks`, `pendingShot.res = "block"`; keeper on off-target shot: control without SAVE. `tackle` l.566: no `touch()` before `giveBall()` (standing tackle = 1 touch). | off-target shot caught: no SAVE, `saves` unchanged; outfield deflection: BLOCK; standing tackle touches +1. |
| **B15** half-end grace | `step()` l.192: when the play clock reaches the limit, keep playing while `ball.owner < 0 && ((pendingShot && !pendingShot.res && time − pendingShot.t < 3) || (pendingPass?.setPiece && time − pendingPass.t < 3))` and `playClock < limit + 4`. | shot at 179.9 s that goes in counts before HALFTIME/END; free kick taken at the limit resolves. |
| **B16** curl & posts | `stepBall` l.287: compute both curl components from pre-update `vx0,vz0`; posts tested on the swept segment (z interpolated at the line crossing) in `ballWalls` l.319-330. | `±curl` trajectories are mirror images; a 30 m/s lateral ball hitting a post reflects (no tunnelling). |
| B1/B2 | §3.10 | tests/gestures-classify.test.js (matrix) |

Also: `foul()` uses `foulFactor(p)·teamCfg.foulMul` in `tackle`/`pressSteal`/smother; `startSetPiece` picks the taker by `penaltyTaker` ("best" = outfield on pitch maximising `0.6·Fin + 0.4·SF`, the fouled player kept if within 6 points).

---

## 4. Tactics data (`shared/action/tactics.js`)

### 4.1 Strategy profiles (`STRATEGY_TACTICS`, distances in metres in the team frame: `u` = distance from own goal line, 0..40)

| knob | equilibre | pressing | counter | possession | attack | park_bus |
|---|---|---|---|---|---|---|
| `lineDef` def line u when defending | 11 | 16 | 7 | 12 | 14 | 5.5 |
| `lineAtt` max def line u in possession | 20 | 24 | 14 | 22 | 26 | 12 |
| `compact` def→striker gap defending | 12 | 10 | 11 | 12 | 14 | 7 |
| `width` lateral spread | 1.0 | 0.85 | 0.9 | 1.15 | 1.0 | 0.7 |
| `shift` lateral shift to ball side | 0.35 | 0.5 | 0.35 | 0.3 | 0.35 | 0.45 |
| `pressers` | 1 | 2 | 1 | 1 | 2 | 1 |
| `pressRadius` (= pressRange·0.4) | 10 | 16 | 7.2 | 8 | 14 | 6 |
| `engageU` block engages only if ball u ≤ | 40 | 40 | 22 | 30 | 40 | 14 |
| `stepUp` (line follows back-passes) | yes | yes | no | yes | yes | no |
| `tackle` × eagerness | 1.0 | 1.3 | 1.0 | 0.9 | 0.8 | 1.1 |
| `markTight` marking distance | 1.6 | 1.0 | 2.2 | 1.8 | 2.0 | 1.2 |
| `restDef` players behind ball in possession | 2 | 2 | 2 | 2 | 1 | 3 |
| `runs` in-behind propensity | 0.5 | 0.4 | 0.9 (after regain) | 0.2 | 0.8 | 0.6 (outlet only) |
| `overlap` | 0.3 | 0.3 | 0.1 | 0.4 | 0.6 | 0 |
| pass weights short / long / through / lob | 1 / 1 / .5 / .3 | 1.2 / .6 / .4 / .2 | .6 / 1.6 / 1.2 / .8 | 1.6 / .3 / .3 / .1 | .9 / 1 / 1 / .6 | .6 / 1.4 / .6 / .8 |
| `risk` (lane risk tolerance) | 0.5 | 0.4 | 0.7 | 0.2 | 0.8 | 0.3 |
| `support` ideal support distance | 9 | 8 | 12 | 6.5 | 9 | 10 |
| `passWait` ticks between passes | 10 | 9 | 10 | 6 | 9 | 12 |
| `recycle` back/side passes under pressure | 0.5 | 0.4 | 0.2 | 0.9 | 0.2 | 0.4 |
| `shootRange` Δ m | 0 | 0 | +2 | −2 | +3 | −3 |
| `shootBias` × | 1 | 1 | 1.05 | 0.8 | 1.25 | 0.85 |
| `skill` × gesture rate | 1 | 1 | 0.7 | 1.2 | 1.3 | 0.6 |
| `tempo` (effort ×; replaces `speedMod`) | 1.0 | 1.1 | 1.0 (1.15 in transition) | 0.92 | 1.08 | 0.9 |
| `keeperSweep` max m off line | 3 | 5 | 2.5 | 6 | 7 | 1.8 |
| keeper distribution | mixed | short | long-fast | short (hold 1.6 s) | long | long clear |
| `foul` × | 1.0 | 1.25 | 1.0 | 0.9 | 1.0 | 1.08 |
| `drain` (from content.js STRATEGIES, unchanged) | 1.0 | 2.0 | 1.0 | 0.9 | 1.3 | 0.7 |

Strategy stat `modifiers` stay in `content.js` (data) and apply via `teamMods`. All knobs are stage-5 tuning variables; `TACTICS_VERSION` is bumped whenever a knob, the brain or the sim physics changes (guards the committed matrix, §10).

### 4.2 Formation shapes (`FORMATION_SHAPES`, team 0 attacking +x; team 1 mirrors **x and z** like `basePos` today)

| Formation (roles = FORMATIONS[f].roles) | slot1 | slot2 | slot3 | slot4 | kickoff taker |
|---|---|---|---|---|---|
| 2-2 (def,def,mid,att) | (−12.5,−4.5) `cb` | (−12.5,4.5) `cb` | (−6.5,0) `box2box` | (−1.8,0) `striker` | slot 4 |
| 1-2-1 (def,mid,mid,att) | (−12.5,0) `sweeper` | (−7,−6) `wide` | (−7,6) `wide` | (−2,0) `striker` | slot 4 |
| 2-1-1 (def,def,mid,att) | (−13,−3.5) `holder` | (−13,3.5) `holder` | (−8,0) `pivot` | (−2.5,0) `striker` | slot 4 |
| 1-1-2 (def,mid,att,att) | (−12,0) `sweeper` | (−7.5,0) `pivot` | (−2.5,−4.5) `runner` | (−2.5,4.5) `target` | slot 3 (tie → lower slot) |
GK (−18.3, 0) for all. All outfield x ≤ −0.5 (legal kickoff). Kickoff taker = most advanced shape slot (`kickoffIndex`), placed at x = ∓0.6 (l.169-170).

Duty offsets (team frame, `L` = current line u from the plan):

| duty | defending u / z | in possession u / z |
|---|---|---|
| `cb` | L / base.z·width + shift | L + (stepper? 4 : 0) / base.z·width (one `cb` may step up if `restDef` allows) |
| `holder` | L / base.z·width | **≤ L + 2 always** (two holding defenders) |
| `sweeper` | L − 1 / ballZ·0.4 | L + 2 / ballZ·0.3 |
| `pivot` | L + 5 / ballZ·0.3 | L + 8 / ballZ·0.4 |
| `box2box` | L + 7 / ballZ·0.4 | L + 13 / ballZ·0.5 |
| `wide` | L + 6 / ±7·width | L + 12 / ±8·width (+ overlaps) |
| `striker` | L + compact / ballZ·0.3 | opponent line + 2 (runs §5.3) |
| `runner` | L + compact / −4.5·width | opponent line + 3, **runs in behind** |
| `target` | L + compact / +4.5·width | ball u + 6..9, **checks back**, hold-up |

### 4.3 Difficulty knobs (`BOT_LEVELS`, existing fields kept, new ones added)

| knob | training | easy | normal | hard |
|---|---|---|---|---|
| react / effort / tackleEager / shootRange / passSmart / puUse / keeperReact | unchanged (0.5/0.55/0.08/8/0.3/0/0.75 …) | unchanged | unchanged | unchanged |
| `discipline` (shape adherence: blend shape target vs naive chase) | 0.3 | 0.55 | 0.8 | 1.0 |
| `pressCoord` (2nd presser, triggers) | 0 | 0.3 | 0.7 | 1.0 |
| `gestureUse` | 0.1 | 0.35 | 0.7 | 1.0 |
| `gestureNoise` (score jitter) | 0.6 | 0.4 | 0.2 | 0.05 |
| `shotMinXg` (shot selection) | 0.02 | 0.04 | 0.07 | 0.09 |
| `aimErr` rad | 0.14 | 0.09 | 0.055 | 0.035 |
| `passNoise` | 0.5 | 0.35 | 0.15 | 0.05 |
| `slideEager` | 0 | 0.1 | 0.25 | 0.4 |
| `runs` quality | 0.2 | 0.4 | 0.7 | 1.0 |
| `keeperRead` (penalty guess) | 0.2 | 0.3 | 0.45 | 0.6 |
| `smother` | 0 | 0.3 | 0.6 | 0.9 |
A8 (tactical difference) is measured, not only reaction time (§13 `ai-behaviour.test.js`). Manager: both teams `hard` + `{puUse: 0}` (E16).

---

## 5. AI v2 architecture (`shared/action/bot.js` + `shared/action/ai/*`)

### 5.1 Orchestrator (public API preserved)

```js
export class ArenaBrain {
  constructor(sim, level = "normal", opts = {})   // level: string | [lvlTeam0, lvlTeam1]; opts: { manager?: bool }
  update()          // per step, before sim.step(); same human / idle-keeper handling as bot.js:22-41
  forget(slot)      // unchanged
  think(p)          // dispatch: setpiece → keeper → carrier → loose → support → defend
  // kept helpers (tests/arenaRoom use): keeper(), withBall(), setPiece(), support(), laneClear(), interceptPoint(), steer()
}
```
- `this.knobs[t]` = level knobs (+ `puUse:0` if `opts.manager`); `this.tactic[t]` = `STRATEGY_TACTICS[sim.teamCfg[t].strategy.id]` (re-read each plan, so mid-match strategy changes apply).
- `this.plan[t]` cached per `sim.tick` (computed lazily by the first think of that team in the step).
- A shared per-step **distance cache** (10×10, 45 `hypot`) built once per step and reused by plan, think and gesture context.
- Remove sim mutation from the brain (`caller.callUntil = 0`, bot.js:127) → keep a brain-side `served[slot]` memory instead.
- Carrier: full decision every 3 steps (0.1 s) or immediately when a defender enters 1.6 m; otherwise continue the current action (charge, carry). Others: think every `react·(0.6..1.4)` s (unchanged).

### 5.2 Team plan (`ai/teamplan.js` → `planTeam(brain, t)`)

Output `{ phase, L, oppLine, zc, targets[5]{x,z,sprint}, pressers[], marks: Map(slot→oppSlot), cover, runs[], restDef[] }`:
1. `phase`: `attack` (we own), `defend` (they own), `transD` (lost < 2 s ago), `transA` (won < 2 s ago), `loose`.
2. Line `L` (team frame): defending `clamp(ballU − compact·0.6, tac.lineDef − 2, tac.lineDef + 4)`; `stepUp` → if the opponent carrier plays backwards / faces own goal, L += 3 (bounded by lineAtt); possession: `min(tac.lineAtt, ballU − 6)`. Blend with base by `discipline`.
3. Lateral: `zc = clamp(ballZ·tac.shift, −4, 4)`; each duty target `z = clamp(dutyZ + zc, −10.5, 10.5)`.
4. **Pressers**: primary = nearest bot field player to the carrier (excluding the designated `cover`), active when `d ≤ tac.pressRadius` and ball u ≤ engageU (park_bus: engage only in own third). Second presser (if `tac.pressers === 2` and `pressCoord ≥ rng`) when a **trigger** fires: carrier faces his own goal (|facing − dir to own goal| < 1.2), carrier near a side wall (|z| > 8.5), carrier slow (< 2 m/s) after a heavy touch, back-pass to the opponent keeper (pressing/attack), or counter-press within 3 s of losing the ball. The 2nd presser cuts the lane to the most dangerous receiver (point at 40 % of carrier→receiver).
5. **Marking (de-duplicated)**: candidates = opponents except carrier and keeper, sorted by threat (closeness to our goal, centrality); greedy unique assignment to non-pressing bot field players minimising `dist(marker shape target, opponent)` with one opponent per marker. Marker target = goal side of the opponent at `markTight` toward our goal. Remaining player = **cover**: on the ball→goal line at depth L.
6. **Rest-defence** in possession: the `restDef` deepest duties never go beyond `L + 2`.
7. **Runs** (`ai/teamplan.js` `chooseRuns`): `inBehind` (runner/striker when space behind the opponent line ≥ 6 m and carrier faces forward), `checkBack` (target/striker when the carrier is pressed in midfield and has no safe option: move to 6–8 m), `overlap` (wide/def when the carrier is wide |z| > 5 in the middle third and `rng < tac.overlap`), `thirdMan` (box2box/pivot after a pass into the striker). Each run has a target point and expiry (1.5–2.5 s). A runner who becomes open with a clear lane may `call` (cosmetic CALL event), at most once per 3 s per player.

### 5.3 Off-ball behaviour

- Attacking: go to `runs` target or duty target; maintain `support` distance to the carrier (triangle: one short option at `support`, one deeper, one forward); push apart teammates closer than 4 m (existing rule l.213). **Off-ball wallkick**: player at a side wall (< 1.2 m) marked within 1.6 m, team in possession → `skill` with stick along the wall toward goal (gesture `wallkick` without ball).
- Defending: presser → approach goal-side (existing l.94-97), `press` held within 3 m; **standing tackle** when d < 1.3 and (carrier faces away or heavy touch) with chance `eager·tac.tackle·(…)`; **slide** when chasing from the side (carrier moving away/sideways from the presser, d ∈ [1.5, 2.4], lateral offset > 0.6 m, presser sprinting) with chance `slideEager`; never tackle a `tackleImmune` carrier (jockey instead). Marker / cover → plan targets.
- Loose ball: nearest field player of each team (idle humans excluded, as l.80) chases `interceptPoint`; second nearest supports at 6 m; others shape.
- Movement liveliness (A2 test ≥ 4 m/s median): targets anticipate the ball 0.4 s ahead; `steer` arrive ramp 1.5 m (as l.280) but with `tempo` scaling; while the team is in transition (`transA/transD`), sprint allowed if stamina > 30.

### 5.4 Carrier decision (`ai/onball.js`)

Utility per option (higher wins, `passNoise`/`gestureNoise` jitter from `sim.rng`):
- **Shoot**: `v = xgEstimate(geometry with blockers, keeper position) × tac.shootBias`; shoot if `v ≥ knobs.shotMinXg` and `v ≥ 0.8·bestPass.v_xgEquivalent` (or dist < 6 m), or a shot PU is active (lower threshold ×0.6).
- **Pass** options per teammate + through-ball spaces for active runs: `progress·w_style + openness·1.2 + lane(clear ? 3 : −6·(1−risk)) − dist·(possession 0.24 / else 0.12) + receiverXg·4`; long passes weighted by `w.long`; **through ball** target = runner position + runner velocity·(0.6..1.0 s) clamped in pitch, valid if the runner reaches it before any opponent (time comparison with vmax); **lob over the line** when the lane is blocked or the opponent line is between carrier and target (`w.lob`).
- **Carry**: space ahead (nearest opponent in a ±0.5 rad forward cone) × Dribble.
- **Gesture** when a defender engages (d < 2.8 and closing, or 2 defenders < 3.5 m) and `rng < gestureUse·tac.skill·(0.3 + Dribble/99)` → §5.5.
- **Shield** (Force > 70, pressed from behind, no option): face away from pressure, slow carry.
- **Clear** (park_bus/counter in own third under pressure): long lob to the outlet.
The "serve a calling human" rule (bot.js:124-128) is kept first (arena-sim.test.js:152-166 ≥ 7/10).

### 5.5 Contextual gesture selector (`ai/gestures.js`, all 7 gestures)

`gestureContext(sim, p)` (from the distance cache): `d1, a1` (nearest opponent distance & angle relative to heading), `v1` (its speed), `closing1`, `d2`, `wall {d, nx, nz}`, `wallSideFree` (no opponent within 3 m along the wall ahead), `backToGoal` (|heading − dir to goal| > 2.2), `freeSide` (+1/−1/0: lateral side with no opponent within 2.5 m and wall > 1.5 m), `q = Dribble/99`, `speed`, `lastMove`.

| Move | Score rule (0..1) | Stick / sprint produced |
|---|---|---|
| wallpass | wall.d < 2.5 ∧ d1 < 3 ∧ \|a1\| < 0.9 ∧ wallSideFree → 0.9 | −n (toward wall) |
| wallkick (ball) | wall.d < 1.0 ∧ opponent on the pitch side ∧ d1 < 2.2 → 0.8 | +n (away from wall) |
| feint | d2 < 3.5 → 0.75; or d1 ∈ [1.5,3] ∧ \|a1\| < 0.6 ∧ closing1 > 2 → 0.6 | none |
| roulette | backToGoal ∧ d1 < 2.2 → 0.85; \|a1\| < 0.5 ∧ d1 < 1.6 ∧ closing1 > 3 → 0.6 | −heading |
| cut | \|a1\| < 0.6 ∧ d1 ∈ [1.2, 2.8] ∧ freeSide ≠ 0 → 0.7 | heading ± 90° toward freeSide |
| nutmeg | \|a1\| < 0.4 ∧ d1 ∈ [1.2, 2.2] ∧ v1 < 1.0 ∧ q > 0.65 → 0.6 + 0.3(q − 0.65); v1 ≥ 1 → 0.4·q with sprint | heading (+ sprint) |
| stepover | \|a1\| < 0.6 ∧ d1 ∈ [2.0, 3.2] ∧ speed > 3 ∧ v1 ≥ 1.0 → 0.55 | heading, sprint **false** (if a flat-footed defender is ahead, stepover is impossible ⇒ selector drops it) |
| wallkick (no ball) | §5.3 off-ball rule | along the wall |
Then: score × 0.6 if `move === lastMove`; jitter `±gestureNoise`; pick argmax (ties by `sim.rng`). Selector output is passed through `classifyGesture` (§3.10) before being emitted — if the classifier would yield another move, the selector falls back to the next candidate (guarantees agreement). Distribution target: every move appears, none > 45 % (feint expected 25–35 %).

### 5.6 Keeper (`ai/keeper.js`)

- Positioning on the ball–goal bisector, depth `clamp(1.1 + 0.04·ballDist, 1, 2.2)` extended to `tac.keeperSweep` when the ball is far and the line is high (sweeper); rush out to through balls behind the line when the keeper is closer than any defender (outside the box = normal player).
- Shot reaction dive: existing (bot.js:236-245), level `keeperReact`.
- **Smother** (B3): opponent carrier in our box within 3.5 m → steer at the ball; `tackle` when d < 1.6 and (`rng < smother` per think or the carrier's ball is ≥ 0.5 m ahead of him) → sim `keeperClaim`.
- **Penalty guess dive**: during a penalty against us, when the taker starts charging (flag `charging`) or at `readyAt + 0.8 s`, commit: with probability `keeperRead·(0.6 + 0.4·R/99)` dive to the side the taker faces (`sign(z of facing ray at goal line)`), else random side; input `tackle` + `mz` (sim allows the dive after `readyAt`, sim.js:650).
- Distribution by tactic: short to the most open `cb/holder/pivot` (possession, pressing), long lob to the striker if open (counter: hold 0.5 s), clearance (park_bus); hold time 1.1 s default (l.225).

### 5.7 Shot model (`ai/shots.js`, W-056 A4)

`chooseShot` returns `{aim, chargeTicks, chip, curl}`:
- **Placement** (default): target z = ±(GOAL_HW − margin), far side from the keeper, `margin = 0.35 + 0.35·(1 − Fin/99)`; charge 0.35–0.6.
- **Power**: dist < 9 m or keeper well placed and Force > 70 → target z = ±(GOAL_HW − 1.2), charge 0.75–1.
- **Chip**: keeper > 3.5 m off his line, dist 7–16 m, lane over the keeper → `chip: true`, charge 0.5.
- **Curl**: Fin > 70, |z| > 3, aiming far post → `curl: ±0.6`.
- Aim error: `aim += (rng − 0.5)·2·knobs.aimErr` (bots have no aim assist, §3.6).
Targets: on-target ratio 35–65 %; Arena normal 2×180 s average goals 3–10 over 10 seeds (calibrated in stage 5 via `margin`, `aimErr`, `shotMinXg`, keeper).

### 5.8 Power-ups

- Arena (`ai/powerups.js`), per think, only when "useful" and `rng < puUse·0.3`: speed PUs only for a carrier with ≥ 8 m space ahead, a loose-ball/through-ball race, or transition; never for keepers; shot PUs activated **in the same think as the shot decision** (sim handles `pu` before shoot in `stepPlayer`, l.239 vs 246); `sureTackle/firewall/freeze/tackleRange` when engaging (d < 4 / 3 / 6); `tackleImmune` when pressed (d1 < 2.5); `teamStamina` when team mean stamina < 50; `keeperWall` when an opponent carrier is within 14 m of our goal; `magnet` loose ball within 6 m with an opponent closer; `shockwave` ≥ 2 opponents within 3.5 m.
- Manager: brain `puUse = 0`; it **exploits** active PUs (shot PU → `shotMinXg × 0.6`; sureTackle → tackle when in reach; firewall/magnet → approach; speed → run in behind; perfectPass/passBoost → favour forward passes).

### 5.9 Performance rules for the brain

No per-think `filter/map/sort` allocations in hot paths (current bot.js:50-51, 80, 89-90, 111, 120, 140-144 allocate): use the distance cache, fixed arrays, linear minimum searches; plan once per team per step; gesture/shot/pass evaluation only on carrier decision steps.

---

## 6. ManagerEngine façade (`shared/manager/engine.js`)

### 6.1 Constructor (same `TeamSetup` as engine.js:39-74)

```js
new ManagerEngine({ home, away, seed = 1, halfTicks = 1200, halftimeTicks = 60, brainLevel = "hard" })
```
For each side: `lineup = s.lineup.slice(0,5)`; bench = filtered, ≤ 3 (l.58); formation fallback "2-2", strategy fallback `STRATEGIES[0]` (l.59); `withStats(getPlayer(id), s.stats?.[id])` (throw "Joueur inconnu" if unknown); loadouts `sanitizeLoadout`. Extra keys ignored.
Build `ArenaSim({ slots: [...home.lineup, ...away.lineup].map(id => ({charId:id, loadout, stats})), seed, halfSeconds: halfTicks/10, halftime:"hold", fatigue:true,
teams:[{formation, strategy, synergy: synergyBonus(players), penaltyTaker:"best", xgMod}, …] })` — slot = lineup index (home 0-4, away 5-9; lineup[0] = keeper = slot 0/5).
`brain = new ArenaBrain(sim, brainLevel, { manager: true })`.

### 6.2 Public state (contract manager.md §4.1)

| Member | Shape / semantics |
|---|---|
| `time` | get: `floor(sim.playClock·10 + 1e-6)`; set (tests): `sim.playClock = v/10` |
| `maxTime`, `halfTicks`, `halftimeTicks` | writable fields |
| `phase` | get: `"halftime"` while the façade holds half-time, `"ended"` after finish, else `sim.phase` (`kickoff|play|setpiece|goal`); set (tests): `"play"` clears the half-time hold and sets `sim.phase = "play"` |
| `phaseTimer` | half-time countdown in ticks (writable; room/tests) |
| `half` | get `sim.half` |
| `events` | Manager events (§6.6) |
| `queue` | pending commands (≤ 64) |
| `cmdLog` | `[step, side, cmd]` applied commands |
| `xgTimeline` | `[[tick, 0|1, xg2dp]]` |
| `teams[side]` | `{ side, name, colors, crest, lineup, bench, used, formation, strategy (STRATEGY obj), score (get from sim.score), subsLeft, synergy, synergies, talk (TEAM_TALK|null), stats{shots,onTarget,xg,passes,passesOk,tackles,fouls,saves,powerups,subs,blocks,keyPasses} }` (team stats are recomputed from `cstats` on read via getter) |
| `pl[id]` | `{ id, p (frozen player), side, pus (PU defs: id,type,healStamina…), onPitch, slot (lineup index or null), minutes, rating, conceded, get stamina() → sim player energy if on pitch else last value }` |
| `activePU` | get → `[{pid, puId, until, dur, side}]` for on-pitch players' active PUs (**no debuff entries**, B11), ticks |
| `activeDebuffs` | get → `[pid]` currently debuffed |
| `cooldowns` | get → `{puId: readyTick}` = `time + ceil(max(0, u.cd − sim.time)·10)` |
| `ball` | get → `{ x, y, owner: charId|null, kind }` in manager units (`x = X/0.4 + 50`, `y = Z/0.4 + 30`) |
| `onPitch(side)`, `keeperOf(side)`, `opp(side)` | lineup copy; `lineup[0]`; other side |
| `attr(id, key)` | on pitch: `statOf(simPlayer, key, sim)`; bench: base + teamMods, clamp 1..99 (manager-engine.test.js:56,65,116 exact deltas hold at full energy) |
| `situation(side)` | for BotManager PU logic: `{ ownerSide, ownerId, carrierNearGoal (id|null, dist), oppCarrier (id, nearest defender id, dist), looseNear (id, dist), teamEnergy }` |
| `sim`, `brain` | exposed for MatchView/room/tests |

### 6.3 Loop

```js
step() {                                   // one sim step (room unit)
  if (this.over) return false;
  if (this.time >= this.maxTime && this.phase !== "halftime") { this.finishNow(); return false; }   // forced end (rooms.test.js:138,263)
  if (this.subStep === 0) this.applyQueue();                                                          // tick boundary (E3)
  this.subStep = (this.subStep + 1) % 3; this.steps++;
  if (this.holdHalf) { if (this.subStep === 0 && --this.phaseTimer <= 0) this.startSecondHalf(); return true; }
  const t0 = this.time;
  this.brain.update(); const running = this.sim.step();
  this.minutes(this.time - t0);              // on-pitch players += Δticks/60
  this.translateNewEvents();                 // §6.6 (HALFTIME → hold: phaseTimer = halftimeTicks, addEnergy 18, stamina = energy)
  if (!running) this.finishNow();
  return !this.over;
}
tick() { for (let i = 0; i < 3; i++) if (!this.step()) return false; return true; }   // 1 tick = 0.1 s game time
forceEnd() { this.time = this.maxTime; this.holdHalf = false; }                        // new helper for tests
static replay(setup, seed, cmdLog) → engine                                             // re-applies commands at logged steps
```
`finishNow()`: `sim.finish()` (END), ratings (§6.7), `over = true`. `simulateMatch(setup,{seed,onTick})` keeps its loop with guard `maxTime·5 + 2000` ticks.

### 6.4 Commands (`command`, `applyCommand` — validation unchanged, prototype-less lookups)

| type | validation (as engine.js:131-146) | effect | event |
|---|---|---|---|
| `strategy` | `STRATEGY_BY_ID[id]` | **no-op returning true if unchanged (B9)**; else `teams.strategy = s`; `sim.setTeamTactic(team, {strategy})`; recompute both teams' `xgMod = clamp(1 + 0.25·(matchupFactor(own,opp) − 1), 0.85, 1.15)` | `STRATEGY {strat}` only when changed |
| `formation` | `FORMATIONS[id]` | `sim.setFormation(team, id)` | none |
| `powerup` | `activatePowerUp(side, pid, pu)` | §6.5 | sim `POWERUP` → Manager `POWERUP` |
| `sub` | `substitute(side, out, in)` | §6.5 | `SUB {pid: in, pid2: out}` |
| `talk` | `TEAM_TALK_BY_ID[id]`, phase `"halftime"`, once | `sim.setTeamTactic(team, {talk})`; coffee → `sim.addEnergy(team, 12)` | `TALK {talk}` |
All return `false` after the end. `command(side, cmd)` pushes only while `queue.length < 64` (security.test.js:47). Every command emitted by `BotManager.think` is accepted (manager-engine.test.js:94).

### 6.5 Power-ups and substitutions

- `activatePowerUp(side, pid, puId)`: player on pitch and on that side; `k = pus.findIndex(u => u.def.id === puId)`, fallback 0 (loadout-switch.test.js:173); refuse if `u.cd > sim.time` or `u.until > sim.time`; `return sim.activatePowerUp(p, k)` (play/kickoff only; shockwave/freeze play only). Sim applies buffs, Arena effect, `healStamina` energy, `debuffOpponents`.
- `substitute(side, out, in)`: rules of engine.js:165-176 (no `red`); `slot = lineup.indexOf(out)`; `sim.substitute(teamBase + slot, {charId: in, loadout, stats})`; `brain.forget(slot)`; `pl[in].onPitch = true, slot`, `pl[out].onPitch = false, slot = null`; `subsLeft--`; refresh synergies → `sim.setTeamTactic(team, {synergy})`; event `SUB`. Allowed in any phase but `ended` (incl. half-time).

### 6.6 Event translation (`shared/manager/translate.js`, per new sim event; `t = min(time, half===1 ? halfTicks : maxTime)`)

| Arena | Manager event (`{t, type, side, pid, pid2, n?, …}`) | stats side-effects (façade) |
|---|---|---|
| `GOAL {slot, team, own, assist, score, kind}` | `GOAL {side, pid: scorer|null, pid2: assist|null, score:[h,a], kind, own?}` n | keeper of conceding side `conceded++` |
| `SHOT {…xg}` | — (no Manager event) | `xgTimeline.push([t, side01, xg])`; key pass: if `sim.lastPass.to === slot` same team within 3 s → `PASS {side, pid: passer, pid2: shooter, key:true, n: passe_decisive}` (fxRng), `keyPasses++` |
| `SAVE` | `SAVE {side, pid: keeper, pid2: shooter, penalty?}` n | — |
| `MISS` | `MISS {side, pid}` n | — |
| `POST` | `POST {side: shooter side, pid}` | — |
| `BLOCK` | `BLOCK {side: defending side, pid: blocker, pid2: shooter}` | — |
| `TACKLE` | `TACKLE {side, pid, pid2: victim, smother?}` n | — |
| `INTERCEPT` | `INTERCEPT {side, pid}` n | — |
| `SKILL ok` with `beat ≥ 0` (or an opponent within 3 m) | `DRIBBLE {side, pid, pid2: beaten, move}` n | `dribbles++` |
| `FOUL` | `FOUL {side, pid, pid2: victim}` n | — |
| `PENALTY` / `FREEKICK` | `PENALTY {side: fouled side, pid: taker}` / `FREEKICK {side, pid}` | — |
| `POWERUP` | `POWERUP {side, pid, pu, effect}` n | — |
| `HALFTIME` / `SECOND_HALF` / `END` | same, `END {score}` | half-time hold (E4) |
| `KICKOFF, BEATEN, BOUNCE, CALL, FIREWALL` | dropped (3D gets them via `aev`) | — |
Never emitted: YELLOW, RED, RETURN. `report().events` = Manager events (the no-op PASS filter of l.674 removed).

### 6.7 Report (C1 adapter, `shared/manager/report.js`)

```
{ teams: { home|away: { name, colors, crest, score, formation, strategy (final id), synergies,
           stats: { shots, onTarget, xg (2dp), passes, passesOk, tackles (incl. interceptions+smothers), fouls, saves, powerups, subs, possession (int, h+a=100), blocks, keyPasses } } },
  players: [{ id, side, rating (3..10, 1dp), stamina (final energy, int), stats: { goals, assists, shots, onTarget, xg (2dp), passes, passesOk, tackles, interceptions, dribbles, saves, conceded, fouls, powerups, keyPasses, blocks, minutes (int) } }],   // minutes > 0, subs included
  mvp: charId, events, duration: maxTime, xgTimeline }
```
Removed (B12/dead): `yellow`, `red`, `corners`. Ratings = Manager formula (engine.js:634) without card terms, keeper = `lineup[0]` at the final whistle, clean sheet +0.6, clamp 3..10; MVP = engine.js:641-643. Possession = `possSteps` percentages.

### 6.8 Snapshot C2 (+ raw arena)

```
{ t, max, half, phase, ts,                               // ts = playback scale set by the room (default 1)
  score: [h, a],
  ball: { x, y, o: charId|null, k: "pass"|"shot"|"loose"|null, tx?, ty?, h: height m },   // k from pendingShot/pendingPass; tx/ty = extrapolated 0.6 s (shot: goal-line point)
  p: { charId: [x, y, energy, sprintStamina] },          // exactly the 10 on-pitch players (server.test.js:61)
  pu: [{ pid, id, until, dur }], debuff: [pid], cd: { puId: readyTick }, cdl: { puId: cooldownTicks },   // B14
  poss: [h, a], live: [[shots, onTarget, xg1dp], …],
  teams: { home|away: { talk, lineup, bench, strategy, formation, subsLeft, synergies } },   // no `cards` (B12)
  sp: null | { k: "freekick"|"penalty", side, pid, x, y },   // 2D set-piece marker (B5)
  arena: sim.snapshot() }                                  // raw Arena snapshot for the 3D view
```
`pu.dur` and `cdl` are in ticks (sim seconds × 10); real seconds = ticks / 10 / ts (MatchView).

---

## 7. BotManager (`shared/manager/ai.js`)

- `bestResponse(opp)` → `BEST_RESPONSE[opp]` from the measured matrix (§10) (ai.js:64-66). Nobel counter-pick and MatchView toast use it (B1).
- PU logic (ai.js:99-107) rewritten: evaluated every 5 ticks for chercheur/nobel (stagiaire keeps random 4 %): for each on-pitch player not in `eng.activePU` (debuffs excluded, B11), each ready PU, usefulness by **Arena effect** with `eng.situation(side)`: shot PUs → the carrier within 18 m of goal; `sureTackle/firewall/freeze/tackleRange` → the defender nearest an opponent carrier within 4–6 m; `teamStamina`/`healStamina` → `teamEnergy < 55`; `keeperWall` → opponent carrier within 14 m of our goal (keeper or anyone with it); speed/dash → our carrier in transition with space; `magnet` → loose ball within 6 m; `teamAura/teamSpeed/perfectPass/passBoost` → we own the ball in the middle/attacking third. Chance `puChance`.
- Subs (ai.js:110-117) unchanged logic, now energy-driven (pl.stamina = energy) — B2.
- Talk (ai.js:77-81) unchanged; "tired" = mean energy < 60.

---

## 8. Room and client

### 8.1 `shared/rooms/managerRoom.js`

- Constructor (l.22-23): `botClub` → `sanitizeClub(opts.botClub, DEFAULT_BOT_CLUB)` if object else `null` (B13); `publicOpts()` override returns opts **without `botClub`** (season stays public: ManagerRoomPage.jsx:27 reads it).
- `startMatch` (l.203-212): `new ManagerEngine({...matchSetup(), seed: randomSeed(), halfTicks, halftimeTicks: 100·speed})`; `restartLoop()`.
- Loop (replaces l.214-231):
  ```js
  const STEP_MS = 1000 / 30, MAX_CATCHUP = 6;
  restartLoop()  → clear; lastTickAt = null; cb = 0; this.loop = this.every(STEP_MS, () => this.pump());
  pump()         → if paused/!engine/phase≠playing { lastTickAt = null; return }
                   now = this.clock();  // injectable (tests), default Date.now
                   n = clamp(floor(elapsed/STEP_MS), 1, MAX_CATCHUP); lastTickAt = max(now − 2·STEP_MS, lastTickAt + n·STEP_MS)
                   for n intervals: running = this.slice(); if !running break
                   if (!running) { this.broadcastSnap(); return this.end(); }
                   if (cb++ % 3 !== 2) this.broadcastSnap();          // ≤ 20 Hz, independent of speed
  slice()        → bots think → e.command; half-time shortcut (l.226, ticks unchanged: 15·speed);
                   steps = (e.phase === "goal" && this.any3d()) ? 1 : opts.speed;  this.ts = steps;
                   for steps: if (!e.step()) return false; return true
  broadcastSnap()→ ev = e.events.slice(evSent); aev = e.sim.events.slice(aevSent); broadcast {t:"m.snap", s: e.snapshot({ts}), ev, aev}
  ```
- New message `m.view {d3: bool}` (any member) → `member.view3d = !!msg.d3`; `any3d()` = some member with `view3d`.
- `m.speed` (l.84): unchanged checks; sets `opts.speed` and `engine.halftimeTicks = 100·speed` (no loop restart needed).
- `join` (l.48): `m.init` + one `m.snap` (with `aev: []`) unchanged (rooms.test.js:49).
- `end()` (l.233-251): unchanged entries (report shape C1 keeps `teams[side].stats.shots`).

### 8.2 `src/three/managerAdapter.js` → pass-through

```js
export function createManagerAdapter(setup) {
  // convert(s, aev) → { snap, events, slots, changed }
  //   slots: from s.teams lineups + setup looks/loadouts (same as slotsFrom, l.13-16), changed on lineup change
  //   presentation clock: pt += (s.arena.t − lastT) / (s.ts || 1); snap = { ...s.arena, t: pt }
  //   events: aev.map(e => ({ ...e, t: ptPrev + (e.t − lastTPrev) / ts }))   (clamped to [ptPrev, pt])
  // timeScale() → last ts (for arenaView animation dt)
}
```
No unit conversion, no synthetic gestures/events (the sim provides kick/pass/tackle/poke/dive/skills/charge/celebrate flags); velocities are game-time ⇒ run/sprint choice independent of playback speed (A2).

### 8.3 `src/three/arenaView.js` — cross-lot hunk (render lot owns the file; keep it to these lines)

```js
// l.27: options destructure gains   timeScale = null, interpDelay = INTERP_DELAY
// l.170, 197, 198: INTERP_DELAY → interpDelay
// l.263: av.setState({ … }, dt * (timeScale ? timeScale() : 1));
// l.268: ball.update(…, dt * (timeScale ? timeScale() : 1));
```
MatchView passes `interpDelay: 0.15`, `timeScale: () => adapter.timeScale()`, `replays: true` (default). Report to the render lot (event-timing queue B4 uses `ev.t`, which is already in presentation time).

### 8.4 `src/pages/manager/MatchView.jsx`

- 3D (l.74-88, 97): `createManagerAdapter(setup)`; `createArenaView(box, { slots, teams, mySlot:null, interactive:false, settings:{…}, interpDelay:0.15, timeScale })`; on mount `game.send({t:"m.view", d3:true})`, on unmount/2D `d3:false`; on each `m.snap`: `const r = adapter.convert(m.s, m.aev)`; `setSlots` when changed; `pushSnapshot(r.snap, r.events)`.
- **B7**: `useEffect(() => v3Ref.current?.setPaused(!!room.paused), [room.paused, view3d])`.
- 2D (l.96): `rend.push(s, intervalMs)` with `intervalMs` = EMA of real arrival intervals (≈ 50 ms).
- **B14** PU buttons (l.213-219): active pct `(until − t)/dur`, cooldown pct `(cd − t)/cdl[id]`, label `Math.ceil((cd − t)/10/ts)` real seconds; tooltip adds `puText(pu).arena` (Arena effect text).
- **B12**: drop YELLOW/RED/RETURN from `EV_COLORS`, `SHOWN`, `eventText` (l.17-18, 26-27, 31), the `RED` speak and whistle (l.102, 105).
- Own goals: banner `pid == null` → `t("mr.ownGoal")`; `eventText` GOAL without `n` → `t("ev.ownGoal", {team})`.
- Hints (l.205, 108-111) unchanged code, now true because `MATCHUP`/`bestResponse` are measured; toast only fires on real changes (B9 server-side).
- Synergy names (l.274) from `SYNERGIES`/`PLURI` (`enrichment.js:47-57`).

### 8.5 `src/render2d/pitch.js`

Geometry from `FIELD`/`PEN_D` (import from `shared/action/sim.js`): goal mouth y = 30 ± GOAL_HW/0.4 (l.89 `24/36` → 23.75/36.25), box `BOX_D/0.4 = 15` deep and `30 ± BOX_HW/0.4` (l.131 `14..46` → 15..45), penalty spot `PEN_D/0.4 = 13` (l.132 `11`). Remove cards (l.30 YELLOW/RED, l.62 arg, l.114). Draw `sp` marker; ball shadow offset by `ball.h`.

### 8.6 `src/pages/manager/ReportView.jsx` + `reportModel.js`

Move the `recordMatchResult` payload (l.41-53) to `reportModel.js` `challengePayload(report, setup, mySide, code)` (pure). Scorer list (l.71) filters null pids. Highlights (l.118) drop `"RED"`. Coach tips unchanged (energy-based `stamina < 35` now reachable).

### 8.7 i18n (FR/EN, same keys and params)

Remove `ev.yellow`, `ev.red`, `ev.return`, `evtype.YELLOW`, `evtype.RED`, `evtype.RETURN`, `report.s.cards`. Add `ev.ownGoal` ("But contre son camp ! ({team})" / "Own goal! ({team})"), `mr.ownGoal`. Update `help.matrixLead` (measured advantage over N seeded matches), `mr.matrixHint`, `mr.hint` (measured), `help.statM.*` (same physical engine as the Arena + match-long fatigue), `help.manager.s4` (power-ups trigger their Arena effect). Strategy `desc` in `content.js` describe the movement (block, pressing, passes).

---

## 9. Career background fixtures (`shared/manager/estimate.js`)

```js
export function estimateMatch(home, away, { seed, halfTicks = 600 }) → { teams: { home: { score }, away: { score } }, xg: [λh, λa] }
```
- Team ratings with `withStats`, strategy `modifiers`, `synergyBonus`, formation roles (`FORMATIONS[f].roles`, weights att 1.4 / mid 1 / def 0.5 and mirrored for defence):
  `att = Σw(0.45 Fin + 0.2 Dri + 0.2 Vit + 0.15 SF)/Σw`, `def = Σw'(0.45 Tac + 0.2 For + 0.2 Vit + 0.15 SF)/Σw'`, `ctl = mean(0.5 Vis + 0.3 Dri + 0.2 End)`, `gk = 0.75 Réf + 0.25 SF` of `lineup[0]`.
- `λ_h = G · exp(kA·(att_h − def_a)/50 + kC·(ctl_h − ctl_a)/50 − kK·(gk_a − 60)/50 + kS·GD_measured(str_h,str_a)/meanGoals) · halfTicks/600`; symmetric for away.
- Goals ~ Poisson(λ) with `makeRng(seed)` (Knuth). Cost ≪ 1 ms.
- Constants `{G, kA, kC, kK, kS, meanGoals, fittedOn}` in `estimate.data.js`, fitted in stage 5 (`calibrate-tactics.mjs --estimator`, ≥ 300 headless sims of `buildBotSquad` squads at the three levels, least squares on log mean goals). Provisional: `G 1.4, kA 1.2, kC 0.4, kK 0.8, kS 0.5`.
- `season.js:93` → `estimateMatch({home, away}, {seed: rng.int(1e9)})`. `simulateMatch` remains available.

---

## 10. Measured matrix and calibration harness

### 10.1 `shared/manager/tactics-matrix.js` (generated, committed)

```js
// Généré par scripts/calibrate-tactics.mjs — ne pas modifier à la main.
export const TACTICS_MATRIX = {
  meta: { version: "<TACTICS_VERSION>", n, half, seedBase, date, squads: [[…], […]] },
  gd:   { equilibre: { pressing: −0.4, … }, … },     // row strategy goal difference per match (antisymmetric)
  se:   { … },                                         // standard errors
  poss: { possession: { equilibre: 58.3, … }, … },     // row possession %
  goals, onTarget,                                     // match means
  formations: { "1-1-2": { strikersHigh }, "2-1-1": { holdersBack }, "2-2": {…} },
};
export function deriveMatchup(M) → MATCHUP[a][d] = |gd| < 0.3 ? 1 : round2(clamp(exp(0.35·gd), 0.5, 2))
export function bestResponseFrom(M) → { [opp]: argmax_s gd(s, opp) }   // ties → STRATEGIES order
```
`engine.js` exports `MATCHUP = deriveMatchup(TACTICS_MATRIX)` (6 keys, manager-engine.test.js:68) and `matchupFactor` unchanged. Until stage 5 the file holds a provisional block equal to today's designed `MATCHUP` (flag `meta.provisional: true`).

### 10.2 `scripts/calibrate-tactics.mjs`

```
node scripts/calibrate-tactics.mjs [--n 40] [--half 600] [--seed 1] [--workers 6] [--pairs all|a,b]
       [--formations] [--arena] [--estimator] [--bench] [--write] [--check] [--json <scratch path>]
```
- **Strategy mode** (default): two fixed balanced squads (A/B of manager-engine.test.js, plus a second pair), 15 unordered pairs + 6 diagonals, N matches each; match i alternates squad (i % 2) and side (i % 4 ≥ 2) so only strategy differs on average; `ManagerEngine` without BotManager (static strategies), brain hard, `halfTicks` 600. Seeds `seedBase + hash(pair, i)` ⇒ results independent of worker count (`node:worker_threads`, jobs sorted by id when aggregating). Per match: GD, goals, possession, shots, on-target, xG, mean def line u, compactness, pressers-per-defensive-phase, long-pass and through-ball share, sprint share, end energy, subs (none here).
- **Acceptance (`--check`, exit 1 on failure)**: (a) no strategy has GD > 0 against all 5 others; (b) possession share of `possession` vs `equilibre` ≥ 56 %; (c) diagonal |GD| < 0.4 (noise sanity); (d) on-target ratio 35–65 %; (e) mean goals per match (half 600) in [2, 9]; (f) formation thresholds (below). Informative: designed ▲/▼ cycle signs (manager.md §5.3).
- **Formation mode** (`--formations`): each of 1-2-1, 2-1-1, 1-1-2 vs 2-2 under equilibre, N matches: `strikersHigh` = share of own-possession play time with ≥ 2 outfield players in the final third (u > 26.7 m); `holdersBack` = share with ≥ 2 outfield players at u < 12 m. Accept: 1-1-2 `strikersHigh` ≥ 0.35 and ≥ 2-2 + 0.15; 2-1-1 `holdersBack` ≥ 0.6 and ≥ 2-2 + 0.15.
- **Arena mode** (`--arena`): 10 seeds × levels, 2×180 s: goals (normal avg in [3, 10]), on-target ratio, gesture histogram, median speed, sprint share, PU counts by effect, slides, smothers, penalty dives, CALLs.
- **Estimator mode** (`--estimator`): fit and write `estimate.data.js`.
- **Bench** (`--bench`): §12 method.
- `--write` writes `tactics-matrix.js` (and `estimate.data.js`); budget ≈ 840 matches × ~0.55 s ≈ 8 CPU-min ⇒ ~80 s with 6 workers.

---

## 11. Determinism

- `shared/action/*` and `shared/manager/*` use no `Math.random`/`Date`; gameplay randomness = `sim.rng` (sim + brain), cosmetics = `sim.fxRng` (narration, BOUNCE, Manager key-pass narration).
- Commands applied only at tick boundaries and logged (`cmdLog`). BotManager uses the room RNG (not reproducible live) but its commands are logged ⇒ replayable.
- Floating point: replay guaranteed on the same JS engine (server-authoritative is fine; manager.md §5 caveat c).
- Tests: §13 `sim-determinism.test.js`, `manager-engine.test.js` déterminisme, `ManagerEngine.replay` equality.

## 12. Performance budget and method

| Item | Budget | Notes |
|---|---|---|
| `sim.step()` (10 players) | ≤ 0.06 ms mean | today 0.03–0.04 ms |
| `brain.update()` (10 bots) | ≤ 0.06 ms mean | **sim + brain ≤ 0.12 ms per step (W-056 A7)** |
| Façade tick (3 steps + translation) | ≤ 0.45 ms | |
| `snapshot()` + `JSON.stringify` (C2 + arena) | ≤ 0.08 ms, ≤ 2.2 KB | per broadcast (20 Hz) |
| Watched match at ×4 | ≤ 2 ms per 0.1 s game tick (W-055 A7) | ≈ 0.5 ms expected |
| Headless match halfTicks 600 / 1200 | ≤ 0.6 s / ≤ 1.1 s | |
| `npm test` | ≤ 184 s `duration_ms` | baseline 154 s; heavy statistical tests split across ≥ 4 files (parallel workers) |
Method (`calibrate-tactics.mjs --bench`): fresh process per level; warm-up 3 full matches; measure 10 matches × 2×180 s with `process.hrtime.bigint()` around the whole loop (no per-step timers) ⇒ mean µs/step; separately sample every 100th step with per-step timers for p99; façade: 10 full Manager matches at halfTicks 1200 timing `tick()` and `snapshot()+stringify` per broadcast; print machine (cores, Node version). A loose regression guard test (≤ 0.5 ms/step mean on 1 short match) avoids flakiness.

---

## 13. Test plan

### 13.1 First commit of stage 2: **C1 pin test** (green on the OLD engine, then kept green)

`tests/manager-report-contract.test.js`: one seeded match (`halfTicks 300`) with one substitution at tick 100:
- `teams.home|away`: `name` string, `colors` [2 strings], `crest` string, `score` int ≥ 0, `formation` ∈ FORMATIONS, `strategy` ∈ STRATEGY_BY_ID, `synergies` array; `stats` has numeric `shots, onTarget, xg, passes, passesOk, tackles, fouls, saves, powerups, subs, possession` (required ⊆ actual); possession ints summing to 100; `onTarget ≤ shots`; `passesOk ≤ passes`; xg ≤ 2 decimals.
- `players`: unique valid charIds, `side`, `rating` ∈ [3,10] (1 dp), `stamina` int 0..100, stats numeric incl. `goals, assists, shots, onTarget, xg, passes, passesOk, tackles, interceptions, dribbles, saves, conceded, fouls, powerups, minutes > 0`; both the subbed-in and subbed-out players present.
- `mvp` ∈ players and has the max rating; `events` `{t int ≥ 0, type string, side ∈ {home,away,null}}`; GOAL events per side = score; `duration === maxTime`; `xgTimeline` sorted `[int, 0|1, number]` with per-side sum ≈ team xg (± 0.05 + 0.005·n); Σ player goals + own goals = score.
After B12 the test also asserts `yellow`, `red` are absent (added in stage 4 together with the removal).

### 13.2 Existing tests that change (and why)

| File | Change | Why |
|---|---|---|
| `manager-engine.test.js` | determinism, full match, subs, talk: kept. "équipe bien construite": N 30 → 16, halfTicks 600, goals bounds recalibrated `[1.5, 9]`; PU loop kept; strategy delta data-driven (`STRATEGY_BY_ID.pressing.modifiers.Tacle`); `bestResponse("attack") === "park_bus"` → equals measured argmax; "manager virtuel" moved to `manager-bots.test.js` | D-002 behaviour tests; cost of ArenaSim; measured matrix (B1) |
| `gameplay6.test.js` | Manager fouls test: kept (FOUL > 0 over 6 × halfTicks 600, no cards); gesture tests kept (direct `skillMove` calls) | same assertions, new engine |
| `arena-sim.test.js` | unchanged assertions; seed-tuned values only adjusted with written justification (sim physics changed by B4/B14/B16 and fxRng) | A9 |
| `rooms.test.js`, `server.test.js`, `security.test.js`, `loadout-switch.test.js`, `rematch.test.js`, `uat2-fixes.test.js` | unchanged (façade honours `time/maxTime/phase/phaseTimer`, `queue`, `cd`, `activePU`, 10-key `p`) | contract kept |
| `season.test.js` | unchanged (table logic is score-independent; estimator faster) | C5 |
| `i18n.test.js` | `evtype.` family drops YELLOW/RED/RETURN; `report.s.` drops `cards` | B12 |

### 13.3 New tests

| File | Content |
|---|---|
| `sim-fixes.test.js` | one test per bug B3–B16 (§3.11) |
| `gestures-classify.test.js` | A5 matrix: human slot, speeds {0, 2, 4, 6} m/s along +x × stick {back, left, right, forward (no defender), forward + flat-footed defender, forward + moving defender, forward + moving defender + sprint, none} × lead {0, 33, 100, 200, 300 ms} ⇒ {roulette, cut, cut, stepover, nutmeg, stepover, nutmeg, feint}; one SKILL per gesture incl. wallkick; `feint.ok` false with nobody near; `classifyGesture` pure table |
| `sim-determinism.test.js` | same seed + same inputs (bots both teams, 2×30 s) ⇒ identical event JSON and final state; different `fxSeed` ⇒ same gameplay (ignoring `n`, BOUNCE) |
| `sim-fatigue.test.js` | energy drains in play only, faster with low Endurance / pressing drain; stamina capped by energy; half-time +18; coffee +12; healStamina adds energy; `statOf` team mods exact (strategy + synergy + talk) |
| `ai-gestures.test.js` | selector unit tests (each rule → expected move); selector ↔ classifier round-trip on 200 random contexts; **20 seeded bot matches (2×60 s, hard)**: every move appears, none > 45 % |
| `ai-behaviour.test.js` | on-target ratio 35–65 % (8 seeded 2×60 s matches); slides when chasing from the side occur; smothers occur; penalty guess dives (20 penalties: keeper dives before the ball arrives ≥ 15); CALL events from bots; difficulty: hard vs easy (4 seeds) — smaller line spread, more 2nd-presser time, more distinct gestures, higher mean shot xG; brain determinism; loose perf guard |
| `manager-motion.test.js` | A2: headless watched match at ×1 (halfTicks 600, 2 seeds), field-player speeds from `s.arena` at 10 Hz during `play`: median ≥ 4 m/s and ≥ 20 % > 5.5 m/s; kickoff taker = most advanced attacker for each formation; goal: ball |x| > 20 seen in a snapshot before the goal phase, no player moves > 1 m between consecutive steps at the goal; penalty on the pitch (`sp`, ball at PEN_D) |
| `manager-tactics.test.js` | formations change behaviour (1-1-2 two strikers high, 2-1-1 two holders back, 4 seeds); pressing line higher than park_bus; PU Arena effect observable in Manager (firewall → FIREWALL/ball loss, shockwave hit list); B9 no STRATEGY event on unchanged id; B11 debuff does not block victim's bot PUs |
| `manager-fatigue.test.js` | coffee vs brainstorm (same seed) ⇒ 2nd-half mean energy +≥ 8; healStamina ⇒ immediate team energy rise; Nobel subs in ≥ 50 % of 6 full-length (halfTicks 1200) matches |
| `manager-bots.test.js` | moved "manager virtuel": every bot command accepted, Nobel > Stagiaire (14 × halfTicks 600) |
| `manager-room.test.js` | injected clock + manual `pump()`: steps per interval = speed; `m.snap` ≤ 20 per simulated second at ×4; catch-up ≤ 6 intervals; goal phase at ×1 only with an `m.view` 3D member; `m.snap` carries `s.arena` and `aev`; B13: `botClub` sanitized and absent from `room.state.opts`; pause stops stepping |
| `manager-view.test.js` | `managerAdapter` presentation clock (ts 1/2/4: pt advances by Δt/ts, events mapped inside [ptPrev, pt], velocities unchanged); slots from lineups; `reportModel.challengePayload` → `applyMatch` works on a new-engine report |
| `estimate.test.js` | deterministic; strong vs weak squads win ratio ≥ 1.5 over 200 seeds; mean goals within ×[0.6, 1.6] of `meanGoals`; < 1 ms per estimate |
| `tactics-matrix.test.js` (stage 5) | matrix not provisional and `meta.version === TACTICS_VERSION`; ▲/▼ sign = sign(GD) for |GD| ≥ 0.3; `bestResponse` = argmax GD; no dominant strategy; possession ≥ 56 vs equilibre; formation thresholds |

Cost control: heavy files (`ai-gestures`, `ai-behaviour`, `manager-fatigue`, `manager-bots`, `manager-motion`) each ≤ ~15 s CPU, run in parallel; `npm test` total checked against 184 s at stages 3, 4, 5.

---

## 14. Bug matrix (where each is fixed and tested)

| Manager bug (manager.md §6) | Fix | Test |
|---|---|---|
| B1 wrong advice | measured matrix (§10), `bestResponse` from it | tactics-matrix.test.js |
| B2 no subs | fatigue (§3.4), energy exposed as `pl.stamina` | manager-fatigue.test.js |
| B3 goal teleport | physical goal, 6.2 s goal phase, kickoff after | manager-motion.test.js |
| B4 dribble teleport | physics (obsolete) | manager-motion.test.js (no > 1 m/step jumps) |
| B5 penalty | sim set piece, designated taker, grace (B15) | manager-motion.test.js, sim-fixes B15 |
| B6 stoppage drift | obsolete (sim) | — |
| B7 pause 3D | MatchView `setPaused` | manual/browser smoke (render), code review |
| B8 possession strategy | tactic profile + calibration | tactics-matrix.test.js (≥ 56 %) |
| B9 STRATEGY spam | no-op on unchanged id | manager-tactics.test.js |
| B10 roles | brain uses formation duty | manager-tactics.test.js (formations) |
| B11 debuff blocks PUs | `activePU` without debuffs | manager-tactics.test.js |
| B12 dead cards | removal list (E15) | report-contract (absent keys), i18n.test.js |
| B13 botClub | sanitize + not public | manager-room.test.js |
| B14 PU UI internals | `dur`, `cdl`, `ts` in snapshot | manager-view (snapshot fields) |
| B15 minor biases | possession in play only; sim interception rules | report-contract (possession), sim |

Sim bugs B1–B16: §3.10–3.11.

---

## 15. Ordered step list for the next stages

**Stage 2 — sim + brain core infra and sim fixes** (commit "engine: stage 2 …")
1. Write `tests/manager-report-contract.test.js` and run it green on the **old** engine (evidence).
2. `shared/action/tactics.js` (data) and `shared/action/xg.js`.
3. `sim.js`: options/teamCfg/teamMods/`statOf`; formation shapes + kickoff taker; mutators (`setTeamTactic`, `setFormation`, `substitute`, `addEnergy`, `startSecondHalf`); fatigue; `cstats`/`possSteps`/`lastPass`; `fxRng`; events (KICKOFF, SHOT enrichment, MISS, BLOCK/SAVE); bot-only inputs; `predictShot`; `classifyGesture` + ref heading; bug fixes B2–B16.
4. `bot.js`: adapt to new sim APIs (roles from formation, `keeperClaim` use, kickoff hold, no `callUntil` mutation) — behaviour otherwise unchanged.
5. Tests: `sim-fixes`, `gestures-classify`, `sim-determinism`, `sim-fatigue`; keep all Arena tests green (justify any seed-tuned change).
6. `--bench` part of `calibrate-tactics.mjs` (or a temporary scratch probe) ⇒ record per-step cost; `npm test` + `npm run build`.

**Stage 3 — AI v2** (commit)
1. `ai/teamplan.js`, `ai/onball.js`, `ai/gestures.js`, `ai/shots.js`, `ai/keeper.js`, `ai/powerups.js`; `bot.js` orchestrator with per-team level/tactic, plan cache, distance cache; extended `BOT_LEVELS`.
2. Tests `ai-gestures`, `ai-behaviour`; arena-sim tests (bot match ≥ 1 goal, serve caller ≥ 7/10, idle keeper) green.
3. Arena calibration pass (quick `--arena`): on-target 35–65 %, goals 3–10 (normal), gesture distribution, median speed; perf ≤ 0.12 ms/step.

**Stage 4 — Manager façade, room, views, report, season, tests** (commit)
1. `engine.js` façade + `translate.js` + `report.js`; `tactics-matrix.js` provisional; C1 pin test green on the new engine.
2. `ai.js` BotManager v2; `estimate.js` + `season.js`.
3. `managerRoom.js` loop/decimation/catch-up/`m.view`/B13.
4. Client: `managerAdapter.js` pass-through, arenaView 3-line hunk (report as cross-lot), MatchView, `pitch.js`, ReportView + `reportModel.js`, i18n (B12 removals, new keys), strategy desc.
5. Tests rewrite/new: `manager-engine`, `manager-bots`, `manager-motion`, `manager-tactics`, `manager-fatigue`, `manager-room`, `manager-view`, `estimate`, i18n family update; full `npm test` ≤ 184 s, `npm run build`.
6. Browser: build, `PORT=8792 node scripts/test-server.mjs`, Manager steps of `scripts/smoke-browser.mjs` (SMOKE_SLOW=2), JPEG evidence ≤ 200 KB.

**Stage 5 — calibration** (commit)
1. `scripts/calibrate-tactics.mjs` complete (strategy, formations, arena, estimator, bench, workers, `--check`, `--write`).
2. Iterate knobs (§4.1, fatigue, shot model, keeper) until acceptance (§10.2) passes; write `tactics-matrix.js` + `estimate.data.js`; bump `TACTICS_VERSION`.
3. `tactics-matrix.test.js`; update Help/i18n texts mentioning the matrix; final perf numbers and `npm test` timing; evidence JSON in the scratchpad.

Stages 6–9 (orchestrator): integration with other lots (render event timing, audio `createMatchAudio`), full smoke, audit fixes, final report.

---

## 16. Risks and open points

- **Speed requirement vs shape** (A2): holding shapes lowers speeds; mitigated by anticipating targets, tempo knob and the test; calibrate early in stage 3.
- **Replays at ×2/×4** are only full when a 3D viewer exists (goal phase at ×1); online at ×2 pays ~6 s real per goal only in that case.
- **Seed-tuned Arena tests** may shift (B4/B14/B16 physics, fxRng). Each change must be justified in the stage report.
- **arenaView hunk** must be merged with the render lot's event-timing rework (they own the file): names `timeScale`, `interpDelay` are the contract.
- **Matrix staleness**: guarded by `TACTICS_VERSION` in `tactics-matrix.test.js`; any later sim/brain change needs a re-run of the harness.
- **Help text for nutmeg** (safe rule) must be updated by the controls lot (we provide the rule in §3.10).
