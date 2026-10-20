# Arena simulation and bots: subsystem map (branch `sprint-8`)

Scope: `shared/action/sim.js` (895 lines), `shared/action/bot.js` (286), `shared/rooms/arenaRoom.js` (360), `shared/rooms/base.js` (100), `shared/rng.js` (18), `tests/arena-sim.test.js`, `tests/gameplay6.test.js`, `tests/training.test.js`. I read all of them in full. For context I also read `shared/data/content.js`, `shared/data/enrichment.js`, `shared/data/stats.js`, `shared/manager/ai.js`, the first half of `shared/manager/engine.js`, `.method/records/D-002.html`, and the backlog items W-040, W-050 and W-053.

No project file was modified. All measurements below come from throw-away probe scripts in `scratchpad/probe/` (`stats.mjs`, `bugs.mjs`, `bugs2.mjs`, `gest.mjs`, `kick.mjs`, `perf.mjs`, `stam.mjs`). They import the project modules read-only. The three subsystem test files pass (26/26, `node --test`).

---

## 1. Simulation API (`shared/action/sim.js`)

### 1.1 Exports
| Export | Line | Notes |
|---|---|---|
| `TICK_HZ = 30`, `DT = 1/30` | 10-11 | fixed step |
| `FIELD = { L:40, W:24, HX:20, HZ:12, GOAL_HW:2.5, GOAL_H:2.2, GOAL_D:1.2, BOX_D:6, BOX_HW:6 }` | 12 | metres |
| `GOAL_PAUSE = 6.2`, `PEN_D = 5.2` | 14-15 | s, m. `FK_DIST = 4.5` m (private, l.16) |
| `BASE`, `ROLES` | 21-22 | **hard-coded** team-0 base positions `[gk(-18.3,0), def(-12,0), mid(-7,-6), mid(-7,6), att(-2.2,0)]` and roles `["gk","def","mid","mid","att"]`, indexed by `slot % 5` |
| `emptyInput()` | 24 | input shape (see 1.4) |
| `activeFx(p, effect, sim)` | 27 | returns the active power-up's `arena` def or null |
| `teamMul(sim, team, kind)` | 32 | product of active team auras of `kind` (`speed`, `keeper`) |
| `statOf(p, key, sim)` | 39 | effective stat (see 1.7) |
| `maxSpeed(p, sim)` | 48 | |
| `stepMovement(p, input, sim, dt)` | 65 | shared with client prediction (`src/three/arenaView.js:390-400`, which passes a fake sim) |
| `class ArenaSim` | 96 | |
| `bestSwitchTarget(sim, fromSlot, exclude)` | 880 | player-switch helper used by `ArenaRoom.switchTo` |

Other private constants (l.13): `BALL_R = 0.11`, `PLAYER_R = 0.42`, `G = 9.81`, `POST_R = 0.06`.

### 1.2 Frame, units, pitch
- Coordinates (l.3): `x` along the length in [-20, 20]. Team 0 attacks +x (`goalX(0) = +20`). `z` across the width in [-12, 12]. `y` is height. Units are metres and seconds, angles are radians (`atan2(z, x)`).
- The arena is closed by glass walls everywhere except the two goal mouths (|z| < 2.5, y < 2.2). There is a glass roof at y = 8 m (l.338) and a goal interior 1.2 m deep. There are no throw-ins, corners, goal kicks, offside or cards.
- Penalty box for fouls (l.604): |x − goal| < 6 and |z| < 6. The keeper's "hands" zone (`inOwnBox`, l.153) adds a 0.5 m margin.

### 1.3 Constructor and player state
```js
new ArenaSim({ slots: [{ charId, name?, human?, loadout?: string[2], stats?: {9 stats} }] /* 10 entries */, seed = 7, halfSeconds = 180 })
```
- Slots 0-4 are team 0 and slots 5-9 are team 1. Slot 0 or 5 is the keeper: `isKeeper(p) = p.slot % 5 === 0` (l.152). `role = ROLES[slot % 5]`.
- `makePlayer` (l.115-131) builds this object: `{ slot, team, role, char (withStats(getPlayer(charId), stats)), name, human, x, z, vx, vz, facing, stamina:100, sprinting, charge, charging, kickCd, tackleCd, stunUntil, diveUntil, diveDir, action, actionUntil, boostUntil, dashUntil, protectedUntil, holdUntil, callUntil, skillCd, dodgeUntil, dodge, feintedUntil, spinUntil, pressCd, pressedUntil, pressing, pus:[{def, until, cd}]×2, fx() }`.
  - `p.fx` is never used.
  - `protectedUntil` is never assigned (see bug B11).
  - Timer conventions are mixed. `kickCd` and `tackleCd` are countdowns decremented by DT (l.213-214). `skillCd`, `pressCd`, `callUntil` and every `*Until` are absolute sim times.
- Sim state: `time`, `tick`, `half`, `playClock` (advances only in `play`), `phase`, `phaseUntil`, `score[2]`, `events[]`, `auras[]`, `slows[]`, `players[10]`, `inputs[10]`, `pendingShot`, `pendingPass`, `setPiece`, `pendingKick`.
- Ball state: `{ x, y, z, vx, vy, vz, owner (-1 = loose), last, prev, prevT, curl, holdSince (unused) }`.
- Per-slot stats: `{ goals, assists, shots, onTarget, saves, tackles, passes, passesOk, fouls, powerups, touches }`.
- Mutators:
  - `setSlot(slot, s)` (l.133) swaps the character. It keeps position, velocity, facing and stamina, and keeps PU timers when the character is the same.
  - `setControl(slot, human, name)` (l.142) changes only the pilot.
  - `setInput(slot, input)` (l.175) merges onto `emptyInput()`.

### 1.4 Inputs (per player, per tick)
`{ mx, mz, aim, aimFace, sprint, shoot, pass, lob, tackle, press, pu, pu2, call, skill }`:

| Field | Semantics |
|---|---|
| `mx, mz` | world-space stick in [-1, 1] (normalised if longer than 1) |
| `aim` | world angle for shot or pass |
| `aimFace` | when nearly still, face `aim`. Set-piece taker orientation. |
| `sprint` (held) | ×1.35 vmax if stamina > 8 and moving |
| `shoot` (held) | charges while held (full in 0.85 s), shoots on release (l.246-247) |
| `pass` / `lob` (edge) | l.249 |
| `tackle` (edge) | outfield → `tackle()`. Keeper inside own box → `dive()` (l.251-254). |
| `press` (held) | auto-chase and steal attempts (l.219-229) |
| `pu` / `pu2` (edge) | `activatePowerUp(p, 0/1)` |
| `call` (edge) | `CALL` event, `callUntil = t + 1.6` |
| `skill` (edge) | `skillMove()` (section 2) |

Network encoding in `shared/rooms/arenaRoom.js:12`: `BTN = { sprint:1, shoot:2, pass:4, lob:8, tackle:16, pu:32, aimFace:64, call:128, skill:256, pu2:512, press:1024 }`.
- Edge bits (`EDGE`, l.13: pass, lob, tackle, pu, call, skill, pu2) are OR-accumulated between ticks (`onInput` l.254-260) and cleared after each tick (l.300).
- `sprint`, `shoot`, `press` and `aimFace` are treated as held.

