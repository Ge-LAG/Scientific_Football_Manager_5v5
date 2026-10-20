Stage 3 of lot platform (W-064) is committed on `lot/platform` as `b1c42f4`, not pushed. A5 (legal pages), A6 (`docs/PRODUCTION.md`) and A7 (`scripts/ci-local.mjs`) are done. The third full run of `ci-local` on port 8794 was green: 740 tests passed (708 before this stage), and all three default browser checks passed. The first two runs failed (one flaky browser check, then three timing-sensitive unit tests on a loaded machine); both causes are fixed (see Tests).

**Summary**

*A5, legal pages FR/EN:*
- **Three pages:**
  - "Mentions légales" / "Legal notice", "Confidentialité" / "Privacy" and "Licences", at `#/legal/notice`, `#/legal/privacy` and `#/legal/licences`.
  - They load only when opened (one 75 KB chunk with its own CSS), so the initial bundle is unchanged.
  - Links are in the footer of every screen and on the account page ("Confidentialité : ce que deviennent vos données").
- **Placeholders for the PO:** everything the PO must supply is in one file, `src/pages/legal/identity.js`. Every field is `null` in the repo; no identity is invented.
  - Each missing field shows as a yellow "[À compléter : …]" / "[To be completed: …]", and a "Brouillon" banner shows until the PO sets `validated: true`.
  - A field set to `false` removes its line (for example no registration number for a private person). A field can also hold `{fr, en}` text.
- **Privacy text matches the code:**
  - Retention periods come from a new shared module, `shared/retention.js`, which `server/db.js` and `server/config.js` now also use. A new `GET /api/legal` returns the periods the running server applies, so the page always shows them.
  - Every browser storage key `ll.*` the code uses is listed. `ll.tactics` is listed ahead of the UI lot's merge.
  - The fonts paragraph checks what the page actually loaded: today it states that Google Fonts receive the visitor's IP; once fonts are self-hosted it says nothing third-party is contacted.
  - Also covered: online speech voices, public profile, backups, rights, CNIL complaint.
- **New retention limit:** copies taken before a data migration used to be kept forever. They are now deleted after `MIGRATION_BACKUP_DAYS` (default 30; 0 = keep forever), so the privacy page can state a limit. This is documented in `.env.example` and `deploy/HOSTINGER.md`.
- **Licences page:**
  - One row per source page of the published CC0 sounds, from `CREDITS.json`; the held recordings are excluded.
  - Fonts from the "Polices" table of `LICENCES.md`, so it follows the UI lot's updates.
  - MIT libraries (React, React DOM, Scheduler, three.js, Vite, ws) with their copyright lines and the MIT text. This matters because the minified build strips the licence comments.
  - The full `LICENCES.md` register, collapsible, through a small Markdown renderer that never injects HTML and only links https:// and `#/` routes.

*A6, `docs/PRODUCTION.md` (French):* it covers:
- architecture, the quality gate, every environment variable, and deployment (Hostinger Cloud, VPS with PM2 or systemd, Docker);
- update, migration and rollback, backups and restore, monitoring and logs, and the capacity measured in stage 2;
- a security checklist, and how to fill in and validate the legal pages;
- a table of 20 PO-only actions, each with a procedure or link: hosting, domain and trademark check, DNS, TLS, off-site backup, uptime monitor, GitHub (runner, public repo or credits, then push/merge/tag), legal identity, colleagues' written consent, licence register sign-off, listening to the 3 held crowd recordings, physical gamepad, iPad/Android, real GPU (TD-004), voices per OS, real networks, PWA install (after W-043), Higgsfield (TD-005), UAT-001, and future decisions (SQLite, XP farming);
- an honest list of what was and was not verified.

README and `deploy/HOSTINGER.md` link to it.

*A7, `scripts/ci-local.mjs` (`npm run ci:local`):*
- **Steps:** `npm test` → `npm run build` → method validation → a throwaway server → HTTP/WebSocket checks → browser checks. It stops at the first error; exit code 0 if green, 1 if not, 2 for invalid options.
- **Server step:** it starts the real entry point `server/index.js` on a free port (or `--port`), with temporary data and without reading the repo's `.env`. It checks `/api/health` reports the version and commit just built. Port 8787 is refused.
- **HTTP/WebSocket checks (7):** security headers, health, `/api/legal`, the main script served in Brotli with immutable caching, 404 for a missing `/assets` file and for an unknown API route, and `hello` → `welcome` on the WebSocket.
- **Browser checks:** default `legal`, `browser`, `online`. `--smoke full` adds `uat2`, `brand`, `audio`, `input`.
- **Other options:** `--slow`, `--skip`, `--only`, `--keep-going`, `--retries`, `--report` (JSON summary), `--out`, `--verbose`, `--strict-method`.
- **New browser check `scripts/smoke-legal.mjs`:**
  - footer links in FR and EN, placeholders and banner, durations equal to `/api/legal`;
  - fonts paragraph consistent with what loaded, table of contents that scrolls without changing the route;
  - licence counts against `CREDITS.json`, EN version;
  - no horizontal overflow at 390 px, third-party requests listed, no console errors.

