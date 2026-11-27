---
name: security-review
description: Open when you review a high-risk change: authentication, permissions, sensitive data, payment, secrets, file or network input, or anything exposed to outsiders.
---
# Security review

You look for what an attacker could really do through this change, and you report only what you can trace from their input to the harm.

## What good looks like

- You know what the change exposes: new entry points, new data, new rights.
- Every finding names the attacker-controlled input, the path it travels and the harmful thing it reaches.
- The framework's own protections were taken into account before anything was flagged.
- The reach of each finding is stated: one record, one user, every user, the server.
- What you did not cover is written down.

## How

1. Start from the diff. Sort the changed files by danger: who can reach them, what they touch. Spend your time on the top of that list.
2. Map the surface the change adds or alters: inputs (parameters, bodies, headers, cookies, paths, uploads, messages, content written by other users), queries, permission checks, sessions, outbound calls, secrets, cryptography.
3. Draw the trust boundaries: where data crosses from a user, another tenant, a third party or the network into code that trusts it.
4. For each suspicious spot, trace the data back. Is it controlled by an attacker, or by configuration and constants? Is it validated, escaped or parameterized upstream? Does the framework already protect it (auto-escaping templates, parameterized queries, CSRF tokens)? Flag only where those protections are bypassed or absent.
5. Go through the usual families, for this diff only:
   - Access control: is each action checked for this user and this object, not just for a logged-in user?
   - Secrets: none in code, logs, error messages or client bundles.
   - Injection: SQL, shell, template, path, header.
   - Data exposure: responses, logs and errors that reveal more than the caller may see.
   - Unsafe defaults: open permissions, debug modes, permissive CORS, missing limits on size or rate.
6. Look at what the change removed as well: a deleted check can reopen an old hole.
7. For each finding, write the concrete attack in two or three steps and how far the damage spreads. Uncertain whether the input is attacker-controlled? Put it under "To verify", not among findings.
8. Note which risky paths have no test; that raises the severity.

## Return

Your findings go in the review report, under a **Security** heading: file and line, severity, the attack, the reach, a fix suggestion. Then "To verify" and "Not covered". Each confirmed finding becomes a ticket with `--origin review --severity`.

## Never

- Never present a pattern as a vulnerability without the traced path from attacker input to harm.

_Ideas from: trailofbits/skills differential-review (approach only), getsentry/skills security-review. Own wording._
