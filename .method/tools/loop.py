"""Autonomous loop: autonomy level, Vision.md, routing by model tier, backlog, local gates and the French status page."""
from datetime import date, datetime
import hashlib
import html
import json
import os
import platform
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import durability as d
from storage import atomic_write

LEVELS = ('branch', 'preprod', 'production')
# Minimum autonomy level for each integration action.
ACTIONS = {'commit-local': 0, 'push-branch': 0, 'merge-main': 1, 'deploy-preprod': 1, 'deploy-production': 2}
STEPS = ('plan', 'build', 'audit', 'betatest', 'integrate', 'reflect')
LOOP_STATES = ('idle', 'running', 'paused', 'stopped', 'done')
ROLES = {'plan': 'orchestrator', 'build': 'implementer', 'audit': 'auditor', 'betatest': 'beta-tester',
         'integrate': 'orchestrator', 'reflect': 'orchestrator'}
TYPES = ('bug', 'ui', 'idea', 'debt', 'roadmap')
SEVERITIES = ('critical', 'high', 'medium', 'low')
ITEM_STATES = ('open', 'planned', 'done', 'rejected', 'blocked', 'po-review')
EFFORT = {'S': 1, 'M': 2, 'L': 4}
IDEA_CAP_PERCENT = 30
MAX_FIX_ROUNDS = 2
STABLE_CYCLES = 2
FAILED_CYCLE_LIMIT = 2
VISION_AUDIT_EVERY = 3
DEFAULT_MAX_CYCLES = 10
DEPLOY_TARGETS = ('preprod', 'production')
TIERS = ('S', 'A', 'B', 'C')
MEANS = ('web-ui', 'desktop-ui', 'mobile-ui', 'cli', 'api')
RISKS = ('low', 'normal', 'high')
# Minimum model tier for a role, by the risk of the cycle.
# Judgment goes to the strongest model, volume to the cheapest one that passes the checks.
ROLE_MIN = {
    'po-agent': {'low': 'A', 'normal': 'A', 'high': 'S'},
    'orchestrator': {'low': 'B', 'normal': 'A', 'high': 'S'},
    'implementer': {'low': 'C', 'normal': 'B', 'high': 'A'},
    'test-author': {'low': 'C', 'normal': 'B', 'high': 'A'},
    'auditor': {'low': 'B', 'normal': 'A', 'high': 'S'},
    'beta-tester': {'low': 'B', 'normal': 'A', 'high': 'A'},
    'explorer': {'low': 'C', 'normal': 'C', 'high': 'C'},
}
COVER_STATES = ('held', 'partial', 'failed', 'unseen')
COVER_FR = {'held': 'tenu', 'partial': 'partiel', 'failed': 'non tenu', 'unseen': 'non observé'}
CHECK_KINDS = ('lint', 'types', 'build', 'unit', 'integration', 'e2e', 'journey', 'mutation', 'property',
               'security', 'a11y', 'sensors', 'method', 'other')
PD_CLASSES = ('in-vision', 'vision-silent')
ROLE_FR = {'po-agent': 'agent PO', 'orchestrator': 'orchestrateur', 'implementer': 'implémenteur', 'test-author': 'auteur des tests',
           'auditor': 'auditeur', 'beta-tester': 'beta-testeur', 'explorer': 'explorateur'}
RISK_FR = {'low': 'faible', 'normal': 'normal', 'high': 'élevé'}

VISION = 'Vision.md'
INBOX = 'Retours-PO.md'
INBOX_TEMPLATE = ('<!-- Écrivez ici vos retours ou réorientations, sans format imposé.\n'
                  'Ils sont pris en compte à la prochaine étape de la boucle et ont priorité sur les choix des agents.\n'
                  'Pour annuler ou corriger une décision de l\'agent PO, citez son numéro (PD-…) et dites ce que vous voulez.\n'
                  'Pour arrêter la boucle, écrivez simplement : PAUSE. -->\n')
BEGIN, END, JOURNAL = '<!-- FONDATIONS:DEBUT -->', '<!-- FONDATIONS:FIN -->', '<!-- JOURNAL -->'
PLACEHOLDER = 'À_COMPLÉTER'
FROZEN_STEPS = ('build', 'audit', 'betatest', 'integrate')
GUIDE = {'plan': 'docs/loop.html#loop', 'build': 'docs/workflow.html#workflow', 'audit': 'docs/quality.html#quality',
         'betatest': 'docs/betatest.html#betatest', 'integrate': 'docs/autonomy.html#autonomy', 'reflect': 'docs/vision-guide.html#vision-guide'}
TODO = {
    'plan': 'As PO agent: turn Retours-PO.md into backlog items and empty it, answer open questions with po decide, then choose the cycle from Vision.md: PO items, critical/high fixes, roadmap, then ideas within the cap. Frame each lot as a ready work record with data-risk and run backlog plan IDS --work W-ID. State the intention of the cycle: po mandate --by NAME --model MODEL --text "en français" --targets R1 P2. Try what the beta tester will really use, then loop advance --by NAME --model MODEL --tester-model MODEL --tester-env "tool, local or cloud" --tester-means MEANS.',
    'build': 'Dispatch each lot with brief W-ID --role implementer --model MODEL: it checks the routing and prints the bounded context to hand over. On normal and high risk, write the acceptance tests from the criteria before the code. Implement in parallel where independent, one worktree per lot. Merge the lots into the working branch: the candidate is that merged commit. Then loop advance --by NAME --model WEAKEST_MODEL_THAT_WROTE_CODE --candidate REF. In a fix round, link what you corrected with backlog fix IDS --work W-ID and prove severe fixes with proof run.',
    'audit': 'Audit the candidate diff without trusting the implementer, and read the tests as hard as the code. Fix what you find, run gate run --commit REF, read its integrity section, write one audit record with new audit auto, add the rest to the backlog. Then loop advance --by NAME --model MODEL --report AU-ID --severe-fixed N [--tests-reviewed "why each removed test, skip or assertion is legitimate"] [--candidate REF]. Use --fix or --carry when it cannot pass.',
    'betatest': 'Read Vision.md and the cycle mandate, not the code. Use the product like the person described, judge every targeted promise, write one betatest record with new betatest auto, bound to the frozen vision digest, with data-covers="R1:held P2:partial". Add bugs, UI problems and ideas to the backlog. Close accepted lots with close W-ID. Then loop advance --by NAME --model MODEL --report BT-ID. Use --fix or --carry when it cannot pass.',
    'integrate': 'Perform only what the autonomy level allows, then loop advance --by NAME --model MODEL --action ACTION --ref REF, with --rollback "how it was tested" for production. Reserved actions stay prepared, not executed.',
    'reflect': 'As PO agent: decide or escalate every open question, fold what the cycle taught and every vision-silent decision into the living part of Vision.md, then vision record. Turn lasting lessons into constraints or checks, and walked journeys into replays. Triage new ideas. List what waits for the PO with po add. Remove merged worktrees. Then loop advance --by NAME --model MODEL --note "one-line retrospective in French", with --vision-unchanged when the cycle taught nothing for the vision.',
}
STEP_FR = {'plan': 'planification', 'build': 'construction', 'audit': 'audit', 'betatest': 'beta-test',
           'integrate': 'intégration', 'reflect': 'bilan'}
STATE_FR = {'idle': 'pas encore lancée', 'running': 'en cours', 'paused': 'en pause', 'stopped': 'arrêtée', 'done': 'terminée : objectif atteint'}
LEVEL_FR = {'branch': 'Branche de travail seule', 'preprod': 'Fusion et préprod', 'production': 'Jusqu’à la production'}
TYPE_FR = {'bug': 'Bug', 'ui': 'Interface', 'idea': 'Idée', 'debt': 'Dette', 'roadmap': 'Feuille de route'}
SEVERITY_FR = {'critical': 'critique', 'high': 'élevée', 'medium': 'moyenne', 'low': 'faible'}
REASON_FR = {'objective': 'feuille de route terminée, cycles stables et résultats de la vision constatés', 'cycle-cap': 'plafond de cycles atteint',
             'results-open': 'feuille de route terminée et cycles stables, mais des résultats de la vision ne sont pas constatés tenus',
             'no-progress': 'deux cycles de suite sans intégration, regard humain nécessaire',
             'objective-unverified': 'feuille de route terminée et cycles stables, mais testeur inadapté ou moyens manquants : objectif non vérifié'}


class LoopError(ValueError):
    pass


def default_autonomy():
    return {'level': 'branch', 'chosen_by': None, 'chosen_on': None, 'quote': None}


def default_vision():
    return {'revision': 0, 'foundations_sha256': None, 'sha256': None, 'accepted_by': None, 'accepted_on': None}


def default_loop():
    return {'state': 'idle', 'cycle': 0, 'step': None, 'max_cycles': DEFAULT_MAX_CYCLES, 'first_cycle': 0,
            'clean_streak': 0, 'failed_streak': 0, 'fix_rounds': 0, 'candidate': None, 'vision_frozen': None,
            'actors': {}, 'reports': {}, 'integration': None, 'reason': None, 'resume_on': None,
            'risk': None, 'crew': [], 'mandate': None}


def check_schema(p):
    a, v, l = p.get('autonomy'), p.get('vision'), p.get('loop')
    if not all(isinstance(x, dict) for x in (a, v, l)):
        raise LoopError('project.json: autonomy, vision and loop are required')
    if a.get('level') not in LEVELS:
        raise LoopError('project.json: unknown autonomy level')
    if a['level'] != 'branch' and not (a.get('chosen_by') and a.get('quote')):
        raise LoopError('project.json: only the PO can raise autonomy above branch; use autonomy set')
    if l.get('state') not in LOOP_STATES or l.get('step') not in (None, *STEPS):
        raise LoopError('project.json: invalid loop state or step')


def read_json(path, fallback):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return fallback


def write_json(path, data):
    atomic_write(path, json.dumps(data, ensure_ascii=False, indent=2) + '\n')


def load_backlog(root):
    return read_json(root / 'backlog.json', {'schema_version': 1, 'next': 1, 'items': []})


def load_cycles(root):
    return read_json(root / 'cycles.json', {'schema_version': 1, 'cycles': []})


def load_models(root):
    """Model registry for every role. A project half-way from V7 may still hold testers.json."""
    empty = {'schema_version': 2, 'reviewed_on': None, 'review_every_days': 30, 'caution': '',
             'required_means': [], 'models': [], 'acceptances': []}
    return read_json(root / 'models.json', None) or read_json(root / 'testers.json', empty)


load_testers = load_models


def load_po(root):
    return read_json(root / 'po.json', {'schema_version': 1, 'next': 1, 'entries': []})


def load_harnesses(root):
    return read_json(root / 'harnesses.json', {'schema_version': 1, 'harnesses': []})


def load_gates(root):
    return read_json(root / 'gates.json', {'schema_version': 2, 'checkout': 'clean', 'setup': [], 'checks': [], 'policy': {}})


def now():
    return datetime.now().isoformat(timespec='minutes')


# ---------- git ----------

def git(repo, *args, check=True):
    done = subprocess.run(['git', '-C', str(repo), *args], capture_output=True, text=True, encoding='utf-8', errors='replace')
    if check and done.returncode:
        raise LoopError(f'git {args[0]}: {done.stderr.strip()}')
    return done.stdout.strip()


def is_repo(repo):
    try:
        return git(repo, 'rev-parse', '--is-inside-work-tree', check=False) == 'true'
    except OSError:
        return False


def resolve_commit(repo, ref):
    if not ref.strip() or ref.startswith('-'):
        raise LoopError(f'Invalid commit reference: {ref}')
    return git(repo, 'rev-parse', '--verify', f'{ref}^{{commit}}')


def code_drift(root, candidate):
    """Tracked code that differs from the candidate; method state may keep moving."""
    repo = d.code_root(root)
    changed = git(repo, 'diff', '--name-only', '--no-renames', '--relative', '-z', candidate, '--')
    added = git(repo, 'ls-files', '--others', '--exclude-standard', '-z')
    return [f for f in (changed + '\0' + added).split('\0') if f and not f.startswith('.method/') and f not in (VISION, INBOX)]


def assert_no_drift(root, candidate):
    moved = code_drift(root, candidate)
    if moved:
        raise LoopError(f'Code changed since candidate {candidate[:12]}: {", ".join(moved[:5])}. Re-verify a new candidate.')


# ---------- Vision.md ----------

def vision_file(root):
    return d.code_root(root) / VISION


def foundations(text):
    start, stop = text.find(BEGIN), text.find(END)
    if start < 0 or stop < start:
        raise LoopError(f'{VISION}: foundation markers are missing')
    return text[start + len(BEGIN):stop].strip()


def read_vision(root):
    try:
        return vision_file(root).read_text(encoding='utf-8-sig').replace('\r\n', '\n')
    except FileNotFoundError:
        raise LoopError(f'{VISION} is missing: run vision init, then build it with the PO') from None


