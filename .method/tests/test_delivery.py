"""Verdicts and deliver: the six rules as the tool checks them (docs/reference.md, Verdicts and delivery; Autonomy and
deployment; Run). Each test starts from a prepared project and moves one thing."""
import json
import unittest

from helpers import MID, PASS_CMD, STRONG, TEST_FILE, ProjectCase


def gated(p):
    p.make_built()


def ready(p):
    p.make_built()
    p.add_verdicts()


def journal_script(p):
    """A fake cross-tool journal that records its arguments."""
    script = p.tmp / 'journal.py'
    record = p.tmp / 'journal-calls.jsonl'
    script.write_text('import json, sys\n'
                      f'with open({str(record)!r}, "a", encoding="utf-8") as f:\n'
                      '    f.write(json.dumps(sys.argv[1:]) + "\\n")\n', encoding='utf-8')
    return script, record


class DeliveryCase(ProjectCase):
    def ready(self):
        return self.from_template('ready', ready)

    def gated(self):
        return self.from_template('gated', gated)

    def gated_low(self):
        # A low-risk ticket serves no promise: a change a user observes is not low risk.
        return self.from_template('gated-low', lambda p: p.make_built(risk='low', serves=()))


class Verdicts(DeliveryCase):
    def test_a_name_that_claimed_the_ticket_cannot_judge_it(self):
        p = self.gated()
        self.assertRefusedWith(p, 'Rule 2', 'verdict', 'add', '--kind', 'review', '--commit', p.ids['commit'], '--by', 'bob',
                               '--model', STRONG, '--result', 'pass', '--report', p.report('r'), '--tickets', p.ids['ticket'])
        self.assertEqual(p.deliveries()['pending'], [])

    def test_report_must_exist_under_evidence(self):
        p = self.gated()
        args = ('verdict', 'add', '--kind', 'review', '--commit', p.ids['commit'], '--by', 'rita', '--model', STRONG,
                '--result', 'pass', '--tickets', p.ids['ticket'], '--report')
        p.refused(*args, '.method/evidence/reports/absent.md')
        p.write('notes/review.md', 'hors de evidence\n')
        p.refused(*args, 'notes/review.md')
        p.ok(*args, p.report('review'))

    def test_use_verdict_must_judge_every_served_promise(self):
        p = self.gated()
        args = ('verdict', 'add', '--kind', 'use', '--commit', p.ids['commit'], '--by', 'ulla', '--model', STRONG,
                '--result', 'pass', '--report', p.report('use'), '--tickets', p.ids['ticket'], '--means', 'cli')
        self.assertRefusedWith(p, 'R1', *args)  # no --covers
        p.refused(*args, '--covers', 'R2:held')
        p.refused(*args, '--covers', 'R1:failed')
        p.refused(*args, '--covers', 'R1:unseen')
        p.refused(*args, '--covers', 'R1:great')
        self.assertEqual(p.deliveries()['pending'], [])
        p.ok(*args, '--covers', 'R1:partial')

    def test_a_failing_use_verdict_is_recorded_and_blocks_delivery(self):
        p = self.gated()
        p.ok('verdict', 'add', '--kind', 'review', '--commit', p.ids['commit'], '--by', 'rita', '--model', STRONG, '--result', 'pass',
             '--report', p.report('review'), '--tickets', p.ids['ticket'])
        p.ok('verdict', 'add', '--kind', 'use', '--commit', p.ids['commit'], '--by', 'ulla', '--model', STRONG, '--result', 'fail',
             '--report', p.report('use'), '--tickets', p.ids['ticket'], '--covers', 'R1:failed', '--means', 'cli')
        self.assertRefusedWith(p, 'Rule 2', *p.deliver_args())

    def test_verdict_judges_only_open_deliver_tickets(self):
        p = self.gated()
        research = p.add('Chercher', 'research')
        p.refused('verdict', 'add', '--kind', 'review', '--commit', p.ids['commit'], '--by', 'rita', '--model', STRONG,
                  '--result', 'pass', '--report', p.report('review'), '--tickets', research)


