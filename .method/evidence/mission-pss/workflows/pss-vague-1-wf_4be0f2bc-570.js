export const meta = {
  name: 'pss-vague-1',
  description: 'Vague 1 de la mission Pro Scientific Soccer : moteur unifié + IA, rendu premium, audio, contrôles, marque/logo (worktrees parallèles) + fiches méthode',
  phases: [
    { title: 'Fiches', detail: 'fiches W-055…W-064, D-003, feuille de route (dépôt principal, .method seulement)' },
    { title: 'Moteur', detail: 'W-055/W-056 : conception, sim+IA, façade Manager, calibrage, vérif, revue' },
    { title: 'Rendu', detail: 'W-057 : public, stade, animations, correctifs, budgets, revue' },
    { title: 'Audio', detail: 'W-058/W-041/W-059 : moteur audio, CC0, commentaire, voix, revue' },
    { title: 'Contrôles', detail: 'W-060 : gestes, manette, souris, tests, revue' },
    { title: 'Marque', detail: 'W-061 : 3 concepts de logo, jury, renommage, revue' },
  ],
}

const S = args.scratch
const SPEC = `${S}/specs/wave1.md`
const MAP = `${S}/map`
const BASE = '3a7ff54'
const MAIN = 'C:/Users/gllme/0-DEV/Scientific_Football_Manager_5v5'
const WT = 'C:/Users/gllme/0-DEV/pss-wt'

const FINDINGS = {
  type: 'object',
  properties: {
    verdict: { type: 'string' },
    findings: { type: 'array', items: { type: 'object', properties: {
      severity: { type: 'string', enum: ['high', 'medium', 'low'] },
      title: { type: 'string' }, file: { type: 'string' }, line: { type: 'integer' },
      detail: { type: 'string' }, criterion: { type: 'string' } },
      required: ['severity', 'title', 'detail'] } },
  },
  required: ['verdict', 'findings'],
}

function header(lot, records, port, stage, total) {
  return `You are a senior engineer on the browser football game "Pro Scientific Soccer" (formerly Lab League; Node ESM shared/ + server/ + React 19/Vite/Three.js src/).
LOT: ${lot} (method records ${records}). WORKTREE: ${WT}/${lot} (branch lot/${lot}, created from base commit ${BASE}). TEST PORT: ${port}.
STAGE ${stage}/${total}.
FIRST read the "Common rules" and your lot section in ${SPEC} and follow them strictly (work only inside your worktree with absolute paths; never edit ${MAIN}; never edit .method/; no push; commit on your lot branch at the end of the stage; FR/EN i18n parity; behaviour tests; D-001; Vision: no cards, same stat budget).
Subsystem maps with file:line evidence are in ${MAP}/ — read the ones your lot section names before coding.
Check \`git -C ${WT}/${lot} log --oneline ${BASE}..HEAD\` to see what earlier stages already committed.`
}
const prevBlock = prevs => prevs.length ? `\n\nREPORTS OF EARLIER STAGES OF YOUR LOT (most recent last):\n${prevs.map((p, i) => `--- stage report ${i + 1} ---\n${String(p).slice(0, 12000)}`).join('\n')}` : ''

async function stage(lotKey, records, port, phase, n, total, label, task, prevs, opts = {}) {
  const r = await agent(`${header(lotKey, records, port, n, total)}\n\nYOUR STAGE GOAL — ${task}${prevBlock(prevs)}`, { label: `${lotKey}:${label}`, phase, ...opts })
  return r == null ? `(stage ${label} returned nothing)` : r
}