### 1.5 `step()` order (l.178-206)
1. `tick++` and `time = tick * DT`. Expired auras and slows are purged.
2. In `setpiece`, if `time >= setPiece.until`, `autoTakeSetPiece()` runs.
3. In `goal` or `halftime`, players drift (×0.9 per tick) and the ball is frozen. At `phaseUntil`, `kickoff(pendingKick)` runs; in `halftime` it first emits `SECOND_HALF`.
4. Half end: if `playClock >= halfSeconds * half`, either `HALFTIME` (5 s, team 1 kicks off) or `finish()` (`END`). `step()` then returns false.
5. `kickoff` switches to `play` at `phaseUntil` (2 s), or immediately when a **human** taker presses shoot or pass (l.197).
6. `stepPlayer` runs for the 10 players in slot order. Actions resolve sequentially, so slot 0 has priority on simultaneous actions.
7. `collidePlayers()`: pairwise, 45 pairs, push weighted by Force.
8. `holdSetPiece()` in `setpiece`.
9. `stepBall()`.
10. `checkFirewalls()` and `playClock += DT` in `play`.

### 1.6 Phases
| Phase | Behaviour |
|---|---|
| `kickoff` (2 s) | Non-owners move at 60 % input (l.215-217). Everyone is clamped to their own half; the defending team stays outside the 3.2 m circle (l.232-237). Taker is `players[team*5+4]` (the "att" slot). |
| `play` | Normal play. The play clock runs. |
| `setpiece` | `freekick` or `penalty` (section 1.10). The clock is stopped. |
| `goal` (6.2 s) | `pendingKick = 1 - scoringTeam` |
| `halftime` (5 s) | Then team 1 kicks off. |
| `ended` | `step()` returns false. |

A 2×180 s match lasts about 424-494 s of sim time with bots (kickoffs, goal pauses, set pieces).

### 1.7 Movement, speeds, stamina
**Effective stat** (l.39-46):
- Base stat, plus active PU `buffs` (the Manager buff tables), plus the `mind` aura value (Vision and Sang-froid only).
- Minus 8 Sang-froid for every active `slowAura` cast by the other team, **whatever the distance** (bug B9).
- If stamina < 40, multiply by `0.82 + 0.18*stamina/40`. Clamp to [1, 99].
- Player stats come from the shared 612-point budget (`shared/data/stats.js`, each stat in [25, 95]).

**Jog speed** `vmax = 4.6 + 3.0*Vitesse/99`, which gives 5.4-7.5 m/s. It is multiplied by:
- the active speed PU value (`speedBoost` 1.2-1.25, `ballGlue` 1.1-1.15, `freeSprint` 1.07-1.1)
- `teamSpeed` aura
- carrying the ball: `0.86 + 0.12*Dribble/99`
- inside an enemy `slowAura` radius: 0.75-0.8
- `boostUntil`: 1.18
- feinted: 0.45
- roulette (`spinUntil`): 0.7
- pressed while carrying: `0.9 + 0.08*Force/99`

**Sprint** ×1.35 gives 7.2-10.1 m/s. A stun applies ×0.25. During a dive `vmax = 0` and velocity decays ×0.9 per tick. During a dash or wallkick, velocity decays ×0.985 per tick with no steering.

**Acceleration** is `16 + 10*Vitesse/99` m/s² (about 18.5-25.6). This is arcade-level, about 3× a real player.

**Facing** follows the velocity when speed > 0.3 m/s. Otherwise it follows `aim` if `aimFace` is set (l.81-83).

**Stamina** (l.85-88):
- Sprinting drains `10*(1.3 - 0.6*End/99)` per s, about 7.2-11.5/s. A full tank lasts about 11 s of sprint at Endurance 69 (measured).
- Recovery is `(speed < 1 ? 6 : 3.2) * (0.6 + 0.6*End/99)` per s, using **raw** Endurance (bug B12).
- Pressing costs an extra `2.2*(1.25 - 0.6*End/99)` per s (l.231).
- `noStaminaDrain` and `freeSprint` remove the sprint drain.
- Measured over a 10-minute hard bot match, average field stamina oscillates between 52 and 75, with a floor of about 30 (bots stop sprinting below 30). **There is no long-term fatigue.** This matters for Manager substitutions (section 4).

**Walls:** players are clamped inside the walls. *Any* player (not only the keeper) may step into either goal mouth, up to x = ±20.78 (l.90-93).

### 1.8 Ball physics (l.271-346)
**Owned ball:** glued 0.5 m (0.4 with `ballGlue`) in front of `facing`. The ball is lifted to y = 1.0 when the keeper holds it in his box. `return` comes before collisions and goal checks (see bug B4).

**Loose ball:**
- magnets act first
- speed cap 40 m/s
- gravity
- curl: lateral acceleration `curl` m/s², decaying ×0.97 per tick (l.287; the z update uses the already-updated vx, a slight asymmetry)
- ground: bounce ×0.5 if vy < −1.5, rolling decay `exp(-0.9 t)` (a 10 m/s ball rolls about 11 m)
- air: decay `exp(-0.08 t)`

**`ballWalls`:**
- Posts and crossbar are tested at the end-of-tick position, so very fast lateral balls can tunnel.
- Walls restitute ×0.7. The roof is at y = 8.
- Back net and side nets damp the ball.
- `BOUNCE` events are emitted with 50 % probability (this consumes the RNG).

**`checkGoal(px)`:** goal when a *loose* ball crosses the line this tick with |z| < 2.5 and y < 2.2. `touchBall` runs **before** `checkGoal`.

**Control (`touchBall`, l.371-418):** the closest eligible player to the ball's swept segment wins.
- Skipped players: stunned and not diving, or `kickCd > 0.12` (the kicker cannot retouch for 0.18 s).
- Height reach: 0.9 m outfield. Keeper in box: 2.1 m (2.4 m diving) × min(1.25, keeperWall).
- Radius: `0.5 + 0.25*Dribble/99 + Réflexes/99*(keeper ? 0.55 : 0.12) + (keeper ? 0.25 : 0) + (diving ? 0.9 : 0) + (keeperWall-1)*0.9`.
- Speed you can control: outfield `9 + 7*Dribble/99` m/s, keeper `16 + 12*Réflexes/99`. Faster balls are reflected (damp 0.5, keeper 0.35) and the parry counts as a save.

**Keeper save roll** (once per shot per keeper, when the relative speed is above 9 m/s, l.389-399):
- `pSave = clamp(1.03 - (rel-12)/26*0.5 - (d/reach)*0.35 + (R-60)/100*0.6 + (dive?0.1) - (y>1.6?0.1) + (wall-1)*0.6 - (curl?0.15) - (penalty?0.3), 0.08, 0.95)`
- `reach` = 2.1 when diving, else 1.0.
- A failure emits `BEATEN`, and the keeper ignores the ball for the rest of that shot.