class DeliverRules(DeliveryCase):
    def test_delivers_when_every_rule_holds(self):
        p = self.ready()
        out = p.ok(*p.deliver_args())
        self.assertIn('Delivery 1', out)
        self.assertEqual(p.ticket_state(p.ids['ticket'])['status'], 'resolved')
        data = p.deliveries()
        self.assertEqual(len(data['deliveries']), 1)
        delivery = data['deliveries'][0]
        self.assertEqual((delivery['n'], delivery['commit'], delivery['tickets']), (1, p.ids['commit'], [p.ids['ticket']]))
        self.assertEqual(delivery['covers'], {'R1': 'held'})
        resume = p.project()['resume']
        self.assertEqual(resume['next'], 'Construire la recherche')
        self.assertTrue(resume['state'] and resume['how'])
        page = p.status_html()
        self.assertIn('Une note peut être écrite.', page)
        self.assertIn('Écrire une note', page)
        rows = {r['id']: r for r in json.loads(p.ok('vision', 'map'))['promises']}
        self.assertEqual((rows['R1']['state'], rows['R1']['delivery']), ('held', 1))
        self.assertEqual(p.deliveries()['pending'], [])

    def test_no_gate_is_refused(self):
        p = self.ready()
        (p.root / 'evidence' / 'gates' / f'{p.ids["commit"][:12]}.json').unlink()
        self.assertRefusedWith(p, 'Rule 1', *p.deliver_args())
        self.assertEqual(p.ticket_state(p.ids['ticket'])['status'], 'built')

    def test_failing_gate_is_refused(self):
        p = self.ready()
        p.set_gates(('python -c "import sys; sys.exit(1)"',))
        code, result, _ = p.gate(p.ids['commit'])
        self.assertEqual((code, result['result']), (1, 'fail'))
        self.assertRefusedWith(p, ['Rule 1', 'failed'], *p.deliver_args())

    def test_gate_run_under_older_gates_does_not_count(self):
        p = self.ready()
        p.set_gates((PASS_CMD, PASS_CMD))
        self.assertRefusedWith(p, ['Rule 1', 'gates.json'], *p.deliver_args())

    def test_normal_risk_needs_a_review_verdict(self):
        p = self.gated()
        p.ok('verdict', 'add', '--kind', 'use', '--commit', p.ids['commit'], '--by', 'ulla', '--model', STRONG, '--result', 'pass',
             '--report', p.report('use'), '--tickets', p.ids['ticket'], '--covers', 'R1:held', '--means', 'cli')
        self.assertRefusedWith(p, ['Rule 2', 'review'], *p.deliver_args())

    def test_normal_risk_needs_a_use_verdict(self):
        p = self.gated()
        p.ok('verdict', 'add', '--kind', 'review', '--commit', p.ids['commit'], '--by', 'rita', '--model', STRONG, '--result', 'pass',
             '--report', p.report('review'), '--tickets', p.ids['ticket'])
        self.assertRefusedWith(p, ['Rule 2', 'use'], *p.deliver_args())

    def test_judge_who_later_claimed_the_ticket_is_refused(self):
        p = self.ready()
        p.ok('ticket', 'release', p.ids['ticket'], '--by', 'orchestra')
        p.ok('ticket', 'claim', p.ids['ticket'], '--by', 'rita')
        p.ok('ticket', 'built', p.ids['ticket'], '--by', 'rita', '--commit', p.ids['commit'])
        self.assertRefusedWith(p, ['Rule 2', 'rita'], *p.deliver_args())

    def test_high_risk_needs_two_different_judges(self):
        p = self.gated()
        p.ok('ticket', 'update', p.ids['ticket'], '--risk', 'high')
        p.add_verdicts(review_by='jo', use_by='jo')
        self.assertRefusedWith(p, ['Rule 2', 'high'], *p.deliver_args())

    def test_high_risk_with_two_judges_is_delivered(self):
        p = self.gated()
        p.ok('ticket', 'update', p.ids['ticket'], '--risk', 'high')
        p.add_verdicts(review_by='rita', use_by='ulla')
        p.ok(*p.deliver_args())

    def test_normal_risk_same_judge_on_both_verdicts_is_enough(self):
        p = self.gated()
        p.add_verdicts(review_by='jo', use_by='jo')
        p.ok(*p.deliver_args())

    def test_low_risk_is_delivered_on_the_gate_alone(self):
        p = self.gated_low()
        out = p.ok(*p.deliver_args())
        self.assertIn('Low risk', out)
        self.assertIn('contrôle automatique seul', p.status_html())

    def test_report_deleted_after_the_verdict_is_refused(self):
        p = self.ready()
        (p.root / 'evidence' / 'reports' / 'review-rita.md').unlink()
        self.assertRefusedWith(p, 'Rule 4', *p.deliver_args())

    def test_promise_served_but_not_judged_is_refused(self):
        p = self.ready()
        p.ok('ticket', 'update', p.ids['ticket'], '--serves', 'R1', 'P1')
        self.assertRefusedWith(p, ['Rule 4', 'P1'], *p.deliver_args())

    def test_vision_changed_after_the_use_verdict_is_refused(self):
        p = self.ready()
        p.write('Vision.md', p.read('Vision.md').replace('Sobre et rassurant.', 'Sobre, rassurant et coloré.'))
        p.ok('vision', 'record', '--source', 'orchestra', '--note', 'Le ton devient coloré.')
        self.assertRefusedWith(p, ['Rule 4', 'Vision.md'], *p.deliver_args())

    def test_unrecorded_vision_change_is_refused(self):
        p = self.ready()
        p.write('Vision.md', p.read('Vision.md').replace('Sobre et rassurant.', 'Sobre, rassurant et coloré.'))
        self.assertRefusedWith(p, 'Rule 5', *p.deliver_args())

    def test_action_above_the_autonomy_level_is_refused(self):
        p = self.ready()
        self.assertRefusedWith(p, ['Rule 5', 'merge-main'], *p.deliver_args(None, None, 'merge-main', 'main'))

    def test_unread_po_feedback_is_refused(self):
        p = self.ready()
        p.write_inbox('Je préfère un bouton vert.\n')
        self.assertRefusedWith(p, ['Rule 5', 'Retours-PO.md'], *p.deliver_args())

    def test_blocked_ticket_is_refused(self):
        p = self.ready()
        blocker = p.add('Vérifier la licence', 'research')
        p.ok('ticket', 'update', p.ids['ticket'], '--blocked-by', blocker)
        self.assertRefusedWith(p, ['Rule 5', 'Vérifier la licence'], *p.deliver_args())

    def test_never_claimed_ticket_is_refused(self):
        p = self.ready()
        other = p.add('Effacer une note', 'deliver', '--risk', 'low')
        p.refused(*p.deliver_args(other))

    def test_next_is_required(self):
        p = self.ready()
        args = list(p.deliver_args())
        args[args.index('--next') + 1] = '  '
        self.assertRefusedWith(p, 'Rule 6', *args)

    def test_every_unmet_rule_is_listed_in_one_refusal(self):
        p = self.gated()
        (p.root / 'evidence' / 'gates' / f'{p.ids["commit"][:12]}.json').unlink()
        p.write_inbox('PAUSE\n')
        message = p.refused(*p.deliver_args(None, None, 'merge-main', 'main'))
        for fragment in ('Rule 1', 'Rule 2', 'Rule 5', 'Retours-PO.md', 'merge-main', '[1]', '[2]', '[3]', '[4]'):
            self.assertIn(fragment, message)

    def test_low_risk_delivery_needs_a_gate_too(self):
        p = self.gated_low()
        (p.root / 'evidence' / 'gates' / f'{p.ids["commit"][:12]}.json').unlink()
        self.assertRefusedWith(p, 'Rule 1', *p.deliver_args())


