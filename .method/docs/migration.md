# From V8 to V9: decisions and migration

## Why V9

V8 told agents how to work: six steps in a fixed order, roles assigned per step, 74 commands. Read on the 18 cycles of one real project run on a frontier model, that route cost a great deal and created its own work, while the verifications it contained were what actually caught defects:

- 355 of 742 commits (merges excluded) touched method files only.
- Versions 7.1, 7.1.1 and 8.1 mostly repaired friction created by the tool itself.
- 102 defects were seen only by using the product; 28 severe defects were found; 4 cycles were rightly not integrated.
- The PO's page listed what awaited them as paragraphs of identifiers, with no place and no steps.

V9 keeps the verifications and the state in files, and drops the route.

## Decisions of 9.0.0

Validated by the PO on 26 November 2026.

1. **A contract, not a route.** Six rules, all already enforced by V8, checked once by `deliver`. The order of work, the size and number of tickets, fix rounds and the share of ideas are the orchestrator's call.
2. **One map.** `map.json` replaces the backlog, the work records, the product-question ledger and the list of what waits for the PO. Tickets are sized for one agent session; what is unclear and what is out of scope are written down. The idea comes from Matt Pocock's Wayfinder, carried into files so that it works in every tool.
3. **The orchestrator is the PO agent.** Product decisions go to the strongest model. Unlike Wayfinder, no question waits for a person unless rule 5 reserves it.
4. **Delivery replaces the cycle.** A delivery is whatever the orchestrator chooses to deliver together.
5. **Review and use test may run in parallel**, on the same commit. A verdict holds for any commit carrying exactly the same code.
6. **A change with no effect on behavior is delivered on the gate alone**, and shown as such to the PO. The risk is declared by agents; the tool cannot see an under-declared risk.
7. **Reviewers report and do not fix.** In V8 the auditor fixed on the spot; a judge who changes the code can no longer judge it.
8. **Model tiers inform, they no longer gate.** The registry stays; the PO's page shows who held each role, and stars a small or unknown model that judged. One exception: a production delivery judged by such a model is refused.
9. **Five roles, fourteen short skills.** At most three skills per hand-over, chosen per ticket by the orchestrator, because an agent left to itself often does not open a skill. Nothing essential lives in a skill.
10. **A page for the PO built around "À vous de jouer".** One card per action or decision; the tool refuses a card with no place and no steps. Things are named by their title.
11. **Markdown for the texts, JSON for the state.** The HTML records with evidence digests are gone: the gate result, the red-green proofs and the judges' reports are the evidence. `STATUS.html` is generated and not tracked by Git.
12. **A budget replaces the cycle cap.** The PO gives a number of deliveries, a date, or both.
13. **Lessons become checks.** After each delivery the tool lists the defects caught late and asks for a check for each, rather than a written rule.

## What is gone

| V8 | V9 |
|---|---|
| `loop start`, `loop advance`, `--fix`, `--carry` | `run start`, `deliver` |
| `backlog add / update / plan / fix` | `ticket add / update / claim / built / drop` |
| `new work`, `close`, `review`, `rebind` | A ticket; a verdict holds on identical code |
| `po ask`, `po decide`, `po escalate`, `po add`, `po done`, `po mandate` | `ticket add --type decide`, `decide`, `escalate`, `ticket add --for po`; `--serves` names the promises targeted |
| `route`, `crew accept`, `tester require / check / model-set` | `means set`, `models set`; no gating by tier |
| `new audit`, `new betatest` and their HTML records | A report file under `evidence/reports/` and `verdict add` |
| `search`, `reindex`, `health`, `fingerprint`, `replace`, `metrics` | `ticket list --grep`, `validate` |
| 37 pages of guides | `START.md`, five role cards, fourteen skills, `reference.md`, the PO's guide |

Unchanged: `Vision.md` and its commands, the autonomy levels and reserved actions, `gate run`, `proof run`, the signs on weakened tests, `deploy check / record`, `harness entry`, `Retours-PO.md`, the cross-tool checkpoint.

## Migrating a project

Run from the new kit, never from the project's old tools:

```
python "<kit>/tools/method.py" migrate PROJECT_DIR            # prints the plan, changes nothing
python "<kit>/tools/method.py" migrate PROJECT_DIR --apply
```

It reads METHOD V7 (schema 2) and V8 (schema 3).

| Old state | Becomes |
|---|---|
| Backlog items open, planned or blocked | `deliver` tickets at normal risk, with their old id in `legacy` |
| Ideas waiting for the PO, `po_todo` entries, pending human checks | Cards for the PO, flagged to be rewritten with a place and steps |
| Product questions, open or escalated | `decide` tickets, for the orchestrator or for the PO |
| Product decisions taken | Resolved `decide` tickets with their class and basis |
| Integrated cycles | Past deliveries, with what each observed of the promises |
| `Vision.md`, `Retours-PO.md`, `gates.json`, `evidence/`, autonomy, accepted vision, deployments | Kept as they are |
| Everything else: records, guides, tools, closed items, reports | Moved whole to `.method/archive/v<old>-<date>/`, byte for byte |

It refuses a project whose cycle is under verification: finish or carry the cycle with the old tools first. It commits nothing. After it, run `next`: it lists the PO cards to rewrite. Set the real risk on tickets that are low or high risk, and check `--serves` on the tickets you plan to take.

Not carried: model acceptances recorded by the PO for a role, the cycle mandate, the clean-cycle counters. They have no counterpart in V9 and stay readable in the archive.
