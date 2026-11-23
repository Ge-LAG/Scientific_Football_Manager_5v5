"""V8 contracts: routing by model tier, the PO agent, numbered promises, test integrity, proofs and harness entry files."""
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_loop import LoopCase, MODEL

GLM, HAIKU = 'GLM-5.3', 'Claude Haiku 5.5'


class V8Case(LoopCase):
    def setUp(self):
        super().setUp()
        self.configure()
        self.ok('loop', 'start')

    def lot(self, ident='W-001', risk=None):
        item = self.add_item(f'Lot {ident}')
        self.work(ident)
        if risk:
            self.set_risk(ident, risk)
        self.ok('backlog', 'plan', item, '--work', ident)
        return item

    def set_risk(self, ident, risk):
        path = self.root / 'work' / f'{ident}.html'
        path.write_text(path.read_text(encoding='utf-8').replace('data-components="app"', f'data-components="app" data-risk="{risk}"'), encoding='utf-8')
        self.ok('reindex')

    def plan(self, model=MODEL):
        return self.ok('loop', 'advance', '--by', 'orchestrator', '--model', model, '--tester-model', MODEL, '--tester-env', 'test, local', '--tester-means', 'cli')

    def crew(self):
        return {c['role']: c for c in self.state()['loop']['crew']}

    def ledger(self):
        return {e['id']: e for e in json.loads((self.root / 'po.json').read_text(encoding='utf-8'))['entries']}

    def status_page(self):
        return (self.root / 'STATUS.html').read_text(encoding='utf-8')

    def decide(self, ident='new', model=MODEL, kind='in-vision', by='po-agent', extra=()):
        args = ['po', 'decide', ident, '--by', by, '--model', model, '--class', kind, '--choice', 'Garder le brouillon',
                '--why', 'La simplicité passe avant', '--basis', 'P1', *extra]
        if ident == 'new':
            args += ['--text', 'Que faire du brouillon à la fermeture ?']
        return args


