# Reference · METHOD V9

Everything the tool does, in one page. Read `START.md` first; open this page when you need the exact form of a command. Every command is run from the repository root as `python .method/tools/method.py …`; inside the standalone kit, drop `.method/`.

## The files

| File | Holds | Written by |
|---|---|---|
| `Vision.md`, at the repository root | What the product must be. Part A belongs to the PO | The PO; the orchestrator for part B |
| `Retours-PO.md`, at the repository root | What the PO wants changed, in free text | The PO |
| `.method/project.json` | Autonomy level, vision digest, run state, resume point | The tool |
| `.method/map.json` | The map: tickets, what is still unclear, what is out of scope | The tool |
| `.method/deliveries.json` | Verdicts waiting for a delivery, and every delivery made | The tool |
| `.method/gates.json` | The project's checks | You, by hand |
| `.method/evidence/` | Gate runs, red-green proofs, review and use reports | The tool and the agents |
| `.method/STATUS.html` | The PO's page, in French | The tool |
| `.method/models.json`, `harnesses.json` | Reference registries of models and tools | `models set`; by hand |

Never edit `project.json`, `map.json` or `deliveries.json` by hand.

## The map

A ticket is one thing a single agent session can finish. It has a title people can read, a type, and a reader-facing name: in anything the PO reads, name a ticket by its title, never by its id alone.

| Type | It is | Closed by |
|---|---|---|
| `deliver` | Something to build and deliver | `deliver` |
| `decide` | A product question | `decide`, or `po answer` once escalated |
| `research` | A fact to find | `ticket resolve` |
| `prototype` | A throwaway artifact to react to | `ticket resolve` |
| `task` | Manual work that must happen before something else can | `ticket resolve`, or `po answer` when it is the PO's |

States: `open` → `claimed` → `built` (deliver only) → `resolved`; or `dropped`. The **frontier** is every ticket that is open, for an agent, not blocked and not claimed: any agent in any tool may claim one. Ids are written `T-012`; `T-12` names the same ticket.

```
ticket add --type TYPE --title "…" [--detail "…"] [--criteria "A1 …" "A2 …"] [--serves R1 P2]
           [--risk low|normal|high] [--kind feature|bug|ui|idea|debt] [--severity critical|high|medium|low]
           [--blocked-by T-3 T-4] [--origin PO|review|use|roadmap|T-7]
ticket add … --for po --why "…" --where "…" --how "step 1" "step 2" [--expect "…"] [--if-nothing "…"]
           [--recommend "…"] [--minutes N] [--script PATH]
ticket list [--status open|claimed|built|resolved|dropped|all] [--type TYPE] [--for po|agent] [--grep TEXT] [--limit N]
ticket show T-12
ticket claim T-12 --by NAME [--model MODEL] [--branch BRANCH]
ticket built T-12 --by NAME --commit REF
ticket release T-12 --by NAME [--reason "…"]
ticket update T-12 [any field of ticket add] [--unblock T-3]
ticket resolve T-12 --by NAME --answer "…"
ticket drop T-12 --by NAME --reason "…" [--out-of-scope] [--po-said "the PO's exact words"]
map
fog add "…"            fog clear N [--ticket T-12]
scope out "…" --reason "…"
```

- `--risk`: **low** for wording, documentation, formatting and configuration without behavior; **normal** for behavior, bug fixes and refactors; **high** for authentication, sensitive data, schema or persistent format, payment, public contracts, concurrency and wide refactors. Declare the risk the change has. It cannot be lowered once the ticket is built or a verdict exists.
- `--serves` names the numbered promises of `Vision.md` (R1, P2…) the ticket advances. The tester must judge each of them. A ticket that serves a promise changes what a user observes, so it is never low risk.
- A ticket `--for po` is a card the PO acts on. The tool refuses it without `--where` and `--how`.
- `ticket claim` records who builds and the commit the work starts from; the reviewer's brief gives that range. The orchestrator runs `ticket built` once it has checked the builder's return, with `--by` naming the builder that claimed the ticket.
- A ticket never waits for itself, directly or through other tickets. Two open tickets never share a title.
- A request of the PO (`--origin PO`) is never dropped by an agent: `ticket drop` then needs `--po-said`.
- `fog` is what must be decided later but cannot yet be asked sharply. `fog clear N --ticket T-12` records that it became a ticket.

## Product decisions

The orchestrator is the PO agent: it settles product questions in the PO's place, from `Vision.md`.

```
decide T-12 --by NAME --model MODEL --class in-vision|vision-silent --choice "…" --why "…" --basis "R2, D4"
decide new --title "the question" --by NAME --model MODEL --class … --choice "…" --why "…" --basis "…"
escalate T-12 --by NAME --why "…" --where "…" --how "step 1" "step 2" [--expect "…"] [--recommend "…"] [--if-nothing "…"]
           [--minutes N] [--script PATH]
po answer T-12 --quote "the PO's exact words"
po overrule T-12 --quote "the PO's exact words"
po confirm T-12 --quote "the PO's exact words"
inbox                    inbox done --by NAME
```

