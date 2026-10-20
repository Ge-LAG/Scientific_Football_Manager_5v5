**Stage 3/7 report: lot `ui` (W-062 A5, W-049 A2, W-052)**

Stage 3 is done and committed as `f17f257` on `lot/ui`. A5 (scientist cards), W-049 A2 (end-of-match challenge recap) and W-052 (draft synergy badges, game plans, B3 fix) are all in. `npm test` passes 687 of 687 (668 before, plus 19 new) and `npm run build` is green. One `smoke-browser` run failed a camera step and the rerun passed.

## summary

**A5 – Scientist cards** (`src/ui/ScientistCard.jsx`, pure logic in `src/ui/cardModel.js`)
- **Format:** sizes S, M and L in a 5:7 ratio. Card widths are in rem, so they follow the text size; content is sized in `cqw`. A container query compacts any card narrower than 180 px (S cards, M cards in the phone grid).
- **Face:**
  - frame in the domain colour gradient, plus a `foil` prop (none, bronze, silver, gold, holo) that is purely visual;
  - best-role fit in %, with no overall rating, plus the role code (GB/DEF/MIL/ATT, GK/DEF/MID/FWD in English);
  - SVG archetype icon and domain emblem (17 new icons; the archetype badge also switched from emoji to SVG);
  - "custom stats" marker;
  - six stats VIT FIN DRI VIS TAC FOR (SPD FIN DRI VIS TAC STR in English), using the player's own distribution; goalkeepers show RÉF/REF instead of FOR/STR;
  - the two equipped power-ups.
- **Back:** a "Flip" button shows the adapted bio and all four power-ups.
- **States:** hover tilt with a holographic sheen (off under reduced effects and on touch screens), selected, taken (greyed out with a lock), mine (cyan ring).
- **Accessibility:** the face is decorative for screen readers. The link or button that covers the card carries a full spoken summary, and the flip button sits beside it, never inside it.
- **3D portraits:**
  - `src/ui/headshot.js` handles the key (scientist + validated look + jersey colour + version), the memory cache, IndexedDB `ll.headshots` (64 entries, oldest dropped first) and a one-at-a-time render queue. Cards only ask for a portrait when they come near the screen.
  - Without WebGL, or if the renderer fails to load, cards keep their initials and nothing is retried.
  - `src/ui/headshotRenderer.js` is loaded on demand: one offscreen WebGL context, 320 px WebP output, released after 8 s idle. Three.js stays out of the initial bundle.
- **Where it is used:**
  - Scientists page (M); this replaces `PlayerCard`, which I removed.
  - Home carousel (S) and scientist of the day (M, holo).
  - Draft pool (S).
  - Arena lobby picker: S cards, with an M card for the chosen scientist. It now shows the player's own stats (an A7 item).
  - Line-up bench (S).
  - Man of the match: M gold in the Manager report, S gold on the Arena end screen.
  - Player page (L).

**W-049 A2 – End-of-match recap**
- `diff(before, after)` is a pure function in `shared/challenges.js`. It returns the challenges that moved (from, to, target, completed during this match), the streak before and after, and how many remain.
- `recordMatchResult` now returns this recap. A match is counted once, and its recap is kept so a re-opened end screen shows it again.
- The new `ChallengeRecap` box appears in the Manager report's result card and on the Arena end screen. Spectators and training see nothing.
- The Arena end screen is laid out again: man-of-the-match card and recap on the left, score table on the right, so it fits in 900 px.

**W-052 – Draft synergies, game plans, B3**
- **Synergy badges:** `potentialSynergies(picks, candidate, resolve)` is a pure function in `shared/data/enrichment.js`.
  - "activate" means this recruit completes a synergy for the first time; "strengthen" means the synergy is already possible and the recruit adds depth.
  - The interdisciplinary synergy counts as "activate" when the recruit brings the fifth distinct domain.
  - Draft cards show a lime or cyan badge, and the screen reader summary says it.
- **Game plans** (`src/pages/manager/gamePlans.js`):
  - Three slots stored in `ll.tactics`; inherited keys like `__proto__` or `constructor` are refused.
  - Applying a plan keeps each preferred starter in their position if they were drafted. Open positions go to the best remaining scientist for that role.
  - A "Game plans" card on the line-up screen offers save, apply and clear for each slot.
- **B3 fix:** the line-up screen remembers in sessionStorage (`ll.setupSync`, per room and side) that it has already sent the line-up. After that, when the screen is reopened, the server's state wins. The club's preferences only apply before the first send.

## evidence (2026-10-20, Claude (agent))

All browser runs used the disposable test server on port 8793 with `SMOKE_SLOW=2`. Captures (JPEG, all under 200 KB) are in `scratchpad/evidence/ui/stage3/`.

