# Audio and commentary: subsystem map and audit (branch `sprint-8`)

Files read in full: `src/audio/sfx.js` (324 lines), `src/audio/voice.js` (15), `shared/data/narration.fr.js` (359), `shared/data/narration.en.js` (360), `src/pages/Settings.jsx` (49), `.method/work/W-041.html`, `src/three/arenaView.js` (462), `src/pages/arena/ArenaGame.jsx` (318), `src/pages/manager/MatchView.jsx` (278), `src/three/managerAdapter.js` (69), `src/store/session.jsx` (125), `src/ui/reducedFx.js`, `shared/data/content.js` (166).
Files read in part: `shared/action/sim.js` (event emitters, pass/shoot/tackle/skill/power-up, snapshot), `shared/manager/engine.js` (event emitter, event list), `src/three/visual/stadium.js` (crowd, flash, net impact), `server/index.js` (MIME, CSP, static cache), the W-040/043/046/053 backlog items, `Vision/Vision.md`, and `.method/records/TD-005.html`.
No project file was modified.

## TL;DR

- **All game audio is synthesized at runtime in WebAudio** by one factory, `createSfx()` (`src/audio/sfx.js`). There are no audio files, no music and no UI sounds. `click()` exists but is never called. Commentary is a 15-line wrapper around `speechSynthesis` (`src/audio/voice.js`). It speaks only goals in the Arena, and goals plus about 50 % of saves and power-ups in the Manager.
- **The mixer has one control: a master gain on a linear 0..1 slider** (`settings.volume`). It has no mute, no per-bus volume and no audio "reduced" mode. The volume does not apply to the voice, which is always spoken at 0.9.
- **The crowd is two filtered white-noise loops**, built from one 2 s buffer and driven only by `|ball.x|`. A goal also fires a three-band noise "roar" with an A-major sawtooth horn. There are no chants, boos, applause, swells on chances or reverb, and no stereo positioning.
- **Most ball contacts are silent in the Arena.** `sim.pass()` emits no event, and nothing is derived from snapshots for traps, ground bounces or footsteps. Glass-wall bounces and post hits share one low sine "thump". All 7 skill moves play the generic `pass()` blip.
- **Bugs, detailed in §5:**
  - Double (or triple) audio in the Manager 3D view.
  - The Manager kickoff whistle never plays, and the Arena has no kickoff whistle at all.
  - Commentary lines are dropped or cut because of a global 2.5 s throttle combined with `cancel()`.
  - The volume slider and a volume of 0 do not silence the voice.
  - The crowd bed keeps looping on the end and report screens, in hidden tabs and during pause.
  - Every keydown during a match calls `unlock()`.
  - The static server has no audio MIME types, no byte-range support and an SPA fallback that turns a missing audio file into HTML with status 200.
- **Design proposals (§4):**
  - One shared `AudioEngine` with buses, ducking, a generated-IR stadium reverb and stereo pan.
  - A crowd director with 8 layers.
  - A lazy, tiered sample bank (CC0 sources) that always falls back to the existing synth.
  - A pure W-041 commentary queue.
  - Per-scientist speechSynthesis "barks" with deterministic pitch and rate profiles, a ranked voice pool and strict scheduling. Barks respect mute, volume, voice, reduced and speed settings.

---

## 1. Inventory

### 1.1 Graph and lifecycle (`src/audio/sfx.js`)

```
one-shots ─► sfxBus (Gain 1) ─┐
crowd bed ─► crowdBus (Gain 1)┴─► master (Gain = volume) ─► DynamicsCompressor ─► destination
                                   thr -14 dB, knee 12, ratio 4, attack 4 ms, release 200 ms   (L27-33)
```

- **Factory.** `createSfx()` (L12) returns `noopSfx()` (L5-10) when there is no `AudioContext` or `webkitAudioContext`. The no-op API covers the names in `NOOP_NAMES` (L3): unlock, setVolume, kick, pass, whistle, goal, save, tackle, powerUp, bounce, click, crowd and dispose. The public object (L317-323) wraps every method in `safe()` (L57), so nothing throws.
- **Context creation.** `ensure()` (L22-45) creates the context only from `unlock()`. It builds the compressor, master, the two buses, and **one 2 s mono white-noise buffer** (`noiseBuf`, L35-38) shared by every noise sound and the crowd.
- **Readiness check.** `live()` (L48-50) returns the context only when `ctx.state === "running"`. Any sound requested before the first gesture is dropped silently.
- **Auto-unlock.** On `pointerdown`, `keydown` and `touchstart` (`once`, `capture`, L53-55), `unlock()` (L293-299) calls `resume()` and plays a 1-sample silent buffer (the iOS trick).
- **Volume.** `setVolume(v)` (L301-304) clamps to 0..1 and calls `master.gain.setTargetAtTime(volume, now, 0.02)`. The mapping is **linear**.
- **Polyphony control.**
  - `track()` (L66-70) counts live sources.
  - `busy()` (L109) refuses new sounds when more than 40 are live. Only kick, pass, save, tackle and bounce check it.
  - `throttle(key, ms)` (L59-64) keys on `performance.now()`.
- **Helpers.**
  - `env()` (L73-77): exponential attack and decay from 0.0001.
  - `tone(type, f0, f1, t, dur, peak, {attack, dest})` (L79-90): oscillator with an exponential pitch glide.
  - `noise(t, dur, peak, {type, freq, f1, Q, attack, dest})` (L92-107): looping noise buffer started at a random offset, then a biquad with an optional exponential frequency sweep, then the envelope.
- **Teardown.** `dispose()` (L306-315) removes the gesture listeners, stops the crowd nodes and calls `ctx.close()`.

**Instances in the app.** One per `createArenaView()` (`arenaView.js:42`), including the Manager 3D view. One per `MatchView` (`MatchView.jsx:68`). There is no app-level context, so menus are silent.

### 1.2 Sound catalogue (everything the game can play)

| API (line) | Synthesis | Key parameters | Throttle / cap |
|---|---|---|---|
| `kick(power=0.7)` (L112-118) | Sine body plus noise "leather" click, and a high-pass "whoosh" when p > 0.6 | Body: sine 170+40p → 45 Hz over 0.13+0.06p s, peak 0.55+0.45p. Click: band-pass noise 1800 Hz Q 0.9, 35 ms, peak 0.25+0.3p. Whoosh: HP noise 900 → 3500 Hz, 0.22 s, attack 30 ms, peak 0.12p | 35 ms, busy |
| `pass()` (L120-125) | Sine plus noise | Sine 240 → 110 Hz, 80 ms, 0.35. Band-pass noise 2600 Hz Q 1.2, 25 ms, 0.13 | 35 ms, busy |
| `whistleBlast(t,dur,peak=.22)` (L127-151) | Pea whistle: sine 2950 Hz | FM vibrato LFO 26 Hz ±110 Hz, AM tremolo 0.75 ± 0.25 (same LFO), linear envelope with 20 ms attack and 50 ms release. Breath: band-pass noise 3000 Hz Q 6 at 0.25×peak | n/a |
| `whistle(kind)` (L153-159) | Sequences of `whistleBlast` | `"start"`: one 0.6 s blast. `"foul"`: 0.16 s + 0.42 s at peak 0.25. `"end"`: 0.28 + 0.28 + 0.95 s (blasts start at +0.38 s and +0.76 s) | 150 ms |
| `horn(t,dur)` (L161-179) | 4 sawtooth oscillators forming an A-major chord: 220, 277.18, 329.63, 110 Hz | Glide from ×0.97 over 120 ms. Low-pass 1500 Hz Q 0.8. Gain 0.16, 80 ms attack, 200 ms release | n/a |
| `goal()` (L181-192) | Horn 0.45 s, then horn 1.5 s at +0.55 s, plus 3-band noise "roar", plus crowd swell (`roar=1`) | Roar bands: 650 Hz Q 0.5, 3.2 s, peak 0.5, attack 0.3 s. 1700 Hz Q 0.9, 2.8 s, 0.25. 3200 Hz Q 1.2, 2.4 s, 0.14 | 800 ms |
| `save()` (L194-202) | Glove thud plus crowd "ooh" (two formant-like noise sweeps) | Sine 150 → 60 Hz, 0.14 s, 0.6. LP noise 1300 Hz, 80 ms, 0.35. "Ooh": 420 → 700 Hz Q 3, 1 s, 0.16 and 900 → 1200 Hz Q 3, 1 s, 0.1 | 120 ms, busy |
| `tackle()` (L204-210) | Scuff, body thump and grass spray | Band-pass noise 380 → 200 Hz, 0.22 s, 0.35. Sine 95 → 45 Hz, 0.15 s, 0.45. HP noise 2500 Hz, 0.12 s, 0.12 | 60 ms, busy |
| `powerUp()` (L212-229) | Resonant sawtooth riser plus arpeggio | Sawtooth 180 → 1400 Hz over 0.38 s into LP Q 9 sweeping 400 → 5000 Hz, env 30 ms/0.4 s, 0.14. Triangle arpeggio A5, C#6, E6, A6 every 65 ms from +0.2 s, 0.16 s each, 0.13 | 150 ms |
| `bounce(k=0.5)` (L231-238) | Low thump plus tick | Sine 120 → 55 Hz, 80 ms, 0.35k. HP noise 2200 Hz, 20 ms, 0.08k. Skipped when k < 0.03 | 45 ms, busy |
| `click()` (L240-244) | UI tick | Sine 1600 → 1150 Hz, 35 ms, 0.14. **Never called anywhere** | 25 ms |
| `crowd(intensity)` (L288-291) | Continuous bed (see §1.3) | Sets `crowdTarget`, then `applyCrowd()` | n/a |

