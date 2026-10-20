# 3D rendering subsystem map: Pro Scientific Soccer (branch `sprint-8`)

Scope: `src/three/**` (rendering side), `src/ui/reducedFx.js`, `.method/records/D-001.html`. I read every listed file in full. I also read the parts of `shared/action/sim.js` (snapshot format, action durations, dive and skills), `shared/rooms/arenaRoom.js` (tick and broadcast rate) and the consumers (`src/pages/arena/ArenaGame.jsx`, `src/pages/manager/MatchView.jsx`, `src/pages/LookEditor.jsx`) that the renderer depends on. No project file was modified.

Stack: `three@^0.186.1`, plain ES modules, no glTF assets. Every mesh and texture is generated procedurally: canvas textures, merged BufferGeometries, `onBeforeCompile` shader patches.

| File | Lines | Role |
|---|---|---|
| `src/three/arenaView.js` | 462 | View orchestrator: renderer, snapshot buffer and interpolation, local prediction, event → FX/SFX, input → server, frame loop, public API |
| `src/three/cameraRig.js` | 169 | Player cameras (near/far/broadcast), spectator cameras (auto director/tv/tactical/goal/ball/player/free), replay and celebration shots |
| `src/three/render/pipeline.js` | 406 | Post chain: RenderPass/MSAA → GTAO → UnrealBloom → FinalPass (ACES, sRGB, grade) → SMAA |
| `src/three/render/quality.js` | 156 | Quality levels, adaptive manager, GPU detection |
| `src/three/render/perfOverlay.js` | 80 | F3 overlay (fps, ms graph, calls, tris, level) |
| `src/three/visual/stadium.js` | 1168 | Pitch, glass cage, goals and nets, stands, crowd, flashes, towers and beams, jumbotron, sky, lights |
| `src/three/visual/effects.js` | 665 | Pooled particles, sparks, confetti, streamers, rings, domes, dust, flashes, speed lines, fireworks |
| `src/three/visual/ball.js` | 276 | Ball (procedural truncated-icosahedron texture), spin, squash, trail, smear, shadow, halo |
| `src/three/visual/avatar.js` + `avatar/*.js` | 383 + 2,898 | Single skinned toon avatar, 33 bones, outfits, faces, hair, accessories, procedural animator |
| `src/three/puVisuals.js` | 74 | Power-up shapes (dome/field/ring/trail/ballGlow) |
| `src/three/managerAdapter.js` | 69 | Manager (100×60) snapshots → Arena snapshots (40×24 m) |
| `src/three/avatarPreview.js` | 91 | Look editor turntable (its own WebGLRenderer) |
| `src/three/controls.js`, `input.js` | 126, 113 | Bindings and input (read only where they affect rendering: yaw, pitch, zoom, pointer lock) |
| `src/ui/reducedFx.js` | 2 | `reducedFxOn(s) = s.reducedFx ?? matchMedia("(prefers-reduced-motion: reduce)")` |

## 0. Constraint to respect: D-001 (camera passes through the cage)

`.method/records/D-001.html` is accepted and owned by Guillaume. It contains these rules:

- **Keep the original camera.** Chase cameras can sit behind the goals and pass through the glass walls. The W-031 confinement inside the cage is **removed and must not come back**. Unit test: `tests/uat2-fixes.test.js:175-210`. It asserts near = 5.8 m and far = 10 m behind the player, at height `2.2 + pitch*5` or `4.2 + pitch*7`, beyond the goal line, and no shake in reduced FX.
- **Readability aids that must stay:**
  - glass fades near the camera (`stadium.js:471`: `col *= smoothstep(0.6, 3.5, length(vV))`);
  - nets fade near the camera (`stadium.js:565`: `vNear`);
  - the goal halo is attenuated near the camera (`stadium.js:1145`);
  - bloom is attenuated on steep views (`arenaView.js:340-343`);
  - the "Effets réduits" (reduced FX) setting removes shakes, full-screen flashes and speed lines (`arenaView.js:104-110`).
- **Known consequence.** Spectators close to the camera can appear in the foreground. Fading the near crowd may be revisited, but **only if the PO asks** (D-001, "Conséquences"). Any crowd proposal below that adds a near-camera fade needs PO approval.
- **Watched files** (any change requires re-checking D-001): `cameraRig.js`, `stadium.js`, `pipeline.js`, `arenaView.js`, `reducedFx.js`, `tests/uat2-fixes.test.js`, `scripts/smoke-uat2.mjs`.
- **Instrumentation the smoke scripts depend on.** `window.__ll3d = { camera, scene, renderer, pipeline, latest, camMode, mySlot, quality, looks }` (`arenaView.js:420`) is used by `scripts/smoke-browser.mjs:82-133` and `scripts/smoke-uat2.mjs:88-413`, including `pipeline.composer.passes[].strength`. Keep this API stable during refactors.

---

## 1. Render loop architecture

### 1.1 Construction (`createArenaView(container, options)`, `arenaView.js:26-111`)

Options: `{ slots, teams, mySlot, settings, onInput, onEvent, onHud, onSwitch, onMenu, interactive=true, replays, getRtt }`.

Construction order:

1. `WebGLRenderer({ antialias:false, powerPreference:"high-performance", stencil:false })` (`:29`).
2. `quality = settings.quality === "auto" ? detectInitialQuality(renderer) : normLevel(...)` (`:30-31`).
3. Scene; `PerspectiveCamera(62, 1, 0.1, 400)`; `createPipeline` (`:37`); `createPerfOverlay` (F3).
4. `createStadium(scene, {quality, homeColor, awayColor})`, `createEffects`, `createBall` (mesh and `trail` group added separately), `createSfx`, `createPuVisuals`.
5. `createQualityManager({ initial: quality, max: quality, onChange })` (`:45-48`). `onChange` updates the pipeline (level and resolution scale), stadium, effects and ball. **It does not update avatars.**
6. Pass-target ring `passRing` (`:51`) and controlled-player ring `meRing` (`:54`).
7. `createInput` (or `spectatorInput()` stub `:457-460` when `interactive:false`).
8. Avatars: `syncAvatars(slots)` → `makeAvatar(s)` (`:80-86`) → `createAvatar(player, {teamColor, teamColor2:"#10131f", isKeeper: slot%5===0, quality, appearance: s.look})`. Human players get an extra canvas sprite tag (`tagSprite`, `:60-75`).
9. `createCameraRig(camera, canvas, { interactive, mode })` (`:103`), then `applyFx(settings)` (reduced FX).

Public API (`:423-453`): `pushSnapshot(snap, events)`, `setSlots`, `setMySlot`, `setTeams`, `setMenu`, `setPaused`, `setCam`, `setFollow`, `zoomCam`, `switchTo`, `setSettings`, `toggleStats`, `unlockAudio`, `touch`, `lock`, `dispose`.

Consumers:
- `src/pages/arena/ArenaGame.jsx:44` (Arena, interactive).
- `src/pages/manager/MatchView.jsx:77-86`: Manager "Stade 3D" view, spectator mode, `replays:false`, fed through `createManagerAdapter`.
- `src/pages/LookEditor.jsx:50` uses `createAvatarPreview`.

### 1.2 Snapshot stream and data shapes

The server ticks at `TICK_HZ = 30` (`sim.js:10`). It broadcasts `{t:"a.snap", s: sim.snapshot(), ev}` on **2 ticks out of 3 (~20 Hz)**, and on every tick that carries events (`arenaRoom.js:304-305`). Snapshot spacing is therefore irregular: 33, 33, 67 ms.

`sim.snapshot()` (`sim.js:862-873`):

```
{ k: tick, t: simTime(s), ph: phase, h: half, c: clock(s), s: [score0, score1],
  sp: setPiece ? { k: "penalty"|"freekick", tm, x, z, p: takerSlot, r: remaining } : null,
  b: [x, y, z, vx, vy, vz, ownerSlot|-1],
  p: [ [x, z, vx, vz, facing, stamina, flags, charge, action, pu1Cd, diveDir/side, pu2Cd, activePuMask], ×10 ] }
```

