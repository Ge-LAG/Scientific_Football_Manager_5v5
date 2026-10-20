# Audio integration for wave 2 (audio lot, stage 4 retry, 2026-10-20; updated at stage 6 — see §7 merge, §8 held samples)

Audience: the **integ** lot (wave 2, I1/I2). Base: `lot/audio` merged into `sprint-8` together with `lot/render` and
`lot/engine`. Line numbers are given for three versions; **anchor on the quoted code**, numbers drift:
`S8` = `sprint-8` at 6325b4c (controls + brand merged), `R` = `lot/render` 08ea5de (W-057, events replayed at render
time), `E` = `lot/engine` 8e4bf59 (W-055 Manager on the Arena engine).

## 0. Hard constraint: nothing audio in the first download

`MatchView.jsx` is in the **initial bundle** (`App.jsx:17` imports `ManagerRoomPage.jsx`, which imports `MatchView`
statically, `ManagerRoomPage.jsx:9`), and so is `ReportView.jsx`. The audio stack (engine, voice channel) must stay
in on-demand chunks (`scripts/smoke-audio.mjs` step "bundle" fails otherwise).

- **May be imported statically anywhere** (light modules, they reach the stack through `src/audio/loader.js`):
  `matchAudio.js` (`createMatchAudio`), `useCommentary.js` (`useMatchCommentary`), `Subtitles.jsx`, `lazy.js`,
  `loader.js`, `settings.js`. Checked: an entry importing exactly these three builds to 100.8 KB with no engine /
  voice channel; the old static-import versions put both into it (183.8 KB)
  (`scratchpad/evidence/audio/s4-retry/lazy-entry-check.txt`).
- **Never import statically from `MatchView.jsx` / `ReportView.jsx`**: `engine.js`, `commentator.js`,
  `useAudio.js`, `voices.js`. Lazy pages (`ArenaGame.jsx`, `arenaView.js`, Settings card) may.
- Before the stack is loaded, `createMatchAudio` and `useMatchCommentary` return the same API and keep the last
  frame, the last HUD state, menu/replay flags, the unlock request and the recent events (sound: 32 events,
  max 1.5 s old; commentary: 16 events), then replay them once. In practice the session loads the stack right
  after the first paint, so a match normally starts with it loaded.

## 1. What exists (do not re-implement)

| Module | Role | Instance owner |
|---|---|---|
| `engine.js` `getAudioEngine()` | the ONE `AudioContext`, buses, mute (M key), hidden-tab suspend, CC0 bank, crowd director, music | app singleton (session) |
| `matchAudio.js` `createMatchAudio(o)` | **one per match**: sim events + snapshots → sounds, whistles, crowd, listener pose, replay "TV" filter | `arenaView` (Arena) or `MatchView` (Manager) |
| `useCommentary.js` `useMatchCommentary(o)` | commentary queue (W-041) + player barks (W-059) + subtitle state + bubble callback | the React page (`ArenaGame` already; `MatchView` in wave 2) |
| `Subtitles.jsx` `<Subtitles sub label concealed placement>` | `aria-live` subtitles; `placement="pitch"` for the Manager pitch frame | the React page |
| `sfx.js` `createSfx()` | wave-1 façade; delete it once both call sites are migrated, with the re-export in `src/three/visual/index.js:6` (B11) and `NOOP_NAMES` | — |

Settings, volumes, mute and voices are already pushed by the session (`useAudioSettingsSync`, `session.jsx`).
**Never** call `setVolume`, `applySettings` or `new AudioContext` from a view.

### `createMatchAudio` API

