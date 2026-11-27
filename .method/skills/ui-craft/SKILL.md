---
name: ui-craft
description: Open when your ticket adds or changes something a person sees and uses on screen: a page, a form, a dialog, a component.
---
# UI craft

You build a screen for a specific person doing a specific job, and you check it with your own eyes before you report.

## What good looks like

- The screen serves the job the person came to do, and the main action is the most obvious thing on it.
- It looks like the rest of the product, and where it adds something new the choice was made on purpose.
- Every state has been seen: empty, loading, error, long content, a narrow window.
- It works from the keyboard, its text is readable against its background, and both languages fit.

## How

1. Read who it is for in `Vision.md` ("Pour qui", the journeys the ticket serves, "L'expérience et le ton"). Write in one line the person and the job this screen does for them.
2. Use the existing design system first: its components, tokens, spacing scale, type and colors. Add a new pattern only when nothing existing does the job, and keep it consistent with what is there.
3. Where you do choose, choose deliberately: one type scale, one spacing rhythm, a small named palette. A framework's default look is not a choice. Spend boldness in one place and keep the rest quiet.
4. Write the words as carefully as the layout: plain language from the user's side, buttons named by what they do ("Enregistrer", not "Valider"), errors that say what happened and how to fix it, empty states that invite the first action.
5. Build every state, not only the filled one. Give the longest real content you can imagine, a slow response, a failed request, and a window as narrow as a phone.
6. Make it usable without a mouse: logical tab order, visible focus, labels on every field, Escape closes what opens. Check contrast; respect reduced motion.
7. Put every new string in both languages, French by default, and check the longer one does not break the layout.
8. Open it in a real browser, Playwright or your tool's built-in browser, and walk the journey once. Look at each state at a wide and a narrow width. Fix what you see before reporting.

## Return

In your report: the states you looked at and at which widths, the path of a screenshot of the main state and the narrow one, the languages checked, and anything you could not look at.

_Ideas from: anthropics/skills frontend-design, vercel-labs/agent-skills web-design-guidelines. Own wording._