class LaterRules(DeliveryCase):
    """Rules added to the reference table: built state, past claimers, names without case, the run state."""

    def judge_is_refused(self, p, name):
        """The name is refused as a judge, either when the verdict is recorded or at delivery."""
        code, out, err = p.run('verdict', 'add', '--kind', 'review', '--commit', p.ids['commit'], '--by', name, '--model', STRONG,
                               '--result', 'pass', '--report', p.report('review'), '--tickets', p.ids['ticket'])
        if code:
            self.assertIn('Rule 2', err + out)
            return
        p.ok('verdict', 'add', '--kind', 'use', '--commit', p.ids['commit'], '--by', 'ulla', '--model', STRONG, '--result', 'pass',
             '--report', p.report('use'), '--tickets', p.ids['ticket'], '--covers', 'R1:held', '--means', 'cli')
        self.assertRefusedWith(p, 'Rule 2', *p.deliver_args())

    def test_ticket_not_built_is_refused(self):
        p = self.gated()
        other = p.add('Effacer une note', 'deliver', '--serves', 'R1')
        p.ok('ticket', 'claim', other, '--by', 'bob')
        p.ok('verdict', 'add', '--kind', 'review', '--commit', p.ids['commit'], '--by', 'rita', '--model', STRONG, '--result', 'pass',
             '--report', p.report('review'), '--tickets', other)
        p.ok('verdict', 'add', '--kind', 'use', '--commit', p.ids['commit'], '--by', 'ulla', '--model', STRONG, '--result', 'pass',
             '--report', p.report('use'), '--tickets', other, '--covers', 'R1:held', '--means', 'cli')
        # Rule 1 row: "Every ticket is built".
        self.assertRefusedWith(p, ['Effacer une note', 'built'], *p.deliver_args(other))

    def test_commit_must_contain_the_commit_where_the_ticket_was_built(self):
        p = self.ready()
        built_at = p.ids['commit']
        elsewhere = p.side_branch('side', f'{built_at}~1', 'other.py', 'print("ailleurs")\n')
        p.ok('gate', 'run', '--commit', elsewhere, '--by', 'gatekeeper')
        self.assertRefusedWith(p, 'Rule 1', *p.deliver_args(None, elsewhere, 'commit-local', 'side'))
        self.assertNotEqual(built_at, elsewhere)

    def test_ref_with_code_beyond_the_commit_is_refused(self):
        p = self.ready()
        p.write('extra.py', 'print("non vérifié")\n')
        p.commit('unverified code on the branch')
        self.assertRefusedWith(p, 'Rule 1', *p.deliver_args())

    def test_name_that_claimed_then_released_cannot_judge(self):
        p = self.gated()
        p.ok('ticket', 'release', p.ids['ticket'], '--by', 'orchestra')
        p.ok('ticket', 'claim', p.ids['ticket'], '--by', 'carl')
        p.ok('ticket', 'built', p.ids['ticket'], '--by', 'carl', '--commit', p.ids['commit'])
        # bob claimed it first and released it: he never judges it.
        self.judge_is_refused(p, 'bob')

    def test_names_are_compared_without_case(self):
        p = self.gated()
        self.judge_is_refused(p, 'BOB')

    def test_high_risk_judges_differing_only_by_case_are_one_name(self):
        p = self.gated()
        p.ok('ticket', 'update', p.ids['ticket'], '--risk', 'high')
        p.add_verdicts(review_by='Jo', use_by='jo')
        self.assertRefusedWith(p, 'Rule 2', *p.deliver_args())

    def test_low_risk_with_a_failing_verdict_is_refused(self):
        p = self.gated_low()
        p.ok('verdict', 'add', '--kind', 'review', '--commit', p.ids['commit'], '--by', 'rita', '--model', STRONG, '--result', 'fail',
             '--report', p.report('review'), '--tickets', p.ids['ticket'])
        self.assertRefusedWith(p, 'Rule 2', *p.deliver_args())

    def test_push_branch_needs_the_pushed_branch(self):
        p = self.ready()
        self.assertRefusedWith(p, 'Rule 1', *p.deliver_args(None, None, 'push-branch', 'main'))
        remote = p.tmp / 'remote.git'
        p.git('init', '-q', '--bare', '--template=', str(remote))
        p.git('remote', 'add', 'origin', str(remote))
        p.git('push', '-q', 'origin', 'main')
        p.ok(*p.deliver_args(None, None, 'push-branch', 'main'))

    def test_low_risk_gate_is_enough_at_every_level(self):
        p = self.gated_low()
        p.ok('autonomy', 'set', 'preprod', '--by', 'Guillaume', '--question', 'Jusqu’où ?', '--quote', 'Jusqu’à la préprod.')
        p.ok(*p.deliver_args(None, None, 'merge-main', 'main'))

    def test_paused_run_refuses_delivery(self):
        p = self.ready()
        p.ok('run', 'start')
        p.ok('run', 'pause', '--reason', 'le PO relit')
        self.assertRefusedWith(p, 'Rule 5', *p.deliver_args())

    def test_stopped_run_refuses_delivery(self):
        p = self.ready()
        p.ok('run', 'start')
        p.ok('run', 'stop', '--reason', 'fin')
        self.assertRefusedWith(p, 'Rule 5', *p.deliver_args())

    def test_risk_cannot_be_lowered_once_built(self):
        p = self.gated()
        p.refused('ticket', 'update', p.ids['ticket'], '--risk', 'low', '--serves')
        self.assertEqual(p.ticket_state(p.ids['ticket'])['risk'], 'normal')

    def test_short_ids_name_the_same_ticket(self):
        p = self.ready()
        self.assertEqual(json.loads(p.ok('ticket', 'show', 'T-1'))['id'], 'T-001')
        p.ok(*p.deliver_args('T-1'))
        self.assertEqual(p.ticket_state('T-001')['status'], 'resolved')

    def test_production_needs_a_use_verdict_by_an_s_or_a_model(self):
        p = self.gated()
        p.add_verdicts(use_model=MID)
        p.ok('autonomy', 'set', 'production', '--by', 'Guillaume', '--question', 'Jusqu’où ?', '--quote', 'Tout.', '--risk-acknowledged')
        self.assertRefusedWith(p, 'Rule', *p.deliver_args(None, None, 'deploy-production', 'https://app.example.invalid',
                                                           '--rollback', 'testé'))

    def test_deployment_needs_the_working_tree_to_be_the_commit(self):
        p = self.ready()
        p.ok('autonomy', 'set', 'preprod', '--by', 'Guillaume', '--question', 'Jusqu’où ?', '--quote', 'Jusqu’à la préprod.')
        p.write('app.py', 'print("modifié sans commit")\n')
        self.assertRefusedWith(p, 'Rule', *p.deliver_args(None, None, 'deploy-preprod', 'https://preprod.example.invalid'))