```js
const audio = createMatchAudio({ teamOf: slot => 0 | 1, cueDelayMs });  // teamOf default: slot < 5 ? 0 : 1
audio.event(ev)        // every raw sim event (shared/action/sim.js shape). De-duplicated by `id:type`: the same
                       // event fed twice (2D + 3D path, raw + retimed copy) plays ONCE (B1).
audio.frame(snap, { listener })   // every new snapshot (sim.snapshot(): k, ph, sp, b, p). Same `k` again is ignored;
                       // `k` going back = new sim (rematch) → de-dup reset. listener = { x, z, fx, fz } (camera ground
                       // position + look direction) or { x, z, yaw }; omit it in 2D (TV listener).
audio.setMenu(bool)    // muffle 900 Hz / -6 dB — Manager pause only (the Arena muffle is owned by ArenaGame, see §2)
audio.setReplay(bool)  // "TV" filter 3.2 kHz / -3 dB on sfx + crowd while a replay is shown (the menu wins)
audio.replayEvent(ev)  // during a replay: re-plays ONLY ball sounds (kick, pass, trap, bounce, glass, post, net, save,
                       // tackle, skill, powerUp); no horn, whistle or crowd, no de-dup
audio.unlock()         // from a user gesture (idempotent, allocates nothing once running)
audio.end()            // crowd.end() without a whistle (normally the END event does it)
audio.dispose()        // view destroyed: crowd released (silence if no other match), M key detached, muffle / TV
                       // filter removed, pending timers cleared. Does NOT close the context.
audio.debug()          // { events, dup, plays, reacts, whistles[], derived, cancelled, held, phase, … } for smokes
```

`cueDelayMs` = the view's interpolation delay when events are played at **render** time while `frame()` gets the
**newest** snapshot (the `R` timeline): touch sounds derived from snapshots (pass, first touch) are held that long
and **cancelled** if a strike event (shot, tackle, interception…) arrives meanwhile — otherwise every shot is
preceded by a parasitic "pass" and every tackle by a "trap" (the owner changes in the snapshot before the event
is due). Use `INTERP_DELAY * 1000` = 100 in the Arena, 150 for the Manager (`interpDelay: 0.15`, `E` MatchView:91).
Use 0 only when events and snapshots are fed at the same moment.

It also: whistles the kickoff on every `kickoff → play` phase change (B2: start, second half, after goals);
derives pass / first-touch / ground-bounce sounds from consecutive snapshots (no PASS event exists); drives the
crowd tension from the distance to the attacked goal, ball speed, a charging carrier and set pieces (penalty =
stadium hush); ends the crowd on `END`; plays a long penalty whistle 0.9 s after `PENALTY`.

## 2. `src/three/arenaView.js` — exact changes (after merging `lot/render` and `lot/engine`)

1. **Import** (S8 L6, R L7): `import { createSfx } from "../audio/sfx.js";` → `import { createMatchAudio } from "../audio/matchAudio.js";`
2. **Creation** (S8 L44, R L64): replace `const sfx = createSfx(); sfx.setVolume(settings.volume ?? 0.7);` with
   ```js
   const ownsAudio = !options.audio;          // the Manager passes its own instance (ONE owner per match, B1)
   const audio = options.audio || createMatchAudio({ teamOf: s => slots[s]?.team, cueDelayMs: interpDelay * 1000 });
   let audioReplay = false;
   ```
   (`interpDelay` is the `E` option, default `INTERP_DELAY`; `slots` is live, `setSlots` reassigns it.)
3. **Events** — `handleEvent(ev, { replay: inReplay, late, t })` (R L180): first line of the function:
   ```js
   if (inReplay) audio.replayEvent(ev); else if (!late || ev.type === "END") audio.event(ev);
   ```
   then **delete every `sfx.*` call** in the switch, keep all visuals: R L190 `sfx.bounce(0.8)` (GOAL in replay:
   `replayEvent` plays the net), L193 `if (fx) sfx.goal();`, L210 `sfx.kick(…)`, L216 `sfx.save()`, L217
   `sfx.tackle()`, L220 `sfx.powerUp()`, L226 `sfx.tackle()`, L227 `sfx.bounce(1)`, L228 `sfx.bounce(…)`, L229
   `sfx.whistle("foul")`, L230 `sfx.whistle("end")`, L231 `sfx.whistle("start")`, L233 `sfx.pass()`, L235
   `sfx.pass()`, L236 `sfx.whistle("foul")` (S8: L144, L151-170). `late` events (hidden tab) stay silent, like the
   visuals; `END` still ends the crowd.
