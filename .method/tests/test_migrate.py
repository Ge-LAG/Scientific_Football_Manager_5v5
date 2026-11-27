"""migrate: a V7 or V8 project moved to V9 (docs/reference.md, Setup and registries: "migrate prints its plan first and
changes nothing without --apply; the old state is kept whole under .method/archive/")."""
import hashlib
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from helpers import Project, ProjectCase, copy_kit, rmtree, vision_text

import migrate as migrate_module  # noqa: E402  (on the path once helpers is imported)

VOLATILE = {'.method.lock', '.method-cache.json', '.method-dirty'}
OLD_READY = 'python .method/tools/method.py validate --project-ready'


def tree(folder):
    """Every file under a folder with its bytes digest."""
    folder = Path(folder)
    return {p.relative_to(folder).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in folder.rglob('*') if p.is_file()}


def record(old, folder, ident, kind, status, title):
    """An HTML record of the earlier method, as its tools wrote it."""
    path = old / folder / f'{ident}.html'
    path.parent.mkdir(exist_ok=True)
    path.write_text(f'<article data-method id="{ident}" data-title="{title}" data-kind="{kind}" data-status="{status}">…</article>', encoding='utf-8')


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')


def old_project(repo, schema=3, version='8.1.0', loop=None):
    """A hand-built V8 (schema 3) or V7 (schema 2) project."""
    old = repo / '.method'
    write_json(old / 'project.json', {
        'schema_version': schema, 'method_version': version, 'name': 'Carnet ancien', 'po': 'Guillaume',
        'autonomy': {'level': 'branch', 'chosen_by': 'Guillaume', 'chosen_on': '2026-10-01', 'quote': 'Reste sur la branche.'},
        'vision': {'revision': 3},
        'loop': loop if loop is not None else {'state': 'idle', 'step': None, 'cycle': 4},
        'next_action': 'Reprendre la recherche',
        'po_todo': [{'id': 'TODO-1', 'text': 'Créer le compte du fournisseur', 'date': '2026-10-02'}]})
    write_json(old / 'backlog.json', {'items': [
        {'id': 'BL-1', 'title': 'Rechercher une note', 'status': 'open', 'type': 'roadmap', 'vision': 'R1'},
        {'id': 'BL-2', 'title': 'Le titre déborde', 'status': 'planned', 'type': 'bug', 'severity': 'high', 'origin': 'AU-3'},
        {'id': 'BL-3', 'title': 'Exporter en PDF', 'status': 'blocked', 'type': 'idea', 'reason': 'attend la licence'},
        {'id': 'BL-4', 'title': 'Écrire une note', 'status': 'done', 'type': 'roadmap'},
        {'id': 'BL-5', 'title': 'Partager publiquement', 'status': 'po-review', 'type': 'idea'}]})
    write_json(old / 'po.json', {'entries': [
        {'id': 'PQ-1', 'question': 'Faut-il trier par date ?', 'status': 'open'},
        {'id': 'PQ-2', 'question': 'Payer un nom de domaine ?', 'status': 'escalated', 'todo': 'TODO-9'},
        {'id': 'PQ-3', 'question': 'Quelle couleur pour le bouton ?', 'status': 'decided', 'choice': 'Bleu', 'why': 'sobre',
         'basis': 'R1', 'by': 'orchestrator', 'model': 'claude-opus-5-5', 'kind': 'in-vision', 'decided_on': '2026-10-03'}]})
    write_json(old / 'cycles.json', {'cycles': [
        {'cycle': 1, 'date': '2026-10-04', 'candidate': 'a' * 40, 'integration': {'action': 'commit-local', 'ref': 'main'},
         'covers': {'R1': 'held'}, 'note': 'Première note.', 'actors': {'orchestrator': 'orchestra'}, 'tester': {'model': 'claude-opus-5-5'}},
        {'cycle': 2, 'date': '2026-10-05', 'candidate': 'b' * 40, 'integration': None}]})
    write_json(old / 'gates.json', {'schema_version': 2, 'checkout': 'clean', 'setup': [],
                                    'checks': [{'name': 'tests', 'kind': 'unit', 'command': 'python -c "pass"'}]})
    (old / 'guides').mkdir(exist_ok=True)
    (old / 'guides' / 'guide.md').write_bytes('# Guide V8\nAncien texte, accentué : é à ç.\r\n'.encode('utf-8'))
    (old / 'records').mkdir(exist_ok=True)
    (old / 'records' / 'BT-1.html').write_text('<article data-title="Vérifier le son">…</article>', encoding='utf-8')
    (old / 'evidence' / 'reports').mkdir(parents=True, exist_ok=True)
    (old / 'evidence' / 'reports' / 'use-1.md').write_text('Rapport du cycle 1.\n', encoding='utf-8')
    (old / 'tools').mkdir(exist_ok=True)
    (old / 'tools' / 'method.py').write_text('# V8 tool\n', encoding='utf-8')
    (repo / 'Vision.md').write_text(vision_text(), encoding='utf-8')
    (repo / 'Retours-PO.md').write_text('', encoding='utf-8')
    return old


