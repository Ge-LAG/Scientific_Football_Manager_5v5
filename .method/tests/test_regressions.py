"""Regressions: defects an independent review found in the tool on 26 November 2026. Each test pins one of them."""
import subprocess
import tempfile
from pathlib import Path
from unittest import mock

from helpers import TEST_FILE, Project, ProjectCase, copy_kit, rmtree
from test_migrate import VOLATILE, old_project, tree


def kept(folder):
    return {k: v for k, v in tree(folder).items() if Path(k).name not in VOLATILE}


class MigrationRescue(ProjectCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='m9reg-'))
        self.addCleanup(rmtree, self.tmp)
        self.kit = self.tmp / 'kit'
        copy_kit(self.kit)
        self.repo = self.tmp / 'projet'
        self.repo.mkdir()
        self.runner = Project(_empty=True)
        self.addCleanup(self.runner.close)

    def test_a_recreated_method_folder_never_costs_the_old_state(self):
        """Something recreates .method while it is being moved: the old state, evidence included, must survive whole."""
        old = old_project(self.repo)
        before = kept(old)
        real = Path.rename

        def rename(path, target):
            if Path(path).name == '.method-v9-new':
                Path(target).mkdir()
                raise FileExistsError(str(target))
            return real(path, target)

        with mock.patch.object(Path, 'rename', rename):
            code, _, err = self.runner.run('migrate', str(self.repo), '--apply', root=self.kit)
        self.assertEqual(code, 1)
        rescued = [p for p in self.repo.iterdir() if p.name.startswith('.method-rescued-')]
        self.assertEqual(len(rescued), 1, err)
        self.assertEqual(kept(rescued[0]), before)
        self.assertIn(rescued[0].name, err)

    def test_a_failed_copy_leaves_no_trace(self):
        old = old_project(self.repo)
        before = kept(old)
        with mock.patch('shutil.copytree', side_effect=OSError('disk full')):
            code, _, _ = self.runner.run('migrate', str(self.repo), '--apply', root=self.kit)
        self.assertEqual(code, 1)
        self.assertEqual(kept(old), before)
        self.assertEqual(sorted(p.name for p in self.repo.iterdir() if p.name.startswith('.method')), ['.method'])


class IntegritySigns(ProjectCase):
    def test_a_parallel_branch_is_compared_with_where_it_left_the_last_delivery(self):
        p = self.new()
        p.make_delivered_low()
        before_delivery = p.git('rev-parse', 'HEAD~2')
        worktree = p.tmp / 'wt-parallel'
        p.git('worktree', 'add', '-q', '-b', 'parallel', str(worktree), before_delivery)
        (worktree / 'tests' / 'test_app.py').unlink()
        for args in (('add', '-A'), ('commit', '-q', '-m', 'drop the tests')):
            subprocess.run(['git', '-C', str(worktree), *args], check=True, capture_output=True)
        tip = p.git('rev-parse', 'parallel')
        p.git('worktree', 'remove', '--force', str(worktree))
        _, result, err = p.gate(tip)
        self.assertEqual(result['integrity'].get('deleted_tests'), ['tests/test_app.py'], err)

    def test_a_test_file_with_an_accent_in_its_name_is_seen(self):
        p = self.new()
        p.make_delivered_low()
        name = 'tests/test_é.py'
        ticket, commit = p.next_low_ticket(lambda: p.write(name, TEST_FILE), 'Ajouter des tests')
        p.ok(*p.deliver_args(ticket, commit))
        p.write(name, 'import unittest\n\n\n@unittest.skip("plus tard")\nclass AddTest(unittest.TestCase):\n    def test_small(self):\n        pass\n')
        _, result, err = p.gate(p.commit('weaken'))
        self.assertEqual(result['integrity'].get('skips_added'), [name], err)
        self.assertEqual(result['integrity'].get('assertions_removed'), [name], err)

    def test_the_first_delivery_measures_from_where_the_ticket_was_claimed(self):
        p = self.new(git=True)
        p.setup()
        p.write('app.py', 'def add(a, b):\n    return a + b\n')
        p.write('tests/test_app.py', TEST_FILE)
        p.commit('setup with tests')
        ticket, commit = p.next_low_ticket(lambda: (p.repo / 'tests' / 'test_app.py').unlink(), 'Nettoyer')
        message = self.assertRefusedWith(p, ['Rule 3', 'tests/test_app.py'], *p.deliver_args(ticket, commit))
        self.assertNotIn('Traceback', message)
        p.ok(*p.deliver_args(ticket, commit, 'commit-local', 'main', '--tests-reviewed', 'test retiré avec la fonction qu’il couvrait'))


