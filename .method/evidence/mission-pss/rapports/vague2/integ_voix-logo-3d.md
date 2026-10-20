**Report: lot integ, stage 2/6 (I2 + I3)**

I2 and I3 are done and committed on `lot/integ` as `0503780`. `npm test` passes 649/649, the build is green, the render budgets are green at low, medium and high, and the stage-2 browser check passes 5/5 on port 8792.

### summary
**I2: player voices in 3D**
- **Bubble above the player:** `arenaView.showBubble(slot, text, ms)` shows a bubble above the player's name label for about 1.5 s.
  - All bubbles share one instanced layer, `createSpeechBubbles` in `src/three/visual/overlays.js`. It costs 1 draw call while a bubble is visible and 0 otherwise.
  - Bubbles fade in and out, and the pop animation is off under reduced effects.
  - Bubbles grow with camera distance (×0.7 to ×1.8) so they stay readable from the TV camera. Text wraps to at most 2 lines and is cut with "…".
- **Text mirror for screen readers:** new light module `src/audio/bubbleMirror.js` writes each line into a visually hidden `role="log"`, `aria-live="polite"` region inside the view.
  - Format is FR `Nom : « texte »` and EN `Name: “text”`, using new i18n keys `comm.bubbles` and `comm.bubble`.
- **Lip-sync:**
  - `voices.js` passes the speech engine's word-boundary events (`onboundary`) through.
  - The voice channel emits `onLip(slot, strength)` once per word of a player shout. It never does this for the commentator, and emits nothing when a voice gives no boundaries.
  - `useMatchCommentary` relays `onLip`. `arenaView.lipPulse` calls the new `avatar.mouthPulse`, which drives `anim.talk`: the mouth bones open ("O"), then spread ("S"), then close.
  - A new pulse is always shown for at least one frame. Without this, slow rendering (0.25 s steps) erased it before display; the browser check caught this.
- **Wiring:**
  - Arena (`ArenaGame.jsx`): `onBubble` and `onLip` are connected.
  - Manager (`MatchView.jsx`): in 3D, bubbles and lip pulses go to the 3D view. In the default 2D view, the bubble goes to a new `pitch.bubble(charId, text, ms)`, drawn above the player token, with its own text mirror.
- `window.__ll3d` gained `bubbles`, `bubble()`, `lip()` and `brand` for diagnostics.

**I3: brand in 3D**
- **New pure module `src/three/visual/brandTextures.js`:**
  - LED ribbon: the logo from `brandCanvas.js` plus formulas in the current language (new i18n keys `arena.led.goalDt` and `arena.led.chem`).
  - LED goal banner: "BUT !" or "GOAL!" by language, where it used to show both.
  - Centre-circle decal: the brand mark painted on the pitch, plus a glow layer.
- **Jumbotron idle screen:** a new `idle` mode in `jumbotron.js` shows the full logo, the tagline in the current language and both team names.
  - It shows until play first starts, and again after a rematch.
  - A spectator who joins mid-match never sees it.
- **`stadium.setBrandDrawer`** accepts a function, an object `{ mark, wordmark, lockup }`, or `null` (back to the PSS logo). It redraws the jumbotron, the LED ribbon and the centre circle.
- **Language change:** `setLabels` redraws the ribbon and the goal banner. The view also passes the brand explicitly when it creates the stadium.
- "LAB LEAGUE", "L'ARÈNE DU LABO" and the old "SCIENTIFIC FOOTBALL 5v5" texts are gone from the 3D textures.
- **Manager 2D watermark:** a faint brand mark in the centre circle and the name in the bottom-right margin. The logo code loads on demand, so the main bundle grows by only +3.5 KB raw / +1.5 KB gzip, for the bubble and mirror code.

### evidence (2026-10-20, Claude (agent))
- **Tests:** `npm test` gives 649 pass, 0 fail, 160 s (`scratchpad/integ-s2/npmtest-final.log`).
  - A run made while Chrome and the budget script were loading the machine had one failure: `audio-resources.test.js` "son du match en attente du moteur". I did not change that test or `matchAudio.js`. It passed 3/3 on its own and in the clean full run.