- Player `flags` bits: `1` sprint, `2` stunned, `4` diving, `8` power-up active, `16` charging a shot, `32` hold, `64` call, `128` dash, `256` pressing, `512` feinted.
- `action` string: `"kick"` (0.35 s), `"pass"` (0.3 s), `"tackle"` (slide, 0.5 s), `"poke"` (0.3 s), `"press"` (0.25 s), skills `"cut"|"feint"|"roulette"|"stepover"|"nutmeg"|"wallpass"` (0.35 s, roulette 0.45 s), `"wallkick"` (0.4 s), `"dive"` (0.9 s). Sources: `sim.js:492, 534, 545, 591, 736, 749, 775`.
- Slots 0–4 are team 0 and 5–9 team 1. Slot % 5 == 0 is the keeper. Team 0 attacks +x (`ownGoalX`, `sim.js:151`). Teams do not switch ends at half-time.

Client buffer (`arenaView.js:114-124`): `buffer.push(snap)` and trim to the last **8 s** (needed by the goal replay). Events are handled **immediately on receipt** (`handleEvent`) and deduplicated by the key `id:type:t` in `seen` (cleared at 4,000 entries).

Interpolation (`sample()`, `:167-175`):
- Render time `rt = lastSnapT + (now − lastRecvLocal) − INTERP_DELAY` with `INTERP_DELAY = 0.1 s` (`:19`). The replay overrides it with `rtOverride`; pause freezes it in `pausedRt`.
- It looks for the bracketing pair (a, b) and computes `k = clamp((rt − a.t)/(b.t − a.t), 0, 1.2)`, which allows up to 20 % extrapolation.
- Per avatar: x and z are lerped, facing uses `lerpAngle`. Velocity is taken from `b` without interpolation. The ball's six components are lerped and the owner comes from `b`.

### 1.3 Frame loop (`frame(nowMs)`, `arenaView.js:203-358`)

1. `realDt = max(0, now − last)`; `dt = min(0.05, realDt)`. `qm.sample(realDt)` feeds adaptive quality.
2. **Replay clock** (`:211-214`). When `replay.beginAt` is reached, `replayRt = start + (now − beginAt) × 0.65`. The replay ends when `replayRt > end` or when the phase leaves `"goal"`. The pass, shoot or menu edge skips it (`:217`).
3. `S = sample(replayRt)` and `inp = input.read(dt)`. Camera intent is turned into world movement `(mx, mz)` using `input.state.yaw` (`:221-226`).
4. **Per-avatar update** (`:229-266`):
   - Position and facing come from interpolation. The **local player is predicted** (`:236-248`) unless in replay, set piece, pressing, or within 0.6 s after a skill (`predPauseUntil`, `:300`). `predictStep()` (`:390-401`) calls the shared `stepMovement(fakeP, input, fakeSim, dt)` with the same stats, loadout, auras, dash, feint and spin as the server. It then corrects toward `L + v·lag`, with `lag = min(0.35, rtt + age)`, at gain `dt·4`, and snaps if the error exceeds 3 m. The ball is glued 0.5 m ahead of the predicted player when it is owned.
   - `group.rotation.y = atan2(cos(face), sin(face))`, because avatars face local +Z.
   - **Action resolution, in priority order** (`:251-260`):
     - `idle` / `run` / `sprint` from speed > 0.4 and flag 1;
     - `press` (flag 256);
     - `pb[8]` `kick` or `pass`; `tackle`/`poke` → `"tackle"`; skills (the `SKILL_ACTIONS` set, `:22`);
     - flag 512 → `stunned`;
     - flag 16 → `charge` with `actionT = pb[7]`;
     - flag 4 → `dive`, else flag 2 → `stunned`;
     - phase `goal` on the scoring team → `celebrate`.
   - Side: `diveDir` is converted from world z to the player's local side for dives, and taken directly as the local side for skills (`:262`).
   - Then `av.setState({speed, action, actionT, diveDir, celebrateSeed}, dt)`, `av.setPowerUp(flag 8, color)` and `av.setLookAt(ballPos)`.
5. `ball.update(pos, vel, dt)`; `puVisuals.update(...)`; `ball.setGlow` (charging → gold, else the power-up glow).
6. **Input → server at 30 Hz** (`:274-309`). Payload `{mx, mz, aim, b: bits}` using `BTN.*`. Context keys: pass held = press, shoot = tackle in defence or keeper dive. Auto-switch logic sits at `:362-385`.
7. Pass-target ring: the teammate best aligned with the aim (`:311-323`). `meRing` (`:324-325`).
8. `rig.update(dt, {replay, yaw, pitch, zoom, me, ball, ballVel, owner, avatars, phase})`.
9. Name labels are hidden within 6.5 m of the camera and on your own player (`:333-336`).
10. `stadium.update(dt, nowS, ballPos, camera.position)`.
11. Adaptive bloom on steep views: `bloomScale = 1 − 0.45·smoothstep(tanDown, 1.0, 2.6)`, quantised to 0.05 (`:340-343`).
12. Speed lines when your player sprints above 6 m/s, unless reduced FX (`:345`). `effects.update(dt, camera)`.
13. Crowd excitement `ex = 0.3 + min(0.5, |ball.x|/40)` is sent to both `sfx.crowd` and `stadium.setCrowdExcitement` (`:347`).
14. `pipeline.render(dt)`; F3 overlay; FPS counter; HUD callback at **10 Hz** (`hudState()`, `:403-413`).
15. Scheduling: `requestAnimationFrame`. If the frame took more than 80 ms (software GL), it waits `setTimeout(60)` so the WebSocket queue can drain (`:356-357`).

**Event → feedback table** (`handleEvent`, `:127-164`):

| Event | Visual | Audio/haptics/camera |
|---|---|---|
| `GOAL` | `effects.goalExplosion` at (±HX, 1.1, 0). If not reduced FX: `stadium.flash(color,{side})` and `pipeline.flash(color,0.2)`. `stadium.netImpact` | `sfx.goal`, `rig.shake(0.35)`, rumble, replay scheduled (0.9 s delay), `rig.onGoal` (celebrate cam) |
| `SHOT` | `effects.kickSpark` | `sfx.kick(power)`, shake if power > 24, `rig.onShot` |
| `SAVE` | cyan ring r = 2 | `sfx.save` |
| `TACKLE` | violet burst, dust, sparks | `sfx.tackle`, rumble |
| `POWERUP` | ring and burst. `shockwave` → dome, dust, burst on hit players. `freezeNearest` → ice burst and ring. `dash` → burst and dust | `sfx.powerUp`, shake (shockwave) |
| `FIREWALL` | green ring | `sfx.tackle` |
| `POST` | kickSpark at the ball | `sfx.bounce`, shake 0.1 |
| `SKILL` | burst (22 particles for roulette, otherwise 14), dust for wall moves | `sfx.pass` |
| `FREEKICK`/`PENALTY` | gold or red ring at the spot | whistle |
| `BOUNCE`, `FOUL`, `HALFTIME`, `END`, `SECOND_HALF`, `INTERCEPT`, `CALL` | `CALL` → gold ring; others sound only | — |

### 1.4 Cameras (`cameraRig.js`)

- **Player cameras** (`PLAYER_CAMS`, `:9`):
  - `near`: 5.8 m behind, h = 2.2 + 5·pitch;
  - `far`: 10 m behind, h = 4.2 + 7·pitch;
  - `broadcast`: (0.8·bx, 17, 24).
  - Zoom scales distance by `1 + 0.6·zoom`. Smoothing speed 12.