**Evidence** (2026-10-20, Claude (agent), worktree `C:/Users/gllme/0-DEV/pss-wt/platform`)
- `node scripts/ci-local.mjs --port 8794 --out <scratch>/ci-run3 --report …/bilan.json` → **GREEN in 13 min 10 s**:
  - tests 740 passed / 0 failed (2 min 29 s); build green;
  - method validation OK (112 records, using the same-content fallback described in Open issues);
  - server and 7/7 HTTP/WebSocket checks;
  - browser checks: legal 8 ✔, browser 8 ✔, online 7 ✔ (10 min 19 s).
  - The server was stopped and the temporary folder removed afterwards.
- Run 1 failed in the browser check: the Manager camera step could not find "Latérale" (cause and fix under Tests, last bullet). Run 2 failed 3 timing-sensitive tests because other lots were running tests and a server on 8792 at the same time; those tests were then made robust.
- `SMOKE_SLOW=2 node scripts/smoke-legal.mjs http://localhost:8794` was also run on its own: 8/8.
- `npm run build`: green. The legal page code is only in its own chunk, not in the initial bundle.
- Captures I looked at: notice FR, privacy FR, licences FR (column wrapping fixed after the first look), privacy EN, privacy at 390 px.

**Tests**
- **New:**
  - `tests/platform-legal.test.js` (12): pages rendered through Vite and react-dom; draft placeholders versus a filled identity; retention claims checked against the real database and config; `/api/legal`; migration-copy deletion; `ll.*` keys; fonts detection; licences checked against `CREDITS.json`, `LICENCES.md` and `node_modules` LICENSE files; safe Markdown; FR/EN parity.
  - `tests/platform-ci.test.js` (14): options, step plan, stop at first error and `--keep-going`, output summaries, Python and npm detection, ports, health wait, method fallback, process timeout, HTTP/WebSocket checks against the real server with a minimal `dist`, help and exit codes, smoke-legal follows the shared smoke rules.
  - `tests/platform-production.test.js` (6): every environment variable the server reads is documented; every quoted path and `npm run` command exists; gate options are accepted; capacity figures match `HOSTINGER.md`; the PO list contains the required items, each with a procedure.
- **Changed:**
  - `tests/platform-db.test.js` (fixed clock, so it does not break after 30 days).
  - `tests/auth.test.js`: the sliding-session test now uses a mocked clock instead of a real 350 ms wait.
  - `tests/platform-health.test.js`: CPU only has to be ≥ 0, since it read 0 on a saturated machine.
- **`scripts/smoke-browser.mjs` (1 line, root cause of the failed browser check in run 1):** at half-time, the "☕ Pause café" team-talk button came before the pause button in the page and was clicked instead. The match was never paused, so it ended during the camera checks. The script now clicks "⏸ Pause" and waits for "Pause tactique". This also explains the stage-2 flake.

**Cross-lot edits**
- `src/App.jsx`: one lazy route and the footer links, with an inline `display: inline` so `styles.css` is untouched.
- `src/pages/Account.jsx`: link to the privacy page.
- `src/i18n/fr.js` and `src/i18n/en.js`: 6 `legal.*` keys appended, parity kept.
- `README.md`: two short paragraphs (`ci:local`, link to `PRODUCTION.md`).
- `scripts/smoke-browser.mjs`: the one-line fix above.
- `tests/auth.test.js`: the sliding-session test.

**Open issues / not done**
- **Footer wording for the PO / UI lot:** "Aucune donnée personnelle collectée" in `footer.text` and "Aucune donnée personnelle" in `account.privacy` are inaccurate under GDPR, because a nickname and an IP address are personal data. Proposed wording: "Aucune donnée d'identité demandée". It is flagged in `PRODUCTION.md`; I did not change the text (UI lot's catalogue, brand test).
- **Internal notes on a public page:** the full `LICENCES.md` register shown on the licences page includes internal notes about the held crowd recordings. The PO should decide whether they stay visible.
- **Method validation in a worktree:** the official command reports "index stale" because a fresh checkout has different file dates. `ci-local` then reruns the same validation, reusing the stored dates only for files whose SHA-256 and size are unchanged; a real unindexed change still fails, and `--strict-method` disables the fallback.
- **For the orchestrator:** a `reindex` in the main repo is harmless, and `.method/docs/profile.html` still points browser tests at port 8787 (carried over).
- **Main bundle:** the legal pages add to the main bundle only the short footer and account-page link labels; all page text and data ship in the separate 75 KB chunk.
- **Not verified here:**
  - the full browser set (`--smoke full`), whose extra checks need port-specific defaults that I did not try;
  - real Nginx, PM2, systemd, Docker and Hostinger, and Node 22 itself (only 26.7 is installed);
  - real TLS and HSTS, and the legal content itself, which needs a lawyer's or the PO's review.

**Commit:** branch `lot/platform`, `b1c42f4`, not pushed.

Files are in `C:/Users/gllme/0-DEV/pss-wt/platform`:
- `src/pages/legal/` (`identity.js`, `texts.js`, `LegalPage.jsx`, `markdown.jsx`, `licences.js`, `legal.css`)
- `shared/retention.js`
- `docs/PRODUCTION.md`
- `scripts/ci-local.mjs`
- `scripts/smoke-legal.mjs`

Evidence is in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/`:
- `evidence/platform/`: `30-legal-1…5-*.jpg` (all under 125 KB), `ci-local-bilan-etape3.json`, `ci-local-sortie-etape3.txt`
- `platform-s3/`: `ci-run1`, `ci-run2`, `ci-run3` (logs and captures)