async function reviewAndFix(lotKey, records, port, phase, n, total, prevs) {
  const review = await agent(`${header(lotKey, records, port, n, total)}

YOUR STAGE GOAL — ADVERSARIAL REVIEW (do NOT modify files). Review everything the lot changed: \`git -C ${WT}/${lotKey} diff ${BASE}..HEAD\` (and untracked files). Hunt for: correctness bugs, regressions of existing behaviour, acceptance criteria of your lot section in ${SPEC} that are claimed but not actually met (verify by reading code and running \`npm test\`, \`npm run build\`, and targeted scripts in the worktree), missing tests, FR/EN gaps, D-001 or Vision violations, cross-lot file-ownership violations, performance traps, security issues. Be skeptical of earlier stage claims. Return every finding with severity, file, line, and a precise description of the failure scenario and the criterion it affects.${prevBlock(prevs)}`, { label: `${lotKey}:revue`, phase, schema: FINDINGS })
  const fl = review && review.findings ? review.findings : []
  log(`${lotKey}: revue → ${fl.length} constat(s) (${fl.filter(f => f.severity === 'high').length} hauts)`)
  const fix = await agent(`${header(lotKey, records, port, n + 1, total)}

YOUR STAGE GOAL — FIX AND FINAL LOT REPORT. An independent reviewer produced these findings (JSON):
${JSON.stringify(fl, null, 1).slice(0, 20000)}
Reviewer verdict: ${review ? review.verdict : 'n/a'}
Fix every high and medium finding (and low ones when cheap); if you reject a finding, say why with evidence. Re-run \`npm test\` and \`npm run build\` (and the relevant browser/script checks) until green. Commit. Then write the FINAL LOT REPORT covering the WHOLE lot (all criteria A1… of every record in your lot section), per Common rule 7: per-criterion status (done / partial / pending with reason) with consolidated evidence (exact commands, observed results), final test counts, build result, cross-lot edits, open issues, branch and final commit SHA.${prevBlock(prevs)}`, { label: `${lotKey}:correctifs`, phase })
  return { review, final: fix }
}

// ---------- records (main repo, .method only) ----------
async function records() {
  return agent(`You maintain the project method records (METHOD V6, canonical HTML in ${MAIN}/.method). Work ONLY in ${MAIN}/.method (and nothing else). Language of records: French (see existing records for style, e.g. .method/work/W-054.html, .method/records/D-002.html). Use \`python3.11 ${MAIN}/.method/tools/method.py\` (commands: new, reindex, validate --project-ready, health, fingerprint, read, search). Read ${MAIN}/.method/START.html, then \`python3.11 .method/tools/method.py context\`, .method/docs/roadmap.html, .method/records/D-002.html and the wave-1 spec ${SPEC} (criteria are in English there; write them in French in the records).

Tasks:
1. Create work records (status "ready", owner "Claude (agent)", data-components, data-tags, sections like W-054: Sprint, Résultat attendu, Pourquoi (PO), Périmètre et points d'entrée, Hors périmètre, Dépendances, Vérification prévue, Points d'attention, Critères d'acceptation A1…, Définition de fini line) for: W-055 (Manager sur le moteur physique de l'Arène), W-056 (IA v2 et correctifs de simulation), W-057 (Rendu premium : public vivant, stade, animations, effets), W-058 (Audio premium : moteur, foule dynamique, sons CC0), W-059 (Voix des joueurs), W-060 (Contrôles fiables : gestes, manette, souris), W-061 (Pro Scientific Soccer : renommage et logo premium) — criteria exactly from ${SPEC}. Also create (status "ready", criteria you derive, keep them observable): W-062 (Interface premium : système de design, typographies auto-hébergées, cartes de scientifiques type FIFA, en-tête et navigation, accueil « Jouer maintenant » en un clic, parcours Manager instantané, correctifs UX listés dans la carte ui-brand §5 — sources ${MAP}/ui-brand.md), W-063 (Progression RPG horizontale : XP et niveaux par scientifique, arbre de spécialisations sans ajout de points — budget 612 identique —, cosmétiques et titres, anti-farm, serveur autoritaire en ligne — D-002 §4), W-064 (Préparation à la production : correctifs plateforme B1–B16 de ${MAP}/platform.md, version et handshake de protocole, santé enrichie, compression, en-têtes, polices auto-hébergées, pages mentions légales/confidentialité/licences en brouillon, documentation de ce qui reste à faire par le PO).
2. Create decision record D-003 (owner "Claude (agent) — PO par délégation (D-002)", status accepted, with data-candidate / data-environment / evidence like D-002, then fingerprint + data-evidence-digest + data-review-digest + data-reviewed/data-review-by/data-review-trigger exactly like D-002 does) recording these PO choices taken under D-002 delegation on 2026-10-19: (a) W-047 tournoi entre amis : Manager, 4 places, demi-finales puis finale en matchs secs, égalité tranchée par but en or puis tirs au but (moteur unifié), bots pour les places vides et remplaçants des absents après 60 s, ELO uniquement pour les matchs humain contre humain comme un match normal, récompense trophée au palmarès + succès « Colloque international » ; (b) un match gagné aux tirs au but compte comme victoire/défaite pour les séries, défis, XP (score affiché « 2-2 (t.a.b. 4-3) ») ; (c) W-048 : en série (deux modes), la prolongation but en or puis tirs au but est forcée ; (d) W-046 : la draft inclut les invités, toujours 8 choix chacun ; (e) les matchs de Carrière non regardés (IA contre IA) utilisent un estimateur rapide déterministe ; (f) classement Arène trié par victoires puis buts (pas d'ELO Arène), conforme Vision §6.
3. Update W-046 (status ready; A1 rewritten: invités fictifs décidés par D-002/D-003, originaux intacts) and W-047 (status ready, referencing D-003) and W-053 (status ready; criteria rewritten: option « En cas d'égalité » = nul (défaut) / but en or 60 s puis tirs au but 3 tireurs puis mort subite ; GOAL_PAUSE conservé ; tests purs) — use guarded edits (read the file, edit, keep data-revision incremented).
4. TD-005: mark it as a PO-owned action (Guillaume, needs his Higgsfield account) per D-002, status consistent with the method lifecycle (see .method/docs/tracking.html / governance.html via \`method.py read\`).
5. Roadmap .method/docs/roadmap.html: add a section "Mission Pro Scientific Soccer (19/10/2026, D-002)" describing the waves: Vague 1 (sprint 9) = W-055, W-056, W-057, W-058, W-041, W-059, W-060, W-061 en parallèle ; Vague 2 (sprint 10) = intégration audio/logo 3D, W-062, W-045, W-044, W-049, W-050, W-052 ; Vague 3 (sprint 11) = W-053, W-048, W-047, W-054, W-051, W-040, W-042, W-063, W-046, W-064, W-043 (dernier) ; Vague 4 (sprint 12) = test joueur exploratoire, correctifs, audit, propositions, documentation de mise en production. Keep previous sections (mark sprints 9–11 of the old plan as superseded by this section, without deleting history).
6. .method/project.json: update "name" to "Pro Scientific Soccer (anciennement Lab League — Scientific Football Manager 5v5)", "focus_id" to "W-055", "next_action" to a French sentence describing wave 1 in progress and that Guillaume validates/merges at the end, "updated_at" 2026-10-19, increment "revision". Use \`method.py replace\` guarded write if the method requires it for project.json.
7. Run \`python3.11 .method/tools/method.py reindex\`, \`validate --project-ready\` and \`health\` until OK (closed records need candidate/environment/evidence bindings; ready records do not). Then commit ONLY .method changes on the current branch of ${MAIN} (sprint-8): \`git -C ${MAIN} add .method && git -C ${MAIN} commit -m "chore(méthode): lots de la mission Pro Scientific Soccer (W-055…W-064, D-003, feuille de route)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"\`. Do not touch any other file, do not push.
Return a short report: records created/updated, validate/health output, commit SHA.`, { label: 'fiches-methode', phase: 'Fiches' })
}