4. **Replay filter** — in the frame, after `replayRt` is final (R L302-309, before the replay loop at L387):
   `const inReplay = replayRt != null; if (inReplay !== audioReplay) { audioReplay = inReplay; audio.setReplay(inReplay); }`
   (skipping a replay sets `replay = null` → filter off on the next frame).
5. **Frame** — replace `sfx.crowd(stadium.crowdLoudness ?? 0.4);` (R L477; S8 L373 `sfx.crowd(ex);`) with
   ```js
   audio.frame(latest, { listener: { x: camera.position.x, z: camera.position.z, fx: _camDir.x, fz: _camDir.z } });
   ```
   (`_camDir` is filled by `camera.getWorldDirection(_camDir)` at R L464 / S8 L366.) Keep `stadium.crowdTick` /
   `setCrowdExcitement` (visual). Call it always: in the Manager the page stops feeding frames and events while
   the 3D view exists (§3), so the view is the only feeder.
6. **Settings** (R L642, S8 L484): delete `sfx.setVolume(s.volume ?? 0.7);`.
7. **API** (R L644, S8 L486): `unlockAudio: () => sfx.unlock()` → `unlockAudio: () => audio.unlock()`.
8. **Dispose** (R L649, S8 L492): `sfx.dispose()` → `if (ownsAudio) audio.dispose(); else if (audioReplay) audio.setReplay(false);`
9. **Bubbles (W-059 A3)**: add `showBubble(slot, text, ms)` to the returned API (sprite above the avatar for `ms`
   ≈ 1500, plus an accessible text mirror). `ArenaGame.jsx:40` already calls `viewRef.current?.showBubble?.(slot, text, ms)`.