- **Spectator cameras** (`SPEC_CAMS`, `:10`):
  - `auto`: a director that defaults to `tv`. It cuts to `goal` when |ball.x| > HX − 11 = 9 m, which is more than half of each half. Every 14 s it cuts to `ball` or `player` for variety, and to `celebrate` for 3.2 s after a goal (`:109-120`, `:161`).
  - `tv` (FOV 38), `tactical` (h 36), `goal` (behind the nearer goal, x = ±(HX + 8.5)), `ball` (chase behind ball velocity), `player` (behind the followed player or the ball owner), `free` (orbit, pan, wheel, WASD/ZQSD).
  - The wheel zooms spectator shots via `specZoom` (`:142`).
- **Replay shot** (`:132-136`): a low cinema dolly near the scoring goal, always on the +z side; it tracks the ball (FOV 50).
- Exponential smoothing; `cut` snaps. FOV is eased (`:147`). Shake is a random positional jitter (`:148`).

### 1.5 Quality tiers and adaptive quality

Levels: `["low","medium","high","ultra"]` (`quality.js:4`). Setting default: `quality:"auto", adaptiveQuality:true` (`src/store/session.jsx:12`).

**Initial detection** (`detectInitialQuality`, `quality.js:145-156`):
- software GL → low;
- mobile → medium (recent Adreno, Mali or Apple GPUs with ≥ 4 GB) else low;
- discrete GPU → high (ultra if high-end with ≥ 8 cores and 8 GB);
- integrated GPU → medium (low if ≤ 4 GB or ≤ 4 cores);
- unknown → medium; ≤ 2 GB or ≤ 2 cores → low.

**Adaptive manager** (`createQualityManager`, `:24-104`):
- It samples frame time in 0.5 s buckets.
- **Down** if the average fps over a 2 s window is below **50**: one level down. Once at `low`, the resolution scale drops through `[1, 0.85, 0.72, 0.6]`.
- **Up** if every bucket stays above **58** for `6 s × (1 + fails[target])` (maximum ×4). Upgrades never exceed the initial level (`max: quality`).
- Cooldown is 1.2 s after a change. `lock(level)` is used when `adaptiveQuality === false`.

**What each tier changes:**

| System | low | medium | high | ultra |
|---|---|---|---|---|
| Pipeline (`pipeline.js:14-31`) | direct render, no post, DPR cap 1 | composer, DPR cap 1, SMAA, bloom 0.45 at half res, grade without grain | DPR cap 1.5, full-res bloom 0.5, grain 0.028 | DPR cap 2, MSAA×4 + SMAA, GTAO at half res, chroma 0.0012 |
| Crowd (`stadium.js:15`) | 260 (low-poly) | 760 (low-poly) | 1,450 (smooth) | min(1,800, **1,764 seats**) |
| Camera flashes (`:16`) | hidden | 140 | 260 | 360 |
| Sun shadows (`:17`, `:1021`) | off | off | 2048², radius 2.5 | 3072², radius 3.5 |
| Beams / stars / team point lights / grass grain | off / off / off / off | on | on | on (beams 0.17) |
| Effects pools (`effects.js:9-14`) | p400 c80 s90 d48 st6, ×0.35 | p1000 …, ×0.6 | p1800 …, ×1 | p2400 …, ×1.2 |
| Ball (`ball.js:92-97`) | Standard, 18 segments, no normal map | Standard + normal map, 32 segments | Physical + clearcoat, casts shadow | same as high |
| Avatars (`avatar.js:118`, `kit.js:6`) | DETAIL 0.5, no outline, blob marker | DETAIL 0.75, outline, blob marker | DETAIL 1, outline, casts shadow, ring marker without blob | "ultra" is treated as high (`util.js:9`) |

### 1.6 Draw-call and triangle budget

There is **no enforced budget**. The only reference is the D-001 evidence (SwiftShader, 886×620): **low 76 calls/frame, medium and high 115 calls/frame**. The F3 overlay shows calls and triangles live: `renderer.info.autoReset = false` makes the counters accumulate over every pass (`pipeline.js:231-232`).

Estimated breakdown at high (my count from the code):

- **Stadium ≈ 35 calls**:
  - pitch, apron, glass, mullions (instanced);
  - per goal × 2: posts, frame, net, glow panel, floor, team strips (12 total);
  - stands, LED, crowd (1 instanced call), flashes, towers, lamps, beams;
  - 4 halo sprites;
  - jumbotron: box, front, side, neon, cables (5);
  - neon strips, sky, stars.
- **Avatars ≈ 5 calls each, so 50**: skinned body, skinned outline, skinned decal, label sprite, ground marker. Your own player adds the highlight ring and chevron. Lenses add 0–2 each, the power-up aura adds about 4, stun stars add 1.
- **Ball 3–5**: mesh, halo, shadow, plus smear and ribbon when fast. `passRing` and `meRing`: 1–2.
- **Effects: 4 calls always submitted even when idle** (Points, LineSegments, confetti `InstancedMesh` with 360 zero-scaled instances at high, dust Points). Rings, domes and flashes only draw while visible.
- **Shadow pass (high/ultra) ≈ 13**: 10 avatar bodies, 2 post meshes, the ball.
- **Post (medium/high) ≈ 17 full-screen draws**: bloom high-pass, 5 mips × 2 blurs, composite and copy, FinalPass, SMAA 3 passes.

Triangles: the crowd dominates at high and ultra. Computed with three r186 using the geometries at `stadium.js:702-715`:
- low-poly spectator: 72 triangles;
- smooth spectator: 183 triangles;
- totals: low **18.7k**, medium **54.7k**, high **265k**, ultra **323k**.

Per-avatar vertex counts are available through `avatar.stats` (`avatar.js:381`).

### 1.7 Manager consumer side (`managerAdapter.js`)

- Mapping `toX = (x − 50)·0.4`, `toZ = (y − 30)·0.4`. Slots come from `teams.home/away.lineup[0..4]`; looks and loadouts come from `setup`.
- Velocity is the finite difference over the **nominal** `dt = 0.1/speed` passed by `MatchView.jsx:95`, not a measured interval.
- `flags` = sprint if speed > 5.5 | power-up | dive gesture.
- `action` is inferred from ball state changes (pass/shot start → `"pass"`/`"kick"` for 0.4 s) and from events (`TACKLE`/`INTERCEPT` → `"tackle"` for 0.55 s, `SAVE` → dive for 0.7 s).
- Ball: `[bx, shot ? 0.6 : 0.11, bz, vx, 0, vz, owner]`.
- Events are remapped: GOAL, SAVE, TACKLE, INTERCEPT→TACKLE, POWERUP, FOUL, POST, HALFTIME, END, SECOND_HALF, MISS→SHOT, plus a synthetic SHOT.

**Implication for the mission.** Once Manager matches run on `ArenaSim`, this adapter becomes obsolete. MatchView should push real `a.snap`-shaped snapshots and events into `createArenaView({interactive:false})`, which already supports spectators (`spectatorInput`, director, `setFollow`). That brings every animation (skills, press, charge, poke) and the replay to Manager matches, which are disabled today with `replays:false`.

Remaining gaps:
- Substitutions currently rebuild the avatar instantly (`syncAvatars` → `makeAvatar`, `arenaView.js:91`), which can hitch on the first build of a new look.
- There is no bench or dugout geometry.
- Tactics, formation and strategy have no in-world representation.

---

## 2. Stadium and crowd (`stadium.js`)

Hard-coded dimensions (`:9-12`): `HL=20, HW=12, GOAL_HW=2.5, GOAL_H=2.2, GOAL_D=1.2, WALL_H=4`, 7 rows of stands (`ROW_D 0.9, ROW_RISE 0.5`). These duplicate `FIELD` from `sim.js:12` instead of importing it. HDR intensities above 1 (strips 2.3, team 1.7, lamp 4.2, LED 1.55, screen 1.25, lines 0.6) feed the bloom.

### 2.1 Pitch (`:347-425`)

- One plane 40×24 with `MeshStandardMaterial`, patched by `onBeforeCompile` (cache key `"labPitch2"`).
- `labGrass()`:
  - 4 m mowing stripes along x with view-dependent contrast;
  - a faint checker along z;
  - low-frequency colour noise and fine grain that fades with `fwidth` (only when `uDetail`, medium and up);
  - darkening at the foot of the walls.