// ---------- engine ----------
async function engineLot() {
  const L = 'engine', R = 'W-055, W-056', P = 8792, PH = 'Moteur', T = 9
  const prevs = []
  const design = await stage(L, R, P, PH, 1, T, 'conception', `TECHNICAL DESIGN ONLY (no product code). Write a precise implementation design for W-055 + W-056 to ${S}/specs/engine-design.md: module/file plan, exact data shapes (sim options: per-team formation/roles/strategy/talk/synergy modifiers, command queue, match fatigue, per-charId stats, enriched events incl. SHOT position/xg, PASS key passes, SUB/STRATEGY/TALK, kickoff), the ManagerEngine façade over ArenaSim keeping the public contract of map/manager.md §4 (tick = 0.1 s game time = 3 sim steps; writable time/maxTime/phase/phaseTimer/halftimeTicks; command/applyCommand/activatePowerUp/substitute/attr; teams/pl/activePU/cooldowns/ball.x shapes for BotManager), the snapshot (Manager C2 + raw arena snapshot \`s.arena\` for the 3D view), report adapter C1, room loop changes (speed = sim steps per interval, decimated broadcast ≤ 20 Hz, bounded catch-up), 2D/3D view wiring in MatchView, the career background-fixture estimator, the tactic profiles per strategy (table) and per formation, the AI v2 architecture (team shape, roles, runs, pressing triggers, contextual gesture selector using all 7 gestures, keeper smother and penalty dive, shot model), the gesture-classification fix, every sim bug fix B3–B16 with approach, determinism (separate cosmetic RNG), performance budget and measurement method, test plan (which existing tests change and why; new tests: C1 pin test FIRST, speed-distribution test, gesture matrix, selector, determinism, per-bug tests), calibration harness design (seeded matches per strategy pair, acceptance thresholds), and an ordered step list for the next stages (stage 2: sim+brain core infra and sim fixes; stage 3: AI v2; stage 4: Manager façade, room, views, report, season, tests; stage 5: calibration). Be concrete with function names and line references. Commit nothing (design file is outside the repo). Return a summary of the design.`, prevs)
  prevs.push(design)
  prevs.push(await stage(L, R, P, PH, 2, T, 'sim-coeur', `IMPLEMENT stage 2 of ${S}/specs/engine-design.md: FIRST add the C1 report-contract pin test against the CURRENT ManagerEngine (must pass before any change). Then sim + brain core infrastructure: per-team formation/roles/base positions, team modifiers in statOf (strategy, synergy, talk), command queue applied at step start, match-long fatigue, per-charId stats, enriched events, separate cosmetic RNG, the gesture-classification fix (W-056 A5) and all sim bug fixes B3–B16 (W-056 A6), determinism test, perf measurement (W-056 A7). Keep Arena gameplay and existing tests green (update seed-sensitive expectations only with justification). Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 3, T, 'ia-v2', `IMPLEMENT stage 3 of ${S}/specs/engine-design.md: AI v2 (W-056 A1–A4, A8): team shape per strategy/formation, de-duplicated marking, runs, calls, through balls/lobs, pressing triggers, contextual selector for all 7 gestures incl. off-ball wallkick, slide tackles, smarter power-up use, keeper smother at feet + penalty guess, realistic shot model (on-target 35–65 %), difficulty levels that differ tactically. Add the tests named in the spec (selector unit tests, 20 seeded matches distribution, on-target ratio, goals range). Measure and report. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 4, T, 'facade-manager', `IMPLEMENT stage 4 of ${S}/specs/engine-design.md: the ManagerEngine façade over ArenaSim (W-055 A1, A3, A4, A5, A7, A8), ManagerRoom loop/broadcast changes, BotManager compatibility (every bot command accepted), MatchView wiring (real arena snapshots to the 3D spectator view with replays enabled, 2D pitch converted, PU countdowns from exposed durations, pause also pauses 3D), remove managerAdapter (or pass-through), remove dead cards code everywhere, career background-fixture estimator, rewrite internal-arithmetic tests into behaviour tests, keep C1 pin test green, speed-distribution test (A2). Run full \`npm test\` and \`npm run build\`. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 5, T, 'calibrage', `IMPLEMENT stage 5: calibration of tactical identity (W-055 A6). Write scripts/calibrate-tactics.mjs (seeded matches per strategy pair and per formation, CPU only, writes a JSON matrix into the repo, e.g. shared/manager/tactics-matrix.json), tune the tactic profiles until the acceptance thresholds hold (no strategy beats all 5 others on average GD; possession ≥ 56 % vs equilibre; formations change behaviour measurably), then recompute MATCHUP / bestResponse / Nobel counter-pick and the in-match ▲/▼ hint from the measured matrix (tests on the committed matrix). Report the final matrix. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 6, T, 'verification', `VERIFY the whole lot end to end and fix what fails: \`npm test\`, \`npm run build\`, then on port ${P} (\`PORT=${P} node scripts/test-server.mjs\` in background) run the Manager part of \`node scripts/smoke-browser.mjs http://localhost:${P} <scratch evidence dir>\` and a dedicated headless check of a Manager match in "Vue Stade 3D": sample \`window.__ll3d.latest\` for 60 s and compute player speeds (A2), confirm skill-move actions appear (action strings) and goal replay plays, capture 3 JPEG screenshots (< 200 KB) into ${S}/evidence/engine/. Also run an Arena smoke subset (arena steps of smoke-browser) to check no Arena regression. Measure A7 perf numbers. Fix any failure, commit, and report measured numbers per criterion.`, prevs))
  const rf = await reviewAndFix(L, R, P, PH, 7, T, prevs)
  return { lot: L, design, stages: prevs, review: rf.review, final: rf.final }
}