10. Do **not** call `audio.setMenu` from arenaView: the Arena pause muffle is owned by `ArenaGame.jsx`
    (`getAudioEngine().setMenuMuffle(!!menu && !ended)`) and the end-of-match crowd by `useMatchCrowd(ended)` in
    `ArenaGame.jsx` (stage 6). The page now OWNS the crowd from its mount (`engine.js crowdSession`): a view that
    claims the crowd later (arenaView's `createMatchAudio`, a second view) never restarts an ended match, because
    `crowd.claim` only calls `begin()` when there is no owner at all. Do not call `crowd.begin()` / `crowd.end()`
    from arenaView; `createMatchAudio` may still feed `phase: "ended"` (it re-ends, it never restarts).

## 3. `src/pages/manager/MatchView.jsx` — exact changes (fixes B1, B2, B3, B5 in the Manager)

B1 is two sound chains in the Manager 3D view: `MatchView`'s private `createSfx()` + speech, and `arenaView`'s
own `createSfx()`. Fix: ONE `createMatchAudio` per match, created by `MatchView`, passed to the 3D view, fed by
exactly one path at a time. **Delete** (S8 line / E line):

| S8 | E | Code |
|---|---|---|
| L7 | L7 | `import { createSfx } from "../../audio/sfx.js";` |
| L15 | L15 | `import { speak, stopSpeaking } from "../../audio/voice.js";` |
| L46 | L50 | `const sfxRef = useRef(null);` (keep the other refs on that line) |
| L68-70 | L72-74 | `sfxRef.current = createSfx(); … whistle("start")`, its `unlock` listener, and `sfxRef.current?.dispose()` + `stopSpeaking()` in the cleanup (keep `rendRef` create/destroy) |
| L89 | L100 | `useEffect(() => { sfxRef.current?.setVolume(settings.volume); }, [settings.volume]);` |
| L101-106 | L113-118 | `const sfx = sfxRef.current;`, the `speak(eventText(…))` line and every `sfx?.…` call (keep `setBanner`, the STRATEGY hint toast and the feed) |
| L117 | L130 | `sfxRef.current?.crowd(…)` (keep `setSnap(s)`) |

**Add** (static imports are fine, §0):

```js
import { createMatchAudio } from "../../audio/matchAudio.js";
import { useMatchCommentary } from "../../audio/useCommentary.js";
import { Subtitles } from "../../audio/Subtitles.jsx";

const audioRef = useRef(null), slotsRef = useRef([]);
// ONE match audio for the whole live match (2D and 3D); the report screen releases it (B5). Declare it BEFORE the
// 3D effect so the 3D view receives it.
useEffect(() => {
  if (room.phase === "ended") return;
  const a = createMatchAudio({ teamOf: s => (s < 5 ? 0 : 1), cueDelayMs: 150 });
  audioRef.current = a;
  const unlock = () => a.unlock();
  window.addEventListener("pointerdown", unlock); window.addEventListener("keydown", unlock); // idempotent, no {once}
  return () => { window.removeEventListener("pointerdown", unlock); window.removeEventListener("keydown", unlock); a.dispose(); audioRef.current = null; };
}, [room.phase === "ended"]); // eslint-disable-line react-hooks/exhaustive-deps
useEffect(() => { audioRef.current?.setMenu(!!room.paused); }, [room.paused]);

const comm = useMatchCommentary({
  t, lang, paused: !!room.paused, getSlots: () => slotsRef.current,
  teams: [{ name: setup.home.name }, { name: setup.away.name }],
  onBubble: (slot, text, ms) => v3Ref.current?.showBubble?.(slot, text, ms),
});
```

- 3D view (E L91): add `audio: audioRef.current` to the `createArenaView(box3dRef.current, { … })` options. The
  view then plays events at render time on the SAME instance and does not dispose it.
- `m.snap` handler, after `rendRef.current?.push(…)` / the 3D `pushSnapshot` line (E L108-109):
  ```js
  const a = audioRef.current, A = s.arena;
  slotsRef.current = [...s.teams.home.lineup.slice(0, 5), ...s.teams.away.lineup.slice(0, 5)].map((charId, i) => ({ slot: i, team: i < 5 ? 0 : 1, charId }));
  if (A) {
    if (a && !v3Ref.current) { a.frame(A); for (const ev of m.aev || []) a.event(ev); } // 2D only; in 3D arenaView feeds it
    for (const ev of m.aev || []) comm.event(ev);                                     // commentary + barks (both views)
    comm.hud({ mySlot: null, owner: A.b[6], phase: A.ph, clock: A.c, half: A.h, score: A.s,
      players: A.p.map(p => ({ x: p[0], z: p[1] })), ball: [A.b[0], A.b[2]], speed: room.opts.speed || 1 });
  }
  for (const ev of m.ev || []) if (ev.type === "SUB") a?.event(ev);   // applause from that side (no sim twin)
  ```
  Do NOT feed Manager `GOAL/SAVE/TACKLE/FOUL/…` from `m.ev` to sound or commentary: their sim twins are in
  `m.aev`. Feeding the same `aev` twice is harmless (de-dup, tested) but feed one path.
- JSX, inside the pitch frame (the `position: relative` box holding the canvas and `box3dRef`):
  `<Subtitles sub={comm.subtitle} label={t("comm.region")} placement="pitch" concealed={room.phase === "ended"} />`
- Speed ×2 / ×4: `comm.hud({ speed })` keeps only lines ≥ 60 and celebration / power-up barks.
- Report screen jingle (optional, as the Arena EndScreen does): `import { loadAudio } from "../../audio/loader.js";`
  then `loadAudio().then(m => m.engine.music.stinger(result), () => {})` with `result` = `"win" | "lose" | "draw"`.
  Never `import { stinger } from "engine.js"` there (§0).
- After the change: `grep -n "createSfx\|speak(" src/pages/manager/MatchView.jsx src/three/arenaView.js` → nothing;
  `voice.js` `speak()` then has no app caller (only tests).

## 4. Event → sound / crowd / commentary / bark

Sound and crowd: `planEvent` (`matchAudio.js`); commentary: `lineForEvent` (`commentaryLines.js`, priority in
brackets, queue `commentary.js`, goal > penalty/free kick > save > power-up > rest, 2.5 s gap); barks:
`barksForEvent` (`barks.js`, relevant players only; for one event the bark is spoken first if the voice is free,
then the line waits for it; a goal always goes first and the scorer's celebration stays a bubble).

| Sim event | Sound (`engine.play`) | Crowd (`crowd.react`, side = team's stand) | Commentary [prio] | Bark |
|---|---|---|---|---|
| GOAL | `goal` horn + `net` at the attacked goal | `goal` roar (scorer's fans) + delayed applause; own goal → `whistles` from the guilty side | narration + context (equaliser, lead, brace, hat-trick, late) [100, pre-empts] | scorer celebrates (bubble) |
| SHOT | `kick` (power/30, laces ≥ 0.45) at the shooter | `shot` swell (stronger on target); "aww" 1.4 s later if nothing follows | off target only [30] | off target: miss |
| SAVE | `save` catch / parry | `save` "ooh" from the shooter's fans; parry → applause | keeper [60] | keeper: save |
| BLOCK | `trap` thud | `miss` from the shooter's side | — | — |
| MISS | — | `miss` only if the director still waits for the shot outcome | [30] | miss |
| POST | `post` (crossbar lower) at the ball — wave 1 still plays `glass` here: arenaView sends `sfx.bounce(1)` for POST and the façade cannot tell it from a hard wall hit | `post` "ooh" | [40] | — |
| BOUNCE (glass wall) | `glass` k = v/10 | — | — | — |
| TACKLE | `tackle` slide / press / poke; `smother` → `save` catch | slide → light applause | [20] | tackle won |
| INTERCEPT | `trap` | — | [20] | — |
| FOUL | `whistle` foul | `foul` boos from the **victim's** fans | [20] | victim: fouled |
| PENALTY | long `whistle` penalty 0.9 s later; hush via `sp.k = "penalty"` until the kick | hush (L7) then release | [80] | — |
| FREEKICK | (whistled by FOUL) | — | [80] | — |
| POWERUP | `powerUp` family of `ev.effect` | light applause | name of the power-up [50] | catchphrase (slogan on first use) |
| FIREWALL | `powerUp` shield family | — | — | — |
| SKILL | `skill` per move (`ok:false` → scuff) | roulette / nutmeg / stepover / cut OK → "olé" | ok only [20] | olé |
| CALL | — | — | — | call for the ball |
| HALFTIME | `whistle` halftime (2 blasts) | applause 0.7 | score [85] | — |
| SECOND_HALF | — (kickoff whistle on `kickoff → play`) | applause 0.4 | [40] | — |
| END | `whistle` end (3 blasts) | `crowd.end()`: applause, murmur for 12 s (`TIMING.endTail`), then 4 s fade to silence and the beds stop | final score [85] | — |
| SUB (Manager `m.ev`) | — | `sub` applause from that side | — | — |
| snapshot `kickoff → play` | `whistle` kickoff | — | — | — |
| snapshot owner → loose ball ≥ 4 m/s | `pass` (held `cueDelayMs`, cancelled by a strike) | — | — | — |
| snapshot loose → new owner | `trap` (same) | — | — | — |
| snapshot ball falling fast, rebounds near the ground | `bounce` | — | — | — |
| every snapshot | — | `crowd.update({ tension, attackTeam, phase, sp })` | — | — |

## 5. Acceptance checks for the integ lot

- `npm test` (`tests/audio-match.test.js` shows the patterns: one Manager match fed twice → one `goal` per goal;
  deferred loading; `cueDelayMs`).
- `npm run build && PORT=<port> node scripts/test-server.mjs`, then
  `SMOKE_SLOW=2 node scripts/smoke-audio.mjs http://localhost:<port> <out> dist` → 14/14 OK (it includes the
  bundle check of §0 and a Manager match). Its Manager step still describes the wave-1 façade: update it to
  `window.__llAudio.debug().owners === 1` with the 3D view open, one horn per goal, kickoff whistles, subtitles in
  the pitch frame, crowd silent on the report screen.
- `scratchpad/evidence/audio/probe-match-s4.mjs` (real WebAudio, events fed twice) for levels and whistles.

## 6. Follow-ups (not blocking)

- Mute key as a real action in `src/ui/bindings.js` (controls); the engine already yields to a custom binding.
- `stadium.setCrowdExcitement` / `crowdTick` could follow `getAudioEngine().crowd.state.tension`.
- Remove `createSfx`, `NOOP_NAMES` and `src/three/visual/index.js:6` once both call sites are migrated (B11).

## 7. Merging `lot/audio` into `sprint-8`: `server/index.js` (stage 6)

`git merge-tree --write-tree sprint-8 lot/audio` (sprint-8 = 6325b4c) reports ONE content conflict, in
`server/index.js` (`ArenaGame.jsx`, `fr.js`, `en.js` merge cleanly). Cause: W-061 (brand) rewrites the share meta
tags of every HTML response per request (`absolutizeShareMeta(body, publicOrigin(req))`), and this lot replaced
`readFile` with a streamed path (length / ETag of the FILE, 304, byte ranges).

Since stage 6 the lot's server serves `.html` through a separate buffered path, `serveHtml`, with a
`htmlTransform(html, req)` hook (identity on `lot/audio`): body read, transformed, then `content-length` and a
STRONG ETag (sha-256 of the body actually sent) computed on that body, `accept-ranges: none`, Range ignored, 304
only for the same transformed body (two origins → two ETags). Tested in `tests/server-static.test.js` (2 tests).

**Resolution = take the `lot/audio` side, then re-add the three brand hunks** (pre-resolved file, ready to copy:
`scratchpad/specs/merge/server-index.sprint8-resolved.js`):
1. imports: `import { BRAND } from "../shared/brand.js";` and
   `import { publicOrigin, absolutizeShareMeta } from "./shareMeta.js";` after the `Lobby` import;
2. `export const shareMetaHtml = (html, req) => absolutizeShareMeta(html, publicOrigin(req));` and the default
   `htmlTransform = shareMetaHtml` in `createServer({ … })` (do NOT call `absolutizeShareMeta` inside the streamed
   path: length and bytes would no longer match);
3. log line: `log(\`${BRAND.name} en ligne sur http://…`)`.

Verified at stage 6 on the real merge tree (`git merge-tree` → `git archive` into a scratch folder, conflict
replaced by the resolved file): `tests/brand.test.js` (incl. "le serveur envoie index.html avec og:url et og:image
absolus"), `tests/server-static.test.js`, `tests/server.test.js`, `tests/reload.test.js`, all `tests/audio-*.test.js`
and `tests/i18n.test.js` pass — results in `scratchpad/evidence/audio/s6/merge-check.txt`.

## 8. Held samples (stage 6): Millerntor recordings out of the build until the PO listens

`crowd/bed_1.mp3` (match-long bed) and `crowd/roar_1.mp3`, `crowd/roar_2.mp3` (goal roars) come from FC St. Pauli
stadium recordings (freesound 829456 / 829453, CC0 by the uploader). CC0 covers the recording, not PA music or a
recognisable chant caught by the microphone; only an automatic periodicity screen was done. They now live in
`src/audio/assets-held/` (not globbed by `assetUrls.js`, so never bundled), are listed in `HELD` of
`src/audio/manifest.js` and under `held` in `CREDITS.json`. In game: L1 bed and goal roar are procedural (the
sampled "excited" bed, "ooh", "aww", applause etc. are unchanged). After a favourable PO listen: move the files to
`src/audio/assets/`, move both entries from `HELD` back to `SAMPLES`, move the credits from `held` to `ids`, drop
`held: true` in `scripts/audio-build.mjs` — `tests/audio-assets.test.js` then checks budgets and credits again.
