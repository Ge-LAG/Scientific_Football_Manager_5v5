"""The gate and the red-green proof (docs/reference.md, Checks and proofs; START.md rules 1 and 3)."""
import json
import unittest

from helpers import FAIL_CMD, PASS_CMD, ProjectCase, TEST_FILE


def configured(p):
    p.git_init()
    p.setup()
    p.write('app.py', 'print("bonjour")\n')
    p.commit('initial')


class Gate(ProjectCase):
    def setUp(self):
        self.p = self.from_template('configured', configured)

    def test_pass_is_recorded_and_shown(self):
        code, result, err = self.p.gate()
        self.assertEqual(code, 0, err)
        self.assertEqual(result['result'], 'pass')
        self.assertEqual(result['commit'], self.p.head())
        self.assertTrue((self.p.root / 'evidence' / 'gates' / f'{self.p.head()[:12]}.json').is_file())
        shown = json.loads(self.p.ok('gate', 'show', '--commit', 'HEAD'))
        self.assertEqual(shown['result'], 'pass')

    def test_status_page_is_not_tracked(self):
        # reference.md: "STATUS.html ... is not tracked by Git: status rebuilds it anywhere."
        self.assertTrue((self.p.root / 'STATUS.html').is_file())
        self.assertNotIn('.method/STATUS.html', self.p.git('ls-files').splitlines())

    def test_show_without_a_run_is_refused(self):
        self.p.refused('gate', 'show', '--commit', 'HEAD')

    def test_no_check_declared_is_refused(self):
        (self.p.root / 'gates.json').write_text('{"schema_version": 2, "checkout": "clean", "setup": [], "checks": []}', encoding='utf-8')
        self.p.refused('gate', 'run', '--commit', 'HEAD', '--by', 'gatekeeper')

    def test_fail_prints_the_failing_step_with_its_log(self):
        self.p.set_gates((PASS_CMD, FAIL_CMD))
        code, result, err = self.p.gate()
        self.assertEqual(code, 1)
        self.assertEqual(result['result'], 'fail')
        self.assertIn('check2', err)
        self.assertIn('gate-boom-marker', err)

    def test_failing_setup_fails_the_gate(self):
        self.p.set_gates((PASS_CMD,), extra={'setup': [{'name': 'install', 'command': FAIL_CMD}]})
        code, result, _ = self.p.gate()
        self.assertEqual(code, 1)
        self.assertEqual(result['result'], 'fail')

    def test_passing_result_is_reused(self):
        self.p.gate()
        code, result, _ = self.p.gate()
        self.assertEqual(code, 0)
        self.assertTrue(result.get('reused'), result)
        code, result, _ = self.p.gate(None, '--force')
        self.assertEqual(code, 0)
        self.assertFalse(result.get('reused'))

    def test_failing_result_is_not_reused(self):
        self.p.set_gates((FAIL_CMD,))
        self.p.gate()
        self.p.set_gates((PASS_CMD,))
        code, result, _ = self.p.gate()
        self.assertEqual(code, 0)
        self.assertFalse(result.get('reused'))

    def test_gates_change_invalidates_the_reuse(self):
        self.p.gate()
        self.p.set_gates((PASS_CMD, PASS_CMD))
        code, result, _ = self.p.gate()
        self.assertEqual(code, 0)
        self.assertFalse(result.get('reused'))
        self.assertEqual(len(result['steps']), 2)

    def test_runs_on_a_clean_copy_of_the_commit(self):
        # An untracked file and an uncommitted change in the working tree must not be seen by the gate.
        self.p.set_gates(('python -c "import os, sys; sys.exit(1 if os.path.exists(\'dirty.txt\') else 0)"',
                          'python -c "import sys; sys.exit(0 if \'bonjour\' in open(\'app.py\').read() else 1)"'))
        self.p.write('dirty.txt', 'pas commité\n')
        self.p.write('app.py', 'print("au revoir")\n')
        code, result, err = self.p.gate()
        self.assertEqual(code, 0, err)

    def test_unknown_commit_is_refused(self):
        self.p.refused('gate', 'run', '--commit', 'no-such-ref', '--by', 'gatekeeper')

    def test_in_place_runs_only_on_an_unmodified_head(self):
        self.p.set_gates((PASS_CMD,), checkout='in-place')
        self.p.commit('in-place gates')
        code, result, err = self.p.gate()
        self.assertEqual(code, 0, err)
        self.p.write('app.py', 'print("modifié")\n')
        self.p.refused('gate', 'run', '--commit', 'HEAD', '--by', 'gatekeeper', '--force')
        self.p.git('checkout', '-q', '--', 'app.py')
        self.p.refused('gate', 'run', '--commit', 'HEAD~1', '--by', 'gatekeeper')


