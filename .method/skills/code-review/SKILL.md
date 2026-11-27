---
name: code-review
description: Open when your brief asks you to review a builder's change against its ticket.
---
# Code review

You judge a change you did not write, from the diff and the criteria, and you report what you can show.

## What good looks like

- The range reviewed is pinned to exact commits, and every changed line in it was read.
- Two answers kept apart: is it what was asked, and is it well made.
- Each finding is real, located at a file and line, and carries a severity.
- The tests were read as hard as the code.
- What you did not judge is written down.

## How

1. Pin the range: the base and the commit from your brief. List the commits and the changed files, and check the diff is not empty. If the output is cut, read each changed file until you have seen every hunk.
2. Read the ticket's criteria, then the gate result with `gate show --commit REF`, including its signs on the tests.
3. First pass, under the heading **Asked**: for each criterion, is it met? Then what is missing, what was added that nobody asked for, and what is present but wrong against the criteria. Quote the criterion for each finding.
4. Second pass, under the heading **Made**: correctness, edge cases (empty, limits, twice, concurrent), error handling, data (migrations, persisted formats, what happens to existing records), both languages on user-facing text. Read the neighbours the change calls and that call it.
5. Read the tests as code under review. Would each one fail if the behavior broke? Does any mock the very thing the ticket is about? Does any expected value just repeat the implementation? Explain or flag each sign the gate listed.
6. Check each finding before you write it: is it already handled elsewhere, is there a test covering it, does the context really allow the bad case? Drop what does not survive.
7. Rate it: critical (data loss, security, a broken promise), high (wrong behavior a user will meet), medium (a real but narrow defect), low (clarity, maintainability).
8. Ignore the builder's report until you have reached your own view; then compare, and note where it claims something the diff does not show.

## Return

The report in `.method/evidence/reports/`: the range, **Asked** and **Made** findings with file, line, severity and the evidence, the test review, and a list headed "Not judged". Each defect becomes a ticket with `--origin review`. Then `verdict add --kind review`.

## Never

- Never fix the code you are judging: report it, and leave the fix to a builder.

_Ideas from: METHOD V8 auditor and quality, mattpocock/skills code-review, getsentry/skills find-bugs. Own wording._
