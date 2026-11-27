---
name: drive-browser
description: Open when you have to start a web product and drive its pages yourself, to test a journey or to turn one into a replay script.
---
# Drive a browser

You operate a web page through your browser tool at low cost, keep its errors in view, and leave nothing running behind you.

## What good looks like

- Most steps were read as text from the page's structure; screenshots were taken only where appearance was the question.
- No fixed sleeps: every wait was on something you expected to see.
- Console errors and failed requests from the whole session are on record.
- A journey that held exists as a replay script that runs without a model.
- The product, the browser and any helper you started are stopped.

## How

1. Start the product the documented way, in the background, and note what you started. Wait until its address answers before you open it. Use test data only.
2. Open the page and read its structure as text: the accessibility tree or snapshot your browser tool offers, with references to the elements you can act on.
3. Act through those references or through what a person sees: role, label, visible text. A CSS selector is a last resort.
4. After any action that changes the page, read it again before the next one. References from before a navigation are stale.
5. Wait on a condition: an element appears, a text shows, the address changes, a request completes. If something is missing, wait for it and read again rather than sleeping.
6. Take a screenshot only when the question is how it looks, or when the content is not in the structure (a canvas, an image). Save it to a file and cite its path.
7. Read the console messages and the failed or error-status requests after each journey, and record them with the step they followed.
8. When a journey holds, write it as a replay script in the project's browser test tool, Playwright or whatever the project already uses: same steps, assertions on what the person saw. Propose the gate entry it needs, a `journey` check whose `covers` names the promise, for example `"covers": ["P2"]`. Run it once and check it passes, then break the expected text and check it fails.
9. Stop what you started: close the browser session, stop the product, remove temporary profiles and downloads.

## Return

In your report: how you started and stopped the product, the snapshot and screenshot paths behind each step, the console errors and failed requests seen, and the replay script path with its proposed gate entry.

_Ideas from: METHOD V8 betatest, vercel-labs/agent-browser core skill, anthropics/skills webapp-testing. Own wording._
