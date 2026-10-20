Stage 2 of lot platform (W-064) is committed on `lot/platform` as `8094cbd`, not pushed. A3 (server operations) and A4 (deployment kit) are done. `npm test` passes 708/708 and the build is green. The browser checks, the stage-2 check and the online smoke all passed on port 8794. The browser smoke passed on its second run (see open issues).

**Summary**

*A3, server operations:*
- **`/api/health`:**
  - Now returns save status, backup date and error, event-loop delay (p50/p99/max), CPU % of one core, event-loop busy %, memory, rooms by mode, WebSocket counters, error counters, version, commit and protocol.
  - It returns **503 `{status:"degraded", error:"DEGRADED"}`** while the last data save has failed. Failed saves are retried automatically (2 s, 5 s, 15 s, then every 60 s).
  - It contains no file paths and no error messages, only codes and numbers.
  - It has its own rate limit (600/min) and no longer uses up the API limit. The client still treats a 503 DEGRADED as "server reachable" (`src/net/health.js`).
- **JSON-lines logger** (`server/log.js`):
  - Levels set by `LOG_LEVEL`, and `LOG_FORMAT=pretty` for local use.
  - Fields that look like passwords, tokens, salts, hashes, cookies or authorization are masked. IP addresses never appear; a salted tag replaces them.
  - Every API response carries `x-request-id`, which is repeated in the log.
  - When run directly, `console.*` output is routed into the log, which also covers the room code in `shared/`.
  - Event-loop stalls (over 1 s, or p99 over 200 ms) are logged as a warning.
- **`.env` loading:** read on direct launch via `process.loadEnvFile`, without overriding variables already set (`ENV_FILE` changes the path). `BACKUP_KEEP` is now read when used, not at module load.
- **Data file lock:** `<data>.lock` is created exclusively with pid, host and a heartbeat every 10 s.
  - A second server on the same file refuses to start (`DATA_LOCKED`, exit code 1).
  - A stale lock is taken over with a warning. This happened for real when the test server was killed and restarted.
  - The container case where the server restarts as PID 1 is handled.
- **Durable writes:** `writeAtomic` now writes the temp file, fsyncs it, closes, renames, then fsyncs the directory (POSIX only). Temp files left by a crash are cleaned at start.
- **Data migrations:** new `server/migrate.js` with `DATA_VERSION = 2` and `migrate()`.
  - Order at startup: take the lock, read, **copy the original file byte for byte** to `backups/<base>-avant-v2-depuis-v1-<stamp>.json`, migrate, then write.
  - The 1→2 step converts old match records from nicknames to user ids, which finishes B11 for existing data.
  - A file from a newer version is refused and left untouched.
- **Compression:** `npm run build` now precompresses the client (`scripts/compress-dist.mjs`): 2.04 MB becomes 0.57 MB in Brotli or 0.66 MB in gzip.
  - The server picks the variant from `Accept-Encoding`. Compressed responses send `Accept-Ranges: none`, an ETag specific to the encoding, and `Vary: Accept-Encoding`.
  - A request with a byte range always gets the original bytes; the byte-range code is unchanged. Media files are never compressed.
  - HTML is compressed on the fly, with a small cache.
- **Caching and headers:** `If-Modified-Since` is now supported for unhashed files. `Permissions-Policy` blocks camera, microphone, location, sensors, payment and USB, allows fullscreen and audio for the site itself, and leaves the gamepad unrestricted. `Cross-Origin-Opener-Policy: same-origin` is added.

*A4, deployment kit:*
- `deploy/ecosystem.config.cjs`: PM2 config with a single instance in fork mode and a 10 s shutdown window.
- `deploy/lableague.service`: hardened systemd unit (dedicated user, restart on failure, only the data folder is writable).
- `Dockerfile`: `STOPSIGNAL`, health check with a start period (follows `PORT`, goes unhealthy on a 503), and `--stop-timeout 15` documented.
- `.dockerignore`: excludes data, `.env*`, tests, `.claude`, smoke outputs and the scripts folder except the compression script the build needs.
- `deploy/nginx.conf`: adds `server_tokens off` and a note that responses from Node are already compressed.
- `scripts/backup-offsite.mjs`: template using rclone or aws. It reads and checks the data file before sending, supports `--dry-run` and `--check` (restore test), and keeps secrets in rclone/aws only.
- `scripts/load-test.mjs`: runs N Manager or Arena rooms on the new engine, including Arena rooms with several humans (`arena=2x10`). It has an in-process mode and a mode with a real server and real WebSocket clients. The numbers are in `deploy/HOSTINGER.md` (Capacité section) and `docs/mesures/charge-2026-10-20.json`.
- Node version: `engines` is `>=22.12.0` in `package.json` and the lock file; `.nvmrc` is `22`.
- `deploy/HOSTINGER.md` and `.env.example` now cover PM2, systemd, logs, health and monitoring, migrations, off-site backup and capacity.

**Measured capacity** (one core, conservative figures from the real-server WebSocket mode):

