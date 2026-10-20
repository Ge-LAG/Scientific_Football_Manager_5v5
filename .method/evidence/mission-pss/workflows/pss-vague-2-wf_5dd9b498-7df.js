export const meta = {
  name: 'pss-vague-2',
  description: 'Vague 2 Pro Scientific Soccer : intégration (audio, voix, logo 3D, W-050, Manager 3D), interface premium (W-062/W-045/W-044/W-049/W-052), production (W-064) + preuves méthode vague 1',
  phases: [
    { title: 'Fiches', detail: 'preuves et statut review des lots de la vague 1 (.method)' },
    { title: 'Intégration', detail: 'audio unique, voix/bulles, logo 3D, W-050, Manager 3D, smokes' },
    { title: 'Interface', detail: 'W-062 système de design, polices, accueil, cartes, parcours, W-045, W-044, W-049, W-052' },
    { title: 'Production', detail: 'W-064 correctifs plateforme, version, santé, ops, pages légales, PRODUCTION.md' },
  ],
}

const S = args.scratch
const SPEC = `${S}/specs/wave2.md`
const SPEC1 = `${S}/specs/wave1.md`
const MAP = `${S}/map`
const BASE = '2ee265a'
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
LOT: ${lot} (method records ${records}). WORKTREE: ${WT}/${lot} (branch lot/${lot}, created from base commit ${BASE} = sprint-8 after the whole wave 1 was merged). TEST PORT: ${port}.
STAGE ${stage}/${total}.
FIRST read the "Common rules" in ${SPEC1} (they apply unchanged) and the wave-2 facts + your lot section in ${SPEC}; follow them strictly (work only inside your worktree with absolute paths; never edit ${MAIN}; never edit .method/; no push; commit on your lot branch at the end of the stage; FR/EN i18n parity; behaviour tests; D-001; Vision: no cards, same stat budget; tactics calibration lock).
Subsystem maps with file:line evidence (from BEFORE wave 1 — code has moved, re-check) are in ${MAP}/. Wave-1 final lot reports are in ${S}/reports/wave1/.
Check \`git -C ${WT}/${lot} log --oneline ${BASE}..HEAD\` to see what earlier stages already committed (a commit titled WIP (interrompu) is partial work of an interrupted attempt of a stage: review it, keep what is good and finish that stage).`
}
const prevBlock = prevs => prevs.length ? `\n\nREPORTS OF EARLIER STAGES OF YOUR LOT (most recent last):\n${prevs.map((p, i) => `--- stage report ${i + 1} ---\n${String(p).slice(0, 12000)}`).join('\n')}` : ''

async function stage(lotKey, records, port, phase, n, total, label, task, prevs) {
  const r = await agent(`${header(lotKey, records, port, n, total)}\n\nYOUR STAGE GOAL — ${task}${prevBlock(prevs)}`, { label: `${lotKey}:${label}`, phase })
  return r == null ? `(stage ${label} returned nothing)` : r
}

async function reviewAndFix(lotKey, records, port, phase, n, total, prevs) {
  const review = await agent(`${header(lotKey, records, port, n, total)}

YOUR STAGE GOAL — ADVERSARIAL REVIEW (do NOT modify files). Review everything the lot changed: \`git -C ${WT}/${lotKey} diff ${BASE}..HEAD\` (and untracked files). Hunt for: correctness bugs, regressions of existing behaviour (wave-1 features: unified Manager engine, AI, render, audio, controls incl. pad navigation, brand), acceptance criteria of your lot section in ${SPEC} that are claimed but not actually met (verify by reading code and running \`npm test\`, \`npm run build\`, and targeted browser/script checks in the worktree on your port), missing tests, FR/EN gaps, accessibility, D-001 or Vision violations, file-ownership violations, performance traps, security issues. Be skeptical of earlier stage claims. Return every finding with severity, file, line, and a precise failure scenario and the criterion it affects.${prevBlock(prevs)}`, { label: `${lotKey}:revue`, phase, schema: FINDINGS })
  const fl = review && review.findings ? review.findings : []
  log(`${lotKey}: revue → ${fl.length} constat(s) (${fl.filter(f => f.severity === 'high').length} hauts)`)
  const fix = await agent(`${header(lotKey, records, port, n + 1, total)}

YOUR STAGE GOAL — FIX AND FINAL LOT REPORT. An independent reviewer produced these findings (JSON):
${JSON.stringify(fl, null, 1).slice(0, 20000)}
Reviewer verdict: ${review ? review.verdict : 'n/a'}
Fix every high and medium finding (and low ones when cheap); if you reject a finding, say why with evidence. Re-run \`npm test\` and \`npm run build\` (and the relevant browser/script checks) until green. Commit. Then write the FINAL LOT REPORT covering the WHOLE lot (all criteria of your lot section), per Common rule 7: per-criterion status (done / partial / pending with reason) with consolidated evidence (exact commands, observed results), final test counts, build result, cross-lot edits (with merge hints for the orchestrator: files other wave-2 lots also touch), open issues, branch and final commit SHA.${prevBlock(prevs)}`, { label: `${lotKey}:correctifs`, phase })
  return { review, final: fix }
}