### 1.3 Crowd ambience (`startCrowd` L247-269, `applyCrowd` L271-286)

**Layers.** Both layers feed the same `gain` node, which goes to `crowdBus`:
- **Layer A:** `noiseBuf` loop → band-pass 520 Hz Q 0.6. The band-pass centre is modulated ±180 Hz by an LFO at 0.11 Hz. Then low-pass 2400 Hz.
- **Layer B ("murmur"):** `noiseBuf` loop → band-pass 1150 Hz Q 1.4 → gain 0.35 ± 0.25 (LFO at 0.23 Hz).

**Level.** `lvl = 0.03 + crowdTarget × 0.32 + roar × 0.35`. It is applied with `setTargetAtTime`, using τ = 0.6 s (0.15 s during a roar). Updates smaller than 0.01 are skipped. After a goal, the base level is scheduled to return after 1.2 s with τ = 1.4 s.

**Drivers:**
- **Arena:** `arenaView.js:347` calls `sfx.crowd(0.3 + min(0.5, |ball.x|/40))` **every rendered frame**. It mirrors the visual crowd through `stadium.setCrowdExcitement(ex)`, and `stadium.flash()` handles goals (`stadium.js:1063`, `1154`).
- **Manager 2D:** `MatchView.jsx:117` calls `crowd(0.25 + min(0.5, |ball.x-50|/100))` at most every 180 ms.
- **Neither driver uses** possession, team or side, chance quality, set pieces (no hush for penalties) or score context.

### 1.4 Music

None. Menus, lobby, draft, report and end screens are silent. No jingles are played for a win, loss, level-up or achievement.

### 1.5 Mixing, volume, mute, reduced effects, settings

**Settings shape** (`session.jsx:12`):
```js
DEFAULT_SETTINGS = { volume: 0.7, quality: "auto", adaptiveQuality: true, sensitivity: 1, invertY: false,
                     camera: "near", showHelp: true, voice: true, hints: true }
```
Settings persist to `localStorage["ll.settings"]` through `setSettings(patch)` (`session.jsx:60`).

**UI:**
- `Settings.jsx:18-23` has an "Audio" card with a `volume` range (0..1, step 0.05) and a `voice` checkbox. The label (`settings.voice`, fr/en line 90) reads "Spoken goal commentary", but the Manager also speaks saves and power-ups.
- `ArenaGame.jsx:184-185` repeats the volume slider in the pause menu.
- The Manager match screen has no audio control.

**Volume plumbing:**
- `arenaView.setSettings(s)` → `sfx.setVolume(s.volume ?? 0.7)` (`arenaView.js:443`).
- `MatchView` uses `useEffect(... setVolume(settings.volume), [settings.volume])` (L89).
- The voice ignores volume entirely (`voice.js:9`, `u.volume = 0.9`).

**Missing controls:**
- No mute and no hotkey.
- No separate music, SFX, crowd, UI or voice volumes.
- No "mute when hidden" option.
- **`reducedFx` has no effect on audio** (`reducedFx.js:2`, `arenaView.js:106-110`): it only changes shake, flashes, bloom and grain.

### 1.6 Trigger matrix (events → sounds)

**Arena** (`arenaView.handleEvent`, `arenaView.js:127-164`; events from `sim.event()` at `sim.js:156-162`, deduplicated by `id:type:t` at L128):

| Event (emitter line, extra fields) | Sound today | Other feedback |
|---|---|---|
| GOAL (`sim.js:366`, `{team, own, assist, score, n}`) | `goal()` | Shake, goal explosion, stadium flash, net ripple, rumble, replay. `ArenaGame` speaks `narrText(ev.n)` (`ArenaGame.jsx:56`) |
| SHOT (`493`, `{power, onTarget}`) | `kick(min(1, power/30))` | `onTarget` is ignored by audio |
| SAVE (`404`/`414`, `{catch}` or `{parry}`, `n`) | `save()` | Catch and parry sound the same |
| TACKLE (`569`/`595`, `{victim, slide}` or `{press}`, `n`) | `tackle()` | Slide, poke and press steal sound the same |
| INTERCEPT (`430`/`723`) | `pass()` | |
| FOUL (`602`, `{victim, kind}`) | `whistle("foul")` | |
| FREEKICK / PENALTY (`634`) | `whistle("foul")`, throttled because FOUL fires on the same tick | No crowd hush before a penalty |
| POST (`324`/`328`, `{bar}`) | `bounce(1)` | Low thump, not metal |
| BOUNCE (`314`, `{v}`; wall bounces at 50 % probability) | `bounce(min(1, v/10))` | These are glass-wall hits but sound like turf |
| POWERUP (`821`, `{pu, effect, k, hit, victim}`) | `powerUp()` | One generic riser for all 22 `arena.effect` types and 64 power-ups |
| FIREWALL (`837`) | `tackle()` | |
| SKILL (`737`/`750`, `{move, ok}`) | `pass()` | Same sound for cut, feint, roulette, stepover, nutmeg, wallpass, wallkick, and for failures |
| HALFTIME (`193`) / END (`846`) | `whistle("end")` | Halftime uses the full-time triple blast |
| SECOND_HALF (`187`) | `whistle("start")` | |
| CALL (`241`), BLOCK (`405`), BEATEN (`398`) | silent | |
| Pass (`sim.pass`, `510-535`) | **No event, silent** | |
| Trap, ground bounce, footsteps, charging (flag 16), sprint (flag 1), dash (flag 128) | **Silent** | Available in snapshot `p[6]` flags and `b[6]` owner (`sim.js:862-873`) |
| Kickoff (phase `kickoff` → `play`) | **Silent**: no KICKOFF event exists | |

**Manager 2D** (`MatchView.jsx:98-106`; engine events from `engine.event()` at `engine.js:179-185`):

