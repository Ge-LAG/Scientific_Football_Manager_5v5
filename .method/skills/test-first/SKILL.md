---
name: test-first
description: Open when your ticket changes behavior and you are about to write code for its criteria, or when you fix a bug that a test should pin down.
---
# Test first

You let the ticket's criteria drive the code: each behavior is a test that fails, then the smallest change that makes it pass.

## What good looks like

- Every criterion has at least one test that names it and asserts what a user or a caller observes.
- Each test was seen failing, for the reason you expected, before the code that passes it existed.
- Failure cases are covered as carefully as the happy path.
- The tests would survive a rewrite of the internals, and would break if the behavior broke.

## How

1. Pick one criterion. Choose where to observe it: the public entry point a caller uses (a function, an endpoint, a command, a screen), not a private helper.
2. Write one test for one behavior. Take the expected value from the criterion or a worked example, never by recomputing it the way the code will.
3. Run it and read the failure. A test that fails because of a typo, an import or a missing fixture has not failed yet; fix that and run again until it fails on the behavior itself.
4. Write the least code that makes it pass. Nothing for the next test.
5. Run the whole relevant suite, then pick the next behavior. Tidy only when everything is green.
6. Give what goes wrong its own tests: empty, wrong, too long, twice, cancelled, unauthorized, interrupted. Pick those the criterion makes plausible.
7. Where a rule must always hold (a round trip, idempotence, bounds, ordering, a total), state it once as a property test with generated inputs.
8. Mock only the outside world: network, clock, randomness, paid or remote services. What the ticket is about runs for real, and at least one test crosses the real layers.
9. For a bug, the first test reproduces it and fails on the current code. Keep the commit before your fix: `proof run --red BEFORE --green AFTER --cmd "…" --by NAME` can then show the test catches it.

## Return

In your report: each criterion and the test that covers it, the command you ran and its real result, and any criterion you could not test, with the reason.

## Never

- Never weaken a test to make it pass: no deleted test, added skip, loosened assertion or special case. If you believe a test is wrong, leave it red and say so.

_Ideas from: METHOD V8 test-quality, mattpocock/skills tdd. Own wording._