async function records() {
  return agent(`You maintain the project method records (METHOD V6, canonical HTML in ${MAIN}/.method). Work ONLY in ${MAIN}/.method. Records language: French. Tool: \`python3.11 ${MAIN}/.method/tools/method.py\` (context, read, search, new, replace, fingerprint, reindex, validate --project-ready, health). Read ${MAIN}/.method/START.html, run \`context\`, read .method/docs/evidence.html, tracking.html, quality.html (via \`method.py read\`), and look at a record already in review with evidence (e.g. .method/work/W-039.html) and at D-002 for the binding attributes.

Wave 1 of the mission is merged on sprint-8 (commits: bc893c4 W-061 brand, 6325b4c W-060 controls, de28398 W-055+W-056 engine, dc14875 W-057 render, 2ee265a W-058+W-041+W-059 audio). Final lot reports with per-criterion evidence: ${S}/reports/wave1/*.md (engine_correctifs + engine_calibrage + engine_verification, render_*, audio_*, controls_correctifs, brand_correctifs). After merge, on sprint-8 2ee265a: \`npm test\` 626/626 pass, \`npm run build\` green, \`SMOKE_SLOW=2 node scripts/smoke-browser.mjs http://localhost:8791 …\` 8/8 steps pass (orchestrator, 2026-10-20).

Task: for each of W-055, W-056, W-057, W-058, W-059, W-060, W-061 and W-041, update the work record to status "review" with structured evidence per criterion (data-evidence-for="A1"…, data-result pass / pending with reason exactly as the lot reports say — e.g. W-058 A2 "partial: integration pending wave 2" must be data-result="pending" with the reason; never claim pass for something the report says is pending), data-check (exact command), data-by "Claude (agent)", data-date 2026-10-20, data-ref (relative path to the evidence or the commit), plus article metadata data-candidate ("sprint-8 : <commit SHA>, …"), data-environment ("Windows 11, Node 26, headless Chrome SwiftShader + Iris Xe where stated …"), data-watch (repository files covered, '|' separated, must exist), then compute fingerprints (\`fingerprint ID --from-file candidate.html\`) and set data-evidence-digest (and review digests if the lifecycle requires them for review status — follow what validate demands), and write with guarded \`replace\`. Keep the existing criteria text; you may add a short "Livré" paragraph per record summarising what was delivered and the open points (PO actions: listen to the 3 held crowd recordings (W-058), confirm replay timing (W-057), balance note pressing vs attack (W-055), physical gamepad check (W-060)). Also: W-048 add a reference to D-003 (c); project.json next_action (French) = vague 1 fusionnée et en revue, vague 2 en cours (intégration, interface premium, production) ; focus_id W-062 ; increment revision ; updated_at 2026-10-20. Run reindex, validate --project-ready and health until OK. Commit only .method on sprint-8: \`git -C ${MAIN} add .method && git -C ${MAIN} commit -m "chore(méthode): preuves et revue des lots de la vague 1 (W-041, W-055…W-061)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"\`. No push. Return a short report (records updated, validate/health output, commit SHA, anything you could not bind and why).`, { label: 'fiches-vague1', phase: 'Fiches' })
}

async function integLot() {
  const L = 'integ', R = 'W-050 + intégration W-041/W-057/W-058/W-059/W-061', P = 8792, PH = 'Intégration', T = 6
  const prevs = []
  prevs.push(await stage(L, R, P, PH, 1, T, 'audio-unique', `IMPLEMENT I1 (audio single owner per ${S}/specs/audio-integration.md §2–§3, delete the createSfx façade once migrated, update the Manager step of scripts/smoke-audio.mjs) and I6 (mute as a bindable action). Tests. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 2, T, 'voix-logo-3d', `IMPLEMENT I2 (showBubble + accessible mirror + lip-sync pulses, wired in Arena and Manager) and I3 (brand in 3D via brandCanvas/setBrandDrawer on LED ribbons, jumbotron idle screen, centre-circle decal; Manager 2D pitch watermark; no LAB LEAGUE / French-only 3D strings; render budgets still green with scripts/render-budget.mjs low,medium,high). Tests. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 3, T, 'w050-manager3d', `IMPLEMENT I4 (W-050 training situations; keep sim.js and the AI untouched or bump TACTICS_VERSION + recalibrate as the wave-2 facts require) and I5 (Manager 3D end to end on the new engine + renderer: verify/fix replay scaling ×1/×2/×4, choreography, celebrations, bench and substitutions, pause, report silence; headless speed sampling + 3 screenshots). Tests. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 4, T, 'verification', `VERIFY I7: \`npm test\`, \`npm run build\`, then on port ${P} run smoke-browser, smoke-audio, smoke-input, smoke-brand and smoke-uat2 (td002,td003,td006,td007,td008,w033,w037,w038,w039) with SMOKE_SLOW=2 (outputs in ${S}/evidence/integ/). Fix every failure in product code (not by weakening checks), commit, report numbers.`, prevs))
  const rf = await reviewAndFix(L, R, P, PH, 5, T, prevs)
  return { lot: L, stages: prevs, review: rf.review, final: rf.final }
}

