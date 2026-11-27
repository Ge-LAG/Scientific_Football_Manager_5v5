"""End-to-end loop contracts, run in a real Git repository with the kit installed as .method."""
import contextlib
from datetime import date
import importlib.util
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('method', ROOT / 'tools' / 'method.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
TODAY = date.today().isoformat()
MODEL = 'Claude Opus 5.5'


class LoopCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='method-loop-')
        self.repo = Path(self.tmp.name) / 'app'
        self.repo.mkdir()
        self.root = self.repo / '.method'
        shutil.copytree(ROOT, self.root, ignore=shutil.ignore_patterns('__pycache__', '.method-*', 'evidence'))
        self.git('init', '-q')
        (self.repo / 'app.py').write_text('VALUE = 1\n', encoding='utf-8')
        self.commit('initial')
        self.ok('reindex')

    def tearDown(self):
        subprocess.run(['git', '-C', str(self.repo), 'worktree', 'prune'], capture_output=True)
        self.tmp.cleanup()

    def git(self, *args):
        done = subprocess.run(['git', '-C', str(self.repo), '-c', 'user.name=t', '-c', 'user.email=t@example.test', *args],
                              capture_output=True, text=True, check=True)
        return done.stdout.strip()

    def commit(self, message):
        self.git('add', '-A')
        self.git('commit', '-q', '--allow-empty', '-m', message)
        return self.git('rev-parse', 'HEAD')

    def cli(self, *args):
        # Every step names its model; tests that care pass their own.
        if args[:2] == ('loop', 'advance') and '--model' not in args and '--no-model' not in args:
            args = (*args, '--model', MODEL)
        args = tuple(a for a in args if a != '--no-model')
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = m.main(['--root', str(self.root), *args])
        return code, out.getvalue(), err.getvalue()

    def ok(self, *args):
        code, out, err = self.cli(*args)
        self.assertEqual(code, 0, f'{args}: {err}')
        return out

    def refused(self, fragment, *args):
        code, out, err = self.cli(*args)
        self.assertEqual(code, 1, f'{args} should fail: {out}')
        self.assertIn(fragment, err)

    def state(self):
        return json.loads((self.root / 'project.json').read_text(encoding='utf-8'))

    def edit_state(self, **fields):
        p = self.state()
        p.update(fields)
        (self.root / 'project.json').write_text(json.dumps(p, ensure_ascii=False, indent=2), encoding='utf-8')

    def items(self):
        return json.loads((self.root / 'backlog.json').read_text(encoding='utf-8'))['items']

    def write_vision(self):
        self.ok('vision', 'init')
        path = self.repo / 'Vision.md'
        path.write_text(path.read_text(encoding='utf-8').replace('À_COMPLÉTER', 'Texte réel'), encoding='utf-8')

    def gates(self, checks=None, **extra):
        data = {'schema_version': 1, 'checkout': 'clean', 'setup': [], **extra,
                'checks': checks if checks is not None else [{'name': 'import', 'command': 'python -c "import app"'}]}
        (self.root / 'gates.json').write_text(json.dumps(data), encoding='utf-8')

    def configure(self, autonomy=('branch',)):
        self.write_vision()
        self.ok('autonomy', 'set', *autonomy)
        self.ok('vision', 'accept', '--by', 'Guillaume', '--quote', 'Oui, c’est bien ça')
        self.gates()
        self.ok('tester', 'require', 'cli')
        for rel in ('docs/profile.html', 'docs/roadmap.html'):
            path = self.root / rel
            path.write_text(path.read_text(encoding='utf-8').replace('TO_CONFIGURE', 'Observed').replace('data-status="draft"', 'data-status="active"'), encoding='utf-8')
        self.edit_state(template=False)
        self.ok('reindex')

    def work(self, ident='W-001', status='ready'):
        path = self.root / 'work' / f'{ident}.html'
        path.write_text(
            f'<!doctype html><html lang="en"><head><title>x</title></head><body><article data-method id="{ident}" data-title="{ident}" '
            f'data-summary="Lot" data-tags="lot" data-kind="work" data-status="{status}" data-owner="agent" data-revision="1" data-components="app">'
            f'<h1>{ident}</h1><p data-criterion="A1">It works.</p></article></body></html>', encoding='utf-8')
        self.ok('reindex')

    def set_work_status(self, ident, status):
        path = self.root / 'work' / f'{ident}.html'
        text = path.read_text(encoding='utf-8')
        path.write_text(text.replace('data-status="ready"', f'data-status="{status}"').replace('data-status="active"', f'data-status="{status}"'), encoding='utf-8')
        self.ok('reindex')

    def add_item(self, title, type_='roadmap', origin='roadmap', **options):
        args = ['backlog', 'add', '--type', type_, '--title', title, '--origin', origin]
        if type_ == 'roadmap' and 'vision' not in options:
            options['vision'] = 'Parcours'
        for key, value in options.items():
            args += ['--' + key.replace('_', '-'), value] if value is not True else ['--' + key.replace('_', '-')]
        self.ok(*args)
        return self.items()[-1]['id']

    def verdict(self, ident, kind, verdict='pass', candidate=None, vision=None, covers='R1:held P1:held'):
        attrs = f'data-candidate="{candidate or self.state()["loop"]["candidate"]}" data-verdict="{verdict}"'
        if kind == 'betatest':
            attrs += f' data-vision-sha="{vision or self.state()["loop"]["vision_frozen"]}" data-covers="{covers}"'
        path = self.root / 'records' / f'{ident}.html'
        path.parent.mkdir(exist_ok=True)
        path.write_text(
            f'<!doctype html><html lang="fr"><head><title>x</title></head><body><article data-method id="{ident}" data-title="{ident}" '
            f'data-summary="Rapport" data-tags="rapport" data-kind="{kind}" data-status="review" data-owner="agent" data-revision="1" {attrs}>'
            f'<h1>{ident}</h1><p>Observé.</p></article></body></html>', encoding='utf-8')
        self.ok('reindex')

    def add_evidence(self, ident, candidate):
        path = self.root / 'work' / f'{ident}.html'
        evidence = (f'<p data-evidence-for="A1" data-result="pass" data-check="gate run" data-by="tester" data-date="{TODAY}" '
                    f'data-ref="https://example.test/run">Observed on {candidate[:12]}.</p></article>')
        path.write_text(path.read_text(encoding='utf-8').replace('</article>', evidence, 1), encoding='utf-8')
        self.ok('reindex')

    def to_build(self, ident='W-001', item=None):
        item = item or self.add_item(f'Lot {ident}')
        self.work(ident)
        self.ok('backlog', 'plan', item, '--work', ident)
        self.mandate()
        self.ok('loop', 'advance', '--by', 'orchestrator', '--tester-model', 'Claude Opus 5.5', '--tester-env', 'test, local', '--tester-means', 'cli')
        return item

    def mandate(self, *targets, model=MODEL):
        return self.ok('po', 'mandate', '--by', 'po-agent', '--model', model, '--text', 'Ce cycle rend le parcours utilisable.',
                       '--targets', *(targets or ('P1',)))

    def to_audit(self, ident='W-001'):
        self.set_work_status(ident, 'review')
        (self.repo / 'app.py').write_text(f'VALUE = "{ident}"\n', encoding='utf-8')
        candidate = self.commit(f'Lot {ident}')
        self.ok('loop', 'advance', '--by', 'dev', '--candidate', candidate)
        return candidate

    def to_betatest(self, candidate, cycle):
        self.ok('gate', 'run', '--commit', candidate, '--by', 'auditor')
        self.verdict(f'AU-{cycle:03d}', 'audit')
        self.ok('loop', 'advance', '--by', 'auditor', '--report', f'AU-{cycle:03d}', '--severe-fixed', '0')

    def to_integrate(self, candidate, cycle, ident='W-001', judge=MODEL):
        self.verdict(f'BT-{cycle:03d}', 'betatest')
        self.add_evidence(ident, candidate)
        self.ok('close', ident, '--candidate', candidate, '--environment', 'local')
        self.ok('loop', 'advance', '--by', 'tester', '--model', judge, '--report', f'BT-{cycle:03d}')

    def run_cycle(self, cycle, ident=None):
        ident = ident or f'W-{cycle:03d}'
        self.to_build(ident)
        candidate = self.to_audit(ident)
        self.to_betatest(candidate, cycle)
        self.to_integrate(candidate, cycle, ident)
        self.ok('loop', 'advance', '--by', 'orchestrator', '--action', 'commit-local', '--ref', 'HEAD')
        return candidate


class Adoption(LoopCase):
    def test_start_needs_autonomy_vision_gates_and_configuration(self):
        self.refused('Ask the PO to choose the autonomy', 'loop', 'start')
        self.ok('autonomy', 'set', 'branch')
        self.refused('not accepted', 'loop', 'start')
        self.write_vision()
        self.ok('vision', 'accept', '--by', 'Guillaume', '--quote', 'Oui')
        self.refused('gates.json', 'loop', 'start')
        self.gates()
        self.refused('tester require', 'loop', 'start')
        self.ok('tester', 'require', 'cli')
        self.refused('template=false', 'loop', 'start')

    def test_vision_with_placeholders_cannot_be_accepted(self):
        self.ok('vision', 'init')
        self.refused('À_COMPLÉTER', 'vision', 'accept', '--by', 'Guillaume', '--quote', 'Oui')

    def test_vision_init_never_overwrites(self):
        self.ok('vision', 'init')
        path = self.repo / 'Vision.md'
        path.write_text('Déjà écrit', encoding='utf-8')
        self.assertIn('Nothing', self.ok('vision', 'init'))
        self.assertEqual(path.read_text(encoding='utf-8'), 'Déjà écrit')

    def test_project_ready_requires_the_po_moments(self):
        self.configure()
        self.assertEqual(self.cli('validate', '--project-ready')[0], 0)
        self.edit_state(autonomy={'level': 'branch', 'chosen_by': None, 'chosen_on': None, 'quote': None})
        self.ok('reindex')
        self.refused('Autonomy level not chosen', 'validate', '--project-ready')

    def test_next_guides_a_fresh_agent(self):
        self.assertIn('autonomy level', json.loads(self.ok('next'))['do'])
        self.configure()
        self.assertIn('loop start', json.loads(self.ok('next'))['do'])
        self.ok('loop', 'start')
        step = json.loads(self.ok('next'))
        self.assertEqual((step['step'], step['role']), ('plan', 'orchestrator'))


