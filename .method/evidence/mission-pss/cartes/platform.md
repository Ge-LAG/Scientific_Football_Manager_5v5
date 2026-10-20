# Platform, server and production readiness — audit map (branch `sprint-8`)

Scope read in full: `server/index.js`, `server/api.js`, `server/auth.js`, `server/db.js`, `server/ratelimit.js`, `shared/lobby.js`, `shared/profile.js`, `shared/rooms/{base,managerRoom,arenaRoom}.js` (they hold the WS protocol), `shared/progression.js`, `src/net/{connection,reload}.js`, `src/store/{session.jsx,challenges.js}`, `src/game/GameProvider.jsx`, `Dockerfile`, `.dockerignore`, `.env.example`, `.gitignore`, `deploy/HOSTINGER.md`, `.github/workflows/{ci,smoke}.yml`, `scripts/{dev.js,test-server.mjs,smoke-browser.mjs,smoke-online.mjs,smoke-uat2.mjs}`, `vite.config.js`, `package.json`, `.claude/launch.json`, tests `server/api/security/backup/auth/smoke-slow`, `.method/docs/{release,security,profile}.html`, `.method/records/{TD-005,D-002}.html`, `.method/work/W-043/047/048/051.html`.

Verification done (no project file modified): the five platform test files pass on local Node 26.7 (`node --test tests/api.test.js tests/auth.test.js tests/security.test.js tests/backup.test.js tests/server.test.js` → 37/37, 122 s; `server.test.js` alone needs ~65 s because of a deliberate 31 s reconnection wait). Every bug marked **[verified]** below was reproduced with throwaway probe scripts against a temporary server (temp data dir, random port) kept in the scratchpad.

Working-tree note: `scripts/test-server.mjs` is **untracked** and `.claude/launch.json` / `.gitignore` are modified (adds the `test-server` launch config on port 8791 and ignores `.test-data/`). Later agents rely on them; they must be committed with the next lot.

---

## 1. Architecture and data flow

### 1.1 Process model
One Node process (`server/index.js`, `createServer()` l.23) serves three things on **one port** (`PORT`, default 8787):

```
Browser ──HTTP GET──▶ serveStatic (dist/, SPA fallback to index.html)      index.js:29-47
        ──HTTP /api──▶ createApi handle() (JSON REST)                       api.js:201-230
        ──WS  /ws ───▶ WebSocketServer(maxPayload 8 KB) ─▶ Lobby ─▶ Rooms     index.js:58-98
                                                          │
                       reportResults(db, entries) ◀───────┘ (end of online match)  api.js:237-252
                       openDb(file) : in-memory object + debounced atomic JSON write   db.js
```

- `createServer({ port=8787, host="0.0.0.0", dataFile=<ROOT>/data/lableague.json, distDir=<ROOT>/dist, log })` returns `{ server, port, lobby, db, close }` (l.112). Tests and `scripts/test-server.mjs` use it in-process.
- Direct launch (l.116-125): reads `PORT`, `HOST`, `DATA_FILE`, else `DATA_DIR/lableague.json`; installs `uncaughtException`/`unhandledRejection` handlers that **log and continue** (l.117-118); `SIGINT`/`SIGTERM` → `app.close()` (heartbeat stop, `lobby.shutdown()`, terminate sockets, close servers, `db.close()` = final flush) → `exit(0)`.
- There is no `.env` loader: `.env.example` documents variables but nothing reads a `.env` file (needs `node --env-file=.env` or panel/PM2 env).
- The **same Lobby/Room code runs in the browser** for solo play: `createLocalConnection()` (`src/net/connection.js:13-28`) instantiates `new Lobby({ closeDelayMs: 1000 })` without `onResults` (so solo never grants XP/ELO), round-trips every message through `JSON.parse(JSON.stringify())` (l.19, l.23) to mimic the network, and exposes `window.__llLocal` (l.18). It runs on the **main thread**, next to Three.js rendering.

### 1.2 HTTP API (`server/api.js`)
Route table l.149-199; every route is under the general limiter; `auth` group also under the auth limiter. Responses are JSON with `cache-control: no-store` (`send()` l.19-27). Errors are `{ error: CODE }` with status from `HttpError` or `STATUS` map (l.9-12); unknown errors → 500 `SERVER_ERROR` + `console.error`.

| Method / path | Auth | Body / query | Response |
|---|---|---|---|
| GET `/api/health` | – | – | `{ ok, uptime, users, online, rooms, backup }` (l.150) — `backup` = date `YYYY-MM-DD` of last daily copy |
| POST `/api/auth/register` | – (auth limit) | `{ pseudo, password }` | 201 `{ token, user }` |
| POST `/api/auth/login` | – (auth limit + per-pseudo fail limit) | `{ pseudo, password }` | `{ token, user }` |
| POST `/api/auth/logout` | Bearer | – | `{ ok: true }` |
| GET `/api/me` | Bearer | – | `{ user }` (publicUser: everything but `passHash`, `salt`, `pseudoLower`) |
| PATCH `/api/me` | Bearer | any of `lang` (`fr`/`en`), `settings` (obj ≤2 KB), `club` (validated l.79-98, or `null`), `looks` (≤24 KB → `sanitizeLooks`), `loadouts` (≤8 KB → `sanitizeLoadouts`), `statAlloc` (≤8 KB → `sanitizeStatsMap`) | `{ user }`; empty/unknown patch → 400 `BAD_INPUT`; `stats`/`xp` never writable |
| DELETE `/api/me` | Bearer | `{ password }` | `{ ok }` |
| POST `/api/me/password` | Bearer | `{ oldPassword, newPassword }` | `{ ok, token }` — all sessions revoked, new token issued (l.178-185) |
| GET `/api/leaderboard?mode=manager\|arena` | – | – | `{ mode, rows[≤50] }` rows `{pseudo, elo, played, won, drawn, lost, xp, goals?}` |
| GET `/api/users/:pseudo` | – | – | `{ user }` public profile (minus `settings`, `loadouts`, `statAlloc`, l.130-134; still includes `id`, `lang`, `history`, `looks`, `club`, `stats`) |
| GET `/api/rooms` | – | – | `{ rooms: Room.info()[] }` (public, not ended) |