class GateInAccentedPath(ProjectCase):
    def test_gate_in_a_folder_with_spaces_and_accents(self):
        p = self.new(name='Dépôt de test')
        configured(p)
        code, result, err = p.gate()
        self.assertEqual(code, 0, err)
        self.assertEqual(result['result'], 'pass')


class Integrity(ProjectCase):
    """Signs that tests were weakened between the last delivery and a new commit."""

    def setUp(self):
        self.p = self.from_template('delivered', lambda p: p.make_delivered_low())

    def signs(self):
        code, result, err = self.p.gate()
        self.assertEqual(code, 0, err)
        return result['integrity']

    def test_no_sign_when_tests_are_untouched(self):
        self.p.write('app.py', 'def add(a, b):\n    return b + a\n')
        self.p.commit('refactor')
        self.assertEqual(self.signs()['flags'], 0)

    def test_deleted_test_file(self):
        (self.p.repo / 'tests' / 'test_app.py').unlink()
        self.p.commit('drop the tests')
        signs = self.signs()
        self.assertIn('tests/test_app.py', signs['deleted_tests'])
        self.assertGreater(signs['flags'], 0)

    def test_added_skip_marker(self):
        self.p.write('tests/test_app.py', TEST_FILE.replace('    def test_zero', '    @unittest.skip("plus tard")\n    def test_zero'))
        self.p.commit('skip one')
        self.assertIn('tests/test_app.py', self.signs()['skips_added'])

    def test_removed_assertions(self):
        self.p.write('tests/test_app.py', TEST_FILE.replace('        self.assertEqual(add(0, 0), 0)\n', '        pass\n'))
        self.p.commit('loosen one')
        self.assertIn('tests/test_app.py', self.signs()['assertions_removed'])

    def test_added_assertions_are_not_a_sign(self):
        self.p.write('tests/test_app.py', TEST_FILE + '\n    def test_more(self):\n        self.assertEqual(add(2, 2), 4)\n')
        self.p.commit('more tests')
        self.assertEqual(self.signs()['flags'], 0)


def proof_repo(p):
    p.git_init()
    p.setup()
    p.write('app.py', 'def add(a, b):\n    return a - b\n')
    p.commit('buggy')
    p.ids['red'] = p.head()
    p.write('app.py', 'def add(a, b):\n    return a + b\n')
    p.write('check_add.py', 'import sys\nfrom app import add\nsys.exit(0 if add(2, 3) == 5 else 1)\n')
    p.commit('fix with its test')
    p.ids['green'] = p.head()


class Proof(ProjectCase):
    def setUp(self):
        self.p = self.from_template('proof', proof_repo)

    def test_proved_when_red_fails_and_green_passes(self):
        ticket = self.p.add('Corriger l’addition', 'deliver', '--kind', 'bug')
        code, out, err = self.p.run('proof', 'run', '--red', self.p.ids['red'], '--green', self.p.ids['green'], '--cmd', 'python check_add.py',
                                    '--by', 'bob', '--tests', 'check_add.py', '--ticket', ticket)
        self.assertEqual(code, 0, out + err)
        self.assertEqual(json.loads(out)['result'], 'proved')
        self.assertTrue(self.p.ticket_state(ticket).get('proof'))

    def test_not_proved_when_the_command_passes_before_the_fix(self):
        code, out, _ = self.p.run('proof', 'run', '--red', self.p.ids['red'], '--green', self.p.ids['green'],
                                  '--cmd', PASS_CMD, '--by', 'bob')
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(out)['result'], 'not-proved')

    def test_not_proved_when_the_command_fails_on_the_fix(self):
        code, out, _ = self.p.run('proof', 'run', '--red', self.p.ids['red'], '--green', self.p.ids['green'],
                                  '--cmd', 'python -c "import sys; sys.exit(1)"', '--by', 'bob')
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(out)['result'], 'not-proved')

    def test_red_must_come_before_green(self):
        self.p.refused('proof', 'run', '--red', self.p.ids['green'], '--green', self.p.ids['red'], '--cmd', PASS_CMD, '--by', 'bob')


if __name__ == '__main__':
    unittest.main()
