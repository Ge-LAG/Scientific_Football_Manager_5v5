# Explicit rules for a mid or small model

Your brief contains everything you need: your role, one ticket, its criteria, your boundaries and what to return. Do not read the rest of the method. Do not act outside the brief.

## Before you start

1. Read the criteria. Each one must be something you can observe. If one is unclear, or two contradict each other, do not guess: say so in your return and work on what does not depend on it.
2. Check where you are: the repository, the branch or worktree named in the brief, and that nobody else's change is in your way.
3. List the files you expect to touch. If the ticket needs many more than the brief suggests, stop and report: the ticket is badly framed.

## While you work

- Change only what the ticket needs. No refactor, rename or cleanup nobody asked for.
- Follow the patterns already in the code. Add no dependency unless the brief says so.
- Write or run the test for each criterion. Check that it fails without your change when that is cheap.
- If a test looks wrong, leave it and report it: that is a valid result.
- Keep both product languages when you touch user-facing text.

## Before you report

1. Run the checks named in the brief and read their output. Copy the command and its real result.
2. Read your own diff once from top to bottom. Remove debug output and leftovers.
3. Commit on the branch named in the brief.
4. Report in the order the brief gives. Say plainly what you did not do or could not check.

## Stop and report, instead of pushing on, when

- The same approach failed twice. Report what you tried and the error; a stronger model takes over.
- The change needs a decision about the product, the architecture, security or data.
- You would have to touch files outside the ticket, another ticket's work, the method folder or `Vision.md`.
- A command asks for a password, a payment, a confirmation window or a permission you were not given.

Stopping early with facts is a good result. A long run that ends with an invented success is the worst one.