class VerdictCarry(DeliveryCase):
    def test_verdict_holds_on_a_later_commit_that_changes_only_method_files(self):
        p = self.ready()
        p.ok('fog', 'add', 'Faut-il des étiquettes ?')
        later = p.commit('state only')
        self.assertNotEqual(later, p.ids['commit'])
        p.ok('gate', 'run', '--commit', later, '--by', 'gatekeeper')
        p.ok(*p.deliver_args(None, later))

    def test_verdict_stops_counting_when_code_changes(self):
        p = self.ready()
        p.write('app.py', 'print("bonjour à tous")\n')
        later = p.commit('code change after the verdicts')
        p.ok('gate', 'run', '--commit', later, '--by', 'gatekeeper')
        message = self.assertRefusedWith(p, 'Rule 2', *p.deliver_args(None, later))
        self.assertIn('review', message)
        self.assertIn('use', message)


class BeyondTheBranch(DeliveryCase):
    def preprod(self, p):
        p.ok('autonomy', 'set', 'preprod', '--by', 'Guillaume', '--question', 'Jusqu’où les agents vont-ils seuls ?',
             '--quote', 'Allez jusqu’à la préprod.')

    def test_merge_main_is_delivered_at_preprod(self):
        p = self.ready()
        self.preprod(p)
        p.ok(*p.deliver_args(None, None, 'merge-main', 'main'))

    def test_merge_with_main_history_needs_the_merge_commit_gated(self):
        # Rule 1: "For merge-main, when the main branch had history of its own, the merge commit passes the gate too";
        # "the tool says how many files it brought".
        p = self.ready()
        self.preprod(p)
        merge = p.side_branch('trunk', f'{p.ids["commit"]}~1', 'news.txt', 'Nouveauté de la branche principale.\n', merge='main')
        args = p.deliver_args(None, None, 'merge-main', 'trunk')
        self.assertRefusedWith(p, 'Rule 1', *args)
        p.ok('gate', 'run', '--commit', merge, '--by', 'gatekeeper')
        out = p.ok(*args)
        self.assertRegex(out, r'\b1\b.*file|file.*\b1\b')
        self.assertRegex(p.status_html(), r'\b1\b[^<]*fichier')  # "and the PO's page shows it"

    def test_open_severe_defect_holds_merge_main(self):
        p = self.ready()
        self.preprod(p)
        p.add('Plantage à l’ouverture', 'deliver', '--kind', 'bug', '--severity', 'high')
        self.assertRefusedWith(p, ['Rule 5', 'Plantage à l’ouverture'], *p.deliver_args(None, None, 'merge-main', 'main'))
        p.ok(*p.deliver_args())  # the working branch is not held

    def test_open_critical_defect_holds_deploy_preprod(self):
        p = self.ready()
        self.preprod(p)
        p.add('Données perdues', 'deliver', '--kind', 'bug', '--severity', 'critical')
        self.assertRefusedWith(p, 'Rule 5', *p.deliver_args(None, None, 'deploy-preprod', 'https://preprod.example.invalid'))

    def test_use_test_without_a_required_means_holds_merge_main(self):
        p = self.gated()
        p.ok('means', 'set', 'cli', 'web-ui')
        p.add_verdicts(means=('cli',))
        self.preprod(p)
        self.assertRefusedWith(p, ['Rule 4', 'web-ui'], *p.deliver_args(None, None, 'merge-main', 'main'))
        p.ok(*p.deliver_args())

    def test_deploy_production_needs_a_rollback(self):
        p = self.ready()
        p.ok('autonomy', 'set', 'production', '--by', 'Guillaume', '--question', 'Jusqu’où ?', '--quote', 'Jusqu’en production.',
             '--risk-acknowledged')
        args = p.deliver_args(None, None, 'deploy-production', 'https://app.example.invalid')
        self.assertRefusedWith(p, ['Rule 5', 'rollback'], *args)
        p.ok(*args, '--rollback', 'Redéployer la version précédente, testé le 25/11')
        self.assertEqual(p.project()['deployments']['production']['commit'], p.ids['commit'])