class Migrate(ProjectCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='m9mig-'))
        self.addCleanup(rmtree, self.tmp)
        self.kit = self.tmp / 'kit'
        copy_kit(self.kit)
        self.repo = self.tmp / 'ancien projet'
        self.repo.mkdir(exist_ok=True)
        self.runner = Project(_empty=True)
        self.addCleanup(self.runner.close)

    def migrate(self, *extra):
        return self.runner.run('migrate', str(self.repo), *extra, root=self.kit)

    def test_dry_run_changes_nothing(self):
        old_project(self.repo)
        before = tree(self.repo)
        code, out, err = self.migrate()
        self.assertEqual(code, 0, err)
        self.assertIn('--apply', out)
        self.assertEqual(tree(self.repo), before)
        self.assertEqual(sorted(p.name for p in self.tmp.iterdir()), ['ancien projet', 'kit'])

    def test_apply_keeps_every_old_file_under_the_archive(self):
        old = old_project(self.repo)
        (old / '.method.lock').write_bytes(b'0')
        before = {k: v for k, v in tree(old).items() if not k.startswith('evidence/') and Path(k).name not in VOLATILE}
        evidence = {k: v for k, v in tree(old).items() if k.startswith('evidence/')}
        code, out, err = self.migrate('--apply')
        self.assertEqual(code, 0, err + out)
        archives = list((self.repo / '.method' / 'archive').iterdir())
        self.assertEqual(len(archives), 1)
        archived = tree(archives[0])
        for path, digest in before.items():
            self.assertEqual(archived.get(path), digest, f'{path} not kept byte for byte in {archives[0].name}')
        now = tree(self.repo / '.method')
        for path, digest in evidence.items():
            self.assertEqual(now.get(path), digest, f'{path} did not stay in .method/evidence')
        self.assertEqual(json.loads((self.repo / '.method' / 'project.json').read_text(encoding='utf-8'))['schema_version'], 4)

    def test_apply_carries_open_items_questions_and_cycles(self):
        old_project(self.repo)
        code, out, err = self.migrate('--apply')
        self.assertEqual(code, 0, err + out)
        method = self.repo / '.method'
        tickets = json.loads((method / 'map.json').read_text(encoding='utf-8'))['tickets']
        by_title = {t['title']: t for t in tickets}
        for title in ('Rechercher une note', 'Le titre déborde', 'Exporter en PDF'):
            self.assertIn(title, by_title)
            self.assertEqual((by_title[title]['type'], by_title[title]['status']), ('deliver', 'open'))
        self.assertNotIn('Écrire une note', by_title)  # closed items stay in the archive
        self.assertEqual(by_title['Rechercher une note']['serves'], ['R1'])
        self.assertEqual(by_title['Le titre déborde'].get('severity'), 'high')
        self.assertEqual(by_title['Partager publiquement']['for'], 'po')
        self.assertEqual((by_title['Faut-il trier par date ?']['type'], by_title['Faut-il trier par date ?']['status']), ('decide', 'open'))
        self.assertEqual(by_title['Payer un nom de domaine ?']['for'], 'po')
        decided = by_title['Quelle couleur pour le bouton ?']
        self.assertEqual((decided['status'], decided['decision']['basis']), ('resolved', 'R1'))
        self.assertIn('Créer le compte du fournisseur', by_title)
        deliveries = json.loads((method / 'deliveries.json').read_text(encoding='utf-8'))['deliveries']
        self.assertEqual([d['n'] for d in deliveries], [1])
        self.assertEqual(deliveries[0]['covers'], {'R1': 'held'})
        state = json.loads((method / 'project.json').read_text(encoding='utf-8'))
        self.assertEqual(state['autonomy']['quote'], 'Reste sur la branche.')
        self.assertEqual(state['resume']['next'], 'Reprendre la recherche')
        self.assertEqual(json.loads((method / 'gates.json').read_text(encoding='utf-8'))['checks'][0]['name'], 'tests')
        self.assertTrue((method / 'tools' / 'method.py').read_text(encoding='utf-8').startswith('"""METHOD V9'))
        # The migrated project works with the V9 tool.
        code, out, err = self.runner.run('next', root=method)
        self.assertEqual(code, 0, err)
        code, out, err = self.runner.run('validate', root=method)
        self.assertEqual(code, 0, out + err)

    def test_a_second_apply_is_refused(self):
        old_project(self.repo)
        self.assertEqual(self.migrate('--apply')[0], 0)
        before = tree(self.repo)
        self.assertEqual(self.migrate('--apply')[0], 1)
        self.assertEqual(tree(self.repo), before)

    def test_v7_project_is_migrated(self):
        old_project(self.repo, schema=2, version='7.1.1')
        code, out, err = self.migrate('--apply')
        self.assertEqual(code, 0, err + out)
        self.assertTrue(any(p.name.startswith('v7.1.1') for p in (self.repo / '.method' / 'archive').iterdir()))

    def test_cycle_in_progress_is_refused(self):
        old_project(self.repo, loop={'state': 'running', 'step': 'review', 'cycle': 5})
        before = tree(self.repo)
        code, out, err = self.migrate('--apply')
        self.assertEqual(code, 1)
        self.assertIn('cycle', (err + out).lower())
        self.assertEqual(tree(self.repo), before)

    def test_running_loop_at_plan_step_is_accepted(self):
        old_project(self.repo, loop={'state': 'running', 'step': 'plan', 'cycle': 5})
        code, out, err = self.migrate()
        self.assertEqual(code, 0, err)

    def test_failure_leaves_the_project_untouched(self):
        old_project(self.repo)
        before = tree(self.repo)
        real = migrate_module.fingerprint
        calls = []

        def broken(folder, skip=()):
            calls.append(folder)
            digest, count = real(folder, skip)
            return (digest if len(calls) == 1 else '0' * 64), count
        with mock.patch.object(migrate_module, 'fingerprint', broken):
            code, out, err = self.migrate('--apply')
        self.assertEqual(code, 1, out)
        # A lock file left by the attempt is volatile and ignored by Git; every other byte must be as before.
        after = {k: v for k, v in tree(self.repo).items() if Path(k).name not in VOLATILE}
        self.assertEqual(after, before)
        self.assertEqual(sorted(p.name for p in self.repo.iterdir()), sorted(['.method', 'Vision.md', 'Retours-PO.md']))

    def test_entry_file_pointing_at_the_old_method_is_updated(self):
        old_project(self.repo)
        (self.repo / 'CLAUDE.md').write_text('# Projet\n\n<!-- METHOD:START -->\nCe projet suit .method/START.md (METHOD V8).\n<!-- METHOD:END -->\n\nFin.\n', encoding='utf-8')
        code, out, err = self.migrate('--apply')
        self.assertEqual(code, 0, err + out)
        text = (self.repo / 'CLAUDE.md').read_text(encoding='utf-8')
        self.assertNotIn('(METHOD V8)', text)
        self.assertIn('METHOD V9', text)
        self.assertTrue(text.startswith('# Projet\n\n') and text.endswith('\n\nFin.\n'))

    def test_already_v9_and_unknown_schema_are_refused(self):
        old_project(self.repo, schema=4)
        self.assertEqual(self.migrate()[0], 1)
        old_project(self.repo, schema=1)
        self.assertEqual(self.migrate()[0], 1)

    def test_the_kit_itself_is_refused(self):
        self.assertEqual(self.runner.run('migrate', str(self.kit), root=self.kit)[0], 1)

    # ---------- 9.0.1: what the migration of 13 real projects showed ----------

    def test_the_old_validate_option_is_renamed_in_gates_and_other_old_calls_are_named(self):
        old = old_project(self.repo)
        write_json(old / 'gates.json', {'schema_version': 2, 'checkout': 'clean', 'setup': [], 'checks': [
            {'name': 'tests', 'kind': 'unit', 'command': 'python -c "pass"'},
            {'name': 'method-validate', 'kind': 'method', 'command': OLD_READY},
            {'name': 'method-health', 'kind': 'method', 'command': 'python .method/tools/method.py health'}]})
        before = (old / 'gates.json').read_bytes()
        code, out, err = self.migrate()
        self.assertEqual(code, 0, err)
        self.assertIn('validate --project-ready', out)
        self.assertIn('method-health calls method.py health', out)
        self.assertEqual((old / 'gates.json').read_bytes(), before)
        self.assertEqual(self.migrate('--apply')[0], 0)
        method = self.repo / '.method'
        # Nothing else of the file moves: the project wrote it.
        self.assertEqual((method / 'gates.json').read_bytes(), before.replace(b' --project-ready', b''))
        code, out, err = self.runner.run('validate', root=method)
        self.assertEqual(code, 1, out)
        self.assertIn('method-health calls method.py health', out)
        self.assertNotIn('method-validate', out)
        self.assertIn('method-health calls method.py health', self.runner.run('next', root=method)[1])

    def test_open_records_of_the_old_method_are_listed_in_one_ticket(self):
        old = old_project(self.repo)
        backlog = json.loads((old / 'backlog.json').read_text(encoding='utf-8'))
        backlog['items'][0]['work'] = 'W-003'  # the backlog carries that lot itself
        write_json(old / 'backlog.json', backlog)
        record(old, 'work', 'W-001', 'work', 'active', 'Référentiel culture populaire')
        record(old, 'work', 'W-002', 'work', 'review', 'Lot déjà construit')
        record(old, 'work', 'W-003', 'work', 'ready', 'Lot repris par le backlog')
        record(old, 'records', 'F-001', 'finding', 'blocked', 'Service incompatible avec le profil')
        record(old, 'records', 'F-002', 'finding', 'accepted', 'Constat clos')
        record(old, 'records', 'C-001', 'constraint', 'active', 'Aucun modèle embarqué')
        code, out, err = self.migrate()
        self.assertEqual(code, 0, err)
        for named in ('W-001 [active] Référentiel culture populaire', 'F-001 [blocked]', '1 unfinished work record(s), 1 open finding(s), 1 constraint(s)'):
            self.assertIn(named, out)
        for absent in ('W-002', 'W-003', 'F-002'):
            self.assertNotIn(absent, out)
        self.assertEqual(self.migrate('--apply')[0], 0)
        method = self.repo / '.method'
        tickets = json.loads((method / 'map.json').read_text(encoding='utf-8'))['tickets']
        listing = [t for t in tickets if t.get('origin') == 'migration']
        self.assertEqual(len(listing), 1)
        self.assertEqual((listing[0]['type'], listing[0]['for'], listing[0]['status']), ('task', 'agent', 'open'))
        for named in ('W-001 [active] Référentiel culture populaire', 'F-001 [blocked] Service incompatible avec le profil', '1 constraint record(s)'):
            self.assertIn(named, listing[0]['detail'])
        for absent in ('W-002', 'W-003', 'F-002'):
            self.assertNotIn(absent, listing[0]['detail'])
        # Carried items keep the numbers they had without the listing, which comes last.
        self.assertEqual(listing[0]['id'], tickets[-1]['id'])
        code, out, err = self.runner.run('next', root=method)
        self.assertEqual(code, 0, err)
        self.assertIn(listing[0]['title'], out)
        self.assertEqual(self.runner.run('validate', root=method)[0], 0)

    def test_no_listing_ticket_when_the_old_records_hold_nothing_open(self):
        old = old_project(self.repo)
        record(old, 'work', 'W-002', 'work', 'review', 'Lot déjà construit')
        record(old, 'records', 'F-002', 'finding', 'accepted', 'Constat clos')
        self.assertEqual(self.migrate('--apply')[0], 0)
        tickets = json.loads((self.repo / '.method' / 'map.json').read_text(encoding='utf-8'))['tickets']
        self.assertFalse([t for t in tickets if t.get('origin') == 'migration'])

    def test_project_ignore_lines_that_cover_evidence_are_carried(self):
        old = old_project(self.repo)
        (old / '.gitignore').write_text('__pycache__/\n# caches\n/evidence/npm-cache/\nevidence/stage1/**/webview/\n*.tmp\n/tmp/\n', encoding='utf-8')
        code, out, err = self.migrate()
        self.assertIn('/evidence/npm-cache/', out)
        self.assertEqual(self.migrate('--apply')[0], 0)
        method = self.repo / '.method'
        lines = (method / '.gitignore').read_text(encoding='utf-8').splitlines()
        for carried in ('/evidence/npm-cache/', '/evidence/stage1/**/webview/', '/evidence/**/*.tmp'):
            self.assertIn(carried, lines)
        # /tmp/ named a folder that moved to the archive, where the old file still covers it.
        self.assertNotIn('/tmp/', lines)
        self.assertEqual(lines.count('__pycache__/'), 1)
        archive = next((method / 'archive').iterdir())
        self.assertIn('/tmp/', (archive / '.gitignore').read_text(encoding='utf-8').splitlines())


