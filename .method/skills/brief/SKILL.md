---
name: brief
description: Open when you are about to hand a ticket to a sub-agent or a fresh session, or when a sub-agent's report has just come back.
---
# Brief

You hand one ticket to one agent so it can act from the brief alone, and you treat what comes back as a claim until you have checked it.

## What good looks like

- You delegated work that is broad or can run in parallel, and kept for yourself a single dependent chain or a change that fits your own context.
- Each brief names the model and only the skills this ticket needs, from none to three.
- The receiving agent never had to ask what you already knew, and was never told what to conclude.
- Every report you relied on was checked against the diff or the evidence.

## How

1. Produce the hand-over with `brief T-12 --role builder --model MODEL --skills test-first`. Pick the cheapest solid model the work allows; review and judging never go to a small model.
2. Add only what the ticket does not already hold: the files to start from, interfaces settled by earlier tickets, your resolution of an ambiguity. Point at paths; do not retell their content or the session's history.
3. A reviewer gets the commit range, the ticket's criteria and the gate result. A tester gets the commit and `Vision.md`. Neither gets your opinion of the work or what you expect them to find.
4. Parallel builders only on tickets that share no file. Give each its own worktree and branch, claim the ticket with `ticket claim T-12 --by NAME --model MODEL --branch BRANCH`, and merge them back one at a time, checking each before the next.
5. Read the return state:
   - `DONE`: check the diff and the checks it reports, then send it to review and use.
   - `DONE_WITH_CONCERNS`: read the concerns first; they may turn into a ticket, a decision or a fix before review.
   - `NEEDS_CONTEXT`: supply what is missing and resume the same agent.
   - `BLOCKED`: something must change before anyone tries again.
6. After a failure, change one thing: more context, a stronger model, or a smaller ticket. Sending the same brief to the same model again buys the same result.
7. A report is a claim. Before you rely on "tests pass", open the gate result or rerun the command. Before you rely on "done", read the diff against the criteria.

## Return

For yourself: the ticket's next step on the map, with `ticket built` once a builder's commit checks out. To the PO, nothing unless it asks for a decision.

## Never

- Never hand your own conclusion to a reviewer or a tester: their verdict would then be yours.

_Ideas from: METHOD V8 handoff and workflow, obra/superpowers subagent-driven-development, mattpocock/skills implement-spec. Own wording._