Body reader `readBody()` l.29-49: `BODY_LIMIT = 16 KB` (l.8) by `content-length` and streamed size → 413 `PAYLOAD_TOO_LARGE`; must be a JSON object → else 400 `BAD_JSON`/`BAD_INPUT`.

Client side: `api()` in `src/store/session.jsx:14-19` (fetch same-origin, `authorization: Bearer`), health poll every 30 s (l.38-41), `/api/me` on token change (l.42-45), profile push debounced: WS `profile` after 300 ms, `PATCH /api/me {looks, loadouts, statAlloc}` after 800 ms (l.76-80), errors swallowed (`.catch(() => {})`). `ManagerHub`/`ArenaHub` poll `/api/rooms` every 5 s.

### 1.3 WebSocket protocol (`/ws`, JSON text frames)
Connection lifecycle (`server/index.js:64-96`): per-IP cap 8 and global cap 3000 (l.63, close `1013 "busy"`), id `c<seq36><6 hex>`, token bucket 90 burst / 0.06 msg per ms ≈ 60 msg/s (l.72, l.76-77 — excess **silently dropped**), first message must be `hello` (others ignored until then), heartbeat ping every 20 s, terminate if no pong (l.97). `maxPayload: 8 KB` → close code 1009 on bigger frames. Broadcast serialisation is cached per message object (`WeakMap`, l.61-62). No `Origin` check, no `bufferedAmount` back-pressure.

**Client → server**

| Level | Type | Payload (validated by) |
|---|---|---|
| connection | `hello` | `{ token?, guestId? (/^[a-z0-9]{8,32}$/i), name? (letters/digits/_-. space, ≤20) }` (index.js:80-90) |
| lobby (`shared/lobby.js:29-61`) | `room.create` | `{ mode: "manager"\|"arena", opts }` — 1 per 2 s per connection, `MAX_ROOMS=500` |
| | `room.quick` | `{ mode, opts }` (same 2 s limit) → joins a public quick room or creates one |
| | `room.join` | `{ code }` (upper-cased, ≤12; 20 failed codes per connection) |
| | `room.leave`, `room.list` | – (`room.list` not throttled) |
| | `ping` | `{ c }` → `pong { c }` |
| | `profile` | `{ looks, loadouts, statAlloc }` → `sanitizeProfile()` (`shared/profile.js:13-15`), ≤2/s, last wins |
| Manager room (`managerRoom.js:71-89`) | `m.club {club}`, `m.bot {level}`, `m.start`, `m.pick {id}`, `m.autopick`, `m.autodraft`, `m.setup {lineup[5], formation, strategy, loadouts?, ready}`, `m.loadout {id, ids}`, `m.cmd {cmd:{type,id,pid,pu,out,in}}` (strings ≤32, l.278-282), `m.speed {1\|2\|4}` (host, vs bot), `m.pause {paused}` (host, vs bot), `m.rematch`, `emote {e}` |
| Arena room (`arenaRoom.js:161-188`) | `a.in {mx,mz ∈[-1,1], aim, b (11-bit mask BTN l.12)}` (client sends ≤30 Hz, `src/three/arenaView.js:287-307`), `a.slot {slot}`, `a.char {charId, loadout?}`, `a.loadout {ids}`, `a.switch {to: int\|"auto"}` (≥250 ms apart), `a.pause {on}` (solo only), `a.drill {kind: penalty\|freekick, for?: "against"}` (training only), `a.rematch`, `a.opts {halfSeconds ∈ 60/120/180/300, botLevel, teams[2]{name,color}}` (host, lobby), `a.start` (host), `emote {e}` (9 allowed, 1.5 s cooldown, `base.js:93-99`) |

**Server → client**

| Type | Payload |
|---|---|
| `welcome` | `{ id, pseudo, guest, guestId, user: publicUser\|null }` (local connection: `{ id:"local", local:true }`) |
| `error` | `{ code }` ∈ `RATE_LIMITED, BAD_MODE, SERVER_FULL, ROOM_NOT_FOUND, BAD_LINEUP` (all translated in `src/i18n/*`) |
| `room.joined` | `{ code, mode, seat }` (`seat` = `home\|away\|spec` or slot index / `"spec"`) |
| `room.left`, `room.closed` | – |
| `room.list` | `{ rooms: info[] }` — `info = { code, mode, phase, humans, opts, host }` (`base.js:45-48`) |
| `room.state` | personalised per member. Manager: `{ code, mode, phase, opts, paused, you{seat,host}, seats{home,away}, draft{turn,order,available,remainingMs}, rematch{votes,humans,you,code}, setupRemainingMs, spectators }` (`managerRoom.js:254-265`). Arena: `{ code, mode, phase, opts, teams, paused, canPause, you{slot,host}, rematch, slots[10], startInMs }` (`arenaRoom.js:347-355`) |
| `m.picked`, `m.init {setup, events}`, `m.snap {s, ev}` (every engine tick = 10×speed Hz, `managerRoom.js:221-231`), `m.report {report, progression}` | Manager match |
| `a.init {slots, teams, events}`, `a.snap {s, ev}` (~20 Hz: 2 ticks of 3 at `TICK_HZ`=30 + every event, `arenaRoom.js:305-308`), `a.end {score, ratings, mvp, stats, personal, slots, teams, progression}` | Arena match |
| `emote {from, e}`, `pong {c}` | |
| `conn.status {status}` | **client-local only** (emitted by `connection.js:38`, never sent by the server) |

Client connection (`createWsConnection`, `connection.js:30-69`): URL `ws(s)://<host>/ws`, sends `hello` on open, then on `welcome`: stores `guestId` in `localStorage["ll.guestId"]`, re-sends `profile`, re-joins `rejoin` room, flushes the offline queue. Reconnect backoff `min(8000, 500·2^retry)` forever. `ping` every 2 s → RTT EMA used by Arena prediction. Messages before the first subscriber are buffered (≤200, `emitter()` l.6-11) so `room.joined` is never lost.