class CleanCheckout(LoopCase):
    def test_validate_context_and_search_work_in_a_clean_checkout(self):
        self.configure()
        self.commit('configured')
        other = Path(self.tmp.name) / 'copy'
        self.git('worktree', 'add', '--detach', str(other), 'HEAD')
        original, self.root = self.root, other / '.method'
        try:
            self.assertEqual(self.cli('validate', '--project-ready')[0], 0)
            self.assertEqual(self.cli('context')[0], 0)
            self.assertEqual(self.cli('search', 'loop')[0], 0)
            self.assertEqual(self.cli('read', 'core')[0], 0)
            page = other / '.method' / 'docs' / 'core.html'
            page.write_text(page.read_text(encoding='utf-8').replace('Agents deliver', 'Agents provide'), encoding='utf-8')
            self.assertEqual(self.cli('search', 'loop')[0], 1)
            self.assertEqual(self.cli('validate')[0], 1)
        finally:
            self.root = original
            self.git('worktree', 'remove', '--force', str(other))

    def test_crlf_checkout_is_the_same_content(self):
        self.ok('reindex')
        page = self.root / 'docs' / 'core.html'
        page.write_bytes(page.read_bytes().replace(b'\n', b'\r\n'))
        self.assertEqual(self.cli('read', 'core')[0], 0)
        self.assertEqual(self.cli('search', 'loop')[0], 0)
        self.assertEqual(self.cli('validate')[0], 0)