class AfterDelivery(DeliveryCase):
    def test_defects_caught_by_review_or_use_are_listed_as_caught_late(self):
        p = self.ready()
        p.add('Le titre déborde', 'deliver', '--kind', 'bug', '--origin', 'review')
        p.add('Le bouton ne répond pas', 'deliver', '--kind', 'bug', '--origin', 'use')
        p.add('Idée du PO', 'deliver', '--origin', 'PO')
        out = p.ok(*p.deliver_args())
        self.assertIn('Le titre déborde', out)
        self.assertIn('Le bouton ne répond pas', out)
        self.assertNotIn('Idée du PO', out)
        late = p.deliveries()['deliveries'][0]['late']
        self.assertEqual((len(late['review']), len(late['use'])), (1, 1))

    def test_unverified_is_shown_to_the_po(self):
        p = self.ready()
        p.ok(*p.deliver_args(), '--unverified', 'Le rendu sur téléphone n’a pas été vu.')
        self.assertIn('Le rendu sur téléphone n’a pas été vu.', p.status_html())

    def test_delivery_writes_the_cross_tool_journal(self):
        p = self.ready()
        script, record = journal_script(p)
        p.ok('checkpoint', 'set', '--journal', str(script), '--project', 'carnet')
        p.ok(*p.deliver_args(), '--tool', 'Claude Code')
        calls = [json.loads(line) for line in record.read_text(encoding='utf-8').splitlines()]
        self.assertEqual(len(calls), 1)
        self.assertIn('carnet', calls[0])
        self.assertIn('Construire la recherche', calls[0])

    def test_a_delivered_ticket_cannot_be_delivered_again(self):
        p = self.ready()
        p.ok(*p.deliver_args())
        p.refused(*p.deliver_args())


