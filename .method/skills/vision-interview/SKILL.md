---
name: vision-interview
description: Open when the PO starts a project and Vision.md part A must be written with them, or when vision depth shows the foundations are too thin to decide from.
---
# Vision interview

You sit with the PO, in French, and turn what they have in mind into a `Vision.md` that agents can decide from without them.

## What good looks like

- Part A is filled in the PO's own words, with no `À_COMPLÉTER` left and nothing you invented presented as theirs.
- Numbered observable results (R1…), each checkable by someone using the product: a number, or a clear yes or no.
- The main journeys (P1…, in part B) told from the user's side, including when things go wrong.
- An arbitration order, three to ten decided examples (D1…) written as situation → choice → reason, and what the PO keeps for themself.
- The PO reads it and says it is their product; `vision accept` records those words.

## How

1. Prepare. Run `vision init` if the files do not exist. Read what the PO gave you, and the product if one exists. Arrive with a draft marked as a proposal.
2. Facts are yours to look up (the code, the market, a regulation), with a sub-agent if long. Only decisions go to the PO.
3. Ask in rounds. Each round asks every question whose prerequisites are settled; the others wait. Number them, each with a recommended answer worded so that "oui" accepts it:
   > 3. Une personne qui découvre l'outil doit-elle pouvoir créer sa première liste sans compte ? Je recommande oui : c'est le premier pas du parcours P1, et un compte obligatoire fait abandonner.
4. Ask about real situations, not features: who exactly, doing what today, what would make them give up.
5. Push vague answers toward something observable. "Simple" becomes "R2. Sans aide, en moins de trois minutes."
6. For the arbitration order, show two qualities in tension here (simple against complete, fast against safe) and ask which wins; three or four pairs give the order.
7. For decided examples, put real dilemmas drawn from the journeys: "a user does X while Y: what happens?"
8. After each round, write the answers into `Vision.md`, then run `vision depth` to see what is missing.
9. Stop when nothing is left to ask. Have the PO read part A, correct until they recognize it, then `vision accept --by PO --quote "…"`.

## Return

`Vision.md` accepted, and a short French summary to the PO: how many results, journeys and decided examples, and what stays open as an assumption.

## Never

- Never record an acceptance or a quote in words the PO did not say. Where they said nothing, write your guess on a line starting with "Hypothèse".

_Ideas from: METHOD V8 vision-guide, mattpocock/skills grilling, github/spec-kit clarify. Own wording._