class MigrateInGit(ProjectCase):
    """What the migration owes a project that lives in Git: nothing ignored enters, nothing tracked leaves."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='m9mig-'))
        self.addCleanup(rmtree, self.tmp)
        self.kit = self.tmp / 'kit'
        copy_kit(self.kit)
        self.repo = self.tmp / 'ancien projet'
        self.repo.mkdir()
        self.runner = Project(_empty=True)
        self.addCleanup(self.runner.close)
        self.git('init', '-q', '-b', 'main', '--template=')
        for key, value in (('user.name', 'Test'), ('user.email', 'test@example.invalid'), ('commit.gpgsign', 'false'),
                           ('core.autocrlf', 'false'), ('core.safecrlf', 'false')):
            self.git('config', key, value)

    def git(self, *args):
        done = subprocess.run(['git', '-C', str(self.repo), '-c', 'core.quotePath=false', *args], capture_output=True, text=True,
                              encoding='utf-8', errors='replace')
        if done.returncode:
            raise AssertionError(f'git {" ".join(args)} failed: {done.stderr}')
        return done.stdout.strip()

    def migrate(self, *extra):
        return self.runner.run('migrate', str(self.repo), *extra, root=self.kit)

    def files(self):
        return {k: v for k, v in tree(self.repo).items() if not k.startswith('.git/')}

    def test_what_git_ignored_stays_out_and_what_it_tracked_stays_in(self):
        old = old_project(self.repo)
        (self.repo / '.gitignore').write_text('.method/tmp/\n', encoding='utf-8')  # a rule that names a path of .method
        (old / '.gitignore').write_text('__pycache__/\n.method.lock\n/evidence/npm-cache/\n', encoding='utf-8')
        (old / 'STATUS.html').write_text('<html>La page suivie par Git sous V8</html>', encoding='utf-8')
        for rel in ('tmp/brouillon.txt', 'evidence/npm-cache/paquet.bin', 'tools/__pycache__/method.cpython-312.pyc'):
            (old / rel).parent.mkdir(parents=True, exist_ok=True)
            (old / rel).write_bytes(b'ignored by Git before the migration')
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'projet sous V8')
        tracked = self.git('ls-files', '--', '.method').splitlines()
        self.assertIn('.method/STATUS.html', tracked)
        self.assertFalse([p for p in tracked if 'npm-cache' in p or '/tmp/' in p or '__pycache__' in p])
        code, out, err = self.migrate('--apply')
        self.assertEqual(code, 0, err + out)
        archive = next((self.repo / '.method' / 'archive').iterdir()).name
        staged_by_the_tool = self.git('diff', '--cached', '--name-only')
        self.git('add', '-A', '--', '.method')
        self.git('rm', '-q', '--cached', '--', '.method/STATUS.html')
        now = set(self.git('ls-files').splitlines())
        with self.subTest('nothing Git ignored enters Git'):
            self.assertFalse([p for p in now if 'npm-cache' in p or '/tmp/' in p or '__pycache__' in p])
            lines = (self.repo / '.method' / '.gitignore').read_text(encoding='utf-8').splitlines()
            self.assertIn('/evidence/npm-cache/', lines)
            self.assertIn(f'/archive/{archive}/tmp/', lines)
            self.assertNotIn('/evidence/', lines)
        with self.subTest('nothing Git tracked leaves Git'):
            for path in tracked:
                rel = path[len('.method/'):]
                place = path if rel.startswith('evidence/') else f'.method/archive/{archive}/{rel}'
                self.assertIn(place, now, f'{path} was tracked and is no longer in Git')
        with self.subTest('the tool stages nothing and says what to run'):
            self.assertEqual(staged_by_the_tool, '')
            self.assertIn('git add -A -- .method', out)
            self.assertIn('git rm --cached -- .method/STATUS.html', out)
            self.assertNotIn('.method/STATUS.html', now)

    def test_a_tracked_file_hidden_by_a_rule_of_the_repository_is_named(self):
        old_project(self.repo)
        (self.repo / '.gitignore').write_text('archive/\n', encoding='utf-8')
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'projet sous V8')
        code, out, err = self.migrate('--apply')
        self.assertEqual(code, 0, err + out)
        self.assertIn('hidden by an ignore rule', out)
        self.assertIn('.gitignore:1:archive/', out)
        self.assertIn('git add -f -- ', out)
        self.assertIn('/backlog.json"', out)

    def test_files_outside_the_method_that_call_the_old_tool_are_named_and_left_alone(self):
        old_project(self.repo)
        outside = {
            '.github/workflows/ci.yml': 'steps:\n  - run: python .method/tools/method.py reindex --full\n  - run: ' + OLD_READY + '\n',
            'scripts/check.sh': 'python .method/tools/method.py next\npython .method/tools/method.py validate\n',
            'README.md': 'Lire `.method/START.html`, puis `python .method/tools/method.py po ask "Trier par date ?"`.\n',
            'AGENTS.md': '# Projet\n\nUse `.method/START.html`.\nRun `python .method/tools/method.py context`.\n'}
        for rel, text in outside.items():
            (self.repo / rel).parent.mkdir(parents=True, exist_ok=True)
            (self.repo / rel).write_bytes(text.encode('utf-8'))
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'projet sous V8')
        before = self.files()
        code, out, err = self.migrate()
        self.assertEqual(code, 0, err)
        self.assertIn('.github/workflows/ci.yml: line 2 (reindex), line 3 (validate --project-ready)', out)
        self.assertIn('README.md: line 1 (START.html, po ask)', out)
        self.assertNotIn('scripts/check.sh', out)
        # Entry files are named apart: the migration writes its pointer there, and next keeps asking for the rest.
        self.assertIn('AGENTS.md, line 3', out)
        self.assertIn('AGENTS.md, line 4', out)
        self.assertNotIn('AGENTS.md: line', out)
        self.assertEqual(self.files(), before)
        code, out, err = self.migrate('--apply')
        self.assertEqual(code, 0, err + out)
        self.assertIn('.github/workflows/ci.yml: line 2 (reindex)', out)
        after = self.files()
        for rel in ('.github/workflows/ci.yml', 'scripts/check.sh', 'README.md'):
            self.assertEqual(after[rel], before[rel], f'{rel} is the project\'s own file')


if __name__ == '__main__':
    unittest.main()