class Routing(V8Case):
    def test_every_step_names_its_model(self):
        self.lot()
        self.mandate()
        self.refused('Pass --model', 'loop', 'advance', '--by', 'o', '--no-model', '--tester-model', MODEL, '--tester-env', 'local', '--tester-means', 'cli')

    def test_route_says_where_a_model_fits(self):
        fits = json.loads(self.ok('route', '--model', GLM, '--risk', 'high'))
        self.assertEqual(fits['model']['tier'], 'B')
        self.assertEqual((fits['fits']['implementer'], fits['fits']['auditor'], fits['fits']['explorer']), ('branch-only', 'stop', 'ok'))
        self.assertIn('guided', fits['playbook'])
        self.assertEqual(json.loads(self.ok('route'))['minimum_tier']['po-agent'], 'A')

    def test_high_risk_lot_stops_a_small_implementer_and_reports_a_mid_one(self):
        self.lot(risk='high')
        self.mandate()
        self.assertIn('high risk', self.plan())
        self.assertEqual(self.state()['loop']['risk'], 'high')
        self.set_work_status('W-001', 'review')
        candidate = self.commit('Lot')
        self.refused('Routing stop for the implementer', 'loop', 'advance', '--by', 'dev', '--model', HAIKU, '--candidate', candidate)
        self.ok('loop', 'advance', '--by', 'dev', '--model', GLM, '--harness', 'ZCode, local', '--candidate', candidate)
        member = self.crew()['implementer']
        self.assertEqual((member['model'], member['tier'], member['need'], member['under'], member['harness']), (GLM, 'B', 'A', True, 'ZCode, local'))
        self.assertIn('tenu par GLM-5.3', self.status_page())

    def test_unlisted_model_cannot_hold_a_role(self):
        self.lot()
        self.mandate()
        self.refused('not in the registry', 'loop', 'advance', '--by', 'o', '--model', 'Modele Inconnu', '--tester-model', MODEL, '--tester-env', 'local', '--tester-means', 'cli')

    def test_po_acceptance_lifts_a_stop_for_that_role_only(self):
        self.to_build()
        candidate = self.to_audit()
        self.ok('gate', 'run', '--commit', candidate, '--by', 'auditor')
        self.verdict('AU-001', 'audit')
        audit = ('loop', 'advance', '--by', 'auditor', '--model', HAIKU, '--report', 'AU-001', '--severe-fixed', '0')
        self.refused('Routing stop for the auditor', *audit)
        self.ok('crew', 'accept', '--role', 'implementer', '--model', HAIKU, '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.refused('Routing stop for the auditor', *audit)
        self.ok('crew', 'accept', '--role', 'auditor', '--model', HAIKU, '--by', 'G', '--question', 'Haiku comme auditeur sur la branche ?', '--quote', 'Oui')
        self.ok(*audit)
        self.assertIn('Claude Haiku 5.5 comme auditeur', self.status_page())

    def test_unknown_risk_is_refused(self):
        self.lot(risk='extreme')
        self.refused('data-risk', 'po', 'mandate', '--by', 'po', '--model', MODEL, '--text', 'Intention', '--targets', 'P1')

    def test_brief_bounds_the_context_and_checks_the_routing(self):
        self.lot(risk='high')
        strong = self.ok('brief', 'W-001', '--role', 'implementer', '--model', MODEL)
        self.assertIn('BRIEF · role implementer · lot W-001 · risk high', strong)
        self.assertIn('REF role-implementer', strong)
        self.assertIn('REF W-001', strong)
        self.assertNotIn('REF guided', strong)
        self.assertIn('REF guided', self.ok('brief', 'W-001', '--role', 'implementer', '--model', GLM))
        self.refused('Routing stop for the implementer', 'brief', 'W-001', '--role', 'implementer', '--model', HAIKU)
        tester = self.ok('brief', '--role', 'beta-tester', '--model', MODEL)
        self.assertNotIn('REF W-001', tester)
        self.assertIn('Do not read the source', tester)

    def test_cycle_history_keeps_who_did_what(self):
        self.run_cycle(1)
        self.ok('loop', 'advance', '--by', 'orchestrator', '--note', 'Bilan', '--vision-unchanged', '--tokens', '1200')
        cycle = json.loads((self.root / 'cycles.json').read_text(encoding='utf-8'))['cycles'][0]
        self.assertEqual({c['role'] for c in cycle['crew']}, {'po-agent', 'orchestrator', 'implementer', 'auditor', 'beta-tester'})
        self.assertEqual((cycle['risk'], cycle['tokens']), ('normal', {'orchestrator': 1200}))
        self.assertIn('start', cycle['times'])
        self.assertIn('Qui a fait quoi', self.status_page())


class PoAgent(V8Case):
    def test_plan_needs_a_mandate_with_existing_targets(self):
        self.lot()
        self.refused('states the intention', 'loop', 'advance', '--by', 'o', '--tester-model', MODEL, '--tester-env', 'local', '--tester-means', 'cli')
        self.refused('Unknown vision ids: P9', 'po', 'mandate', '--by', 'po', '--model', MODEL, '--text', 'Intention', '--targets', 'P9')
        self.refused('Name the promises', 'po', 'mandate', '--by', 'po', '--model', MODEL, '--text', 'Intention')
        self.mandate('R1', 'P1')
        self.plan()
        self.assertEqual(json.loads(self.ok('next'))['mandate']['targets'], ['R1', 'P1'])
        self.assertIn('Ce cycle rend le parcours utilisable.', self.status_page())

    def test_mandate_is_stated_again_when_the_risk_changes(self):
        self.lot()
        self.mandate()
        self.set_risk('W-001', 'high')
        self.refused('State the mandate again', 'loop', 'advance', '--by', 'o', '--tester-model', MODEL, '--tester-env', 'local', '--tester-means', 'cli')

    def test_weak_model_cannot_state_the_mandate(self):
        self.lot()
        self.refused('Routing stop for the po-agent', 'po', 'mandate', '--by', 'po', '--model', HAIKU, '--text', 'Intention', '--targets', 'P1')

    def test_question_is_filed_then_decided_with_a_basis(self):
        self.assertIn('PD-001 filed', self.ok('po', 'ask', '--by', 'dev', '--work', 'W-001', '--text', 'Que faire du brouillon ?'))
        self.assertTrue(any('PD-001' in line for line in json.loads(self.ok('next'))['attention']))
        self.refused('No basis, no decision', 'po', 'decide', 'PD-001', '--by', 'po', '--model', MODEL, '--class', 'in-vision', '--choice', 'X', '--why', 'Y', '--basis', ' ')
        self.ok(*self.decide('PD-001'))
        entry = self.ledger()['PD-001']
        self.assertEqual((entry['status'], entry['kind'], entry['basis'], entry['tier']), ('decided', 'in-vision', 'P1', 'S'))
        self.assertIn('Garder le brouillon', self.status_page())
        self.assertIn('PD-001', self.ok('po', 'decisions', '--status', 'decided'))

    def test_mid_model_decides_inside_the_vision_only(self):
        self.assertIn('working branch only', self.ok(*self.decide(model=GLM)))
        self.refused('needs tier A or better', *self.decide(model=GLM, kind='vision-silent'))
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.refused('Routing stop for the po-agent', *self.decide(model=GLM))

    def test_vision_silent_choice_must_enter_the_vision(self):
        self.run_cycle(1)
        self.ok(*self.decide(kind='vision-silent'))
        self.assertIn('relire 1 décision', self.status_page())
        self.refused('decided what Vision.md did not cover', 'loop', 'advance', '--by', 'orchestrator', '--note', 'Bilan', '--vision-unchanged')
        path = self.repo / 'Vision.md'
        text = path.read_text(encoding='utf-8')
        path.write_text(text.replace('### Pistes retenues', 'Hypothèse (PD-001) : le brouillon est gardé à la fermeture.\n\n### Pistes retenues'), encoding='utf-8')
        self.ok('vision', 'record', '--source', 'PD-001', '--note', 'Hypothèse sur le brouillon')
        self.ok('loop', 'advance', '--by', 'orchestrator', '--note', 'Bilan')
        self.assertEqual(json.loads(self.ok('vision', 'depth'))['hypotheses'], 1)

    def test_irreversible_choice_outside_the_vision_goes_to_the_po(self):
        self.refused('belongs to the PO', *self.decide(kind='vision-silent', extra=('--irreversible',)))
        self.ok('po', 'ask', '--by', 'dev', '--text', 'Supprimer les anciens comptes ?')
        self.assertIn('escalated to the PO as PO-1', self.ok('po', 'escalate', 'PD-001', '--by', 'po', '--text', 'Faut-il supprimer les anciens comptes ? Je recommande non.'))
        self.assertIn('PD-001', self.ok('po', 'list'))
        self.refused('no longer the PO agent', *self.decide('PD-001'))
        self.ok('po', 'answer', 'PD-001', '--quote', 'Non, on les garde')
        self.assertEqual(self.ledger()['PD-001']['by'], 'PO')
        self.assertIn('Nothing waits', self.ok('po', 'list'))

    def test_cycle_does_not_close_with_an_open_question(self):
        self.run_cycle(1)
        self.ok('po', 'ask', '--by', 'tester', '--text', 'Le résultat partiel est-il acceptable ?')
        self.refused('Product questions still open: PD-001', 'loop', 'advance', '--by', 'orchestrator', '--note', 'Bilan', '--vision-unchanged')
        self.ok(*self.decide('PD-001'))
        self.ok('loop', 'advance', '--by', 'orchestrator', '--note', 'Bilan', '--vision-unchanged')
        cycle = json.loads((self.root / 'cycles.json').read_text(encoding='utf-8'))['cycles'][0]
        self.assertEqual(cycle['po_decisions'], 1)

    def test_implementer_does_not_settle_its_own_product_question(self):
        self.to_build()
        self.to_audit()
        self.refused('does not settle product questions', *self.decide(by='dev'))

    def test_po_overturns_or_confirms_a_decision(self):
        self.ok(*self.decide())
        self.refused('exact words', 'po', 'overrule', 'PD-001', '--quote', ' ')
        self.ok('po', 'confirm', 'PD-001', '--quote', 'Oui, très bien')
        self.assertIn('confirmée par vous', self.status_page())
        self.ok('po', 'overrule', 'PD-001', '--quote', 'Non, on supprime le brouillon')
        self.assertEqual(self.ledger()['PD-001']['status'], 'overruled')
        self.assertIn('annulée par vous', self.status_page())


class Promises(V8Case):
    def reach_betatest(self, *targets):
        self.lot()
        self.mandate(*targets)
        self.plan()
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        self.add_evidence('W-001', candidate)
        self.ok('close', 'W-001', '--candidate', candidate, '--environment', 'local')
        return candidate

    def judge(self, covers):
        self.verdict('BT-001', 'betatest', covers=covers)
        return ('loop', 'advance', '--by', 'tester', '--report', 'BT-001')

    def test_every_targeted_promise_is_judged_and_held(self):
        self.reach_betatest('R1', 'P1')
        self.refused('Missing: P1', *self.judge('R1:held'))
        self.refused('cannot pass: P1 (failed)', *self.judge('R1:held P1:failed'))
        self.refused('cannot pass: R1 (unseen)', *self.judge('R1:unseen P1:held'))
        self.refused('does not define: P9', *self.judge('R1:held P1:held P9:held'))
        self.refused('not ID:state', *self.judge('R1=held P1:held'))
        self.ok(*self.judge('R1:held P1:partial'))

    def test_map_and_status_show_the_vision_promise_by_promise(self):
        self.reach_betatest('P1')
        self.ok(*self.judge('P1:partial'))
        self.ok('loop', 'advance', '--by', 'orchestrator', '--action', 'commit-local', '--ref', 'HEAD')
        self.ok('loop', 'advance', '--by', 'orchestrator', '--note', 'Bilan', '--vision-unchanged')
        view = json.loads(self.ok('vision', 'map'))
        self.assertEqual((view['never_observed'], view['not_held'], view['without_replay']), (['R1'], ['P1'], ['P1']))
        page = self.status_page()
        self.assertIn('<td>P1</td><td>partiel</td>', page)
        self.assertIn('<td>R1</td><td>jamais observé</td>', page)
        self.assertTrue(any('R1 (never' in line for line in json.loads(self.ok('next'))['attention']))

    def test_objective_is_not_claimed_while_a_result_is_not_held(self):
        for cycle in (1, 2):
            item = self.lot(f'W-00{cycle}')
            self.mandate()
            self.plan()
            candidate = self.to_audit(f'W-00{cycle}')
            self.to_betatest(candidate, cycle)
            self.verdict(f'BT-00{cycle}', 'betatest', covers='R1:partial P1:held')
            self.add_evidence(f'W-00{cycle}', candidate)
            self.ok('close', f'W-00{cycle}', '--candidate', candidate, '--environment', 'local')
            self.ok('loop', 'advance', '--by', 'tester', '--report', f'BT-00{cycle}')
            self.ok('loop', 'advance', '--by', 'orchestrator', '--action', 'commit-local', '--ref', 'HEAD')
            out = self.ok('loop', 'advance', '--by', 'orchestrator', '--note', 'Bilan', '--vision-unchanged')
        self.assertIn('never observed as held: R1', out)
        loop = self.state()['loop']
        self.assertEqual((loop['state'], loop['reason']), ('stopped', 'results-open'))

    def test_depth_counts_what_the_vision_gives(self):
        depth = json.loads(self.ok('vision', 'depth'))
        self.assertEqual((depth['results'], depth['journeys'], depth['missing_sections'], depth['hypotheses']), (['R1'], ['P1'], [], 0))
        self.assertTrue(any('Fewer than 3 numbered results' in line for line in depth['advice']))


class Unnumbered(LoopCase):
    def test_vision_without_numbered_promises_cannot_be_accepted(self):
        self.ok('vision', 'init')
        path = self.repo / 'Vision.md'
        text = path.read_text(encoding='utf-8').replace('À_COMPLÉTER', 'Texte réel')
        path.write_text(text.replace('R1. Texte réel', 'Texte réel').replace('P1. Texte réel', 'Texte réel'), encoding='utf-8')
        self.ok('autonomy', 'set', 'branch')
        self.refused('numbered promises', 'vision', 'accept', '--by', 'Guillaume', '--quote', 'Oui')


class Integrity(V8Case):
    def first_cycle_with_tests(self):
        tests = self.repo / 'tests'
        tests.mkdir()
        (tests / 'test_app.py').write_text('import app\n\n\ndef test_value():\n    assert app.VALUE\n    assert isinstance(app.VALUE, str)\n', encoding='utf-8')
        self.run_cycle(1)
        self.ok('loop', 'advance', '--by', 'orchestrator', '--note', 'Bilan', '--vision-unchanged')

    def test_first_cycle_has_nothing_to_compare(self):
        self.to_build()
        candidate = self.to_audit()
        gate = json.loads(self.ok('gate', 'run', '--commit', candidate, '--by', 'auditor'))
        self.assertEqual(gate['integrity'], {'base': None, 'flags': 0})

    def test_weakened_tests_are_flagged_and_the_auditor_must_explain(self):
        self.first_cycle_with_tests()
        self.to_build('W-002')
        (self.repo / 'tests' / 'test_app.py').write_text('import app\nimport pytest\n\n\n@pytest.mark.skip\ndef test_value():\n    assert app.VALUE\n', encoding='utf-8')
        candidate = self.to_audit('W-002')
        gate = json.loads(self.ok('gate', 'run', '--commit', candidate, '--by', 'auditor'))
        self.assertEqual((gate['integrity']['skips_added'], gate['integrity']['assertions_removed'], gate['integrity']['flags']),
                         (['tests/test_app.py'], ['tests/test_app.py'], 2))
        self.verdict('AU-002', 'audit')
        audit = ('loop', 'advance', '--by', 'auditor', '--report', 'AU-002', '--severe-fixed', '0')
        self.refused('tests were weakened', *audit)
        self.ok(*audit, '--tests-reviewed', 'Le test de type est remplacé par le contrôle de types')
        self.assertEqual(self.state()['loop']['reports']['integrity']['flags'], 2)

    def test_deleted_test_file_is_flagged(self):
        self.first_cycle_with_tests()
        self.to_build('W-002')
        (self.repo / 'tests' / 'test_app.py').unlink()
        candidate = self.to_audit('W-002')
        gate = json.loads(self.ok('gate', 'run', '--commit', candidate, '--by', 'auditor'))
        self.assertEqual(gate['integrity']['deleted_tests'], ['tests/test_app.py'])

    def test_policy_requires_the_promised_kinds_of_check(self):
        check = {'name': 'import', 'command': 'python -c "import app"'}
        self.gates([check], policy={'normal': ['unit']})
        self.lot()
        self.mandate()
        self.refused('promises these kinds of check at normal risk and declares none: unit', 'loop', 'advance', '--by', 'o',
                     '--tester-model', MODEL, '--tester-env', 'local', '--tester-means', 'cli')
        self.gates([dict(check, kind='unit')], policy={'normal': ['unit']})
        self.plan()

    def test_unknown_check_kind_is_refused(self):
        self.gates([{'name': 'import', 'kind': 'vibes', 'command': 'python -c "import app"'}])
        self.lot()
        self.mandate()
        self.refused('unknown kind', 'loop', 'advance', '--by', 'o', '--tester-model', MODEL, '--tester-env', 'local', '--tester-means', 'cli')


class Proof(LoopCase):
    def setUp(self):
        super().setUp()
        self.configure()
        self.red = self.commit('before the fix')
        (self.repo / 'app.py').write_text('VALUE = 2\n', encoding='utf-8')
        (self.repo / 'tests').mkdir()
        (self.repo / 'tests' / 'check_value.py').write_text('import sys\nsys.path.insert(0, ".")\nimport app\nsys.exit(0 if app.VALUE == 2 else 1)\n', encoding='utf-8')
        self.green = self.commit('fix with its test')

    def proof(self, *extra, cmd='python tests/check_value.py', tests=('tests/check_value.py',)):
        return ('proof', 'run', '--red', self.red, '--green', self.green, '--cmd', cmd, '--tests', *tests, '--by', 'dev', *extra)

    def test_test_fails_before_the_fix_and_passes_with_it(self):
        self.ok('loop', 'start')
        item = self.add_item('Valeur fausse', type_='bug', origin='BT-001', severity='high')
        result = json.loads(self.ok(*self.proof('--item', item)))
        self.assertEqual((result['result'], result['sides']['green']['exit_code']), ('proved', 0))
        self.assertNotEqual(result['sides']['red']['exit_code'], 0)
        self.assertEqual(self.items()[-1]['proof'], f'evidence/proofs/{self.green[:12]}-{item.lower()}.json')
        self.assertTrue((self.root / self.items()[-1]['proof']).exists())

    def test_test_that_passes_on_the_old_code_proves_nothing(self):
        code, out, _ = self.cli(*self.proof(cmd='python -c "import app"', tests=()))
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(out)['result'], 'not-proved')

    def test_red_comes_before_green(self):
        self.refused('red must be an ancestor of green', 'proof', 'run', '--red', self.green, '--green', self.red, '--cmd', 'python -c "import app"', '--by', 'dev')


