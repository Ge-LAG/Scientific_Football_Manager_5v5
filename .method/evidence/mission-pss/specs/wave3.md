# Mission "Pro Scientific Soccer" — Wave 3 lot specifications

Base commit: `sprint-8` after the wave-2 merge (given in the prompt). The **Common rules of `specs/wave1.md`** and the
**wave-2 facts of `specs/wave2.md`** apply unchanged (worktree-only edits with absolute paths, node_modules junction,
never edit the main repo nor `.method/`, no push, commit per stage, FR/EN parity, behaviour tests, no real wait > 5 s in
npm test, D-001, Vision: no cards and same stat budget, compatibility ids, tactics calibration lock, audio stack out of
the initial bundle, pad navigation kept working, evidence JPEG < 200 KB, final report per Common rule 7).
Method records hold the acceptance criteria — read yours in `.method/work/W-0xx.html` before coding.

| Lot | Worktree | Branch | Port | Records (in order) |
|---|---|---|---|---|
| matchs | `C:/Users/gllme/0-DEV/pss-wt/matchs` | `lot/matchs` | 8792 | W-053 → W-048 → W-047 |
| carriere | `C:/Users/gllme/0-DEV/pss-wt/carriere` | `lot/carriere` | 8793 | W-054 → W-051 → W-040 → W-042 |
| rpg | `C:/Users/gllme/0-DEV/pss-wt/rpg` | `lot/rpg` | 8794 | W-063 → W-046 |

W-043 (PWA) is done alone after this wave is merged (it needs the final asset list).

## PO decisions for this wave (Claude, PO by delegation — recorded as D-004 by the orchestrator)
1. **Scientist XP in solo too.** Horizontal progression gives no power, so solo matches against bots (local rooms, no
   server) also earn per-scientist XP — otherwise most players (solo) would never progress. Online matches: computed
   and stored by the server. Solo: computed by the same pure function on the client, stored locally for guests; for
   accounts it is sent to the server, which accepts it only within a daily solo cap and only for cosmetics /
   specialisation unlocks (it never touches the account grade, ELO or leaderboards, which stay online-only).
2. **Tiebreak in Manager knockouts** (W-047) and series (W-048, D-003 c) uses the same golden goal + shootout as the
   Arena (the Manager runs on the Arena sim). Career/league matches never use it.
3. **Specialisations can be changed freely** in the locker room (no respec cost), one choice per tier.

## LOT matchs — W-053, W-048, W-047
- **W-053** (record criteria A1–A5): tiebreak option `draw` (default) | `golden` (golden goal up to 60 s, then shootout:
  3 takers each then sudden death, existing penalty mechanics, keeper of `team*5`, alternating takers by slot order),
  validated server side, refused in public rooms, kept on rematch; GOAL_PAUSE kept before `ended` (W-040 replays);
  shootout tally `pens:[a,b]` in the snapshot; HUD and end screen show "2-2 (t.a.b. 4-3)" / "2-2 (pens 4-3)";
  shootout winner = match winner for series/challenges/XP (D-003 b). **Default matches must be bit-identical to before**
  (seeded determinism test comparing events with the option off) so the tactics calibration stays valid; if any
  default behaviour changes, bump `TACTICS_VERSION` and recalibrate.
- **W-048** (A1–A4): best-of 1/3/5 in private online rooms (Arena and Manager), refused in public rooms; series state
  kept in `rematchPrepare` (room property, not client opts); series score in lobby, HUD/scoreboard and end screens;
  majority ends the series; in series matches the tiebreak is forced (D-003 c) so every match has a winner.
- **W-047** (A1–A3, D-003 a): Manager tournament room for 4 seats (bots fill / replace absentees after 60 s),
  semi-finals then final as single matches, golden goal + shootout tiebreak, bracket view, trophy in the winner's
  palmarès + achievement « Colloque international », ELO only for human-vs-human matches; tested end to end with bots
  (fast sim) and a smoke on port 8792.

## LOT carriere — W-054, W-051, W-040, W-042
- **W-054** (A1–A4): season player stats (goals, assists, average rating) for the user's scientists from the Manager
  report `players[]`, top players on the season page, MVP / Golden Boot in the season summary and the « Mon club »
  palmarès; `recordDay(s, gf, ga)` stays backward compatible (`myPlayers` optional), `migrateSeason` tested.