- Markings are a canvas texture (2048×1229, or 1024 at low) with an emissive glow map: cyan halo and white core, plus an "atomic" emblem in the centre circle (`drawMarkings`, `:33-78`).
- `labHolo()` adds an emissive hexagonal grid, a scan line sweeping every 11 s and a goal pulse ring (`uPulse`).
- Missing: normal or specular response (roughness 0.86, so no sheen), wear, divots, grass blades.
- Apron: 80×64 tiled metallic violet grid (`:428-435`).

### 2.2 Glass cage (`:438-512`)

- The 4 walls plus the panels above the goal mouths are merged into one mesh, using a `ShaderMaterial` with additive blending and DoubleSide.
- The shader combines: a hexagonal canvas texture, Fresnel shading on the upper part, a slow vertical band, a moving diagonal glint and a goal flash tint.
- It fades near the camera (D-001 aid).
- Neon edge bars are merged into the global `strips` mesh. 26 instanced mullions use an emissive Standard material.

### 2.3 Goals and nets (`:514-648`)

- Each goal has: posts (merged cylinders, cast shadows at high), a metal frame, a diamond-mesh net, a team-coloured additive glow panel behind the net, a floor glow, team neon strips, and a `PointLight(color, 10, 10, 2)` visible at medium and up.
- Net = 3 subdivided sheets merged together. Its vertex shader adds sway, an impact bulge (`uImp`, `uT`, `uAmp`), a travelling ripple, a distance fade and the near-camera fade `vNear` (D-001).
- `netImpact(side, pos, strength)` fires on GOAL. `trackBall()` (`:1104-1114`) also triggers it automatically when the ball touches the net faster than 1.2 m/s, so it works during replays too.

### 2.4 Stands, LED boards, towers, screen, sky