class Harness(LoopCase):
    def test_registry_lists_the_tools_and_finds_them_by_alias(self):
        listing = self.ok('harness', 'list')
        for name in ('Claude Code', 'Codex', 'ZCode', 'DeepSeek Harness', 'Mistral Vibe', 'OpenCode', 'Cursor', 'Devin'):
            self.assertIn(name, listing)
        self.assertEqual(json.loads(self.ok('harness', 'show', 'vibe cli'))['name'], 'Mistral Vibe')
        self.refused('Unknown harness', 'harness', 'show', 'Outil Inconnu')

    def test_entry_writes_a_pointer_and_never_rewrites(self):
        self.assertIn('AGENTS.md', self.ok('harness', 'entry', 'Codex'))
        self.assertFalse((self.repo / 'AGENTS.md').exists())
        self.assertIn('Created AGENTS.md', self.ok('harness', 'entry', 'Codex', '--write'))
        self.assertIn('already points', self.ok('harness', 'entry', 'Devin', '--write'))
        (self.repo / 'CLAUDE.md').write_text('# Règles du projet\n\nNe pas toucher.\n', encoding='utf-8')
        self.ok('harness', 'entry', 'Claude Code', '--write')
        text = (self.repo / 'CLAUDE.md').read_text(encoding='utf-8')
        self.assertTrue(text.startswith('# Règles du projet\n\nNe pas toucher.\n'))
        self.assertIn('.method/START.html', text)
        self.ok('harness', 'entry', 'Cursor', '--write')
        self.assertTrue((self.repo / '.cursor' / 'rules' / 'method.mdc').read_text(encoding='utf-8').startswith('---\n'))