class IntegrityAtDelivery(ProjectCase):
    def setUp(self):
        self.p = self.from_template('delivered', lambda p: p.make_delivered_low())

    def test_signs_on_tests_need_tests_reviewed(self):
        p = self.p
        ticket, commit = p.next_low_ticket(lambda: (p.repo / 'tests' / 'test_app.py').unlink())
        self.assertRefusedWith(p, ['Rule 3', 'tests/test_app.py'], *p.deliver_args(ticket, commit))
        p.ok(*p.deliver_args(ticket, commit), '--tests-reviewed', 'Le fichier testait une fonction supprimée.')

    def test_skip_marker_needs_tests_reviewed(self):
        p = self.p
        ticket, commit = p.next_low_ticket(lambda: p.write('tests/test_app.py', TEST_FILE.replace(
            '    def test_zero', '    @unittest.skip("plus tard")\n    def test_zero')))
        self.assertRefusedWith(p, 'Rule 3', *p.deliver_args(ticket, commit))

    def test_no_sign_no_explanation_needed(self):
        p = self.p
        ticket, commit = p.next_low_ticket(lambda: p.write('README.txt', 'Additionner deux nombres.\n'))
        p.ok(*p.deliver_args(ticket, commit))


def two_low_tickets_gated_before_any_delivery(p):
    """T1 at C1, then T2 at C2 deletes the test file; both gated while nothing was delivered yet."""
    p.git_init()
    p.setup()
    p.write('app.py', 'def add(a, b):\n    return a + b\n')
    p.write('tests/test_app.py', TEST_FILE)
    p.commit('code and tests')
    first = p.add('Documenter', 'deliver', '--risk', 'low')
    p.ok('ticket', 'claim', first, '--by', 'bob')
    p.write('README.txt', 'Additionner.\n')
    c1 = p.commit('readme')
    p.ok('ticket', 'built', first, '--by', 'bob', '--commit', c1)
    p.git('branch', 'one', c1)
    second = p.add('Nettoyer', 'deliver', '--risk', 'low')
    p.ok('ticket', 'claim', second, '--by', 'bob')
    (p.repo / 'tests' / 'test_app.py').unlink()
    c2 = p.commit('tests removed')
    p.ok('ticket', 'built', second, '--by', 'bob', '--commit', c2)
    p.ok('gate', 'run', '--commit', c1, '--by', 'gatekeeper')
    p.ok('gate', 'run', '--commit', c2, '--by', 'gatekeeper')
    p.ids.update(first=first, c1=c1, second=second, c2=c2)