- **Stands** (`:651-686`):
  - 2 long stands of 46 m at z = ±13.4 and 2 short stands of 26 m at x = ±22.8, each 7 stepped box rows plus a back wall, all merged into one `MeshStandardMaterial` (dark #131626).
  - The corners are open; the light towers stand there.
  - Each row edge has a neon strip (violet, darker violet, magenta on top).
  - No seats, aisles, roof, VIP boxes, dugouts, corner flags, photographers or tunnel are modelled.
- **LED boards** (`ledMaterial`, `:297-329`):
  - one ribbon at the top back of each stand (1.1 m) and one pitch-side ribbon (0.6 m);
  - scrolling texture (`ledTexture`, `:135-163`) with a dot-matrix grid that fades with distance;
  - goal mode switches to a team-tinted, blinking `"BUT ! / GOAL !"` texture.
- **Branding strings to rename**: "LAB LEAGUE", "L'ARÈNE DU LABO", "SCIENTIFIC FOOTBALL 5v5" in `stadium.js:141-142` and `:197, :200`; the comment in `visual/index.js:1`.
- **Light towers** (`:855-921`):
  - 4 towers at (±26.5, ±18.5), 17 m high, with lamp panels (HDR 4.2 texture);
  - volumetric beam cones with additive noise "dust", hidden at low;
  - 4 halo sprites as fake bloom (larger at low).
- **Jumbotron** (`:924-953`): a 7×2.8×4 box at y = 13 above the centre circle, 4 LED faces showing a **static** "LAB LEAGUE" texture that switches to "BUT ! G O A L" on goals. It has neon edges, a ring and cables. It shows **no live score, clock or replay**.
- **Sky** (`:963-979`): gradient sphere (r = 220) and 900 star points.

### 2.5 Crowd in detail (`:688-809`)

**Technique.** A **single `InstancedMesh`** (one draw call) with `MeshLambertMaterial` patched by `onBeforeCompile` (cache key `"labCrowd2"`). Frustum culling is disabled.

**Seats.**
- Seat slots are generated per row every 0.56 m: 81 per row on the long stands and 45 on the short ones, 7 rows, so **1,764 slots**.
- Each slot gets a fill priority `k = row + rand·7·1.6`, and slots are sorted by it. Lower tiers fill the front rows first.
- `crowd.count` is set per tier (260/760/1,450/1,764).
- Each instance is jittered along the stand normal, faces the pitch with ±0.25 rad yaw jitter, and is scaled 0.92–1.12 (height ×0.92–1.08).

**Silhouettes.** There are two geometries, swapped at runtime by `setQuality`:
- `lo`: 7-sided cylinder body, icosahedron head, 2 box arms (72 triangles);
- `hi`: open torso cylinder, flattened shoulder hemisphere, hip cylinder, 8×6 sphere head, 2 tapered arm cylinders (183 triangles).

All spectators share these two silhouettes. No body-type variety, hair, hats, scarves, flags or seated poses.

**Colours** (`paintCrowd`, `:792-809`, seeded RNG):
- 78 % wear a team colour. The home/away split is a `tanh(x/12)` gradient: home fans sit on the −x end (behind the goal they defend), away fans on +x.
- 22 % pick from 7 neutral colours (`#e8e8f0`, `#2a2a38`, violet, gold, lime, `#555566`, magenta).
- Brightness is ×0.55–0.9.
- The `aTeam` instanced attribute is 0 (home), 1 (away) or 2 (neutral).
- In the fragment shader, the head is detected by `position.y ≥ 0.993` and gets a random skin tone (pale to dark, from `aPhase`). Legs (y < 0.43) are darkened.

**Animation**, entirely in the vertex shader:
- Idle attitudes from `rnd2`: 0–0.3 bounce, 0.3–0.5 sway, 0.5–0.65 clap (arms swing around a shoulder pivot), the rest calm.
- Excitement: `exc = clamp(uExcite + cheer)`. Arms rise (`raise`, up to 2.7 rad) and jump amplitude grows (`0.34·exc`).
- **Ola** (`uWaveT`, `uWaveA0`, `uWaveSpeed = 1.25 rad/s`): two angular fronts start from the scoring end and travel in opposite directions around the bowl. They last about 7.5 s and raise arms and bodies.
- **Per-team cheer** (`uCheer.x` home, `.y` away; neutrals get 0.4·max). It is set to 1 for the scoring side in `flash()` and decays with `exp(−0.22·t)`.
- Arm rotation does not rotate normals (minor shading inaccuracy).

**Reaction inputs:**
- `stadium.flash(color, {side})` on GOAL (skipped in reduced FX; see bug B8). It sets `excite = 1`, the per-team cheer chosen by **colour distance**, the ola, the LED and jumbotron "BUT !" message for 4.5 s, the pitch pulse, a glass flash and a `HemisphereLight` flash of intensity 2.2.
- `setCrowdExcitement(ex)` every frame, with `ex = 0.3 + min(0.5, |ball.x|/40)`. This is symmetric and **not team-aware**. It does not react to shots, saves, posts, fouls, chances or misses.

**Camera flashes** (`:812-852`): `Points` (up to 360) with a custom shader. Each point blinks with its own phase. The rate rises after a goal (`flashRate`, decaying with `exp(−0.35t)`).

### 2.6 Lighting (`:981-1009`)

| Light | Settings |
|---|---|
| Hemisphere | `#aebcff` / `#2a1830`, 0.95 |
| **Sun** (directional) | warm, 2.7, at (15, 26, 16); shadows at high and ultra; shadow camera fitted tightly to the pitch (`fitShadowCamera`), bias −0.00035, normalBias 0.025 |
| Rim | cyan, 1.25 |
| Fill | warm, 0.45 |
| Accent | magenta, 0.35 |
| Goal flash | hemisphere, 0 → 2.2 on goals |
| Goal point lights | 2 × team colour, at medium and up |

That is 6 to 8 punctual lights evaluated in every lit fragment: Standard pitch, stands, posts; Lambert crowd and confetti; Toon avatars. There is no environment map (`scene.environment` is unset), so metal and clearcoat materials (ball, posts, towers) have nothing to reflect. Renderer: `PCFShadowMap`, ACES tone mapping applied in the final pass.

---

## 3. Avatars and animation

### 3.1 Avatar build (`avatar.js`, `avatar/*.js`)

- **One `SkinnedMesh`** per avatar. All parts (body, outfit, head, face, hair, headwear, glasses, accessory) are baked from cached "shapes" into one merged geometry with vertex colours plus `aGlow` (`kit.js:100-150`). Materials:
  - `bodyMaterial(q)`: `MeshToonMaterial` with a 4-step ramp, plus a rim light of 0.3 (0 at low) and per-vertex glow (`materials.js:17-35`);
  - a second **inverted-hull outline** `SkinnedMesh` (`outlineMaterial`, back faces, width scaled by depth) on medium and up;
  - a skinned **back decal** (name and number, 256² canvas);
  - translucent lens meshes parented to the head bone;
  - a **label sprite** (512×128 canvas, `depthTest:false`, `renderOrder 20`);
  - a **ground marker** (team ring, with a blob shadow unless the avatar casts shadow maps);
  - a local-player highlight (lime ring and chevron);
  - an on-demand power-up aura (2 rings, an additive beam, 28 orbiting points);
  - on-demand stun stars.
- **Customisation:**
  - 8 outfits (`footballer`, `scientist`, `rockstar`, `medieval`, `renaissance`, `futuristic`, `quirky`, `funny`);
  - 4 builds;
  - 8 face shapes;
  - nose, eye, brow and mouth variants;
  - 22 hair styles;
  - 11 headwear types, 6 glasses, 8 accessories (`tie`, `bowtie`, `stethoscope`, `scarf`, `necklace`, `cape`, `guitar`, `ruff`);
  - keeper kit (`KEEPER.jersey #f4c20d`, gloves).
  - `setAppearance`, `setTeamColors` and `setKeeper` rebuild the merged geometry while keeping the pose.
- **Skeleton** (`skeleton.js:8-24`), 33 bones: hips → spine → chest → neck → head; legs (thigh/shin/foot ×2); arms (upperArm/forearm/hand ×2); face (eyes, pupils, brows, three mouth bones `mouthN`/`mouthS`/`mouthO` shown one at a time by scale); secondary bones (`hairBack`, `hairTail`, `capeA`, `capeB`, `coatBack`, `scarf`, `hatTip`).

### 3.2 Animator (`anim.js`, procedural, no clips)

- **State machine.** `stateOf(action)` maps run, sprint, idle and keeperReady to `"loco"`. One-shot states: `kick`, `pass`, `header`, `tackle`, `poke`, `dive`, and the skills `roulette`, `feint`, `stepover`, `nutmeg`, `wallpass`, `wallkick`, `cut`. Looping states: `charge`, `celebrate`, `stunned`, `press`.
- **One-shot timing.** Internal durations in `DUR` (`:17-19`): kick 0.55, pass 0.45, header 0.62, tackle 0.75, poke 0.45, dive 1.0, roulette 0.45, feint/stepover/wallpass 0.35, nutmeg/cut 0.3, wallkick 0.4 s. `arenaView` passes a constant `actionT = 0.5`, so `st.act.ext` stays false and `u = st.t/DUR` (`:469`). The exception is `charge`, driven by `pb[7]`.
- **Blending.** A crossfade from the frozen previous pose (`from`) to the live pose over `fadeFor(prev, next)` (`:442-449`): 0.05 s from charge to kick; 0.08 s into dive, tackle, roulette, cut, nutmeg; 0.35 s out of dive, tackle or knee slide; 0.2 s into celebrate; 0.15 s by default, with an ease curve.
- **Additive layers** applied after the blend:
  - look-at toward the ball (neck, head, chest yaw and pitch, weighted per state by `LOOK`, `:22-23`) with eye saccades;
  - blinks and expressions (`SMILE`, `OPEN`, `BROW`, `FURROW`, `SQUINT` channels);
  - **spring physics** for hair, cape, coat-tail, scarf and hat tip, driven by root velocity and acceleration, yaw rate and hip spin (`secondary()`, `:616-639`).
- **Locomotion and speed → gait** (`:471-490`, `poseMove`, `:106-131`):
  - `stride = 0.5 + 0.2·v` m and `cadence = min(3.9, v/stride)`, so `phase += dt·cadence·π`. The phase is locked to distance covered (7 m/s → 1.9 m stride) until cadence saturates at v ≈ 8.9 m/s.
  - Amplitude `0.24 + 0.095·v` (max 0.98). Forward lean `0.03 + 0.026v + 0.12·sprintW`. Knee drive and arm swing grow with run and sprint weight (`sprintW` eases from the flag-1 sprint bit, rate 6/s).
  - The idle → move blend uses `smoothstep(0.15, 1.1, v)`.
  - The pelvis is placed so the lowest foot touches the ground (`groundY`), and feet are flattened in stance.
  - The keeper blends to a ready crouch below 1.2 m/s (`keeperW`).
  - There is **no turn banking, no acceleration or deceleration pose, no strafe or backpedal set** (the sim always faces the velocity, so strafing is not needed) and **no dribble-touch layer**.
- **Celebrations:** `kneeSlide`, `jumpPump`, `robot`, `dab` (`CELEBRATIONS`, `:26`). The variant is meant to come from `variant`; see bug B3.

### 3.3 Inventory: which animations exist and whether they appear in game

| Animation | Pose function | Triggered in Arena? | Notes |
|---|---|---|---|
| idle (+ keeper ready) | `poseIdle` | yes | breathing, weight shift, glances |
| run / sprint | `poseMove` | yes | speed-locked gait |
| charge (shot wind-up) | `poseCharge` | yes (flag 16, `actionT = charge`) | |
| kick / pass | `poseKick` / `posePass` | yes (`pb[8]`) | contact happens around 0.2 s after release (B12) |
| slide tackle | `poseTackle` | yes | also wrongly used for poke (B2) |
| poke tackle | `posePoke` | **no** | dead code in Arena (B2) |
| header | `poseHeader` | **no** | the sim never emits `"header"` |
| keeper dive | `poseDive` | yes (flag 4) | cut after 0.55 s and replaced by "stunned" (B1) |
| stunned / feinted | `poseStunned` + stars | yes (flags 2 and 512) | |
| press | `posePress` (blends to run above 2.5 m/s) | yes (flag 256) | |
| skills: roulette, feint, stepover, nutmeg, wallpass, wallkick, cut | dedicated poses, side-aware for feint, stepover, cut and wallkick | yes (one "skill" button, contextual choice in `sim.js:690-736`) | visible but short (0.3–0.45 s); **the ball is not choreographed**: no sole drag or flick, the ball follows sim and prediction |
| celebrate (4 variants) | `poseCelebrate` | yes (the whole scoring team, keeper included) | no group celebration, no dejection for the losing side |

### 3.4 Look editor preview (`avatarPreview.js`)

- A separate `WebGLRenderer(antialias)`, studio lights (hemisphere, key with a 1024 shadow map, cyan and magenta rims), and a neon pedestal.
- The demo loop cycles `run`, `sprint`, `charge → kick` and `kick`.
- It renders every frame without pausing when hidden. `snapshot()` returns `toDataURL`.

---

## 4. Effects and post-processing

### 4.1 `effects.js` (all pools pre-allocated, no allocation per effect)

| Component | Description |
|---|---|
| Glow particles | `Points`, additive, per-particle size (`aSize` patch), gravity, drag, ground bounce |
| Sparks | `LineSegments` stretched along velocity, warm-white core |
| Confetti | `InstancedMesh` of Lambert quads; paper physics (orientation-dependent terminal velocity, flutter), emissive boost |
| Streamers | ribbon mesh, 14 segments, twisted (Rodrigues rotation), follows a ballistic head |
| Ground rings | 12 meshes, shared cached ring texture |
| Shock domes | 3, Fresnel additive |
| Dust | `Points`, normal blending, soft puff texture |
| Flash sprites | 8 |
| Speed lines | camera-attached radial quads, `depthTest:false`, `renderOrder 30` |
| Fireworks | delayed rocket + spark/burst gerbe |

High-level calls: `kickSpark`, `goalExplosion` (about 310 particles, 150 sparks, 3 confetti bursts of up to 340, streamers, 3 rings, 2 domes, 2 flashes, 2–6 fireworks, dust), `firework`, `ring`, `burst`, `sparks`, `dust`, `shockwave`, `confetti`, `streamers`, `flash`, `setSpeedLines`. Pool sizes are fixed at creation; `setQuality` only changes the emission scale.

### 4.2 Power-up visuals

`puVisuals.js` defines `STYLE` for 22 effects:
- `dome` (wireframe icosahedron + additive fill);
- `ring` and `field` (additive ring + disc);
- `trail` (3-particle burst every 80 ms);
- `ballGlow` (ball emissive and halo colour when owned).

They rotate and pulse. `avatar.setPowerUp` adds a separate beam-and-rings aura, so the visual language is layered (two systems).

### 4.3 Ball (`ball.js`)

- Visual radius 0.16, physical radius 0.11.
- A procedural spherical-Voronoi texture (32 faces), navy pentagons with a neon cyan border (emissive map), a normal map for the seams, `MeshPhysicalMaterial` with clearcoat at high.
- Spin: rolling without slipping on the ground (`ω = up × v / r`); spin is kept in the air.
- Squash on bounce; a soft ground shadow with height-dependent size and opacity.
- **Trail:** a crossed additive ribbon of 22 points (horizontal + vertical) that fades in from 8–14 m/s and gets an HDR boost from 14–26 m/s.
- **Smear:** a stretched translucent sphere above 6 m/s.
- Halo sprite for power-ups and charging.

### 4.4 Post-processing (`pipeline.js`)

Chain: scene (HalfFloat target) → [MSAA×4 render pass at ultra] → [GTAO at half res, ultra; transparent, additive, `noAO` objects skipped] → **UnrealBloom** (threshold 1.0, smoothWidth 0.3, NaN/firefly clamp to 32) → **FinalPass**:
- `#define`-selected tone mapping (ACES by default) and sRGB;
- split-toning (teal shadows, warm highlights);
- soft S-curve contrast and saturation;
- aspect-aware vignette;
- film grain and dithering;
- radial chromatic aberration (ultra);
- additive full-screen flash.

Then **SMAA**. Low renders directly with renderer tone mapping. Custom `ShaderMaterial`s include `<tonemapping_fragment>` and `<colorspace_fragment>` so both paths match.

Overrides: `setGrade({vignette, contrast, saturation, grain, chroma, split, bloomStrength, bloomScale, bloomThreshold, bloomRadius, exposure})`. Reduced FX sets `bloomStrength` 0.28, `chroma` 0, `grain` 0. Adaptive steep-view bloom uses `bloomScale`.

Not present: depth of field, motion blur (except the ball smear), lens dirt or flares, god rays (beams are geometry), colour LUTs, TAA, sharpening.

---

## 5. Proposals for a premium look on laptop GPUs (prioritised)

Performance targets I suggest. Iris Xe or Radeon 680M class at 1080p must hold 60 fps on **medium**; RTX laptops on **high**. Budgets: ≤ 130 calls and ≤ 450k triangles on high; ≤ 90 calls and ≤ 150k triangles on low.

### P0: groundwork the mission needs anyway

1. **Rebrand and logo.**
   - Centralise the brand strings in one module, for example `src/brand.js` with `{ name: "PRO SCIENTIFIC SOCCER", short: "PSS", tagline }`.
   - Use it in `stadium.js:141-142, 197, 200` and in `visual/index.js`.
   - Draw the **premium logo** once to a canvas, from an inline SVG or a Path2D so it stays asset-free, and reuse that canvas for: the jumbotron idle screen, LED ribbon items, the centre-circle emblem (replace the atom ellipses in `drawMarkings`, `:70-76`), and a replay wipe stinger.
2. **Fix the animation-state mapping before bots use every skill** (bugs B1, B2, B3, B12 below). Manager matches on `ArenaSim` will multiply dives, pokes and skills on screen.
3. **Fire events in render time** (bug B4). Queue `ev` with `ev.t`, fire them when the interpolated `rt` passes `ev.t`, and take positions from the interpolated sample. This also lets the replay re-fire effects: kick sparks, net ripple and SFX during slow motion.
4. **Make tier changes hitch-free** (bugs B5 and B6). Keep `sun.castShadow` and point-light visibility constant across tiers, so the number of lights and shadows in every program never changes. Change shadow `mapSize` or `autoUpdate` instead, and dim the point lights to intensity 0 instead of hiding them. Pre-warm the lower tier's composer chain with `renderer.compileAsync` at load. Give avatars `setQuality` (outline on or off, blob marker on or off).
5. **Measure adaptive quality in frame time.** Use the CPU+GPU work time per frame (already measured as `frameStart`, `arenaView.js:205`; add `EXT_disjoint_timer_query_webgl2` where available) instead of absolute fps (bug B10).

### P1: crowd (largest visual gain per millisecond)

Every item stays inside the single instanced draw call unless noted.

- **Silhouette variety.** Merge 4–6 body variants into one geometry atlas (slim, stocky, long hair, cap or beanie, hood, child) with a per-vertex `aPart` id. Add a per-instance `aVariant` attribute; the vertex shader collapses non-selected parts to zero scale. Cost: about 1.3× vertices, same draw call. Add per-instance `aCols` (vec4: shirt hue index, skin, hair, accessory) instead of a single `instanceColor`, giving shirt and shorts or scarf two-tone colours.
- **Scarves and "scarf aloft"** as a geometry part on the neck. Add a new pose `uScarf` per team: both arms up holding the scarf stretched, swaying. Trigger it at kickoff and after goals at the scoring end.
- **Flags:** a second `InstancedMesh` of flag quads (about 80 at medium, 160 at high; +1 call), anchored to front-row spectator slots. A cloth wave runs in the vertex shader (`sin(u·k − t·ω)·u`), with ω rising with excitement. A canvas atlas holds 6 designs per team (stripes, crest, "Σ", "⚛", team initials).
- **Card tifo at zero extra draw calls.** Each spectator holds a card quad (geometry part hidden unless `uTifo > 0`). Its colour is sampled from a tifo canvas (team crest, logo, "PSS") using the seat's `(u, v)` within its stand, stored per instance. Raise it for 3 s at kickoff and after goals in the home end. This is the strongest single "premium broadcast" cue.
- **Event-driven reactions with per-team uniforms.** Extend `uCheer` with `uAnticip` (lean forward, stand), `uDismay` (hands on head, sit) and `uBoo` (fists, arms crossed) per team. Feed them from `handleEvent`:
  - `SHOT` in the final third → anticipation for the attackers' end;
  - `SAVE`/`POST`/miss → dismay for the attackers and applause for the defenders;
  - `GOAL` → cheer for the scorers and dismay (sit down) for the conceders;
  - `FOUL`/`PENALTY` → boos.
  
  Make the excitement team-aware: the ball approaching team A's attacking goal raises A's fans' anticipation. Today it is `|ball.x|/40` (`arenaView.js:347`).
- **Spontaneous ola** after 60–120 s of low excitement: the system already exists (`uWaveT`).
- **LOD with impostors** to allow 3–6k fans. Keep meshes for rows 0–3. Render rows 4–6 and an added upper tier as camera-facing billboards using an atlas pre-rendered at load (render the crowd mesh in 8 poses × 4 variants to a 1024² render target once). Cost: +1 call, about 2 triangles per fan.
- **Seats and dressing:** an instanced seat mesh (1 call) so empty seats read as a stadium, stair aisles via texture on the stand boxes, and darker back rows (per-instance AO).
- **D-001 note.** Fading or dithering spectators within about 2 m of the camera when it is behind a goal would improve readability. It requires **PO approval** (D-001 "Conséquences"). Keep it off by default and propose it separately.

### P1: stadium dressing and lighting

- **Live jumbotron.** A canvas texture redrawn at 2–4 Hz showing score, clock, scorer card, "REPLAY", the logo and RPG level-up toasts. Optionally, on high and ultra, a 256×144 render target from a second camera rendered every other frame during replays.
- **Roof canopy with an under-roof LED ring and truss** (merged, 1–2 calls). Optionally move the floodlights to the roof edge (many small emissive lamps in one merged mesh) and keep the towers as landmarks.
- **Pitch-side life** (all instanced or merged):
  - 4 corner flags with cloth shader;
  - dugouts with benches and the **Manager subs as low-detail avatars or impostors**, which shows substitutions;
  - technical area with the manager avatar;
  - photographers behind goals (simple figures with the existing flash points);
  - TV camera rigs on rails;
  - a mascot.
- **Glass impact ripples.** Add a uniform array of the last 4 wall impacts (from `BOUNCE` events with position) to the glass shader: a hex ripple and flash at the hit point. Nearly free.
- **Environment lighting.** Generate a PMREM environment once from a tiny procedural scene: the stadium's emissive strips, lamps and sky. Set `scene.environment` with an intensity of about 0.4 so the ball clearcoat, posts and tower metal get reflections. Then drop `fill` and `accent` (and possibly `rim`) from the per-fragment light list.
- **Floodlight glare.** Lens-flare sprites with a depth-test occlusion check: the 4 halos already exist, so extend them. An anamorphic streak on ultra.
- **Variants:** time of day and weather presets (night final, dusk), selected per competition (Career finals), through fog colour, hemisphere colours and grade.

### P1: grass

Implement in `pitchMat.onBeforeCompile`:
- an anisotropic sheen lobe aligned with the mowing direction, so stripes flip brightness with view angle like real turf (replacing today's simple `k` contrast);
- a noise-derived normal perturbation and micro-AO near the painted lines;
- a 256² **wear mask** (goal mouths, centre circle);
- a **dynamic scar canvas** (512²) where `TACKLE`, dive and skid events draw dark stamps that fade slowly.

Optional on ultra: 4–8 grass "shells" limited to a radius around the camera focus. Expensive; benchmark it.

### P1: ball trail and shots

- Replace the crossed ribbon with a **camera-facing tapered strip** with a UV gradient and scrolling noise (one quad strip, same cost).
- Colour-code by shot type: curl → gold spiral (`curlShot` uses `pendingShot.curl`); power shot or charge ≥ 0.9 → red-orange "comet" with sparks; perfect pass → cyan.
- A short shock ring at contact for hard shots; turf spray particles on low drives.
- In replays, double the trail length and turn on the smear.

### P1: replays (also W-040)

- **Multi-angle sequence:** a behind-goal low shot (existing), then a side tracking shot, then a scorer close-up, with logo wipe transitions. The wipe can live in `FinalPass` as a mask uniform, or as a DOM overlay.
- **Depth of field** (BokehPass, high and ultra only) during replays and celebrations.
- Re-fire queued events in replay time (see P0-3).
- W-040 needs per-goal clips kept beyond the 8 s buffer (`arenaView.js:121`). Copy `[t − 4, t + 1]` windows into a capped list (8 goals) in a new pure module, `src/three/highlights.js`.

### P1: animation polish

- **Visual yaw smoothing and turn animation.** Facing snaps on the server (`sim.js:82, 645`) and is only interpolated across one snapshot. Damp the root yaw at about 14 rad/s max and add a hip, spine and head "lead" in the turn direction.
- **Banking and acceleration.** Hips and spine roll ∝ `yawRate·speed`; forward lean ∝ `accF`. A plant or brake pose when `accF < −15`. Both values are already computed in `motion()` (`anim.js:533-555`) but only used by the springs.
- **Sprint set:** stronger lean, higher knee drive. Raise the cadence cap from 3.9 to about 4.6 and lengthen the stride formula above 7 m/s to avoid foot slide at boosted speeds (boost ×1.18, speed power-ups ×1.1, sprint ×1.35 can exceed 8.9 m/s).
- **Dribble layer** while owning the ball: every second or third step, a small ankle flick on the touching foot, phase-locked to `st.phase`, plus a head pitch down. Optionally a visual-only ball offset that pulses forward in sync and converges to the sim position, so the touch reads.
- **Skill moves with ball choreography.** During a skill window (0.3–0.45 s), override the rendered ball position along a procedural path tied to the foot bone: the sole drag circling for the roulette, a lateral drag for the cut, a ball between the legs for the nutmeg. Blend back to the sim position at the end. Add the new "special dribbles" as new states with matching sim actions: elastico, rainbow flick (ball over the head), drag-back or La Croqueta, Cruyff turn, heel flick. Lengthen the moves to 0.45–0.6 s visually with an anticipation phase.
- **Contact sync:** start kick and pass one-shots at the contact frame (`u ≈ 0.25`) when there is no wind-up (bug B12), or have the sim emit a 120–150 ms wind-up flag before release.
- **Keeper:** catch and hold (flag 32 is unused visually), throw, roll and punt, side-step shuffle, dive landing plus get-up (fixing B1).
- **Contact:** poke animation (fixing B2), shoulder barge, hurdling a slide tackle, trip or fall plus get-up (today a beaten defender gets "stunned" stars).
- **Celebrations as RPG cosmetics.** A deterministic variant per scorer from the profile or loadout (fixing B3 makes it network-consistent). Add group celebrations (teammates run to the scorer, pile-on, corner-flag pose) and **dejection** poses for the conceding team. The keeper should not knee-slide in his own box.
- **Stoppage idles:** hands on hips, wall-protection pose on free kicks (`sim.js:629` places wall players), kickoff line-up.
- **Lip-sync for the planned `speechSynthesis` voices.** Drive the `mouthO` and `mouthS` bone scales from `SpeechSynthesisUtterance` `onboundary` events, with a 120 ms open pulse per word. The mouth bones and `apply()` already support it (`anim.js:660-665`).

### P2: effects and post (budget-aware)

- Lens dirt texture in `FinalPass` (one texture fetch). LUT-based grading per stadium mood. A short live goal slow-motion (0.4 s at 0.4×, respecting reduced FX).
- GPU-driven particles. Move the per-frame CPU loops over 1,800–2,400 particles into a vertex shader (spawn time and velocity attributes). Hide idle effect meshes (bug B15).
- Soft particles (depth fade) for dust and smoke so they do not clip into the pitch.
- Unify player markers: today your own player has `meRing` (arenaView), the lime `hlRing`, the chevron and the team marker ring, which is cluttered. W-045 (colour-blind patterns: solid versus dashed rings) should be implemented on that unified marker.

---

## 6. Bugs (with evidence)

Severity: **H** = visibly wrong in normal play, **M** = visible in specific cases or performance, **L** = cosmetic or edge case.

**B1 (H). Keeper dives end in a "dizzy stars" stun and never land.**
- The sim sets `diveUntil = t + 0.55` but `stunUntil = t + 0.9` (`sim.js:774-775`).
- `arenaView.js:259` resolves `if (flags & 4) "dive"; else if (flags & 2) "stunned"`, so after 0.55 s the state switches to `stunned`. The stars are built and shown when `anim.state === "stunned"` (`avatar.js:307-311`).
- The dive pose is cut at `u = 0.55`, before its landing phase (`anim.js:236`: `land = smoothstep(0.55, 0.85, u)`). Every dive therefore ends with 0.35 s of wobbling and spinning stars.
- `pb[8] === "dive"` lasts 0.9 s but is ignored.
- Fix: treat `pb[8] === "dive"` (or flag 4) as the dive for the full action duration, before testing flag 2.

**B2 (H). Poke tackles play the full slide-tackle animation.**
- `arenaView.js:255` maps both `"tackle"` and `"poke"` to `"tackle"`. The sim emits `"poke"` for standing tackles (`sim.js:545`, 0.3 s).
- `posePoke` (`anim.js:219-232`) and `DUR.poke` are never used in the Arena.
- Result: a standing poke drops the hips toward the ground (`PY → −0.66`, `anim.js:214`) while the player keeps running.

**B3 (M). Celebration seed is ignored.**
- `arenaView.js:263` passes `celebrateSeed: lastGoalId` and `avatarPreview.js:63` passes `celebrateSeed: 1`.
- `anim.update` only reads `variant` (`anim.js:451, 462`), so the variant is random: `(celebN++ + random(3)) % 4`.
- Each client shows different celebrations for the same goal, and celebrations cannot become deterministic RPG cosmetics.
- Fix: rename the field to `variant`, or read `celebrateSeed`.

**B4 (M). Event FX and SFX fire about 100–170 ms early, up to about 1 m ahead of the rendered player.**
- `pushSnapshot` calls `handleEvent` on receipt (`arenaView.js:123`). Rendering lags by `INTERP_DELAY = 0.1 s` plus up to one snapshot interval (`:170`).
- Effect positions use `latest.p` (`posOf`, `:126`) rather than the interpolated sample. At 6–8 m/s the kick spark or tackle burst appears 0.6–1.3 m ahead of the avatar, and `sfx.kick` plays before the visible kick.
- The local player is predicted, so the problem mostly affects other players and spectator or Manager views.

**B5 (M). Adaptive downgrade leaves avatars without contact shadows; avatars never follow quality.**
- Avatars created at high or ultra use `shadows = q === "high"` (`avatar.js:118`) and a ring marker **without** the blob (`markerTex(!shadows)`, `:225`).
- When `qm` steps down to medium or low, `stadium.setQuality` turns `sun.castShadow` off (`stadium.js:1021`). `onChange` (`arenaView.js:45-47`) never updates avatars, so players float with no ground shadow.
- Avatars rebuilt later (`makeAvatar`, `:82`) still use the initial `quality` constant, not `qm.level`, so their outline and detail cost is never reduced.

**B6 (M). Tier changes trigger full shader recompilation (hitches mid-match).**
- Toggling `sun.castShadow` (`stadium.js:1021`, high↔medium) and point-light `.visible` (`:1035`, medium↔low) changes the shadow and point-light counts in every lit program. All Standard, Lambert and Toon materials (pitch, stands, crowd, avatars, confetti, ball) recompile.
- Separately, `pipeline.setQuality` rebuilds the composer (`pipeline.js:369-376`).
- On integrated GPUs with ANGLE/D3D this is typically a visible freeze when the adaptive manager reacts, precisely when the machine is already struggling.

**B7 (L). Camera flashes pop in empty seats.**
- Flash positions are drawn from all `CROWD_MAX` (1,764) slots (`stadium.js:815-818`), but only `crowd.count` spectators are drawn (`:1017`).
- About 57 % of flashes at medium (760 fans) and about 18 % at high (1,450) appear over empty back rows.
- Fix: sample from `slots.slice(0, CROWD[q])`, or reorder flash indices by fill priority and `setDrawRange`.

**B8 (M). Reduced FX removes every crowd and stadium goal reaction.**
- `arenaView.js:135` wraps `stadium.flash(...)` in `if (!reducedFx)`.
- `stadium.flash` (`stadium.js:1063-1083`) bundles the scene-wide light flash (the part that should go) with the crowd cheer, ola, LED and jumbotron "BUT !" and the pitch pulse.
- D-001 defines reduced FX as no shakes, no full-screen flashes, no speed lines. With reduced FX, or `prefers-reduced-motion` (`reducedFx.js:2`), the stadium does not acknowledge goals at all.
- Fix: split the light flash from the celebration.

**B9 (L). The cheering end is chosen by colour distance.**
- `stadium.js:1070-1074` compares the goal colour to home and away colours with a threshold of 0.06.
- If both clubs pick identical or similar colours (possible in Manager, see W-045), the wrong supporters cheer, or both get 0.6.
- Fix: pass the team index explicitly, as `arenaView` already knows `ev.team`.

**B10 (M, design flaw). Adaptive quality uses absolute fps thresholds.**
- `downFps = 50`, `upFps = 58` (`quality.js:25, 72-76`).
- On laptops where rAF is capped at 30 Hz (battery saver or efficiency modes, some 30 Hz or 50 Hz displays), `fpsAvg < 50` forever. The manager walks down to `low` at 0.6 resolution scale even with an idle GPU.

**B11 (L). The clamped `dt` distorts velocity-based visuals below 20 fps.**
- `dt = min(0.05, realDt)` (`arenaView.js:208`) is used by `ball.update` to estimate velocity from position deltas (`ball.js:163`).
- Below 20 fps the speed is overestimated: spurious trail and smear, too much spin.
- `anim.update` advances the gait phase with the clamped `dt` while positions advance in real time, so feet slide. Use `realDt` (capped at about 0.25) for these estimates.

**B12 (L/M). The ball leaves before the foot hits it.**
- The release happens at the start of the action, but `poseKick` reaches contact at `u ≈ 0.1–0.36` of 0.55 s (`anim.js:150`). `posePass` reaches it at `u ≈ 0.3–0.55` of 0.45 s (`:172`).
- Passes and uncharged kicks show the ball already gone 50–200 ms before the strike.

**B13 (L, Manager adapter, obsolete after migration). The ball "pops" during shots.**
- `managerAdapter.js:54`: `y = shot ? 0.6 : 0.11` with `vy = 0`. The ball jumps 0.5 m at shot start and drops at shot end, with no arc.
- Velocities use a nominal `dt` (`MatchView.jsx:95`: `0.1/speed`), so gait and ball speed jitter with network timing.

**B14 (L). The penalty spot is painted in the wrong place.**
- `drawMarkings` draws the spots at `x = ±(HL − 6)` = 14 m, on the penalty-area line (`stadium.js:56`), with the arc centred there too (`:45-47`).
- The sim places penalties at `PEN_D = 5.2` m from the goal line, x = ±14.8 (`sim.js:15, 611`).
- The ball sits 0.8 m off the painted spot. This becomes prominent with W-053 shootouts.
- Import `FIELD` and `PEN_D` instead of the hard-coded `HL/HW` (`stadium.js:9-10`).

**B15 (L, performance). Idle effect meshes are always submitted.**
- Glow `Points`, spark `LineSegments`, confetti `InstancedMesh` (360 zero-scaled instances at high) and dust `Points` are never hidden when empty (`effects.js:61-64, 102-104, 141-150, 299-301`).
- Cost: about 4 draw calls and vertex work every frame. Toggle `visible` from `pAlive`, `sAny`, `cAny` and `dAny`.

**B16 (L). `window.__ll3d` is never cleared on `dispose()`.**
- `arenaView.js:420` sets it; `:448-452` never deletes it, so the disposed scene graph stays reachable until the next view overwrites it.
- Clear it only if `window.__ll3d.scene === scene`, keeping the smoke-test API intact.

### Not bugs, but worth noting

- The `auto` director's "near goal" test `|x| > HX − 11` covers 55 % of the pitch, so the director spends long periods on the goal camera (`cameraRig.js:113`).
- The replay camera is always on the +z side (`cameraRig.js:135`).
- Name labels use `depthTest:false` and show through the walls for all 10 players. The 6.5 m hide rule helps, but broadcast views stay busy.
- `avatarPreview` renders continuously, even off-screen, and creates a second WebGL context.
- `predictStep` allocates objects every frame (`withStats`, arrays, `fakeP`, `fakeSim`), which causes minor GC churn.
- Crowd arm rotation does not rotate normals (`stadium.js:750-755`).