| Command | Result |
|---|---|
| `npm test` | 687/687 |
| `npm run build` | green; "WebGLRenderer" appears 0 times in `dist/assets/index-*.js` |
| `UI_STEPS=stage3 node scripts/smoke-ui.mjs http://localhost:8793 <evidence>` | 11/11 (last two runs) |
| `smoke-input.mjs … nav` | N1–N3 pass; the gamepad drafts 8 picks on the new cards |
| `smoke-brand.mjs` | 22/22 |
| `smoke-browser.mjs` | first run: 1 ✖ (Manager camera step, "Latérale" button not found); rerun: all ✔ |
| `smoke-uat2.mjs … td006,w037,w038` | all ✔ |
| `smoke-audio.mjs` | all OK, including the Arena end-of-match step; exit 0 |

- **Full `smoke-ui` (all stages):** 59/61. U1–U13 all passed.
  - The two failures were in U14. One was a real CSS ordering bug (the compact-card rule was declared before the base rule, so it never applied). The other was a check that assumed no portrait was cached yet.
  - Both were fixed, and stage 3 then passed 11/11.
  - I did not rerun stages 1–2 after that; the later changes were CSS-only plus one toast message.
- **What the stage-3 steps show:**
  - 16 portraits render in about 11 s under SwiftShader, about 9 KB each.
  - After a reload, IndexedDB serves all 16 with no new render.
  - Two cards per row at 390 px, with no horizontal overflow.
  - The flip shows the back.
  - Draft badges match the pure function run on the live room state.
  - B3: "Pression Osmotique" is kept after leaving for the Help page and coming back, against a club preference of "possession".
  - A saved plan is restored after the formation and strategy were changed.
  - Arena lobby selection works.
  - Arena end screen: man-of-the-match card, the domain challenge completed, streak extended.
  - Manager report: possession challenge shown, man of the match as an M gold card, a single score bug.
  - No console errors.

## tests
- **New `tests/ui-cards.test.js` (9 tests):**
  - card model over all 16 scientists, keeper swap, custom stats, icons;
  - portrait cache: stable key, de-duplicated requests, renders one at a time, storage re-read, memory limit, `prime`, no engine or no WebGL, failed render, storage errors;
  - rendered M, L, S cards in FR and EN with every state;
  - Scientists page and player page;
  - man-of-the-match card on a real engine report.
- **New `tests/ui-plans.test.js` (7 tests):**
  - `potentialSynergies`, including hostile inputs and a 300-draft consistency check against `activeSynergies`;
  - rendered draft badges, my picks only, spectator and opponent's turn, EN;
  - plans storage and validation, `applyPlan` over 200 random drafts;
  - B3 initial state and sync marker;
  - rendered line-up screen: B3, plans, bench cards.
- **New `tests/ui-challenge-recap.test.js` (3 tests):** pure diff, `recordMatchResult` counting once and returning the stored recap, rendered recap in FR and EN.
- **Updated:** `tests/ui-home.test.js` (carousel and scientist of the day are cards now); `scripts/smoke-ui.mjs` gains U14–U20 and step selection with `UI_STEPS=base|stage2|stage3`.

## cross-lot edits
- `src/store/challenges.js` has no wave-2 owner (the W-049 record names it): `recordMatchResult` now returns the recap.
- `src/ui/headshotRenderer.js` imports `src/three/visual/index.js` and `visual/avatar/kit.js` without changing them.
- No edits to `arenaView.js` or `MatchView.jsx`. `ArenaGame.jsx` changes are limited to the end-screen layout and imports.

## open issues / not done
- **Flaky `smoke-browser` step:** the Manager camera step failed 1 run out of 2. CamBar and MatchView are untouched; the cause is not established.
- **Real GPU not checked:** portrait framing and lighting, and render cost, were only judged under SwiftShader (about 0.7 s per portrait).
- **"Taken" card in the lobby:** covered by the server-rendered test only. It needs two humans; smoke-online was not run.
- **Recap after a reload:** if an online report page is reloaded after the match, that match was already counted, so the box says "no challenge progressed".
- **Left for A7/A9:** remaining emoji (strategy buttons, ⚡ loadout markers, Arena table headers, lobby seats), the unused `PlayerRow`, and the sticky-header overlap.
- **Foils:** not tied to RPG progression yet. Gold for man of the match and holo for scientist of the day are cosmetic choices.

## commit
`lot/ui` @ `f17f257`. The test server on 8793 is stopped and the temporary probe scripts are deleted.

Files are in `C:/Users/gllme/0-DEV/pss-wt/ui/`:
- `src/ui/`: `ScientistCard.jsx`, `cardModel.js`, `headshot.js`, `headshotRenderer.js`, `ChallengeRecap.jsx`
- `src/pages/manager/gamePlans.js`
- `tests/`: `ui-cards.test.js`, `ui-plans.test.js`, `ui-challenge-recap.test.js`
- Captures: `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/evidence/ui/stage3/`