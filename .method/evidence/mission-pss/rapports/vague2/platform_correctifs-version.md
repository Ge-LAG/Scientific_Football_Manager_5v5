Stage 1 of lot platform (W-064) is committed on `lot/platform` as `da4159a`. A1 (bugs B1–B16) and A2 (version and protocol handshake) are done. `npm test` passes 669/669 (626 before plus 43 new), the build is green, and the two browser smoke scripts and a stage-specific browser check all passed on port 8794.

**Summary**

*A1, bugs B1–B16:*
- **B1, full custom profile blocked online:** a profile with all 16 scientists customised is 9,012 bytes and used to make the server close the socket (code 1009). The WebSocket size limit is now 64 KB for profile messages and stays at 8 KB for every other type; an oversized message is ignored without closing the connection.
  - After an edit, the client now sends only the changed scientists. On connect it sends the full profile, split into frames of 48 KB at most.
  - The server merges changes that arrive close together instead of keeping only the last one, and applies any pending profile before the player enters a room.
  - `PATCH /api/me` now accepts 64 KB bodies (was 16 KB) and the same per-scientist changes.
- **B2, login lockout:** once a nickname is locked, every login attempt on it is refused, even with the correct password. The counter only rises on failures.
- **B3, X-Forwarded-For trust:** new `server/config.js` with a `TRUST_PROXY` setting. By default the header is believed only from a proxy on the same machine (127.x or ::1); see the deviation below. Other values: `0`, `private`, `1`, an explicit address list, plus `TRUST_PROXY_HOPS`. The other limits are configurable too, and the default for connections per address is now 16.
- **B4:** checked that the earlier engine fix holds: the bot club data is cleaned and no longer appears in public room options. `room.list` is answered at most once per 2 s per connection. A slow-reading client now has snapshots without events skipped above 256 KB waiting, and is disconnected above 2 MB; snapshots carrying events are never dropped.
- **B5, stale ELO:** `reportResults` reads the opponent's current rating from the database, before applying either result.
- **B6, bad URL encoding:** already returned 400 on static files; now covered on the API too, with no error logged.
- **B7, room exhaustion:** at most 16 live rooms per address (setting `MAX_ROOMS_PER_IP`, error `ROOM_QUOTA`). An empty room that never started closes as soon as its creator leaves; a network disconnect still gets the 30 s grace period. A rematch now respects the global room cap.
- **B8, client offline queue:** after a disconnect, nothing is written until the new `welcome`. The queue is capped at 64 and skips transient messages (`a.in`, `ping`, `room.list`, `emote`, `profile`).
- **B9, French guest suffix:** the server now sends a neutral marker (`~Alice`, or `~#A1B2` for a nameless guest). The client turns it into "Alice (invité)" or "Alice (guest)" as messages arrive, including the host names on the room lists.
- **B10, port already in use:** startup now fails with a clear message (`[démarrage impossible] le port … est déjà utilisé`) and exit code 1, instead of exit code 13.
- **B11, deleted accounts in match history:** new match records store user ids only, and deleting an account removes it from all records, including old ones stored by nickname.
- **B12, HSTS and compression:** new `deploy/nginx.conf` with WebSocket upgrade, `X-Forwarded-Proto` (needed for HSTS), gzip, the HTTP→HTTPS redirect and the Let's Encrypt path. `deploy/HOSTINGER.md` now points to it.
- **B13, sessions surviving a password change:** a password change or account deletion closes that account's open game connections (code 4001). The tab that changed the password reconnects with its new token; other tabs re-check their token.
- **B14, Arena leaderboard:** sorted by wins, then goals, then assists, with no ELO field (decision D-003 f). The Manager leaderboard is unchanged.
- **B15, Hostinger build:** every build install now uses `npm ci --include=dev`, in `HOSTINGER.md` and the `Dockerfile`.
- **B16, hygiene:** `smoke-uat2/` is now ignored by Git, and `scripts/dev.js` starts node directly instead of through a shell, so stopping it no longer leaves orphan processes. `scripts/test-server.mjs` was already tracked.