- **W-051** (A1–A4): speed ×1/×2/×4 and length Short/Normal on the season page, remembered (map them to the unified
  engine's room options — read `shared/rooms/managerRoom.js`), favourite strategy per virtual club shown before the
  match and applied at kick-off (also used by the background estimator if it supports strategies), career palmarès
  synced to the account (`career` field sanitised in `PATCH /api/me`, no XP/ELO effect, API test; keep W-064 limits).
- **W-040** (A1–A4): post-match highlights for the Arena (and the Manager 3D view if cheap — the module must be
  mode-agnostic): pure `src/three/highlights.js` (window [t−4 s, t+1 s] per goal, max 8, clips without extrapolation),
  replay with the render lot's slow-motion camera, scorer/assister caption, next/stop, works for spectators; respect
  the render event timeline (`render/eventTimeline.js`) and re-fire effects/sounds in replays.
- **W-042** (A1–A4): share card PNG 1200×630 from a pure `cardData(kind, payload, lang)` (Arena `a.end` and Manager
  report C1), drawn with the brand (`src/ui/brandCanvas.js`) and the self-hosted fonts (wait for `document.fonts`),
  score, teams, colours/crests, man of the match (one consistent MVP rule — map/backlog.md §6 B2 — document it),
  scorers, mode, localised date; clipboard (`ClipboardItem`) else download; no network request; buttons in ReportView and
  the Arena EndScreen.

## LOT rpg — W-063, W-046
- **W-063** (A1–A7 + D-004 decisions above). Design guidance (adapt after reading the code):
  - **XP per scientist**: pure `shared/rpg/xp.js` — XP from minutes played + actions (goals, assists, saves, tackles,
    successful gestures, power-ups) + result bonus (shootout win = win); levels 1–20 with a documented curve (e.g.
    next = 100 + 40·(L−1)); anti-farm (A4): online minimum real match duration, soft daily cap vs bots, diminishing
    returns vs the same opponent; solo daily cap (D-004).
  - **Specialisation tree** `shared/rpg/specialisations.js`, per scientist, tiers unlocked at levels (e.g. 3, 6, 10, 15):
    dribble style (e.g. « Technicien »: +dodge on cut/roulette, longer cooldown after a missed gesture /
    « Puncheur »: faster burst after a gesture, shorter dodge window), shot style (« Placement »: less error, less
    power / « Puissance »: more power, more error / « Brossée »: natural curl, less power), signature gesture (pick one of
    the 7: better on it, slightly worse on another), traits (« Endurant »: slower fatigue, lower top sprint; « Sang de
    labo »: better under pressure, worse when rested…). Every node is a **sidegrade**: the 612 stat budget is untouched,
    each node declares its plus and its minus, and a pure "budget score" from a weight table is 0 for every node and
    every combination (exhaustive test, A2); effects applied in the sim through explicit hooks (`statOf` /
    `skillMove` / shot error/power / fatigue) that are no-ops for players without specialisations (default matches and
    the tactics calibration unchanged — determinism test with no specialisation).
  - **Cosmetics and titles** (A3): card foils by level (Bronze/Silver/Gold/Holo via the ScientistCard `foil` prop), outfits
    / celebration variants / goal horn styles unlocked by level or achievements (reuse the club unlock pattern), titles
    shown in the lobby and profile.
  - **Server authority** (A5): online XP/levels/specialisations/unlocks computed and stored server side (data version +
    `migrate()` from W-064 with the pre-migration backup), the client only sends validated choices (whitelisted ids,
    unlocked tiers only; hostile ids refused — tests), profile frames within the W-064 ingress limits.
  - **UI**: a « Spécialisation » tab in the locker room (`LookEditor`), level/XP on scientist cards and the profile,
    animated XP bars and level-up moments on both end screens (Arena EndScreen, Manager ReportView), FR/EN.
  - A7: browser run (online, two disposable test accounts like `scripts/smoke-online.mjs`): XP gain, level up, choose a
    specialisation, its effect is visible in a match.
- **W-046** (A1–A3, D-002/D-003): 4 fictional **guest** scientists in new domains (Vision §10: e.g. astrophysics,
  neuroscience, climatology, robotics/AI — pick distinct, funny, respectful, clearly fictional names), each with
  position, slogan, FR/EN bio, default stat profile on the same 612 budget, 4 domain power-ups (+ `ARENA_EFFECTS`
  entries, Manager texts via `puInfo`), default look, FR/EN narration lines, synergies with existing domains, voice
  profile (`shared/data/voices.js`), specialisation tree; shown with a « Invité » badge; the 16 originals strictly
  unchanged (keep `ROSTER` = originals, add `GUESTS`, tests); draft pool includes guests, 8 picks each (test); if the
  tactics calibration samples squads from the whole pool, re-run it and bump `TACTICS_VERSION`.