- `in-vision`: the vision answers it. `vision-silent`: it does not, and the choice can be undone; it is shown to the PO as an assumption.
- `decide new` files the question and settles it in one command, for a small choice met along the way.
- `escalate` hands the question to the PO as a card. Use it only for what rule 5 of `START.md` reserves.
- `inbox` prints what the PO wrote in `Retours-PO.md`. Turn it into tickets, overruled decisions or vision changes, then `inbox done`.
- Only the PO's own words, in the conversation or in `Retours-PO.md`, are ever passed to `--quote`.

## Vision

```
vision init                      # creates Vision.md and Retours-PO.md from the templates
vision check                     # accepted, and every change recorded?
vision depth                     # what the vision still lacks to decide from
vision map                       # each promise: last observation, replay script
vision accept --by PO --quote "…"            # the PO accepts part A
vision record --source WHO --note "…"        # a change to part B
means set web-ui cli             # what a use test needs: web-ui, desktop-ui, mobile-ui, cli, api
```

`means set` declares how a use test must reach the product. `desktop-ui` means the product is operated through the computer itself, outside a browser: that needs the PO's permission, application by application, so ask for it once, with a card, before an unattended run. A use test that lacked a required means keeps the delivery on the working branch.

`vision accept` needs every `À_COMPLÉTER` field filled, at least one numbered result in part A (a line starting with `R1.`) and one numbered journey (a line starting with `P1.`).

## Checks and proofs

`gates.json` declares the project's checks. The gate runs them on a clean copy of one exact commit.

```json
{"schema_version": 2, "checkout": "clean",
 "setup": [{"name": "install", "command": "npm ci", "timeout_s": 900}],
 "checks": [{"name": "lint", "kind": "lint", "command": "npm run lint"},
            {"name": "tests", "kind": "unit", "command": "npm test"},
            {"name": "journeys", "kind": "journey", "command": "npx playwright test journeys", "covers": ["P1", "P2"]}]}
```

```
gate run --commit REF --by NAME [--force]
gate show --commit REF
proof run --red COMMIT_BEFORE --green COMMIT_WITH_FIX --cmd "…" --by NAME [--tests PATH …] [--ticket T-12] [--no-setup] [--timeout S]
```

- Any agent may run the gate: it runs the declared commands and nothing else.
- A passing gate is reused while the commit and `gates.json` are unchanged. A failing gate prints each failing step with the end of its log.
- The gate result lists signs that tests were weakened since the last delivery: deleted test files, added skips, lost assertions. They are signs, not verdicts.
- `proof run` shows that a test fails on the code before a fix and passes with it.
- `"checkout": "in-place"` reuses the current tree for builds too large to repeat, on an unmodified HEAD only.

## Verdicts and delivery

```
verdict add --kind review|use --commit REF --by NAME --model MODEL --result pass|fail --report PATH --tickets T-1 T-2
            [--covers "R1:held P2:partial"] [--means web-ui cli] [--limits "…"]
deliver --tickets T-1 T-2 --commit REF --action ACTION --ref BRANCH_OR_ADDRESS --by NAME --model MODEL
        --note "une phrase en français" --next "prochaine action"
        [--tests-reviewed "…"] [--unverified "…"] [--rollback "…"] [--tokens N] [--skills-opened a b] [--tool "Claude Code"]
```

`ACTION` is one of `commit-local`, `push-branch`, `merge-main`, `deploy-preprod`, `deploy-production`. `--report` is a file under `.method/evidence/`, by convention in `evidence/reports/`, written by the agent that judged. `--limits` says what the judge did not or could not judge. A verdict holds for any commit that carries exactly the same code.

A tester who walked a journey that held writes its replay script and proposes the gate entry in its return; the orchestrator, or a builder ticket, adds it to the code and to `gates.json`.

`deliver` checks the six rules and refuses with the reason when one is not met:

| Rule | What the tool checks |
|---|---|
| 1. Delivered means proven | A passing gate exists for that exact commit under the current `gates.json`. Every ticket is `built`, and the commit contains the commit where it was built. The branch named by `--ref` carries that commit and no code beyond it. For `merge-main`, when the main branch had history of its own, the merge commit passes the gate too |
| 2. Whoever judges did not build | When a ticket is `normal` or `high` risk: a passing `review` verdict and a passing `use` verdict on that code, by names that never claimed any of the tickets, even if they released them since. Names are compared without regard to case. At `high` risk the two verdicts come from two different names. At `low` risk the gate is enough, at every autonomy level; a failing verdict recorded on that code still blocks |
| 3. No test weakened to pass | The signs on the tests are computed again at delivery, since the last delivery, or since the tickets were claimed when nothing was delivered yet. When there are any, `--tests-reviewed` explains each one |
| 4. Nothing invented | Each verdict has its report file. The `use` verdict judges every promise the tickets serve: none `failed` or `unseen`. What could not be checked goes in `--unverified` and is shown to the PO |
| 5. What is the PO's stays the PO's | The action is within the autonomy level. The run is not paused or stopped. `Retours-PO.md` has been read. The vision is accepted and recorded. No delivered ticket is blocked. Beyond the working branch: no open critical or high defect, and the use test had every required means. For a deployment: the working tree is the commit delivered; production needs `--rollback` and a use verdict by a model rated S or A |
| 6. Work can always be resumed | `--next` is required. The tool writes the resume point, rewrites `STATUS.html` and, when a journal is configured, writes the cross-tool checkpoint |

After a delivery the tool lists the defects that reviews and use tests recorded since the previous one. Give each the cheapest check that would have caught it earlier: a test, a lint rule, a replay script in the gate.

What a merge takes from the main branch's own history is not judged again: the tool says how many files it brought, and the PO's page shows it.

## Autonomy and deployment

```
autonomy show
autonomy set branch
autonomy set preprod --by "PO" --question "what was asked" --quote "exact words"
autonomy set production --by "PO" --question "…" --quote "…" --risk-acknowledged
deploy check --target preprod|production --commit REF
deploy record --target … --commit REF --ref ADDRESS --by NAME [--rollback "…"] [--question "…" --po-said "…"]
```

| Action | `branch` (default) | `preprod` | `production` |
|---|---|---|---|
| `commit-local`, `push-branch` | Yes | Yes | Yes |
| `merge-main`, `deploy-preprod` | No | Yes | Yes |
| `deploy-production` | No | No | Yes, with a tested rollback |

Reserved at every level, prepared but never executed without the PO's explicit request: spending, messages to third parties, public or store publication, definitive deletion of data, access to new secrets, legal commitments. A sentence such as "go ahead and deploy" approves one deployment, not a level: record it with `deploy record --po-said`.

## Hand-over

```
brief T-12 --role builder|reviewer|tester|scout --model MODEL [--skills test-first diagnose]
```

Prints what a sub-agent or a fresh session needs for one role on one ticket: the role card, the ticket, the boundaries, the return format, and the skills chosen for this ticket with their path. At most three skills. A model the registry rates B or C, or does not know, also receives the explicit rules of `docs/guided.md`.

A sub-agent returns one of four states: `DONE`; `DONE_WITH_CONCERNS`, to weigh before relying on the result; `NEEDS_CONTEXT`, to answer and hand back; `BLOCKED`, which calls for more context, a stronger model or a smaller ticket, never the same attempt again.

## Run, resume, status

```
next                                   # state, attention points, frontier, what waits
status                                 # French summary; rewrites STATUS.html
run start [--deliveries N] [--until DATE] [--po-said "…"]
run pause --reason "…" [--until DATE]      run resume      run stop --reason "…"
checkpoint --by NAME --state "…" --next "…" --how "…" [--tool "Claude Code"] [--blocker "…"]
checkpoint set --journal PATH --project SLUG
validate
```

- `run start` needs a project that is set up: named with `init`, autonomy chosen, vision accepted, means and checks declared. It sets a budget: a number of deliveries, a date, or both. When it is reached the run stops; starting again is the PO's call, recorded with `--po-said`. A paused run is continued with `run resume`, not started again.
- The word `PAUSE`, in capitals, in `Retours-PO.md` asks for a pause.
- `checkpoint` writes where things stand, the next action and how to resume. With a journal configured it also writes the cross-tool record, so another tool can pick the work up.
- `next` shows the fifteen most pressing tickets of the frontier: severe defects first, then what the PO asked for.
- `STATUS.html` is rewritten by every command that moves state. It is not tracked by Git: `status` rebuilds it anywhere.
- `validate` checks that the state files agree with each other. It also reports a check of `gates.json` that calls a command only an older method had; `next` does too.

## Setup and registries

```
init --name "Project name" [--po NAME]      # names the project, creates Vision.md and Retours-PO.md
harness list | harness show NAME | harness entry NAME [--write]
models list | models set NAME --tier S|A|B|C --source URL [--family F] [--note "…"] [--price "…"]
migrate PROJECT_DIR [--apply]          # run from the new kit, on a project in V7 or V8
```

`harness entry` writes into the tool's entry file a pointer to the method, never a copy. `migrate` prints its plan first and changes nothing without `--apply`; the old state is kept whole under `.method/archive/`. It stages and commits nothing: it prints the Git commands to run, and names the files outside `.method` that still call the old tool (`docs/migration.md`, After the migration).