| Event | Sound / voice |
|---|---|
| GOAL | `goal()` and speech (always) |
| SAVE | `save()`, plus speech when `ev.n` is set (50 %) |
| TACKLE | `tackle()` |
| POWERUP | `powerUp()`, plus speech (50 %) |
| FOUL / YELLOW / RED | `whistle("foul")`. YELLOW and RED are no longer emitted ("pas de cartons", `engine.js:530`), so that branch is dead code |
| HALFTIME / END | `whistle("end")` |
| MISS / POST | `kick(0.8)`. The shot sound plays when the miss is decided, not when the shot leaves |
| Mount | `whistle("start")`. Silent: see bug B2 |
| PASS, DRIBBLE, INTERCEPT, PENALTY, SUB, STRATEGY, TALK, BLOCK, RETURN, SECOND_HALF | silent |

**Manager 3D** (`MatchView.jsx:74-88, 97`): `managerAdapter.convert()` maps GOAL, SAVE, TACKLE, INTERCEPT→TACKLE, POWERUP, FOUL, POST, HALFTIME, END, SECOND_HALF and **MISS→SHOT** (`managerAdapter.js:60`). It also synthesizes a SHOT at shot start (L64). These events go to the arena view's **own** sfx, while MatchView's sfx keeps playing too (bug B1).

---

## 2. The voice system

### 2.1 `src/audio/voice.js` (complete behaviour)

```js
let last = 0;
speak(text, lang, enabled = true):
  if !enabled || !text || !window.speechSynthesis → return
  if now - last < 2500 → return          // global throttle: the line is dropped, not queued
  last = now
  speechSynthesis.cancel()               // cuts whatever is currently speaking
  u = new SpeechSynthesisUtterance(text minus [\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}])
  u.lang = en ? "en-GB" : "fr-FR"; u.rate = 1.12; u.pitch = 1.05; u.volume = 0.9
  u.voice = getVoices().find(v => v.lang.toLowerCase().startsWith("en" | "fr"))   // first match wins
  speechSynthesis.speak(u)
stopSpeaking(): speechSynthesis.cancel()
```

- **Queueing:** none. Lines are either dropped by the throttle or interrupt the previous line.
- **Priorities:** none. A save can block or cut a goal line.
- **Voice choice:** the first voice whose language starts with fr or en. It ignores region (fr-CA, en-IN), quality ("Natural", "Online", "Google"), gender, and `voiceschanged`; Chrome returns `[]` on the first `getVoices()` call.
- **Events:** no `onstart` or `onend`, so there is no crowd ducking and no subtitle sync.
- **Pause and hidden tab:** speech continues in the solo pause menu and in a hidden tab.

**Call sites:**
- `ArenaGame.jsx:56`: GOAL with `ev.n` (own goals excluded). The scorer's name comes from `init.slots`, while the feed uses live `slots` (bug B12).
- `MatchView.jsx:102`: `settings.voice !== false` and (GOAL, or SAVE/POWERUP/RED with `ev.n` and `Math.random() < 0.5`). The text comes from `eventText()`; GOAL appends the "(assist …)" suffix.
- `stopSpeaking()` runs on unmount (`ArenaGame.jsx:62`, `MatchView.jsx:70`).

### 2.2 Narration data and key flow

**Structure:**
- `NARRATION_DOMAINE_FR` and `NARRATION_DOMAINE_EN` cover 14 domains × 6 categories: `but_marque` (40 lines), `tir_rate` (29), `tacle_reussi` (27), `dribble_reussi` (21), `passe_decisive` (17), `faute` (15). That is 149 lines per language with identical shape (checked by `tests/data.test.js:49-58`).
- `NARRATION_DEFAULT_*` holds 8 categories × 2 lines (it adds `arret` and `power_up`).
- Placeholders are `{joueur}` and `{pu}`.
- Average line length is about 77 characters in French and 72 in English (longest: 106). That is roughly 5–7 s of speech at rate 1.12.

**Key flow** (`content.js:111-127`):
- The server or sim picks `ev.n = narrKey(cat, domaine, rng)`, which returns `{c, d, i}` (`sim.js:159`, `engine.js:182`).
- Each client renders `narrText(key, {joueur, pu}, lang)` in its own language.
- **`arret` and `power_up` have no domain lines**, so `narrKey` always falls back to the 2 default lines. The default `arret` lines never name the keeper.

**Categories actually emitted:**
- **Arena:** `but_marque` (GOAL), `arret` (SAVE), `tacle_reussi` (TACKLE, INTERCEPT), `faute`, `dribble_reussi` (successful SKILL), `power_up`. `tir_rate` and `passe_decisive` are never used in the Arena (there is no MISS or PASS event).
- **Manager:** all 8 categories (PASS 12 %, DRIBBLE 35 %, TACKLE 45 %).

**Lines that read badly through TTS** (display text must stay unchanged per W-041; normalize speech only):
- `SELECT * FROM goals WHERE shooter = '{joueur}' → 1 row returned !`
- `fork()`, `sudo rm -rf`, `F = m × accélération`, `pH = 7`, `that's 1-0`
- `BUUUT` and `GOOOAL`: some engines spell all-caps words letter by letter.

### 2.3 W-041 (ready, Sprint 9) vs today

W-041 asks for:
- Subtitles that can be toggled independently of the voice.
- A priority queue: goal > penalty/free kick > save > power-up > rest.
- A minimum gap of 2.5 s and no immediate repetition.
- Goals that pre-empt whatever is speaking.
- Settings for volume, rate and FR/EN voice.
- Subtitles only when `speechSynthesis` is missing.
- A pure `src/audio/commentary.js` with pure tests, covering both the Arena and the Manager.

Today: no subtitles beyond the event feed (`hud-feed`, `aria-live="polite"`, `ArenaGame.jsx:146`), no queue, no rate or voice setting, and the throttle drops goals. Every acceptance criterion (A1–A4) is open. §4b below includes the queue design.

---

## 3. Gaps vs a premium football game

| Area | Today | Premium expectation |
|---|---|---|
| Crowd bed | 2 noise bands from a 2 s loop (the periodicity is audible); level depends only on `|ball.x|` | Stereo stadium bed with an audible "walla"; tension that rises on attacks and set pieces; side-aware cheers for the attacking team |
| Swells on chances | None, except the "ooh" inside `save()` | Pre-shot anticipation swell (charging, shot on target), then the outcome: roar, "ooh", or "aww" groan |
| Goal roar | 3 noise bands plus synth horn | Real roar sample (5–7 s) panned to the scoring team's stand, horn variant, applause tail, chant restart |
| Chants / clapping / drums | None | Periodic team chants and rhythmic claps during calm or pressure phases; "olé" on nutmegs and roulettes |
| Disapproval | None | Boos and whistles on fouls against the crowd's favourite, on a keeper holding the ball too long, and on own goals |
| Hush | None | Silence before a penalty, then release |
| Stadium reverb | None (dry sound into the compressor) | Convolver send with a generated IR (1.8–2.5 s, pre-delay 30–40 ms) on whistle, horn, kicks and posts |
| Spatialization | Mono | `StereoPanner` per event from its camera-space position, plus distance attenuation |
| Kick / ball | One synth kick and a pass blip; passes silent in the Arena | Layered samples (pass, shot, volley), first touch, turf bounce, **glass-wall hit** (the arena is a glass cage), **metal post/bar clang**, net swish |
| Keeper | One "save" sound | Glove catch slap vs. punch parry, dive cloth and turf thud |
| Body | One tackle sound | Slide scrape, poke tap, press shoulder, collision thud, footsteps while sprinting |
| Referee | Pea-whistle synth (good); halftime = full-time | Kickoff, foul, advantage, halftime (2), full-time (3) variants; reverb |
| Power-ups | One generic riser for 22 effects | Per-family sound plus the scientist's catchphrase bark |
| Replays | Silent (events are handled once) | Replay audio re-scheduled from the event log, low-passed "TV replay" tone |
| UI | None (`click()` unused) | Hover, click, confirm, back, error, toggle, slider tick, draft pick, countdown, toast, XP tick, level-up, reward |
| Music | None | Menu or lobby loop, draft loop, result stingers, level-up jingle; ducked under the voice |
| Mixing | One linear master; voice outside the mix | Buses (master, music, sfx, crowd, ui, voice) with dB-mapped sliders, mute and hotkey, ducking under commentary, suspend on hidden tab |
| Commentary | Goals only (Arena); dropped or cut lines; one voice | Priority queue, subtitles, contextual lines (equalizer, brace, late winner), TTS normalization |
| Player voices | None | Per-scientist barks: call, celebrate, power-up catchphrase, thanks |
| Reduced / accessibility | Audio ignores reduced mode | Softer peaks, no random chants, fewer barks; visual captions for important sounds |

