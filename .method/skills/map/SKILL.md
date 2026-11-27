---
name: map
description: Open when you chart the map for a new goal, when tickets keep coming back too big, or when what is left to do no longer matches the map.
---
# Map

You turn a goal into tickets that agents can claim, finish and have verified, and you keep that map true as work lands.

## What good looks like

- Every ticket fits one agent session and has one result someone else can check alone.
- Each `deliver` ticket is a vertical slice: a narrow path through every layer it needs, visible to a user or a caller, not one layer of many.
- Blocking edges are real: a ticket waits only for what it truly cannot start without.
- What is not yet sharp is fog, what will not be done is out of scope, and neither hides inside a ticket.
- Each ticket carries the risk the change really has, and the promises it serves.

## How

1. Start from the results and journeys of `Vision.md` the goal advances, and read the code around them.
2. Cut slices, not layers. "A visitor can save a draft and find it after reload" is a ticket; "add the drafts table" is not, unless it is the prefactoring below.
3. Size each one. If its criteria need more than one session to satisfy, or cannot be verified without another ticket, split it. Write criteria as things observed: `--criteria "A1 …" "A2 …"`.
4. Prefactor first. When a refactor would make the slice easy, make it its own ticket and block the slice on it.
5. Wide mechanical changes (a rename, a retyped shared field) break too much at once for any slice to stay green. Split them as expand (add the new form beside the old), migrate (move callers in batches, one ticket per batch, each blocked by expand), contract (remove the old form, blocked by every batch).
6. Ticket or fog? If you can state the question sharply, it is a ticket, even when it is blocked: `decide`, `research`, `prototype` or `task`. If you cannot yet phrase it, write it with `fog add`; when it sharpens, make the ticket and `fog clear N --ticket T-…`.
7. Rule out what goes beyond the goal with `scope out "…" --reason "…"`. It never comes back as fog.
8. Wire the edges in a second pass, once every ticket exists, with `--blocked-by`. Then read `map` and check the frontier is what you expect to start.
9. Declare `--risk` from what the change touches, not from how small it looks.
10. After each delivery or report, graduate fog, `ticket drop` what became pointless, and update tickets a new fact invalidated.

## Return

The map itself, in the tool. In your own notes or to the PO, name tickets by their title.

_Ideas from: mattpocock/skills wayfinder and to-tickets. Own wording._
