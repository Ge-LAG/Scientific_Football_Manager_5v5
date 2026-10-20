# Final lot report: platform (W-064), stage 5/5

The platform lot is finished on `lot/platform`. All 18 reviewer findings were fixed except B16, which needs a `.method/` edit (orchestrator only). The ci-local gate is green on 8794: 759/759 tests, build, method validation, 7/7 HTTP/WebSocket checks, and smoke legal 8, browser 8, online 7 (13 min 02 s). The reviewer's own probe scripts, re-run, confirm the high and medium fixes.

## How each review finding was resolved

| # | Finding | Result |
|---|---|---|
| 1 | **High:** 64 KB WebSocket frames parsed before the size check | **Fixed.** New `server/ingress.js` decides before `JSON.parse`. Limits: 4 KB before `hello`, 8 KB after. 64 KB is allowed only for a profile frame from a client that has sent `hello` (the frame must start with `{"t":"profile"`). Each connection also gets a byte budget (96 KB burst, then 24 KB/s) on top of the ~60 msg/s limit. Rejected frames are dropped without closing the connection and counted in `ws.throttled`. |
| 2 | B2 lock bypassed by a concurrent burst | **Fixed.** Each login attempt reserves a slot before the password check, so failures plus checks in progress never exceed `LOGIN_FAIL_LIMIT`. While locked, the server returns `429 LOGIN_LOCKED` with `Retry-After`. |
| 3 | B13: a revoked tab erased the new token | **Fixed.** New `src/net/session-check.js` re-checks the newest token first (shared storage, then the tab's own). A 401 only clears the token that was refused, and only if it is still in place. `changePassword` now updates the tab's token immediately. |
| 4 | Per-address limits keyed on the full IPv6 address | **Fixed.** All per-address limits now count an IPv6 /64 as one address (new setting `IPV6_PREFIX`, default 64). IPv4 and IPv4-mapped addresses are unchanged. |
| 5 | "No personal data" wording contradicts the privacy page | **Fixed** (edit in the UI lot's files). FR now says "Aucune donnée d'identité demandée", EN "No identity data requested". Changed keys: footer, account page, home pitch, home feature card. The password is now described as hashed ("haché"), not encrypted. |
| 6 | B6: unparseable URL gave a 500 and a logged stack | **Fixed.** Now returns 400. The old test was blind (it watched `console.error`); it now reads the server's real log and sends raw `//[` requests. |
| 7 | X-Forwarded-Proto trusted from any client | **Fixed.** HSTS and share links now believe it only from a trusted proxy, using the same rule as X-Forwarded-For. |
| 8 | HTML compressed again for every random `Host` | **Fixed.** Compressions not already cached are budgeted (8, then about 0.8/s); beyond that the page goes out uncompressed. `PUBLIC_URL` is documented as recommended. |
| 9 | Data lock taken over while the first server was only frozen | **Fixed.** On the same machine, a running process keeps its lock even without a heartbeat, unless the machine has rebooted (boot time is now stored in the lock). As a second guard, the server checks it still owns the lock before every save; if not, saves fail with `LOCK_LOST` and `/api/health` returns 503. |
| 10 | Docs promised behaviour for old tabs and rollback that 4.0.0 can't deliver | **Fixed** in `PRODUCTION.md` §6. Tabs from before 4.0.0 show no banner. Rolling back to 3.x does not require restoring the pre-migration copy. |
| 11 | Data file and backups world-readable | **Fixed.** Files are written with mode 0600 and folders created with 0700; the off-site temporary file is also 0600. |
| 12 | B16: `.method/docs/profile.html` still says port 8787 | **Not done.** The lot may not edit `.method/`; this is for the orchestrator. |
| 13 | smoke-browser relied on the "⏸ Pause" emoji | **Fixed.** It now finds the button whose letters alone read "Pause" (so "☕ Pause café" no longer matches). It prefers `data-testid="match-pause"` or `aria-label` if present. |
| 14 | Privacy page claimed the off-site copy is encrypted | **Fixed.** "Chiffrée" now appears only if the PO writes it in `offsiteBackup`. New setting `OFFSITE_ENCRYPTED`; `backup-offsite.mjs` warns at every run until it is set. |
| 15 | Lockout said "try again in one minute" | **Fixed.** New `error.LOGIN_LOCKED` text in FR and EN: "try again later (up to 15 minutes)". |
| 16 | An outdated-protocol `welcome` left the join spinner stuck | **Fixed.** The connection now emits `room.closed {reason:"outdated"}`, which clears the pending state. |
| 17 | `/api/health` exposed internals publicly | **Fixed.** Internet requests see only `ok, status, error, version, commit, proto, online, rooms`. Details are returned to direct local requests or with `HEALTH_TOKEN`. The client app only needs the public fields. |
| 18 | ci-local method fallback patched `method.py` and could turn green | **Hardened, kept.** If `method.py`'s internal API changes, the fallback now stops with exit code 3 and the step fails (no false green). It no longer writes `__pycache__` (`-B`) and prints UTF-8. Replacing it with a `reindex` in the main repo is still the orchestrator's call. |

I also found and fixed a problem the reviewer did not list: `smoke-brand` had been failing since stage 1. It compared the whole footer, and the footer now also contains the version and the legal links. It now checks only the brand text at the start (22/22 on 8794).

## Summary by criterion

| Criterion | Status |
|---|---|
| **A1** — bugs B1–B16 | Done, except B16's `profile.html` (orchestrator). Stage 5 hardening: findings 1–4, 6, 7, 9, 13, 15. |
| **A2** — version and protocol handshake | Done. Version in footer, Settings, `/api/health` and `welcome`; protocol mismatch shows "Nouvelle version — recharger"; a pending room request now ends cleanly. Limitation: tabs from before 4.0.0 get no banner (documented). |
| **A3** — server operations | Done. Health with 503 on failed saves (now with a public/detailed split), JSON logger with no secrets, configurable limits, lock (now stronger), durable writes with 0600 files, migrations with backup first, Brotli/gzip precompression (HTML budget added), caching headers, Permissions-Policy, COOP. |
| **A4** — deployment kit | Done: `nginx.conf`, PM2, systemd unit, Docker, off-site backup template (now with the encryption warning), `ci-local`, load test, engines `>=22.12.0`, `.nvmrc`. |
| **A5** — legal pages FR/EN | Done as drafts. Wording made consistent (findings 5 and 14). 17 identity fields still to be filled by the PO. |
| **A6** — `docs/PRODUCTION.md` | Done, updated for every change in this stage. |
| **A7** — tests and gate | Done: ci-local green on 8794. |

## Evidence (2026-10-20, Claude (agent), worktree `C:/Users/gllme/0-DEV/pss-wt/platform`)

- **Full gate:** `node scripts/ci-local.mjs --port 8794 --out <scratch>/platform-s5/ci-final --report <scratch>/evidence/platform/ci-local-bilan-final.json` → green in 13 min 02 s.
  - tests 759 passed / 0 failed; build green, version 4.0.0 (83aaa86f12), protocol 2;
  - method validation OK, 112 records (through the same-content fallback);
  - 7/7 HTTP/WebSocket checks; smoke legal 8 ✔, browser 8 ✔, online 7 ✔ (9 min 09 s).
- **Reviewer's flood probe**, same script (`platform-s4/probe-flood.mjs`), 16 sockets, 64 KB frames, no `hello`:
  - before the fix (review): server CPU 57.9 %, event-loop p99 357 ms;
  - after: CPU 7.6 %, p99 54 ms, 3,249 frames dropped without parsing.
  - The machine was loaded by other lots during this run: health latency was already 127–271 ms before the flood started.
- **Worst path still allowed** (`platform-s5/probe-flood2.mjs`): 16 identified sockets sending 63 KB profile frames → CPU 5.6 %, 1,315 frames throttled.
- **Reviewer's B2/B6 probe** (`platform-s4/probe1.mjs`):
  - B2 burst: 10 × 401 and 30 × 429; the correct password got 429 (before: 39 × 401 and 1 × 200 with a token).
  - B6: `//[` → 400, with 0 error log lines and 0 server errors (500) counted.
- **Brand smoke:** `SMOKE_SLOW=2 node scripts/smoke-brand.mjs http://localhost:8794` → 22/22.
- **Stage-5 browser check** (`scratchpad/platform-verify-stage5.mjs`, server started with `LOGIN_FAIL_LIMIT=3`) → 9/9: account-page and footer wording in FR and EN, the lockout message shown by the real login form in FR and EN, no console errors. Captures `50-compte-blocage-{fr,en}.jpg`, both under 60 KB.
- **Earlier stages, unchanged:** load-test capacity figures, migration and lock takeover on the real test server, stage 1 and 2 browser checks 16/16 and 12/12. Details in the stage 1–3 reports and `evidence/platform/`.

## Tests

- **New this stage:** `tests/platform-hardening.test.js`, 20 tests. It covers:
  - the frame guard, both as a pure function and against the real server;
  - B2: a deterministic test (password check held while 10 are in progress) and a real-scrypt test with 40 simultaneous attempts;
  - B13 client token decisions;
  - IPv6 keys, plus connection and room limits for one /64 on the real server;
  - X-Forwarded-Proto trust, the HTML compression budget, the public/detailed health split;
  - lock: `LOCK_LOST` and ownership checks; file mode 0600;
  - outdated `welcome` → `room.closed`; off-site wording; ci-local fallback failing on a fake `method.py` with no `__pycache__`.
- **Changed this stage:**
  - `tests/platform-db.test.js` (new lock rules), `tests/platform-server.test.js` (B6 test that actually reads the server log), `tests/platform-ci.test.js` (`-B`), `tests/platform-health.test.js` (`throttled` and `http` fields);
  - `tests/api.test.js` (public health view), `tests/brand-ui.test.js` (escaped apostrophe, new wording), `tests/brand.test.js` (X-Forwarded-Proto needs a trusted peer).
- **Whole lot:** 21 new `tests/platform-*` files including fixtures; also changed `tests/server.test.js` and `tests/auth.test.js`.
- **Final counts:** `npm test` 759/759 (626 at the start of the lot). `npm run build` green.

## Cross-lot edits and merge hints

- **`src/i18n/fr.js`, `src/i18n/en.js`** (UI lot owns):
  - keys appended: `version.*`, `guest.*`, `legal.*`, `error.LOGIN_LOCKED`;
  - values changed: `footer.text`, `account.privacy`, `home.accountPitch`, `home.f3.title`/`desc`.
  - When the UI lot rewrites the catalogues, keep these values and do not go back to "aucune donnée personnelle". A new hardening test fails on any "no personal data" wording.
- **`src/App.jsx`** (UI lot): banner mount, footer version span, legal links in the footer, lazy legal route. A conflict is likely with the header/footer redesign.
- **`src/pages/Settings.jsx`** ("À propos" card) and **`src/pages/Account.jsx`** (privacy link): UI lot restyle.
- **`server/index.js`:** the UI lot changes the CSP line, which this lot never touched, but this lot changed many lines around it.
- **`scripts/smoke-browser.mjs`** (run by the integ lot): if the UI lot makes the pause button icon-only, it must keep `aria-label="Pause"` or add `data-testid="match-pause"`.
- **`scripts/smoke-brand.mjs`** (brand script, run by the integ lot): footer check now matches the start of the footer only.
- **Others:**
  - `shared/rooms/base.js` (rematch respects the room cap);
  - `vite.config.js` (version stamping);
  - `README.md`; `package.json` scripts/engines; root `engines` in `package-lock.json` (edited by hand);
  - `tests/brand*.test.js`, `tests/server.test.js`, `tests/auth.test.js`, `tests/api.test.js`.
  - `src/store/session.jsx` is platform-owned, but the UI lot's A7 "session-loading state" may also touch it.
- **`LICENCES.md`** is read only by this lot: the licences page parses its "Polices" table, so the UI lot should keep that table's format.

## Open issues / not done

- **B16:** `.method/docs/profile.html` still points browser tests at 8787 (orchestrator).
- **Method index in worktrees:** the official validation reports "stale"; a `reindex` in the main repo would remove the need for the fallback. `.method/tools/__pycache__` was left by earlier stages' runs; it is git-ignored and I did not delete it because `.method/` is off-limits.
- **B13 in the browser:** the decision logic is unit-tested; the React wiring in `session.jsx` has no automated test, and the two-tab scenario was not run in a browser.
- **File modes:** this host is Windows, so the test checks the mode passed when the file is opened; the real permission check only runs on Linux/macOS.
- **Health detail:** "local" is judged after `TRUST_PROXY`; this relies on the proxy setting `X-Forwarded-For` (`nginx.conf` does, and it is documented).
- **For the PO:**
  - fill the 17 legal identity fields; legal review;
  - possibly rephrase the new footer wording;
  - decide retention of inactive accounts, and whether the internal notes on the licences page stay visible;
  - the lockout text says "up to 15 minutes": adapt it if `LOGIN_LOCK_MINUTES` changes.
- **Not verified here:** real Nginx, PM2, systemd, Docker or Hostinger; Node 22 (only 26.7 is installed); real TLS/HSTS; real IPv6 traffic; off-site backup to a real remote; `--smoke full` (I ran brand separately: 22/22).

## Commit

Branch `lot/platform`, final SHA `8a616b560d27bd6ff7517544d9261c032f30c657`, not pushed.

- Stage 5 commits: `83aaa86` (fixes; ci-local gate run on this one), `6235d5a` (smoke-brand), `8a616b5` (one paragraph in `PRODUCTION.md`).
- The last two change only a smoke script and documentation; the `PRODUCTION.md` test was re-run (6/6).

Files are in `C:/Users/gllme/0-DEV/pss-wt/platform`:
- `server/ingress.js`
- `src/net/session-check.js`
- `tests/platform-hardening.test.js`

Evidence is in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/`:
- `evidence/platform/`: `ci-local-bilan-final.json`, `ci-local-sortie-final.txt`, `probe-flood-sans-hello-apres.json`, `probe-flood-profil-apres.json`, `probe-b2-b6-ws-apres.json`, `resultats-etape5.json`, `50-compte-blocage-fr.jpg`, `50-compte-blocage-en.jpg`
- `platform-verify-stage5.mjs`
- `platform-s5/` (probe script, logs)