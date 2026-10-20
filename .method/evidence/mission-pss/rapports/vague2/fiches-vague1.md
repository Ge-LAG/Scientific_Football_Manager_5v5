Commit `9c16ba7` on sprint-8: the eight wave-1 records (W-041, W-055–W-061) are now in **review** with per-criterion evidence bound. Only `.method` is touched, nothing is pushed, the tree is clean, and validate and health are OK.

**Records updated**
- Each record has `data-candidate` (sprint-8 merge commit plus lot head, checked at head 2ee265a), `data-environment`, a `data-watch` list (every pattern resolves) and a `data-evidence-digest` from `fingerprint --from-file`. A re-fingerprint after writing matches all eight.
- Revision is now 2, the criteria text is kept, and each record has a short "Livré" paragraph listing what was delivered and what is open.
- Review digests are not needed: health only requires them for decisions and constraints, and review is not a closed status.
- All evidence is `data-by="Claude (agent)"`, `data-date="2026-10-20"`. Every `data-ref` points to a file that exists: a test or source file, or evidence copied into `.method/evidence/` (W-055, W-056, W-057, W-058, W-060, W-061 and `vague1/`, about 2.6 MB, logs saved as `.txt` because `*.log` is gitignored).

| Record | Pass | Pending (reason from the lot report) |
|---|---|---|
| W-055 | A1–A9 | — |
| W-056 | A1–A9 | — |
| W-057 | A1–A8 | — |
| W-058 | A1, A3, A4, A7 | A2: partial, integration in wave 2. A5: Manager report jingle in wave 2. A6: B2 partial (Arena kickoff whistle), B1 and B11 in wave 2 |
| W-041 | A1–A3 | A4: Manager integration in wave 2 |
| W-059 | A1–A3 | — (A3 passes: the criterion itself limits wave 1 to "API exposed and tested") |
| W-060 | A1, A3–A6 | A2: progressive sprint is partial ("half-pull" sprint only) |
| W-061 | A1–A6 | — |

The four PO actions you listed are in the matching "Livré" paragraphs.

**Other changes**
- **W-048:** link to D-003 (c) added under Dépendances, plus `data-requires="D-003"`; status stays ready.
- **`project.json`:** revision 17, `updated_at` 2026-10-20, `focus_id` W-062, and the new French `next_action`.

**Checks I ran myself at 2ee265a**
- `npm test`: 626/626, 0 skipped, log in `.method/evidence/vague1/npm-test-2ee265a.txt`.
- `node --test tests/input.test.js`: 33/33. After the merge, the W-060/W-056 parity test against the engine's `classifyGesture` runs and passes; on the lot branch it was skipped.
- I did not re-run the build or the 8/8 smoke. I recorded your results and copied the smoke log to `vague1/smoke-browser-2ee265a.txt`.

**Validate / health**
- `reindex`, then `validate --project-ready`: "OK: 112 HTML records; links, dependencies, lifecycle structure and generated views verified."
- `health`: exit 0 with the same 8 warnings that were there before: D-001 evidence-stale and review-stale, TD-002/003/006/007/008 evidence-stale, roadmap record-size. Nothing new. W-055 and W-057 were trimmed to stay under the 8000-character limit.

**Things to check or decide**
- **lot/brand and lot/controls have later commits that are not merged.** sprint-8 matches brand `5455da9` and controls `8649d07` exactly, as the reports say. Their branches also hold `03a452b` and `f00540c` (brand) and `1ece643` and `954b218` (controls), which are not on sprint-8. Evidence is bound to the merged commits only. Brand evidence comes from `stage3/`, not the later `final/` folder.
- **No controls screenshots bound.** The JPEGs in `evidence/controls/s4/` were recaptured at about 11:00 on the unmerged code, so only the 04:xx text logs are used.
- **W-057 A4 is marked pass, including B13.** The render lot left B13 to the engine lot. I recorded it as made obsolete by W-055, based on reading `src/three/managerAdapter.js` at 2ee265a (it now just relays the Arena snapshot); the evidence says so explicitly.
- **No brand `npm test` log bound.** The scratchpad logs show inconsistent counts, so W-061 A6 cites the report's 204/204 and my 626/626 run.
- **W-048 A3 still says "un nul en Arène ne donne pas de point".** That conflicts with D-003 (c), where extra time is forced in a series. I left the criterion unchanged; it is a scope call for whoever implements W-048.
- **D-001 is still evidence-stale and review-stale** after the wave-1 render changes. This was already the case before my changes; the decision owner needs to re-review it.