class Autonomy(LoopCase):
    def test_default_is_branch_and_higher_levels_need_the_po(self):
        self.ok('autonomy', 'set', 'branch')
        self.assertEqual(self.state()['autonomy']['chosen_by'], 'default')
        self.refused('cannot choose it', 'autonomy', 'set', 'preprod')
        self.refused('Production is risky', 'autonomy', 'set', 'production', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.ok('autonomy', 'set', 'production', '--by', 'G', '--question', 'Q', '--quote', 'Oui', '--risk-acknowledged')

    def test_hand_edited_level_is_rejected(self):
        self.edit_state(autonomy={'level': 'production', 'chosen_by': None, 'chosen_on': None, 'quote': None})
        self.refused('only the PO', 'reindex')

    def test_integration_action_must_fit_the_level(self):
        self.configure()
        self.ok('loop', 'start')
        self.to_build()
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        self.to_integrate(candidate, 1)
        self.refused('exceeds the autonomy level', 'loop', 'advance', '--by', 'o', '--action', 'merge-main', '--ref', 'main')
        self.refused('exceeds the autonomy level', 'loop', 'advance', '--by', 'o', '--action', 'deploy-production', '--ref', 'prod')
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.refused('exceeds the autonomy level', 'loop', 'advance', '--by', 'o', '--action', 'deploy-production', '--ref', 'prod')
        self.refused('plain commit', 'loop', 'advance', '--by', 'o', '--action', 'merge-main', '--ref', candidate)
        self.ok('loop', 'advance', '--by', 'o', '--action', 'merge-main', '--ref', self.git('rev-parse', '--abbrev-ref', 'HEAD'))


class Cycle(LoopCase):
    def test_loop_reaches_objective_after_two_clean_cycles(self):
        self.configure()
        self.ok('loop', 'start')
        self.run_cycle(1)
        self.ok('vision', 'record', '--source', 'BT-001', '--note', 'Parcours précisé')
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Premier lot livré', '--vision-unchanged')
        self.assertEqual(self.state()['loop']['state'], 'running')
        self.assertEqual(self.items()[0]['status'], 'done')
        self.run_cycle(2)
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Stable', '--vision-unchanged')
        loop = self.state()['loop']
        self.assertEqual((loop['state'], loop['reason']), ('done', 'objective'))
        cycles = json.loads((self.root / 'cycles.json').read_text(encoding='utf-8'))['cycles']
        self.assertEqual([c['cycle'] for c in cycles], [1, 2])
        page = (self.root / 'STATUS.html').read_text(encoding='utf-8')
        self.assertIn('objectif atteint', page)
        self.assertIn('Parcours précisé', page)
        self.assertEqual(self.cli('validate', '--project-ready')[0], 0)

    def test_new_severe_defect_resets_stability(self):
        self.configure()
        self.ok('loop', 'start')
        self.run_cycle(1)
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Un', '--vision-unchanged')
        bug = self.add_item('Perte de données', 'bug', 'BT-001', severity='critical')
        self.ok('backlog', 'update', bug, '--status', 'open')
        self.to_build('W-002', bug)
        candidate = self.to_audit('W-002')
        self.to_betatest(candidate, 2)
        self.to_integrate(candidate, 2, 'W-002')
        self.ok('loop', 'advance', '--by', 'o', '--action', 'commit-local', '--ref', 'HEAD')
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Deux', '--vision-unchanged')
        self.assertEqual(self.state()['loop']['clean_streak'], 0)
        self.assertEqual(self.state()['loop']['state'], 'running')

    def test_status_is_truthful_after_the_loop_stops(self):
        self.configure()
        self.ok('loop', 'start')
        self.assertIn('tout continue sans vous', self.ok('status'))
        self.ok('loop', 'stop', '--reason', 'Demande du PO')
        self.assertIn('la boucle est arrêtée', self.ok('status'))

    def test_empty_plan_is_refused_while_work_remains(self):
        self.configure()
        self.ok('loop', 'start')
        self.add_item('Lot prévu')
        self.refused('Nothing planned', 'loop', 'advance', '--by', 'o')

    def test_reflect_requires_a_conscious_choice_about_the_vision(self):
        self.configure()
        self.ok('loop', 'start')
        self.run_cycle(1)
        self.refused('Feed the living vision', 'loop', 'advance', '--by', 'o', '--note', 'Bilan')
        self.ok('vision', 'record', '--source', 'BT-001', '--note', 'Parcours précisé')
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Bilan')

    def test_severe_defects_fixed_during_audit_count_against_stability(self):
        self.configure()
        self.ok('loop', 'start')
        self.to_build()
        candidate = self.to_audit()
        self.ok('gate', 'run', '--commit', candidate, '--by', 'auditor')
        self.verdict('AU-001', 'audit')
        self.refused('--severe-fixed', 'loop', 'advance', '--by', 'auditor', '--report', 'AU-001')
        self.ok('loop', 'advance', '--by', 'auditor', '--report', 'AU-001', '--severe-fixed', '1')
        self.to_integrate(candidate, 1)
        self.ok('loop', 'advance', '--by', 'o', '--action', 'commit-local', '--ref', 'HEAD')
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Bilan', '--vision-unchanged')
        self.assertEqual(self.state()['loop']['clean_streak'], 0)

    def test_push_needs_a_remote_branch_carrying_the_candidate(self):
        self.configure()
        self.ok('loop', 'start')
        self.to_build()
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        self.to_integrate(candidate, 1)
        self.refused('No remote branch', 'loop', 'advance', '--by', 'o', '--action', 'push-branch', '--ref', 'HEAD')
        remote = Path(self.tmp.name) / 'remote.git'
        subprocess.run(['git', 'init', '-q', '--bare', str(remote)], check=True, capture_output=True)
        self.git('remote', 'add', 'origin', str(remote))
        self.git('push', '-q', 'origin', 'HEAD:refs/heads/work')
        self.ok('loop', 'advance', '--by', 'o', '--action', 'push-branch', '--ref', 'origin/work')

    def test_reflect_reports_merged_worktrees_without_removing_them(self):
        self.configure()
        self.ok('loop', 'start')
        self.to_build()
        candidate = self.to_audit()
        worktree = Path(self.tmp.name) / 'lot-done'
        self.git('worktree', 'add', '-q', '-b', 'lot/done', str(worktree), candidate)
        self.ok('loop', 'advance', '--by', 'a', '--carry')
        attention = json.loads(self.ok('next'))['attention']
        self.assertTrue(any('lot-done' in line for line in attention), attention)
        self.assertTrue(worktree.exists())
        shutil.rmtree(worktree)
        self.assertFalse(json.loads(self.ok('next'))['attention'])
        self.git('worktree', 'prune')

    def test_objective_waits_for_po_requests(self):
        self.configure()
        self.ok('loop', 'start')
        self.run_cycle(1)
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Un', '--vision-unchanged')
        self.run_cycle(2)
        self.add_item('Une demande du PO', 'ui', 'po', severity='low')
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Deux', '--vision-unchanged')
        self.assertEqual(self.state()['loop']['state'], 'running')
        self.assertEqual(self.items()[-1]['origin'], 'PO')

    def test_stop_then_start_returns_planned_items_to_open(self):
        self.configure()
        self.ok('loop', 'start')
        self.to_build()
        self.ok('loop', 'stop', '--reason', 'Demande du PO')
        self.refused('the PO\'s call', 'loop', 'start')
        self.ok('loop', 'start', '--po-said')
        self.assertEqual(self.items()[0]['status'], 'open')
        self.refused('Nothing planned', 'loop', 'advance', '--by', 'o')

    def test_new_record_has_no_placeholder_in_its_own_boilerplate(self):
        self.ok('new', 'betatest', 'BT-009', '--title', 'Rapport', '--summary', 'Résumé')
        self.assertNotIn('Replace TO_CONFIGURE', (self.root / 'records' / 'BT-009.html').read_text(encoding='utf-8'))

    def test_cycle_cap_outranks_the_no_progress_pause(self):
        self.configure()
        self.ok('loop', 'start', '--max-cycles', '2')
        for cycle, ident in ((1, 'W-001'), (2, 'W-002')):
            self.to_build(ident)
            self.ok('loop', 'advance', '--by', 'o', '--carry')
            self.ok('loop', 'advance', '--by', 'o', '--note', f'Échec {cycle}', '--vision-unchanged')
        self.assertEqual(self.state()['loop']['state'], 'stopped')

    def test_broken_workspace_stops_before_any_state_moves(self):
        self.configure()
        self.ok('loop', 'start')
        self.to_build()
        candidate = self.to_audit()
        step = self.state()['loop']['step']
        path = self.root / 'docs' / 'core.html'
        path.write_text(path.read_text(encoding='utf-8').replace('quality.html#quality', 'missing.html#quality'), encoding='utf-8')
        self.refused('broken link', 'loop', 'advance', '--by', 'a', '--carry')
        self.assertEqual(self.state()['loop']['step'], step)
        self.assertTrue(candidate)

    def test_integration_ref_must_carry_the_candidate(self):
        self.configure()
        self.ok('loop', 'start')
        self.to_build()
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        self.to_integrate(candidate, 1)
        self.refused('not a local branch', 'loop', 'advance', '--by', 'o', '--action', 'commit-local', '--ref', 'nope')
        (self.repo / 'app.py').write_text('VALUE = "later"\n', encoding='utf-8')
        later = self.commit('later')
        self.refused('Code changed', 'loop', 'advance', '--by', 'o', '--action', 'commit-local', '--ref', later)
        self.git('checkout', candidate, '--', 'app.py')
        self.refused('unverified code', 'loop', 'advance', '--by', 'o', '--action', 'commit-local', '--ref', later)

    def test_standalone_kit_cannot_run_the_loop(self):
        kit = Path(self.tmp.name) / 'kit'
        shutil.copytree(ROOT, kit, ignore=shutil.ignore_patterns('__pycache__', '.method-*', 'evidence'))
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = m.main(['--root', str(kit), 'autonomy', 'set', 'branch'])
            self.assertEqual(code, 0, err.getvalue())
            code = m.main(['--root', str(kit), 'loop', 'start'])
        self.assertEqual(code, 1)
        self.assertIn('installed as .method', err.getvalue())

    def test_cycle_cap_stops_the_loop(self):
        self.configure()
        self.ok('loop', 'start', '--max-cycles', '1')
        self.add_item('Autre lot')
        self.run_cycle(1)
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Fin', '--vision-unchanged')
        loop = self.state()['loop']
        self.assertEqual((loop['state'], loop['reason']), ('stopped', 'cycle-cap'))

    def test_two_cycles_without_integration_pause_for_the_po(self):
        self.configure()
        self.ok('loop', 'start')
        for cycle, ident in ((1, 'W-001'), (2, 'W-002')):
            self.to_build(ident)
            self.to_audit(ident)
            self.ok('loop', 'advance', '--by', 'a', '--carry')
            self.ok('loop', 'advance', '--by', 'o', '--note', f'Échec {cycle}', '--vision-unchanged')
        loop = self.state()['loop']
        self.assertEqual((loop['state'], loop['reason']), ('paused', 'no-progress'))
        self.assertEqual({i['status'] for i in self.items()}, {'open'})
        self.assertIn('reprendre la boucle', self.ok('status'))
        self.refused('The loop is paused', 'loop', 'advance', '--by', 'o')
        self.refused('waits for the PO', 'loop', 'resume')
        self.ok('loop', 'resume', '--po-said')

    def test_fix_rounds_are_limited(self):
        self.configure()
        self.ok('loop', 'start')
        self.to_build()
        for _ in range(2):
            candidate = self.to_audit()
            self.ok('loop', 'advance', '--by', 'a', '--fix')
            (self.repo / 'app.py').write_text(f'VALUE = "{candidate}"\n', encoding='utf-8')
        self.to_audit()
        self.refused('fix rounds already used', 'loop', 'advance', '--by', 'a', '--fix')
        self.ok('loop', 'advance', '--by', 'a', '--carry')

    def test_pause_with_date_then_resume(self):
        self.configure()
        self.ok('loop', 'start')
        self.ok('loop', 'pause', '--reason', 'limite d’usage', '--until', '2026-01-01')
        self.assertIn('run loop resume', json.loads(self.ok('next'))['do'])
        self.ok('loop', 'resume')
        self.ok('loop', 'pause', '--reason', 'limite', '--until', '2999-01-01')
        self.assertIn('Wait until 2999-01-01', json.loads(self.ok('next'))['do'])


class Gates(LoopCase):
    def setUp(self):
        super().setUp()
        self.configure()
        self.ok('loop', 'start')
        self.to_build()
        self.candidate = self.to_audit()

    def test_step_cannot_be_skipped(self):
        self.refused('No passing gate', 'loop', 'advance', '--by', 'a', '--report', 'AU-001')
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.refused('--report must name', 'loop', 'advance', '--by', 'a', '--report', 'AU-404')

    def test_failed_verdict_cannot_advance(self):
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.verdict('AU-001', 'audit', verdict='fail')
        self.refused('verdict is not pass', 'loop', 'advance', '--by', 'a', '--report', 'AU-001')

    def test_an_agent_cannot_audit_its_own_work(self):
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'dev')
        self.verdict('AU-001', 'audit')
        self.refused('does not judge its own work', 'loop', 'advance', '--by', 'DEV', '--report', 'AU-001')

    def test_an_auditor_cannot_be_the_beta_tester(self):
        self.to_betatest(self.candidate, 1)
        self.verdict('BT-001', 'betatest')
        self.refused('does not judge its own work', 'loop', 'advance', '--by', 'auditor', '--report', 'BT-001')

    def test_beta_report_must_bind_candidate_and_frozen_vision(self):
        self.to_betatest(self.candidate, 1)
        self.verdict('BT-001', 'betatest', vision='0' * 64)
        self.refused('digest frozen', 'loop', 'advance', '--by', 'tester', '--report', 'BT-001')
        self.verdict('BT-002', 'betatest', candidate='deadbeef')
        self.refused('does not match the candidate', 'loop', 'advance', '--by', 'tester', '--report', 'BT-002')

    def test_open_severe_item_blocks_beta_exit(self):
        self.to_betatest(self.candidate, 1)
        self.add_item('Plantage au démarrage', 'bug', 'BT-001', severity='high')
        self.verdict('BT-001', 'betatest')
        self.refused('Open critical/high', 'loop', 'advance', '--by', 'tester', '--report', 'BT-001')

    def test_lots_must_be_closed_before_integration(self):
        self.to_betatest(self.candidate, 1)
        self.verdict('BT-001', 'betatest')
        self.refused('Close accepted lots', 'loop', 'advance', '--by', 'tester', '--report', 'BT-001')

    def test_code_change_after_candidate_is_refused(self):
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.verdict('AU-001', 'audit')
        (self.repo / 'app.py').write_text('VALUE = "changed"\n', encoding='utf-8')
        self.refused('Code changed since candidate', 'loop', 'advance', '--by', 'a', '--report', 'AU-001')

    def test_method_state_may_move_after_candidate(self):
        self.commit('method state only')
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.verdict('AU-001', 'audit')
        self.ok('loop', 'advance', '--by', 'a', '--report', 'AU-001', '--severe-fixed', '0')

    def test_vision_is_frozen_during_the_cycle(self):
        self.refused('frozen', 'vision', 'record', '--source', 'BT-001', '--note', 'Déplacer la cible')
        self.ok('loop', 'pause', '--reason', 'test')
        self.refused('frozen', 'vision', 'record', '--source', 'BT-001', '--note', 'Déplacer la cible')
        self.ok('loop', 'resume')

    def test_edited_vision_stops_the_cycle_until_the_po_change_is_recorded(self):
        vision = self.repo / 'Vision.md'
        vision.write_text(vision.read_text(encoding='utf-8') + 'Ajout\n', encoding='utf-8')
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.verdict('AU-001', 'audit')
        self.refused('changed during this cycle', 'loop', 'advance', '--by', 'a', '--report', 'AU-001')
        frozen = self.state()['loop']['vision_frozen']
        self.ok('vision', 'record', '--source', 'PO', '--note', 'Précision du PO', '--po-said')
        self.assertNotEqual(self.state()['loop']['vision_frozen'], frozen)
        self.ok('loop', 'advance', '--by', 'a', '--report', 'AU-001', '--severe-fixed', '0')

    def test_blocked_severe_item_holds_merge_but_not_the_branch(self):
        self.to_betatest(self.candidate, 1)
        ident = self.add_item('Accès manquant', 'bug', 'BT-001', severity='high')
        self.ok('backlog', 'update', ident, '--status', 'blocked', '--reason', 'Accès manquant')
        self.to_integrate(self.candidate, 1)
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.refused('hold merge', 'loop', 'advance', '--by', 'o', '--action', 'merge-main', '--ref', 'HEAD')
        self.ok('loop', 'advance', '--by', 'o', '--action', 'commit-local', '--ref', 'HEAD')

    def test_lot_cannot_leave_during_a_fix_round(self):
        self.ok('loop', 'advance', '--by', 'a', '--fix')
        self.refused('candidate under verification', 'backlog', 'update', 'B-001', '--status', 'open')

    def test_closure_must_rest_on_evidence_from_this_candidate(self):
        self.to_betatest(self.candidate, 1)
        self.verdict('BT-001', 'betatest')
        self.add_evidence('W-001', 'abc1234')
        self.ok('close', 'W-001', '--candidate', self.candidate, '--environment', 'local')
        self.refused('does not name the candidate', 'loop', 'advance', '--by', 'tester', '--report', 'BT-001')

    def test_critical_added_at_integrate_holds_deployment(self):
        self.to_betatest(self.candidate, 1)
        self.to_integrate(self.candidate, 1)
        self.ok('autonomy', 'set', 'production', '--by', 'G', '--question', 'Q', '--quote', 'Oui', '--risk-acknowledged')
        self.add_item('Perte de données', 'bug', 'BT-001', severity='critical')
        self.refused('hold merge and deployment', 'loop', 'advance', '--by', 'o', '--action', 'deploy-production', '--ref', 'prod')
        self.ok('loop', 'advance', '--by', 'o', '--action', 'commit-local', '--ref', 'HEAD')

    def test_merge_of_an_unverified_side_branch_is_refused(self):
        self.to_betatest(self.candidate, 1)
        self.to_integrate(self.candidate, 1)
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        tip = self.commit('method state')
        self.git('checkout', '-q', '-b', 'side')
        (self.repo / 'other.py').write_text('UNVERIFIED = 1\n', encoding='utf-8')
        self.commit('unverified')
        self.git('checkout', '-q', '-B', 'target', tip)
        self.git('merge', '-q', '--no-ff', '--no-edit', 'side')
        self.refused('unverified code', 'loop', 'advance', '--by', 'o', '--action', 'merge-main', '--ref', 'HEAD')

    def test_merge_commit_cannot_add_code_of_its_own(self):
        self.to_betatest(self.candidate, 1)
        self.to_integrate(self.candidate, 1)
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        work = self.commit('method state')
        self.git('checkout', '-q', '-b', 'main-branch', self.candidate + '~1')
        (self.repo / 'other.py').write_text('OTHER = 1\n', encoding='utf-8')
        self.commit('main history')
        self.git('merge', '-q', '--no-ff', '-X', 'theirs', '--no-edit', work)
        (self.repo / 'hidden.py').write_text('HIDDEN = 1\n', encoding='utf-8')
        self.git('add', 'hidden.py')
        self.git('commit', '-q', '--amend', '--no-edit')
        self.refused('adds code nobody verified', 'loop', 'advance', '--by', 'o', '--action', 'merge-main', '--ref', 'HEAD')

    def test_added_check_cannot_run_before_the_agreed_ones(self):
        gates = json.loads((self.root / 'gates.json').read_text(encoding='utf-8'))
        self.gates([{'name': 'first', 'command': 'python -c "pass"'}] + gates['checks'])
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.verdict('AU-001', 'audit')
        self.refused('removed or changed', 'loop', 'advance', '--by', 'a', '--report', 'AU-001', '--severe-fixed', '0')

    def test_setup_and_cwd_cannot_change_during_the_cycle(self):
        gates = json.loads((self.root / 'gates.json').read_text(encoding='utf-8'))
        self.gates(gates['checks'], setup=[{'name': 'prepare', 'command': 'python -c "pass"'}])
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.verdict('AU-001', 'audit')
        self.refused('removed or changed', 'loop', 'advance', '--by', 'a', '--report', 'AU-001', '--severe-fixed', '0')
        moved = [dict(gates['checks'][0], cwd='.')]
        self.gates(moved)
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.refused('removed or changed', 'loop', 'advance', '--by', 'a', '--report', 'AU-001', '--severe-fixed', '0')

    def test_cycle_items_cannot_leave_after_the_plan_step(self):
        self.to_betatest(self.candidate, 1)
        self.refused('candidate under verification', 'backlog', 'update', 'B-001', '--status', 'open')

    def test_a_check_cannot_be_weakened_during_the_cycle(self):
        self.gates([{'name': 'import', 'command': 'python -c "pass"'}])
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.verdict('AU-001', 'audit')
        self.refused('removed or changed', 'loop', 'advance', '--by', 'a', '--report', 'AU-001', '--severe-fixed', '0')

    def test_a_check_can_be_added_during_the_cycle(self):
        gates = json.loads((self.root / 'gates.json').read_text(encoding='utf-8'))
        self.gates(gates['checks'] + [{'name': 'more', 'command': 'python -c "pass"'}])
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.verdict('AU-001', 'audit')
        self.ok('loop', 'advance', '--by', 'a', '--report', 'AU-001', '--severe-fixed', '0')

    def test_integration_refuses_code_changed_after_the_candidate(self):
        self.to_betatest(self.candidate, 1)
        self.to_integrate(self.candidate, 1)
        self.ok('autonomy', 'set', 'production', '--by', 'G', '--question', 'Q', '--quote', 'Oui', '--risk-acknowledged')
        (self.repo / 'app.py').write_text('VALUE = "later"\n', encoding='utf-8')
        later = self.commit('later')
        for action, ref in (('deploy-production', 'prod'), ('commit-local', self.candidate), ('merge-main', later)):
            self.refused('Code changed' if action != 'merge-main' else 'unverified code', 'loop', 'advance', '--by', 'o', '--action', action, '--ref', ref)

    def test_merge_may_bring_the_main_branch_history(self):
        self.to_betatest(self.candidate, 1)
        self.to_integrate(self.candidate, 1)
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.commit('method state')
        work = self.git('rev-parse', 'HEAD')
        self.git('checkout', '-q', '-b', 'main-branch', self.candidate + '~1')
        (self.repo / 'other.py').write_text('OTHER = 1\n', encoding='utf-8')
        self.commit('main history')
        self.git('-c', 'core.editor=true', 'merge', '-q', '--no-ff', '-X', 'theirs', '--no-edit', work)
        self.ok('loop', 'advance', '--by', 'o', '--action', 'merge-main', '--ref', 'HEAD')

    def test_pause_works_even_with_a_broken_workspace(self):
        path = self.root / 'docs' / 'core.html'
        path.write_text(path.read_text(encoding='utf-8').replace('quality.html#quality', 'missing.html#quality'), encoding='utf-8')
        code, _, err = self.cli('loop', 'pause', '--reason', 'PAUSE demandée')
        self.assertEqual(code, 0, err)
        self.assertEqual(self.state()['loop']['state'], 'paused')
        self.assertIn('views not published', err)

    def test_lot_closed_on_another_commit_is_refused(self):
        self.to_betatest(self.candidate, 1)
        self.verdict('BT-001', 'betatest')
        self.add_evidence('W-001', 'abc1234')
        self.ok('close', 'W-001', '--candidate', 'abc1234', '--environment', 'local')
        self.refused('closed on another commit', 'loop', 'advance', '--by', 'tester', '--report', 'BT-001')

    def test_draft_report_is_not_a_verdict(self):
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.verdict('AU-001', 'audit')
        path = self.root / 'records' / 'AU-001.html'
        path.write_text(path.read_text(encoding='utf-8').replace('data-status="review"', 'data-status="draft"'), encoding='utf-8')
        self.ok('reindex')
        self.refused('not a verdict', 'loop', 'advance', '--by', 'a', '--report', 'AU-001')

    def test_gate_passed_under_older_configuration_is_refused(self):
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.verdict('AU-001', 'audit')
        self.gates([{'name': 'new', 'command': 'python -c "pass"'}])
        self.refused('current gates.json', 'loop', 'advance', '--by', 'a', '--report', 'AU-001')

    def test_renamed_and_untracked_code_counts_as_drift(self):
        self.ok('gate', 'run', '--commit', self.candidate, '--by', 'a')
        self.verdict('AU-001', 'audit')
        self.git('mv', 'app.py', '.method/moved.py')
        self.refused('Code changed since candidate', 'loop', 'advance', '--by', 'a', '--report', 'AU-001')
        self.git('mv', '.method/moved.py', 'app.py')
        (self.repo / 'extra.py').write_text('x = 1\n', encoding='utf-8')
        self.refused('extra.py', 'loop', 'advance', '--by', 'a', '--report', 'AU-001')

    def test_fixer_and_first_implementer_stay_excluded(self):
        self.ok('loop', 'advance', '--by', 'bob', '--fix')
        candidate = self.to_audit()
        self.ok('gate', 'run', '--commit', candidate, '--by', 'dev')
        self.verdict('AU-001', 'audit')
        self.refused('does not judge its own work', 'loop', 'advance', '--by', 'dev', '--report', 'AU-001')

    def test_carry_is_available_from_every_working_step(self):
        self.ok('loop', 'advance', '--by', 'o', '--carry')
        self.assertEqual(self.state()['loop']['step'], 'reflect')
        self.refused('does not apply', 'loop', 'advance', '--by', 'o', '--carry')

    def test_guarded_replace_cannot_jump_a_step(self):
        p = self.state()
        p['loop']['step'], p['revision'] = 'integrate', p['revision'] + 1
        candidate = Path(self.tmp.name) / 'candidate.json'
        candidate.write_text(json.dumps(p), encoding='utf-8')
        expected = m.digest((self.root / 'project.json').read_bytes())
        self.refused('only through their commands', 'replace', 'project.json', '--from-file', str(candidate), '--expect', expected)

    def test_po_feedback_comes_first(self):
        inbox = self.repo / 'Retours-PO.md'
        self.assertFalse(json.loads(self.ok('next'))['attention'])
        inbox.write_text(inbox.read_text(encoding='utf-8') + 'Le bouton est trop petit\n', encoding='utf-8')
        self.assertIn('Retours-PO.md', json.loads(self.ok('next'))['attention'][0])
        self.refused('unread PO feedback', 'loop', 'advance', '--by', 'a', '--carry')