**Catching:**
- The keeper holds for `holdUntil = t + 6` s. While holding he cannot be tackled, pressed, shockwaved or frozen, but a firewall still works on him.
- `dive()` (l.768-776) moves laterally at `4.5 + 4.5*Réflexes/99` m/s for 0.55 s. It stuns the keeper for 0.9 s and sets `tackleCd = 1.2`.

### 1.9 Shots and passes
**Shot** `shoot(p, aim, charge)` (l.457-494):
- `power = (11 + 17*charge)*(0.82 + 0.33*Force/99)`, about 9-32 m/s.
- `err = (1 - Fin/99)*0.16*pressure*(1.15 - 0.3*stamina/100)*(0.5 + 0.7*charge)` radians.
  - `pressure = 1 + 0.35*(#opponents within 2.2 m)*(1 - 0.5*SF/99)`.
  - Set pieces multiply it by `1.35 - 0.8*SF/99` (penalty) or `1.15 - 0.4*SF/99` (free kick).
- `loft (vy) = 0.8 + 4.2*charge² + U(0, 0.6)`, plus noise.
- **Aim assist** (l.444-455): any aim within 0.6 rad of the goal centre and closer than 26 m is re-targeted *inside* the frame (|z| ≤ 2.15).
- Shot power-ups: `perfectShot` (err ×0.1, power ×1.2, loft ≤ 2.2), `powerShot` (power ×1.3-1.35, random ±6 curl), `curlShot` (curls back into the frame, err ×0.6). All are consumed on use.
- Result: `pendingShot = { team, from, t, onTarget (straight-line prediction), curl, penalty, tried{} }`.

**Pass** `pass(p, aim, lob)` (l.496-535):
- Target: the teammate inside a cone of `0.75 + 0.5*Vision/99` rad (54-70°) with the lowest `ang*3 + d*0.04`. The keeper can be a target.
- Lead time: `min(0.9, d/16)*(0.7 + 0.45*Vision/99)`.
- `err = (1 - Vision/99)*0.12*(1.2 - 0.3*stamina/100)`; 0 with `perfectPass`.
- Ground pass: `clamp(1.45*d + 5, 8, 21)` m/s (×1.15 with `perfectPass`).
- Lob: `T = clamp(d/11, 0.6, 1.6)`, horizontal speed `0.93*d/T`, `vy = G*T/2`.
- With no target, the ball goes 12 m along `aim`. Passing into space is impossible when a teammate is in the cone.

### 1.10 Tackles, pressing, fouls, set pieces
**`tackle(p, inp)`** (l.539-575): a single action with no tackler stun.
- It is a **slide** if sprint is held, the player is sprinting, or 1.45 < d < 3.2 m.
- Reach is 1.35 m (standing) or 2.3 m (slide), × `tackleRange` (1.45-1.6). Cooldown is 0.5 s or 0.9 s.
- A slide lunges at `7 + 1.5*Vit/99` m/s.
- Success probability:
  - `pr = clamp(0.44 + 0.9*(Tacle - oppDribble)/100 + 0.25*(Force - oppForce)/100 + 0.08*(Réflexes-60)/100 + (slide ? 0.06 : 0), 0.12, 0.9)`
  - ×0.5 if the tackler is feinted, ×(1 − dodge) if the carrier is dodging
  - 0 if the carrier is `tackleImmune`, `protectedUntil`, or a keeper holding the ball
  - `sureTackle` forces it to 1 (consumed)
- On success the victim is stunned 0.3 s and gets `kickCd 0.5`. A standing tackle gives the ball to the tackler; a slide knocks it away at 6 m/s. `shootLock` is set.
- On failure within 1.25 m, a foul is called with probability `(slide 0.32 / standing 0.16) * foulFactor * (behind ? 1.6 : 1)`.
  - `foulFactor = clamp(1.4 - 1.05*(0.6 Tacle + 0.3 SF + 0.1 Vision)/99, 0.3, 1.3)`.
- With no opponent carrier in reach, a tackle on a loose ball clears it at 9 m/s.

**Pressing** (l.219-229, 584-597):
- While `press` is held and an opponent carrier is within 14 m, movement is blended 50/50 toward the carrier's position predicted 0.25 s ahead.
- Within 1.4 m the carrier is "pressed".
- Within 1.25 m, a steal is tried every 0.55 s:
  - `pr = clamp(0.16 + 0.6*(atk - dfn)/100, 0.04, 0.42)`
  - `atk = 0.55 T + 0.2 F + 0.1 V + 0.15 R`, `dfn = 0.6 D + 0.25 F + 0.15 SF`
  - foul chance on failure: `0.012*foulFactor`
- Keepers cannot press inside their own box.

**Fouls** (l.600-606): a `FOUL` event, then a penalty if the victim stands inside the fouler's box, otherwise a free kick. There are no cards.

**`startSetPiece(kind, taker)`** (l.608-635):
- Sets `setPiece = { kind, team, taker, x, z, readyAt: t+1.2, until: t+9 (penalty) or t+8 (free kick), wall? }`.
- Resets every player's velocity, charge, dive, stun and feint.
- The ball is given to the taker, who faces the goal centre.
- Penalty: the ball sits 5.2 m out, the keeper is placed 0.4 m off the line, and the others are held 1.2 m outside the box and 4 m from the ball. The keeper may dive once the taker is ready (l.650).
- Free kick: a 2-man wall is placed at 4.5 m if the kick is within 18 m of goal, and opponents are held at 4.5 m (`holdSetPiece`, l.655-669).
- The taker can only rotate. Other players can move but cannot act (`setPieceMove` returns false, l.640-652).
- On timeout (`autoTakeSetPiece`, l.674-678): a penalty is shot at charge 0.6 along `facing`; a free kick becomes a ground pass along `facing`.
- `ArenaRoom.drill` (arenaRoom.js:191-215) calls `startSetPiece` directly in training rooms.

### 1.11 Power-ups and team auras
Activation (l.778-823): needs phase `play` or `kickoff` (`shockwave` and `freezeNearest` only in `play`) and `cd <= t`. It sets `until = t + duration` and `cd = t + cooldown` (arena durations 5-10 s, cooldowns 40-65 s; `enrichment.js:27-44`, `powerups.extra.js`). It emits `POWERUP {pu, effect, k, hit?, victim?}`. The Manager `buffs` table is added to stats while the PU is active. `consumePu` ends one-shot effects after 0.05 s, along with their buffs.