`GameProvider` (`src/game/GameProvider.jsx`) maps messages to React state (l.23-37): `room.state → room`, `m.init/m.report/a.init/a.end → cache`, `room.left/closed → reset`, `error → toast`, stores the last online room in `sessionStorage["ll.lastRoom"]` and re-joins it after a reload if < 30 min old (l.40). Diagnostics globals used by smoke scripts: `window.__llGame` (l.51), `window.__llLocal`, `window.__ll3d` (`src/three/arenaView.js:420`). **Keep them** (or keep equivalent) — all three smoke scripts depend on them.

Reconnection identity: `BaseRoom.identity(client)` = `u:<userId>` or `g:<guestId>` (`base.js:22`); a returning identity gets its seat/slot back (`managerRoom.js:35`, `arenaRoom.js:57`). Rematch: one vote per identity, room created when all present humans voted or 15 s after first vote (`base.js:52-81`).

### 1.4 Persistence (`server/db.js`)
- File `data/lableague.json` (or `DATA_FILE` / `DATA_DIR`), shape `{ version: 1, users: {id → user}, sessions: {sha256(token) → {userId, expires, ttl}}, matches: [≤2000 {mode, date, participants[{pseudo,result}]}] }`.
- User shape (`createUser` l.109-120): `{ id (12-char base64url), pseudo, pseudoLower, passHash (128 hex), salt (32 hex), createdAt, lang, settings, club, xp, achievements[], stats{manager{played,won,drawn,lost,goalsFor,goalsAgainst,elo,bestWinStreak,winStreak}, arena{…,goals,assists,saves,tackles,shots,mvp,elo,…}}, history[≤30] }` + optional `looks`, `loadouts`, `statAlloc`. `shared/progression.js#ensureShape()` (l.94-101) back-fills missing fields lazily — the only "migration" mechanism; `version` is never read.
- Whole data set in memory; `markDirty()` → debounced `flush()` after `SAVE_DELAY = 1500 ms` (l.7, l.76-96), serialised writes, `writeAtomic()` = write `.<name>.<pid>.<rand>.tmp` then `rename` with Windows EPERM/EBUSY retries (l.227-238). **No fsync**, no lock file, single writer assumed.
- Corrupted file at start → refuses to start and names the latest backup (l.60-65) — never overwrites.
- Backups: `runBackup()` (l.23-35) copies the data file to `<dir>/backups/<base>-YYYY-MM-DD.json` once per date at start-up and every 24 h (l.216-222), keeps `BACKUP_KEEP` (default 7) newest; `db.lastBackup` exposed by `/api/health`. Same disk as the data → not off-site.
- Sessions: 32-byte random token, only its SHA-256 is stored (l.153-159), TTL 30 days sliding (renewed when < half TTL left, l.160-170), expired sessions purged on each new session.

### 1.5 Auth (`server/auth.js`)
Pseudo + password only. `scrypt` N=16384, r=8, p=1, 64-byte key, 16-byte random salt (l.4-5), `timingSafeEqual`, dummy hash for unknown pseudo (constant-ish time, l.38-46). Pseudo: NFC, 3-20 chars of `[A-Za-z0-9_\-.À-ÿ]`, case-insensitive unique, reserved `admin, administrateur, root, bot*, system, moderator, invite, guest, lableague` (l.7-8, l.23-30). Password 6-128 chars.

### 1.6 Rate limits and caps (current values)

| Where | Limit |
|---|---|
| `apiLimit` (api.js:139) | 120 requests / min / IP on all `/api/*` (health included) |
| `authLimit` (api.js:137) | 10 register+login / min / IP |
| `pseudoFailLimit` (api.js:138) | 10 failed logins / 15 min / pseudo (see bug B2) |
| WS per IP / total (index.js:63) | 8 / 3000 sockets |
| WS frame (index.js:58) | 8 KB |
| WS messages (index.js:72) | 90 burst, 60/s sustained, excess dropped |
| Lobby (lobby.js) | 1 `room.create`/`room.quick` per 2 s per socket, 20 wrong codes per socket, 500 rooms, empty room closed after 30 s (`closeDelayMs`), ended room closed after 10 min |
| Profile message | ≤ 2/s per socket |
| IP source | `clientIp()` api.js:53-57: right-most `X-Forwarded-For` entry unless `TRUST_PROXY=0` (**default: trusted**) |

---

## 2. Security review highlights

Good:
- Server-authoritative rooms; every client value is whitelisted or clamped (`sanitizeCmd`, `sanitizeClub`, `sanitizeLoadout`, `sanitizeAppearance`, `Number.isInteger` slot checks, prototype-free content tables — covered by `tests/security.test.js`).
- Passwords: scrypt + salt, constant-time compare, dummy hash; tokens hashed at rest; password change revokes sessions; account deletion requires password; no email or real name collected.
- Static server: NUL rejection, normalise + prefix check against `distDir` (index.js:32-34), security headers on static responses (index.js:16-21): `nosniff`, `Referrer-Policy`, `X-Frame-Options: SAMEORIGIN`, CSP `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'`; HSTS only when `X-Forwarded-Proto: https`.
- Token sent in the WS `hello` frame (never in a URL), bearer header for REST → no CSRF/CSWSH impact on accounts.
- No secrets required at all (nothing to leak); `.env` is gitignored.

