**summary**

Stage 5 (W-055 A6, B1) is done and committed on `lot/engine` as `318288c`, with a test-only follow-up `7b68ca3`. The measured tactics matrix passes every acceptance threshold. The ▲/▼ hint, the in-match advice toast, the Help table and the Nobel's choices are now all computed from the committed measured data.

- **Calibration script** (`scripts/calibrate-tactics.mjs`, finishing WIP `e6b711c`):
  - **What it plays:** seeded, CPU-only matches between each pair of strategies, plus a control "diagonal" (a strategy against itself), and each formation against 2-2. Both teams use the same auto-substitution rule.
  - **Balancing:** across match index i, the script alternates which squad plays the row strategy, which side it is on, and which squad pair is used, so only the strategy differs on average.
  - **Seeds:** each match's seed is a hash of (pair, i), so results do not depend on the number of workers.
  - **`--write`:** writes `shared/manager/tactics-matrix.json`. It holds goal difference (gd), standard error (se), match count, possession, goals for, per-strategy profiles, formation metrics and one sample match that the test replays.
  - **New options:** `--from <json>` re-aggregates an earlier run without replaying it (refused if `TACTICS_VERSION` differs). `--check` exits with code 1 if any acceptance check fails.
  - **Diagonal check:** a strategy against itself must stay within 3 standard errors of zero. This replaces the old fixed 0.5 limit, which failed on noise alone.
- **Tuning** (`shared/action/tactics.js`, `TACTICS_VERSION` is now `2026.10.20-s5`):
  - possession: `passWait` 24→32, `shootBias` 0.55→0.7, `keeperHold` 2.2→3.2.
  - counter: `outlet` 18→22.
  - Pair runs of up to 320 matches were used to compare candidate settings before the final run.
  - The Arena is unaffected, because it uses the equilibre profile, which did not change.
- **`shared/manager/tactics-matrix.js`** now reads the JSON instead of the provisional designed matrix:
  - `matchupHint` marks an advantage as "established" only if it is at least 0.3 goals per match and at least 2 standard errors. That rule drives ▲/▼ and the Help table.
  - `deriveMatchup` feeds `MATCHUP` and the displayed xG nudge, which stays within ±15 %.
  - `bestResponseFrom` gives the strategy with the highest measured GD against the opponent.
  - `counterOf` feeds the toast: it returns the counter only when the advantage is established, otherwise the toast says no strategy clearly counters it.
  - New: `safestAgainst` (concedes the fewest goals) and `sharpestAgainst` (scores the most).
- **Nobel bot** (`ai.js`):
  - Counter-pick = the measured best response.
  - Late in the match: when behind, it takes `sharpestAgainst`; when ahead, `safestAgainst`. The Chercheur keeps its simple rules.
  - This fixes the stage-3/4 failure (it was 5–5). Nobel vs Stagiaire is now 7/2 on the test seeds and 25/10 over 40 other seeds.
- **Background-match estimator** refitted on 360 simulated matches (`G 1.23, kA 1.3, kC 1.12, kK 1.3, kS 0.27`, version s5).
- **Help text, FR/EN:** column headers are now "Votre stratégie / Adversaire" ("Your strategy / Opponent"), and the intro explains the measured matrix. The WIP's Help and MatchView wiring now builds.

**Final matrix** (GD per match, row − column; 160 matches per pair, 2×120 s; standard error 0.09–0.28)

| row \ col | equilibre | pressing | counter | possession | attack | park_bus |
|---|---|---|---|---|---|---|
| equilibre | (+0.04) | −0.31 | +0.09 | **+0.74** | +0.11 | **+0.45** |
| pressing | +0.31 | (+0.29) | **−0.56** | **+1.00** | +0.29 | **+0.46** |
| counter | −0.09 | **+0.56** | (+0.20) | **−1.14** | **+0.64** | **+0.35** |
| possession | **−0.74** | **−1.00** | **+1.14** | (+0.01) | **−0.73** | −0.18 |
| attack | −0.11 | −0.29 | **−0.64** | **+0.73** | (+0.24) | −0.29 |
| park_bus | **−0.45** | **−0.46** | **−0.35** | +0.18 | +0.29 | (−0.05) |

Bold cells are established and shown as ▲/▼; there are 9 established advantages. Other cells are shown as "·", and values in parentheses are the control diagonals. The measured cycle is possession > counter > pressing > possession.