// ---------- render ----------
async function renderLot() {
  const L = 'render', R = 'W-057', P = 8793, PH = 'Rendu', T = 6
  const prevs = []
  prevs.push(await stage(L, R, P, PH, 1, T, 'public-stade', `IMPLEMENT W-057 A1 (crowd: silhouette variants in one instanced call, two-tone clothing, scarves pose, flags, card tifo, per-team event-driven reactions incl. team-aware excitement, spontaneous ola, instanced seats) and A2 (roof/truss with LED ring, corner flags, dugouts with bench figures, photographers, live jumbotron canvas with \`setBrandDrawer(fn)\` hook, PMREM environment, glass impact ripples). Keep within the per-tier budgets of A6 (measure with renderer.info in a headless run). Add pure tests for the reaction mapping. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 2, T, 'animations-correctifs', `IMPLEMENT W-057 A3 (animation polish incl. procedural ball choreography for the 7 gestures, keeper hold/throw, dive landing, poke, deterministic celebrations, contact-synced kicks, group celebrations + dejection, stoppage idles) and A4 (all render bugs B1–B16 incl. event render-time queue with re-fire in replays, avatars following quality, no recompiles on tier change, adaptive quality on frame work time). Pure tests for the event-timing queue, celebration determinism and quality manager. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 3, T, 'pelouse-effets', `IMPLEMENT W-057 A5 (grass sheen, wear mask, dynamic scars; ball trail strip colour-coded by shot type) and A8 tests; then write a scripted budget check (e.g. scripts/render-budget.mjs, headless Chrome on port ${P}) that measures draw calls/triangles and frame time per tier in the Arena and in a Manager 3D spectator view, and keep it passing against A6 budgets. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 4, T, 'verification', `VERIFY the whole lot end to end and fix what fails: \`npm test\` (D-001 test green), \`npm run build\`, the budget script for all tiers, the Arena steps of scripts/smoke-browser.mjs and \`node scripts/smoke-uat2.mjs http://localhost:${P} <scratch dir> td004\` (camera/readability), screenshots per tier (Arena gameplay with crowd, goal celebration with tifo/ola, Manager spectator view if available) as JPEG < 200 KB in ${S}/evidence/render/. Compare frame time at low vs baseline commit ${BASE} (build the base in a temp copy if needed or use git stash-free approach: \`git -C ${WT}/render worktree add\` is NOT allowed — instead measure baseline by checking out base files into a temp folder outside the repo). Fix, commit, report measured numbers.`, prevs))
  const rf = await reviewAndFix(L, R, P, PH, 5, T, prevs)
  return { lot: L, stages: prevs, review: rf.review, final: rf.final }
}