Weak points (details and evidence in §6):
- Per-pseudo login limiter does not stop brute force (B2); IP limits rely on a spoofable `X-Forwarded-For` when the server is not behind a proxy, and `TRUST_PROXY` defaults to on (B3).
- DoS surface: unsanitised `opts.botClub` rebroadcast + unthrottled `room.list` + no WS back-pressure (B4); room exhaustion (B7); scrypt runs on the 4-thread libuv pool shared with all `fs` I/O (static `readFile`, DB writes) — a distributed login flood slows static serving and saves (consider `UV_THREADPOOL_SIZE=8+`).
- Per-IP caps vs. the product: "soirée entre collègues" from one office NAT: 8 sockets/IP < 10 Arena humans; 10 logins/min/IP; 120 API req/min/IP is consumed by ~10 tabs polling `/api/rooms` every 5 s. Make caps configurable (env) and raise them.
- No `Origin` check on `/ws` (only lets third-party pages open guest sockets from visitors' browsers; low impact).
- `x-forwarded-proto` is not set by the documented Nginx config, so HSTS is never sent (B12).
- CSP forward-compat for the premium mission: three.js `DRACOLoader`/`KTX2Loader` build **Blob-URL workers** and use **WASM** → need `worker-src 'self' blob:` and `script-src 'wasm-unsafe-eval'`; blob/media audio needs `media-src 'self' blob:`; `connect-src 'self'` matching `wss:` is not supported by older Safari (pre-15.4/16 on old iPads) — verify on a real device or add the explicit `wss://<host>` computed from the `Host` header.
- Static MIME table (index.js:15) lacks audio (`.mp3 .ogg .opus .wav .m4a`), 3D (`.glb .gltf .bin .ktx2`), `.wasm` (`instantiateStreaming` requires `application/wasm`), `.woff`, `.avif`, `.gif`, `.jpeg`, `.mp4/.webm` → served as `application/octet-stream` with `nosniff`. Works in Vite dev, breaks only in production → extend before adding CC0 sounds / premium assets.
- Third-party fonts: Google Fonts (index.html:11-12) send every visitor's IP to Google (GDPR exposure, see the 2022 Munich ruling) and break offline/PWA. Self-hosting the four OFL fonts fixes privacy, CSP and offline at once.
- Debug globals (`__llLocal`, `__ll3d`, `__llGame`) are exposed in production; harmless for online integrity (server-authoritative) but allow trivial cheating in local solo — acceptable since solo grants no XP; keep in mind for RPG progression (§3.12).
- Integrity of progression: XP can be farmed through online rooms against a bot (`room.create {mode:"manager", opts:{bot:"stagiaire", autostart:true, speed:4, halfTicks:300}}` → `m.autodraft` → `m.setup ready` → ~30-45 s per match, 110-185 XP; `xpForEntry` only caps goals, `progression.js:81-91`). Matters once XP drives levels/cosmetics/leaderboards.

---

## 3. Production readiness gaps

| Area | Current state | Gap / recommendation |
|---|---|---|
| HTTPS/TLS | Delegated to hPanel SSL or Nginx+certbot (HOSTINGER.md:48, 88). Client auto-switches to `wss://` (connection.js:32). | Needs a domain + certificate (PO). Add `proxy_set_header X-Forwarded-Proto $scheme;` to the Nginx sample so HSTS is emitted; add an HTTP→HTTPS redirect block. |
| Reverse proxy | Nginx sample (HOSTINGER.md:70-83) with WS upgrade, `X-Forwarded-For`, 120 s read timeout. | No `X-Forwarded-Proto`, no `gzip on; gzip_types application/javascript text/css application/json image/svg+xml;` (Nginx default compresses only `text/html`), no `client_max_body_size`/rate limiting. The Node server itself never compresses: dist is 1.75 MB raw vs ~0.55 MB gzip (effects chunk 797 KB → 219 KB). Ship a ready `deploy/nginx.conf` and/or pre-compressed `.br/.gz` assets served by `serveStatic` with `Accept-Encoding` negotiation. If Hostinger adds a CDN in front, the right-most XFF becomes the CDN IP → all users share one rate-limit bucket. |
| Process manager | PM2 (`pm2 start server/index.js`, `pm2 startup`) or Docker `--restart unless-stopped`; graceful SIGTERM flush. | No `ecosystem.config.cjs` (env, `max_memory_restart`, **`instances: 1` / fork mode** — cluster mode would corrupt the JSON DB), no `pm2-logrotate`, no systemd unit alternative. `uncaughtException` is swallowed (index.js:117) — keeps rooms alive but can leave inconsistent state; at least count/log them and expose in health. |
| Logs | `console.log/error` only (`[http]`, `[api]`, `[ws]`, `[db] save`, `[room]`). No request log, no timestamps, no levels. | JSON-lines logger with timestamp/level, request id, no tokens/passwords/IPs beyond what is needed (security guide); log rotation; error counters for health. |
| Monitoring | `/api/health` (uptime, users, online, rooms, backup date). Docker `HEALTHCHECK` with hard-coded port 8787 (Dockerfile:21). | Health does not reflect DB write failures (flush errors are only logged, db.js:80, l.93) — add `lastSaveAt/lastSaveError`, event-loop lag, memory, version; return 503 when the last save failed. External uptime monitor + alert recipient (PO account). Health also counts toward the 120/min IP limit. |
| Backups | Daily local copy, 7 kept, restore procedure documented (HOSTINGER.md:99-126), corrupt-file guard tested. | Same disk → no protection against disk/VPS loss; off-site copy is only a tip (l.125). Provide `scripts/backup-offsite.*` (rclone/rsync/S3 with env credentials) + a scheduled restore test. Account deletion is not purged from backups (7 days) — state it in the privacy notice. |
| JSON-file DB scaling | Whole dataset serialised on every dirty save (≥1.5 s apart). | Measured: a fully customised user ≈ 10.6 KB → 1k users 10.6 MB / 55 ms stringify; **10k users 106 MB / ~0.5 s event-loop block per save** (Arena ticks at 30 Hz stutter, snapshots stall); ~50k users ≈ 532 MB, close to V8's max string length (~2^29 chars) → `JSON.stringify` throws and **every save fails**. Single instance only (no lock file, two processes = last writer wins). Leaderboard is O(N log N) per request. Plan: SQLite (`node:sqlite`, built into Node ≥22.5, no native module) or per-user files; meanwhile add a PID lock file and an fsync. |
| Server CPU after D-002 | Manager rooms tick a light statistical engine (10×speed Hz). | Manager on `ArenaSim` = 30 Hz physics + bot brain × speed (×4 → 120 steps/s per room) on the single event loop shared by all rooms; `m.snap` is currently broadcast **every** tick (managerRoom.js:229) → must be decimated like the Arena (~20 Hz). Re-measure capacity (HOSTINGER.md:137-143 numbers become wrong); consider `worker_threads` per N rooms later. In the browser, local solo would run sim+brain on the main thread with rendering — consider a Web Worker for `createLocalConnection`. |
| CI without Actions credits | `ci.yml` (push to `main` + PRs: `npm ci`, `npm test`, `npm run build`, `python .method/tools/method.py validate --project-ready`); `smoke.yml` manual only. Roadmap: no credits, everything local. | Branch `sprint-8` pushes never trigger CI (only PR). Agent-doable: a single local gate `scripts/ci-local.mjs` (test → build → method validate with `python3.11` → start a test server on a free port with a temp data dir → smoke subsets → stop → non-zero exit on failure). PO options: self-hosted runner on the PO PC (free minutes), make the repo public (Actions free; check colleagues' names first), or another forge. Local Node is 26.7 while CI/Docker use 22 and `engines` says `>=20` — pin `engines` to `>=22`, add `.nvmrc`, avoid Node ≥23-only APIs. |
| Build on Hostinger | Doc build command `npm ci && npm run build`. | If the panel sets `NODE_ENV=production` during install, `npm ci` omits devDependencies (`vite`, `@vitejs/plugin-react`) and the build fails — use `npm ci --include=dev && npm run build`. `react`, `react-dom`, `three` are runtime `dependencies` but the server only needs `ws` → move them to devDependencies to slim the Docker image and the Hostinger install. |
| Docker | Multi-stage, non-root, `/data` volume, healthcheck. | `.dockerignore` misses `.test-data`, `smoke-uat2`, `.env`, `.claude`, `Vision`, `tests`, `scripts`. Healthcheck ignores `PORT`. |
| PWA / offline (W-043) | Nothing: no manifest, no service worker, only `public/favicon.svg`. Fonts from Google. SPA fallback returns `index.html` (200, `text/html`) for **missing `/assets/*` files** (index.js:36), which `reloadOnChunkError` relies on today. | W-043 plan is sound (manifest, 192/512 icons, generated precache list, prod-only registration, never cache `/api/` or `/ws`, versioned cache, "new version — reload" banner). Additionally: return 404 for missing `/assets/*` (a SW must not precache HTML as JS); serve `sw.js` with `no-cache` (already true for non-`/assets/` files); self-host fonts; add `.webmanifest` icon MIME `image/png` (present). Icons can be rasterised by an agent with headless Chrome (`Page.captureScreenshot` of the SVG logo with `Emulation.setDefaultBackgroundColorOverride` transparent). |
| Environment variables | `PORT, HOST, DATA_DIR, DATA_FILE, TRUST_PROXY, BACKUP_KEEP` (+ smoke: `SMOKE_URL, SMOKE_SLOW, CHROME, ONLY`). | `.env` never loaded (use `node --env-file-if-exists=.env`, Node ≥22.9, in `npm start`). `TRUST_PROXY` should default to **off** (safe when exposed directly) or be required. Missing knobs: per-IP WS cap, API/auth limits, `LOG_LEVEL`, `MAX_ROOMS`. |
| Health checks | `/api/health` 200 JSON. | See Monitoring; also add `version`/`commit`. Listen errors (EADDRINUSE) are logged as `[fatal évité]` then the process exits with code 13 (bug B10). |
| Legal pages | Only a one-line privacy note on Account/Profile (`account.privacy`). | France/EU: a public site needs **mentions légales** (publisher identity/contact, hosting provider name, address, phone — LCEN art. 6) and a **privacy notice** even with "no personal data": pseudonyms, IP addresses (rate limiting, proxy logs), game history, `localStorage` (strictly necessary → no consent banner needed), Google Fonts transfer, retention (sessions 30 days, backups 7 days, `matches` keep pseudos after deletion — B11), rights (deletion in profile), contact. Plus a CC0/OFL **licence register** page (D-002 makes it a release item) and, since characters are real colleagues, their written consent (PO). Agent can draft FR/EN pages with placeholders; PO supplies identity and validates. |
| Versioning | `package.json` 3.0.0, package name `lab-league`, no git tags, no CHANGELOG, version not shown anywhere. | Inject `__APP_VERSION__` + commit SHA at build (Vite `define`), return it in `/api/health` and in `welcome`, add a **protocol version** to `hello/welcome`: after a deploy, old tabs reconnect with old code to a new server (the D-002 Manager rewrite changes `m.init/m.snap`), so the client must show "new version — reload" instead of breaking (same banner as W-043). Bump to 4.0.0 for "Pro Scientific Soccer"; PO tags releases. |
| Data migrations | `version: 1` never checked; `ensureShape` lazily patches stats. | RPG progression (per-scientist XP/levels, specialisation tree, cosmetics) needs a real `migrate(data)` keyed on `version`. Note the order in `openDb`: the start-up backup runs **after** load (db.js:216-219) — take the pre-migration backup **before** migrating. |
| Rename to "Pro Scientific Soccer" | Brand appears in `index.html`, `server/index.js` log, `deploy/HOSTINGER.md` (23×), Dockerfile, package.json, i18n, `scripts/smoke-online.mjs:67` (`P.has("Lab League")` — **will fail after the rename**), tests. | Keep the data file name `lableague.json` and backup prefix (renaming the default orphans production data and backups), keep `localStorage` keys `ll.*`, add the new brand to `RESERVED` pseudos (auth.js:8), update the smoke wait string. |

---

## 4. Agent (local) vs PO

**An agent can do locally (no external account):**
- All code fixes in §6; configurable limits; protocol/app version handshake; health enrichment; PID lock file + fsync; MIME table; pre-compressed assets; 404 for missing assets; self-hosted fonts (download OFL woff2 files → `public/fonts/`, licence register entry).
- PWA (manifest, generated precache list, SW, update banner, icons rasterised via headless Chrome), offline smoke with `Network.emulateNetworkConditions`.
- `deploy/nginx.conf`, `deploy/ecosystem.config.cjs` (fork mode, 1 instance), systemd unit sample, Docker/`.dockerignore` fixes, `scripts/backup-offsite` template (credentials from env, not run), restore-test script, `scripts/ci-local.mjs`, load/bench script for the server (N rooms in-process, event-loop lag).
- Drafts of mentions légales / privacy / licences pages (FR+EN) with placeholders, README/HOSTINGER updates, release record in `.method`.
- Headless verification of gamepad (emulated `navigator.getGamepads`), touch (`Emulation.setTouchEmulationEnabled`), offline, speech (stubbed `speechSynthesis`), two-browser online play (smoke-online) — see §5.
- Commits per lot on `sprint-8` (D-002), **no push**.

**Requires the PO (Guillaume):**
- Hosting choice and account (Hostinger VPS vs Cloud Node.js app — WebSocket support must be confirmed on Cloud), payment, SSH keys, hPanel env vars (`DATA_DIR`, `TRUST_PROXY`), persistent data folder.
- Domain purchase/availability check for "Pro Scientific Soccer", DNS records, TLS issuance (hPanel/certbot needs DNS first), HSTS decision; trademark check of the new name.
- Off-site backup storage account and credentials; uptime-monitor account and alert recipient.
- GitHub: Actions billing/credits or making the repo public, self-hosted runner install, branch protection, pushing `sprint-8`, merging to `main`, tags/releases.
- Legal content: publisher identity and contact, host details for mentions légales, privacy contact, consent of the real colleagues used as characters, sign-off of the CC0/OFL licence register, Higgsfield pilot (TD-005, needs the PO's account).
- Real devices: physical gamepad (Xbox/PlayStation/8BitDo on Chrome/Edge/Firefox/Safari), iPad Safari and Android tablets (W-044, also the `connect-src` wss check on older iPadOS), low-end phones, real-GPU visual validation (TD-004 in Edge), speech voices per OS (Windows/macOS/iOS/Android FR+EN), PWA install on iOS/Android, online play across real networks (NAT, 4G), final acceptance of each W item.

---

## 5. Smoke scripts: how they work and how to run them

### 5.1 Ports and data directories
| Purpose | Port | Data | Notes |
|---|---|---|---|
| `npm start` / recette / `launch.json` "server" | 8787 | `data/lableague.json` (real, gitignored) | **Never** target by default |
| Vite dev (`npm run dev` / "client") | 5173 | – | proxies `/api` and `/ws` to 8787 (`vite.config.js:7`) |
| Test server `node scripts/test-server.mjs` / `launch.json` "test-server" | 8791 (`PORT` env overrides) | `.test-data/test-<port>.json` + `.test-data/backups/` (gitignored) | binds `127.0.0.1`, serves `dist/` (**run `npm run build` after every client change**), no file watching, no SIGINT flush (data is disposable) |
| Chrome DevTools | random 9300-9799 (browser, uat2), 9800-9949 (online) | profile in `%TEMP%/ll-smoke-*`, `ll-uat2-*`, `ll-online-*` (never cleaned) | |

### 5.2 Mechanism (all three scripts)
Plain Node + `ws`, no Puppeteer: find Chrome/Edge (`CHROME` env, then `C:/Program Files/Google/Chrome/Application/chrome.exe`, Edge, `/usr/bin/google-chrome`, `/usr/bin/chromium` — both Windows browsers exist on this PC), spawn `--headless=new --remote-debugging-port=<p> --use-angle=swiftshader --enable-unsafe-swiftshader` (software WebGL: Arena runs at 1-2 fps), attach to the page target over CDP, then use `Runtime.evaluate` (clicks by button text, `has(...)` on `document.body.innerText`), `Page.captureScreenshot`, `Emulation.setDeviceMetricsOverride`, `Input.dispatchMouseEvent/TouchEvent/KeyEvent`. State is read from `window.__llGame` (room/joined/status/cacheKeys), `window.__ll3d` (camera, `latest` snapshot, `mySlot`, `camMode`, `looks`, `renderer`, `pipeline`) and `window.__llLocal` (in-browser Lobby: `rooms`, `sim`, `brain`) and from `localStorage` keys (`ll.token, ll.looks, ll.statAlloc, ll.loadouts, ll.settings, ll.lang, ll.season, ll.challenges, ll.training, ll.guestId, ll.club, ll.guestName`). Each step is wrapped in `step(name, fn)` → `✔/✖/ℹ` lines; exit code 1 if any `✖`. Text matching is **French by default** (and English where the step switches language) — UI copy changes require updating the scripts.

- `scripts/smoke-browser.mjs [url] [outDir=smoke-out]`: solo journey (home FR, content pages, EN switch, Manager vs bot with 3D cameras, Arena vs bots with movement/switch/menu, settings/controls, locker room + stat preset, mobile 390 px overflow). Needs only static files (local Lobby).
- `scripts/smoke-online.mjs [url] [outDir=smoke-out]`: registers two random accounts via `POST /api/auth/register` (so it consumes 2 of the 10/min auth budget of 127.0.0.1), two isolated browser contexts, Manager private room by code → draft → match → report XP → rematch; Arena two humans + appearance visibility + menu-without-pause + Arena rematch; deletes both accounts at the end (left behind if the run crashes). `ONLY=manager` runs only the Manager steps (Arena steps always run). Waits up to 5 min for natural match ends.
- `scripts/smoke-uat2.mjs [url] [outDir=smoke-uat2] [steps=all|td002,td003,td006,td007,td007t,td008,w033,td004,w037,w038,w039]`: regression of UAT-002 fixes and sprint-8 features; JPEG captures + `resultats.txt`; starts with `localStorage.clear()`; mutates the in-browser sim through `__llLocal` for deterministic situations. `td004` is excluded in CI (visual validation by the PO).
- Waits: one factor `SMOKE_SLOW` (default 1) multiplies `waitFor` and `sleep`; `PAGELOAD = 60000`. `tests/smoke-slow.test.js` **statically enforces this structure** (single `const SLOW =`, single `waitFor` definition, exactly two `new Promise(r => setTimeout` wrappers, `PAGELOAD = 60000`, npm scripts names, `smoke.yml` content with `PORT=8791`, `DATA_FILE=`, step list without `td004`) — edits must keep those patterns.

### 5.3 Commands (Windows, from the repo root)
```bash
npm run build                                   # always before a browser check
node scripts/test-server.mjs                    # or preview_start name "test-server" (.claude/launch.json)
# second shell; write captures to the scratchpad to keep the repo clean
node scripts/smoke-browser.mjs http://localhost:8791 "<scratchpad>/smoke-out"
node scripts/smoke-online.mjs  http://localhost:8791 "<scratchpad>/smoke-online"
SMOKE_SLOW=2 node scripts/smoke-uat2.mjs http://localhost:8791 "<scratchpad>/smoke-uat2" w037,w038,w039
```
PowerShell: `$env:SMOKE_SLOW=2; node scripts/smoke-uat2.mjs ...`; another port: `$env:PORT=8795; node scripts/test-server.mjs`. Default output dirs: `smoke-out/` is gitignored but **`smoke-uat2/` is not** — pass a scratchpad path. Delete `.test-data/` to reset test accounts. `.method/docs/profile.html` still tells agents to run smoke against `http://localhost:8787` — outdated, follow the scripts (8791).

### 5.4 Recipes for new features (headless)
- Offline / PWA: `Network.enable` + `Network.emulateNetworkConditions {offline:true, latency:0, downloadThroughput:-1, uploadThroughput:-1}`, reload, assert home renders; service workers work on `http://localhost` (secure context).
- Gamepad: `Page.addScriptToEvaluateOnNewDocument` defining `navigator.getGamepads = () => [fakePad]` (the game polls it in `src/three/input.js:46`; `ControlsPanel` listens to `gamepadconnected`), mutate `fakePad.axes/buttons` between frames.
- Touch/tablet: `Emulation.setTouchEmulationEnabled {enabled:true, maxTouchPoints:5}` + `setDeviceMetricsOverride {mobile:true}` + `Input.dispatchTouchEvent` (pattern in smoke-uat2 `w033`).
- Voices: headless Chrome usually has no `speechSynthesis` voices; stub `speechSynthesis.speak` to record utterances (`src/audio/voice.js` already guards missing API).
- Audio: `--autoplay-policy=no-user-gesture-required` is passed in browser/uat2 scripts, not in online.
- Two players: copy the `page(name)` helper of smoke-online (separate `Target.createBrowserContext`).

---

## 6. Bugs (with evidence)

**B1 — High — Fully customised players are locked out of online play (WS frame > `maxPayload`) [verified].** `server/index.js:58` sets `maxPayload: 8 * 1024`; the client sends its whole profile `{ t:"profile", looks, loadouts, statAlloc }` on every `welcome` (`src/net/connection.js:48`) and after each edit (`src/store/session.jsx:78`). `LookEditor` stores full sanitised appearances (~365 B per scientist). With all 16 scientists customised (look + stat allocation + loadout) the frame is 9,012 bytes → server closes with **1009**; `ws.onclose` (connection.js:57-62) reconnects and resends the same frame → endless reconnect loop. Probe: looks only 5,871 B OK; looks+statAlloc 7,986 B OK (184 B of headroom); +loadouts 9,012 B → closed 1009. RPG data per scientist and W-046 extra scientists make this certain. Fix: raise `maxPayload` (e.g. 64 KB) with per-type size checks, and send profile deltas (per scientist) rather than the whole map. Related: `PATCH /api/me` body limit 16 KB (`api.js:8`) is smaller than the per-field cap for `looks` 24 KB (`api.js:113`); `pushProfile` PATCHes looks+loadouts+statAlloc together (~9 KB today) and swallows 413s (`session.jsx:79`).

**B2 — Medium (security) — Per-pseudo login limiter does not stop brute force [verified].** `api.js:155-160`: the limiter is consulted only after a failed attempt and only changes 401 → 429; a correct password is still accepted while "locked". Probe: 25 wrong guesses from rotating IPs → 10×401 then 429s; 26th attempt with the right password → **200 + token**. Effective throttling is only 10/min/IP (and IPs are spoofable, B3). Fix: check (without incrementing) the pseudo bucket before verifying, refuse all attempts while locked (accepting a short lockout window), or add progressive delay.

**B3 — Medium (security) — `X-Forwarded-For` trusted by default; per-IP limits bypassable when exposed directly [verified].** `clientIp()` (`api.js:53-57`) trusts XFF unless `TRUST_PROXY === '0'`; `.env.example:8` and HOSTINGER.md:26 default to 1; Docker Option C publishes `-p 8787:8787` (HOSTINGER.md:149). Probe: one real IP opened 12 WebSockets (cap 8) by varying `x-forwarded-for`; the same trick bypasses `authLimit`/`apiLimit`. Behind a CDN + proxy chain the right-most entry is the CDN → all users share one bucket. Fix: default to not trusting, or trust only when `req.socket.remoteAddress` is a configured proxy address; document per-platform.

**B4 — Medium (DoS) — Unsanitised `opts.botClub` rebroadcast to everyone, unthrottled `room.list`, no back-pressure [verified].** `ManagerRoom` keeps `botClub` as the raw client object (`shared/rooms/managerRoom.js:22-23`); `publicOpts()` returns `{...this.opts}` (`base.js:48`) which goes into every `room.state`, every `room.list` reply (`lobby.js:50`, `97`) and `GET /api/rooms`. Probe: a public room created with a 7 KB `botClub.junk` → `/api/rooms` 7,244 bytes containing the junk; `room.state.opts.botClub` keys `["name","junk"]`. `room.list` has no per-socket throttle (only the 60 msg/s bucket) and `send()` (`index.js:74`) ignores `ws.bufferedAmount`, so a slow-reading client can make the server buffer `rooms × 8 KB × 60/s` per socket until heartbeat termination (≤40 s). Fix: sanitise `botClub` at creation (reuse `sanitizeClub`) and exclude it from `publicOpts`, throttle `room.list`, drop/terminate sockets above a `bufferedAmount` threshold.

**B5 — Medium (correctness) — Stale ELO used as opponent rating for every match after the first on the same socket [verified].** `index.js:86` snapshots `elo` into the client object at `hello`; `ManagerRoom.join` copies it to `seat.elo` (`managerRoom.js:40`); `end()` passes it as `oppElo` (`managerRoom.js:243`); nothing refreshes it after `reportResults`. The rematch flow (`base.js:80` re-enters the same client objects) therefore rates match 2..n against the ratings from connection time. Probe (Alice beats Bob repeatedly): `oppElo` stays 1000/1000 while real ratings go 1016/984 … 1098/902; at 1098 vs 902 Alice gains +12 instead of the correct +8. Fix: read the opponent's current ELO from the DB at match end (pass a lookup through `onResults`) or refresh `client.elo` from `reportResults` results.

**B6 — Low — Malformed percent-encoding on any static path returns 500 and logs a stack trace [verified].** `decodeURIComponent` (`index.js:31`) throws `URIError`, caught by the generic handler (`index.js:54`) → `console.error("[http]", e)` + 500. Static routes have no rate limit, so this is a cheap log-flooding vector. Probe: `GET /%E0%A4%A` → 500 + one error line. Fix: try/catch → 400.

**B7 — Low (DoS) — Room exhaustion.** Creating a room makes the socket leave its previous one, which stays alive 30 s (`lobby.js:16`, `86-90`); with 1 creation per 2 s (`lobby.js:35`) a socket holds ~15 rooms, an IP with 8 sockets ~120, so ~5 IPs (or one with B3) reach `MAX_ROOMS = 500` (`lobby.js:9`) → `SERVER_FULL` for everyone. `createRematch` bypasses the cap (`base.js:75`). Fix: per-IP/identity room quota, close an empty never-started room immediately when its creator leaves.

**B8 — Low — Client offline queue and stale `welcome`.** `connection.js:33,57-65`: `welcome` is not reset on close, so between the new socket's `open` and its new `welcome`, `send()` writes directly instead of queueing (frames sent before the server has processed `hello`/the re-join can be dropped or hit no room); the queue is unbounded and replays every stale `a.in` (30 Hz × up to 8 s ≈ 240 frames) at reconnect, beyond the server's 90-frame burst → the excess, possibly including real commands, is silently dropped (`index.js:76-77`). Fix: `welcome = null` on close, drop transient types (`a.in`, `ping`) from the queue, cap it.

**B9 — Low (i18n) — French guest suffix forced on all players.** `index.js:87` builds `"<name> (invité)"` / `"Invité-XXXX"` server-side; English UIs show it verbatim (no translation in `src/`). Send `guest: true` and let the client format.

**B10 — Low (ops) — Listen failure is mislabelled and exits via an unsettled top-level await [verified].** `server.listen` errors are not wired to the promise (`index.js:100`); with the global handler (`index.js:117`) EADDRINUSE prints `[fatal évité] … EADDRINUSE` then "Detected unsettled top-level await", exit code 13. Reject the promise on `'error'` and exit with a clear message.

**B11 — Low (privacy) — Deleted accounts keep their pseudo in `matches[]` and backups.** `reportResults` records `participants: [{ pseudo, result }]` (`api.js:245,249`); `deleteUser` (`db.js:140-148`) does not scrub them (up to 2000 matches), and backups keep the user for `BACKUP_KEEP` days. `matches` is never read by any route — drop the pseudo (store user id, delete on account removal) or stop recording.

**B12 — Low (ops/doc) — HSTS never sent and no compression with the documented Nginx.** `index.js:41` requires `X-Forwarded-Proto: https`, which the sample (`HOSTINGER.md:70-83`) does not set; no `gzip` directives (Nginx default compresses only `text/html`) while the Node server sends 1.75 MB of uncompressed JS/CSS.

**B13 — Low — Already-authenticated WebSockets survive a password change.** `POST /api/me/password` revokes sessions (`api.js:183`) but open sockets keep `userId` (`index.js:86`) until they reconnect; acceptable but worth closing sockets of that user.

**B14 — Low (design) — Arena ELO is never updated** (`oppElo: null`, `arenaRoom.js:327`) while the Arena leaderboard sorts by `elo` (`db.js:194`): every row shows 1000 and the order is effectively by wins.

**B15 — Low (risk, not reproduced) — Hostinger build may fail** if `NODE_ENV=production` is set during `npm ci` (devDependencies skipped, `vite` missing); doc command at `HOSTINGER.md:43`.

**B16 — Docs/hygiene.** `.method/docs/profile.html` points E2E runs at 8787 (contradicts the scripts' "never 8787" rule); `smoke-uat2/` output folder not in `.gitignore`; `scripts/test-server.mjs` untracked; `scripts/dev.js` uses `shell: true` on Windows so `kill()` can orphan `node`/`vite` children holding 8787/5173.

### Suggestions (not bugs)
- Make all caps env-configurable and raise per-IP WS cap (≥16-32) for office/LAN parties; exclude `/api/health` from the per-IP API limiter or give it its own.
- `writeAtomic`: `fh.sync()` before rename; clean stale `.tmp` files at start; PID lock file next to the data file.
- Add `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`; ETag/Last-Modified for non-hashed files.
- RPG progression: keep XP/levels server-authoritative for online and leaderboards; local solo progress (W-051 says solo grants no XP) would be untrusted — fine for cosmetics only, never for ranking; add anti-farm rules (minimum match duration, daily XP soft cap vs bots).
- Return 404 (not `index.html`) for missing `/assets/*`, adapt `reloadOnChunkError` accordingly before introducing a service worker.
- Show a clear message on close code 1013 ("server busy") instead of silent reconnect loops.
