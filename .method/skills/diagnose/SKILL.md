---
name: diagnose
description: Open when your ticket is a bug, a failing check or a slowdown whose cause you do not yet know.
---
# Diagnose

You find why it breaks before you change anything, and you leave behind a test that keeps it fixed.

## What good looks like

- One command shows the bug, every time, in seconds, without you watching.
- The cause is named and backed by an experiment, not by a hunch.
- The fix sits where the cause is, not where the symptom appeared, and a regression test fails without it.
- No probe, log line or scratch file is left behind.

## How

1. Build the signal first. Before reading code for theories, write one command that fails on this bug: a failing test, a script against the running product, a CLI run diffed against known-good output, a browser script checking the page, a replay of a captured payload. Make it deterministic: pin the clock, seed randomness, isolate files and network.
2. Run it and check it shows the reported symptom, not a neighbouring one. For an intermittent bug, repeat or stress it until it fails often enough to judge.
3. Reduce. Remove inputs, steps, configuration and data one at a time, rerunning after each cut, until everything left is needed for the failure.
4. Read the error in full, then what changed recently: diffs, dependencies, configuration. Compare with similar code that works.
5. Write three to five ranked hypotheses. For each, say what it predicts: "if this is the cause, changing X makes the failure vanish". A hypothesis that predicts nothing is dropped.
6. Test them one at a time, changing one thing per run. Probe at the boundaries that separate two hypotheses, and tag every debug line with one unique marker so a single search removes them. For slowness, measure a baseline before touching anything.
7. Fix at the cause. Turn the reduced case into a regression test, watch it fail, apply the fix, watch it pass, then rerun the original command.
8. If two fixes have failed, stop. A third guess is less useful than the evidence you hold.
9. Remove every marked probe and scratch file before you commit.

## Return

`DONE` with the cause, the hypothesis that held, the regression test and the commands run with their results. After two failed fixes, `BLOCKED` with the failing command, the hypotheses tested and what each run showed.

_Ideas from: mattpocock/skills diagnosing-bugs, obra/superpowers systematic-debugging. Own wording._
