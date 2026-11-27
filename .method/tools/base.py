"""Shared pieces of the V9 tool: constants, errors, state files, git helpers and the model registry."""
from datetime import date, datetime
import hashlib
import json
import re
import subprocess

from storage import atomic_write

VERSION = '9.0.1'
SCHEMA = 4
VISION = 'Vision.md'
INBOX = 'Retours-PO.md'
INBOX_TEMPLATE = ('<!-- Écrivez ici vos retours ou réorientations, sans format imposé.\n'
                  'Ils passent avant les choix des agents et sont lus avant toute livraison.\n'
                  'Pour annuler ou corriger une décision prise à votre place, citez son titre et dites ce que vous voulez.\n'
                  'Pour tout arrêter, écrivez simplement : PAUSE. -->\n')

LEVELS = ('branch', 'preprod', 'production')
# Minimum autonomy level for each integration action.
ACTIONS = {'commit-local': 0, 'push-branch': 0, 'merge-main': 1, 'deploy-preprod': 1, 'deploy-production': 2}
DEPLOY_TARGETS = ('preprod', 'production')
RISKS = ('low', 'normal', 'high')
TIERS = ('S', 'A', 'B', 'C')
MEANS = ('web-ui', 'desktop-ui', 'mobile-ui', 'cli', 'api')
SEVERITIES = ('critical', 'high', 'medium', 'low')
SEVERE = ('critical', 'high')
TYPES = ('deliver', 'decide', 'research', 'prototype', 'task')
KINDS = ('feature', 'bug', 'ui', 'idea', 'debt')
STATES = ('open', 'claimed', 'built', 'resolved', 'dropped')
CLOSED = ('resolved', 'dropped')
ROLES = ('builder', 'reviewer', 'tester', 'scout')
ROLE_SKILLS = {'orchestrator': ('map', 'brief', 'po-agent'), 'builder': ('test-first', 'diagnose', 'ui-craft'),
               'reviewer': ('code-review', 'security-review'), 'tester': ('use-like-a-person', 'drive-browser', 'drive-desktop'),
               'scout': ('research', 'prototype')}
MAX_SKILLS = 3
VERDICT_KINDS = ('review', 'use')
COVER_STATES = ('held', 'partial', 'failed', 'unseen')
DECISION_CLASSES = ('in-vision', 'vision-silent')
RUN_STATES = ('idle', 'running', 'paused', 'stopped', 'done')
CHECK_KINDS = ('lint', 'types', 'build', 'unit', 'integration', 'e2e', 'journey', 'mutation', 'property',
               'security', 'a11y', 'sensors', 'method', 'other')

# What the tools of METHOD V6 to V8 had and this one does not: whole commands, then forms and options of commands that stayed.
GONE_COMMANDS = ('backlog', 'close', 'context', 'crew', 'fingerprint', 'health', 'loop', 'metrics', 'new', 'read', 'rebind',
                 'reindex', 'replace', 'review', 'route', 'search', 'state', 'tester', 'upgrade')
GONE_FORMS = {'po': ('add', 'ask', 'decide', 'decisions', 'done', 'escalate', 'list', 'mandate'), 'models': ('reviewed',)}
GONE_OPTIONS = {'validate': ('--project-ready',), 'brief': ('--max-chars',), 'proof': ('--item',), 'vision': ('--po-said',),
                'models': ('--alias',)}
METHOD_CALL = re.compile(r'method\.py\\?["\']?[ \t]+(?:--root[ \t]+\S+[ \t]+)?([a-z][a-z-]*)(?![\w-])([^`&|;\r\n]*)')


class MethodError(ValueError):
    """A refusal the agent can act on: the message says what is missing and what to run."""


def today():
    return date.today().isoformat()


def now():
    return datetime.now().isoformat(timespec='minutes')


def need(value, message):
    if not (value or '').strip():
        raise MethodError(message)
    return value.strip()


def code_root(root):
    """The repository the method serves: the parent of .method, or the standalone kit itself."""
    return root.parent if root.name == '.method' else root


def gone_calls(text):
    """What a text still asks of method.py that only an older method had, such as `reindex`, `po ask` or
    `validate --project-ready`. Read from the text: a sign that a file was written for the tools of V6 to V8."""
    found = []
    for match in METHOD_CALL.finditer(text or ''):
        command, words = match.group(1), match.group(2).split()
        if command in GONE_COMMANDS:
            found.append(command)
        elif words and words[0] in GONE_FORMS.get(command, ()):
            found.append(f'{command} {words[0]}')
        else:
            options = [option.group(0) for option in (re.match(r'--[a-z][a-z-]*', word) for word in words) if option]
            found += [f'{command} {option}' for option in options if option in GONE_OPTIONS.get(command, ())]
    return found


# ---------- state files ----------

def read_json(path, fallback):
    try:
        return json.loads(path.read_text(encoding='utf-8-sig'))
    except FileNotFoundError:
        return fallback


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_write(path, json.dumps(data, ensure_ascii=False, indent=2) + '\n')