| Effect | Arena implementation |
|---|---|
| `tackleImmune` | Carrier: tackle and press steal chance = 0. Firewall, shockwave and freeze still work (bug B7). |
| `tackleRange` | tackle reach × value |
| `sureTackle` | next tackle in reach succeeds (consumed) |
| `perfectShot`, `powerShot`, `curlShot` | see 1.9 (consumed on the next shot) |
| `perfectPass` | pass error 0, ground pass ×1.15 |
| `passBoost` | each completed pass gives the receiver `boostUntil` +2.5 s (×1.18 speed) |
| `ballGlue` | ball offset 0.4, speed × value |
| `speedBoost` / `freeSprint` / `noStaminaDrain` | speed × value / speed × value + no sprint drain / no sprint drain |
| `dash` | instant velocity `value + 0.5*current` along facing, 0.35 s with no steering |
| `teamStamina` | +value stamina for the whole team, instantly |
| `teamAura` | aura `mind`: +value Vision and Sang-froid for the team |
| `teamSpeed` | aura `speed`: team speed × value |
| `keeperWall` | aura `keeper`: own keeper reach, control radius and save bonus |
| `slowAura` | opponents within `radius` (following the caster, via getters) move × value; *all* opponents −8 Sang-froid |
| `firewall` | each tick, an opponent carrier within `radius` loses the ball toward the caster, repeatable for the whole duration (l.828-841) |
| `shockwave` | opponents within radius are pushed at 7 m/s and stunned `value` s; a carrier loses the ball |
| `freezeNearest` | nearest opponent within radius is stunned `value` s with velocity ×0.2; a carrier loses the ball |
| `magnet` | a loose ball below 1.6 m inside radius is pulled at up to 16 m/s² (it also steals teammates' passes) |

### 1.12 Events (`sim.events`, each `{ id, t (rounded 0.1 s), type, slot, team, ...extra, n? }`)
`n` is a narration key `{c, d, i}` drawn from **the gameplay RNG** (l.159).

| Type | Extra fields |
|---|---|
| `SHOT` | `power, onTarget` |
| `GOAL` | `team` (scoring team, overrides), `own`, `assist` (slot or -1), `score[2]`; `slot = -1` for an own goal |
| `SAVE` | `catch:true` or `parry:true` |
| `BEATEN`, `BLOCK`, `INTERCEPT` | (none) |
| `TACKLE` | `victim`, `slide` or `press` |
| `FOUL` | `victim, kind: "tackle" \| "slide" \| "press"` |
| `FREEKICK`, `PENALTY` | `x, z` (slot = taker) |
| `SKILL` | `move, ok` |
| `POWERUP` | `pu, effect, k, hit[]?, victim?` |
| `FIREWALL` | `victim` |
| `POST` | `bar?` (slot = `ball.last`) |
| `BOUNCE` | `v` (pushed raw: no `team`, unrounded `t`) |
| `CALL` | (none) |
| `HALFTIME`, `SECOND_HALF` | (none) |
| `END` | `score, mvp` |

### 1.13 Snapshot (`snapshot()`, l.862-874)
About 640 bytes as JSON. The room sends it at about 20 Hz.
```
{ k: tick, t: time, ph: phase, h: half, c: secondsLeftInHalf, s: [s0, s1],
  sp: null | { k: kind, tm: team, x, z, p: takerSlot, r: secondsLeft },
  b: [x, y, z, vx, vy, vz, owner],
  p: [ [x, z, vx, vz, facing, stamina, flags, charge, action, cdPU1, diveDir, cdPU2, activePuMask] ×10 ] }
```
- Flags: 1 sprint, 2 stun, 4 dive, 8 any PU active, 16 charging, 32 keeper holding, 64 calling, 128 dash, 256 pressing, 512 feinted.
- `action` is one of `"" | kick | pass | tackle | poke | press | dive | feint | roulette | cut | stepover | nutmeg | wallpass | wallkick`.

### 1.14 Ratings
`ratings()` (l.849-859) computes, per slot:
- `6 + 1.1 G + 0.7 A + 0.15 onTarget + 0.35 saves + 0.2 tackles + 0.04 passesOk − 0.15 fouls + 0.4*sign(result)`
- keepers: −0.25 per goal conceded
- clamped to [3, 10]; `mvp` is the argmax

Stats are **per slot**, not per player. This matters for substitutions.

---

## 2. Skill and dribble system (`skillMove`, l.684-751)

### 2.1 Trigger
- Edge `skill` (BTN 256), with `skillCd <= t`, not stunned, and phase other than `setpiece`. It *is* allowed during `kickoff`.
- `q = Dribble/99`.
- The stick direction is taken relative to `p.facing`: `rel = wrap(atan2(mz, mx) - facing)`, or null if |stick| ≤ 0.2.
- `wall = nearWall(p)` returns the nearest wall with its inward normal. The two end walls count only when |z| > 3.

Classification, in order:
| Move | Condition (carrier) |
|---|---|
| `wallpass` (one-two off the wall) | wall closer than 3.2 m and stick toward the wall (dot(stick, n) < −0.5) |
| `wallkick` (wall push-off, with ball) | wall closer than 1.1 m and stick away from the wall (dot > 0.5) |
| `feint` (body feint) | no stick |
| `roulette` | \|rel\| > 2.2 rad (stick backward) |
| `nutmeg` (petit pont) | \|rel\| < 0.7 and `defenderAhead` (opponent within 2.4 m and ±0.6 rad of facing) |
| `stepover` (passement) | \|rel\| < 0.7 and no defender ahead |
| `cut` (crochet) | 0.7 ≤ \|rel\| ≤ 2.2 |
| `wallkick` without the ball | any stick, wall closer than 1.3 m. Anything else without the ball does nothing and emits no event. |

### 2.2 Effects
- `dodge(dur, base)` sets `dodgeUntil = t + dur` and `dodge = clamp(base + 0.45q, 0, 0.92)`.
- A dodge multiplies the tackle and press-steal chance by `(1 − dodge)`.
- `burst(ang, s)` adds a velocity impulse; it is not capped by vmax.

| Move | Effect | Success |
|---|---|---|
| cut | burst ⟂ facing toward the stick side, `4+3q` m/s; dodge 0.4 s, base 0.3 | always "ok" |
| feint | every opponent within 3.5 m is feinted with probability `0.4 + 0.45q − (R−60)/200` for `0.25 + 0.35q` s (speed ×0.45, tackle ×0.5, no press steals). Burst `2.5+2.5q` at ±0.8 rad, away from the nearest opponent. Dodge 0.35 s, base 0.2. | always "ok", even with nobody near |
| roulette | `spinUntil` 0.45 s (speed ×0.7); dodge 0.5 s, base 0.4 (up to 0.85); facing turns to the stick direction; burst `3+2.5q` | always "ok" |
| stepover | nearest opponent within 3 m feinted with probability `0.35+0.4q` for `0.2+0.3q` s; forward burst `2+2q`; dodge 0.3 s, base 0.2 | always "ok" |
| nutmeg | success probability `clamp(0.25 + 0.55q − (dR−60)/200 − (dT−60)/300, 0.08, 0.9)`. Success: ball released forward at 7 m/s, `pendingPass.self`, defender feinted 0.7 s with `kickCd 0.5`, burst `4+2q`. Failure: **the defender gets the ball** and an `INTERCEPT` event fires. | `ok` false on failure |
| wallpass | ball kicked at a point on the wall `2.5+1.5q` m along it (speed `11+4q`, small Vision-dependent noise); `boostUntil` 1 s; facing turns along the wall | always "ok" |
| wallkick | velocity = tangent × min(6, 1.1·\|along\| + 1.5) + normal × `(4+2.5q)`; dash 0.25 s; dodge 0.35 s at `0.25+0.4q`; own cooldown `1.2 − 0.4q` | always "ok" |

Cooldown (l.735): `skillCd = t + 1.5 − 0.6q`, plus 0.4 s for roulette and nutmeg. That is about 0.9-1.75 s.

### 2.3 Correctness: problems found (details in section 6)
- **B1 (high):** gestures are classified *after* `stepMovement` has already turned `facing` toward the new stick direction (`stepMovement` l.230 runs before `skillMove` l.250).
  - From a standstill, a backward stick (roulette) and a sideways stick (cut) both become `stepover` (or `nutmeg` if a defender is now "ahead"). At 0.5 m/s, a cut still becomes a stepover.
  - Probe `gest.mjs`: speed 0 → back = stepover, side = stepover; speed 0.5 → back = roulette, side = stepover; speed ≥ 1 → correct.
- **B2:** an owned `wallkick` emits two `SKILL` events, and the second one carries the "dribble_reussi" narration. Its cooldown is also overwritten. Measured wallkick counts in bot matches are always even (2, 2, 2, 4, 2).
- A defender ahead forces `nutmeg` for any forward stick. Its failure is a direct turnover, and the player cannot choose a safe stepover (design issue).
- `feint` reports `ok: true` and narrates "successful dribble" even with no opponent around, which spams the narration for humans.

---

## 3. Bot AI (`shared/action/bot.js`)

### 3.1 Levels (l.7-12)
| Level | react (s) | effort | tackleEager | shootRange (m) | passSmart | puUse | keeperReact |
|---|---|---|---|---|---|---|---|
| training | 0.5 | 0.55 | 0.08 | 8 | 0.3 | 0 | 0.75 |
| easy | 0.32 | 0.8 | 0.3 | 11 | 0.4 | 0.2 | 0.55 |
| normal | 0.16 | 0.92 | 0.55 | 13 | 0.75 | 0.5 | 0.3 |
| hard | 0.06 | 1 | 0.85 | 15 | 1 | 0.85 | 0.16 |

A single `cfg` applies to **both teams**. There is no per-team configuration.

### 3.2 Update loop (`update`, l.22-41)
- Runs every tick, before `sim.step()`, called by `ArenaRoom.step()`. Human slots are skipped.
- Exception: an **idle human keeper** gets auto-positioning. Only `mx`, `mz` and `sprint` are copied from `think()`.
- The ball carrier re-thinks every tick.
- Other bots re-think every `react*(0.6..1.4)` s. In between they replay `lastInput` with the edge actions (`pass`, `lob`, `tackle`, `skill`, `pu`, `pu2`) cleared. `press`, `shoot` and `sprint` are kept.
- Non-keepers have their stick scaled by `effort`. Below 60 stamina, levels with effort < 1 stop sprinting.
- The brain uses `sim.rng`, so bot decisions are part of the deterministic stream.
- `withBall` mutates sim state: `caller.callUntil = 0` (l.127).

### 3.3 Decision tree (`think`, l.43-115)
1. Charging a shot (`m.shootHold`): keep shoot held, steer along the aim, release when the counter reaches 0.
2. **Power-up roll:** `rng < puUse*0.02` per think, in `play` only. The bot then takes the first PU that is off cooldown and judged "useful" for its effect (l.62-67).
   - `speedBoost`, `freeSprint` and `teamSpeed` are *always* useful, so they are fired as soon as they are ready, even by keepers.
   - Shot PUs fire when the bot carries the ball within 18 m of goal.
   - The carrier rolls every tick (about 26 %/s), so carriers fire PUs much more often than off-ball bots.
3. Keeper → `keeper()` (l.219-258):
   - Holds the ball 1.1 s, then passes to the most open teammate (lob if over 14 m).
   - Dives (`tackle` + `mz`) when a ball faster than 7 m/s will reach the line within `0.55 − 0.5*keeperReact + 0.3*R/99` s and more than 0.6 m to the side.
   - Otherwise tracks the predicted z.
   - Runs out to loose balls in the box slower than 9 m/s.
   - **Rushes a carrier within 3.5 m in the box and "tackles" within 1.3 m. Inside the box that input is a dive, so it never wins the ball (bug B3).**
   - Otherwise positions on the ball-to-goal line at depth 1-2.2 m.
4. Carrier → `withBall` (l.117-172), in order:
   - Serve a human teammate who called for the ball.
   - **Shoot** if `dGoal < shootRange + (Fin−70)/10`, |z| < 9 or dGoal < 8, and (pressure > 1.8 or dGoal < 8 or rng < 0.3, evaluated *every tick*). The aim is the far side from the keeper, inside the frame; the charge lasts `4 + 0.9*dGoal ± 2` ticks.
   - **Pass** if `passWait == 0` and either (pressure < 2.3 and best.v > 1) or (best.v > 8 and rng < 0.12*passSmart).
     - Option value: `0.4*progress + 1.2*openness + (lane clear ? 3 : −6) − 0.12*dist + 3` if the teammate is 4 m closer to goal.
     - Lob with 60 % chance when the lane is blocked. The keeper is excluded as a target. After a pass, `passWait = 10` ticks.
   - **Skill** if an opponent is within 2 m and rng < `0.12*passSmart*(0.3 + Dribble/99)`.
     - Choice: wallpass (wall within 2.5 m, r < 0.35), nutmeg (defender ahead and Dribble > 72, r < 0.6), feint (r < 0.7), roulette (r < 0.85), otherwise cut.
     - Stepover and wallkick are never chosen on purpose.
   - Otherwise **dribble** toward `goal − 4 m`, sidestepping 4 m from the nearest defender within 4 m.
5. Loose ball (l.78-83): the closest non-keeper of each team (idle humans excluded) sprints to `interceptPoint`. The others go to `support(..., loose = true)`.
6. Own team has the ball → `support()` (l.205-217):
   - att: ball x + 8 m, z = ±4.
   - mid: ball x + 3 m, z = 1.3 × base z.
   - def: ball x − 8 m, clamped to the own half [−16, −3], z = 0.4 × ball z.
   - Teammates closer than 4 m are pushed apart.
7. Opponent has the ball (l.89-114):
   - The closest bot goes goal-side 0.7 m from the carrier.
     - It presses when d < 3 m.
     - It does a standing tackle when d < 1.3 m with chance `eager*(0.12 + 1.8*react)` per think. The chance is ×0.35 if the bot is behind the carrier.
     - It slides only when sprinting at 1.5-2.4 m with chance `eager*0.04`.
   - The second closest covers between the ball and the goal.
   - The others mark the opponent nearest their (ball-shifted) base. There is **no de-duplication**: two bots can mark the same attacker.
8. Set pieces (`setPiece`, l.175-203):
   - Taker: waits `readyAt + 0.4..1.6` s.
   - It shoots a penalty, or a free kick within 19 m, |z| < 9 and Finition > 55. The aim is opposite the keeper's z (random if the keeper is centred).
   - Otherwise it passes to the most forward teammate.
   - Wall bots hold the wall slots. The keeper goes to his line and **never dives on penalties** (it can only react after the shot).

### 3.4 What bots actually do (9 full matches, 2×180 s, seeds 1-3 × easy, normal, hard)
- **Score and shooting**
  - Goals per match: easy 10-15, normal 12-14, hard 5-9.
  - Shots per match 44-73, with **onTarget ≈ shots (44/44, 60/60, 73/73)**. Aim assist plus aiming inside the frame means almost every bot shot is on target. Keepers save about 70-80 %.
- **Skills** (about 435 events in total): feint 65 %, roulette 12 %, cut 11 %, wallpass 6 %, wallkick 3 % (accidental, double-counted), nutmeg 1.4 % (some failures), stepover 1.4 % (accidental).
  - Bots *do* use special dribbles, but they are random-weighted and not context-aware. Off-ball wallkick never happens.
- **Power-ups:** easy 18-28, normal 46-62, hard 81-93 per match (about 8-9 per player on hard). All 22 effects appear, but shot PUs are rare (`perfectShot` 1-4, `curlShot` 0-2, `powerShot` 0).
- **Tackles:** press steals 8-29, standing pokes 1-32, slides 0-1 per match. Fouls 0-9, penalties 0-2.
- **Movement:** average field-player speed 4.7-5.5 m/s. 31 % (easy) to 59 % (normal and hard) of the time above 5.5 m/s. About 28-30 % of the time sprinting. Peak 14-15.6 m/s from skill, dash and slide bursts. The bots really run, unlike the Manager engine (0.7-3 m/s per D-002).
- **Passing:** about 210-260 passes per match, 64-72 % completed. The ball is owned about 50 % of play time; the rest is loose.
- **Kickoff:** the bot taker releases the ball *during* the kickoff countdown in 30/30 kickoffs (bug B8).

### 3.5 Weaknesses compared with real football
- **No team shape:** fixed `BASE` and roles, no defensive line, no compactness, no rest-defence. Defenders never cross halfway (`support` clamps them to [−16, −3]). Marking is not assigned, so duplicates happen. Nobody positions in passing lanes, and there is no anticipation beyond `interceptPoint` (t × 0.6).
- **Only one bot presses**, and only within 3 m. There is no pressing trap and no team trigger.
- **Attack:** attackers park 8 m ahead of the ball. There are no runs in behind, no checking back, no overlaps, no third-man runs, and bots never `call`.
  - Passes always target a player (no through balls into space); a lob is used only as a lane-blocked fallback.
  - The bot shoots the moment it enters range (rng 0.3 per tick).
  - Shot selection never trades power for placement, never chips, and uses curl only through PUs.
- **Dribbling:** a straight drive with a 4 m sidestep. Skills are random rather than chosen from geometry. There is no shielding (Force only matters passively) and no change of pace.
- **Keeper:** decent shot-stopping, but cannot smother at the attacker's feet (bug B3), never guesses on penalties, and distribution is "most open teammate".
- **PU use** is greedy (speed PUs fired idly, no team coordination), and bots tackle `tackleImmune` carriers in vain.
- **Difficulty** changes only reaction time and probabilities; tactics stay the same.

---

## 4. Driving 10 bots from a Manager (formation, strategy, power-ups, subs)

### 4.1 What is hard-coded today
- `BASE` and `ROLES` (sim.js:21-22), `basePos` (l.149), and `kickoff` taker `team*5+4` (l.169).
- Bot `support()` has role-specific branches with literal clamps (`ownX === -20`, bot.js:211).
- `ArenaBrain.cfg` is global for both teams, with no tactic parameters.
- Strategy stat modifiers, synergies and team talks have no hook in `statOf`.
- `sim.stats` and ratings are per slot. Substitutes would inherit the previous player's stats.
- There is no long-term fatigue, so stamina-driven subs (`BotManager.subStamina` 32/45) would rarely fire: measured averages stay around 55-70.
- `halftime` lasts 5 s, too short for team-talk decisions.
- There is no command queue in the sim: `ManagerEngine.command`/`applyCommand` (`engine.js:129-146`) exist only in the Manager engine.

### 4.2 Proposed design (deterministic, same physics as the Arena)
1. **Sim options:** `new ArenaSim({ slots, seed, halfSeconds, halftimeSeconds, mode: "manager", teams: [{ formation, strategy, talk?, synergy? }, {…}] })`.
   - `basePos(p)` reads `this.formationPos[team][slot % 5]` and `p.role = FORMATIONS[f].roles[slot % 5]`.
   - Recommended mapping, reusing the Manager's `placeFormation` scale (`engine.js:104-113`): `x = −20 + (2 + 0.46*fp.x)*0.4`, `z = (5 + 0.5*fp.y)*0.4 − 12` for team 0, mirrored for team 1.
   - For 2-2 this gives gk (−17.7, 0), def (−14.6, ∓5), mid (−9.1, 0), att (−4.5, 0), close to the current `BASE` scale.
   - The kickoff taker should become the most advanced "att".
2. **Command queue:** `sim.command(team, cmd)` applied at the start of `step()` (as in `ManagerEngine`). Commands: `strategy`, `formation`, `powerup {slot, k}`, `sub {slot, charId, loadout, stats}`, `talk`. A match then replays exactly from `(seed, setup, [tick, cmd] log)`.
3. **Team modifiers in `statOf`:** add `this.teamMods[team]` (strategy `modifiers` + `synergyBonus` + talk `mods`). Strategy `drain` × talk `drain` multiplies the sprint and press drain in `stepMovement`. `speedMod` should scale the bot `effort` (off-ball urgency) rather than physical top speed.
4. **Per-team tactic profile in `ArenaBrain`** (`this.tactic[team]`), derived from the strategy. Suggested values:

   | Strategy (scientific name) | Behaviour knobs |
   |---|---|
   | `equilibre` (Équilibre Thermodynamique) | current behaviour; mid block; 1 presser |
   | `pressing` (Pression Osmotique) | line +4 m; 2 pressers, press trigger widened (pressRange 40 → about 10 m); `tackleEager` ×1.3; drain ×2 |
   | `counter` (Réaction en Chaîne) | deep block (line −4 m); on regain, attackers sprint immediately; pass score weights progress ×2 and accepts lobs; `shootRange` +2 |
   | `possession` (Réplication d'ADN) | only clear lanes, no lobs; distance penalty ×2 (short passes); support triangles closer (about 6-8 m); `passWait` lower; `shootRange` −2; keeper plays short; effort ×0.9 |
   | `attack` (Fission Nucléaire) | everyone +4 m; one defender stays, the other joins (lift the [−16, −3] clamp); `shootRange` +4; 2 pressers; drain ×1.3 |
   | `park_bus` (Effet Faraday) | 3 field players hold a compact line at own goal +6-9 m; the attacker is the outlet; press only within about 8 m of the block; `shootRange` −3; drain ×0.7 |

   `MATCHUP` (`engine.js:24-31`) should *emerge* rather than be faked through xG. The sim runs a full match in about 1.2 s of CPU, so a tuning harness can play about 200 matches per strategy pair in a few minutes and check the intended rock-paper-scissors.
5. **Power-ups:** set bot `puUse = 0` in Manager mode. The manager's command either fires `activatePowerUp(p, k)` immediately, or (better) **arms** it: `p.armedPu = {k, until}` and the brain fires it at the right moment (shot PU when shooting, `firewall` or `sureTackle` when engaging). `BotManager.think` (`ai.js:75-119`) reads `eng.cooldowns[pu.id]`, `eng.activePU` and `eng.ball.x` in 0..100. It needs either an adapter facade (`onPitch`, `pl`, `teams`, `keeperOf`, `phase`, `time`, `maxTime`) or a rewrite against sim fields (`p.pus[k].cd/until`).
6. **Subs:** use `setSlot`, but reset stamina to 100 and emit `SUB`. Re-key stats and minutes by `charId`. Add a slow **fatigue** variable that caps max stamina or recovery over the match, so subs matter.
7. **Events for the Manager report** (D-002 asks to recompute stats, xG and the report from events):
   - Enrich `SHOT` with `{x, z, dist, angle, pressure, keeperDist, xg}`.
   - Add per-team possession ticks, `PASS` events or keep the counters, dribbles = `SKILL` with ok, and `SUB`/`STRATEGY`/`TALK` events.
   - 2D view mapping: `X = (x + 20)*2.5`, `Y = (z + 12)*2.5`.
8. **Room loop:** run `speed` sim ticks per 33 ms interval (30/60/120 ticks/s), broadcast one snapshot per interval, and have the client interpolate on `snapshot.t`. Section 5 shows the cost is negligible. The `halftime` and talk window needs its own duration in Manager mode.
9. **"Use every skill":** replace the random skill pick (`bot.js:155-164`) with a context selector:
   - cut when the defender is square and there is space on the other side
   - roulette when back to goal or when a defender closes from the front
   - nutmeg when the defender is flat-footed (low speed) and Dribble is high
   - stepover at 2-3 m approach
   - feint when 2 defenders are near
   - wallpass when wall-side with a defender ahead
   - off-ball wallkick to shake a marker
   - more slide tackles when chasing from the side

   This is also the hook for the RPG specialisation tree ("dribble style", "signature moves"): per-player multipliers on the selector and small *sidegrades* (for example +0.05 dodge on the signature move and −0.05 on another) so the shared 612-point budget stays fair.
10. For player voices (speechSynthesis), events already carry `slot` and `team`. Bots never emit `CALL`; add bot calls when they make runs so voices are not human-only.

---

## 5. Determinism, performance, room loop

**Determinism.**
- `makeRng` is mulberry32 (`rng.js:2-16`). The sim has no `Math.random` and no `Date.now`.
- Two runs with seed 42 produced identical events and scores (`stats.mjs`).
- Caveats:
  - (a) `ArenaRoom` seeds with `randomSeed()` (`Math.random`) and human inputs depend on wall-clock arrival, so live matches are not reproducible and no input log is kept.
  - (b) Narration (`narrKey`) and `BOUNCE` consume the gameplay RNG, so cosmetic changes shift outcomes for a given seed (B13). Use a separate RNG for cosmetics.
  - (c) `Math.exp`, `atan2`, `hypot`, `tan`, `sin` and `cos` are not bit-identical across JS engines. Replays are guaranteed only on the same engine (server-authoritative is fine).

**Performance** (`perf.mjs`, 20 matches with warm JIT, hard bots):
- 0.070 ms per tick for `brain.update() + sim.step()` with 10 bots.
- 0.016 ms per tick for `snapshot()` + `JSON.stringify`, about 640 bytes per snapshot.
- A full 2×180 s match (about 14,000 ticks) takes about 1.2 s of CPU.
- At 1× (30 Hz) that is about 0.25 % of a core. At 2× or 4× it is about 0.5-1 % of a core per match. Server-side 2×/4× (or instant whole-match simulation for Career) is trivially feasible.
- In the browser solo mode (`src/net/connection.js:13-30`, lobby on the main thread), an instant simulation should run in a Worker or in chunks (about 1.2 s blocking).
- Main costs: `touchBall`, `collidePlayers` (45 pairs), repeated `statOf` loops, and array allocations in `think()` (filter, map, sort per bot per think).

**ArenaRoom loop** (`arenaRoom.js:263-310`):
- `start()` builds the sim (seed `randomSeed()`). Bots get `[own PU 0, random other]` and the default stat profile.
- `every(1000/30)` runs a fixed-step catch-up of `n = clamp(floor(elapsed/33.3), 1, 15)` ticks, with backlog capped at 2 ticks (`lastTickAt = max(now − 2dt, lastTickAt + n·dt)`).
- Each `step()`:
  1. Copy human inputs from the bit field (held bits plus accumulated edges; edges cleared).
  2. `brain.update()`
  3. `sim.step()`
  4. `trackTouches()` and `accountEvents()`: per-human credit for shots, tackles, saves, PUs, goals and assists, attributed to whoever piloted the slot at the time.
  5. Broadcast `a.snap { s, ev }` on 2 of every 3 ticks (about 20 Hz), and on every tick that has events.
- The match ends when `step()` returns false. `end()` computes ratings, the human MVP and progression.
- Pause is allowed only when solo and private (`canPause`).
- Other messages: `a.in`, `a.slot`, `a.char`, `a.loadout`, `a.switch`, `a.pause`, `a.drill` (training only, kinds `freekick`/`penalty`, `for: "against"`), `a.rematch`, `a.opts`, `a.start`, `emote`.
- Minor timing notes:
  - `n ≥ 1` plus Node truncating 33.33 ms to 33 ms makes matches run about 1 % fast.
  - In a hidden browser tab (timers throttled to about 1 Hz), the 15-tick cap halves the game speed.

---

## 6. Bugs (with evidence)

| # | Severity | Where | What and why | Evidence |
|---|---|---|---|---|
| B1 | High | sim.js:230 then 250, 687 | Gesture direction is measured against `facing` *after* `stepMovement` has turned it toward the stick. From (near) standstill, roulette and cut become stepover or nutmeg. | `gest.mjs`: speed 0 → back = stepover, side = stepover; speed 0.5 → side = stepover. Fix: capture `facing` before `stepMovement`, or run `skillMove` first. |
| B2 | Medium | sim.js:733 → 750, then 735-737 | An owned wallkick emits `SKILL` twice (the second with "dribble_reussi" narration), and `skillCd` is overwritten (`1.5−0.6q` instead of `1.2−0.4q`). Doubles narration, SFX and training objectives. | `bugs.mjs` #1: `["wallkick","wallkick"]`. Even wallkick counts in every bot match. |
| B3 | High (realism and AI) | sim.js:219, 251-253, 273-281; bot.js:250 | A keeper in his box can never win the ball from a dribbler. `tackle` becomes a lateral `dive`, which only affects loose balls (an owned ball skips `touchBall`), and keepers cannot press in the box. The bot keeper rushes, dives repeatedly and is stunned 0.9 s each time. | `bugs2.mjs` 3b: dribbler walking at the keeper kept the ball 38/40 (2 lost to a bot firewall); 78 dives started. |
| B4 | Medium | sim.js:273-281, 297-299, 352 | Carrying the ball over the goal line never scores (the owner path returns before any goal check). The glued ball can sit past the back net (x = 21.28 > 21.2). A keeper standing in his cage can catch a ball that already crossed, because `touchBall` runs before `checkGoal`. | `bugs.mjs` #4: attacker x = 20.78, ball x = 21.28, score [0,0]; after release still [0,0]. |
| B5 | Medium-low | sim.js:356-368 (`goal`), 164-173 (`kickoff`), 389-391 | `pendingShot` and `pendingPass` are not cleared on goal, kickoff or halftime. The conceding keeper keeps `tried[slot] = false` and ignores any ball faster than 9 m/s until the next reception. The `tried` check also lacks the 2.5 s window used at l.402. | `bugs2.mjs` 2b: a 20 m/s back-pass to that keeper became an own goal 20/20; control without the stale shot: caught 20/20. |
| B6 | Low-medium | sim.js:422-431 (+ 408-417) | `giveBall` takes the passer from `ball.last`. After an opponent deflection, the teammate who receives gets an `INTERCEPT` event ("tacle_reussi" narration, training "nofoul") and `passesOk` is not credited. A heavy first touch (deflect branch) also loses `passesOk`. | `bugs.mjs` #5: receiver slot 3 (team 0) got `INTERCEPT`; `passesOk` 0. Fix: use `pendingPass.from`. |
| B7 | Medium (PU contract) | sim.js:783, 828-841 | `tackleImmune` ("nobody can steal the ball from you") does not protect against `shockwave`, `freezeNearest` or `firewall`. `firewall` also ignores a keeper holding the ball. | `bugs.mjs` #6: immune carrier hit by shockwave → owner −1. |
| B8 | Low | sim.js:197, 215-237; bot.js:117-152 | Only human takers end the kickoff early. Bot takers pass or carry during the 2 s countdown while everyone else is frozen at 60 % and clamped to their half, so a forward kickoff ball can roll free with nobody allowed to chase. | `kick.mjs`: 30/30 bot kickoffs released before the countdown ended. |
| B9 | Low (design) | sim.js:43 | The `slowAura` Sang-froid −8 has no radius (applies pitch-wide) and stacks. It looks inherited from Catalyse Sociale's Manager `debuffOpponents`, but applies to every slowAura PU. | `bugs.mjs` #8: opponent 33 m away 87 → 79. |
| B10 | Cosmetic | sim.js:438-441, 871 | `holdUntil` is not cleared when the keeper releases, so snapshot flag 32 stays set about 6 s after a throw. The client does not read flag 32 today. | `bugs.mjs` #9. |
| B11 | Dead code | sim.js:124, 561, 590, 783 | `protectedUntil` is checked but never assigned. The "protection after a foul" in the l.782 comment does not exist. | grep |
| B12 | Low | sim.js:87 | Stamina recovery uses raw `char.attributs.Endurance`, so Endurance buffs and fatigue are ignored (drain uses `statOf`). | code |
| B13 | Low (determinism) | sim.js:159, 314 | Narration keys and `BOUNCE` draw from the gameplay RNG, so cosmetic changes alter seeded outcomes and seed-tuned tests. | code |
| B14 | Low (stats) | sim.js:402-414 | `SAVE` counts any keeper catch or parry within 2.5 s of an opponent shot, even off target. Outfield deflections of shots never emit `BLOCK`. A standing tackle counts 2 touches (l.566 + 433). | code |
| B15 | Low | sim.js:192-195 | The half or match end cancels a ball in flight, or a free kick taken at 179.9 s, on the very next tick. This is relevant for W-053 (golden goal / shootout). | code |
| B16 | Negligible | sim.js:287 | Curl integration uses the updated `vx` to compute `vz`. Ball posts are tested at end-of-tick z (tunnelling at high lateral speed). | code |

---

## 7. Suggestions (not bugs)
- **Shot realism:** bot shots are about 100 % on target. Lower `aimAssist` (l.444-455) for bots, or add bot aim error, so placement against power becomes a real choice. Goals per 6-minute match (5-15) are high.
- **Passing:**
  - The pass cone (up to 70°) prevents passing into space. Add a through-ball (`lob` + modifier) that targets the run.
  - Ground passes up to 21 m/s (24 with `perfectPass`) exceed the 10-16 m/s control limit of low-Dribble receivers, causing double touches (see B6).
- **Skill selection:** let a forward stick near a defender choose stepover (for example nutmeg only with sprint held, or a dedicated button) to avoid forced turnover risk. Make `feint` "ok" only when at least one defender was actually feinted.
- **Keeper:** add a "smother/claim" (keeper tackle in box: claim the ball at feet with probability based on Réflexes, foul risk if late) and a penalty guess (dive during `setpiece` when ready). Both feed W-053 shoot-outs.
- **Separation of concerns:** keep `ArenaBrain` free of sim mutations (`callUntil = 0`) and keep all randomness for cosmetics in a separate stream.
- **W-053:** implement `golden` (extra `playClock` window, `goal()` → `finish()`) and `shootout` as a dedicated phase. After each penalty, freeze play until the ball stops, a goal is scored, or about 3 s pass, then resolve. The current penalty returns to open `play` after the shot.
- **W-050:** the drill kinds `dribble`, `wall` and `defend` can reuse `startSetPiece`-style placement plus `giveBall()`. For the gesture drill, the player must already be moving because of B1 (fix B1 first).
- **W-040 (highlights):** `GOAL` has `t` (0.1 s) and snapshots have `k` (tick), which is enough for client-side windowing.
- **W-046 (new scientists):** `makePlayer` requires `getPlayer(charId)`. `PLAYERS` (content.js:27-40) dereferences `EXTRA[id].reflexes`, so every new scientist needs `EXTRA` and arena PU definitions, or module load throws.
- **Client prediction** (`arenaView.js:397-399`) passes `slows: []`. It ignores pressing auto-steer and `pressedUntil`, so pressed or slowed players will see corrections.

## 8. Test coverage gaps
The current tests cover: goal and bounce, speed by stat, PU buff/team/cooldown, tackle by stat, a full bot match, slot replacement, charge-and-release, the edge bit, feint dodge, ball call, idle-keeper auto-positioning, per-stat impact, fouls, free kick and penalty, nutmeg, wallpass, wallkick, feint, the Manager without cards, room stats, and training tracking and drills.

Missing tests:
- gesture classification at low speed (B1)
- single `SKILL` event per gesture (B2)
- keeper versus dribbler (B3)
- goal by carrying the ball (B4)
- state reset on kickoff (B5)
- deflected pass bookkeeping (B6)
- PU interactions (immune versus firewall, shockwave, freeze) (B7)
- snapshot schema
- seeded determinism (same seed → same events)
- bot use of each skill and PU type
- kickoff rules for bot takers
- set-piece timeout for a human taker
- half-end with the ball in flight
