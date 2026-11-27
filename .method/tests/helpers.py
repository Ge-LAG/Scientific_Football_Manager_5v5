"""Shared test helpers for METHOD V9.

Tests are written from START.md and docs/reference.md, not from the code. They drive the tool in-process
through method.main(['--root', ROOT, ...]) and read back the state files and the STATUS.html page.

A test project is a copy of the kit placed at <tmp>/repo/.method, the way a real project carries it.
Git is initialised only for tests that need commits. Prepared states (a project ready to deliver, a project
with one delivery) are built once per test class as templates and copied for each test.
"""
import atexit
import contextlib
import io
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

KIT = Path(__file__).resolve().parent.parent
TOOLS = KIT / 'tools'
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))

import method  # noqa: E402
import base  # noqa: E402

# Kit state and test material that a project copy never carries.
SKIP_TOP = {'tests', 'evidence', '__pycache__', '.method.lock', 'STATUS.html', 'archive', 'map.json', 'deliveries.json'}

PASS_CMD = 'python -c "import sys; sys.exit(0)"'
FAIL_CMD = 'python -c "print(\'gate-boom-marker\'); import sys; sys.exit(3)"'

STRONG = 'claude-opus-5-5'      # tier S in the kit registry
STRONG_A = 'claude-sonnet-5-5'  # tier A
MID = 'GLM-5.3'                 # tier B
SMALL = 'claude-haiku-5-5'      # tier C
UNKNOWN = 'some-unlisted-model-9'

INBOX_EMPTY = base.INBOX_TEMPLATE

TEST_FILE = '''import unittest
from app import add


class AddTest(unittest.TestCase):
    def test_small(self):
        self.assertEqual(add(1, 2), 3)

    def test_zero(self):
        self.assertEqual(add(0, 0), 0)

    def test_negative(self):
        self.assertEqual(add(-1, 1), 0)
'''


def rmtree(path):
    """Remove a tree, including Git's read-only object files on Windows."""
    def force(function, target, _):
        try:
            os.chmod(target, stat.S_IWRITE)
            function(target)
        except OSError:
            pass
    if not Path(path).exists():
        return
    if sys.version_info >= (3, 12):
        shutil.rmtree(path, onexc=force)
    else:
        shutil.rmtree(path, onerror=force)


def copy_kit(dest):
    def ignore(folder, names):
        if Path(folder).resolve() == KIT:
            return [n for n in names if n in SKIP_TOP]
        return [n for n in names if n == '__pycache__']
    shutil.copytree(KIT, dest, ignore=ignore)
    (dest / 'evidence').mkdir(exist_ok=True)


def vision_text(results=('R1', 'R2'), journeys=('P1', 'P2'), name='Carnet', part_b_extra='', foundations_extra=''):
    """A complete Vision.md: part A between the markers with the template's section titles, part B, then the journal."""
    r_lines = '\n'.join(f'{r}. Une personne observe le résultat {r} sans aide.' for r in results)
    p_lines = '\n'.join(f'{p}. La personne suit le parcours {p} du début à la fin.' for p in journeys)
    return f"""# Vision de {name}

Ce document décrit ce que le produit doit être.

<!-- FONDATIONS:DEBUT -->
## Partie A · Fondations (le PO décide)

### La promesse

Un carnet de notes simple pour tous.

### Pour qui

Des personnes pressées qui prennent des notes.

### Ce qui n'est pas négociable

Aucune note n'est jamais perdue.

### Ce que le produit ne sera jamais

Un réseau social.

### Comment saura-t-on que c'est réussi

{r_lines}

### Comment arbitrer

Simplicité, puis sécurité des données, puis rapidité.

### Décisions déjà prises

- D1. Une note vide → elle n'est pas enregistrée → on évite le bruit.

### Ce que le PO garde pour lui

Rien de plus.

### Ce que seul un humain peut juger

Rien.
{foundations_extra}
<!-- FONDATIONS:FIN -->

## Partie B · Vision vivante

### Les parcours attendus

{p_lines}

### Les grandes fonctions

Écrire, retrouver, effacer une note.

### L'expérience et le ton

Sobre et rassurant.

### Hypothèses de l'agent PO

Aucune pour le moment.
{part_b_extra}
### Pistes retenues pour la suite

Aucune pour le moment.

## Journal des évolutions

Ajouté par l'outil à chaque révision, ne pas modifier à la main.

<!-- JOURNAL -->
"""