*A2, version and protocol:*
- Vite now stamps the version and commit into the client at build time and writes them to `dist/version.json`, which the server reads at startup.
- The version is shown in the footer and in a new "À propos" card in Settings, and is returned by `/api/health` and in `welcome` together with the protocol version.
- The protocol version (now 2, defined in `shared/protocol.js`) is sent in `hello` and `welcome`. If a client announces a different one, the server replies `welcome { outdated: true }` and closes with code 4000.
- When the protocol differs, the client stops online play without reconnecting and shows "Nouvelle version — recharger" / "New version — reload".
- When only the build differs, the same banner appears with a "Plus tard" button; this happens only in production builds, and the health poll does not reopen it after it is dismissed.

**Evidence** (2026-10-20, Claude (agent), on the `lot/platform` worktree)
- `npm test`: 669 passed, 0 failed, 144 s (baseline was 626 passed in 145 s).
- `npm run build`: green; `dist/version.json` contains `{version: "4.0.0", commit: "2ee265ab15", proto: 2}` (the commit before this stage's commit), and the commit is baked into the session bundle.
- `PORT=8794 node scripts/test-server.mjs`, then `/api/health` returns `version`, `commit` and `proto: 2`. Server stopped afterwards.
- `SMOKE_SLOW=2 node scripts/smoke-online.mjs http://localhost:8794 …`: 7/7 passed (Manager and Arena online, both rematches, XP and ELO).
- `SMOKE_SLOW=2 node scripts/smoke-browser.mjs http://localhost:8794 …`: all passed, including the 390 px mobile check.
- Stage check `scratchpad/platform-verify-stage1.mjs` in headless Chrome: 16/16 passed. It covers the footer and Settings version, the 9 KB browser profile accepted with a single connection, guest names in FR and EN, the outdated-protocol banner in FR and EN with one connection and no retry loop, the reload button, the update banner and "Plus tard", and no console errors.

**Tests**
- New: `tests/platform-protocol.test.js`, `tests/platform-connection.test.js`, `tests/platform-lobby.test.js`, `tests/platform-api.test.js`, `tests/platform-server.test.js`, `tests/platform-ops.test.js`, plus the shared helper `tests/platform-fixtures.js`.
- Changed: `tests/server.test.js` (it expected "(invité)" in the guest name; now expects `~Zoé`) and `tests/brand-ui.test.js` (its footer pattern now reads the brand text before the new version span).

**Cross-lot edits** (kept small)
- `src/App.jsx`: banner mounted and version span added to the footer.
- `src/pages/Settings.jsx`: new "À propos" card.
- `src/i18n/fr.js` and `src/i18n/en.js`: 9 keys appended at the end, FR/EN parity kept.
- `tests/brand-ui.test.js`: footer pattern.
- `shared/rooms/base.js`: rematch respects the room cap.
- `vite.config.js`: version stamping.

**Open issues / not done**
- **Deviation on B3:** the default trusts a proxy on the same machine rather than ignoring the header entirely. Clients connecting directly still cannot spoof their address, and the documented Nginx setup keeps working without extra configuration. Hostinger Cloud needs `TRUST_PROXY=1`, and Docker behind the host's Nginx needs `TRUST_PROXY=private`; both are documented.
- **B16 left for the orchestrator:** `.method/docs/profile.html` still points browser tests at port 8787. I was not allowed to edit `.method/`.
- **B11, backups:** deleted accounts remain in local backups for up to 7 days; this must be stated in the privacy page (A5, later stage).
- **Old open tabs:** tabs loaded before this release do not send a protocol version, so they are still accepted and will not show the banner.
- **Untested here:** real Nginx, Docker and Hostinger deployments (no environment available).
- **Not started (later stages):** A3–A7. `deploy/HOSTINGER.md` already mentions `docs/PRODUCTION.md`, which A6 will create.

**Commit:** branch `lot/platform`, `da4159a`, not pushed.

Files are in `C:/Users/gllme/0-DEV/pss-wt/platform`:
- `server/config.js`
- `server/version.js`
- `shared/protocol.js`
- `src/net/guestNames.js`
- `src/net/version.js`
- `src/net/VersionBanner.jsx`
- `deploy/nginx.conf`

Evidence is in `C:/Users/gllme/AppData/Local/Temp/claude/C--Users-gllme-0-DEV-Scientific-Football-Manager-5v5/79df28bc-74e5-4b3d-aa3c-108d2c545f62/scratchpad/`:
- `evidence/platform/`: 5 JPEGs, all under 100 KB, plus `resultats-etape1.json`
- `platform-full-test.txt`
- `platform-smoke-online.txt`
- `platform-smoke-browser.txt`
- `platform-verify-stage1.mjs`