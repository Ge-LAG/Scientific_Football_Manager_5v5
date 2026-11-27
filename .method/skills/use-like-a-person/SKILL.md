---
name: use-like-a-person
description: Open when your brief asks you to use the product as one of its users and judge the promises it targets.
---
# Use like a person

You become one of the people `Vision.md` describes, use the product as they would, and say promise by promise what holds.

## What good looks like

- One named person from the vision, kept for the whole session, with what they know and what they do not.
- Every targeted promise judged `held`, `partial`, `failed` or `unseen`, each with its evidence.
- Each finding has steps, what was expected, what was seen, and the path of a snapshot.
- The page's own signals stayed visible throughout: console errors, failed requests, error codes.
- One report in French that a PO can read without the code.

## How

1. Read `Vision.md`: "Pour qui", the promises your brief targets, their journeys. Pick one person and write down their goal, their ease with tools and what would make them give up.
2. Start the product as that person would, from the documented way in, on the commit named. If it does not start, stop there: that is a critical finding.
3. Walk each targeted journey in the person's shoes. Note in your working file what they are trying to do, what they expect next, and where they hesitate.
4. Give each journey a step budget of twice the steps it should take. Running out is a finding.
5. Do not help the product. You know where menus usually hide and you forgive what a person would not. If this person would not find it, would guess wrong or would wait too long, write it down. Give up where they would.
6. Then the human variants on the same journeys: wrong or empty input, cancel and go back, refresh midway, retry after an error, the other language, a narrow window.
7. Watch the console and the network the whole time. A journey that ends well over a stream of errors is `partial`.
8. An impression about ease or clarity met once may be yours rather than the product's. Walk it a second time; if it does not come back, report it as low at most.
9. Judge each targeted promise once. `held` needs evidence that you saw it hold; a journey you could not perform is `unseen` and written as not performed.
10. Close every window and process you opened.

## Return

One French report in `.method/evidence/reports/`: the person you played, each promise with its judgment and evidence, findings by severity, what you could not observe and why. Each defect becomes a ticket with `--origin use`. Then `verdict add --kind use --covers "R1:held P2:partial"`.

_Ideas from: METHOD V8 betatest, tester-rules and beta-tester role card. Own wording._
