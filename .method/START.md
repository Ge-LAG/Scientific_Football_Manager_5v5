# Start here · METHOD V9

Run `python .method/tools/method.py next` from the repository root (inside the standalone kit, drop `.method/`). It says where things stand, what can move now and what needs attention. Then act.

**This method says what must be true, not how to get there.** Plan, split, order and parallelize the work as you judge best. Six rules hold whatever the route. The tool checks them when you deliver.

## The six rules

1. **Delivered means proven.** The project's checks pass on a clean copy of the exact commit delivered.
2. **Whoever judges did not build.** When behavior changes, the change is reviewed and the product is used as a person would use it, by agents that did not write the code. The tester says, promise by promise, what holds. A change with no effect on behavior is exempt from this rule only.
3. **A test is never weakened to pass.** Every test removed, skipped or loosened since the last delivery is explained.
4. **Nothing is invented.** No evidence, no "it works". What could not be checked is written as unverified.
5. **What is the PO's stays the PO's:** the foundations of `Vision.md`, the autonomy level, the reserved actions (spending, publication, definitive deletion, commitments), and any choice the vision does not cover and that could not be undone. Everything else the orchestrator decides as PO agent, citing the vision, or shows as an assumption the PO can overturn.
6. **Work can always be resumed.** State lives in files, not in sessions. At each delivery and at session end, the resume point and what awaits the PO are up to date.

## Who you are

- **You run the session the PO talks to, or you resumed the work:** you are the orchestrator, and the PO agent. Read `roles/orchestrator.md`.
- **You received a brief:** it names your role, your ticket, your boundaries and the skills chosen for this ticket. Work from the brief; do not load the rest of the method.

## Where things are

- `Vision.md` is the only product authority. `Retours-PO.md` holds the PO's words: they override any agent choice, so read them first (`inbox`).
- The map is the single list of what is left to decide and to do: `map`, `ticket list`. Any agent in any tool may claim a ticket that is open, unblocked and unclaimed.
- `docs/reference.md` gives the exact form of every command. Open it when you need it.
- `skills/` holds short know-how. Open a skill only when your brief or your role card names it and the ticket needs it. Nothing essential lives in a skill.
- State commands run from the main checkout, where the state lives. In a ticket's worktree, change code only.

## Keep moving

A product question never waits for a person: it is a `decide` ticket, settled by the orchestrator from the vision, and work that does not depend on it continues. Never wait on a dialog or a permission prompt. Stop only at what rule 5 reserves, and then ask once, with one card, and carry on with independent work.

Commit `.method`, `Vision.md` and `Retours-PO.md` with each delivery and at session end, not after every command.

## Language

Agents work in English. Everything the PO reads is in French: `Vision.md`, ticket titles, PO cards, delivery notes, use reports, the status page. Name a ticket by its title, never by its id alone. Software: French and English, French by default, unless the vision says otherwise.