class IntegrityGatedEarly(ProjectCase):
    def test_signs_count_against_the_last_delivery_even_when_the_gate_ran_before_it(self):
        # reference.md: "The gate result lists signs that tests were weakened since the last delivery", and rule 3:
        # "When the gate shows signs on the tests, --tests-reviewed explains each one". At the second delivery the last
        # delivery is C1, and the test file was deleted since C1.
        p = self.from_template('two-low-early-gates', two_low_tickets_gated_before_any_delivery)
        p.ok(*p.deliver_args(p.ids['first'], p.ids['c1'], 'commit-local', 'one'))
        self.assertRefusedWith(p, 'Rule 3', *p.deliver_args(p.ids['second'], p.ids['c2']))


class Autonomy(ProjectCase):
    def setUp(self):
        self.p = self.new()

    def test_default_is_branch(self):
        shown = json.loads(self.p.ok('autonomy', 'show'))
        self.assertEqual(shown['level'], 'branch')
        self.assertEqual(sorted(shown['allowed']), ['commit-local', 'push-branch'])

    def test_above_branch_needs_po_name_question_and_quote(self):
        p = self.p
        p.refused('autonomy', 'set', 'preprod', '--question', 'Jusqu’où ?', '--quote', 'Allez-y.')
        p.refused('autonomy', 'set', 'preprod', '--by', 'Guillaume', '--question', 'Jusqu’où ?')
        p.refused('autonomy', 'set', 'preprod', '--by', 'Guillaume', '--quote', 'Allez-y.')
        self.assertEqual(p.project()['autonomy']['level'], 'branch')
        p.ok('autonomy', 'set', 'preprod', '--by', 'Guillaume', '--question', 'Jusqu’où ?', '--quote', 'Allez-y.')
        autonomy = p.project()['autonomy']
        self.assertEqual((autonomy['level'], autonomy['chosen_by'], autonomy['quote']), ('preprod', 'Guillaume', 'Allez-y.'))
        self.assertIn('merge-main', json.loads(p.ok('autonomy', 'show'))['allowed'])

    def test_production_needs_the_risk_acknowledged(self):
        p = self.p
        p.refused('autonomy', 'set', 'production', '--by', 'Guillaume', '--question', 'Jusqu’où ?', '--quote', 'Tout.')
        p.ok('autonomy', 'set', 'production', '--by', 'Guillaume', '--question', 'Jusqu’où ?', '--quote', 'Tout.', '--risk-acknowledged')
        self.assertIn('deploy-production', json.loads(p.ok('autonomy', 'show'))['allowed'])

    def test_hand_raised_level_is_refused_by_every_command(self):
        state = self.p.project()
        state['autonomy']['level'] = 'production'
        (self.p.root / 'project.json').write_text(json.dumps(state), encoding='utf-8')
        self.p.refused('next')


def delivered_normal(p):
    ready(p)
    p.ok(*p.deliver_args())
    p.commit('state after delivery 1')