class UpgradeFromV7(LoopCase):
    def to_v7(self, **loop):
        p = self.state()
        for key in ('risk', 'crew', 'mandate'):
            p['loop'].pop(key)
        p['loop'].update(loop)
        p.update(schema_version=2, method_version='7.1.1')
        (self.root / 'project.json').write_text(json.dumps(p), encoding='utf-8')
        registry = json.loads((self.root / 'models.json').read_text(encoding='utf-8'))
        mine = {'schema_version': 1, 'reviewed_on': '2026-10-31', 'review_every_days': 30, 'caution': '', 'required_means': ['web-ui'],
                'models': [registry['models'][0], {'name': 'Modele Maison', 'tier': 'B', 'aliases': [], 'source': 'https://example.test', 'note': ''}],
                'acceptances': [{'model': 'GLM-5.3', 'missing': [], 'level': 'branch', 'by': 'G', 'question': 'Q', 'quote': 'Oui', 'date': '2026-11-01'}]}
        (self.root / 'testers.json').write_text(json.dumps(mine), encoding='utf-8')
        (self.root / 'po.json').unlink()

    def test_v7_project_keeps_its_registry_choices(self):
        self.to_v7()
        self.refused('V7 schema; run the upgrade', 'state')
        self.assertIn('Upgraded from V7', self.ok('upgrade'))
        registry = json.loads((self.root / 'models.json').read_text(encoding='utf-8'))
        self.assertEqual((registry['required_means'], registry['acceptances'][0]['role']), (['web-ui'], 'beta-tester'))
        self.assertIn('Modele Maison', [m['name'] for m in registry['models']])
        self.assertFalse((self.root / 'testers.json').exists())
        self.assertTrue((self.root / 'po.json').exists())
        p = self.state()
        self.assertEqual((p['schema_version'], p['loop']['crew'], p['autonomy']['level']), (3, [], 'branch'))
        self.ok('validate')

    def test_v7_cycle_in_progress_is_finished_first(self):
        self.to_v7(state='running', step='audit', cycle=3)
        self.refused('A V7 cycle is in progress', 'upgrade')


if __name__ == '__main__':
    unittest.main()