class Vision(LoopCase):
    def setUp(self):
        super().setUp()
        self.configure()
        self.path = self.repo / 'Vision.md'

    def test_changed_foundations_block_the_loop_until_the_po_confirms(self):
        self.ok('loop', 'start')
        self.path.write_text(self.path.read_text(encoding='utf-8').replace('### La promesse', '### Une autre promesse'), encoding='utf-8')
        self.refused('Only the PO can confirm', 'loop', 'advance', '--by', 'o')
        self.refused('the PO must confirm', 'vision', 'record', '--source', 'agent', '--note', 'x')
        self.ok('vision', 'accept', '--by', 'Guillaume', '--quote', 'Oui, je l’ai changée')
        self.assertEqual(self.cli('vision', 'check')[0], 0)

    def test_unrecorded_living_change_is_detected_then_journaled(self):
        self.path.write_text(self.path.read_text(encoding='utf-8').replace('### Les parcours attendus', '### Les parcours attendus\n\nUn détail.'), encoding='utf-8')
        self.assertEqual(self.cli('vision', 'check')[0], 1)
        before = self.state()['vision']['revision']
        self.ok('vision', 'record', '--source', 'PO', '--note', 'Détail ajouté')
        self.assertEqual(self.state()['vision']['revision'], before + 1)
        self.assertIn('Détail ajouté', self.path.read_text(encoding='utf-8'))
        self.assertEqual(self.cli('vision', 'check')[0], 0)


class BuildStep(LoopCase):
    def test_undelivered_lot_can_leave_before_the_first_candidate(self):
        self.configure()
        self.ok('loop', 'start')
        self.to_build()
        self.refused('only as blocked or rejected', 'backlog', 'update', 'B-001', '--status', 'open')
        self.ok('backlog', 'update', 'B-001', '--status', 'blocked', '--reason', 'Échec après deux corrections')
        self.assertEqual(self.items()[0]['status'], 'blocked')


