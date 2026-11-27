---
name: drive-desktop
description: Open when you have to test a product that runs outside a browser, a desktop application or an installer, by operating the computer yourself.
---
# Drive a desktop application

You operate the product through the computer itself, as its user would, on a machine that is not yours.

## What good looks like

- Only the product's own windows were touched, with a test profile and test data.
- Every step was checked by looking again after acting.
- Each judged step has a screenshot saved to a file.
- The application, its helpers and the test profile are closed and removed.

## How

1. Check your access. Controlling the PO's computer needs their permission, application by application, and you cannot grant it yourself. Without it, return `NEEDS_CONTEXT` naming the application: the orchestrator asks the PO with one card.
2. Prepare a test profile: a throwaway user-data folder, test accounts, a test folder for downloads and saved files.
3. Start the product as a user would, from the build of the commit named: installer, shortcut or documented command. An installer screen is part of the journey.
4. Look, act, look again. A position read from an earlier screenshot is stale once the window has changed.
5. Observe cheaply. Where your tool can read a window's structure as text, read that. Take a screenshot when the question is how it looks, or when the structure is empty. Zoom into a region rather than capturing the whole screen again.
6. Treat native windows as the product: file pickers, save dialogs, tray icons, notifications. If one would leave the test waiting forever, such as a system password prompt, close it, test what you can and write that step as not observed.
7. Walk the main journey once with the keyboard alone.
8. If only a simulated click or a script hook worked, check that the target was visible and on top, because a covered button still responds, and say so in `--limits`.
9. Note what a person would notice: a freeze and how long it lasted, a crash, an error dialog, text cut at a narrow size.
10. Stop what you started: close the application and its background processes, remove the test profile and your files.

## Return

In your report: the access you had, how you started and stopped the product, each step with its screenshot path, what you could not observe. Record `--means desktop-ui` only if real pointer and keyboard input drove the product; otherwise name the means you really used.

## Never

- Never work around a missing permission, and never type the PO's real passwords or payment details: stop and report.
- Never act on a window that is not the product's: no other application, no system setting.

_Ideas from: METHOD V8 betatest and tester rules, the computer-control notes in `harnesses.json`. Own wording._
