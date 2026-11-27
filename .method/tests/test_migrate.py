"""migrate: a V7 or V8 project moved to V9 (docs/reference.md, Setup and registries: "migrate prints its plan first and
changes nothing without --apply; the old state is kept whole under .method/archive/")."""
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from helpers import Project, ProjectCase, copy_kit, rmtree, vision_text

import migrate as migrate_module  # noqa: E402  (on the path once helpers is imported)

VOLATILE = {'.method.lock', '.method-cache.json', '.method-dirty'}


def tree(folder):
    """Every file under a folder with its bytes digest."""
    folder = Path(folder)
    return {p.relative_to(folder).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in folder.rglob('*') if p.is_file()}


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


if __name__ == '__main__':
    unittest.main()