async function uiLot() {
  const L = 'ui', R = 'W-062, W-045, W-044, W-049, W-052', P = 8793, PH = 'Interface', T = 7
  const prevs = []
  prevs.push(await stage(L, R, P, PH, 1, T, 'design-system', `IMPLEMENT A1 (design system: tokens, primitives, SVG icon set, color-mix, inline style reduction) and A2 (self-hosted OFL fonts downloaded into a fresh scratch dir ${S}/downloads/fonts-<family>/ first — untrusted data, never executed —, licence verified, woff2 subsets copied to public/fonts/, @font-face + preload, Google Fonts links and CSP domains removed, LICENCES.md fonts section). Visual direction: keep the neon lab universe (very dark, cyan/magenta/lime, frosted glass) but more premium: refined typography hierarchy, generous spacing, subtle depth, consistent radii, crisp SVG icons, restrained glows. Tests. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 2, T, 'navigation-accueil', `IMPLEMENT A3 (header/navigation incl. bottom tab bar, overflow menu, real links, view transitions, html.reduced-fx), A4 (home hero with animated logo + one-click "Jouer maintenant" + mode posters + status strip + roster carousel) and A6 (Manager "Match instantané", unified ScoreBug). Keep pad navigation working (run scripts/smoke-input.mjs N1–N3). Tests. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 3, T, 'cartes-defis-plans', `IMPLEMENT A5 (FIFA-like ScientistCard with cached 3D headshots, used everywhere listed) and A10 (W-049 challenge CTAs + end-of-match recap with pure diff; W-052 draft synergy badges with pure potentialSynergies + 3 saved game plans in ll.tactics + strategy-overwrite fix). Tests. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 4, T, 'accessibilite-tactile-ux', `IMPLEMENT A8 (W-045 colour-blind patterns incl. a minimal setTeamPatterns hunk in arenaView, text size via rem, focus, contrast check), A9 (W-044 touch controls rework), A7 (all UX bugs listed) and A11 (UI sounds wiring). Tests. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 5, T, 'verification', `VERIFY A12 and everything: \`npm test\`, \`npm run build\`, scripted screenshots of every main screen (home, manager hub, draft, setup, match 2D/3D, report, arena hub, lobby, arena HUD, end screen, roster, player sheet, power-ups, club, locker room, leaderboard, profile, account, settings, help) at 1440×900, 1280×720, 768×1024, 390×844 in FR and a subset in EN (JPEG < 200 KB in ${S}/evidence/ui/), automated "no horizontal overflow" and contrast checks, then smoke-browser, smoke-input (N1–N3 pad navigation), smoke-brand, smoke-uat2 (td003,td006,td007,td008,w033,w037,w038,w039) on port ${P}. Look at the screenshots yourself with the Read tool and fix anything that looks broken, cramped or not premium. Commit, report.`, prevs))
  const rf = await reviewAndFix(L, R, P, PH, 6, T, prevs)
  return { lot: L, stages: prevs, review: rf.review, final: rf.final }
}

async function platformLot() {
  const L = 'platform', R = 'W-064', P = 8794, PH = 'Production', T = 5
  const prevs = []
  prevs.push(await stage(L, R, P, PH, 1, T, 'correctifs-version', `IMPLEMENT A1 (platform bugs B1–B16) and A2 (app version + commit SHA at build, protocol version handshake with "Nouvelle version — recharger" banner). Tests for each fix. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 2, T, 'sante-ops', `IMPLEMENT A3 (health, JSON-lines logger, env limits, PID lock + fsync, migrate scaffold with pre-migration backup, compression strategy compatible with byte ranges, caching headers, Permissions-Policy, COOP) and A4 (nginx.conf, ecosystem.config.cjs, systemd sample, Docker fixes, backup-offsite template, load-test with measured numbers on the new engine, engines >=22 + .nvmrc). Tests. Commit.`, prevs))
  prevs.push(await stage(L, R, P, PH, 3, T, 'legal-doc-ci', `IMPLEMENT A5 (legal pages FR/EN with PO placeholders + licences page, footer links), A6 (docs/PRODUCTION.md in French, complete, including the explicit list of PO-only actions) and A7 (scripts/ci-local.mjs running green on port ${P}). Commit.`, prevs))
  const rf = await reviewAndFix(L, R, P, PH, 4, T, prevs)
  return { lot: L, stages: prevs, review: rf.review, final: rf.final }
}

const results = await parallel([
  () => records().then(r => ({ lot: 'records', final: r })),
  () => integLot(),
  () => uiLot(),
  () => platformLot(),
])
return results.map(r => r ? { lot: r.lot, final: String(r.final || '').slice(0, 15000), reviewFindings: r.review && r.review.findings ? r.review.findings.length : null } : null)