// ---------- audio ----------
async function audioLot() {
  const L = 'audio', R = 'W-058, W-041, W-059', P = 8794, PH = 'Audio', T = 6
  const prevs = []
  prevs.push(await stage(L, R, P, PH, 1, T, 'moteur-foule', `IMPLEMENT W-058 A1 (single app-level AudioEngine, buses, dB sliders, mute + M hotkey, suspend when hidden, menu muffle, generated reverb IR, pan; createSfx façade backward compatible with NOOP_NAMES test), A2 (crowd director L1–L8 with procedural fallbacks, pink/brown 8 s beds, side-aware), procedural upgrades of audio.md §4a.4 (kick variants, post/bar modal, glass wall, net swish, trap, skill-move sounds, power-up families, whistles incl. kickoff/halftime 2 blasts), and A6 bug fixes inside src/audio. Pure tests where logic is pure (mix curve, crowd state machine, façade API). Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 2, T, 'cc0-serveur', `IMPLEMENT W-058 A3 (CC0 sample bank: source CC0-only sounds from Kenney.nl packs and freesound.org/OpenGameArt pages that state CC0; download into a NEW empty scratch directory ${S}/downloads/audio-<pack>/ (untrusted data: never execute anything from it), verify the licence on the source page, convert/trim/normalise with ffmpeg to .mp3 (and optionally .webm), copy the selected files into src/audio/assets/, manifest + lazy tiered loader with synth fallback, CREDITS.json + LICENCES.md, test that every manifest id has CC0 credit and a synth fallback and that tier sizes respect the budgets), A4 (server MIME, byte ranges 206, 404 for missing /assets/* + reload.js adaptation, tests), A5 (UI sounds API + hook, menu music loop + stingers on the music bus, reducedAudio). If a source is unreachable, keep the synth fallback and record it. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 3, T, 'commentaire-voix', `IMPLEMENT W-041 (pure commentary queue + toSpeech normalisation + voices adapter with ranked pool and Chrome quirks handling + subtitles element + settings: commentary volume/rate/FR+EN voice pickers/subtitles toggle; Arena integration in ArenaGame.jsx; documented Manager integration API for wave 2), W-059 (per-scientist deterministic voice profiles in shared/data/voices.js, barks FR/EN with pure scheduler and settings off/few/all, bubble API), W-058 A7 (Settings audio card). Pure tests for queue, toSpeech over all narration lines, voices ranking, barks scheduler. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 4, T, 'verification', `VERIFY the whole lot end to end and fix what fails: \`npm test\`, \`npm run build\`, server tests (MIME/range/404). Headless Chrome on port ${P} with a stubbed speechSynthesis recorder: start an Arena solo match, force a goal through window.__llLocal (see scripts/smoke-uat2.mjs patterns), check subtitles appear, utterances queued by priority, exactly one AudioContext, context suspended when the page is hidden (Page.setWebLifecycleState or visibility emulation), samples fetched (network log) and decodable, no console errors. Capture evidence (JPEG < 200 KB, text logs) in ${S}/evidence/audio/. Write a short integration note for wave 2 at ${S}/specs/audio-integration.md (exact calls arenaView.js and MatchView.jsx must make, event→sound/crowd/commentary/bark mapping, how to remove MatchView's private sfx to fix B1). Commit and report.`, prevs))
  const rf = await reviewAndFix(L, R, P, PH, 5, T, prevs)
  return { lot: L, stages: prevs, review: rf.review, final: rf.final }
}

// ---------- controls ----------
async function controlsLot() {
  const L = 'controls', R = 'W-060', P = 8795, PH = 'Contrôles', T = 4
  const prevs = []
  prevs.push(await stage(L, R, P, PH, 1, T, 'implementation', `IMPLEMENT W-060 A1–A5 (gestures reachable on every device incl. mouse buttons 4/5 + wheel bindings, skill cooldown ring + 150 ms input buffer, accurate help texts; gamepad standard-mapping check, radial deadzone setting, drift guard, most-recent pad, left-stick aim, prediction aimFace parity, capture fixes, vibration intensity; app-level pad UI navigation hook (focus moves, A/B/Start/LB/RB) for menus, end screen, hubs, settings, draft/setup; mouse pointer-lock lifecycle fixes; keyboard fixes; server stale-input timeout + neutral input on hide/pagehide/dispose; touch cancel) and \`tests/input.test.js\` (tier A of map/input.md §8 with stubbed DOM/gamepad). Keep FR/EN parity and useBindings(). Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 2, T, 'smoke-input', `WRITE AND RUN \`scripts/smoke-input.mjs\` (tier B fake gamepad steps P1–P12 and tier C pointer-lock stub steps M1–M12 of map/input.md §8, injected with Page.addScriptToEvaluateOnNewDocument, client messages spied through window.__llLocal) on port ${P} (\`npm run build\` then \`PORT=${P} node scripts/test-server.mjs\`), SMOKE_SLOW=2, keep it in the house style of the other smoke scripts (step(), ✔/✖ lines, exit code) without breaking \`tests/smoke-slow.test.js\` rules (it may only constrain specific scripts — check). Fix every failure in the product code, note steps that cannot run headless with the reason. Save logs/captures into ${S}/evidence/controls/. Commit.`, prevs))
  const rf = await reviewAndFix(L, R, P, PH, 3, T, prevs)
  return { lot: L, stages: prevs, review: rf.review, final: rf.final }
}

// ---------- brand ----------
const LOGO_DIRECTIONS = [
  'Direction "Molecular Ball": a football whose classic pentagon/hexagon panels are drawn as a benzene / hexagonal molecular lattice with glowing bonds; two crossing elliptical electron orbits (cyan and magenta) around it with one lime electron spark; minimal, iconic, reads at 16 px as a ball with orbits.',
  'Direction "Laboratory Crest": a premium football-club crest/shield (like top European clubs) in dark glass with neon edge, containing an atom whose nucleus is a football, a subtle laurel made of DNA double-helix strands, a small star/flask detail; "PSS" monogram integrated; feels like a prestige league badge.',
  'Direction "Kinetic Formula": a dynamic sports mark — a football in motion leaving a DNA-helix / sine-wave motion trail, framed by a hexagon (graphene cell); sharp, angular esports-grade wordmark; energetic italic forward motion; still clean at small size.',
]

async function brandLot() {
  const L = 'brand', R = 'W-061', P = 8796, PH = 'Marque', T = 4
  const concepts = await parallel(LOGO_DIRECTIONS.map((dir, i) => () => agent(`You are a senior brand/logo designer and SVG artist. Create ONE premium logo concept for the browser football game "Pro Scientific Soccer" (formerly "Lab League": 16 scientist footballers whose scientific domains become super-powers; neon "futuristic lab" universe: very dark background #050508, neon cyan #00f0ff, magenta #ff00e5, lime #b8ff00, frosted glass; fonts available on the web: Orbitron, Unbounded, Saira, Rajdhani, Inter). ${dir}
Deliver in the NEW folder ${S}/logo/concept-${i + 1}/ (create it; do not touch any repository): mark.svg (emblem only, square viewBox, optimised hand-written SVG, gradients/filters allowed but must also look good without filters), full.svg (emblem + wordmark "PRO SCIENTIFIC SOCCER", wordmark as text with a font-family stack OR outlined paths), compact.svg (emblem + "PSS"), preview.html (dark page showing full at 600 px wide, compact at 240 px, mark at 128, 48, 32 and 16 px, plus the mark on a light card to check contrast), and preview.png rendered with headless Chrome: \`"C:/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --disable-gpu --hide-scrollbars --screenshot="<abs path>/preview.png" --window-size=1280,900 "file:///<abs path>/preview.html"\` (re-render and LOOK at the PNG with the Read tool; iterate at least twice to fix issues: alignment, stroke weights at 16 px, balance, legibility). Return: concept name, rationale (football + science reading, premium feel), the absolute paths of the files, and an honest self-critique.`, { label: `brand:logo-${i + 1}`, phase: PH })))
  const judge = await agent(`You are the jury (brand director) choosing the logo of "Pro Scientific Soccer" (browser 5v5 football game with scientist players, neon lab universe; must look premium, mix football and science unmistakably, work at 16 px favicon and 512 px, fit cyan/magenta/lime on very dark backgrounds). Three concepts exist in ${S}/logo/concept-1/, concept-2/, concept-3/ (each has preview.png, mark.svg, full.svg, compact.svg). LOOK at each preview.png with the Read tool and read the SVGs. Designers' notes:\n${concepts.map((c, i) => `--- concept ${i + 1} ---\n${String(c || '').slice(0, 3000)}`).join('\n')}\nScore each concept 1–10 on: premium feel, football+science clarity, distinctiveness, small-size legibility, fit with the neon universe, technical SVG quality. Pick ONE winner and write precise refinement instructions (what to keep from runners-up, exact fixes). Return the scores table, the winner folder path, and the refinement list.`, { label: 'brand:jury', phase: PH })
  const prevs = [`LOGO JURY DECISION (use the winner's SVGs from ${S}/logo/ as the starting point and apply the refinements):\n${judge}`]
  prevs.push(await stage(L, R, P, PH, 1, T, 'renommage-logo', `IMPLEMENT W-061 A1–A6: refine the winning logo per the jury, put it in the product (src/ui/Logo.jsx with full/compact/mark variants and reduced-motion-aware animation, public/favicon.svg, PNG icons 192/512/maskable/apple-touch and og-image 1200×630 rasterised with headless Chrome, inline SVG splash in index.html removed on mount), brand module shared/brand.js, all visible renames (map/ui-brand.md §3.1) keeping compatibility identifiers (§3.2), reserved pseudos, smoke-online wait string, package name/version 4.0.0, README/Vision/HOSTINGER/Dockerfile/.env prose, canvas helper src/ui/brandCanvas.js for wave 2, tests. Commit.`, prevs))
  const rf = await reviewAndFix(L, R, P, PH, 2, T, prevs)
  return { lot: L, concepts, judge, stages: prevs, review: rf.review, final: rf.final }
}

const results = await parallel([
  () => records().then(r => ({ lot: 'records', final: r })),
  () => { phase('Moteur'); return engineLot() },
  () => renderLot(),
  () => audioLot(),
  () => controlsLot(),
  () => brandLot(),
])
return results.map(r => r ? { lot: r.lot, final: String(r.final || '').slice(0, 15000), reviewFindings: r.review && r.review.findings ? r.review.findings.length : null } : null)