class Backlog(LoopCase):
    def setUp(self):
        super().setUp()
        self.configure()
        self.ok('loop', 'start')

    def test_update_cannot_dodge_plan_or_the_po(self):
        bug = self.add_item('Plantage', 'bug', 'AU-001', severity='critical')
        self.refused('backlog plan', 'backlog', 'update', bug, '--status', 'planned')
        self.refused('backlog plan', 'backlog', 'update', bug, '--status', 'done')
        self.refused('Lowering a severity', 'backlog', 'update', bug, '--severity', 'low')
        idea = self.add_item('Grosse idée', 'idea', 'BT-001', vision='Promesse', changes_vision=True)
        self.refused('Only the PO', 'backlog', 'update', idea, '--status', 'open')
        self.ok('backlog', 'update', idea, '--status', 'open', '--po-said')

    def test_new_item_cannot_hide_under_an_accepted_lot(self):
        item = self.add_item('Lot')
        self.work()
        self.add_evidence('W-001', 'abc1234')
        self.ok('close', 'W-001', '--candidate', 'abc1234', '--environment', 'local')
        self.refused('open, framed work record', 'backlog', 'plan', item, '--work', 'W-001')

    def test_idea_must_cite_the_vision(self):
        self.refused('must cite', 'backlog', 'add', '--type', 'idea', '--title', 'Mode sombre', '--origin', 'BT-001')

    def test_duplicates_are_refused(self):
        self.add_item('Bouton illisible', 'ui', 'BT-001')
        self.refused('Probable duplicate', 'backlog', 'add', '--type', 'ui', '--title', 'bouton  illisible !', '--origin', 'BT-002')

    def test_idea_beyond_the_vision_waits_for_the_po_without_blocking(self):
        ident = self.add_item('Vendre les données', 'idea', 'BT-001', vision='Promesse', changes_vision=True)
        self.assertEqual(self.items()[0]['status'], 'po-review')
        self.work()
        self.refused('only open items', 'backlog', 'plan', ident, '--work', 'W-001')
        self.assertIn('Vendre les données', self.ok('status'))
        self.to_build('W-002')

    def test_severe_and_po_items_are_planned_first(self):
        self.add_item('Plantage', 'bug', 'AU-001', severity='critical')
        self.to_build_refused('Plan PO requests')
        self.ok('backlog', 'update', 'B-001', '--status', 'blocked', '--reason', 'Dépend d’un accès')
        self.add_item('Demande du PO', 'ui', 'PO', severity='low')
        self.to_build_refused('B-002')

    def to_build_refused(self, fragment):
        self.refused(fragment, 'loop', 'advance', '--by', 'o')

    def test_po_request_cannot_be_rejected_by_an_agent(self):
        ident = self.add_item('Demande du PO', 'ui', 'PO')
        self.refused('cannot reject', 'backlog', 'update', ident, '--status', 'rejected', '--reason', 'Non')
        self.ok('backlog', 'update', ident, '--status', 'rejected', '--reason', 'Retirée', '--po-said')

    def test_downgraded_severe_defect_stays_visible(self):
        bug = self.add_item('Plantage', 'bug', 'AU-001', severity='critical')
        self.ok('backlog', 'update', bug, '--severity', 'low', '--reason', 'Sans effet réel')
        page = (self.root / 'STATUS.html').read_text(encoding='utf-8')
        self.assertIn('Défauts graves écartés', page)
        self.assertIn('Sans effet réel', page)

    def test_idea_cap_applies_while_other_work_remains(self):
        road = self.add_item('Lot prévu', effort='S')
        idea = self.add_item('Grosse idée', 'idea', 'BT-001', vision='Parcours', effort='L')
        self.work()
        self.ok('backlog', 'plan', road, idea, '--work', 'W-001')
        self.refused('the cap is 30', 'loop', 'advance', '--by', 'o')

    def test_idea_only_cycle_is_allowed_when_nothing_else_remains(self):
        idea = self.add_item('Idée seule', 'idea', 'BT-001', vision='Parcours')
        self.work()
        self.ok('backlog', 'plan', idea, '--work', 'W-001')
        self.mandate()
        self.ok('loop', 'advance', '--by', 'o', '--tester-model', 'Claude Opus 5.5', '--tester-env', 'test, local', '--tester-means', 'cli')

    def test_status_page_escapes_agent_text(self):
        self.add_item('<script>alert(1)</script>', 'bug', 'BT-001')
        page = (self.root / 'STATUS.html').read_text(encoding='utf-8')
        self.assertNotIn('<script>alert(1)', page)
        self.assertIn('&lt;script&gt;', page)