def text_sha(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


ID_LINE = re.compile(r'^[ \t]*(?:[#>*+\-]+[ \t]*)*(?:\*\*)?([RP]\d{1,3})\b(?:\*\*)?[ \t]*[.:·)—–\-]', re.M)
ID_TOKEN = re.compile(r'[RP]\d{1,3}')


def vision_ids(text):
    """Numbered promises, defined where a line starts with the id: results R1… and journeys P1…"""
    found = dict.fromkeys(match.group(1) for match in ID_LINE.finditer(text.split(JOURNAL, 1)[0]))
    return sorted(found, key=lambda ident: (ident[0] != 'R', int(ident[1:])))


def project_ids(root):
    try:
        return vision_ids(read_vision(root))
    except LoopError:
        return []


def vision_depth(root):
    """How much the vision gives agents to decide with. Counts only: depth is judged by the PO and the PO agent."""
    text = read_vision(root)
    base = foundations(text)
    ids = vision_ids(text)
    wanted = {'arbitrage': 'Comment arbitrer', 'precedents': 'Décisions déjà prises', 'reserved': 'Ce que le PO garde pour lui',
              'never': 'Ce que le produit ne sera jamais', 'human_only': 'Ce que seul un humain peut juger'}
    missing = [title for title in wanted.values() if title.casefold() not in base.casefold()]
    examples = len(re.findall(r'^[ \t]*[-*][ \t]*(?:\*\*)?D\d+', base, flags=re.M))
    advice = []
    results = [i for i in vision_ids(base) if i[0] == 'R']
    journeys = [i for i in ids if i[0] == 'P']
    if len(results) < 3:
        advice.append('Fewer than 3 numbered results: ask the PO what someone using the product must be able to observe.')
    if len(journeys) < 2:
        advice.append('Fewer than 2 numbered journeys: write each main use as a story, with what happens when it goes wrong.')
    if missing:
        advice.append('Foundation sections absent: ' + ', '.join(missing) + '. The PO agent decides less well without them.')
    if examples < 3:
        advice.append('Fewer than 3 decided examples (D1…): put real dilemmas of this product to the PO and record the answers.')
    hypotheses = len(re.findall(r'^[ \t]*(?:[-*][ \t]*)?(?:\*\*)?Hypoth[èe]se\b', text.split(JOURNAL, 1)[0], flags=re.M))
    if hypotheses:
        advice.append(f'{hypotheses} assumption(s) marked "Hypothèse" await the PO: list them with po add.')
    return {'results': results, 'journeys': journeys, 'decided_examples': examples, 'missing_sections': missing,
            'hypotheses': hypotheses, 'foundations_chars': len(base), 'placeholders': text.count(PLACEHOLDER), 'advice': advice}


def parse_covers(value):
    """data-covers="R1:held P2:partial": what a beta test observed of each numbered promise."""
    covers = {}
    for token in (value or '').split():
        ident, _, state = token.partition(':')
        if not ID_TOKEN.fullmatch(ident) or state not in COVER_STATES:
            raise LoopError(f'data-covers: "{token}" is not ID:state, with state among {", ".join(COVER_STATES)}')
        covers[ident] = state
    return covers


def coverage(root, extra=None):
    """Latest observation of each numbered promise across cycles; "unseen" never erases an earlier observation."""
    seen = {}
    history = [(c['cycle'], c.get('covers') or {}) for c in load_cycles(root)['cycles']]
    if extra:
        history.append(extra)
    for cycle, covers in history:
        for ident, state in covers.items():
            if state != 'unseen' or ident not in seen:
                seen[ident] = {'state': state, 'cycle': cycle}
    return seen


def vision_map(root, p):
    ids = project_ids(root)
    seen = coverage(root)
    replays = {}
    for check in load_gates(root).get('checks', []):
        for ident in check.get('covers', []) if isinstance(check, dict) else []:
            replays.setdefault(ident, []).append(check.get('name', '?'))
    cycle = p['loop']['cycle']
    rows = [{'id': i, 'state': seen.get(i, {}).get('state', 'never'), 'cycle': seen.get(i, {}).get('cycle'),
             'age': cycle - seen[i]['cycle'] if i in seen else None, 'replays': replays.get(i, [])} for i in ids]
    return {'ids': len(ids), 'never_observed': [r['id'] for r in rows if r['state'] in {'never', 'unseen'}],
            'not_held': [r['id'] for r in rows if r['state'] in {'partial', 'failed'}],
            'without_replay': [r['id'] for r in rows if r['id'][0] == 'P' and not r['replays']], 'promises': rows}


def stale_promises(root, p, limit=4):
    """What a tester should look at first: never observed, then not held, then the oldest observation."""
    rows = vision_map(root, p)['promises']
    order = {'never': 0, 'unseen': 0, 'failed': 1, 'partial': 1, 'held': 2}
    rows.sort(key=lambda r: (order[r['state']], -(r['age'] or 0)))
    return [f"{r['id']} ({r['state']}" + (f", cycle {r['cycle']}" if r['cycle'] else '') + ')' for r in rows[:limit]
            if r['state'] != 'held' or (r['age'] or 0) >= VISION_AUDIT_EVERY]


def vision_problem(root, p):
    """None when the vision is accepted and every change has been recorded."""
    v = p['vision']
    if not v.get('foundations_sha256'):
        return 'The PO has not accepted the vision foundations yet.'
    try:
        text = read_vision(root)
        if text_sha(foundations(text)) != v['foundations_sha256']:
            return 'Vision foundations changed since the PO accepted them. Only the PO can confirm them: vision accept.'
    except LoopError as exc:
        return str(exc)
    if text_sha(text) != v.get('sha256'):
        return 'Vision.md has unrecorded changes: run vision record --source WHO --note "what changed".'
    return None


def readiness_problem(root, p):
    """Adoption needs the two moments that belong to the PO: autonomy and vision."""
    if not p['autonomy'].get('chosen_by'):
        return 'Autonomy level not chosen: ask the PO (docs/autonomy.html); no answer means autonomy set branch.'
    if not load_testers(root)['required_means']:
        return 'Declare what a beta test needs for this product: tester require web-ui, desktop-ui, mobile-ui, cli or api.'
    return vision_problem(root, p)


def vision_init(root):
    target = vision_file(root)
    created = []
    if not target.exists():
        shutil.copyfile(root / 'templates' / VISION, target)
        created.append(VISION)
    inbox = d.code_root(root) / INBOX
    if not inbox.exists():
        atomic_write(inbox, INBOX_TEMPLATE)
        created.append(INBOX)
    return created


def vision_accept(root, p, by, quote):
    if not by.strip() or not quote.strip():
        raise LoopError('Name the PO and quote the words by which they accepted the foundations')
    text = read_vision(root)
    if PLACEHOLDER in text or 'TO_CONFIGURE' in text:
        raise LoopError(f'{VISION} still contains {PLACEHOLDER} fields')
    if JOURNAL not in text:
        raise LoopError(f'{VISION}: journal marker missing')
    if not any(i[0] == 'R' for i in vision_ids(foundations(text))) or not any(i[0] == 'P' for i in vision_ids(text)):
        raise LoopError(f'{VISION} needs numbered promises before the PO accepts it: at least one observable result in the foundations, '
                        'on a line starting with "R1.", and one journey on a line starting with "P1.". Testers report against these ids.')
    p['vision'].update(foundations_sha256=text_sha(foundations(text)), accepted_by=by, accepted_on=date.today().isoformat())
    append_journal(root, p, text, 'PO', f'Fondations acceptées par {by}')
    return f'Foundations accepted by {by}; vision revision {p["vision"]["revision"]}.'


def append_journal(root, p, text, source, note):
    v = p['vision']
    v['revision'] += 1
    line = f'- Révision {v["revision"]} · {date.today().isoformat()} · {" ".join(source.split())} · {" ".join(note.split())}\n'
    text = text.rstrip('\n') + '\n' + line
    atomic_write(vision_file(root), text)
    v['sha256'] = text_sha(text)
    # A PO change during a cycle moves the target openly: the tester must bind the new digest.
    if p['loop']['step'] in FROZEN_STEPS:
        p['loop']['vision_frozen'] = v['sha256']


def assert_vision_frozen(root, l):
    if l['vision_frozen'] and text_sha(read_vision(root)) != l['vision_frozen']:
        raise LoopError('Vision.md changed during this cycle. Restore it; if the PO changed it, run vision record --source PO --po-said (vision accept for foundations).')


def vision_record(root, p, source, note, po_said=False):
    if not source.strip() or not note.strip():
        raise LoopError('Name the source and describe what changed')
    if p['loop']['step'] in FROZEN_STEPS and not po_said:
        raise LoopError('The vision is frozen during a cycle so a tester cannot move the target. Record at the reflect step.')
    text = read_vision(root)
    if text_sha(foundations(text)) != p['vision'].get('foundations_sha256'):
        raise LoopError('Foundations changed: the PO must confirm them with vision accept; agents only change the living part.')
    if JOURNAL not in text or PLACEHOLDER in text:
        raise LoopError(f'{VISION}: journal marker missing or {PLACEHOLDER} left')
    append_journal(root, p, text, source, note)
    return f'Vision revision {p["vision"]["revision"]} recorded.'


def vision_journal(root, limit=5):
    try:
        text = read_vision(root)
    except LoopError:
        return []
    lines = [x[2:] for x in text.split(JOURNAL, 1)[-1].splitlines() if x.startswith('- ')] if JOURNAL in text else []
    return lines[-limit:][::-1]


def inbox_pending(root):
    try:
        text = (d.code_root(root) / INBOX).read_text(encoding='utf-8-sig', errors='replace')
    except FileNotFoundError:
        return False
    return bool(re.sub(r'<!--.*?-->', '', text, flags=re.S).strip())


# ---------- Autonomy ----------

def autonomy_set(p, level, by, quote, risk, question=''):
    if level not in LEVELS:
        raise LoopError(f'Unknown level: {level}')
    if level != 'branch' and (not by.strip() or not quote.strip()):
        raise LoopError('A level above branch needs the PO name and quoted words; an agent cannot choose it')
    if level != 'branch' and not question.strip():
        raise LoopError('Pass --question with what the PO was asked. A green light for one deployment is not a level: use deploy record --po-said instead')
    if level == 'production' and not risk:
        raise LoopError('Production is risky: state the risk to the PO, then pass --risk-acknowledged')
    p['autonomy'] = {'level': level, 'chosen_by': by or 'default', 'chosen_on': date.today().isoformat(), 'quote': quote or None,
                     'question': question.strip() or None}
    return f'Autonomy: {level}.'


def allowed_actions(level):
    rank = LEVELS.index(level)
    return [a for a, needed in ACTIONS.items() if needed <= rank]


# ---------- Backlog ----------

def key_title(title):
    return re.sub(r'\W+', ' ', title.casefold()).strip()


def backlog_add(root, p, args):
    b = load_backlog(root)
    if args.type not in TYPES or args.severity not in SEVERITIES or args.effort not in EFFORT or not 1 <= args.impact <= 5:
        raise LoopError('Invalid type, severity, effort or impact')
    if not args.title.strip() or not args.origin.strip():
        raise LoopError('An item needs a title and an origin (BT-ID, AU-ID, W-ID, PO or roadmap)')
    if args.type in {'idea', 'roadmap'} and not (args.vision or '').strip():
        raise LoopError(f'{"An idea" if args.type == "idea" else "A roadmap lot"} must cite the Vision.md section it serves')
    twin = next((i for i in b['items'] if key_title(i['title']) == key_title(args.title) and i['status'] != 'rejected'), None)
    if twin and not args.force:
        raise LoopError(f'Probable duplicate of {twin["id"]}: {twin["title"]}. Update it, or pass --force when distinct.')
    origin = 'PO' if args.origin.strip().casefold() == 'po' else args.origin.strip()
    review = args.type == 'idea' and (args.changes_vision or args.irreversible)
    ident = f'B-{b["next"]:03d}'
    b['next'] += 1
    b['items'].append({'id': ident, 'type': args.type, 'title': ' '.join(args.title.split()), 'severity': args.severity,
                       'effort': args.effort, 'impact': args.impact, 'origin': origin,
                       'vision': (args.vision or '').strip(), 'status': 'po-review' if review else 'open',
                       'found_cycle': p['loop']['cycle'], 'planned_cycle': None, 'work': None,
                       'reason': None, 'external_ref': None, 'created': date.today().isoformat()})
    write_json(root / 'backlog.json', b)
    return f'{ident} added' + (' for the PO to read; it blocks nothing.' if review else '.')


def backlog_update(root, p, args):
    b = load_backlog(root)
    item = next((i for i in b['items'] if i['id'] == args.id), None)
    if not item:
        raise LoopError(f'Unknown backlog item: {args.id}')
    leaving = p['loop']['step'] not in (None, 'plan', 'build') or p['loop']['reports'].get('candidate_seen')
    if args.status and item['status'] == 'planned' and leaving:
        raise LoopError('This item belongs to the candidate under verification. Use loop advance --carry to return it to the backlog.')
    if args.status and item['status'] == 'planned' and p['loop']['step'] == 'build' and args.status not in {'blocked', 'rejected'}:
        raise LoopError('During build, a lot leaves the cycle only as blocked or rejected, with a reason, and stays out of the candidate.')
    if args.status:
        if args.status not in ITEM_STATES:
            raise LoopError(f'Unknown status: {args.status}')
        if args.status in {'planned', 'done'}:
            raise LoopError('Items become planned through backlog plan and done when their cycle is integrated. Use rejected with a reason when one is obsolete.')
        if args.status in {'rejected', 'blocked'} and not (args.reason or '').strip():
            raise LoopError('Rejecting or blocking an item needs a reason')
        if args.status == 'rejected' and item['origin'] == 'PO' and not args.po_said:
            raise LoopError('An agent cannot reject a PO request; pass --po-said only when the PO withdrew it')
        if item['status'] == 'po-review' and not args.po_said:
            raise LoopError('Only the PO can release an idea that touches the vision; pass --po-said only when the PO agreed')
        item['status'] = args.status
    if args.severity and SEVERITIES.index(args.severity) > SEVERITIES.index(item['severity']):
        if not (args.reason or '').strip():
            raise LoopError('Lowering a severity needs a reason')
        if must_fix(item):
            item['lowered_from'] = item['severity']
    for field, value in (('reason', args.reason), ('external_ref', args.external_ref), ('severity', args.severity)):
        if value:
            if field == 'severity' and value not in SEVERITIES:
                raise LoopError('Unknown severity')
            item[field] = value
    write_json(root / 'backlog.json', b)
    return f'{args.id}: {item["status"]}.'


def backlog_plan(root, p, entries, ids, work):
    l = p['loop']
    if l['state'] != 'running' or l['step'] != 'plan':
        raise LoopError('Plan items only during the plan step of a running loop')
    record = next((e for e in entries if e['id'] == work), None)
    if not record or record['kind'] != 'work' or record['status'] not in {'ready', 'active', 'review'}:
        raise LoopError(f'{work}: needs an open, framed work record (ready, active or review)')
    b = load_backlog(root)
    by_id = {i['id']: i for i in b['items']}
    for ident in ids:
        item = by_id.get(ident)
        if not item or item['status'] != 'open':
            raise LoopError(f'{ident}: only open items can be planned')
    for ident in ids:
        by_id[ident].update(status='planned', planned_cycle=l['cycle'], work=work)
    write_json(root / 'backlog.json', b)
    return f'{len(ids)} item(s) planned in cycle {l["cycle"]} under {work}.'


def backlog_fix(root, p, entries, ids, work):
    """Link a defect found in this cycle to the lot that corrects it, during a fix round."""
    l = p['loop']
    if l['state'] != 'running' or l['step'] != 'build' or not l['fix_rounds']:
        raise LoopError('backlog fix applies during a fix round: loop advance --fix, correct the defect, then link it here')
    record = next((e for e in entries if e['id'] == work), None)
    if not record or record['kind'] != 'work' or record['status'] not in {'ready', 'active', 'review', 'accepted'}:
        raise LoopError(f'{work}: needs a framed work record')
    if not l['reports'].get('last_candidate'):
        raise LoopError('No candidate is known for this fix round: use loop advance --carry and plan the defect in the next cycle')
    b = load_backlog(root)
    by_id = {i['id']: i for i in b['items']}
    for ident in ids:
        item = by_id.get(ident)
        if not item or item['status'] != 'open' or item['type'] not in {'bug', 'ui', 'debt'} or item['found_cycle'] != l['cycle']:
            raise LoopError(f'{ident}: only an open defect found in this cycle can be linked')
    for ident in ids:
        by_id[ident].update(status='planned', planned_cycle=l['cycle'], work=work, fixed_after=l['reports'].get('last_candidate'))
    write_json(root / 'backlog.json', b)
    return f'{len(ids)} defect(s) linked to {work}: they close with this cycle if the next candidate changes the code and passes.'


def rank(item):
    return (item['origin'] != 'PO', SEVERITIES.index(item['severity']), -item['impact'] / EFFORT[item['effort']], item['id'])


def backlog_list(root, status, kind, limit):
    items = [i for i in load_backlog(root)['items'] if (not status or i['status'] == status) and (not kind or i['type'] == kind)]
    items.sort(key=rank)
    lines = [f"{i['id']} | {i['status']} | {i['type']} | {i['severity']} | {i['effort']} | {i['origin']} | {i['title']}" for i in items[:limit]]
    return f'{len(items)} item(s).' + ('\n' + '\n'.join(lines) if lines else '')


def must_fix(item):
    return item['severity'] in {'critical', 'high'} and item['type'] in {'bug', 'ui', 'debt'}


def was_severe(item):
    """Reclassifying a defect does not change that it was found: it still counts against stability."""
    return must_fix(item) or bool(item.get('lowered_from'))


def roadmap_done(items):
    road = [i for i in items if i['type'] == 'roadmap' and i['status'] != 'rejected']
    return bool(road) and all(i['status'] == 'done' for i in road)


# ---------- Beta tester: model tier and environment means ----------

def model_key(name):
    return re.sub(r'[\W_]+', '', name.casefold())


def find_model(testers, name):
    key = model_key(name)
    return next((m for m in testers['models'] if key in {model_key(m['name']), *map(model_key, m.get('aliases', []))}), None)


def tier_rank(tier):
    return TIERS.index(tier) if tier in TIERS else len(TIERS)


def assess_role(root, p, role, model, risk='normal', missing=(), strict=True):
    """Decide whether this model may hold this role, at this cycle risk and autonomy level.

    One tier below the minimum is tolerated on the working branch only, and reported. Anything else stops
    until a stronger model takes the role, the risk of the cycle goes down, or the PO accepts the risk once.
    """
    if role not in ROLE_MIN:
        raise LoopError(f'Unknown role: {role}. Roles: {", ".join(ROLE_MIN)}')
    model = (model or '').strip()
    if not model:
        raise LoopError('Pass --model with the model you are running on: routing depends on it. The harness or session settings state it.')
    registry = load_models(root)
    known = find_model(registry, model)
    tier = known['tier'] if known else 'unknown'
    risk = risk if risk in RISKS else 'normal'
    need = ROLE_MIN[role][risk]
    gap = tier_rank(tier) - tier_rank(need)
    level = p['autonomy']['level']
    missing = sorted(missing)
    best = ', '.join(m['name'] for m in registry['models'] if tier_rank(m['tier']) <= tier_rank(need)) or 'none listed: refresh the registry'
    reasons = []
    if tier == 'unknown' and gap > 0:
        reasons.append(f'{model} is not in the registry')
    elif gap > 1 or gap == 1 and level != 'branch':
        reasons.append(f'{model} is tier {tier}, below the tier {need} required of the {role} at {risk} risk and the {level} level')
    if missing:
        reasons.append(f'this environment lacks {", ".join(missing)}')
    accepted = any(a.get('role', 'beta-tester') == role and model_key(a['model']) == model_key(model)
                   and LEVELS.index(a['level']) >= LEVELS.index(level) and set(missing) <= set(a.get('missing', []))
                   for a in registry['acceptances'])
    problem = None
    if reasons and level == 'production' and (gap > 1 or missing):
        problem = (f'Refused at production: {"; ".join(reasons)}. Recommended model: {best}. '
                   'Use a model and an environment that can really hold this role.')
    elif reasons and not accepted:
        problem = (f'Routing stop for the {role}: {"; ".join(reasons)}. Recommended model: {best}. Give the role to a stronger model, '
                   'or lower the risk of the cycle by splitting or postponing the risky lot. Failing both, tell the PO once in French what is missing '
                   f'and record the answer with crew accept --role {role} --model "{model}"'
                   + (f' --missing {" ".join(missing)}' if missing else '') + ' --by NAME --question "what was asked" --quote "exact words".')
    if problem and strict:
        raise LoopError(problem)
    warning = None
    if gap == 1 and not reasons:
        warning = f'{model} is tier {tier}, one below the tier {need} advised for the {role}: acceptable on the working branch only, and reported on the status page.'
    return {'role': role, 'model': (known or {}).get('name', model), 'tier': tier, 'need': need, 'under': gap > 0,
            'missing': missing, 'warning': warning, 'problem': problem}


def assess_tester(root, p, model, means, risk='normal'):
    """Decide whether this model, with these means, may accept lots at the current autonomy level."""
    missing = set(load_models(root)['required_means']) - set(means)
    return dict(assess_role(root, p, 'beta-tester', model, risk, missing), means=sorted(means))


def join_crew(root, p, role, by, model, harness='', risk=None, strict=True, verdict=None):
    """Record who really holds a role in this cycle, on which model and harness."""
    l = p['loop']
    verdict = verdict or assess_role(root, p, role, model, risk or l.get('risk') or 'normal', strict=strict)
    entry = {'role': role, 'by': by, 'model': verdict['model'], 'tier': verdict['tier'], 'need': verdict['need'],
             'under': verdict['under'], 'harness': ' '.join((harness or '').split()), 'at': now()}
    crew = l.setdefault('crew', [])
    crew[:] = [c for c in crew if (c['role'], c['by'].casefold()) != (role, by.casefold())] + [entry]
    return verdict


def crew_accept(root, p, a):
    if not a.by.strip() or not a.quote.strip() or not a.question.strip():
        raise LoopError('Name the PO, quote their words and pass --question with what they were asked: it must name the role, the model and the level')
    role = getattr(a, 'role', None) or 'beta-tester'
    if role not in ROLE_MIN:
        raise LoopError(f'Unknown role: {role}')
    registry = load_models(root)
    registry['acceptances'].append({'role': role, 'model': a.model.strip(), 'missing': sorted(set(a.missing or [])), 'level': p['autonomy']['level'],
                                    'by': a.by.strip(), 'question': a.question.strip(), 'quote': a.quote.strip(), 'date': date.today().isoformat()})
    write_json(root / 'models.json', registry)
    return f'Risk accepted for {a.model} as {role} at the {p["autonomy"]["level"]} level; it will not be asked again at this level.'


def route(root, p, role=None, model=None, risk=None):
    """What each role needs at this risk, and whether a given model fits."""
    risk = risk or p['loop'].get('risk') or 'normal'
    if risk not in RISKS:
        raise LoopError(f'Unknown risk: {risk}')
    registry = load_models(root)
    out = {'risk': risk, 'level': p['autonomy']['level'], 'minimum_tier': {r: ROLE_MIN[r][risk] for r in ([role] if role else ROLE_MIN)}}
    if model:
        known = find_model(registry, model)
        out['model'] = {'name': (known or {}).get('name', model), 'tier': known['tier'] if known else 'unknown'}
        out['fits'] = {}
        for name in ([role] if role else ROLE_MIN):
            verdict = assess_role(root, p, name, model, risk, strict=False)
            out['fits'][name] = 'stop' if verdict['problem'] else 'branch-only' if verdict['warning'] else 'ok'
        out['playbook'] = 'docs/guided.html#guided' if tier_rank(out['model']['tier']) >= TIERS.index('B') else 'docs/routing.html#routing'
    else:
        out['models_by_tier'] = {t: [m['name'] for m in registry['models'] if m['tier'] == t] for t in TIERS}
    return out


def cycle_risk(entries, planned):
    by_id = {e['id']: e for e in entries}
    risks = []
    for work in {i['work'] for i in planned}:
        risk = (by_id.get(work) or {}).get('risk') or 'normal'
        if risk not in RISKS:
            raise LoopError(f'{work}: data-risk must be one of {", ".join(RISKS)}')
        risks.append(risk)
    return max(risks, key=RISKS.index) if risks else 'normal'


def policy_gaps(gates, risk):
    """Check kinds the project committed to for this risk and has not declared."""
    kinds = {check.get('kind') for check in gates.get('checks', [])}
    needed = [kind for level in RISKS[:RISKS.index(risk) + 1] for kind in (gates.get('policy') or {}).get(level, [])]
    return sorted(set(needed) - kinds)


def tester_require(root, p, means):
    if p['loop']['step'] in FROZEN_STEPS:
        raise LoopError('What the beta test needs is fixed for the cycle. Change it at the plan step.')
    testers = load_testers(root)
    testers['required_means'] = sorted(set(means))
    write_json(root / 'models.json', testers)
    return 'Required means: ' + ', '.join(testers['required_means']) + '.'


def tester_model_set(root, p, a):
    if p['loop']['step'] in FROZEN_STEPS:
        raise LoopError('The registry is fixed during a cycle, so a tester cannot raise its own tier. Update it at the plan step.')
    if not a.source.strip():
        raise LoopError('A tier needs a source')
    testers = load_testers(root)
    entry = find_model(testers, a.name)
    if not entry:
        entry = {'name': a.name.strip(), 'aliases': []}
        testers['models'].append(entry)
    entry.update(tier=a.tier, source=a.source.strip(), note=(a.note or entry.get('note', '')).strip(), checked_on=date.today().isoformat())
    entry['aliases'] = sorted({*entry.get('aliases', []), *(a.alias or [])})
    for field in ('family', 'price'):
        if getattr(a, field, None):
            entry[field] = getattr(a, field).strip()
    testers['models'].sort(key=lambda m: (tier_rank(m['tier']), m['name']))
    write_json(root / 'models.json', testers)
    return f'{entry["name"]}: tier {a.tier}.'


def tester_reviewed(root):
    testers = load_testers(root)
    testers['reviewed_on'] = date.today().isoformat()
    write_json(root / 'models.json', testers)
    return 'Registry marked as reviewed today.'


tester_accept = crew_accept


def tester_list(root):
    testers = load_testers(root)
    lines = [f"Reviewed on {testers['reviewed_on']}. Required means: {', '.join(testers['required_means']) or 'none declared'}.", testers.get('caution', '')]
    lines += [f"{m['tier']} | {m['name']} | checked {m.get('checked_on', '?')} | {m.get('note', '')}" for m in sorted(testers['models'], key=lambda m: (tier_rank(m['tier']), m['name']))]
    return '\n'.join(lines)


def registry_due(root, p):
    testers = load_testers(root)
    if not testers['reviewed_on']:
        return True
    age = (date.today() - d.iso(testers['reviewed_on'], 'reviewed_on')).days
    return age >= testers.get('review_every_days', 30)


# ---------- Deployments ----------

def in_progress_candidate(l):
    """The candidate that passed its beta-test in the current cycle, if any."""
    if l['state'] != 'running' or not l['candidate']:
        return None
    return l['candidate'] if l['step'] == 'integrate' or (l['step'] == 'reflect' and l['integration']) else None


def latest_verified(root, p):
    """The newest candidate with a passing audit and beta-test, with its tester."""
    l = p['loop']
    if in_progress_candidate(l):
        return l['candidate'], l.get('tester') or {}
    for cycle in reversed(load_cycles(root)['cycles']):
        if cycle.get('integration') and cycle.get('candidate'):
            return cycle['candidate'], cycle.get('tester') or {}
    return None, {}


def verified_candidate(root, p, commit):
    """The newest verified candidate, if this commit carries exactly its code."""
    repo = d.code_root(root)
    candidate, _ = latest_verified(root, p)
    if candidate and is_ancestor(repo, candidate, commit) and not ref_drift(repo, candidate, commit):
        return candidate
    return None


def tester_problem(root, p, tester):
    if not tester.get('model'):
        return 'no beta tester is recorded for that cycle'
    try:
        assess_tester(root, p, tester['model'], tester.get('means', []))
    except LoopError as exc:
        return str(exc).split('. Recommended')[0]
    return None


def deployment_problem(root, p, target, commit):
    """Why the loop's own authority does not cover this deployment, or None."""
    level = p['autonomy']['level']
    action = f'deploy-{target}'
    l = p['loop']
    if action not in allowed_actions(level):
        return f'{action} exceeds the autonomy level {level}'
    if inbox_pending(root):
        return f'{INBOX} has unread PO feedback'
    if l['state'] == 'paused':
        return 'the loop is paused'
    repo = d.code_root(root)
    if git(repo, 'rev-parse', 'HEAD') == commit and code_drift(root, commit):
        return f'the working tree differs from {commit[:12]}'
    if not verified_candidate(root, p, commit):
        return f'{commit[:12]} has no passing audit and beta-test covering its code, on the latest verified candidate'
    problem = tester_problem(root, p, latest_verified(root, p)[1])
    if problem:
        return problem
    current = in_progress_candidate(l)
    held = [i['id'] for i in load_backlog(root)['items'] if must_fix(i) and (
        i['status'] in {'open', 'blocked'} or (i['status'] == 'planned' and not (current and i['planned_cycle'] == l['cycle'])))]
    if held:
        return 'unresolved critical/high items: ' + ', '.join(held)
    return None


def record_deployment(root, p, target, commit, ref, by, rollback, authority, quote=None, question=None, problem=None):
    if not (ref or '').strip() or not (by or '').strip():
        raise LoopError('Pass --ref with the address or identifier observed, and --by')
    if target == 'production' and not (rollback or '').strip():
        raise LoopError('Production needs --rollback with how the way back was tested')
    previous = (p.get('deployments') or {}).get(target) or {}
    since = previous['backlog_next'] if previous.get('commit') == commit and 'backlog_next' in previous else load_backlog(root)['next']
    p.setdefault('deployments', {})[target] = {
        'commit': commit, 'ref': ref.strip(), 'date': date.today().isoformat(), 'by': by.strip(), 'cycle': p['loop']['cycle'],
        'candidate': verified_candidate(root, p, commit), 'authority': authority, 'quote': quote, 'question': question,
        'rollback': (rollback or '').strip() or None, 'backlog_next': since, 'problem': problem}


def deploy_check(root, p, target, ref):
    commit = resolve_commit(d.code_root(root), ref)
    problem = deployment_problem(root, p, target, commit)
    if problem:
        raise LoopError(f'Do not deploy on the loop\'s authority: {problem}. Ask the PO once; if they want it anyway, record it with deploy record --po-said.')
    return f'{commit[:12]} may be deployed to {target} at the {p["autonomy"]["level"]} level.'


def deploy_record(root, p, a):
    commit = resolve_commit(d.code_root(root), a.commit)
    problem = deployment_problem(root, p, a.target, commit)
    if a.po_said is not None:
        if not a.po_said.strip() or not (a.question or '').strip():
            raise LoopError('Pass --po-said with the PO\'s words and --question with what they were asked')
        record_deployment(root, p, a.target, commit, a.ref, a.by, a.rollback, 'po', a.po_said.strip(), a.question.strip(), problem)
        return f'{a.target} recorded on the PO\'s word for this deployment only; the autonomy level does not change.' + (f' Reported as unverified: {problem}.' if problem else '')
    if problem:
        raise LoopError(f'{problem}. A PO green light for this deployment goes through --po-said and --question.')
    record_deployment(root, p, a.target, commit, a.ref, a.by, a.rollback, 'level')
    return f'{a.target} recorded: {commit[:12]}.'


def deployment_notes(root, p, items):
    """What is really online, and what the PO should know about it, in French."""
    lines, alerts = [], []
    repo = d.code_root(root)
    label = {'preprod': 'Préproduction', 'production': 'Production'}
    last = next((c['candidate'] for c in reversed(load_cycles(root)['cycles']) if c.get('integration') and c.get('candidate')), None)
    for target, dep in (p.get('deployments') or {}).items():
        name = label.get(target, target)
        if dep.get('problem'):
            origin = 'sans audit ni beta-test couvrant ce code' if not dep.get('candidate') else 'alors que les contrôles de la boucle ne le couvraient pas'
            alerts.append(f'{name} : déployé sur votre feu vert, sans la couverture habituelle ; à vérifier')
        else:
            origin = 'vérifié par un audit et un beta-test'
        word = f', sur votre feu vert : « {dep["quote"]} »' if dep.get('quote') else ''
        lines.append(f'{name} : {dep["commit"][:12]}, le {dep["date"]}, {dep["ref"]}, {origin}{word}')
        newer = [i['id'] for i in items if was_severe(i) and i['status'] != 'rejected'
                 and re.fullmatch(r'B-\d+', i['id']) and int(i['id'][2:]) >= dep.get('backlog_next', 10 ** 9)]
        if newer:
            alerts.append(f'{name} : défaut(s) grave(s) trouvé(s) depuis ce déploiement ({summarize(newer)}), à corriger ou redéployer')
        if last and not is_ancestor(repo, last, dep['commit']):
            alerts.append(f'{name} : le dernier cycle intégré ({last[:12]}) n\'y est pas déployé')
    return lines, alerts


# ---------- What waits for the PO ----------

def po_add(p, text):
    if not (text or '').strip():
        raise LoopError('Describe what waits for the PO')
    todo = p.setdefault('po_todo', [])
    number = max([int(t['id'][3:]) for t in todo], default=0) + 1
    todo.append({'id': f'PO-{number}', 'text': ' '.join(text.split()), 'date': date.today().isoformat()})
    return f'PO-{number} added.'


def po_done(p, ident):
    todo = p.get('po_todo') or []
    if not any(t['id'] == ident for t in todo):
        raise LoopError(f'Unknown item: {ident}')
    p['po_todo'] = [t for t in todo if t['id'] != ident]
    return f'{ident} removed.'


# ---------- PO agent: decisions taken for the PO, inside the vision ----------

def po_find(ledger, ident):
    entry = next((e for e in ledger['entries'] if e['id'] == ident), None)
    if not entry:
        raise LoopError(f'Unknown product decision: {ident}')
    return entry


def po_ask(root, p, by, text, work=None, options=None):
    """Any agent files a product question instead of guessing or waiting for the PO."""
    if not (by or '').strip() or not (text or '').strip():
        raise LoopError('Pass --by and --text with the question, written so that it can be answered without the conversation')
    ledger = load_po(root)
    ident = f'PD-{ledger["next"]:03d}'
    ledger['next'] += 1
    ledger['entries'].append({'id': ident, 'status': 'open', 'question': ' '.join(text.split()), 'options': ' '.join((options or '').split()),
                              'work': work, 'asked_by': by.strip(), 'asked_on': date.today().isoformat(), 'cycle': p['loop']['cycle']})
    write_json(root / 'po.json', ledger)
    return ident, ledger


def po_decide(root, p, a):
    """The PO agent answers in the PO's place: the vision is its only authority, and every answer cites it."""
    by = require_actor(a.by)
    for field in ('choice', 'why', 'basis'):
        if not (getattr(a, field) or '').strip():
            raise LoopError('A decision needs --choice, --why and --basis: the id or section of Vision.md it rests on. No basis, no decision.')
    if a.kind not in PD_CLASSES:
        raise LoopError(f'--class is one of: {", ".join(PD_CLASSES)}')
    l = p['loop']
    if by.casefold() in (name.casefold() for name in l['actors'].get('implementers', [])):
        raise LoopError(f'{by} built this candidate: an implementer does not settle product questions about its own work. Another session decides.')
    if a.irreversible and a.kind == 'vision-silent':
        raise LoopError('A choice the vision does not cover and that cannot be undone belongs to the PO: use po escalate, and continue independent work.')
    verdict = assess_role(root, p, 'po-agent', a.model, l.get('risk') or 'normal', strict=False)
    if verdict['problem']:
        raise LoopError(verdict['problem'])
    if a.kind == 'vision-silent' and verdict['under']:
        raise LoopError(f'{verdict["model"]} is tier {verdict["tier"]}: a decision the vision does not cover needs tier {verdict["need"]} or better. '
                        'Leave the question open for a stronger model, or use po escalate.')
    if a.id == 'new':
        ident, ledger = po_ask(root, p, by, a.text, a.work, None)
    else:
        ident, ledger = a.id, load_po(root)
    entry = po_find(ledger, ident)
    if entry['status'] not in {'open', 'decided'}:
        raise LoopError(f'{ident} is {entry["status"]}: it is no longer the PO agent\'s to decide')
    entry.update(status='decided', choice=' '.join(a.choice.split()), why=' '.join(a.why.split()), basis=' '.join(a.basis.split()),
                 kind=a.kind, reversible=not a.irreversible, by=by, model=verdict['model'], tier=verdict['tier'],
                 decided_on=date.today().isoformat(), decided_cycle=l['cycle'])
    write_json(root / 'po.json', ledger)
    join_crew(root, p, 'po-agent', by, a.model, getattr(a, 'harness', ''), verdict=verdict)
    note = ' The vision did not cover it: it is shown to the PO as an assumption, and must enter Vision.md at the reflect step.' if a.kind == 'vision-silent' else ''
    return f'{ident} decided.{note}' + (f' {verdict["warning"]}' if verdict['warning'] else '')


def po_escalate(root, p, ident, by, text):
    """What only the PO can settle: asked once, in French, without blocking independent work."""
    if not (text or '').strip():
        raise LoopError('Pass --text in French: one clear question for the PO, with your recommendation')
    ledger = load_po(root)
    entry = po_find(ledger, ident)
    if entry['status'] != 'open':
        raise LoopError(f'{ident} is {entry["status"]}: only an open question can be escalated')
    message = po_add(p, f'{ident} : {text}')
    entry.update(status='escalated', escalated_by=require_actor(by), escalated_on=date.today().isoformat(), todo=message.split()[0])
    write_json(root / 'po.json', ledger)
    return f'{ident} escalated to the PO as {entry["todo"]}; it blocks only what depends on it.'


def po_ruling(root, p, ident, action, quote):
    """The PO's own words confirm or overturn what the PO agent decided."""
    if not (quote or '').strip():
        raise LoopError('Pass --quote with the PO\'s exact words, from the conversation or Retours-PO.md')
    ledger = load_po(root)
    entry = po_find(ledger, ident)
    if action == 'overrule':
        if entry['status'] not in {'decided', 'escalated', 'open'}:
            raise LoopError(f'{ident} is already {entry["status"]}')
        entry.update(status='overruled', po_quote=quote.strip(), ruled_on=date.today().isoformat())
        message = f'{ident} overruled by the PO. Turn their words into a backlog item with origin PO, and correct Vision.md if it misled.'
    elif action == 'answer':
        if entry['status'] != 'escalated':
            raise LoopError(f'{ident} is {entry["status"]}: only an escalated question takes the PO\'s answer')
        entry.update(status='decided', choice=quote.strip(), why='Réponse du PO', basis='PO', kind='in-vision', reversible=True,
                     by='PO', model='PO', tier='PO', decided_on=date.today().isoformat(), decided_cycle=p['loop']['cycle'], po_quote=quote.strip())
        p['po_todo'] = [t for t in p.get('po_todo') or [] if t['id'] != entry.get('todo')]
        message = f'{ident} answered by the PO.'
    else:
        if entry['status'] != 'decided':
            raise LoopError(f'{ident} is {entry["status"]}: only a decided question can be confirmed')
        entry.update(confirmed=quote.strip(), ruled_on=date.today().isoformat())
        message = f'{ident} confirmed by the PO.'
    write_json(root / 'po.json', ledger)
    return message


def po_decisions(root, status=None, limit=30):
    entries = [e for e in load_po(root)['entries'] if not status or e['status'] == status]
    lines = [f"{e['id']} | {e['status']} | {e.get('kind', '-')} | {e['question']}" + (f" => {e['choice']} [{e['basis']}]" if e.get('choice') else '')
             for e in entries[-limit:]]
    return f'{len(entries)} product decision(s).' + ('\n' + '\n'.join(lines) if lines else '')


def po_mandate(root, p, entries, a):
    """The intention of the cycle, by the PO agent: what it brings to the vision, and which promises the tester must judge."""
    l = p['loop']
    by = require_actor(a.by)
    if l['state'] != 'running' or l['step'] != 'plan':
        raise LoopError('The mandate is stated during the plan step of a running loop, after backlog plan')
    if not (a.text or '').strip():
        raise LoopError('Pass --text in French: what this cycle brings to the person described in Vision.md, and why now')
    ids = project_ids(root)
    targets = list(dict.fromkeys(a.targets or []))
    unknown = [t for t in targets if t not in ids]
    if unknown:
        raise LoopError(f'Unknown vision ids: {", ".join(unknown)}. Vision.md defines: {", ".join(ids) or "none"}')
    if ids and not targets:
        raise LoopError(f'Name the promises this cycle advances or may break: --targets among {", ".join(ids)}. The beta tester must judge each of them.')
    risk = cycle_risk(entries, planned_now(load_backlog(root)['items'], l['cycle']))
    verdict = join_crew(root, p, 'po-agent', by, a.model, getattr(a, 'harness', ''), risk)
    l['mandate'] = {'by': by, 'model': verdict['model'], 'tier': verdict['tier'], 'text': ' '.join(a.text.split()), 'targets': targets,
                    'risk': risk, 'date': date.today().isoformat()}
    return f'Mandate recorded for cycle {l["cycle"]} at {risk} risk; targets: {", ".join(targets) or "none, Vision.md has no numbered promise"}.' + (
        f' {verdict["warning"]}' if verdict['warning'] else '')


# ---------- Local gates ----------

def remove_tree(path):
    """Remove a checkout, including read-only files and package-store paths too long for Windows."""
    def force(function, target, _):
        try:
            os.chmod(target, stat.S_IWRITE)
            function(target)
        except OSError:
            pass
    target = str(Path(path).resolve())
    if os.name == 'nt' and not target.startswith('\\\\?\\'):
        target = '\\\\?\\' + target
    handler = 'onexc' if sys.version_info >= (3, 12) else 'onerror'
    try:
        shutil.rmtree(target, **{handler: force})
    except OSError:
        pass


def stop_tree(process):
    if os.name == 'nt':
        subprocess.run(['taskkill', '/T', '/F', '/PID', str(process.pid)], capture_output=True)
    else:
        os.killpg(process.pid, signal.SIGKILL)
    process.wait()


def run_step(step, work, logs):
    name, command = step['name'], step['command']
    cwd = (work / step.get('cwd', '.')).resolve()
    if not cwd.is_relative_to(work.resolve()) or not cwd.is_dir():
        raise LoopError(f'gates.json: {name} has an invalid cwd')
    log = logs / (re.sub(r'[^\w.-]+', '-', name) + '.log')
    began = time.monotonic()
    env = dict(os.environ, CI='true', METHOD_GATE='1')
    with log.open('wb') as stream:
        process = subprocess.Popen(command, shell=True, cwd=cwd, stdout=stream, stderr=subprocess.STDOUT, env=env,
                                   stdin=subprocess.DEVNULL, start_new_session=os.name != 'nt')
        try:
            code = process.wait(timeout=int(step.get('timeout_s', 3600)))
        except subprocess.TimeoutExpired:
            stop_tree(process)
            code = 124
    return {'name': name, 'command': command, 'exit_code': code, 'duration_s': round(time.monotonic() - began, 1),
            'log_sha256': hashlib.sha256(log.read_bytes()).hexdigest(), 'log_bytes': log.stat().st_size}


def gate_file(root, commit):
    return root / 'evidence' / 'gates' / f'{commit[:12]}.json'


def checked_gates(root):
    gates = load_gates(root)
    if not gates.get('checks'):
        raise LoopError('gates.json declares no check')
    if gates.get('checkout', 'clean') not in {'clean', 'in-place'}:
        raise LoopError('gates.json: checkout must be clean or in-place')
    for step in [*gates.get('setup', []), *gates['checks']]:
        if not isinstance(step, dict) or not step.get('name') or not step.get('command'):
            raise LoopError('gates.json: every step is an object with a name and a command')
        if step.get('kind') and step['kind'] not in CHECK_KINDS:
            raise LoopError(f'gates.json: {step["name"]} has an unknown kind; kinds: {", ".join(CHECK_KINDS)}')
        if not all(isinstance(i, str) and ID_TOKEN.fullmatch(i) for i in step.get('covers', [])):
            raise LoopError(f'gates.json: {step["name"]}: covers lists vision ids such as P1')
    policy = gates.get('policy') or {}
    if not isinstance(policy, dict) or any(r not in RISKS or not set(kinds) <= set(CHECK_KINDS) for r, kinds in policy.items()):
        raise LoopError(f'gates.json: policy maps {", ".join(RISKS)} to lists of check kinds')
    return gates


TEST_PATH = re.compile(r'(^|/)(tests?|__tests__|specs?|e2e|journeys)/|(^|/)test_[^/]+\.py$|[._-](test|spec)\.[A-Za-z]+$'
                       r'|_test\.(py|go|rs|rb|php)$|Tests?\.(java|kt|cs|swift)$')
SKIP_MARK = re.compile(r'\.skip\(|\b(?:xit|xdescribe|xtest)\(|\.only\(|\.todo\(|pytest\.mark\.(?:skip|xfail)|unittest\.skip|pytest\.skip\('
                       r'|@Ignore\b|@Disabled\b|\bt\.Skip\(|#\[ignore\]')
ASSERTION = re.compile(r'\bassert|\bexpect\(|\.should\b|\bverify\(|\bEXPECT_|\bASSERT_')


def integrity_base(root):
    """The last integrated candidate: what the tests looked like when a cycle was last accepted."""
    return next((c['candidate'] for c in reversed(load_cycles(root)['cycles']) if c.get('integration') and c.get('candidate')), None)


def test_integrity(repo, base, commit):
    """Deterministic signs that tests were weakened between two commits. Signs, not verdicts: the auditor explains each one."""
    def mine(path):
        return not path.startswith('.method/') and TEST_PATH.search(path)
    status = git(repo, 'diff', '--name-status', '--no-renames', '--relative', base, commit, '--')
    deleted = sorted(line.split('\t', 1)[1] for line in status.splitlines() if line.startswith('D\t') and mine(line.split('\t', 1)[1]))
    skips, delta, current = set(), {}, None
    for line in git(repo, 'diff', '-U0', '--no-renames', '--relative', base, commit, '--').splitlines():
        if line.startswith('+++ '):
            current = line[6:] if line.startswith('+++ b/') and mine(line[6:]) else None
        elif line.startswith('--- ') or not current:
            continue
        elif line[:1] in '+-':
            if line[0] == '+' and SKIP_MARK.search(line):
                skips.add(current)
            if ASSERTION.search(line):
                delta[current] = delta.get(current, 0) + (1 if line[0] == '+' else -1)
    fewer = sorted(path for path, count in delta.items() if count < 0)
    return {'base': base, 'deleted_tests': deleted, 'skips_added': sorted(skips), 'assertions_removed': fewer,
            'flags': len(deleted) + len(skips) + len(fewer)}


def gate_baseline(gates):
    return {'checkout': gates.get('checkout', 'clean'), 'setup': gates.get('setup', []), 'checks': gates['checks']}


def gates_weakened(baseline, gates):
    if not baseline:
        return []
    current = gate_baseline(gates)
    problems = [] if current['checkout'] == baseline['checkout'] else ['checkout']
    if current['setup'] != baseline['setup']:
        problems.append('setup')
    agreed = current['checks'][:len(baseline['checks'])]
    return problems + [step['name'] for step, now in zip(baseline['checks'], agreed + [None] * len(baseline['checks'])) if step != now]


def gates_digest(gates):
    return hashlib.sha256(json.dumps(gates, sort_keys=True).encode()).hexdigest()


def gate_run(root, ref, by, force, lock):
    """Local CI: run declared checks on a clean checkout. Long-running, so it holds no lock until it writes."""
    repo = d.code_root(root)
    if not is_repo(repo):
        raise LoopError('gate run needs a Git repository')
    if not by.strip():
        raise LoopError('Name the agent running the gate')
    gates = checked_gates(root)
    mode = gates.get('checkout', 'clean')
    commit = resolve_commit(repo, ref)
    config = gates_digest(gates)
    target = gate_file(root, commit)
    earlier = read_json(target, None)
    if earlier and not force and earlier['result'] == 'pass' and earlier['config_sha256'] == config:
        return dict(earlier, reused=True)
    logs = target.parent / 'logs' / commit[:12]
    logs.mkdir(parents=True, exist_ok=True)
    holder = None
    results = []
    leftover = None
    try:
        if mode == 'clean':
            holder = Path(tempfile.mkdtemp(prefix='method-gate-'))
            checkout = holder / 'checkout'
            git(repo, 'worktree', 'add', '--detach', str(checkout), commit)
            work = checkout / git(repo, 'rev-parse', '--show-prefix')
        else:
            if git(repo, 'rev-parse', 'HEAD') != commit:
                raise LoopError('An in-place gate only runs on the current HEAD')
            assert_no_drift(root, commit)
            work = repo
        # A run that crashes must not leave an earlier pass standing.
        target.unlink(missing_ok=True)
        for step in gates.get('setup', []):
            results.append(run_step(step, work, logs))
            if results[-1]['exit_code']:
                break
        else:
            results.extend(run_step(step, work, logs) for step in gates['checks'])
    finally:
        if holder:
            git(repo, 'worktree', 'remove', '--force', str(checkout), check=False)
            remove_tree(holder)
            git(repo, 'worktree', 'prune', check=False)
            leftover = str(holder) if holder.exists() else None
    base = integrity_base(root)
    integrity = test_integrity(repo, base, commit) if base and is_ancestor(repo, base, commit) else {'base': None, 'flags': 0}
    outcome = {'schema_version': 2, 'commit': commit, 'date': date.today().isoformat(), 'by': by, 'checkout': mode,
               'platform': platform.platform(), 'config_sha256': config,
               'result': 'pass' if all(r['exit_code'] == 0 for r in results) else 'fail', 'steps': results, 'integrity': integrity}
    if leftover:
        outcome['cleanup_warning'] = f'Could not remove the checkout, a process may hold it open: {leftover}'
    # Another command may hold the lock briefly; a finished gate must not lose its result.
    for attempt in range(60):
        try:
            with lock():
                write_json(target, outcome)
            return outcome
        except RuntimeError:
            if attempt == 59:
                raise
            time.sleep(1)


# ---------- Loop ----------

def require_actor(by):
    if not (by or '').strip():
        raise LoopError('Pass --by with the name of the agent or session')
    return by.strip()


def assert_independent(l, role, by):
    for other in ('implementers', 'auditors'):
        if other != role and by.casefold() in (name.casefold() for name in l['actors'].get(other, [])):
            raise LoopError(f'{by} is among the {other} of this cycle; an agent does not judge its own work')


def add_actor(l, role, by):
    names = l['actors'].setdefault(role, [])
    if by not in names:
        names.append(by)


def same_candidate(value, commit):
    return bool(value) and d.real(value) and len(value) >= 7 and commit.startswith(value)


def verdict_record(entries, ident, kind, l):
    record = next((e for e in entries if e['id'] == ident), None)
    if not record or record['kind'] != kind:
        raise LoopError(f'--report must name a {kind} record')
    if record['status'] in {'draft', 'archived'}:
        raise LoopError(f'{ident}: a {record["status"]} report is not a verdict')
    if record.get('has_placeholder'):
        raise LoopError(f'{ident}: TO_CONFIGURE fields remain')
    if not same_candidate(record.get('candidate'), l['candidate']):
        raise LoopError(f'{ident}: data-candidate does not match the candidate under test')
    return record


def assert_report_unused(root, ident):
    for cycle in load_cycles(root)['cycles']:
        if ident in (cycle.get('reports') or {}).values():
            raise LoopError(f'{ident} already served cycle {cycle["cycle"]}: each cycle writes its own report, after really testing')


def assert_really_fixed(root, items, cycle, candidate):
    unfixed = [i['id'] for i in planned_now(items, cycle)
               if i.get('fixed_after') and not ref_drift(d.code_root(root), i['fixed_after'], candidate)]
    if unfixed:
        raise LoopError(f'{", ".join(unfixed)}: this candidate changes no code since the defect was found, so it is not corrected')


def planned_now(items, cycle):
    return [i for i in items if i['status'] == 'planned' and i['planned_cycle'] == cycle]


def work_status(entries, items):
    by_id = {e['id']: e for e in entries}
    return {i['work']: by_id[i['work']]['status'] if i['work'] in by_id else 'missing' for i in items}


def plan_gate(items, cycle):
    missing = [i['id'] for i in items if i['status'] == 'open' and (must_fix(i) or i['origin'] == 'PO')]
    if missing:
        raise LoopError(f'Plan PO requests and critical/high fixes first: {", ".join(missing)}. Blocked items need a reason.')
    planned = planned_now(items, cycle)
    waiting = any(i['status'] == 'open' and i['type'] != 'idea' for i in items)
    if not planned and (waiting or not roadmap_done(items)):
        raise LoopError('Nothing planned: run backlog plan, or register roadmap lots as backlog items of type roadmap')
    ideas = sum(EFFORT[i['effort']] for i in planned if i['type'] == 'idea')
    total = sum(EFFORT[i['effort']] for i in planned)
    available = any(i['status'] == 'open' and i['type'] != 'idea' for i in items) or total > ideas
    if available and total and ideas * 100 > IDEA_CAP_PERCENT * total:
        raise LoopError(f'New ideas take {ideas}/{total} effort points; the cap is {IDEA_CAP_PERCENT} % while other work remains')
    return planned


def finish_cycle(root, p, items, by, note, vision_unchanged):
    l = p['loop']
    if not (note or '').strip():
        raise LoopError('Pass --note with a one-line retrospective')
    if p['vision']['revision'] == l['reports'].get('vision_revision') and not vision_unchanged:
        raise LoopError('Feed the living vision first: update Vision.md and run vision record, or pass --vision-unchanged when this cycle taught nothing for it')
    cycle = l['cycle']
    ledger = load_po(root)['entries']
    waiting = [e['id'] for e in ledger if e['status'] == 'open']
    if waiting:
        raise LoopError(f'Product questions still open: {", ".join(waiting)}. The PO agent decides them (po decide) or hands them to the PO (po escalate) before the cycle closes.')
    silent = [e['id'] for e in ledger if e['status'] == 'decided' and e.get('kind') == 'vision-silent' and e.get('decided_cycle') == cycle]
    if silent and p['vision']['revision'] == l['reports'].get('vision_revision'):
        raise LoopError(f'{", ".join(silent)} decided what Vision.md did not cover. Write those choices into its living part, marked "Hypothèse", then vision record: '
                        '--vision-unchanged does not apply to this cycle.')
    entries_found = [i for i in items if i['found_cycle'] == cycle]
    severe = sum(was_severe(i) for i in entries_found) + l['reports'].get('severe_fixed', 0)
    integrated = bool(l['integration'])
    l['clean_streak'] = l['clean_streak'] + 1 if integrated and not severe else 0
    l['failed_streak'] = 0 if integrated else l['failed_streak'] + 1
    done = 0
    backlog = load_backlog(root)
    unproven = [i['id'] for i in backlog['items'] if integrated and i['status'] == 'planned' and i['planned_cycle'] == cycle
                and i['type'] == 'bug' and was_severe(i) and not i.get('proof')]
    for item in backlog['items']:
        if integrated and item['status'] == 'planned' and item['planned_cycle'] == cycle:
            item.update(status='done')
            done += 1
        elif item['status'] == 'planned' and item['planned_cycle'] == cycle:
            item.update(status='open', planned_cycle=None)
            item.pop('fixed_after', None)
    write_json(root / 'backlog.json', backlog)
    history = load_cycles(root)
    if history['cycles'] and history['cycles'][-1]['cycle'] == cycle:
        done = done or history['cycles'].pop()['done_items']
    history['cycles'].append({
        'cycle': cycle, 'date': date.today().isoformat(), 'candidate': l['candidate'], 'vision_revision': p['vision']['revision'],
        'actors': {**l['actors'], 'orchestrator': by},
        'reports': {k: v for k, v in l['reports'].items() if k in {'audit', 'betatest', 'severe_fixed', 'vision_revision', 'last_candidate'}},
        'integration': l['integration'],
        'tester': l.get('tester'), 'found_severe': severe, 'escaped_to_betatest': sum(i['type'] in {'bug', 'ui'} and i['origin'].startswith('BT-') for i in entries_found),
        'ideas_added': sum(i['type'] == 'idea' for i in entries_found), 'done_items': done, 'note': ' '.join(note.split()),
        'risk': l.get('risk'), 'mandate': l.get('mandate'), 'crew': l.get('crew') or [], 'covers': l['reports'].get('covers') or {},
        'integrity': l['reports'].get('integrity'), 'times': l['reports'].get('times') or {}, 'tokens': l['reports'].get('tokens') or {},
        'fix_rounds': l['fix_rounds'], 'unproven_fixes': unproven,
        'po_decisions': sum(e.get('decided_cycle') == cycle and e.get('by') != 'PO' for e in ledger),
        'po_overruled': sum(e['status'] == 'overruled' and e.get('decided_cycle') == cycle for e in ledger)})
    write_json(root / 'cycles.json', history)
    items = backlog['items']
    holding = [i for i in items if i['status'] in {'open', 'planned', 'blocked'} and (must_fix(i) or i['origin'] == 'PO')]
    if roadmap_done(items) and l['clean_streak'] >= STABLE_CYCLES and not holding:
        recent = [c.get('tester') or {} for c in history['cycles'][-STABLE_CYCLES:]]
        if any(t.get('missing') or t.get('tier') not in {'S', 'A', 'B'} for t in recent):
            l.update(state='stopped', step=None, reason='objective-unverified')
            reset_cycle(l)
            return 'Stopped: stable, but the tester could not see the whole product or is not rated. The objective is not reported as reached.'
        seen = coverage(root)
        owed = [i for i in project_ids(root) if i[0] == 'R' and seen.get(i, {}).get('state') != 'held']
        # Work that can still bring an owed result keeps the loop going, up to its cap.
        workable = owed and any(i['status'] == 'open' and i['type'] != 'idea' for i in items)
        if owed and not workable:
            l.update(state='stopped', step=None, reason='results-open')
            reset_cycle(l)
            return f'Stopped: roadmap done and stable, but these results of the vision were never observed as held: {", ".join(owed)}. The objective is not reported as reached.'
        if not owed:
            l.update(state='done', step=None, reason='objective')
            reset_cycle(l)
            return 'Objective reached: roadmap done, stable, and every numbered result observed as held. Remaining ideas stay in the backlog.'
    if cycle - l['first_cycle'] + 1 >= l['max_cycles']:
        l.update(state='stopped', step=None, reason='cycle-cap')
        reset_cycle(l)
        return 'Stopped: cycle cap reached for this launch.'
    if l['failed_streak'] >= FAILED_CYCLE_LIMIT:
        l.update(state='paused', reason='no-progress', step='plan', cycle=cycle + 1)
        reset_cycle(l)
        return 'Paused: two cycles in a row without integration. Tell the PO once, then wait.'
    l.update(cycle=cycle + 1, step='plan')
    reset_cycle(l)
    return f'Cycle {cycle} closed. Cycle {cycle + 1}: plan.'


def reset_cycle(l):
    l.update(candidate=None, vision_frozen=None, actors={}, reports={}, integration=None, fix_rounds=0, tester=None,
             risk=None, crew=[], mandate=None)


def loop_start(root, p, max_cycles, ready_check, po_said=False):
    l = p['loop']
    if l['state'] == 'running':
        raise LoopError('The loop is already running')
    if l['state'] == 'paused':
        raise LoopError('The loop is paused: use loop resume')
    if l['state'] in {'stopped', 'done'} and not po_said:
        raise LoopError('Starting again is the PO\'s call; pass --po-said only when the PO asked for it')
    if not p['autonomy'].get('chosen_by'):
        raise LoopError('Ask the PO to choose the autonomy level first; default answer: autonomy set branch')
    if root.name != '.method':
        raise LoopError('The loop runs on a kit installed as .method in the project, not on the standalone kit')
    if not is_repo(d.code_root(root)):
        raise LoopError('The loop needs a Git repository')
    problem = vision_problem(root, p)
    if problem:
        raise LoopError(problem)
    checked_gates(root)
    if not load_testers(root)['required_means']:
        raise LoopError('Declare what a beta test needs for this product first: tester require MEANS')
    ready_check()
    if not 1 <= max_cycles <= 100:
        raise LoopError('--max-cycles must be between 1 and 100')
    backlog = load_backlog(root)
    for item in backlog['items']:
        if item['status'] == 'planned':
            item.update(status='open', planned_cycle=None)
    write_json(root / 'backlog.json', backlog)
    cycle = l['cycle'] + 1
    l.update(state='running', step='plan', cycle=cycle, first_cycle=cycle, max_cycles=max_cycles, clean_streak=0,
             failed_streak=0, reason=None, resume_on=None)
    reset_cycle(l)
    return f'Loop running: cycle {cycle}, up to {max_cycles} cycle(s) in this launch.'


def loop_pause(p, reason, until):
    l = p['loop']
    if l['state'] != 'running':
        raise LoopError('Only a running loop can pause')
    if not (reason or '').strip():
        raise LoopError('A pause needs a reason')
    if until:
        until = d.iso(until, '--until').isoformat()
    l.update(state='paused', reason=reason.strip(), resume_on=until)
    return 'Loop paused at ' + str(l['step']) + (f' until {until}.' if until else '.')


def loop_resume(p, po_said=False):
    l = p['loop']
    if l['state'] != 'paused':
        raise LoopError('Only a paused loop can resume')
    if l['reason'] == 'no-progress' and not po_said:
        raise LoopError('This pause waits for the PO; pass --po-said only when the PO asked to resume')
    l.update(state='running', reason=None, resume_on=None, failed_streak=0)
    return f'Loop running: cycle {l["cycle"]}, step {l["step"]}.'


def loop_stop(p, reason):
    if not (reason or '').strip():
        raise LoopError('A stop needs a reason')
    p['loop'].update(state='stopped', step=None, reason=reason.strip())
    reset_cycle(p['loop'])
    return 'Loop stopped.'


def loop_advance(root, p, entries, a):
    """Apply the mechanical gates of the current step; judgment stays with the agents and their records."""
    l = p['loop']
    if l['state'] != 'running':
        raise LoopError(f'The loop is {l["state"]}')
    if inbox_pending(root):
        raise LoopError(f'{INBOX} has unread PO feedback: it comes first. Turn it into backlog items, then empty it.')
    by = require_actor(a.by)
    step = l['step']
    if a.fix or a.carry:
        return leave_step(root, l, step, a)
    if step == 'plan' or step == 'reflect':
        problem = vision_problem(root, p)
        if problem:
            raise LoopError(problem)
    else:
        assert_vision_frozen(root, l)
    items = load_backlog(root)['items']
    harness = getattr(a, 'harness', '') or ''
    model = getattr(a, 'model', None)
    if (getattr(a, 'tokens', None) or 0) < 0:
        raise LoopError('--tokens is the usage this role reports for the step, a positive number')
    notes = l['reports']

    def leave(role):
        notes.setdefault('times', {})[step] = now()
        if getattr(a, 'tokens', None):
            notes.setdefault('tokens', {})[role] = notes.get('tokens', {}).get(role, 0) + a.tokens

    if step == 'plan':
        planned = plan_gate(items, l['cycle'])
        unready = {w: s for w, s in work_status(entries, planned).items() if s not in {'ready', 'active', 'review', 'accepted'}}
        if unready:
            raise LoopError(f'Frame these lots before building: {unready}')
        risk = cycle_risk(entries, planned)
        gates = checked_gates(root)
        gaps = policy_gaps(gates, risk)
        if gaps:
            raise LoopError(f'gates.json promises these kinds of check at {risk} risk and declares none: {", ".join(gaps)}. '
                            'Add the checks, lower the risk of the cycle, or change the policy with a recorded decision.')
        mandate = l.get('mandate')
        if not mandate:
            raise LoopError('The PO agent states the intention of the cycle first: po mandate --by NAME --model MODEL --text "en français" --targets IDS')
        if mandate.get('risk') != risk:
            raise LoopError(f'The lots changed since the mandate: the cycle is now at {risk} risk. State the mandate again.')
        if not a.tester_model or not (a.tester_env or '').strip():
            raise LoopError('Name the future beta tester: --tester-model MODEL --tester-env "tool, local or cloud" --tester-means MEANS')
        l['risk'] = risk
        verdict = join_crew(root, p, 'orchestrator', by, model, harness, risk)
        l['tester'] = dict(assess_tester(root, p, a.tester_model, a.tester_means or [], risk), env=a.tester_env.strip(), limits=(a.tester_limits or '').strip())
        l.update(step='build', vision_frozen=text_sha(read_vision(root)))
        notes['vision_revision'] = p['vision']['revision']
        notes['gates'] = gate_baseline(gates)
        notes.setdefault('times', {})['start'] = notes.get('times', {}).get('start') or now()
        leave('orchestrator')
        extra = '' if planned else ' Stabilization cycle: nothing to build; pass the current commit as candidate.'
        for warning in (verdict['warning'], l['tester']['warning']):
            if warning:
                extra += ' ' + warning
        return f'Vision frozen for cycle {l["cycle"]}, {risk} risk. Step: build.{extra}'
    if step == 'build':
        if not a.candidate:
            raise LoopError('Pass --candidate with the commit to verify')
        unready = {w: s for w, s in work_status(entries, planned_now(items, l['cycle'])).items() if s not in {'review', 'accepted'}}
        if unready:
            raise LoopError(f'Lots not ready for audit: {unready}')
        candidate = resolve_commit(d.code_root(root), a.candidate)
        assert_really_fixed(root, items, l['cycle'], candidate)
        join_crew(root, p, 'implementer', by, model, harness)
        leave('implementer')
        add_actor(l, 'implementers', by)
        l['reports']['candidate_seen'] = True
        l.update(candidate=candidate, step='audit')
        return f'Candidate {l["candidate"][:12]}. Step: audit.'
    if step == 'audit':
        assert_independent(l, 'auditors', by)
        if not a.report:
            raise LoopError('Pass --report with the audit record')
        assert_report_unused(root, a.report)
        if a.candidate:
            l['candidate'] = resolve_commit(d.code_root(root), a.candidate)
            assert_really_fixed(root, items, l['cycle'], l['candidate'])
        gate = read_json(gate_file(root, l['candidate']), None)
        if not gate or gate['commit'] != l['candidate'] or gate['result'] != 'pass' or gate['config_sha256'] != gates_digest(checked_gates(root)):
            raise LoopError(f'No passing gate under the current gates.json for {l["candidate"][:12]}: run gate run --commit {l["candidate"][:12]}')
        if gate.get('by', '').casefold() in (name.casefold() for name in l['actors'].get('implementers', [])):
            raise LoopError(f'{gate.get("by")} built this candidate and ran its gate: the auditor runs it again with gate run --force')
        weakened = gates_weakened(l['reports'].get('gates'), checked_gates(root))
        if weakened:
            raise LoopError(f'Checks removed or changed during this cycle: {", ".join(weakened)}. Restore them; adding checks is fine, and any other change waits for the plan step with a recorded decision.')
        assert_no_drift(root, l['candidate'])
        record = verdict_record(entries, a.report, 'audit', l)
        if record.get('verdict') != 'pass':
            raise LoopError(f'{a.report}: verdict is not pass; use --fix or --carry')
        if a.severe_fixed is None or a.severe_fixed < 0:
            raise LoopError('Pass --severe-fixed N: the critical or high defects you fixed during this audit, 0 if none')
        integrity = gate.get('integrity') or {}
        if integrity.get('flags') and not (getattr(a, 'tests_reviewed', None) or '').strip():
            signs = [f'{label}: {", ".join(integrity[key][:4])}' for key, label in (('deleted_tests', 'test files deleted'),
                     ('skips_added', 'skip or only markers added'), ('assertions_removed', 'fewer assertions')) if integrity.get(key)]
            raise LoopError(f'The gate saw signs that tests were weakened since the last integrated cycle ({"; ".join(signs)}). '
                            'Check each one, restore what should not have gone, then pass --tests-reviewed "why the rest is legitimate".')
        join_crew(root, p, 'auditor', by, model, harness)
        leave('auditor')
        if integrity.get('flags'):
            notes['integrity'] = {'flags': integrity['flags'], 'reviewed': ' '.join(a.tests_reviewed.split())}
        add_actor(l, 'auditors', by)
        l['reports']['audit'] = a.report
        l['reports']['severe_fixed'] = l['reports'].get('severe_fixed', 0) + a.severe_fixed
        l['step'] = 'betatest'
        return 'Audit passed. Step: betatest.'
    if step == 'betatest':
        assert_independent(l, 'testers', by)
        if not a.report:
            raise LoopError('Pass --report with the betatest record')
        assert_report_unused(root, a.report)
        # The tester may change during the cycle; the verdict counts only for what really tested.
        tester = l.get('tester') or {}
        judge = a.tester_model or model
        means = a.tester_means if a.tester_means is not None else tester.get('means', [])
        if not judge:
            raise LoopError('Pass --model with the model that really tested, and --tester-means if they differ from the plan')
        l['tester'] = dict(assess_tester(root, p, judge, means, l.get('risk') or 'normal'), env=(a.tester_env or tester.get('env', '')).strip(),
                           limits=(a.tester_limits or tester.get('limits', '')).strip())
        assert_no_drift(root, l['candidate'])
        record = verdict_record(entries, a.report, 'betatest', l)
        if record.get('vision_sha') != l['vision_frozen']:
            raise LoopError(f'{a.report}: data-vision-sha must be the digest frozen for this cycle: {l["vision_frozen"]}')
        if record.get('verdict') != 'pass':
            raise LoopError(f'{a.report}: verdict is not pass; use --fix or --carry')
        covers = parse_covers(record.get('covers'))
        ids = project_ids(root)
        if ids:
            targets = (l.get('mandate') or {}).get('targets', [])
            unknown = sorted(set(covers) - set(ids))
            if unknown:
                raise LoopError(f'{a.report}: data-covers names ids Vision.md does not define: {", ".join(unknown)}')
            unjudged = [t for t in targets if t not in covers]
            if unjudged or not covers:
                raise LoopError(f'{a.report}: judge every promise the mandate targets in data-covers, as ID:state. Missing: {", ".join(unjudged) or "all"}')
            broken = [f'{t} ({covers[t]})' for t in targets if covers[t] in {'failed', 'unseen'}]
            if broken:
                raise LoopError(f'{a.report}: a targeted promise that is not held or was not observed cannot pass: {", ".join(broken)}. Use --fix or --carry.')
        severe = [i['id'] for i in items if i['status'] == 'open' and must_fix(i)]
        if severe:
            raise LoopError(f'Open critical/high items: {", ".join(severe)}. Use --fix, correct them and link them with backlog fix, or use --carry')
        assert_lots_closed(root, entries, planned_now(items, l['cycle']), l['candidate'])
        join_crew(root, p, 'beta-tester', by, judge, harness, verdict=l['tester'])
        leave('beta-tester')
        notes['covers'] = covers
        add_actor(l, 'testers', by)
        l['reports']['betatest'] = a.report
        l['step'] = 'integrate'
        return 'Beta-test passed. Step: integrate.'
    if step == 'integrate':
        level = p['autonomy']['level']
        if a.action not in ACTIONS:
            raise LoopError(f'Pass --action, one of: {", ".join(allowed_actions(level))}')
        if a.action not in allowed_actions(level):
            raise LoopError(f'{a.action} exceeds the autonomy level {level}. Prepare it and report it; do not execute it.')
        held = [i['id'] for i in items if i['status'] in {'open', 'blocked'} and must_fix(i)]
        if held and ACTIONS[a.action] > 0:
            raise LoopError(f'Open or blocked critical/high items hold merge and deployment: {", ".join(held)}. Stay on the working branch.')
        if not (a.ref or '').strip():
            raise LoopError('Pass --ref with the branch, commit or deployment observed')
        assert_integrated(root, a.action, a.ref.strip(), l['candidate'])
        if a.action.startswith('deploy-'):
            problem = tester_problem(root, p, l.get('tester') or {})
            if problem:
                raise LoopError(f'Cannot deploy on this verdict: {problem}. Stop and tell the PO once.')
            record_deployment(root, p, a.action[len('deploy-'):], l['candidate'], a.ref, by, a.rollback, 'level')
        join_crew(root, p, 'orchestrator', by, model, harness, strict=False)
        leave('orchestrator')
        l['integration'] = {'action': a.action, 'ref': a.ref.strip()}
        l['step'] = 'reflect'
        return 'Integration recorded. Step: reflect.'
    join_crew(root, p, 'orchestrator', by, model, harness, strict=False)
    leave('orchestrator')
    return finish_cycle(root, p, items, by, a.note, a.vision_unchanged)


def assert_lots_closed(root, entries, planned, candidate):
    by_id = {e['id']: e for e in entries}
    for work in {i['work'] for i in planned}:
        e = by_id.get(work)
        if not e or e['status'] not in d.CLOSED:
            raise LoopError(f'Close accepted lots with evidence first: {work}')
        if not same_candidate(e.get('candidate'), candidate):
            raise LoopError(f'{work} was closed on another commit: close it again with --candidate {candidate[:12]}')
        if d.binding(root, e, entries)[0] != e.get('evidence_digest'):
            raise LoopError(f'{work}: evidence is stale; verify again, then close it')
        for proof in e.get('evidence', []):
            if candidate[:7] not in ' '.join((proof.get('ref', ''), proof.get('check', ''), proof.get('text', ''))):
                raise LoopError(f'{work}/{proof["for"]}: this evidence does not name the candidate. Verify on {candidate[:12]} and write that commit in the evidence.')


def assert_integrated(root, action, ref, candidate):
    """A local ref must really carry the candidate; a deployment target can only be stated."""
    if action != 'merge-main':
        assert_no_drift(root, candidate)
    if action not in {'commit-local', 'push-branch', 'merge-main'}:
        return
    repo = d.code_root(root)
    commit = git(repo, 'rev-parse', '--verify', '--quiet', f'{ref}^{{commit}}', check=False)
    if not commit:
        raise LoopError(f'{ref} is not a local branch or commit: pass the branch you pushed or merged into')
    if not is_ancestor(repo, candidate, commit):
        raise LoopError(f'{ref} does not contain the candidate {candidate[:12]}')
    if action == 'push-branch' and not git(repo, 'for-each-ref', '--contains', candidate, 'refs/remotes', check=False):
        raise LoopError('No remote branch contains the candidate: push it, or use commit-local when the project has no remote')
    moved = ref_drift(repo, candidate, commit)
    if action == 'merge-main':
        assert_merged(repo, ref, candidate, commit, moved)
    elif moved:
        raise LoopError(f'{ref} has unverified code beyond the candidate: {", ".join(moved[:5])}')


def assert_merged(repo, ref, candidate, commit, moved):
    """What a merge takes from the work is the candidate; its first parent is the main branch's own history."""
    parents = git(repo, 'rev-list', '--parents', '-n', '1', commit).split()[1:]
    if not moved:
        if len(parents) < 2 and not git(repo, 'for-each-ref', f'refs/heads/{ref}', f'refs/remotes/{ref}'):
            raise LoopError(f'{ref} is a plain commit: pass the main branch you merged into')
        return
    work = parents[1] if len(parents) == 2 else None
    if not work or not is_ancestor(repo, candidate, work) or ref_drift(repo, candidate, work):
        raise LoopError(f'{ref} has unverified code beyond the candidate: {", ".join(moved[:5])}')
    # Exit status 1 means conflicts; the first line of output is still the automatic result.
    automatic = git(repo, 'merge-tree', '--write-tree', parents[0], work, check=False).split()
    if not automatic:
        raise LoopError('Checking a merge needs Git 2.38 or later')
    added = ref_drift(repo, automatic[0], commit)
    if added:
        raise LoopError(f'The merge commit adds code nobody verified: {", ".join(added[:5])}. Verify it as a new candidate.')


def ref_drift(repo, candidate, commit):
    out = git(repo, 'diff', '--name-only', '--no-renames', '--relative', '-z', candidate, commit, '--')
    return [f for f in out.split('\0') if f and not f.startswith('.method/') and f not in (VISION, INBOX)]


def is_ancestor(repo, ancestor, commit):
    return subprocess.run(['git', '-C', str(repo), 'merge-base', '--is-ancestor', ancestor, commit], capture_output=True).returncode == 0


def leave_step(root, l, step, a):
    if a.fix and a.carry:
        raise LoopError('Choose --fix or --carry')
    if a.carry and step not in {'build', 'audit', 'betatest', 'integrate'} or a.fix and step not in {'audit', 'betatest'}:
        raise LoopError(f'--{"carry" if a.carry else "fix"} does not apply to the {step} step')
    if a.carry:
        l['step'] = 'reflect'
        return 'Cycle carried without integration; open items return to the backlog. Step: reflect.'
    if l['fix_rounds'] >= MAX_FIX_ROUNDS:
        raise LoopError(f'{MAX_FIX_ROUNDS} fix rounds already used in this cycle: use --carry')
    l['fix_rounds'] += 1
    l['reports']['last_candidate'] = l['candidate']
    l.update(step='build', candidate=None)
    return f'Fix round {l["fix_rounds"]}/{MAX_FIX_ROUNDS}. Step: build.'


def merged_worktrees(root):
    """Other checkouts whose commit is already on this branch: candidates for removal, never removed here."""
    repo = d.code_root(root)
    if not is_repo(repo):
        return []
    listing = git(repo, 'worktree', 'list', '--porcelain', check=False).split('\n\n')
    current = Path(git(repo, 'rev-parse', '--show-toplevel')).resolve()
    found = []
    for block in listing[1:]:
        fields = dict(line.split(' ', 1) for line in block.splitlines() if ' ' in line)
        path, head = fields.get('worktree'), fields.get('HEAD')
        if 'prunable' in block or not path or not head:
            continue
        if Path(path).resolve() != current and is_ancestor(repo, head, 'HEAD'):
            found.append(path)
    return found


def next_action(root, p):
    """What any agent resuming from nothing must do now."""
    l = p['loop']
    level = p['autonomy']['level']
    out = {'state': l['state'], 'cycle': l['cycle'], 'step': l['step'], 'role': ROLES.get(l['step']),
           'autonomy': {'level': level, 'allowed': allowed_actions(level)}, 'candidate': l['candidate'],
           'vision_frozen': l['vision_frozen'], 'attention': []}
    attention = out['attention']
    if inbox_pending(root):
        attention.append(f'{INBOX} has PO feedback: read it first; the PO overrides agent choices.')
    if l['state'] in {'running', 'paused'}:
        problem = vision_problem(root, p)
        if problem:
            attention.append(problem)
    questions = [e['id'] for e in load_po(root)['entries'] if e['status'] == 'open']
    if l['state'] == 'running':
        out['do'], out['guide'] = TODO[l['step']], GUIDE[l['step']]
        role = out['role']
        out['role_card'] = f'docs/roles/{role}.html#role-{role}'
        if l['step'] in {'plan', 'reflect'}:
            out['also'] = {'role': 'po-agent', 'role_card': 'docs/roles/po-agent.html#role-po-agent'}
        out['risk'] = l.get('risk')
        out['minimum_tier'] = ROLE_MIN[role][l.get('risk') or 'normal']
        if l.get('mandate'):
            out['mandate'] = {'text': l['mandate']['text'], 'targets': l['mandate']['targets']}
        if questions:
            attention.append(f'Open product questions: {summarize(questions)}. The PO agent answers them with po decide, citing Vision.md; nobody waits for the PO.')
        ids = project_ids(root)
        if not ids and l['step'] in {'plan', 'reflect'}:
            attention.append('Vision.md has no numbered promise (R1, P1…): testers cannot report coverage. Number the journeys in the living part now; '
                             'numbering the results changes the foundations, so list it for the PO with po add.')
        if ids and l['step'] in {'plan', 'betatest'}:
            stale = stale_promises(root, p)
            if stale:
                attention.append(f'Promises to look at first, never or long observed: {", ".join(stale)}. See vision map.')
        if l['step'] == 'build' and l['fix_rounds']:
            attention.append('Fix round: do not retry with the same model and the same context. Give the defect to a stronger model or a fresh session, '
                             'with the failing evidence only; prove a severe fix with proof run.')
        items = load_backlog(root)['items']
        if l['step'] == 'plan' and not any(i['status'] in {'open', 'planned'} and i['type'] != 'idea' for i in items):
            attention.append('Nothing left to plan. Do not invent a lot to keep going or to finish: first run an exploratory beta test and audit of the whole product against Vision.md, with the required means, and add what they find to the backlog.')
        blocked = [i['id'] for i in items if i['status'] == 'blocked']
        if l['step'] == 'plan' and blocked:
            attention.append(f'Blocked items to recheck, their reason may be out of date: {summarize(blocked)}.')
        if l['step'] == 'plan' and registry_due(root, p):
            attention.append('Model registry due: research current models from dated sources, update it with models set, then models reviewed (docs/routing.html).')
        if l['step'] == 'reflect':
            attention.extend(f'Merged worktree still present: {path}. Remove it and its branch unless it belongs to other work.' for path in merged_worktrees(root))
        if l['step'] == 'reflect' and l['cycle'] % VISION_AUDIT_EVERY == 0:
            attention.append('Vision drift review due: an agent with no cycle history compares foundations, living part and product.')
    elif l['state'] == 'paused':
        out['reason'] = l['reason']
        if l['resume_on'] and l['resume_on'] <= date.today().isoformat():
            out['do'] = f'Pause date reached: run loop resume, then next. Reason: {l["reason"]}.'
        elif l['resume_on']:
            out['do'] = f'Wait until {l["resume_on"]}. Reason: {l["reason"]}.'
        else:
            out['do'] = f'Wait for the PO. Reason: {l["reason"]}.'
    elif l['state'] in {'stopped', 'done'}:
        out['reason'] = l['reason']
        out['do'] = 'Report the outcome in French with the status page; start again only on a PO request.'
    else:
        missing = []
        if p['template']:
            missing.append('copy the kit to .method and set template=false after configuration')
        if not p['autonomy'].get('chosen_by'):
            missing.append('ask the PO to choose the autonomy level (docs/autonomy.html); no answer means branch')
        if not p['vision'].get('foundations_sha256'):
            missing.append('build Vision.md with the PO, then vision accept (docs/vision-guide.html)')
        if not load_gates(root).get('checks'):
            missing.append('declare local checks in gates.json')
        if not load_testers(root)['required_means']:
            missing.append('declare what a beta test needs: tester require MEANS')
        if root.name != '.method' and not p['template']:
            missing.append('install the kit as .method in the project')
        out['do'] = '; '.join(missing) + '.' if missing else 'Everything is set: run loop start.'
        out['guide'] = 'docs/adoption.html#adoption'
    return out


# ---------- French status ----------

def refresh_next_action(p):
    """The loop owns next_action while it runs, so the status page can never describe an old state."""
    l = p['loop']
    if l['state'] == 'running':
        p['next_action'] = f"Cycle {l['cycle']}, étape {STEP_FR[l['step']]} : lancer next."
    elif l['state'] == 'paused':
        p['next_action'] = f"Boucle en pause : {REASON_FR.get(l['reason'], l['reason'])}."
    elif l['state'] == 'stopped':
        p['next_action'] = f"Boucle arrêtée : {REASON_FR.get(l['reason'], l['reason'])}. Le PO décide de la suite."
    elif l['state'] == 'done':
        p['next_action'] = 'Objectif atteint. Le PO décide de la suite.'


def status_summary(root, p):
    l = p['loop']
    items = load_backlog(root)['items']
    cycles = load_cycles(root)['cycles']
    opened = [i for i in items if i['status'] in {'open', 'planned'}]
    head = f"Boucle {STATE_FR[l['state']]}"
    if l['state'] in {'running', 'paused'}:
        head += f", cycle {l['cycle']}, étape {STEP_FR[l['step']]}"
    if l['reason']:
        head += f" ({REASON_FR.get(l['reason'], l['reason'])})"
    lines = [f"{p['name']} : {head}.", f"Autonomie : {LEVEL_FR[p['autonomy']['level']]}.",
             f"Backlog : {len(opened)} élément(s) ouverts, dont {sum(must_fix(i) for i in opened)} critique(s) ou élevé(s) ; "
             f"{sum(i['status'] == 'done' for i in items)} terminé(s)."]
    if cycles:
        last = cycles[-1]
        lines.append(f"Dernier cycle : n° {last['cycle']}, {'intégré' if last['integration'] else 'non intégré'}, {last['note']}")
    online, _ = deployment_notes(root, p, items)
    lines.extend(online)
    wanted = your_part(root, p, items)
    lines.append('Ce qui vous attend : ' + ('; '.join(wanted) if wanted else nothing_due(p).lower()))
    return '\n'.join(lines)


def nothing_due(p):
    l = p['loop']
    if l['state'] == 'running':
        return 'Rien. Tout continue sans vous.'
    if l['state'] == 'paused':
        return f"Rien. La boucle reprendra le {l['resume_on']}."
    return 'Rien d’obligatoire. La boucle est arrêtée : demandez à l’agent de la relancer si vous le souhaitez.'


def summarize(values, limit=5):
    return ', '.join(values[:limit]) + (f' et {len(values) - limit} autre(s)' if len(values) > limit else '')


def your_part(root, p, items):
    ideas = [f"{i['id']} ({i['title']})" for i in items if i['status'] == 'po-review']
    wanted = [f"lire {len(ideas)} idée(s) qui touchent à la vision : " + summarize(ideas)] if ideas else []
    wanted += deployment_notes(root, p, items)[1]
    wanted += [f"{t['id']} : {t['text']}" for t in p.get('po_todo') or []]
    assumed = [e['id'] for e in load_po(root)['entries'] if e['status'] == 'decided' and e.get('kind') == 'vision-silent' and not e.get('confirmed')]
    if assumed:
        wanted.append(f"facultatif, relire {len(assumed)} décision(s) prise(s) là où la vision ne disait rien : " + summarize(assumed))
    if p['pending_acceptance']:
        wanted.append(f"facultatif, {len(p['pending_acceptance'])} vérification(s) humaine(s) : " + summarize(p['pending_acceptance']))
    if p['blocked_on']:
        wanted.append(f"débloquer {len(p['blocked_on'])} élément(s) : " + summarize(p['blocked_on']))
    if not p['vision'].get('foundations_sha256'):
        wanted.insert(0, 'construire et accepter les fondations de la vision')
    if not p['autonomy'].get('chosen_by'):
        wanted.insert(0, 'choisir le niveau d’autonomie')
    if p['loop']['state'] == 'paused' and not p['loop']['resume_on']:
        wanted.insert(0, 'reprendre la boucle : ' + REASON_FR.get(p['loop']['reason'], p['loop']['reason'] or ''))
    return wanted


def tester_label(tester):
    if not tester:
        return '-'
    label = f"{tester['model']} (niveau {tester['tier']}) · {tester.get('env', '')}"
    label += f" · non testé : {', '.join(tester['missing'])}" if tester.get('missing') else ''
    return label + (f" · limites : {tester['limits']}" if tester.get('limits') else '')


def crew_label(crew):
    """Who held each role, in French; a star marks a model below the advised tier."""
    if not crew:
        return '-'
    return ' · '.join(f"{ROLE_FR.get(c['role'], c['role'])} : {c['model']}{'*' if c.get('under') else ''}"
                      + (f" ({c['harness']})" if c.get('harness') else '') for c in crew)


def duration_label(times):
    try:
        spent = datetime.fromisoformat(times['reflect']) - datetime.fromisoformat(times['start'])
    except (KeyError, ValueError, TypeError):
        return '-'
    minutes = int(spent.total_seconds() // 60)
    return f'{minutes // 60} h {minutes % 60:02d}' if minutes >= 60 else f'{minutes} min'


def bullets(values, empty):
    if not values:
        return f'<p>{empty}</p>'
    return '<ul>' + ''.join(f'<li>{value}</li>' for value in values) + '</ul>'


def table(headers, rows, empty):
    if not rows:
        return f'<p>{empty}</p>'
    head = ''.join(f'<th>{h}</th>' for h in headers)
    body = ''.join('<tr>' + ''.join(f'<td>{cell}</td>' for cell in row) + '</tr>' for row in rows)
    return f'<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>'


def render_status(root, entries, p, version):
    esc = html.escape
    l = p['loop']
    items = load_backlog(root)['items']
    cycles = load_cycles(root)['cycles'][-10:][::-1]
    cycle_rows = [[c['cycle'], esc(c['date']), 'Oui, ' + esc(c['integration']['action']) if c['integration'] else 'Non',
                   c['done_items'], c['found_severe'], c['ideas_added'], esc(tester_label(c.get('tester'))), esc(c['note'])] for c in cycles]
    effort_rows = [[c['cycle'], RISK_FR.get(c.get('risk'), '-'), esc(crew_label(c.get('crew'))), duration_label(c.get('times') or {}),
                    f"{sum((c.get('tokens') or {}).values()):,}".replace(',', ' ') if c.get('tokens') else '-', c.get('fix_rounds', 0),
                    c.get('escaped_to_betatest', 0), esc(summarize(c.get('unproven_fixes') or [])) or '-',
                    (c.get('integrity') or {}).get('flags', 0), f"{c.get('po_decisions', 0)} / {c.get('po_overruled', 0)}"] for c in cycles]
    ids = project_ids(root)
    promises = {r['id']: r for r in vision_map(root, p)['promises']}
    promise_rows = [[i, COVER_FR.get(promises[i]['state'], 'jamais observé'), promises[i]['cycle'] or '-',
                     esc(', '.join(promises[i]['replays'])) or '-'] for i in ids]
    ledger = load_po(root)['entries']
    kind_fr = {'in-vision': 'dans la vision', 'vision-silent': 'la vision ne disait rien : hypothèse'}
    state_fr = {'open': 'en attente de l’agent PO', 'escalated': 'vous est posée', 'overruled': 'annulée par vous', 'decided': 'décidée'}
    decision_rows = [[esc(e['id']), esc(e['question']), esc(e.get('choice') or '-'), esc(e.get('why') or '-'),
                      esc(e.get('basis') or '-'), esc(kind_fr.get(e.get('kind'), '-') if e['status'] == 'decided' and e.get('by') != 'PO' else state_fr[e['status']]
                                                     + (' par vous' if e.get('by') == 'PO' else '')),
                      esc(f"{e.get('model', '-')}" + (', confirmée par vous' if e.get('confirmed') else ''))] for e in ledger[-12:][::-1]]
    mandate = l.get('mandate') or next((c.get('mandate') for c in cycles if c.get('mandate')), None)
    mandate_text = (f"{esc(mandate['text'])} Promesses visées : {esc(', '.join(mandate['targets']) or 'aucune')}. "
                    f"Formulée par {esc(mandate['model'])}.") if mandate else 'Aucune intention de cycle enregistrée.'
    under = [f"Cycle {c['cycle']} : {esc(ROLE_FR.get(m['role'], m['role']))} tenu par {esc(m['model'])} (niveau {esc(m['tier'])}, conseillé {esc(m['need'])})"
             for c in ([{'cycle': l['cycle'], 'crew': l.get('crew') or []}] + cycles[:3]) for m in c.get('crew') or [] if m.get('under')]
    opened = sorted((i for i in items if i['status'] in {'open', 'planned', 'blocked'}), key=rank)[:15]
    item_rows = [[esc(i['id']), TYPE_FR[i['type']], SEVERITY_FR[i['severity']], esc(i['status']), esc(i['title'])] for i in opened]
    decisions = [e for e in entries if e['kind'] == 'decision' and e['status'] != 'archived'][-8:][::-1]
    dismissed = [f"{esc(i['id'])} : {esc(i['title'])} ({esc(i.get('reason') or '')})" for i in items
                 if i.get('lowered_from') or i['status'] == 'rejected' and must_fix(i)][-8:][::-1]
    decision_links = [f'<a href="{esc(e["path"])}#{esc(e["id"])}">{esc(e["id"])}</a> : {esc(e["title"])}' for e in decisions]
    where = f", cycle {l['cycle']}, étape {STEP_FR[l['step']]}" if l['state'] in {'running', 'paused'} else ''
    reason = f" ({esc(REASON_FR.get(l['reason'], l['reason']))})" if l['reason'] else ''
    your_list = bullets([esc(x) for x in your_part(root, p, items)], nothing_due(p))
    online = bullets([esc(x) for x in deployment_notes(root, p, items)[0]], 'Rien n’est enregistré comme déployé.')
    autonomy_word = f" D'après vos mots : « {esc(p['autonomy']['quote'])} »." if p['autonomy'].get('quote') else ''
    accepted = bullets([f"{esc(a['model'])} comme {esc(ROLE_FR.get(a.get('role', 'beta-tester'), a.get('role', '')))}, niveau {esc(a['level'])} : « {esc(a['quote'])} »"
                        for a in load_models(root)['acceptances']], 'Aucun risque accepté.')
    effort_table = table(['Cycle', 'Risque', 'Équipe (* = sous le niveau conseillé)', 'Durée', 'Jetons déclarés', 'Tours de correction',
                          'Défauts vus au beta-test', 'Corrections graves sans preuve', 'Signaux sur les tests', 'Décisions agent PO / annulées'],
                         effort_rows, 'Aucun cycle terminé.')
    promise_table = table(['Promesse', 'Dernier constat', 'Cycle', 'Rejouée sans modèle par'], promise_rows,
                          'La vision ne numérote aucune promesse (R1, P1…) : le respect de la vision ne peut pas être suivi.')
    decision_table = table(['N°', 'Question', 'Décision', 'Raison', 'Appui dans la vision', 'Nature', 'Par'], decision_rows,
                           'Aucune décision produit enregistrée.')
    under_list = bullets(under, 'Aucun.')
    cycle_table = table(['Cycle', 'Date', 'Intégré', 'Terminés', 'Graves trouvés', 'Idées', 'Testé par', 'Bilan'], cycle_rows, 'Aucun cycle terminé.')
    item_table = table(['N°', 'Type', 'Gravité', 'État', 'Sujet'], item_rows, 'Aucun élément ouvert.')
    journal = bullets([esc(x) for x in vision_journal(root)], 'Aucune évolution enregistrée.')
    agent_choices = bullets(decision_links, 'Aucune décision enregistrée.')
    set_aside = bullets(dismissed, 'Aucun.')
    return f'''<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Avancement · {esc(p['name'])}</title><link rel="stylesheet" href="assets/method.css"></head>
<body><header><a class="brand" href="index.html">METHOD / V8</a><span>avancement</span></header><main>
<p class="eyebrow">Page générée · révision {p['revision']} · {esc(p['updated_at'])}</p><h1>{esc(p['name'])}</h1>
<p class="lede">Boucle {esc(STATE_FR[l['state']])}{esc(where)}{reason}.</p>
<div class="note"><strong>Autonomie :</strong> {LEVEL_FR[p['autonomy']['level']]}.{autonomy_word}<br><strong>Prochaine action :</strong> {esc(p['next_action'])}</div>
<h2>Ce qui vous attend</h2>{your_list}
<h2>Intention du cycle</h2><p>{mandate_text}</p>
<h2>Décisions prises pour vous par l’agent PO</h2><p>L’agent PO tranche à votre place en s’appuyant sur <code>{VISION}</code>. Pour annuler ou corriger une décision, écrivez son numéro et ce que vous voulez dans <code>{INBOX}</code>.</p>{decision_table}
<h2>Respect de la vision</h2>{promise_table}
<h2>En ligne</h2>{online}
<h2>Réorienter le projet</h2><p>Écrivez dans <code>{INBOX}</code>, à la racine du projet, ou parlez à l’agent orchestrateur. Vos retours passent avant les choix des agents dès l’étape suivante. Pour arrêter, écrivez <code>PAUSE</code>.</p>
<h2>Derniers cycles</h2>{cycle_table}
<h2>Qui a fait quoi, et à quel coût</h2>{effort_table}
<h2>Rôles tenus par un modèle sous le niveau conseillé</h2>{under_list}
<h2>Backlog prioritaire</h2>{item_table}
<h2>Vision · révision {p['vision'].get('revision', 0)}</h2>{journal}
<h2>Décisions techniques récentes des agents</h2>{agent_choices}
<h2>Défauts graves écartés ou rétrogradés par les agents</h2>{set_aside}
<h2>Risques de test que vous avez acceptés</h2>{accepted}
</main><footer>METHOD {version} · Page générée, à ne pas modifier.</footer></body></html>
'''