---

## 4. Design

### 4a. Richer procedural and CC0 sample-based audio engine

#### 4a.1 Module layout (keeps the existing `createSfx()` API as a façade, so call sites can migrate gradually)

```
src/audio/
  engine.js        // singleton AudioContext + buses + unlock + visibility + mix + duck   (browser)
  synth.js         // current procedural voices moved here + new ones (post, glass, net, claps, boos)
  samples.js       // manifest-driven lazy loader, decode cache, tiers, format pick, fallback
  manifest.js      // pure data: sample ids → files, gains, variants, synth fallback, credits
  crowd.js         // crowd director (state machine, layers)
  matchAudio.js    // per-match director: events + snapshots → sfx/crowd/barks/commentary
  commentary.js    // PURE priority queue (W-041), testable under node --test
  speech.js        // pure toSpeech(text, lang) normalization + bark text builders
  voices.js        // speechSynthesis adapter: voice pool ranking, profiles, quirks, ducking hooks
  sfx.js           // façade: createSfx() → thin wrapper over engine (no breaking change)
src/audio/assets/  // .webm (Opus) + .m4a (AAC) imported with ?url → hashed into /assets/ (immutable cache)
```

#### 4a.2 Engine API (shapes)

```js
const audio = getAudioEngine();                  // one context per app (menus + matches); never re-created per match
audio.unlock();                                  // idempotent; call once per gesture, not on every keydown
audio.setMix({ master, music, sfx, crowd, ui }); // 0..1 sliders → gain = v === 0 ? 0 : 10 ** ((v - 1) * 2.4)  (≈ -48 dB..0)
audio.setMuted(bool); audio.setReduced(bool);
audio.play(id, { power, gain, rate, x, z, pan, at, variant }); // sample if decoded, else synth[id](…)
audio.crowd.update({ tension, attackTeam, phase, sp });      // per frame (cheap, de-duplicated)
audio.crowd.react(kind, { team, strength });                 // "chance"|"goal"|"save"|"miss"|"post"|"foul"|"hush"|"applause"|"ole"
audio.music.play("menu"|"draft"|"results", { fade }); audio.music.stop(fade);
audio.duck(on, { crowd: 0.55, sfx: 0.8, music: 0.35 });      // driven by utterance onstart/onend
audio.listener.set(cameraPos, cameraYaw);                    // for pan/attenuation
```

**Graph:**
```
voices(one-shots) ─► panner ─► sfx bus ──┐                  ┌─► reverb send ─► Convolver(IR) ─┐
crowd layers ───────────────► crowd bus ─┼─► pre-master ────┤                                 ├─► master ─► limiter ─► out
music (MediaElementSource) ─► music bus ─┤                  └─────────────────────────────────┘
ui ─────────────────────────► ui bus  ───┘
```
- Reverb sends: whistle 0.35, horn 0.3, kicks 0.12, posts 0.25, crowd 0.
- The IR is generated (no asset): 2-channel exponentially decaying noise, 2.2 s, 35 ms pre-delay, low-passed tail. It is 1.2 s on quality `low`, or the convolver is bypassed.
- The limiter is a `DynamicsCompressor` at threshold -6 dB, ratio 12, attack 2 ms. A gentler bus compressor goes on the crowd.
- **Visibility:** `document.visibilitychange` → `ctx.suspend()` when hidden (if `muteWhenHidden`), `resume()` when visible. The pause menu applies a low-pass at 900 Hz and -6 dB to sfx and crowd ("menu muffle").
- **Pan:** `pan = clamp(camSpaceX / max(2, dist), -1, 1) × 0.75`. Gain is `1 / (1 + dist/18)` for players, and 1 for the referee and crowd. This uses `StereoPannerNode` (cheap, no HRTF).

#### 4a.3 Crowd director (`crowd.js`)

**Inputs** (computed in `matchAudio.js` from snapshots):
- `tension` (0..1): ball distance to the goal it is heading for, ball speed toward goal, attacker charging (flag 16), set-piece kind.
- `attackTeam`: the team of `b[6]`, or the last owner.
- `phase`: `kickoff`, `play`, `setpiece`, `goal`, `halftime`, `ended`.

**Layers:**