class Deploy(DeliveryCase):
    def delivered(self):
        return self.from_template('delivered-normal', delivered_normal)

    def preprod(self, p):
        p.ok('autonomy', 'set', 'preprod', '--by', 'Guillaume', '--question', 'Jusqu’où ?', '--quote', 'Jusqu’à la préprod.')

    def test_check_refused_above_the_level(self):
        p = self.delivered()
        self.assertRefusedWith(p, 'deploy-preprod', 'deploy', 'check', '--target', 'preprod', '--commit', 'HEAD')

    def test_check_and_record_on_the_delivered_code(self):
        p = self.delivered()
        self.preprod(p)
        p.ok('deploy', 'check', '--target', 'preprod', '--commit', 'HEAD')
        p.ok('deploy', 'record', '--target', 'preprod', '--commit', 'HEAD', '--ref', 'https://preprod.example.invalid', '--by', 'orchestra')
        deployment = p.project()['deployments']['preprod']
        self.assertEqual(deployment['commit'], p.head())
        self.assertIn('Préproduction', p.status_html())

    def test_check_refused_on_code_that_was_not_delivered(self):
        p = self.delivered()
        self.preprod(p)
        p.write('app.py', 'print("non livré")\n')
        p.commit('undelivered code')
        p.refused('deploy', 'check', '--target', 'preprod', '--commit', 'HEAD')
        p.refused('deploy', 'record', '--target', 'preprod', '--commit', 'HEAD', '--ref', 'https://x.invalid', '--by', 'orchestra')

    def test_check_refused_while_a_severe_defect_is_open(self):
        p = self.delivered()
        self.preprod(p)
        p.add('Plantage', 'deliver', '--kind', 'bug', '--severity', 'critical')
        p.refused('deploy', 'check', '--target', 'preprod', '--commit', 'HEAD')

    def test_po_green_light_records_one_deployment_without_raising_the_level(self):
        p = self.delivered()
        args = ('deploy', 'record', '--target', 'preprod', '--commit', 'HEAD', '--ref', 'https://preprod.example.invalid', '--by', 'orchestra')
        p.refused(*args)
        p.refused(*args, '--po-said', 'Vas-y, déploie.')  # no --question
        p.ok(*args, '--po-said', 'Vas-y, déploie.', '--question', 'Je déploie en préprod ?')
        state = p.project()
        self.assertEqual(state['autonomy']['level'], 'branch')
        self.assertEqual(state['deployments']['preprod']['quote'], 'Vas-y, déploie.')
        self.assertIn('Vas-y, déploie.', p.status_html())

    def test_production_record_needs_a_rollback(self):
        p = self.delivered()
        p.ok('autonomy', 'set', 'production', '--by', 'Guillaume', '--question', 'Jusqu’où ?', '--quote', 'Tout.', '--risk-acknowledged')
        args = ('deploy', 'record', '--target', 'production', '--commit', 'HEAD', '--ref', 'https://app.example.invalid', '--by', 'orchestra')
        p.refused(*args)
        p.ok(*args, '--rollback', 'Version précédente redéployée en test.')


class Run(ProjectCase):
    def test_start_refused_until_set_up(self):
        p = self.new()
        p.refused('run', 'start', '--deliveries', '2')
        self.assertEqual(p.project()['run']['state'], 'idle')

    def test_start_refused_while_vision_not_accepted(self):
        p = self.new()
        p.ok('init', '--name', 'Carnet')
        p.write_vision()
        p.ok('autonomy', 'set', 'branch')
        p.ok('means', 'set', 'cli')
        p.set_gates()
        p.refused('run', 'start')
        p.accept_vision()
        p.ok('run', 'start')

    def test_start_refused_while_next_still_lists_setup(self):
        # Derived: "run start refused until the project is set up", and next lists "name the project: init" as setup.
        p = self.new()
        p.write_vision()
        p.write_inbox()
        p.accept_vision()
        p.ok('autonomy', 'set', 'branch')
        p.ok('means', 'set', 'cli')
        p.set_gates()
        self.assertIn('init', json.loads(p.ok('next', '--json'))['do'])
        p.refused('run', 'start')

    def test_budget_and_states(self):
        p = self.new()
        p.setup()
        p.refused('run', 'pause', '--reason', 'rien ne tourne')
        p.refused('run', 'start', '--deliveries', '0')
        p.refused('run', 'start', '--until', '2001-01-01')
        p.ok('run', 'start', '--deliveries', '3')
        p.refused('run', 'start')
        p.refused('run', 'resume')
        p.ok('run', 'pause', '--reason', 'le PO relit')
        self.assertIn('Wait', json.loads(p.ok('next', '--json'))['do'])
        p.ok('run', 'resume')
        p.ok('run', 'stop', '--reason', 'fin de journée')
        self.assertEqual(p.project()['run']['state'], 'stopped')
        self.assertRefusedWith(p, '--po-said', 'run', 'start')
        p.ok('run', 'start', '--po-said', 'Repartez pour deux livraisons.', '--deliveries', '2')
        self.assertEqual(p.project()['run']['state'], 'running')


class RunBudget(DeliveryCase):
    def test_budget_of_deliveries_stops_the_run(self):
        p = self.ready()
        p.ok('run', 'start', '--deliveries', '1')
        out = p.ok(*p.deliver_args())
        self.assertIn('budget', out)
        self.assertEqual(p.project()['run']['state'], 'stopped')
        p.refused('run', 'start')
        self.assertIn('Dire si le travail reprend', p.status_html())


if __name__ == '__main__':
    unittest.main()