| Room type | Rooms at 70 % of one core | Output per player |
|---|---|---|
| Arena, 1 human + 9 bots | about 40 | 12.5 KB/s |
| Arena, 10 humans | about 16 (160 players) | 12 KB/s |
| Manager ×4 vs bot | about 45 | 17 KB/s |
| Manager ×1, 3D view watched | about 50 | 24.5 KB/s |

- In-process runs kept the real-time factor at 1.00 in every step, up to 40 Arena rooms or 40 Manager ×4 rooms.
- Data file saves block the server for about 0.1 s at 1,000 fully customised accounts and about 0.45 s at 10,000.

**Evidence** (2026-10-20, Claude (agent), worktree `C:/Users/gllme/0-DEV/pss-wt/platform`)
- `npm test`: 708 passed, 0 failed, 151 s (669 before this stage). No stray log lines in the test output.
- `npm run build`: green, precompression step included.
- `node scripts/load-test.mjs`: 12 steps in process. A second in-process run covered `arena=40;arena=2x10;arena=4x10;manager=40x4`. The WebSocket mode ran 6 steps on port 8794. JSON results are in the evidence folder.
- `PORT=8794 node scripts/test-server.mjs`: the v1 test data was migrated, with the backup copy created first. After the server was killed, the restart took over the stale lock and logged a warning.
- `platform-verify-stage2.mjs` in headless Chrome: 12/12 passed. It covers:
  - HTML and 9 or 10 JS/CSS files served in Brotli: 268 KB transferred for 904 KB decoded;
  - the permission policy as seen by the page: fullscreen and audio allowed, camera, microphone and location blocked, gamepad allowed;
  - an mp3 byte range: 206 with no encoding;
  - the second visit served from the immutable cache;
  - the health fields;
  - no console errors or warnings.
- `SMOKE_SLOW=2 node scripts/smoke-online.mjs`: 7/7 passed.
- `node scripts/smoke-browser.mjs`: 8/8 passed with `SMOKE_SLOW=1`.

**Tests**
- New: `tests/platform-log.test.js`, `tests/platform-db.test.js`, `tests/platform-http.test.js`, `tests/platform-health.test.js`, `tests/platform-deploy.test.js`.
- Changed:
  - `tests/api.test.js`: the general API limit is now tested on `/api/leaderboard`; `/api/health` must keep working once that limit is reached.
  - `tests/auth.test.js`: expects `DATA_VERSION` instead of `1`.

**Cross-lot edits:** none. `src/store/session.jsx` (one line on the health poll) and `package-lock.json` (root `engines` entry only, edited by hand) are inside the platform lot's ownership. The CSP line was left to the UI lot.

**Open issues / not done**
- **Browser smoke flake:** the first run with `SMOKE_SLOW=2` failed at the Manager camera step ("Latérale" button not found). The solo match finished before all 7 camera buttons were clicked; this is a timing issue at 1–2 fps, not caused by this stage. The rerun with `SMOKE_SLOW=1` passed 8/8.
- **Deviation on `engines`:** I set `>=22.12.0` rather than `>=22`, because Vite 8 needs `^20.19 || >=22.12`.
- **`scripts/ci-local.mjs`** is not done. It was not in this stage's goal; it is still needed for A4/A7 (`ci-local.mjs` running green on 8794).
- **CSP:** no `media-src` or `worker-src` change was needed (audio is same-origin, no blob workers). Self-hosted fonts in the CSP belong to the UI lot.
- **Windows event-loop numbers:** the median delay is 15.6 ms even at rest (timer resolution). An idle background Node process also showed spikes of 0.8–3.4 s with CPU near 0 %, which looks like Windows throttling. These numbers are pessimistic for a Linux host.
- **Data version change:** the first production start of this version will migrate the data to version 2, after making the backup copy first.
- **Not run here:**
  - real Nginx, PM2, systemd, Docker or Hostinger (no environment available);
  - Node 22 (only 26.7 is installed locally);
  - the off-site backup against a real remote (dry run and restore check only).
- **For the orchestrator, carried over from stage 1:** `.method/docs/profile.html` still points browser tests at port 8787. B11: deleted accounts stay in local backups for up to 7 days, to be stated in the privacy page (A5).

**Commit:** branch `lot/platform`, `8094cbd`, not pushed.

Files are in `C:/Users/gllme/0-DEV/pss-wt/platform`:
- `server/log.js`, `server/lock.js`, `server/migrate.js`, `server/health.js`, `server/compress.js`
- `scripts/compress-dist.mjs`, `scripts/load-test.mjs`, `scripts/backup-offsite.mjs`
- `deploy/ecosystem.config.cjs`, `deploy/lableague.service`
- `docs/mesures/charge-2026-10-20.json`

Evidence is in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/`:
- `evidence/platform/`: `21-accueil-compresse.jpg`, `resultats-etape2.json`, `load-inproc.json`, `load-inproc-supp.json`, `load-ws.json`
- `platform-s2-test.txt`
- `platform-s2-smoke-browser.txt`
- `platform-s2-smoke-browser-2.txt`
- `platform-s2-smoke-online.txt`
- `platform-verify-stage2.mjs`