| # | Layer | Source (sample → synth fallback) | Control |
|---|---|---|---|
| L1 | Ambient murmur bed | `crowd.bed` stereo loop → improved synth: 8 s pink-noise buffer, 3 vowel-formant band-passes (/a/ 800/1200, /o/ 500/900, /e/ 400/2000 Hz) with random slow amplitude ("walla") | Always on; 0.25–0.4 |
| L2 | Excited bed | `crowd.excited` loop → synth with faster LFOs and a higher formant tilt | Crossfade with `tension` (equal power) |
| L3 | Chance swell | `crowd.ooh_rise` → formant /u/ → /o/ glide 1.2 s | On SHOT with `onTarget`, or charging ≥ 0.6 near the box |
| L4 | Outcome | `crowd.roar_*`, `crowd.ooh_*`, `crowd.aww_*` → current goal roar or "ooh"; synth "aww" = falling formant | GOAL / SAVE / off-target SHOT (Arena has no MISS event: SHOT with `onTarget:false` → "aww" after 0.6 s) / POST |
| L5 | Chants and claps | `crowd.chant_*`, `crowd.claps` → synth claps: N = 12 clappers, noise bursts at 1–2.5 kHz, 8 ms, ±15 ms jitter, "3-2" pattern; synth drum: sine 60 Hz plus noise, 2 Hz | Every 40–90 s in calm play, or during sustained pressure; off when `reduced` |
| L6 | Disapproval | `crowd.boo_*`, `crowd.whistles` → synth: 8 sines 2.2–3.8 kHz, random glide and vibrato, staggered onsets; "boo" = formant /u/ at 250 Hz | FOUL (from the victim's side), keeper hold > 4 s (flag 32), own goal |
| L7 | Hush / release | Duck L1–L2 to 0.1 over 1.5 s | PENALTY until the SHOT, then L4 |
| L8 | Applause | `crowd.applause_*` → synth: dense claps without a pattern | HALFTIME, END, SUB, great save, power-up "wow" (low) |

- **Side awareness:** the cheer for team t pans toward that team's stand (the same idea as `stadium.flash()` `cheer.x` / `cheer.y`, `stadium.js:1072-1074`), so audio matches the visual "joie des supporters".
- **End of match:** after END, applause plays and then the beds fade over 4 s to a low murmur. The crowd is silenced when the end screen appears (fixes B5).

#### 4a.4 Procedural upgrades (zero assets, also the fallback for every sample)

- **Noise:** generate an 8 s pink-noise buffer (Voss-McCartney) and an 8 s brown-noise buffer once, instead of the 2 s white buffer. This removes the audible 2 s cycle.
- **Kick:** add a 4 ms high-pass transient click, ±6 % random pitch, and a separate "laces vs. side-foot" variant (`power < 0.4` gives a duller body at 180 Hz with a 1.2 kHz click).
- **Post / bar (modal):** partials at 520 Hz × [1, 2.76, 5.40, 8.93], decays 0.9/0.5/0.3/0.15 s, plus a short noise strike. The bar variant is 15 % lower.
- **Glass wall (`BOUNCE`):** low thump at 90 Hz, plus band-pass noise at 1.8 kHz for 30 ms, plus damped partials at 1.2 and 2.9 kHz decaying over 0.12 s. Gain comes from `ev.v`.
- **Net swish:** noise low-pass sweep 3 kHz → 600 Hz over 0.35 s, with a 30 Hz AM "rattle" at 15 %. Triggered from `stadium.trackBall` net contact (`stadium.js:1104-1114`) through a new callback, so it also plays during replays.
- **Trap / first touch:** short sine at 200 → 120 Hz, 40 ms, plus soft noise.
- **Ground bounce:** derived client-side from the ball's `y` minimum with a `vy` sign flip.
- **Skill moves:** cut = shoe squeak (sine 1.8 → 2.4 kHz, 60 ms, with noise); feint = light whoosh; roulette = band-pass whoosh with the filter sweeping up then down over 0.45 s; stepover = two quick swishes; nutmeg = ball roll plus crowd "olé" when `ok`, groan when not; wallpass = glass thump followed by a return roll; wallkick = squeak plus glass thump.
- **Power-up families** (by `ev.effect`):
  - Shot buffs (`perfectShot`, `powerShot`, `curlShot`): charge riser plus metallic ping. The next shot gets a heavier kick and a filter-sweep whoosh; curl adds a pan sweep.
  - Pass buffs (`perfectPass`, `passBoost`): crystalline chime arpeggio.
  - Shields (`tackleImmune`, `sureTackle`, `tackleRange`, `keeperWall`, `firewall`): low detuned-saw hum with chorus.
  - Movement (`speedBoost`, `freeSprint`, `noStaminaDrain`, `dash`, `teamSpeed`): whoosh plus rising tone.
  - Team (`teamStamina`, `teamAura`): warm major-chord pad panned to the team.
  - `slowAura`: tape slow-down pitch drop. `magnet`: AM hum. `ballGlue`: "thwip". `freezeNearest`: ice crackle (high noise ticks plus bell partials). `shockwave`: 45 Hz sub boom plus noise burst.
- **Whistles:** halftime = 2 blasts. Add a kickoff whistle, derived client-side from the `ph` change `kickoff` → `play` (the sim emits no KICKOFF event).
- **Audio cosmetics** for the horizontal RPG progression (no stat effect, zero asset cost if synth-based): goal horn style (classic chord, synthwave saw, theremin glide, "dial-up modem"), club chant pattern (claps, olé, drum), celebration bark set.

#### 4a.5 CC0 samples worth adding, in priority order

Rules for sources:
- Keep only assets whose license page says **CC0 / Creative Commons 0** at download time.
- Record the source URL, author and license in `src/audio/assets/CREDITS.json` (CC0 does not require attribution, but it keeps the audit trail TD-005 asks for). A unit test fails if any manifest entry lacks a CC0 credit.
- **Not CC0, so avoid under a strict CC0 policy:** Pixabay (Pixabay Content License), Sonniss GDC bundles (royalty-free, but not CC0), BBC Sound Effects (RemArc).
- Avoid crowd recordings with stadium PA announcements, club names or recognizable copyrighted chant melodies.

| Prio | Id(s) | What to look for | Best source / query (filter license = CC0) | Target spec |
|---|---|---|---|---|
| 1 | `crowd.bed` | Seamless stadium murmur, no PA, no single loud voices | freesound.org, query "stadium crowd ambience" / "football crowd loop" with `f=license:"Creative Commons 0"` | Stereo, 12–16 s loop, crossfaded loop point, -23 LUFS |
| 2 | `crowd.roar_1..2` | Goal cheer with natural rise and decay | freesound "crowd cheer goal", "stadium cheer" (CC0) | Stereo, 5–7 s |
| 3 | `crowd.ooh_1..2`, `crowd.aww_1..2` | Near-miss "ooh" and disappointed groan | freesound "crowd ooh", "crowd aww", "crowd disappointed" (CC0) | Mono or stereo, 1.5–2.5 s |
| 4 | `ref.whistle_short/long/triple` | Real pea or Fox40 whistle | freesound "referee whistle" (CC0) | Mono, 48 kHz |
| 5 | `ball.kick_1..4`, `ball.pass_1..3` | Leather ball strikes (hard and soft) | freesound "soccer ball kick", "football kick" (CC0) | Mono, ≤ 300 ms, trimmed to transient |
| 6 | `ball.glass_1..3` | Ball on plexiglass or rink boards (the arena walls) | freesound "ball hitting glass", "hockey boards", "plexiglass hit" (CC0); Kenney "Impact Sounds" (CC0, e.g. glass and soft impacts) | Mono, ≤ 400 ms |
| 7 | `ball.post_1..2` | Metal post "clang" | freesound "goal post hit", "metal pole hit" (CC0); Kenney "Impact Sounds" metal or plate impacts | Mono, ≤ 1.2 s |
| 8 | `ball.net_1..2` | Net swish or rattle | freesound "net swish", "soccer net" (CC0) | Mono, ≤ 600 ms |
| 9 | `crowd.applause_1..2`, `crowd.boo_1`, `crowd.whistles_1` | Applause; boos; fan whistling | freesound "applause stadium", "crowd boo", "crowd whistling" (CC0) | Stereo, 3–6 s |
| 10 | `crowd.claps`, `crowd.chant_ole`, `crowd.drum` | Rhythmic clapping, generic "olé", bass drum | freesound "rhythmic clapping crowd", "ole crowd", "stadium drum" (CC0); synth fallback exists | Loops of 4–8 s |
| 11 | `keeper.catch`, `keeper.punch`, `body.slide`, `body.thud` | Glove slap, punch, grass slide, body impact | freesound "glove catch", "punch", "slide grass" (CC0); Kenney "Impact Sounds" (punch and soft impacts, footstep on grass) | Mono, short |
| 12 | `ui.*` | Click, hover, confirm, back, error, toggle | **Kenney "Interface Sounds"** and **"UI Audio"** (both CC0) | Mono, short |
| 13 | `pu.*` accents | Sci-fi zaps, force fields, power-ups | **Kenney "Sci-Fi Sounds"** and **"Digital Audio"** (CC0) | Mono, short |
| 14 | `music.stinger_win/lose/draw/levelup` | Short jingles | **Kenney "Music Jingles"** (CC0) | ≤ 4 s |
| 15 | `music.menu`, `music.draft` | Neon synthwave or electronic loop | OpenGameArt.org advanced search with License = CC0, Type = Music (tags: synthwave, electronic, menu) | Stereo, 60–120 s, streamed |
| 16 | `announcer.en.*` (optional) | "Ready", "Go", "Game over" (English only) | **Kenney "Voiceover Pack"** (CC0) | Mono |

**Processing** (dev-only script, e.g. `scripts/audio-build.mjs`; ffmpeg is not a runtime dependency):
- Trim, then loudness-normalize: one-shots to -16 LUFS, beds to -23 LUFS.
- Resample to 48 kHz. One-shots in mono.
- Encode two formats:
  - `.webm` (Opus, 48 kbps mono / 96 kbps stereo)
  - `.m4a` (AAC, 64 / 128 kbps) as the Safari fallback
- Loops get an equal-power crossfade baked in.

**Budgets:**

| Tier | Compressed size | Contents |
|---|---|---|
| 0 | n/a (synth only) | — |
| 1 (match start) | ≤ 700 KB | bed, excited, 2 roars, ooh/aww, whistles, 4 kicks, glass, post, net |
| 2 (idle) | ≤ 1.2 MB | chants, applause, boos, keeper/body, power-up accents, UI |
| Music | ≤ 2.5 MB | streamed, never decoded |

**Memory:** decoded PCM is float32, so 1 s mono at 48 kHz is about 192 KB, and a 16 s stereo bed is about 6 MB. Keep total decoded audio ≤ 25 MB (≤ 12 MB on quality `low`, where only one bed variant is kept).

#### 4a.6 Lazy loading, streaming and fallback (`samples.js`)

```js
// manifest entry (pure data, manifest.js)
"ball.glass": { files: ["ball/glass_1", "ball/glass_2", "ball/glass_3"], tier: 1, gain: 0.9,
                pitchJitter: 0.05, synth: "glass", credits: ["freesound:<id>", "..."] }
```

**Loader:**
- **Format pick, once:** `canPlayType('audio/webm; codecs="opus"')` → `.webm`, otherwise `.m4a`. Import URLs through Vite (`import url from "./assets/ball/glass_1.webm?url"`) so files are hashed under `/assets/`. The Node server already serves those with `cache-control: immutable` (`server/index.js:40-42`).
- **Fetch:** `fetch(url)` → check `res.ok` **and** `content-type` does not start with `text/html`. The server's SPA fallback returns `index.html` with status 200 for missing files (`server/index.js:36`). Then `arrayBuffer()` → `ctx.decodeAudioData()`, which goes into `Map<id, AudioBuffer[]>`.
- **Errors:** any failure (network, decoding, offline, CSP) marks the id as `failed` and **`play()` uses `synth[entry.synth]`**. The game never waits for a sample.
- **Tiers:**
  - Tier 1 starts right after the first `unlock()` inside a match view.
  - Tier 2 uses `requestIdleCallback`, or `setTimeout` at 2 s.
  - UI sounds load on the first menu interaction.
  - Saver mode: `navigator.connection?.saveData` and quality `low` skip Tier 2.
- **Concurrency:** at most 3 parallel fetches, deduplicated by id. A sample that arrives during a match is used from the next trigger on; a bed that arrives later crossfades in over 2 s.
- **Music:** an `<audio preload="none">` element routed through `createMediaElementSource()` into the music bus, so it is streamed and costs no decoded memory.
- **Server work needed for samples and music:**
  - Add `.webm: audio/webm`, `.m4a: audio/mp4`, `.mp3: audio/mpeg`, `.ogg: audio/ogg`, `.opus: audio/ogg` to `MIME` (`server/index.js:15`). Today they would be served as `application/octet-stream` with `nosniff`.
  - Add byte-range (206) support. The server uses `readFile` with a single 200 response (L38-43), and Safari refuses to play media elements without Range support.
- **CSP** (`server/index.js:20`, `default-src 'self'`):
  - Samples must be same-origin (no runtime CDN); `fetch` falls under `connect-src 'self'`.
  - An AudioWorklet, if ever used, must be a static same-origin file (`script-src 'self'`; no blob modules).
  - `blob:` media URLs are blocked (`media-src` inherits `'self'`).
- **PWA (W-043):** add Tier 1 audio to the precache, or to a cache-first runtime cache, so the solo offline mode keeps its full sound.

#### 4a.7 Settings (backward compatible)

```js
DEFAULT_SETTINGS += {
  muted: false,                 // + "M" hotkey in matches
  audio: { music: 0.5, sfx: 0.9, crowd: 0.8, ui: 0.6 },   // `volume` stays the master (migration-free)
  voice: true,                  // existing key = commentary voice on/off
  subtitles: true,              // W-041
  commentaryVolume: 0.9, voiceRate: 1.1, voiceFr: null, voiceEn: null,   // W-041 (voiceURI per language)
  barks: "few",                 // "off" | "few" | "all"
  muteWhenHidden: true,
  reducedAudio: null,           // null → follows reducedFxOn(settings); true: -4 dB peaks, no random chants, barks capped to "few"
}
```

- **UI:** the Settings audio card gains a mute toggle, per-bus sliders, a "Test" button (plays a kick and a short line), and voice pickers listing `speechSynthesis.getVoices()` filtered by language.
- **Pause menu:** the in-match pause menus get a mute toggle and the master slider (the Manager has none today).
- **Live updates:** `arenaView.setSettings` and the Manager view must forward these to the engine.

### 4b. Commentary queue (W-041) and per-character voices

#### 4b.1 Pure commentary queue (`src/audio/commentary.js`)

```js
export const PRIO = { GOAL: 100, PENALTY: 80, FREEKICK: 80, SAVE: 60, POWERUP: 50, POST: 40, TACKLE: 20, SKILL: 20, FOUL: 20, INTERCEPT: 20, PASS: 10, MISS: 30 };
export function createCommentaryQueue({ minGapMs = 2500, ttlMs = p => (p >= 100 ? 8000 : p >= 60 ? 4000 : 2500), max = 3 } = {}) {
  // state: queue[], current {item, startedAt} | null, lastKey, lastText, lastStart
  return {
    push(item /* {prio, text, speech, key: "c:d:i", at} */) → { preempt: item.prio >= 100 && current?.item.prio < 100 },
    next(now, { speaking }) → item | null,   // highest prio, not expired, not == last key/text,
                                             // now - lastStart >= minGapMs, !speaking (unless preempt)
    started(item, now), ended(now), clear(),
  };
}
export const subtitleMs = text => Math.min(7000, Math.max(2500, 1500 + 55 * text.length));
```

- **No interruption except goals.** A goal calls `cancel()` and is spoken at once (the Arena allows a 6.2 s goal pause, `sim.js:14`).
- **Old lines are dropped** through their TTL instead of being spoken late. If more than `max` lines are waiting, the lowest priority is dropped.
- **No repeats:** a line with the same `key` (or the same normalized text) as the previous line is skipped. If it is the only candidate, pick another index from the same pool with `narrKey` on the client.
- **Subtitles are always fed**, whatever the voice setting or availability. They show bottom-centre, one line, with an `aria-live` region.
- **Speed:** in the Manager at ×2 or ×4, only priorities ≥ 60 are queued.
- **Context lines (optional, i18n templates, not new narration content):** equalizer, go-ahead goal, brace or hat-trick (from per-match goal counts), last-minute goal (`clock < 15 s`), final whistle with the score.
- **`toSpeech(text, lang)`** (pure, `speech.js`):
  - Strip `\p{Extended_Pictographic}`, `️` and `‍`.
  - Fix screaming words: `\bBU+T\b` → "Buuut", `\bGO+A+L\b` → "Gooal".
  - Rewrite symbols: "→" → ","; " * " → " étoile " / " star "; "()" removed; " = " → " égale " / " equals "; "×" → " fois " / " times ".
  - Scores: "1-0" → "un à zéro" / "one-nil" via regex `\b(\d)-(\d)\b`.
  - Display text is unchanged, as W-041 requires.

#### 4b.2 `speechSynthesis` adapter (`voices.js`) and known quirks

- **Voice pool:**
  - Load on `voiceschanged`, and also poll `getVoices()` for up to 2 s (Chrome fills it asynchronously).
  - `scoreVoice(v, lang)` adds +40 for an exact region match (fr-FR / en-GB), +20 for the same base language, +15 for `/natural|neural|online|premium|enhanced|google/i`, +8 for `localService` (lower latency for barks) and +6 for a male-name hint (`/henri|paul|thomas|remy|guy|ryan|daniel|george|arthur|male/i`). It subtracts 50 for novelty macOS voices (`/bad news|bells|whisper|zarvox|bubbles|cellos|organ|trinoids/i`).
- **Commentator voice:** the user's `voiceFr`/`voiceEn` choice (stored as `voiceURI`), otherwise the best-scoring voice.
- **Player voices:** `hash(charId) % min(4, pool.length)` over the remaining ranked voices, then per-character pitch and rate. Pitch and rate support varies by engine (some Android and online voices ignore pitch), so they are best effort.
- **Quirks to handle:**
  1. Keep a module-level reference to the current utterance. Chrome can garbage-collect it, and then `onend` never fires.
  2. After `cancel()`, call `speak()` in a `setTimeout(0)`. Same-tick cancel then speak can drop the utterance in Chrome.
  3. Keep lines under about 200 characters. Long utterances on Google voices stop after about 15 s.
  4. iOS Safari: prime with an empty utterance inside the first gesture (in `unlock()`).
  5. Add a 12 s watchdog in case `onend` or `onerror` never fires.
  6. `speechSynthesis` cannot be routed through WebAudio, so it gets no reverb or pan. Barks use utterance `volume` 0.6–0.8; the commentator uses `commentaryVolume`.
- **Ducking:** `onstart` → `audio.duck(true)` (crowd ×0.55, music ×0.35). `onend` / `onerror` / watchdog → `duck(false)`.
- **Gating:** speak nothing when `muted`, when `volume === 0`, or when the tab is hidden. Pause the queue (`speechSynthesis.pause()` or cancel) while the solo pause menu is open.

#### 4b.3 Per-scientist voice profiles (pure data, e.g. `shared/data/voices.js`; deterministic)

**Formula:**
- `pitch = clamp(1 + (1.84 − taille) × 2.2 + p.adj, 0.7, 1.35)`, where `taille` is the height in `enrichment.js`.
- `rate = base(profil) + poste adj`, with base 0.97 for Spécialiste, 1.04 for Équilibré, 1.18 for High risk-high reward.

All 16 scientists are men, so prefer male voices.

| id | Height (m) / role / profile | pitch | rate | vol | Character note |
|---|---|---|---|---|---|
| roland | 1.88 Def / Spéc. | 0.80 | 0.94 | 0.85 | Deep, slow ("Le mur de code") |
| loic | 1.78 Att / Spéc. | 1.12 | 1.08 | 0.8 | Crisp, precise |
| david | 1.75 Wing / High-risk | 1.22 | 1.25 | 0.8 | Hyper, quick |
| thibault | 1.80 Mid / Équilibré | 1.05 | 1.02 | 0.8 | Neutral ("pH 7") |
| henry | 1.92 Def / Spéc. | 0.76 | 0.92 | 0.85 | Authoritative ("Tour de contrôle") |
| romain | 1.95 Mid / Équilibré | 0.72 | 1.00 | 0.8 | Tallest, lowest |
| theo | 1.79 DM / Spéc. | 1.10 | 0.97 | 0.75 | Measured |
| franck | 1.83 Att / Spéc. | 0.90 | 1.05 | 0.9 | Booming ("Canon") |
| aurelien | 1.76 Wing / Spéc. | 1.16 | 1.12 | 0.8 | Sly |
| lucien | 1.86 Def / Spéc. | 0.95 | 1.00 | 0.8 | Even |
| joffrey | 1.74 AM / High-risk | 1.18 | 1.20 | 0.8 | Fast talker (banker) |
| yacine | 1.81 Att / High-risk | 1.06 | 1.15 | 0.95 | Showman, loud |
| djilani | 1.90 Def-GK / Spéc. | 0.80 | 0.93 | 0.85 | Calm guardian |
| mederic | 1.77 Wing / High-risk | 1.26 | 1.28 | 0.85 | Dynamite |
| guillaume | 1.80 DM / Spéc. | 1.02 | 1.06 | 0.8 | Hunter |
| patrice | 1.84 Def / Spéc. | 0.85 | 0.90 | 0.8 | Older (grey hair), deliberate |

#### 4b.4 Barks (short, ≤ 1.2 s, FR / EN; pure data plus builders)

| Kind | Trigger (Arena event / snapshot) | FR | EN |
|---|---|---|---|
| `call` | CALL event (`sim.js:241`, humans) or flag 64. For bots (cosmetic only): an open teammate ahead of the carrier, `> 6 m` from the nearest opponent | "Ici !", "Passe !", "Je suis seul !", "Dans la course !", "Deuxième poteau !" | "Here!", "Pass it!", "I'm open!", "In behind!", "Far post!" |
| `celebrate` | GOAL (scorer). Played **after** the commentary line if there is time left in the 6.2 s pause; otherwise shown as a bubble only | "Ouiii !", "Et voilà !", "{slogan} !" | "Yes!", "Get in!", "{slogan}!" |
| `thanks` | GOAL with `assist` → scorer to assister (bubble, spoken if idle) | "Merci {nom} !" | "Cheers, {name}!" |
| `powerup` | POWERUP: catchphrase = power-up name (FR or EN via `puText`). Occasionally (first use in the match, or 1 in 3) slogan + name, ≤ 45 characters | "Le mur de code ! Hotfix de Production !" | "The Wall of Code! Production Hotfix!" |
| `tackleWon` | TACKLE (winner) | "À moi !", "Merci bien !" | "Mine!", "Thank you!" |
| `fouled` | FOUL (victim) | "Arbitre !", "Hé !" | "Ref!", "Oi!" |
| `save` | SAVE (keeper; `catch` → confident, `parry` → relieved) | "Je l'ai !", "Ouf !" | "Got it!", "Phew!" |
| `skill` | SKILL `ok` with move in {nutmeg, roulette} (crowd "olé" layer too) | "Trop facile !" | "Too easy!" |
| `miss` | SHOT `onTarget:false` (shooter) | "Non !", "Raah !" | "No!", "Argh!" |

**Scheduler rules (`barks.js`, pure, testable):**
- **Never overlap the commentator:** skip if `speaking`, or if any queued commentary has priority ≥ 50 or is due within 1.5 s.
- **Rate limits:** 5 s global gap, 12 s per character, at most 1 pending bark, TTL 1.5 s.
- **Relevance:** keep barks from the controlled player, their teammates, the ball carrier and the scorer. In spectator mode, keep only players within about 15 m of the camera target.
- **Modes:** `barks: "few"` keeps call, celebrate and powerup. `"all"` adds the rest. `reducedAudio` caps to `"few"` with double gaps. `"off"`, `muted`, `volume === 0` and `voice` off silence barks.
- **Manager at ×2 / ×4:** celebrate and powerup only.
- **Fallback:** without `speechSynthesis`, or when skipped for gap reasons, show a 1.5 s **speech bubble** sprite above the avatar (reuse `tagSprite()`, `arenaView.js:60-68`) so barks remain visible and accessible.

### 4c. Fit with the mission

- **Manager on the Arena sim.** Once Manager matches run on `shared/action/sim.js`:
  - `MatchView`'s private sfx and speech block (`MatchView.jsx:68-70, 89, 98-106, 117`) should be **removed**, not ported.
  - `matchAudio.js`, owned by `arenaView` (or by a shared match container), becomes the single audio owner for both modes. This fixes B1.
  - Manager-only events (SUB, STRATEGY, TALK) map to applause and low-priority commentary through i18n templates.
- **"Pro Scientific Soccer" rebrand:** an optional menu stinger (Kenney "Music Jingles" or synth) and an app-level `AudioEngine` for menu music and UI sounds. The engine survives route changes and is unlocked once.
- **RPG progression:** XP tick-up (UI bus, pitch rising with the value), level-up jingle, cosmetic unlock reveal. Audio cosmetics are listed in §4a.4.
- **W-040 highlights:** reuse the replay scheduler from §3 (replay the event-log sounds with a low-pass "TV" filter, crowd roar at the goal timestamp).
- **W-053 golden goal / shootout:** the crowd hush and release layer (L7), plus a whistle for each penalty.

### 4d. Test plan (all pure, `node --test`)

- `commentary.test.js`:
  - Priority order and goal pre-emption.
  - Minimum gap of 2.5 s and TTL drop.
  - No immediate repetition by key or text.
  - The `max` cap.
  - Speed filter.
  - `subtitleMs` bounds.
- `speech.test.js`: `toSpeech` for every TTS-hostile line in both languages (all 298 narration lines pass without symbols such as `* → = × ()`); emoji stripping.
- `voices.test.js`: `scoreVoice` and assignment with fake voice lists (empty list, fr-CA only, novelty voices, Natural voices); determinism per `charId`; pitch and rate within bounds.
- `barks.test.js`: gaps, per-character cooldown, overlap guard against commentary, settings gates (`muted`, `volume 0`, `barks off`, `reduced`, speed ×4).
- `audioManifest.test.js`: each entry has a synth fallback that exists in `synth.js`, CC0 credits, an existing file in both formats, and stays within the tier size budget.
- `sfx.test.js`: `createSfx()` without `window` or `AudioContext` returns the full no-op API (`NOOP_NAMES` kept in sync with the real API).
- Browser smoke (W-032 scripts):
  - No exception without `speechSynthesis`.
  - Subtitles appear on a goal.
  - `AudioContext` is suspended when the tab is hidden.
  - A single `AudioContext` exists in the Manager 3D view.

---

## 5. Bugs (with evidence), separate from the suggestions above

| # | Severity | Evidence | Why it is a bug |
|---|---|---|---|
| B1 | **High** | `MatchView.jsx:68` creates its own `createSfx()`. `MatchView.jsx:84` creates `createArenaView()`, which creates a second one (`arenaView.js:42`). `MatchView.jsx:97` forwards adapter events to `v3Ref.current.pushSnapshot(r.snap, r.events)`. | In the Manager 3D view, every event is played twice: `arenaView.handleEvent` (`arenaView.js:135-161`) and `MatchView.jsx:103-106`. That means two goal horns and roars, and **two crowd beds** (`MatchView.jsx:117` plus `arenaView.js:347`) through two separate compressors, so the combined output is not limited and can clip. A missed shot gives up to **three kicks**: adapter SHOT at shot start (`managerAdapter.js:64`), adapter MISS→SHOT (`managerAdapter.js:60`, power 22), and `MatchView` `kick(0.8)` (L106). |
| B2 | Medium | `MatchView.jsx:68`: `createSfx(); … whistle("start")` runs right after creation. `ctx` is only created by `unlock()` (`sfx.js:22-45, 293-299`), and `live()` returns null while `ctx` is null (`sfx.js:48-50`). | The Manager kickoff whistle can never be heard. No SECOND_HALF whistle is handled in `MatchView`. In the Arena there is **no kickoff whistle at all**: the sim emits no KICKOFF event (only `SECOND_HALF` at `sim.js:187` is whistled, `arenaView.js:157`), and post-goal kickoffs are silent. |
| B3 | Medium (W-041 target) | `voice.js:6-7`: the global `if (now - last < 2500) return; …; speechSynthesis.cancel()`. | (a) Any line within 2.5 s of the previous one is **dropped**, including GOAL: a Manager SAVE spoken at `MatchView.jsx:102` (50 %) blocks a rebound goal line. (b) After 2.5 s, the next line **cuts** the current one, and lines average 72–77 characters (about 5–7 s), so goal lines are routinely truncated by a save or power-up line. |
| B4 | Medium | `voice.js:9`: `u.volume = 0.9`. Only `master.gain` follows `settings.volume` (`sfx.js:301-304`). | With the volume slider at 0, the commentary still speaks at 90 %. There is no global mute anywhere. |
| B5 | Medium | The crowd bed is an endless looping source (`sfx.js:247-269`). The Arena keeps calling `sfx.crowd(ex)` every frame, including after END under the EndScreen (`arenaView.js:347`; the view stays mounted, `ArenaGame.jsx:174-176`). The Manager keeps `MatchView` mounted for the report (`MatchView.jsx:169`) with the bed at its last level (≥ 0.11 gain). | Crowd hiss continues on end and report screens until the user leaves. It also continues in hidden tabs (there is no `ctx.suspend()`; `arenaView.js:200` only opens the menu) and during the solo pause. |
| B6 | Low | `ArenaGame.jsx:61` adds `pointerdown` and `keydown` listeners that call `v.unlockAudio()` on **every** event (no `once`). `unlock()` allocates a buffer and source each time (`sfx.js:297-298`). | During play, auto-repeat keydown (about 30 per second while holding a direction key) creates throwaway nodes continuously. It is wasteful, and `sfx` already self-unlocks (`sfx.js:53-55`). |
| B7 | Low | `sfx.js:279-285` schedules the roar hold and decay, but each later `crowd()` with a target change > 0.01 adds `setTargetAtTime(lvl, now, 0.6)` before the pending decay event (`arenaView.js:347` per frame; `MatchView.jsx:117` every 180 ms). | The goal swell of the bed is cut short as soon as the ball moves. Mostly hidden in the Arena because the ball rests in the net; visible in the Manager. |
| B8 | Low | `voice.js:10`: `getVoices().find(x => x.lang.startsWith(...))`. There is no `voiceschanged` handling. | The first line often uses the engine default (Chrome returns `[]` at first). The selection may be fr-CA or en-IN, or a novelty voice on macOS, and ignores better "Natural" or "Google" voices. |
| B9 | Low | `sfx.js:301-303`: linear `master.gain = volume`. | Perceived loudness barely changes over the top half of the slider. A dB or quadratic taper is expected. |
| B10 | Low (content) | `narrKey` falls back to the defaults for `arret` and `power_up` (`content.js:115-119`; no domain defines them). Default `arret` lines have no `{joueur}` (`narration.fr.js:357`, `narration.en.js:358`). | Saves and power-ups (spoken 50 % of the time in the Manager) rotate between 2 lines, and keepers are never named. This is repetitive. |
| B11 | Low | `MatchView.jsx:102, 105` handle `YELLOW` and `RED`. The engine no longer emits cards (`engine.js:530`). `click()` (`sfx.js:240-244`) is never called. The `createSfx` re-export in `src/three/visual/index.js:6` is unused. | Dead code that suggests features which do not exist. |
| B12 | Low | `ArenaGame.jsx:56` names the scorer via `init.slots[ev.slot]`, while the feed uses live `slots` (`ArenaGame.jsx:81`). `syncAvatars` supports `charId` changes (`arenaView.js:91`). | The spoken name can differ from the displayed name if a slot's character changes after init. |
| B13 | Low | The `settings.voice` label (fr/en L90) says goals only, but the Manager also speaks saves and power-ups (`MatchView.jsx:102`). | The UI text is inaccurate. |
| B14 | Low (latent, blocks samples and music) | `server/index.js:15` MIME map has no audio types, so audio is served as `application/octet-stream` with `nosniff`. Static files outside `/assets/` get `no-cache` without ETag or Last-Modified (L40-42), so they are re-downloaded every time. There is no Range (206) support (`readFile` with one 200, L38-43). Missing files fall back to `index.html` with 200 (L36). | Adding samples or music as-is would mean: Safari `<audio>` refuses the stream; repeated downloads from `public/`; and decode errors from HTML bodies, which need the `res.ok` / content-type guard in §4a.6. |
| B15 | Low | `ensure()` sets `ctx = null` in `catch` without closing a context that was already constructed (`sfx.js:24-42`). | An `AudioContext` can leak if graph construction throws after `new AC()`. Rare. |

**No audio tests exist** (`tests/` and `scripts/` contain no sfx, voice or speech coverage).

## 6. Suggested implementation order

1. **Quick fixes (small, safe):**
   - B1: in the Manager 3D view, silence one path. Either disable the arena-view sfx through an `options.audio === false` flag, or stop MatchView's sfx while `view3d` is on.
   - B2: add a kickoff whistle on the `kickoff → play` phase change; whistle Manager SECOND_HALF.
   - B4: apply volume to `u.volume` and skip speech when the volume is 0.
   - B5: fade the crowd on END, suspend on `visibilitychange`, muffle in pause.
   - B6: make `unlockAudio` listeners `once`.
   - Halftime = 2 blasts.
2. **W-041:** `commentary.js` (pure queue) plus `speech.js` (`toSpeech`) plus the `voices.js` adapter, subtitles UI, settings (rate, voice, subtitles), tests.
3. **Engine refactor:** singleton `engine.js` (buses, dB sliders, mute, ducking, reverb IR, pan) with `createSfx()` kept as a façade; synth upgrades (pink noise, post, glass, net, trap, pass derivation, skill-move sounds, power-up families).
4. **Crowd director** (L1–L8) with synth fallbacks only, so it can ship before any asset.
5. **Samples:** server MIME, Range and immutable path; manifest, credits and loader with Tier 1 and 2; then add CC0 assets in the priority order of §4a.5; W-043 precache.
6. **Barks:** profiles, scheduler, bubbles; then UI sounds, menu music and RPG audio cosmetics.
