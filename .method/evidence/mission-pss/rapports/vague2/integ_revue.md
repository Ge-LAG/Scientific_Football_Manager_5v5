```json
{
 "verdict": "The lot meets most of its criteria, but two medium bugs are open: switching the Manager from the 3D view back to 2D drops a goal horn the view has received but not yet played, and remapping any key silently fixes the mute shortcut to one physical key. Both were reproduced and the code was not modified. On the HEAD commit (c5ed910, worktree clean), `npm test` passes 663/663 in 182 s, `npm run build` is green (index 460.97 kB), and a fresh `scripts/smoke-audio.mjs` run on port 8792 with SMOKE_SLOW=2 passes 15/15 with no console errors (log: scratchpad/integ-s5/smoke-audio.log).\n\nI added three browser checks on port 8792:\n- **Manager report jingle:** plays \"win\" on a forced 1-0 (evidence/integ/s5/jingle.txt).\n- **Switching between the 2D and 3D views (toggle.txt):** one AudioContext, one audio owner and no leaked bubble log, but only 5 horns for 6 goals.\n- **Switching to 2D right after a 3D goal (toggle3.txt):** the horn was lost in 2 rounds out of 2.\n\nWhat I checked and found clean:\n- **Files the lot must not touch:** `sim.js`, `bot.js`, `ai/*`, `tactics.js`, `cameraRig.js`, `input.js`, `padNav.js` and `.method/` are unchanged, so the tactics calibration lock, D-001 and the controls are intact.\n- **Product rules:** no cards and no stat-budget change.\n- **Old audio façade:** no `createSfx` or `sfx.js` left anywhere.\n- **Language parity:** the FR and EN catalogues have the same keys.\n- **Tests:** no source-text-grep tests; the drill message checks its type against a fixed list and is accepted only in training rooms.\n\nThe other findings are low: an audio burst after a short tab switch, a horn delay while the 3D view starts, a training free kick that no longer whistles, a late half-time line, one FR wording slip, drill buttons that are mouse-only in practice, merge risk, dead code and test gaps.",
 "findings": [
  {
   "severity": "medium",
   "title": "Switching the Manager from 3D back to 2D drops events the 3D view received but has not played yet, including the goal horn",
   "file": "src/three/arenaView.js",
   "line": 859,
   "criterion": "I1: one audio owner per match, one horn per goal (fix of audio bug B1); audio-integration.md §3",
   "detail": "While the 3D view is shown (`toView` true, MatchView.jsx:155), the page stops feeding the match audio. It only passes `END` at receipt (MatchView.jsx:171-172). The view queues the other `aev` events in its render timeline and plays them about 150 ms later, more on a slow machine. In `dispose()`, a view that does not own the audio only switches off the replay filter (arenaView.js:859). Events already queued but not yet rendered are thrown away, and they never reach the shared `createMatchAudio`: goal horn and roar, foul and half-time whistles, kicks, crowd reactions. Browser reproduction (scratchpad/integ-s5/toggle3.mjs, evidence/integ/s5/toggle3.txt), Manager ×1, local room: force `sim.goal(1)` while in 3D, wait until `__ll3d.latest.ph === \"goal\"`, then click 'Vue tactique' about 0.17 s later. The horn count did not move (0→0, then 1→1) in both rounds, giving 1 horn for 3 goals. In the free-play toggle run (toggle.txt) 6 goals produced only 5 horns. No test covers handing the feed back from the view to the page; tests/audio-manager.test.js feeds both paths by hand. Fix: on dispose, a non-owning view should pass its unplayed, non-late timeline events to `audio.event` (they are de-duplicated by id). Alternatively, the page could always feed `aev` at receipt, as it already does for END."
  },
  {
   "severity": "medium",
   "title": "Remapping any key silently turns the mute shortcut into a fixed physical key, which breaks M when the keyboard layout was guessed wrong",
   "file": "src/audio/hotkey.js",
   "line": 23,
   "criterion": "I6: mute as a bindable action whose default is KeyM; wave-1 behaviour of the M shortcut (works on every layout by the typed letter)",
   "detail": "When any action is remapped, ControlsPanel saves the whole resolved key map (`set({ keys: { ...b.keys, [action]: list } })`, src/ui/ControlsPanel.jsx:74). That map includes `mute: [muteDefaultCode(layout)]` (controls.js:123). From then on, `muteBinding` sees `custom: Array.isArray(controls.keys.mute) === true` (hotkey.js:23), and the shortcut is matched by physical key code instead of the typed letter 'm'. The layout is only guessed from `navigator.language` when the Keyboard API is missing (Firefox, Safari), or comes from a manual setting. Reproduced with scratchpad/integ-s5/mute-remap.mjs, using the 'arrows' preset and only Shoot remapped to KeyG:\n- Layout guessed 'azerty' on a real QWERTY keyboard: before the remap QWERTY M mutes (true); after it, mute is stored as `Semicolon` and QWERTY M no longer mutes (false). The settings label still shows 'M'.\n- Layout 'qwerty' on an AZERTY keyboard: after the remap the AZERTY M key (Semicolon) no longer mutes.\n- Changing the layout setting later does not move the stored code.\nThe user sees nothing, and no test covers 'another action was remapped'. Suggested fix: count mute as custom only when its own value differs from the default for the layout, or have ControlsPanel save only the action that changed."
  },
  {
   "severity": "low",
   "title": "The new 4-second rule for late events plays up to 4 s of stored sounds at once when the tab becomes visible again, with no matching visuals",
   "file": "src/audio/matchAudio.js",
   "line": 175,
   "criterion": "I1 and audio-integration §2.3 (late events stay silent); eventTimeline.js design note: no burst of stored effects or sounds",
   "detail": "`eventAudioRoute` now sends late events (more than 1 s behind) to the live audio when `lag <= 4 s` and `document.hidden` is false (arenaView.js:276). After a short tab switch the timeline still holds every event of the hidden period, and the first visible frame fires them all with `hidden=false`. Reproduction (scratchpad/integ-s5/late-burst.mjs, real `createEventTimeline` and `eventAudioRoute`, 12 events spread over 3.5 s while hidden): all 12 are sent to the audio in the same frame, including a GOAL, a FOUL, two SHOTs and a POST. 9 of them are flagged late, so their visuals are skipped (`fx = !late`). This contradicts eventTimeline.js:28-30 and the rule's own comment ('pas de salve de sons accumulés au retour sur l'onglet'). When 'mute when the tab is hidden' is off, it is worse: rendering stops while hidden, but `audio.frame(snap)`, now also called at receipt, keeps playing kickoff whistles and pass and trap sounds while goal and kick sounds wait for the burst. With the default setting, whether the burst is heard depends on how fast the AudioContext resumes. Suggested fix: apply the 4-second allowance only while the page has stayed visible, for example by resetting it on `visibilitychange`."
  },
  {
   "severity": "low",
   "title": "While the Manager 3D view is starting, goal horns are held until its first frame (8 s late on software rendering) while the commentary has already announced the goal",
   "file": "src/pages/manager/MatchView.jsx",
   "line": 155,
   "criterion": "I1 and I5: Manager 3D sound in sync with the picture and commentary",
   "detail": "The page stops feeding the audio as soon as `v3Ref.current` exists and the snapshot carries `s.arena`. The view, though, plays events only at render time, and its first frames can take seconds while shaders compile. Browser check (scratchpad/integ-s5/toggle2.mjs, evidence/integ/s5/toggle2.txt): a goal forced right after the view was created was horned 7.9 s later (forced at 22834 ms, horn at 30772 ms), and 3.9 s later in the second round. Meanwhile `comm.event(ev)` runs at receipt, so the spoken 'BUT !' comes seconds before the horn and roar. Real GPUs shorten the delay but do not remove it. Suggested fix: keep feeding from the page until the view reports that it has rendered a frame."
  },
  {
   "severity": "low",
   "title": "Training free kick ('↻ Rejouer') no longer starts with a whistle",
   "file": "src/three/arenaView.js",
   "line": 337,
   "criterion": "No regression in wave-1 training and audio feedback (W-039 set-piece drills)",
   "detail": "Before the lot, arenaView played `sfx.whistle(\"foul\")` on FREEKICK and PENALTY. Now the view routes every event through `planEvent`, where FREEKICK is silent ('sifflé par FOUL', matchAudio.js:100). Drill free kicks are started by `ArenaRoom.drill` → `sim.startSetPiece` without any FOUL event, so the free-kick drill now starts in silence. Penalties still get the delayed long whistle. Minor, but it is a regression of existing behaviour, and no test covers drill set-piece sounds."
  },
  {
   "severity": "low",
   "title": "New hold rule: the half-time score line can now be spoken up to about 17 s late, during the second half (shared queue, so the Arena is affected too)",
   "file": "src/audio/commentary.js",
   "line": 33,
   "criterion": "W-041 A2: priority queue with TTL drop",
   "detail": "Lines with priority ≥ `HOLD_PRIO` (85: goal, half-time, full-time) no longer age while they wait behind a line they cannot interrupt, up to TTL + `MAX_HOLD_MS` (12 s). Stage 4 measured a worst case of a half-time line said 16.8 s late at Manager ×4, early in the second half. A half-time score announced while play has restarted is misleading. Before, the line was dropped, which was also bad. Separately, waiting time is lost when a goal pre-empts the current line, because `ended()` is never called for the pre-empted line. Needs a PO decision. Possible options: drop HT/FT lines once the phase has changed, or cap the hold for HT at the start of the second half."
  },
  {
   "severity": "low",
   "title": "French text points to 'Réglages › Commandes', but the settings section is titled 'Contrôles'",
   "file": "src/i18n/fr.js",
   "line": 92,
   "criterion": "FR/EN parity and correctness of UI text",
   "detail": "`settings.muteKeyNone` (FR) reads 'Aucun raccourci pour couper le son (à affecter dans Réglages › Commandes)'. The visible heading of that Settings section is `settings.controls` = 'Contrôles' (Settings.jsx:36), so a French player is pointed to a section name that does not exist. The English text ('Settings › Controls') matches its heading."
  },
  {
   "severity": "low",
   "title": "New drill buttons are mouse-only in practice: no keyboard or gamepad path during play, and not tested",
   "file": "src/pages/arena/ArenaGame.jsx",
   "line": 256,
   "criterion": "Accessibility; wave-1 W-060 A2 (gamepad UI navigation works across the app)",
   "detail": "The '↻ Situation' buttons are plain buttons in the training panel. While playing, input.js prevents Tab (GAME_KEYS, input.js:9/65) and the game owns the gamepad, so keyboard-only and gamepad players cannot reach them. At best they can open the pause menu and try to Tab out of it; this path was not verified. With the mouse camera, pointer lock must be released first. Stage 3 states that gamepad access was neither added nor tested. This does not break W-050's written criteria, but it shuts out keyboard and pad players. A bindable or pad shortcut for 'replay the drill' would close the gap."
  },
  {
   "severity": "low",
   "title": "Edits to files owned by the ui lot running in parallel are a merge-conflict risk",
   "file": "src/ui/ControlsPanel.jsx",
   "line": 10,
   "criterion": "Wave-2 file ownership (ui owns src/ui/**, src/pages/** visual, src/i18n/*)",
   "detail": "The lot changed ui-owned files that the ui lot is restyling at the same time: `src/ui/ControlsPanel.jsx` (mute row, KEY_ONLY_ACTIONS), `src/pages/Help.jsx` (CONTROLS = HELP_ACTIONS), and `src/i18n/fr.js` / `en.js` (13 keys). It also changed `scripts/smoke-input.mjs` (owned by the controls lot) and render modules (`avatar/anim.js`, `avatar.js`, `render/avatarState.js`, `render/matchMoments.js`). All of these are declared as cross-lot edits and kept small, but merging them in after the ui lot will likely conflict in ControlsPanel, Help and the i18n catalogues. Rerun i18n parity and smoke-input N1–N3 after merging."
  },
  {
   "severity": "low",
   "title": "Leftover dead code: voice.js `speak()` and commentator.js `sayLegacy` have no callers in the app",
   "file": "src/audio/voice.js",
   "line": 10,
   "criterion": "I1 / audio B11 (remove wave-1 façades once both call sites are migrated)",
   "detail": "After the migration, nothing in src/ calls `speak()`/`stopSpeaking()` (voice.js) or `sayLegacy` (commentator.js:344). Only tests/audio-commentator.test.js:244 still exercises it, and that test is still titled 'façade historique speak() (MatchView en vague 1)'. Stage 1 left them on purpose as out of scope. Removing them, or marking them deprecated, would finish B11 the same way `createSfx` was removed."
  },
  {
   "severity": "low",
   "title": "Test gaps: MatchView's split between page and 3D-view feeding is untested, and the 2D bandwidth assertion was weakened",
   "file": "tests/manager-room.test.js",
   "line": 64,
   "criterion": "Definition of done: behaviour tests for new behaviour",
   "detail": "(1) No test drives MatchView's routing: page vs view feed (`toView`), END at receipt, SUB from `m.ev`, switching views mid-match. tests/audio-manager.test.js:138 imitates the two paths by calling `audio.event` by hand. That is how the 3D→2D horn loss above went unnoticed; it shows up only in a browser. (2) In manager-room.test.js the check that the 2D snapshot is lighter now compares against a size built from `{ ...s2, arena: sim.snapshot() }` instead of a real 3D message. The `aev` that 2D now always sends is not counted anywhere, so the '< 1 % of traffic' claim is not asserted."
  }
 ]
}
```