class MapRules(ProjectCase):
    def test_claiming_again_keeps_the_commit_the_work_started_from(self):
        p = self.new(git=True)
        p.setup()
        start = p.commit('start')
        ticket = p.add('Écrire une note')
        p.ok('ticket', 'claim', ticket, '--by', 'bob')
        self.assertEqual(p.ticket_state(ticket)['base'], start)
        p.write('app.py', 'print("x")\n')
        p.commit('work')
        p.ok('ticket', 'release', ticket, '--by', 'bob')
        p.ok('ticket', 'claim', ticket, '--by', 'carl')
        self.assertEqual(p.ticket_state(ticket)['base'], start)

    def test_a_ticket_never_waits_for_itself_through_others(self):
        p = self.new()
        p.setup()
        first = p.add('Premier')
        second = p.add('Second', 'deliver', '--blocked-by', first)
        third = p.add('Troisième', 'deliver', '--blocked-by', second)
        self.assertRefusedWith(p, 'wait for itself', 'ticket', 'update', first, '--blocked-by', third)
        self.assertEqual(p.ticket_state(first)['blocked_by'], [])

    def test_two_open_tickets_never_share_a_title(self):
        p = self.new()
        p.setup()
        p.add('Écrire une note')
        other = p.add('Effacer une note')
        self.assertRefusedWith(p, 'already has this title', 'ticket', 'update', other, '--title', 'écrire une note')
        self.assertRefusedWith(p, 'already has this title', 'decide', 'new', '--title', 'Écrire une note', '--by', 'orchestra',
                               '--model', 'claude-opus-5-5', '--class', 'in-vision', '--choice', 'Oui', '--why', 'simple', '--basis', 'R1')


class TesterSkills(ProjectCase):
    def test_a_tester_can_be_handed_the_desktop_skill_with_the_two_others(self):
        p = self.new()
        p.setup()
        ticket = p.add('Écrire une note')
        brief = p.ok('brief', ticket, '--role', 'tester', '--model', 'claude-opus-5-5',
                     '--skills', 'use-like-a-person', 'drive-browser', 'drive-desktop')
        for name in ('use-like-a-person', 'drive-browser', 'drive-desktop'):
            self.assertIn(str(p.root / 'skills' / name / 'SKILL.md'), brief)
        self.assertNotIn('not one of the usual skills', brief)


class RunRules(ProjectCase):
    def test_a_paused_run_is_resumed_not_started_again(self):
        p = self.new()
        p.setup()
        p.ok('run', 'start', '--deliveries', '2')
        p.ok('run', 'pause', '--reason', 'attente du PO')
        self.assertRefusedWith(p, 'run resume', 'run', 'start', '--deliveries', '5')
        self.assertEqual(p.project()['run']['deliveries'], 2)


class Deliveries(ProjectCase):
    def test_only_defects_recorded_since_the_previous_delivery_are_listed(self):
        p = self.new(git=True)
        p.setup()
        p.commit('start')
        early = p.add('Le titre déborde', 'deliver', '--kind', 'bug', '--origin', 'use')
        ticket, commit = p.next_low_ticket(lambda: p.write('a.txt', 'a\n'), 'Premier changement')
        first = p.ok(*p.deliver_args(ticket, commit))
        self.assertIn('Le titre déborde', first)
        late = p.add('La date est fausse', 'deliver', '--kind', 'bug', '--origin', 'review')
        ticket, commit = p.next_low_ticket(lambda: p.write('b.txt', 'b\n'), 'Second changement')
        second = p.ok(*p.deliver_args(ticket, commit))
        self.assertIn('La date est fausse', second)
        self.assertNotIn('Le titre déborde', second)
        records = p.deliveries()['deliveries']
        self.assertEqual((records[0]['late']['use'], records[1]['late']['review']), ([early], [late]))

    def test_deploy_check_accepts_the_code_of_an_older_delivery(self):
        p = self.new()
        p.make_delivered_low()
        delivered = p.ids['delivered']
        p.ok('autonomy', 'set', 'preprod', '--by', 'Guillaume', '--question', 'Jusqu’où les agents vont-ils seuls ?', '--quote', 'Fusion et préprod.')
        ticket = p.add('Travail parallèle', 'deliver', '--risk', 'low')
        p.ok('ticket', 'claim', ticket, '--by', 'bob')
        tip = p.side_branch('side', delivered, 'notes.txt', 'à côté\n')
        p.ok('ticket', 'built', ticket, '--by', 'bob', '--commit', tip)
        p.ok('gate', 'run', '--commit', tip, '--by', 'gatekeeper')
        p.ok(*p.deliver_args(ticket, tip, 'commit-local', 'side'))
        self.assertIn(delivered[:12], p.ok('deploy', 'check', '--target', 'preprod', '--commit', delivered))