Possession share of the "possession" strategy: 56.8 % vs equilibre, 63.7 vs pressing, 70.6 vs counter, 67.4 vs attack, 66.0 vs park_bus. Overall: 4.29 goals per match, 57 % of shots on target.

**Formations** (equilibre vs 2-2, 48 matches each)

| Formation | Two outfield players in final third (own possession) | Two players at u < 12 m (own possession) |
|---|---|---|
| 1-1-2 | 0.513 | — |
| 2-1-1 | — | 0.817 |
| 2-2 (reference) | 0.186 | 0.42 |

**Derived advice**

| Opponent plays | Measured best response | Toast |
|---|---|---|
| equilibre | pressing | "no clear counter" (pressing +0.31 < 2 se) |
| pressing | counter | counter +0.56 |
| counter | possession | possession +1.14 |
| possession | pressing | pressing +1.00 |
| attack | counter | counter +0.64 |
| park_bus | pressing | pressing +0.46 |

**evidence** (Claude (agent), 2026-10-20; files in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/engine-s5r/`)

| What | Command | Result |
|---|---|---|
| Final matrix | `node scripts/calibrate-tactics.mjs --n 160 --nf 48 --workers 6 --json …/final2.json --write` | 3072 matches; all 6 acceptance checks OK (`final2.txt`) |
| Re-check from saved rows | `--from …/final2.json --check` | exit 0 (`check-from-final2.txt`) |
| Estimator refit | `--estimator --n 360 --write` | `estimator.json` |
| Pre-tuning baseline (`e6b711c` settings) | `--n 48 --nf 32` | passed but with thin margins: possession share 55.9–57.1 % depending on the sample (`r0.txt`, `tw1.txt`) |
| Tuning experiments | pair runs | `tw1.txt` … `tw6.txt` |
| Performance (CPU time per step; machine loaded by other lots, wall time inflated) | `--bench --n 4` | 74.8 µs normal, 62 µs hard, 59.4 µs Manager variant (target ≤ 120 µs); snapshot ≤ 722 B (`bench.json`) |
| Browser check of Help on port 8792 | test server + `help-shot.mjs` | measured values and colours rendered, no console errors; screenshot `scratchpad/evidence/engine/s5-help-matrix-fr.jpg` |

**tests**
- **New:** `tests/tactics-matrix.test.js`, 4 tests:
  - The matrix is not provisional, its version equals `TACTICS_VERSION`, and the sample match replays identically. The estimator version is checked too.
  - Acceptance: no dominant strategy, possession ≥ 56 % vs equilibre (and > 50 % vs every opponent), formation thresholds.
  - ▲/▼ is shown if and only if the advantage is established, and it stays consistent with `MATCHUP` and the xG nudge.
  - The toast, best response and Nobel choices (counter-pick, chasing, protecting) match the measured data.
- **Changed:**
  - `tests/manager-engine.test.js`: ▲ is now checked through `matchupHint`, i.e. it needs an established advantage.
  - `tests/estimate.test.js` (`7b68ca3`): the cost check now uses process CPU time. It had failed on wall-clock time under load (352 s run) and passes when run alone; the threshold is unchanged.
- **`npm test` at HEAD:** 261/261, 138 s, within the 184 s budget. An earlier run at `318288c` while the machine was loaded: 261/261 in 199 s.
- **`npm run build`:** green, and the matrix JSON is bundled.

**cross-lot edits**
- `src/i18n/fr.js` and `src/i18n/en.js`: the `help.attacker`, `help.defender` and `help.matrixLead` values (shared files, FR/EN parity kept).

**open issues / not done**
- Equilibre vs pressing (−0.31 ± 0.17) is just below the "established" bar. Against equilibre, the toast therefore says there is no clear counter, while the Nobel still picks pressing as the measured best.
- The possession share vs equilibre is 56.8 %, a 0.8-point margin over the threshold. The committed data passes deterministically, but future tuning should watch it.
- Any later change to the sim, AI or tactics must bump `TACTICS_VERSION` and re-run `--write` (6–30 min depending on load) and `--estimator --write`. Otherwise `tactics-matrix.test.js` fails, either on the version check or on the sample replay.
- The Manager smoke steps of `scripts/smoke-browser.mjs` were not re-run this stage. Only the Help page was checked in the browser.

**commit**
Branch `lot/engine`: `318288c` (stage 5) and `7b68ca3` (test robustness fix), HEAD `7b68ca3`. Worktree clean, nothing pushed.