- **Build:** `npm run build` is green; `index` is 460.18 kB (gzip 147.89).
- **Render budgets:** with `PORT=8792 node scripts/test-server.mjs` running, `SMOKE_SLOW=2 node scripts/render-budget.mjs http://localhost:8792 <ev>/budget low,medium,high arena,manager` exited 0 (`integ-s2/budget.log`).

  | Tier | Arena max calls / triangles | Manager max calls / triangles | Budget |
  |---|---|---|---|
  | low | 65 / 115.8k | 70 / 123.7k | 90 / 150k |
  | medium | 94 / 212.9k | 92 / 228.9k | 110 / 250k |
  | high | 105 / 390.6k | 109 / 411.5k | 130 / 450k |

- **Browser check:** `SMOKE_SLOW=2 node scratchpad/integ-s2/verify-s2.mjs http://localhost:8792 <ev>` passed 5/5 with no console errors (`integ-s2/verify-final.log`, `<ev>/verify-s2.txt`). It uses a speech stub that fires word boundaries.
  - Arena, brand: the jumbotron is idle at kick-off and live after. The LED ribbon and goal banner are FR, then EN after switching `<html lang>`.
  - Arena, voices: real shouts produce bubbles and the mirror log. There were 8 word boundaries, which produced lip pulses, and the mouth showed "O". A bubble costs exactly +1 draw call (63 vs 62).
  - Manager 2D: watermark plus a real bubble and a mirror line (`Joffrey : « Loi des Grands Nombres ! »`).
  - Manager 3D: the jumbotron is live (no idle), real shouts are routed to the 3D view, and the 2D log is no longer fed.
  - Lip pulses in Manager 3D were seen in 2 of 3 runs (2 and 3 pulses). In the final run the only 3D shout was shown but not spoken.
  - Screenshots in `<ev>` (all JPEG under 200 KB): `a1-jumbotron-idle-fr`, `a2-led-ribbon-fr`, `a3-centre-decal`, `a4-jumbotron-live-fr`, `a5-led-ribbon-en`, `a6-bubble-3d`, `a6b-bubble-3d-tv`, `a7-arena-screen-bubble`, `m1-manager-2d-watermark-bubble`, `m2-manager-3d-bubble`, `m3-manager-3d-tv-bubble`.
- The test server is stopped and port 8792 is free.

### tests
- **New:**
  - `tests/integ-voices3d.test.js` (8 tests): text wrapping; the bubble layer's life cycle, draw calls, position and distance scaling; the screen-reader mirror (FR/EN, size limit, removal); lip pulses with and without word boundaries, muted, and not for the commentator; `bindMatchCommentary` relaying `onLip`; the avatar mouth going O → S → N under slow rendering; the 2D Manager bubble and mirror.
  - `tests/integ-brand3d.test.js` (8 tests): LED ribbon FR/EN; goal banner; jumbotron idle; centre decal; full stadium under Node with a recording canvas (no old name, no French text in EN); idle rules; `setBrandDrawer` redrawing all three surfaces; Manager 2D watermark position.

### cross-lot edits
- `src/three/visual/avatar/anim.js` and `src/three/visual/avatar.js` (render lot): `talk` / `mouthPulse` and the `mouth` / `talking` getters.
- `src/three/visual/overlays.js`: `createSpeechBubbles` appended (owned by integ in wave 2).
- `src/audio/voices.js`, `commentator.js`, `useCommentary.js`: `onboundary` / `onLip` wiring.
- `src/i18n/fr.js` and `src/i18n/en.js` (ui lot in wave 2): 4 keys each.
- `README.md`: one brand-guide bullet about the 3D and 2D brand.
- `MatchView.jsx` and `ArenaGame.jsx`: commentary-hook wiring only.

### open issues / not done
- Lip-sync on real voices is not verified. Many online voices fire no word boundaries; the mouth then stays still, which is the intended no-op. Local Windows voices should fire them. Checking real voices per OS is a PO task.
- The crowd card tifo still has a plain white centre instead of the logo. It is per-seat instanced colour and out of I3 scope.
- `__shot3d` close-ups bypass post-processing, and bubble size is computed from the game camera, so the TV-angle close-up (`a6b`) shows a small bubble. `m3-manager-3d-tv-bubble` is the real broadcast view.
- I4, I5 and the full I7 smoke list are for later stages.

### commit
`lot/integ` at `0503780`, not pushed.

Files are in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/`:
- **Evidence** (`<ev>` = `evidence/integ/s2/`): the screenshots above, `verify-s2.txt`, `budget/`
- **Logs and script** (`integ-s2/`): `npmtest-final.log`, `budget.log`, `verify-final.log`, `verify-s2.mjs`