def default_project():
    return {
        'schema_version': SCHEMA, 'method_version': VERSION, 'template': True, 'name': 'Project to configure',
        'po': 'Guillaume', 'revision': 1, 'updated_at': today(),
        'autonomy': {'level': 'branch', 'chosen_by': None, 'chosen_on': None, 'quote': None, 'question': None},
        'vision': {'revision': 0, 'foundations_sha256': None, 'sha256': None, 'accepted_by': None, 'accepted_on': None},
        'run': {'state': 'idle', 'started_on': None, 'deliveries': None, 'until': None, 'delivered': 0,
                'reason': None, 'resume_on': None},
        'resume': {'state': None, 'next': None, 'how': None, 'by': None, 'at': None, 'blocker': None},
        'checkpoint': {'journal': None, 'project': None},
        'required_means': [], 'deployments': {}}


def load_project(root):
    p = read_json(root / 'project.json', None)
    if p is None:
        raise MethodError(f'{root / "project.json"} is missing: this folder is not a method folder')
    if p.get('schema_version') != SCHEMA:
        raise MethodError(f'project.json is at schema {p.get("schema_version")}, this tool needs {SCHEMA}. '
                          'An older project is moved with: python <new kit>/tools/method.py migrate PROJECT_DIR')
    for key, value in default_project().items():
        if isinstance(value, dict):
            p[key] = {**value, **(p.get(key) or {})}
        else:
            p.setdefault(key, value)
    if p['autonomy']['level'] not in LEVELS or p['run']['state'] not in RUN_STATES:
        raise MethodError('project.json: unknown autonomy level or run state')
    if p['autonomy']['level'] != 'branch' and not (p['autonomy'].get('chosen_by') and p['autonomy'].get('quote')):
        raise MethodError('project.json: only the PO can raise autonomy above branch; use autonomy set')
    return p


def save_project(root, p):
    p['revision'] = p.get('revision', 0) + 1
    p['updated_at'] = today()
    write_json(root / 'project.json', p)


def load_map(root):
    return read_json(root / 'map.json', None) or {'schema_version': 1, 'next': 1, 'tickets': [], 'fog': [], 'out_of_scope': []}


def save_map(root, m):
    write_json(root / 'map.json', m)


def load_deliveries(root):
    data = read_json(root / 'deliveries.json', None) or {}
    return {'schema_version': 1, 'pending': [], 'deliveries': [], 'briefs': [], **data}


def save_deliveries(root, data):
    write_json(root / 'deliveries.json', data)


def load_gates(root):
    return read_json(root / 'gates.json', None) or {'schema_version': 2, 'checkout': 'clean', 'setup': [], 'checks': []}


def load_models(root):
    empty = {'schema_version': 2, 'reviewed_on': None, 'review_every_days': 30, 'caution': '', 'models': []}
    return read_json(root / 'models.json', None) or empty


def load_harnesses(root):
    return read_json(root / 'harnesses.json', None) or {'schema_version': 1, 'harnesses': []}


def text_sha(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


# ---------- git ----------

def git(repo, *args, check=True):
    done = subprocess.run(['git', '-C', str(repo), *args], capture_output=True, text=True, encoding='utf-8', errors='replace')
    if check and done.returncode:
        raise MethodError(f'git {args[0]}: {done.stderr.strip()}')
    return done.stdout.strip()


def is_repo(repo):
    try:
        return git(repo, 'rev-parse', '--is-inside-work-tree', check=False) == 'true'
    except OSError:
        return False


def resolve_commit(repo, ref):
    if not (ref or '').strip() or ref.startswith('-'):
        raise MethodError(f'Invalid commit reference: {ref}')
    return git(repo, 'rev-parse', '--verify', f'{ref}^{{commit}}')


def is_code(path):
    """Method state, the vision and the PO's inbox may keep moving after a commit was verified."""
    return bool(path) and not path.startswith('.method/') and path not in (VISION, INBOX)


def code_drift(root, commit):
    """Tracked or new code in the working tree that differs from the commit."""
    repo = code_root(root)
    changed = git(repo, 'diff', '--name-only', '--no-renames', '--relative', '-z', commit, '--')
    added = git(repo, 'ls-files', '--others', '--exclude-standard', '-z')
    return [f for f in (changed + '\0' + added).split('\0') if is_code(f)]


def ref_drift(repo, verified, commit):
    """Code that differs between a verified commit and another one."""
    out = git(repo, 'diff', '--name-only', '--no-renames', '--relative', '-z', verified, commit, '--')
    return [f for f in out.split('\0') if is_code(f)]


def is_ancestor(repo, ancestor, commit):
    return subprocess.run(['git', '-C', str(repo), 'merge-base', '--is-ancestor', ancestor, commit], capture_output=True).returncode == 0


def same_code(repo, one, other):
    """True when two commits carry exactly the same code."""
    return one == other or not ref_drift(repo, one, other)


# ---------- model registry ----------

def model_key(name):
    return re.sub(r'[^a-z0-9]+', '', (name or '').casefold())


def find_model(root, name):
    key = model_key(name)
    for model in load_models(root).get('models', []):
        if key and key in {model_key(model['name']), *map(model_key, model.get('aliases', []))}:
            return model
    return None


def tier_of(root, name):
    """Tier S, A, B or C from the registry; None when the model is not listed."""
    model = find_model(root, name)
    return model['tier'] if model else None


def summarize(values, limit=5):
    values = list(values)
    return ', '.join(values[:limit]) + (f' and {len(values) - limit} more' if len(values) > limit else '')