class ParallelIds(LoopCase):
    def lot(self, name):
        self.commit('kit')
        tree = self.repo.parent / name
        self.git('worktree', 'add', '-q', '-b', name, str(tree))
        return tree / '.method'

    def hold(self, method, ident):
        (method / 'records').mkdir(exist_ok=True)
        (method / 'records' / f'{ident}.html').write_text('<p>audit</p>', encoding='utf-8')

    def test_id_held_by_another_worktree_is_refused(self):
        self.hold(self.lot('lot-a'), 'AU-003')
        self.refused('held by worktree lot-a', 'new', 'audit', 'au-003', '--title', 'T', '--summary', 'S')
        self.assertFalse((self.root / 'records' / 'au-003.html').exists())

    def test_id_on_an_unmerged_branch_is_refused(self):
        self.commit('kit')
        self.git('checkout', '-q', '-b', 'lot-b')
        self.ok('new', 'audit', 'AU-004', '--title', 'T', '--summary', 'S')
        self.commit('audit')
        self.git('checkout', '-q', '-')
        self.refused('held by branch lot-b', 'new', 'audit', 'AU-004', '--title', 'T', '--summary', 'S')

    def test_id_of_a_merged_branch_only_counts_where_it_is(self):
        self.commit('kit')
        self.git('checkout', '-q', '-b', 'lot-c')
        self.ok('new', 'audit', 'AU-005', '--title', 'T', '--summary', 'S')
        self.commit('audit')
        self.git('checkout', '-q', '-')
        self.git('merge', '-q', '--no-ff', '-m', 'lot-c', 'lot-c')
        self.refused('already exists', 'new', 'audit', 'AU-005', '--title', 'T', '--summary', 'S')
        self.assertIn('records/AU-006.html', self.ok('new', 'audit', 'auto', '--title', 'T', '--summary', 'S'))

    def test_auto_takes_the_next_id_free_everywhere(self):
        other = self.lot('lot-a')
        self.hold(other, 'AU-007')
        self.ok('new', 'audit', 'AU-002', '--title', 'T', '--summary', 'S')
        self.assertIn('records/AU-008.html', self.ok('new', 'audit', 'auto', '--title', 'T', '--summary', 'S'))
        self.assertIn('records/BT-001.html', self.ok('new', 'betatest', 'auto', '--title', 'T', '--summary', 'S'))

    def test_auto_refuses_a_finding(self):
        self.refused('explicit id', 'new', 'finding', 'auto', '--title', 'T', '--summary', 'S')

    def test_two_lots_at_the_same_moment_get_different_ids(self):
        other = self.lot('lot-a')
        running = [subprocess.Popen([sys.executable, str(root / 'tools' / 'method.py'), '--root', str(root), 'new', 'audit', 'auto', '--title', 'T', '--summary', 'S'],
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8') for root in (self.root, other)]
        results = [p.communicate() for p in running]
        self.assertEqual([p.returncode for p in running], [0, 0], results)
        self.assertEqual(sorted(re.search(r'AU-\d+', out).group(0) for out, _ in results), ['AU-001', 'AU-002'])


class LocalGate(LoopCase):
    def setUp(self):
        super().setUp()
        self.head = self.git('rev-parse', 'HEAD')

    def gate(self):
        return json.loads(self.ok('gate', 'run', '--by', 'a'))

    def test_gate_uses_a_clean_checkout_and_removes_it(self):
        self.gates()
        self.commit('gates')
        (self.repo / 'app.py').write_text('raise SystemExit(9)\n', encoding='utf-8')
        result = self.gate()
        self.assertEqual(result['result'], 'pass')
        self.assertEqual(result['checkout'], 'clean')
        self.assertEqual(self.git('worktree', 'list').count('\n'), 0)

    def test_failing_check_fails_the_gate_and_keeps_every_result(self):
        self.gates([{'name': 'bad', 'command': 'python -c "raise SystemExit(3)"'}, {'name': 'good', 'command': 'python -c "pass"'}])
        self.commit('gates')
        code, out, _ = self.cli('gate', 'run', '--by', 'a')
        self.assertEqual(code, 1)
        result = json.loads(out)
        self.assertEqual(result['result'], 'fail')
        self.assertEqual([s['exit_code'] for s in result['steps']], [3, 0])

    def test_failing_setup_skips_checks(self):
        self.gates(setup=[{'name': 'install', 'command': 'python -c "raise SystemExit(1)"'}])
        self.commit('gates')
        code, out, _ = self.cli('gate', 'run', '--by', 'a')
        self.assertEqual((code, [s['name'] for s in json.loads(out)['steps']]), (1, ['install']))

    def test_timeout_stops_the_check(self):
        self.gates([{'name': 'slow', 'command': 'python -c "import time; time.sleep(30)"', 'timeout_s': 1}])
        self.commit('gates')
        code, out, _ = self.cli('gate', 'run', '--by', 'a')
        self.assertEqual((code, json.loads(out)['steps'][0]['exit_code']), (1, 124))

    def test_passing_gate_is_reused_until_configuration_changes(self):
        self.gates()
        self.commit('gates')
        self.assertNotIn('reused', self.gate())
        self.assertTrue(self.gate()['reused'])
        self.gates([{'name': 'other', 'command': 'python -c "pass"'}])
        self.assertNotIn('reused', self.gate())

    def test_logs_stay_untracked_and_evidence_is_tracked(self):
        self.gates([{'name': 'secret', 'command': 'python -c "print(\'token\' + \'-123\')"'}])
        self.commit('gates')
        self.gate()
        evidence = next((self.root / 'evidence' / 'gates').glob('*.json'))
        self.assertNotIn('token-123', evidence.read_text(encoding='utf-8'))
        self.git('add', '-A')
        tracked = self.git('diff', '--cached', '--name-only')
        self.assertIn('evidence/gates/', tracked)
        self.assertNotIn('logs', tracked)

    def test_in_place_needs_an_unmodified_head(self):
        self.gates(checkout='in-place')
        self.commit('gates')
        self.assertEqual(self.gate()['checkout'], 'in-place')
        (self.repo / 'app.py').write_text('VALUE = 2\n', encoding='utf-8')
        self.refused('Code changed', 'gate', 'run', '--by', 'a', '--force')

    def test_refused_in_place_run_keeps_the_earlier_pass(self):
        self.gates(checkout='in-place')
        self.commit('gates')
        self.gate()
        (self.repo / 'app.py').write_text('VALUE = 2\n', encoding='utf-8')
        self.refused('Code changed', 'gate', 'run', '--by', 'a', '--force')
        self.assertEqual(len(list((self.root / 'evidence' / 'gates').glob('*.json'))), 1)

    def test_gate_removes_long_paths_and_read_only_files_from_its_checkout(self):
        (self.repo / 'make_deep.py').write_text(
            'import os, stat\n'
            "path = os.path.join(os.path.abspath('deep'), *[f'segment-{i:02}' for i in range(30)])\n"
            "prefix = '\\\\\\\\?\\\\' if os.name == 'nt' else ''\n"
            'os.makedirs(prefix + path)\n'
            "name = prefix + os.path.join(path, 'ro.txt')\n"
            "open(name, 'w').close()\n"
            'os.chmod(name, stat.S_IREAD)\n', encoding='utf-8')
        self.gates([{'name': 'deep', 'command': 'python make_deep.py'}])
        self.commit('gates')
        result = self.gate()
        self.assertEqual(result['result'], 'pass')
        self.assertNotIn('cleanup_warning', result)

    def test_gate_rejects_malformed_steps(self):
        (self.root / 'gates.json').write_text(json.dumps({'checks': ['npm test']}), encoding='utf-8')
        self.refused('every step is an object', 'gate', 'run', '--by', 'a')

    def test_crashed_rerun_leaves_no_earlier_pass(self):
        self.gates()
        self.commit('gates')
        self.gate()
        self.gates([{'name': 'x', 'command': 'python -c "pass"', 'cwd': 'missing'}])
        self.refused('invalid cwd', 'gate', 'run', '--by', 'a', '--force')
        self.assertEqual(list((self.root / 'evidence' / 'gates').glob('*.json')), [])
        self.assertEqual(self.git('worktree', 'list').count('\n'), 0)

    def test_gate_runs_from_the_project_folder_in_a_larger_repository(self):
        sub = self.repo / 'pkg'
        sub.mkdir()
        shutil.move(str(self.root), str(sub / '.method'))
        (sub / 'lib.py').write_text('VALUE = 1\n', encoding='utf-8')
        self.root = sub / '.method'
        self.gates([{'name': 'import', 'command': 'python -c "import lib"'}])
        self.commit('monorepo')
        self.ok('reindex')
        self.assertEqual(self.gate()['result'], 'pass')
        self.assertEqual(m.lp.code_drift(self.root, self.git('rev-parse', 'HEAD')), [])

    def test_gate_needs_declared_checks_and_a_real_commit(self):
        self.refused('no check', 'gate', 'run', '--by', 'a')
        self.gates()
        self.refused('rev-parse', 'gate', 'run', '--by', 'a', '--commit', 'nope')


class Binding(LoopCase):
    def test_close_binds_evidence_and_later_changes_make_it_stale(self):
        self.gates()
        path = self.root / 'work' / 'W-001.html'
        self.work()
        self.refused('missing evidence', 'close', 'W-001', '--candidate', 'abc1234', '--environment', 'local')
        self.add_evidence('W-001', 'abc1234')
        self.ok('close', 'W-001', '--candidate', 'abc1234', '--environment', 'local')
        self.assertIn('data-evidence-digest=', path.read_text(encoding='utf-8'))
        self.assertIn('data-status="accepted"', path.read_text(encoding='utf-8'))
        self.assertEqual(self.cli('health')[0], 0)
        path.write_text(path.read_text(encoding='utf-8').replace('It works.', 'It works differently.'), encoding='utf-8')
        self.ok('reindex')
        self.edit_state(focus_id='W-001')
        self.ok('reindex')
        self.assertIn('evidence-stale', self.cli('health')[1])

    def test_review_binds_a_constraint(self):
        path = self.root / 'records' / 'C-001.html'
        path.parent.mkdir(exist_ok=True)
        path.write_text(
            '<!doctype html><html lang="en"><head><title>x</title></head><body><article data-method id="C-001" data-title="C" data-summary="Rule" '
            'data-tags="rule" data-kind="constraint" data-status="active" data-owner="agent" data-revision="1" data-applies-to="*" '
            'data-review-trigger="Any change"><h1>C</h1><p>Rule.</p></article></body></html>', encoding='utf-8')
        self.ok('reindex')
        self.assertIn('review-policy', self.cli('health')[1])
        self.ok('review', 'C-001', '--until', '2999-01-01')
        self.assertEqual(self.cli('health')[0], 0)
        self.refused('review applies', 'review', 'core', '--until', '2999-01-01')


class Tester(LoopCase):
    def setUp(self):
        super().setUp()
        self.configure()
        self.ok('loop', 'start')
        self.lot = self.add_item('Lot')
        self.work()
        self.ok('backlog', 'plan', self.lot, '--work', 'W-001')
        self.mandate()

    def plan(self, model, *means, by='o'):
        return ['loop', 'advance', '--by', by, '--tester-model', model, '--tester-env', 'test, cloud', '--tester-means', *means]

    def test_tester_must_be_named_when_planning(self):
        self.refused('Name the future beta tester', 'loop', 'advance', '--by', 'o')

    def test_strong_model_with_the_means_passes(self):
        self.ok(*self.plan('claude-opus-5-5', 'cli'))
        self.assertEqual(self.state()['loop']['tester']['tier'], 'S')

    def test_strong_model_without_the_means_stops_and_says_so(self):
        self.ok('tester', 'require', 'desktop-ui')
        self.refused('this environment lacks desktop-ui', *self.plan('Claude Opus 5.5', 'cli'))
        self.ok('tester', 'accept', '--model', 'Claude Opus 5.5', '--missing', 'desktop-ui', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.ok(*self.plan('Claude Opus 5.5', 'cli'))
        self.assertEqual(self.state()['loop']['tester']['missing'], ['desktop-ui'])

    def test_unlisted_model_stops_and_recommends_a_better_one(self):
        code, _, err = self.cli(*self.plan('Modele Inconnu', 'cli'))
        self.assertEqual(code, 1)
        self.assertIn('not in the registry', err)
        self.assertIn('Claude Opus 5.5', err)
        self.assertEqual(self.state()['loop']['step'], 'plan')

    def test_tier_b_warns_on_branch_and_stops_above(self):
        self.assertIn('tier B', self.ok(*self.plan('GLM-5.3', 'cli')))
        self.assertEqual(self.state()['loop']['step'], 'build')

    def test_tier_b_stops_at_preprod_until_the_po_accepts(self):
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.refused('tier B', *self.plan('GLM-5.3', 'cli'))
        self.ok('tester', 'accept', '--model', 'GLM-5.3', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.ok(*self.plan('GLM-5.3', 'cli'))

    def test_acceptance_does_not_carry_to_a_higher_level(self):
        self.ok('tester', 'accept', '--model', 'Modele Inconnu', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.refused('not in the registry', *self.plan('Modele Inconnu', 'cli'))

    def test_production_refuses_a_weak_tester_even_if_accepted(self):
        self.ok('autonomy', 'set', 'production', '--by', 'G', '--question', 'Q', '--quote', 'Oui', '--risk-acknowledged')
        self.ok('tester', 'accept', '--model', 'Modele Inconnu', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.refused('Refused at production', *self.plan('Modele Inconnu', 'cli'))

    def test_verdict_rechecks_the_tester_after_the_level_changed(self):
        self.ok(*self.plan('GLM-5.3', 'cli'))
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        self.verdict('BT-001', 'betatest')
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.refused('tier B', 'loop', 'advance', '--by', 'tester', '--model', 'GLM-5.3', '--report', 'BT-001')

    def test_registry_is_fixed_during_a_cycle(self):
        self.ok(*self.plan('GLM-5.3', 'cli'))
        self.refused('cannot raise its own tier', 'tester', 'model-set', 'GLM-5.3', '--tier', 'A', '--source', 'https://example.test')
        self.refused('fixed for the cycle', 'tester', 'require', 'web-ui')

    def test_registry_can_be_extended_with_a_source_and_found_by_alias(self):
        self.ok('tester', 'model-set', 'Nouveau Modele', '--tier', 'A', '--source', 'https://example.test', '--alias', 'nouveau-1')
        self.ok(*self.plan('NOUVEAU-1', 'cli'))
        self.assertIn('Nouveau Modele', self.ok('tester', 'list'))

    def test_next_asks_for_a_refresh_when_the_registry_is_old(self):
        path = self.root / 'models.json'
        data = json.loads(path.read_text(encoding='utf-8'))
        data['reviewed_on'] = '2026-01-01'
        path.write_text(json.dumps(data), encoding='utf-8')
        self.assertTrue(any('registry due' in line for line in json.loads(self.ok('next'))['attention']))
        self.ok('tester', 'reviewed')
        self.assertFalse(any('registry due' in line for line in json.loads(self.ok('next'))['attention']))

    def test_status_page_shows_who_tested(self):
        self.ok(*self.plan('Claude Opus 5.5', 'cli'))
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        self.to_integrate(candidate, 1)
        self.ok('loop', 'advance', '--by', 'o', '--action', 'commit-local', '--ref', 'HEAD')
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Bilan', '--vision-unchanged')
        self.assertIn('Claude Opus 5.5 (niveau S)', (self.root / 'STATUS.html').read_text(encoding='utf-8'))


class PilotLessons(LoopCase):
    def setUp(self):
        super().setUp()
        self.configure()
        self.ok('loop', 'start')

    def integrated_cycle(self, action='commit-local', ref='HEAD', extra=()):
        self.to_build()
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        self.to_integrate(candidate, 1)
        self.ok('loop', 'advance', '--by', 'o', '--action', action, '--ref', ref, *extra)
        return candidate

    def finished_cycle(self):
        candidate = self.integrated_cycle()
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Bilan', '--vision-unchanged')
        self.commit('method state')
        return candidate

    def test_deploy_check_applies_todays_rules_to_the_tester(self):
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.ok('tester', 'model-set', 'Modele B', '--tier', 'B', '--source', 'https://x')
        self.ok('tester', 'accept', '--model', 'Modele B', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        item = self.add_item('Lot')
        self.work()
        self.ok('backlog', 'plan', item, '--work', 'W-001')
        self.mandate()
        self.ok('loop', 'advance', '--by', 'o', '--tester-model', 'Modele B', '--tester-env', 'local', '--tester-means', 'cli')
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        self.to_integrate(candidate, 1, judge='Modele B')
        self.ok('loop', 'advance', '--by', 'o', '--action', 'commit-local', '--ref', 'HEAD')
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Bilan', '--vision-unchanged')
        self.commit('method state')
        self.ok('deploy', 'check', '--target', 'preprod')
        self.ok('autonomy', 'set', 'production', '--by', 'G', '--question', 'Q', '--quote', 'Oui', '--risk-acknowledged')
        self.refused('tier B', 'deploy', 'check', '--target', 'production')

    def test_planned_critical_still_holds_deployment(self):
        self.finished_cycle()
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.ok('deploy', 'check', '--target', 'preprod')
        bug = self.add_item('Grave', 'bug', 'BT-001', severity='critical')
        self.work('W-009')
        self.ok('backlog', 'plan', bug, '--work', 'W-009')
        self.refused('unresolved critical', 'deploy', 'check', '--target', 'preprod')

    def test_older_verified_candidate_is_not_covered(self):
        first = self.finished_cycle()
        self.run_cycle(2)
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Deux', '--vision-unchanged')
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.refused('latest verified', 'deploy', 'check', '--target', 'preprod', '--commit', first)

    def test_report_cannot_serve_two_cycles(self):
        self.finished_cycle()
        self.to_build('W-002')
        candidate = self.to_audit('W-002')
        self.ok('gate', 'run', '--commit', candidate, '--by', 'auditor')
        self.verdict('AU-001', 'audit', candidate=candidate)
        self.refused('already served', 'loop', 'advance', '--by', 'auditor', '--report', 'AU-001', '--severe-fixed', '0')

    def test_deploy_respects_po_feedback_pause_and_dirty_tree(self):
        self.finished_cycle()
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        inbox = self.repo / 'Retours-PO.md'
        before = inbox.read_text(encoding='utf-8')
        inbox.write_text(before + 'PAUSE\n', encoding='utf-8')
        self.refused('unread PO feedback', 'deploy', 'check', '--target', 'preprod')
        inbox.write_text(before, encoding='utf-8')
        self.ok('loop', 'pause', '--reason', 'Test')
        self.refused('paused', 'deploy', 'check', '--target', 'preprod')
        self.ok('loop', 'resume')
        (self.repo / 'app.py').write_text('VALUE = "brouillon"\n', encoding='utf-8')
        self.refused('working tree differs', 'deploy', 'check', '--target', 'preprod')

    def test_po_said_over_a_known_defect_stays_visible(self):
        self.add_item('Grave', 'bug', 'AU-001', severity='critical')
        self.refused("PO's words", 'deploy', 'record', '--target', 'production', '--ref', 'https://x', '--by', 'o', '--rollback', 't', '--question', 'Q', '--po-said', '   ')
        self.ok('deploy', 'record', '--target', 'production', '--ref', 'https://x', '--by', 'o', '--rollback', 't', '--question', 'Q', '--po-said', 'Oui')
        self.assertIn('sans la couverture habituelle', self.ok('status'))

    def test_redeploying_the_same_commit_keeps_the_defect_alert(self):
        args = ('deploy', 'record', '--target', 'production', '--ref', 'https://x', '--by', 'o', '--rollback', 't', '--question', 'Q', '--po-said', 'Oui')
        self.ok(*args)
        self.add_item('Hors sujet', 'bug', 'BT-001', severity='high')
        self.ok(*args)
        self.assertIn('depuis ce déploiement', self.ok('status'))

    def test_unusual_item_id_does_not_break_the_status(self):
        self.ok('deploy', 'record', '--target', 'production', '--ref', 'https://x', '--by', 'o', '--rollback', 't', '--question', 'Q', '--po-said', 'Oui')
        path = self.root / 'backlog.json'
        data = json.loads(path.read_text(encoding='utf-8'))
        data['items'].append({'id': 'BUG-7', 'type': 'bug', 'title': 'x', 'severity': 'high', 'effort': 'M', 'impact': 3, 'origin': 'BT-1', 'vision': '', 'status': 'open', 'found_cycle': 1, 'planned_cycle': None, 'work': None, 'reason': None, 'external_ref': None, 'created': '2026-11-01'})
        path.write_text(json.dumps(data), encoding='utf-8')
        self.ok('status')
        self.ok('reindex')

    def test_candidate_at_audit_cannot_restore_the_unfixed_code(self):
        self.to_build()
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        bug = self.add_item('Repli', 'bug', 'BT-001', severity='high')
        self.ok('loop', 'advance', '--by', 'tester', '--fix')
        self.ok('backlog', 'fix', bug, '--work', 'W-001')
        (self.repo / 'app.py').write_text('VALUE = "corrigé"\n', encoding='utf-8')
        fixed = self.commit('correctif')
        self.ok('loop', 'advance', '--by', 'dev', '--candidate', fixed)
        (self.repo / 'app.py').write_text('VALUE = "W-001"\n', encoding='utf-8')
        restored = self.commit('retour')
        self.ok('gate', 'run', '--commit', restored, '--by', 'auditor2')
        self.verdict('AU-002', 'audit', candidate=restored)
        self.refused('not corrected', 'loop', 'advance', '--by', 'auditor2', '--report', 'AU-002', '--severe-fixed', '0', '--candidate', restored)

    def test_replace_cannot_rewrite_a_deployment(self):
        p = self.state()
        p['deployments'], p['revision'] = {'production': {'commit': 'x'}}, p['revision'] + 1
        candidate = Path(self.tmp.name) / 'candidate.json'
        candidate.write_text(json.dumps(p), encoding='utf-8')
        expected = m.digest((self.root / 'project.json').read_bytes())
        self.refused('only through their commands', 'replace', 'project.json', '--from-file', str(candidate), '--expect', expected)

    def test_next_says_to_look_when_there_is_nothing_to_plan(self):
        self.assertTrue(any('exploratory beta test' in line for line in json.loads(self.ok('next'))['attention']))
        self.add_item('Lot')
        self.assertFalse(any('exploratory beta test' in line for line in json.loads(self.ok('next'))['attention']))

    def test_roadmap_lot_must_cite_the_vision(self):
        self.refused('must cite', 'backlog', 'add', '--type', 'roadmap', '--title', 'Stabilisation', '--origin', 'orchestrator')

    def test_objective_is_not_claimed_when_the_tester_could_not_see_the_product(self):
        self.ok('tester', 'require', 'cli', 'web-ui')
        self.ok('tester', 'accept', '--model', 'Claude Opus 5.5', '--missing', 'web-ui', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        for cycle in (1, 2):
            self.run_cycle(cycle)
            self.ok('loop', 'advance', '--by', 'o', '--note', 'Bilan', '--vision-unchanged')
        loop = self.state()['loop']
        self.assertEqual((loop['state'], loop['reason']), ('stopped', 'objective-unverified'))
        self.assertIn('objectif non vérifié', self.ok('status'))

    def test_a_green_light_is_not_a_level(self):
        self.refused('--question', 'autonomy', 'set', 'production', '--by', 'G', '--quote', 'Feu vert', '--risk-acknowledged')
        self.refused('--question', 'autonomy', 'set', 'preprod', '--by', 'G', '--quote', 'Oui', '--question', ' ')
        self.assertEqual(self.state()['autonomy']['level'], 'branch')

    def test_deployment_before_any_verdict_is_refused_at_the_loop_level(self):
        self.ok('autonomy', 'set', 'production', '--by', 'G', '--question', 'Q', '--quote', 'Oui', '--risk-acknowledged')
        self.refused('no passing audit', 'deploy', 'check', '--target', 'production')
        self.refused('--rollback', 'deploy', 'record', '--target', 'production', '--ref', 'https://x', '--by', 'o', '--po-said', 'Oui', '--question', 'Q')

    def test_one_time_green_light_is_recorded_without_raising_the_level(self):
        self.refused('exceeds the autonomy level', 'deploy', 'check', '--target', 'production')
        self.ok('deploy', 'record', '--target', 'production', '--ref', 'https://x', '--by', 'o', '--rollback', 'testé',
                '--question', 'Déployer maintenant ?', '--po-said', 'Feu vert pour cet envoi')
        p = self.state()
        self.assertEqual(p['autonomy']['level'], 'branch')
        self.assertEqual(p['deployments']['production']['authority'], 'po')
        page = (self.root / 'STATUS.html').read_text(encoding='utf-8')
        self.assertIn('sans audit ni beta-test', page)
        self.assertIn('Feu vert pour cet envoi', page)

    def test_severe_defect_found_after_deployment_is_flagged(self):
        self.ok('deploy', 'record', '--target', 'production', '--ref', 'https://x', '--by', 'o', '--rollback', 'testé', '--question', 'Q', '--po-said', 'Oui')
        self.add_item('Blagues hors sujet', 'bug', 'BT-001', severity='high')
        self.assertIn('trouvé(s) depuis ce déploiement', self.ok('status'))

    def test_defect_known_before_deployment_is_not_flagged_as_new(self):
        self.add_item('Ancien défaut', 'bug', 'AU-001', severity='high')
        self.ok('deploy', 'record', '--target', 'production', '--ref', 'https://x', '--by', 'o', '--rollback', 'testé', '--question', 'Q', '--po-said', 'Oui')
        self.assertNotIn('depuis ce déploiement', self.ok('status'))

    def test_verified_deployment_at_integrate_is_recorded(self):
        self.ok('autonomy', 'set', 'production', '--by', 'G', '--question', 'Q', '--quote', 'Oui', '--risk-acknowledged')
        self.to_build()
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        self.to_integrate(candidate, 1)
        self.refused('--rollback', 'loop', 'advance', '--by', 'o', '--action', 'deploy-production', '--ref', 'https://x')
        self.ok('loop', 'advance', '--by', 'o', '--action', 'deploy-production', '--ref', 'https://x', '--rollback', 'testé')
        dep = self.state()['deployments']['production']
        self.assertEqual((dep['commit'], dep['candidate'], dep['authority']), (candidate, candidate, 'level'))

    def test_integrated_candidate_can_be_deployed_later_within_the_level(self):
        candidate = self.integrated_cycle()
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Bilan', '--vision-unchanged')
        self.ok('autonomy', 'set', 'preprod', '--by', 'G', '--question', 'Q', '--quote', 'Oui')
        self.commit('method state')
        self.ok('deploy', 'check', '--target', 'preprod')
        self.ok('deploy', 'record', '--target', 'preprod', '--ref', 'https://pre', '--by', 'o')
        self.assertEqual(self.state()['deployments']['preprod']['candidate'], candidate)
        (self.repo / 'app.py').write_text('VALUE = "later"\n', encoding='utf-8')
        self.commit('unverified')
        self.refused('no passing audit', 'deploy', 'check', '--target', 'preprod')

    def test_downgraded_defect_still_counts_against_stability(self):
        self.to_build()
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        bug = self.add_item('Défaut élevé', 'bug', 'BT-001', severity='high')
        self.ok('backlog', 'update', bug, '--severity', 'medium', '--reason', 'Contenu')
        self.to_integrate(candidate, 1)
        self.ok('loop', 'advance', '--by', 'o', '--action', 'commit-local', '--ref', 'HEAD')
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Bilan', '--vision-unchanged')
        self.assertEqual(self.state()['loop']['clean_streak'], 0)
        cycles = json.loads((self.root / 'cycles.json').read_text(encoding='utf-8'))['cycles']
        self.assertEqual(cycles[-1]['found_severe'], 1)

    def test_severe_defect_fixed_in_a_fix_round_closes_with_the_cycle(self):
        self.to_build()
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        bug = self.add_item('Repli hors sujet', 'bug', 'BT-001', severity='high')
        self.verdict('BT-001', 'betatest')
        self.refused('backlog fix', 'loop', 'advance', '--by', 'tester', '--report', 'BT-001')
        self.refused('during a fix round', 'backlog', 'fix', bug, '--work', 'W-001')
        self.ok('loop', 'advance', '--by', 'tester', '--fix')
        self.ok('backlog', 'fix', bug, '--work', 'W-001')
        self.refused('not corrected', 'loop', 'advance', '--by', 'dev', '--candidate', 'HEAD')
        (self.repo / 'app.py').write_text('VALUE = "corrigé"\n', encoding='utf-8')
        fixed = self.commit('correctif')
        self.ok('loop', 'advance', '--by', 'dev', '--candidate', fixed)
        self.ok('gate', 'run', '--commit', fixed, '--by', 'auditor2')
        self.verdict('AU-001', 'audit', candidate=fixed)
        self.ok('loop', 'advance', '--by', 'auditor2', '--report', 'AU-001', '--severe-fixed', '0')
        self.verdict('BT-001', 'betatest', candidate=fixed)
        self.add_evidence('W-001', fixed)
        self.ok('close', 'W-001', '--candidate', fixed, '--environment', 'local')
        self.ok('loop', 'advance', '--by', 'tester2', '--report', 'BT-001')
        self.ok('loop', 'advance', '--by', 'o', '--action', 'commit-local', '--ref', 'HEAD')
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Bilan', '--vision-unchanged')
        self.assertEqual(next(i for i in self.items() if i['id'] == bug)['status'], 'done')
        self.assertEqual(self.state()['loop']['clean_streak'], 0)

    def test_fix_link_refuses_older_or_foreign_defects(self):
        old = self.add_item('Ancien', 'bug', 'BT-000', severity='low')
        items = json.loads((self.root / 'backlog.json').read_text(encoding='utf-8'))
        items['items'][0]['found_cycle'] = 0
        (self.root / 'backlog.json').write_text(json.dumps(items), encoding='utf-8')
        self.to_build()
        candidate = self.to_audit()
        self.assertTrue(candidate)
        self.ok('loop', 'advance', '--by', 'a', '--fix')
        self.refused('found in this cycle', 'backlog', 'fix', old, '--work', 'W-001')

    def test_gate_run_by_the_implementer_is_refused(self):
        self.to_build()
        candidate = self.to_audit()
        self.ok('gate', 'run', '--commit', candidate, '--by', 'dev')
        self.verdict('AU-001', 'audit')
        self.refused('ran its gate', 'loop', 'advance', '--by', 'auditor', '--report', 'AU-001', '--severe-fixed', '0')

    def test_rebind_follows_method_only_changes_and_asks_when_code_moved(self):
        self.to_build()
        candidate = self.to_audit()
        self.verdict('AU-001', 'audit')
        self.commit('method state')
        moved = self.git('rev-parse', 'HEAD')
        self.ok('rebind', 'AU-001', '--candidate', moved, '--by', 'auditor')
        record = (self.root / 'records/AU-001.html').read_text(encoding='utf-8')
        self.assertIn(moved, record)
        self.assertIn('No code changed', record)
        (self.repo / 'app.py').write_text('VALUE = "autre"\n', encoding='utf-8')
        later = self.commit('code')
        self.refused('Verify again', 'rebind', 'AU-001', '--candidate', later, '--by', 'auditor')
        self.ok('rebind', 'AU-001', '--candidate', later, '--by', 'auditor', '--reverified', 'Porte relancée')
        self.assertTrue(candidate)

    def test_po_todo_reaches_the_status_page(self):
        self.ok('po', 'add', '--text', 'Saisir les secrets')
        self.assertIn('Saisir les secrets', self.ok('status'))
        self.assertNotIn('rien', self.ok('status').split('Ce qui vous attend')[1])
        self.assertIn('Saisir les secrets', (self.root / 'STATUS.html').read_text(encoding='utf-8'))
        self.ok('po', 'done', 'PO-1')
        self.assertNotIn('Saisir les secrets', self.ok('status'))
        self.refused('Unknown item', 'po', 'done', 'PO-9')

    def test_next_action_follows_the_loop(self):
        self.edit_state(next_action='Mise en production prête mais non faite')
        self.ok('reindex')
        self.to_build()
        self.assertIn('construction', self.state()['next_action'])
        self.ok('loop', 'stop', '--reason', 'Fin')
        self.assertIn('arrêtée', self.state()['next_action'])

    def test_blocked_items_are_flagged_for_recheck_when_planning(self):
        bug = self.add_item('Accès', 'bug', 'BT-001')
        self.ok('backlog', 'update', bug, '--status', 'blocked', '--reason', 'Dépend de W-014')
        self.assertTrue(any('recheck' in line for line in json.loads(self.ok('next'))['attention']))

    def test_tester_limits_appear_with_the_cycle(self):
        item = self.add_item('Lot')
        self.work()
        self.ok('backlog', 'plan', item, '--work', 'W-001')
        self.mandate()
        self.ok('loop', 'advance', '--by', 'o', '--tester-model', 'Claude Opus 5.5', '--tester-env', 'local', '--tester-means', 'cli', '--tester-limits', 'clics simulés')
        candidate = self.to_audit()
        self.to_betatest(candidate, 1)
        self.to_integrate(candidate, 1)
        self.ok('loop', 'advance', '--by', 'o', '--action', 'commit-local', '--ref', 'HEAD')
        self.ok('loop', 'advance', '--by', 'o', '--note', 'Bilan', '--vision-unchanged')
        self.assertIn('clics simulés', (self.root / 'STATUS.html').read_text(encoding='utf-8'))

    def test_acceptance_records_the_question_and_shows_on_the_page(self):
        self.ok('tester', 'accept', '--model', 'GLM-5.3', '--by', 'G', '--question', 'GLM-5.3 en production ?', '--quote', 'Oui, ce risque')
        self.assertEqual(json.loads((self.root / 'models.json').read_text(encoding='utf-8'))['acceptances'][0]['question'], 'GLM-5.3 en production ?')
        self.assertIn('Oui, ce risque', (self.root / 'STATUS.html').read_text(encoding='utf-8'))


class Upgrade(LoopCase):
    def test_v6_project_moves_without_gaining_authority(self):
        p = self.state()
        for key in ('autonomy', 'vision', 'loop'):
            p.pop(key)
        p.update(schema_version=1, method_version='6.1.0', mode='cto', cto='Robertson', pending_acceptance=[])
        (self.root / 'project.json').write_text(json.dumps(p), encoding='utf-8')
        (self.root / 'backlog.json').unlink()
        self.refused('run the upgrade', 'state')
        self.assertIn('Upgraded', self.ok('upgrade'))
        p = self.state()
        self.assertEqual((p['schema_version'], p['autonomy']['level'], p['autonomy']['chosen_by']), (3, 'branch', None))
        self.assertNotIn('mode', p)
        self.assertTrue((self.root / 'backlog.json').exists())
        self.assertIn('Already', self.ok('upgrade'))

    def test_later_v7_version_is_recorded(self):
        self.edit_state(method_version='7.0.0-older')
        self.ok('reindex')
        self.assertIn('from 7.0.0-older', self.ok('upgrade'))
        self.assertEqual(self.state()['method_version'], m.VERSION)
        self.assertIn('Already', self.ok('upgrade'))

    def test_v6_parse_cache_is_not_reused(self):
        cache = self.root / '.method-cache.json'
        data = json.loads(cache.read_text(encoding='utf-8'))
        for value in data.values():
            value['signature'] = value['signature'][1:]
            value['entry'].pop('verdict', None)
        cache.write_text(json.dumps(data), encoding='utf-8')
        self.ok('reindex')
        self.ok('validate')


if __name__ == '__main__':
    unittest.main()
