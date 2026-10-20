```json
{
 "verdict": "The lot mostly works, but it has one high-severity regression and should get one more pass before merge. Re-verified on 2026-10-20 in C:/Users/gllme/0-DEV/pss-wt/platform at b1c42f4, with no files modified:\n- `npm test`: 740 passed, 0 failed.\n- `npm run build`: green; dist/version.json shows commit b1c42f42e4, protocol 2.\n- `node scripts/ci-local.mjs --port 8794 --skip test,build --smoke legal`: green (method validation went through the same-content fallback, 7/7 HTTP/WebSocket checks, smoke-legal 8/8).\n- `ci-local --smoke online` on port 8794: green, 7/7 in 8 min 29 s.\n\nMost A1–A7 claims hold when read against the code: B1 deltas and frame splitting, B5, B7, B8, B9, B10, B11, B14, version and protocol handshake, health 503, lock, migration ordering, precompression with byte ranges, deploy kit, legal pages, PRODUCTION.md.\n\nAdversarial probes, run in process and on port 8794 with scripts in the scratchpad (platform-s4/probe1.mjs and probe-flood.mjs), confirmed these problems:\n- **High:** raising the WebSocket payload limit to 64 KB, with the per-type limit checked only after JSON.parse, lets one unauthenticated IP stall the event loop. Measured: CPU 58 % and loop p99 357 ms, against 3.7 % and 16.6 ms under the pre-lot limits.\n- **Medium:** the B2 per-pseudo lock can be bypassed with concurrent requests (39 wrong guesses and the correct password accepted in a single burst).\n- **Medium:** the B13 client flow erases the new token from shared localStorage when another tab is connected.\n- **Medium:** all per-IP limits are keyed by the full IPv6 address, so the new room quota and connection caps fall to a single /64.\n- **Medium (legal):** the footer and account page still say \"no personal data\", which contradicts the new privacy page.\n- **Low:** a malformed request target still returns 500 with a logged stack trace (B6 leftover). There are also several low-severity consistency, documentation, test-quality and merge-risk issues, listed below.\n\nNo D-001, Vision, tactics-lock or .method violations were found. Cross-lot edits match what the stage reports declared.",
 "findings": [
  {
   "severity": "high",
   "title": "WS frame limit raised to 64 KB for every message type and checked only after JSON.parse: one unauthenticated IP can stall the event loop",
   "file": "server/index.js",
   "line": 290,
   "criterion": "A1 (B1/B4 DoS hardening), A3 (production readiness)",
   "detail": "shared/protocol.js:15-18 sets maxPayload (MAX_FRAME_BYTES) to 64 KB for ALL messages. server/index.js:290 runs JSON.parse(raw.toString()) and only then, at line 292, applies frameLimit(msg.t) (8 KB unless the type is profile). This applies before hello too, so no authentication is needed. Parsing a dense 64 KB frame costs about 2.8 ms, against 0.39 ms for 8 KB (micro-benchmark). The 60 msg/s per-socket bucket and the new WS_PER_IP default of 16 (was 8) multiply this. Reproduced with platform-s4/probe-flood.mjs against a test server on 8794: one client process, 16 sockets, 64 KB frames of type a.in, no hello. Server cpuPct reached 57.9 %, loop p99 357 ms, max 515 ms, and /api/health latency 220–554 ms (2–33 ms before). Same probe at pre-lot limits (8 sockets, 8 KB frames): cpuPct 3.7 %, p99 16.6 ms. A faster attacker, or two IPs, saturates the core, and every Arena/Manager room ticking at 30 Hz stutters. Fix: reject raw.length > DEFAULT_FRAME_BYTES BEFORE parsing unless the raw prefix is a profile message from a hello'd client; budget large frames in bytes per second rather than messages; keep profile frames authenticated or guest-identified only."
  },
  {
   "severity": "medium",
   "title": "B2 per-pseudo lock bypassed by concurrent login attempts (check-then-act race)",
   "file": "server/api.js",
   "line": 221,
   "criterion": "A1 B2 (login lockout must refuse all attempts while locked)",
   "detail": "The handler calls pseudoFailLimit.blocked(key) (line 221), then awaits auth.login() (async scrypt), and increments the counter only in the catch (line 223). Every request in a concurrent burst passes the blocked() check before any failure is recorded. Probe (platform-s4/probe1.mjs, 40 distinct client IPs, authPerMin raised to simulate many sources): 40 simultaneous POST /api/auth/login for one pseudo, 39 wrong passwords plus the correct one last, returned 39×401 and 1×200 with a token. The lock only engaged afterwards (the next correct attempt got 429). With k IPs (trivial from an IPv6 /64, see the IPv6 finding), each 15-minute window yields k×AUTH_LIMIT_PER_MIN guesses instead of LOGIN_FAIL_LIMIT. Fix: reserve a slot before verifying (count in-flight attempts and release on success), or serialise attempts per pseudo. Missing test: the stage-1 B2 test is sequential only."
  },
  {
   "severity": "medium",
   "title": "B13 client: a revoked tab erases the NEW token from shared localStorage after a password change",
   "file": "src/store/session.jsx",
   "line": 143,
   "criterion": "A1 B13 (sessions closed on password change; changing tab keeps working)",
   "detail": "Scenario: the user is in an online room in tab B and changes the password in tab A. The server closes every socket of the account with 4001. Tab B's onRevoked reads tokenRef.current, which is still the OLD token (tab B never learns the new one; there is no storage listener). GET /api/me then returns 401, and the handler unconditionally runs ls.set('ll.token', null). That erases the new token tab A just stored in the same localStorage. Tab A keeps working in memory but is logged out on the next reload or visit. Single-tab variant: changePassword (line 88) updates tokenRef only on the next React render. If the 4001 close event fires before that render (likely on localhost or a LAN, where the close follows the HTTP response by under a millisecond), onRevoked uses the old token, and the 401 handler also clears the token and state that setToken(new) just set, logging the user out right after the change. Fix: in the 401 path, adopt ls.get('ll.token') when it differs from tk, and ignore the 401 if tokenRef.current changed meanwhile. Not covered by tests: only connection.js 4001 handling is tested, not session.jsx."
  },
  {
   "severity": "medium",
   "title": "All per-IP limits (new room quota, WS cap, auth/API limiters) are keyed by the full IPv6 address",
   "file": "server/config.js",
   "line": 51,
   "criterion": "A1 B3/B7 (room exhaustion, per-IP caps)",
   "detail": "clientAddress() only unmaps ::ffff: IPv4 addresses. The keys used by perIp (server/index.js:274-281), Lobby.ownerOf ('ip:'+ip, shared/lobby.js:90) and the rate limiters are the full /128. nginx.conf listens on [::]:443, and clients on a single IPv6 /64 (the normal allocation for a home line or a VPS) have 2^64 distinct keys. Example: 32 addresses × WS_PER_IP 16 = 512 sockets, each holding one live room, reach MAX_ROOMS 500. Everyone then gets SERVER_FULL. The same holds for WS_MAX 3000, and it multiplies the B2 race above. The B7 fix (16 live rooms per address) and the raised per-IP WS cap therefore do not protect the server against a single IPv6 attacker. Fix: key IPv6 clients by /64 (or /56) prefix in clientAddress, or keep a second key for limits."
  },
  {
   "severity": "medium",
   "title": "Footer and account page still claim 'Aucune donnée personnelle collectée', contradicting the new privacy page",
   "file": "src/i18n/fr.js",
   "line": 4,
   "criterion": "A5 (legal drafts FR/EN, privacy accuracy)",
   "detail": "footer.text (fr.js:4, en.js:4) appears on every screen, and account.privacy (fr.js:51, 'Le mot de passe est chiffré (scrypt)') appears on the account page, right next to the new link to #/legal/privacy. Both state that no personal data is collected. The new privacy page (src/pages/legal/texts.js) correctly lists nicknames, IP addresses, match results and a public profile as personal data processed. Publishing both is a misleading GDPR statement. Stage 3 flagged it but left it for the PO and UI lot, so A5 is not consistent as merged. 'chiffré' is also wrong: the password is hashed, not encrypted. Needs a coordinated wording change with the UI lot (catalogue owner) and the brand test."
  },
  {
   "severity": "low",
   "title": "B6 leftover: a request target that new URL() cannot parse returns 500 and logs an error stack",
   "file": "server/index.js",
   "line": 142,
   "criterion": "A1 B6 (malformed URL must not produce a 500 or a log-flood vector)",
   "detail": "api.js:271 returns false on URL parse failure, then serveStatic does new URL(req.url, 'http://x') outside any try. Probe: raw 'GET //[ HTTP/1.1' returned 'HTTP/1.1 500 Internal Server Error', one level=error JSON line with a stack ('erreur HTTP'), and errors.http5xx +1 in /api/health. Static routes are not rate-limited, so this remains the cheap log-flooding vector B6 was meant to close (only percent-decoding was fixed). Also, tests/platform-server.test.js:196-206 asserts 'no error stack logged' by spying console.error, but since stage 2 the server logs through the JSON logger to the no-op log option (serve() passes log: () => {}). The assertion is vacuous and cannot detect this class of regression."
  },
  {
   "severity": "low",
   "title": "X-Forwarded-Proto still trusted from any peer (HSTS, og:url), inconsistent with the new TRUST_PROXY model",
   "file": "server/index.js",
   "line": 148,
   "criterion": "A1 B3 (TRUST_PROXY default and documentation)",
   "detail": "HSTS is emitted whenever req.headers['x-forwarded-proto'] === 'https', regardless of peerTrusted(). server/shareMeta.js:28-29 trusts X-Forwarded-Proto when env.TRUST_PROXY !== '0', so the default (loopback) and the new values off, none and false still trust any client. deploy/nginx.conf states that the server believes X-Forwarded-For / X-Forwarded-Proto ONLY from the local proxy, which is false for X-Forwarded-Proto. Security impact is small (browsers ignore HSTS over plain HTTP; og:url is cosmetic), but documentation and code disagree. Use peerTrusted(config.trustProxy, …) in both places."
  },
  {
   "severity": "low",
   "title": "HTML is compressed synchronously per unique Host header on an unthrottled static route (CPU amplification)",
   "file": "server/index.js",
   "line": 232,
   "criterion": "A3 (compression), performance",
   "detail": "serveHtml rewrites og:* for publicOrigin(req), which uses the request Host header when PUBLIC_URL is unset (the default in .env.example). It hashes the body and then runs brotliCompressSync at quality 6 on cache miss. Measured on the built 17 KB dist/index.html: about 1.75 ms of blocked event loop per compression (gzip 0.34 ms). The cache keeps only 16 entries, so requests with random valid Host values (passed through by Nginx's $host) evict it and force synchronous Brotli on every request. That is about 10× the cost of a plain HTML request, with no rate limit. Mitigations: cache by origin only when PUBLIC_URL is unset, fall back to gzip or identity on cache miss, cap per-host variants, or document PUBLIC_URL as required in production."
  },
  {
   "severity": "low",
   "title": "Data lock: staleness is tested before PID liveness on the same host, so two writers become possible after a freeze over 30 s",
   "file": "server/lock.js",
   "line": 38,
   "criterion": "A3 (PID lock file, single writer)",
   "detail": "lockIsLive() returns false as soon as the heartbeat is older than LOCK_STALE_MS (30 s), before checking pidAlive(i.pid) for a lock from the same host. If a live server is suspended or frozen for more than 30 s (laptop sleep, docker pause, VM stall), a second server started meanwhile on the same host takes the lock while the first process is still alive. When the first resumes, its heartbeat keeps touching the new lock file. Both write lableague.json, and the last writer wins, which is the corruption the lock exists to prevent. On the same host, a live PID should keep the lock regardless of mtime."
  },
  {
   "severity": "low",
   "title": "Old tabs and rollback: documentation promises behaviour the 4.0.0 transition cannot deliver",
   "file": "docs/PRODUCTION.md",
   "line": 154,
   "criterion": "A2 / A6 (version handshake, update and rollback procedure)",
   "detail": "server/index.js:300 accepts a hello without proto, so tabs loaded from pre-4.0.0 code are served protocol-2 messages (new m.init/m.snap) and cannot show any banner. PRODUCTION.md §6 nevertheless says that tabs open on the old version show 'Nouvelle version — recharger'. §6 also says that 'l'ancien code refuse un fichier écrit par une version plus récente (DATA_TOO_NEW)'; only code from 4.0.0 on checks the version. Pre-lot code silently accepts v2 data, which is harmless for the v1→v2 migration. Telling operators to restore the pre-migration copy when rolling back to 3.x therefore discards every account and match created since, for no reason. State the 4.0.0 exception explicitly."
  },
  {
   "severity": "low",
   "title": "Data file and backups written world-readable (default mode); a manual chmod is reset at every save",
   "file": "server/db.js",
   "line": 360,
   "criterion": "A3 (durable writes), security",
   "detail": "writeAtomic opens the temp file with fs.open(tmp, 'w') (mode 0o666 & umask, usually 0644) and renames it over lableague.json on every save. Backups and pre-migration copies use the same function. The files hold scrypt hashes, salts and session-token hashes. On a shared VPS, any local user can read them unless the operator sets the directory to 700 (only advised in PRODUCTION.md §7), and a chmod 600 on the file is undone at the next save. Pass mode 0o600 when opening the temp file. backup-offsite.mjs also writes its .gz to os.tmpdir() with default permissions."
  },
  {
   "severity": "low",
   "title": "B16 not complete: .method/docs/profile.html still points browser tests at 8787",
   "file": ".method/docs/profile.html",
   "criterion": "A1 B16 (docs hygiene incl. profile.html smoke port)",
   "detail": "The lot was not allowed to edit .method/, and all three stage reports defer this item to the orchestrator. A1 lists it explicitly, so A1 is not fully met until the orchestrator fixes it. Agents following the method profile may still aim smoke runs at the real 8787 server."
  },
  {
   "severity": "low",
   "title": "smoke-browser now depends on the exact emoji label '⏸ Pause', which the UI lot is replacing with icons",
   "file": "scripts/smoke-browser.mjs",
   "line": 91,
   "criterion": "A7 / I7 (smoke scripts green after integration)",
   "detail": "The stage-3 fix clicks the button whose text includes '⏸ Pause' (hard-coded in MatchView.jsx:209) to avoid '☕ Pause café'. Wave-2 UI lot A1 replaces emoji in control actions with an SVG icon set. After merge, the Manager camera step will throw 'bouton Pause introuvable' and turn ci-local red. Use a data-testid or aria-label on the pause button, coordinated with the UI lot, instead of emoji text."
  },
  {
   "severity": "low",
   "title": "Privacy page asserts the off-site copy is encrypted, but the shipped script does not encrypt",
   "file": "src/pages/legal/texts.js",
   "line": 127,
   "criterion": "A5 (privacy text matches the code), A4 (backup-offsite)",
   "detail": "Once the PO fills offsiteBackup, the page states 'Copie de sauvegarde hors site, chiffrée' (EN line 298: 'Encrypted off-site backup copy'). scripts/backup-offsite.mjs only gzips and uploads with rclone copyto or aws s3 cp. Encryption depends entirely on the operator configuring an rclone crypt remote or bucket encryption, which PRODUCTION.md §7 only recommends. Either make the claim conditional (part of the PO field) or have the script refuse or warn when the remote is not encrypted."
  },
  {
   "severity": "low",
   "title": "Login lockout (15 min) shows 'Trop de tentatives, réessayez dans une minute'",
   "file": "src/i18n/fr.js",
   "line": 181,
   "criterion": "A1 B2 (FR/EN UX of the lockout)",
   "detail": "The B2 lock returns 429 RATE_LIMITED for LOGIN_LOCK_MINUTES (default 15). The client shows error.RATE_LIMITED, which says to retry in one minute (EN probably equivalent). A locked-out user retries every minute and keeps getting refused for 15 minutes. Use a distinct code such as LOGIN_LOCKED with its own FR/EN text."
  },
  {
   "severity": "low",
   "title": "Outdated-protocol welcome leaves the pending room request (join spinner) stuck",
   "file": "src/net/connection.js",
   "line": 75,
   "criterion": "A2 (clean stop on protocol mismatch)",
   "detail": "GameProvider.start() sets pending=true and queues room.create, room.quick or room.join until welcome. On welcome {outdated} the connection drops the queue (queue = []) and emits status 'outdated', but nothing clears pending or emits an error. The #/join route keeps showing 'Connexion à la salle…' forever under the banner, and hub pages keep their pending state. The banner offers reload, so impact is small; emit an error or room.closed-like event so pending is cleared."
  },
  {
   "severity": "low",
   "title": "/api/health publicly exposes operational internals",
   "file": "server/api.js",
   "line": 186,
   "criterion": "A3 (health without sensitive data)",
   "detail": "With no authentication, health returns memory (rss/heap), cpuPct, event-loop percentiles, WebSocket counters (oversized/skipped/terminated/refused), error counters, save failure counts, user and online counts, version and commit. No paths or secrets, as required. It still gives an attacker live feedback on the effect of a DoS (see the WebSocket flood finding) and the exact deployed commit. Consider a token or an allow-list for the detailed block, keeping only status, version and proto public."
  },
  {
   "severity": "low",
   "title": "ci-local method fallback monkey-patches method.py internals and turns a 'stale' result green",
   "file": "scripts/ci-local.mjs",
   "line": 270,
   "criterion": "A4/A7 (ci-local: method validate step)",
   "detail": "When the official validate reports 'stale', METHOD_SAME_CONTENT imports .method/tools/method.py, replaces m.scan with a wrapper that assumes the signature scan(r, incremental, overrides), and reruns validate with indexed mtimes for files whose sha256 and size are unchanged. Re-run here: the method step only passed through this fallback (official result: stale). Any change to method.py's private API silently breaks the gate. It also writes __pycache__ into .method/tools (git-ignored). This is a disclosed design choice; flagged so the orchestrator decides whether a reindex in the main repo should replace it."
  }
 ]
}
```