class Project:
    """One throw-away project: <tmp>/<name>/.method holds a copy of the kit."""

    def __init__(self, git=False, name='repo', _empty=False):
        self.tmp = Path(tempfile.mkdtemp(prefix='m9t-'))
        self.repo = self.tmp / name
        self.root = self.repo / '.method'
        self.ids = {}
        if _empty:
            return
        self.repo.mkdir()
        copy_kit(self.root)
        if git:
            self.git_init()

    # ---------- cloning prepared states ----------

    def clone(self):
        other = Project(_empty=True, name=self.repo.name)
        shutil.copytree(self.repo, other.repo, symlinks=True)
        other.ids = dict(self.ids)
        return other

    def close(self):
        rmtree(self.tmp)

    # ---------- running the tool ----------

    def run(self, *args, root=None):
        out, err = io.StringIO(), io.StringIO()
        argv = ['--root', str(root or self.root), *[str(a) for a in args]]
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                code = method.main(argv)
            except SystemExit as exc:  # argparse refusals
                code = exc.code if isinstance(exc.code, int) else 1
        return code, out.getvalue(), err.getvalue()

    def ok(self, *args, root=None):
        code, out, err = self.run(*args, root=root)
        if code != 0:
            raise AssertionError(f'command refused (exit {code}): {" ".join(map(str, args))}\nstdout: {out}\nstderr: {err}')
        return out

    def refused(self, *args, root=None):
        """The command must refuse; returns everything it printed, for the reason."""
        code, out, err = self.run(*args, root=root)
        if code == 0:
            raise AssertionError(f'command was expected to refuse but succeeded: {" ".join(map(str, args))}\nstdout: {out}')
        return err + out

    # ---------- files ----------

    def write(self, rel, text):
        path = self.repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode('utf-8'))
        return path

    def read(self, rel):
        return (self.repo / rel).read_text(encoding='utf-8')

    def json(self, name):
        path = self.root / name
        return json.loads(path.read_text(encoding='utf-8')) if path.exists() else None

    def project(self):
        return self.json('project.json')

    def map(self):
        return self.json('map.json') or {'tickets': [], 'fog': [], 'out_of_scope': []}

    def deliveries(self):
        return self.json('deliveries.json') or {'pending': [], 'deliveries': [], 'briefs': []}

    def ticket_state(self, ident):
        return next(t for t in self.map()['tickets'] if t['id'] == ident)

    def status_html(self):
        return (self.root / 'STATUS.html').read_text(encoding='utf-8')

    def report(self, name, text='Rapport écrit par le juge.\n'):
        rel = f'.method/evidence/reports/{name}.md'
        self.write(rel, text)
        return rel

    # ---------- git ----------

    def git(self, *args):
        done = subprocess.run(['git', '-C', str(self.repo), *args], capture_output=True, text=True, encoding='utf-8', errors='replace')
        if done.returncode:
            raise AssertionError(f'git {" ".join(args)} failed: {done.stderr}')
        return done.stdout.strip()

    def git_init(self):
        self.git('init', '-q', '-b', 'main', '--template=')  # no sample hooks: fewer files to copy
        for key, value in (('user.name', 'Test'), ('user.email', 'test@example.invalid'), ('commit.gpgsign', 'false'),
                           ('core.autocrlf', 'false'), ('core.safecrlf', 'false')):
            self.git('config', key, value)

    def commit(self, message='work'):
        self.git('add', '-A')
        self.git('commit', '-q', '--allow-empty', '-m', message)
        return self.head()

    def side_branch(self, branch, base, rel, text, merge=None):
        """Commit on another branch in a separate worktree, so the main checkout and its state files do not move.
        With merge=REF, then merge REF into that branch with a merge commit. Returns the branch tip."""
        path = self.tmp / f'wt-{branch}'
        self.git('worktree', 'add', '-q', '-b', branch, str(path), base)
        target = path / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(text.encode('utf-8'))
        for args in (('add', '-A'), ('commit', '-q', '-m', f'on {branch}')) + ((('merge', '--no-ff', '-q', '-m', 'merge', merge),) if merge else ()):
            done = subprocess.run(['git', '-C', str(path), *args], capture_output=True, text=True)
            if done.returncode:
                raise AssertionError(f'git {args} failed: {done.stderr}')
        tip = self.git('rev-parse', branch)
        self.git('worktree', 'remove', '--force', str(path))
        return tip

    def pack(self):
        """Fewer files make a template cheaper to copy on Windows."""
        if (self.repo / '.git').exists():
            self.git('repack', '-adq')
            self.git('prune-packed')

    def head(self):
        return self.git('rev-parse', 'HEAD')

    # ---------- the product's state ----------

    def write_vision(self, **kwargs):
        self.write('Vision.md', vision_text(**kwargs))

    def write_inbox(self, text=''):
        self.write('Retours-PO.md', INBOX_EMPTY + text)

    def accept_vision(self):
        return self.ok('vision', 'accept', '--by', 'Guillaume', '--quote', 'Oui, c’est bien ça, j’accepte.')

    def set_gates(self, commands=(PASS_CMD,), checkout='clean', extra=None):
        gates = {'schema_version': 2, 'checkout': checkout, 'setup': [],
                 'checks': [{'name': f'check{n}', 'kind': 'unit', 'command': c} for n, c in enumerate(commands, 1)]}
        gates.update(extra or {})
        (self.root / 'gates.json').write_text(json.dumps(gates, indent=2), encoding='utf-8')

    def setup(self, means=('cli',)):
        """Everything next lists as setup: name, vision accepted, autonomy chosen, means, checks."""
        self.ok('init', '--name', 'Carnet de test', '--po', 'Guillaume')
        self.write_vision()
        self.write_inbox()
        self.accept_vision()
        self.ok('autonomy', 'set', 'branch')
        self.ok('means', 'set', *means)
        self.set_gates()

    def add(self, title, type_='deliver', *extra):
        out = self.ok('ticket', 'add', '--type', type_, '--title', title, *extra)
        match = re.search(r'\((T-\d+)\)', out)
        if not match:
            raise AssertionError(f'no ticket id in: {out}')
        return match.group(1)

    def frontier(self):
        return json.loads(self.ok('next', '--json'))['frontier']

    # ---------- prepared states ----------

    def make_built(self, risk='normal', serves=('R1',), builder='bob', code='print("bonjour")\n'):
        """A deliver ticket claimed, built and committed; the gate passed on its commit."""
        if not (self.repo / '.git').exists():
            self.git_init()
        self.setup()
        self.commit('setup')
        ticket = self.add('Écrire une note', 'deliver', '--risk', risk, '--serves', *serves, '--criteria', 'A1 la note est enregistrée')
        self.ok('ticket', 'claim', ticket, '--by', builder, '--model', STRONG_A)
        self.write('app.py', code)
        commit = self.commit('build the note')
        self.ok('ticket', 'built', ticket, '--by', builder, '--commit', commit)
        self.ok('gate', 'run', '--commit', commit, '--by', 'gatekeeper')
        self.ids.update(ticket=ticket, commit=commit, builder=builder)
        return ticket, commit

    def gate(self, commit=None, *extra):
        """Run the gate; returns (exit code, the JSON result, stderr)."""
        code, out, err = self.run('gate', 'run', '--commit', commit or self.head(), '--by', 'gatekeeper', *extra)
        try:
            result = json.loads(out)
        except ValueError:
            result = None
        return code, result, err

    def make_delivered_low(self):
        """One low-risk delivery of code with a test file: the base the integrity signs are measured from."""
        self.git_init()
        self.setup()
        self.write('app.py', 'def add(a, b):\n    return a + b\n')
        self.write('tests/test_app.py', TEST_FILE)
        self.commit('setup with tests')
        ticket = self.add('Additionner deux nombres', 'deliver', '--risk', 'low')
        self.ok('ticket', 'claim', ticket, '--by', 'bob')
        self.write('README.txt', 'Additionner.\n')
        commit = self.commit('readme')
        self.ok('ticket', 'built', ticket, '--by', 'bob', '--commit', commit)
        self.ok('gate', 'run', '--commit', commit, '--by', 'gatekeeper')
        self.ok(*self.deliver_args(ticket, commit))
        self.commit('state after delivery 1')
        self.ids.update(delivered=commit)

    def next_low_ticket(self, change, title='Petit changement'):
        """A new low-risk ticket built by `change()` then committed and gated: the next delivery after make_delivered_low."""
        ticket = self.add(title, 'deliver', '--risk', 'low')
        self.ok('ticket', 'claim', ticket, '--by', 'bob')
        change()
        commit = self.commit(title)
        self.ok('ticket', 'built', ticket, '--by', 'bob', '--commit', commit)
        self.ok('gate', 'run', '--commit', commit, '--by', 'gatekeeper')
        return ticket, commit

    def add_verdicts(self, ticket=None, commit=None, review_by='rita', use_by='ulla', covers='R1:held', means=('cli',),
                     use_model=STRONG):
        ticket, commit = ticket or self.ids['ticket'], commit or self.ids['commit']
        self.ok('verdict', 'add', '--kind', 'review', '--commit', commit, '--by', review_by, '--model', STRONG, '--result', 'pass',
                '--report', self.report(f'review-{review_by}'), '--tickets', ticket)
        self.ok('verdict', 'add', '--kind', 'use', '--commit', commit, '--by', use_by, '--model', use_model, '--result', 'pass',
                '--report', self.report(f'use-{use_by}'), '--tickets', ticket, '--covers', covers, '--means', *means)

    def deliver_args(self, ticket=None, commit=None, action='commit-local', ref='main', *extra):
        ticket, commit = ticket or self.ids['ticket'], commit or self.ids['commit']
        return ('deliver', '--tickets', ticket, '--commit', commit, '--action', action, '--ref', ref, '--by', 'orchestra',
                '--model', STRONG, '--note', 'Une note peut être écrite.', '--next', 'Construire la recherche', *extra)


class Templates:
    """Prepared projects built once per test class and cloned for each test."""

    def __init__(self):
        self.made = {}

    def get(self, key, build):
        if key not in self.made:
            project = Project()
            try:
                build(project)
                project.pack()
            except BaseException:
                project.close()
                raise
            self.made[key] = project
        return self.made[key].clone()

    def close(self):
        for project in self.made.values():
            project.close()
        self.made.clear()


TEMPLATES = Templates()
atexit.register(TEMPLATES.close)


class ProjectCase(unittest.TestCase):
    """A test case that cleans its projects up. Prepared templates are shared by every class of the run."""

    templates = TEMPLATES

    def new(self, **kwargs):
        project = Project(**kwargs)
        self.addCleanup(project.close)
        return project

    def from_template(self, key, build):
        project = self.templates.get(key, build)
        self.addCleanup(project.close)
        return project

    def assertRefusedWith(self, project, fragments, *args):
        message = project.refused(*args)
        for fragment in ([fragments] if isinstance(fragments, str) else fragments):
            self.assertIn(fragment, message, f'refusal of {" ".join(map(str, args))} does not say {fragment!r}:\n{message}')
        return message
