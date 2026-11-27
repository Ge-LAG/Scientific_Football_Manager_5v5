"""next, status and STATUS.html, brief, checkpoint, validate, harness entry, models (docs/reference.md, Hand-over;
Run, resume, status; Setup and registries; START.md, Language)."""
import json
import re
import unittest

from helpers import MID, SMALL, STRONG, STRONG_A, UNKNOWN, ProjectCase

GUIDED_TITLE = 'Explicit rules for a mid or small model'


class Next(ProjectCase):
    def test_idle_project_gets_setup_guidance(self):
        p = self.new()
        info = json.loads(p.ok('next', '--json'))
        self.assertEqual(info['run'], 'idle')
        for step in ('init', 'autonomy set', 'vision accept', 'means set', 'gates.json'):
            self.assertIn(step, info['do'])
        self.assertIn('Do:', p.ok('next'))

    def test_set_up_project_is_told_to_start(self):
        p = self.new()
        p.setup()
        self.assertIn('run start', json.loads(p.ok('next', '--json'))['do'])

    def test_po_feedback_comes_first(self):
        p = self.new()
        p.setup()
        p.write_inbox('Le bouton devrait être plus grand.\n')
        attention = json.loads(p.ok('next', '--json'))['attention']
        self.assertTrue(any('Retours-PO.md' in a for a in attention), attention)
        self.assertFalse(any('PAUSE' in a for a in attention), attention)

    def test_the_word_pause_is_flagged(self):
        p = self.new()
        p.setup()
        p.write_inbox('PAUSE\n')
        attention = json.loads(p.ok('next', '--json'))['attention']
        self.assertTrue(any('PAUSE' in a and 'run pause' in a for a in attention), attention)

    def test_unwritten_assumptions_are_flagged(self):
        p = self.new()
        p.setup()
        p.ok('decide', 'new', '--title', 'Quelle police ?', '--by', 'orchestra', '--model', STRONG, '--class', 'vision-silent',
             '--choice', 'Système', '--why', 'sobre', '--basis', 'Comment arbitrer')
        attention = json.loads(p.ok('next', '--json'))['attention']
        self.assertTrue(any('Hypothèse' in a for a in attention), attention)

    def test_frontier_is_listed(self):
        p = self.new()
        p.setup()
        p.add('Écrire une note')
        text = p.ok('next')
        self.assertIn('Frontier', text)
        self.assertIn('Écrire une note', text)

    def test_running_with_an_empty_map_invents_nothing(self):
        p = self.new()
        p.setup()
        p.ok('run', 'start')
        info = json.loads(p.ok('next', '--json'))
        self.assertEqual(info['frontier'], [])
        self.assertTrue(any('Do not invent' in a for a in info['attention']), info['attention'])
        self.assertEqual(p.map()['tickets'], [])
        self.assertIn('none', p.ok('next'))

    def test_resume_point_is_shown(self):
        p = self.new()
        p.ok('checkpoint', '--by', 'orchestra', '--state', 'La note s’écrit', '--next', 'Ajouter la recherche', '--how', 'git switch main')
        text = p.ok('next')
        self.assertIn('Ajouter la recherche', text)
        self.assertIn('git switch main', text)

    def test_paused_run_waits(self):
        p = self.new()
        p.setup()
        p.ok('run', 'start')
        p.ok('run', 'pause', '--reason', 'PAUSE écrit par le PO')
        info = json.loads(p.ok('next', '--json'))
        self.assertIn('PAUSE écrit par le PO', info['do'])


class StatusPage(ProjectCase):
    def setUp(self):
        self.p = self.new()
        self.p.setup()

    def test_status_summary_is_in_french(self):
        out = self.p.ok('status')
        for word in ('Travail', 'Autonomie', 'Carte', 'À vous de jouer'):
            self.assertIn(word, out)
        for english in ('Run ', 'Autonomy', 'tickets open', 'Nothing'):
            self.assertNotIn(english, out)

    def test_status_rebuilds_the_page(self):
        (self.p.root / 'STATUS.html').unlink(missing_ok=True)
        self.p.ok('status')
        page = self.p.status_html()
        self.assertIn('lang="fr"', page)
        self.assertIn('À vous de jouer', page)

    def test_state_commands_rewrite_the_page(self):
        (self.p.root / 'STATUS.html').unlink(missing_ok=True)
        self.p.add('Écrire une note')
        self.assertIn('Écrire une note', self.p.status_html())

    def test_po_card_shows_where_and_how(self):
        self.p.add('Créer le compte du fournisseur', 'task', '--for', 'po', '--why', 'Il faut une clé.', '--where', 'Console du fournisseur',
                   '--how', 'Ouvrez la console', 'Créez une clé', '--expect', 'Une clé apparaît', '--minutes', '5')
        page = self.p.status_html()
        for text in ('Créer le compte du fournisseur', 'Console du fournisseur', 'Ouvrez la console', 'Créez une clé', 'Une clé apparaît'):
            self.assertIn(text, page)
        self.assertIn('Créer le compte du fournisseur', self.p.ok('status'))

    def test_tickets_are_named_by_title_never_by_id(self):
        p = self.p
        blocker = p.add('Choisir la bibliothèque', 'research')
        p.add('Écrire une note', 'deliver', '--blocked-by', blocker)
        p.add('Plantage', 'deliver', '--kind', 'bug', '--severity', 'high')
        claimed = p.add('Effacer une note')
        p.ok('ticket', 'claim', claimed, '--by', 'bob')
        decided = p.add('Quelle couleur ?', 'decide')
        p.ok('decide', decided, '--by', 'orchestra', '--model', STRONG, '--class', 'in-vision', '--choice', 'Bleu', '--why', 'sobre', '--basis', 'R1')
        p.add('Créer le compte', 'task', '--for', 'po', '--where', 'Console', '--how', 'Cliquer')
        page = p.status_html() + p.ok('status')
        self.assertIsNone(re.search(r'T-\d{3}', page), 'an id appears where the PO reads')
        for title in ('Choisir la bibliothèque', 'Écrire une note', 'Plantage', 'Effacer une note', 'Quelle couleur ?', 'Créer le compte'):
            self.assertIn(title, page)


class Brief(ProjectCase):
    def setUp(self):
        self.p = self.new()
        self.p.setup()
        self.ticket = self.p.add('Écrire une note', 'deliver', '--serves', 'R1', '--criteria', 'A1 la note est enregistrée')
        self.research = self.p.add('Trouver un format de fichier', 'research')

    def test_brief_carries_role_ticket_promises_and_skills(self):
        out = self.p.ok('brief', self.ticket, '--role', 'builder', '--model', STRONG, '--skills', 'test-first', 'diagnose')
        self.assertIn('# Role · Builder', out)
        self.assertIn('Écrire une note', out)
        self.assertIn('A1 la note est enregistrée', out)
        self.assertIn('R1', out)
        self.assertIn('Une personne observe le résultat R1 sans aide.', out)
        self.assertIn(str(self.p.root / 'skills' / 'test-first' / 'SKILL.md'), out)
        self.assertIn(str(self.p.root / 'skills' / 'diagnose' / 'SKILL.md'), out)
        self.assertIn('Boundaries', out)
        self.assertIn('DONE_WITH_CONCERNS', out)

    def test_at_most_three_skills(self):
        self.assertRefusedWith(self.p, '3', 'brief', self.ticket, '--role', 'builder', '--model', STRONG,
                               '--skills', 'test-first', 'diagnose', 'ui-craft', 'code-review')

    def test_unknown_skill_is_refused(self):
        self.p.refused('brief', self.ticket, '--role', 'builder', '--model', STRONG, '--skills', 'magic')

    def test_role_must_fit_the_ticket_type(self):
        self.p.refused('brief', self.ticket, '--role', 'scout', '--model', STRONG)
        for role in ('builder', 'reviewer', 'tester'):
            self.p.refused('brief', self.research, '--role', role, '--model', STRONG)
        self.p.ok('brief', self.research, '--role', 'scout', '--model', STRONG)

    def test_scout_only_on_research_prototype_or_task(self):
        # reference.md / brief: "a scout on a research, prototype or task ticket" (the tool's own refusal says so).
        decide = self.p.add('Quelle couleur ?', 'decide')
        self.p.refused('brief', decide, '--role', 'scout', '--model', STRONG)

    def test_guided_rules_for_b_c_or_unknown_models(self):
        for model in (MID, SMALL, UNKNOWN):
            out = self.p.ok('brief', self.ticket, '--role', 'builder', '--model', model)
            self.assertIn(GUIDED_TITLE, out, model)

    def test_no_guided_rules_for_s_or_a_models(self):
        for model in (STRONG, STRONG_A):
            out = self.p.ok('brief', self.ticket, '--role', 'builder', '--model', model)
            self.assertNotIn(GUIDED_TITLE, out, model)

    def test_reviewer_and_tester_briefs(self):
        out = self.p.ok('brief', self.ticket, '--role', 'tester', '--model', STRONG, '--skills', 'use-like-a-person')
        self.assertIn('# Role · Tester', out)
        self.assertIn('cli', out)
        out = self.p.ok('brief', self.ticket, '--role', 'reviewer', '--model', STRONG)
        self.assertIn('# Role · Reviewer', out)


class Checkpoint(ProjectCase):
    def setUp(self):
        self.p = self.new()

    def journal(self):
        script = self.p.tmp / 'journal.py'
        record = self.p.tmp / 'calls.jsonl'
        script.write_text('import json, sys\n'
                          f'with open({str(record)!r}, "a", encoding="utf-8") as f:\n'
                          '    f.write(json.dumps(sys.argv[1:]) + "\\n")\n', encoding='utf-8')
        return script, record

    def test_checkpoint_needs_its_fields(self):
        p = self.p
        p.refused('checkpoint', '--by', 'orchestra', '--next', 'n', '--how', 'h')
        p.refused('checkpoint', '--by', 'orchestra', '--state', 's', '--how', 'h')
        p.refused('checkpoint', '--by', 'orchestra', '--state', 's', '--next', 'n')
        p.refused('checkpoint', '--state', 's', '--next', 'n', '--how', 'h')

    def test_checkpoint_writes_the_resume_point(self):
        self.p.ok('checkpoint', '--by', 'orchestra', '--state', 'Note écrite', '--next', 'Recherche', '--how', 'cd repo', '--blocker', 'Clé absente')
        resume = self.p.project()['resume']
        self.assertEqual((resume['state'], resume['next'], resume['how'], resume['by'], resume['blocker']),
                         ('Note écrite', 'Recherche', 'cd repo', 'orchestra', 'Clé absente'))
        self.assertIn('Note écrite', self.p.status_html())

    def test_checkpoint_writes_the_journal_when_configured(self):
        script, record = self.journal()
        self.p.refused('checkpoint', 'set', '--journal', str(script))
        self.p.ok('checkpoint', 'set', '--journal', str(script), '--project', 'carnet')
        out = self.p.ok('checkpoint', '--by', 'orchestra', '--state', 'Note écrite', '--next', 'Recherche', '--how', 'cd repo',
                        '--tool', 'Claude Code', '--blocker', 'Clé absente')
        self.assertIn('journal', out.lower())
        args = json.loads(record.read_text(encoding='utf-8').splitlines()[0])
        self.assertEqual(args[0], 'checkpoint')
        pairs = dict(zip(args[1::2], args[2::2]))
        self.assertEqual(pairs.get('--project'), 'carnet')
        self.assertEqual(pairs.get('--author'), 'orchestra')
        self.assertEqual(pairs.get('--tool'), 'Claude Code')
        self.assertEqual(pairs.get('--state'), 'Note écrite')
        self.assertEqual(pairs.get('--next'), 'Recherche')
        self.assertEqual(pairs.get('--how'), 'cd repo')
        self.assertIn('Clé absente', args)

    def test_unreachable_journal_does_not_fail_the_command(self):
        self.p.ok('checkpoint', 'set', '--journal', str(self.p.tmp / 'absent' / 'journal.py'), '--project', 'carnet')
        out = self.p.ok('checkpoint', '--by', 'orchestra', '--state', 'Note écrite', '--next', 'Recherche', '--how', 'cd repo')
        self.assertIn('not written', out)
        self.assertEqual(self.p.project()['resume']['state'], 'Note écrite')


class Validate(ProjectCase):
    def test_sound_state(self):
        p = self.new()
        p.write_vision()
        p.add('Écrire une note')
        code, out, _ = p.run('validate')
        self.assertEqual(code, 0, out)

    def test_broken_state_is_reported(self):
        p = self.new()
        p.write_vision()
        ident = p.add('Écrire une note')
        state = p.map()
        state['tickets'][0]['blocked_by'] = ['T-404']
        (p.root / 'map.json').write_text(json.dumps(state), encoding='utf-8')
        code, out, _ = p.run('validate')
        self.assertEqual(code, 1)
        self.assertIn('T-404', out)
        self.assertTrue(ident)

    def test_a_check_that_calls_a_command_of_an_older_method_is_reported(self):
        # Such a check can only fail: validate and next say so before a gate is run for nothing.
        p = self.new()
        p.setup()
        p.set_gates(('python .method/tools/method.py validate', 'python .method/tools/method.py reindex --full'))
        code, out, _ = p.run('validate')
        self.assertEqual(code, 1, out)
        self.assertIn('check2 calls method.py reindex', out)
        self.assertNotIn('check1 calls', out)
        attention = json.loads(p.ok('next', '--json'))['attention']
        self.assertTrue(any('check2 calls method.py reindex' in a for a in attention), attention)
        p.set_gates(('python .method/tools/method.py validate',))
        self.assertEqual(p.run('validate')[0], 0)


class OlderMethod(ProjectCase):
    """What still asks an older method for something: read from text, by the tool that replaced it."""

    def test_gone_calls_reads_commands_forms_and_options(self):
        import base
        cases = {'python .method/tools/method.py reindex --full': ['reindex'],
                 'python ".method/tools/method.py" po ask "Trier par date ?"': ['po ask'],
                 'python .method/tools/method.py validate --project-ready && echo ok': ['validate --project-ready'],
                 'Run method.py --root .method health.': ['health'],
                 'method.py next; method.py loop start --cycles 3': ['loop'],
                 'python .method/tools/method.py validate': [],
                 'python .method/tools/method.py po answer T-1 --quote "Oui"': [],
                 'python .method/tools/method.py deploy record --target preprod --po-said "Vas-y"': [],
                 'The tool is `.method/tools/method.py` and nothing else.': []}
        for text, expected in cases.items():
            with self.subTest(text=text):
                self.assertEqual(base.gone_calls(text), expected)

    def test_entry_file_lines_that_call_an_older_method_are_flagged(self):
        p = self.new()
        p.setup()
        p.write('AGENTS.md', '# Projet\n\nRun `python .method/tools/method.py health` first.\nThen `python .method/tools/method.py next`.\n'
                             'The start page is `.method/START.html`.\n')
        p.ok('harness', 'entry', 'Codex', '--write')
        attention = ' '.join(json.loads(p.ok('next', '--json'))['attention'])
        self.assertIn('AGENTS.md, line 3', attention)
        self.assertIn('AGENTS.md, line 5', attention)
        self.assertNotIn('AGENTS.md, line 4', attention)
        # The method's own pointer is never one of them.
        self.assertEqual(attention.count('AGENTS.md, line'), 2)


class HarnessEntry(ProjectCase):
    def setUp(self):
        self.p = self.new()

    def test_list_and_show(self):
        self.assertIn('Claude Code', self.p.ok('harness', 'list'))
        self.assertIn('CLAUDE.md', self.p.ok('harness', 'show', 'claude-code'))
        self.p.refused('harness', 'show', 'not-a-tool')

    def test_entry_without_write_changes_nothing(self):
        out = self.p.ok('harness', 'entry', 'Claude Code')
        self.assertIn('.method/START.md', out)
        self.assertFalse((self.p.repo / 'CLAUDE.md').exists())

    def test_write_creates_the_entry_file(self):
        self.p.ok('harness', 'entry', 'Claude Code', '--write')
        text = self.p.read('CLAUDE.md')
        self.assertIn('.method/START.md', text)
        self.assertNotIn('The six rules', text)  # a pointer, never a copy

    def test_write_appends_and_keeps_the_rest(self):
        self.p.write('AGENTS.md', '# Mes règles\n\nNe jamais toucher au dossier data/.\n')
        self.p.ok('harness', 'entry', 'Codex', '--write')
        text = self.p.read('AGENTS.md')
        self.assertTrue(text.startswith('# Mes règles\n\nNe jamais toucher au dossier data/.\n'))
        self.assertIn('.method/START.md', text)

    def test_write_creates_nested_entry_files(self):
        self.p.ok('harness', 'entry', 'Cursor', '--write')
        self.assertIn('.method/START.md', self.p.read('.cursor/rules/method.mdc'))

    def test_unknown_tool_is_refused(self):
        self.p.refused('harness', 'entry', 'not-a-tool', '--write')

    def test_write_updates_an_existing_pointer_and_keeps_the_rest(self):
        before = '# Avant\n\n<!-- METHOD:START -->\nAncien pointeur vers la V8\n<!-- METHOD:END -->\n\n# Après\nTexte final.\n'
        self.p.write('CLAUDE.md', before)
        self.p.ok('harness', 'entry', 'Claude Code', '--write')
        text = self.p.read('CLAUDE.md')
        self.assertNotIn('Ancien pointeur', text)
        self.assertTrue(text.startswith('# Avant\n\n<!-- METHOD:START -->'))
        self.assertTrue(text.endswith('<!-- METHOD:END -->\n\n# Après\nTexte final.\n'))
        self.assertEqual(text.count('<!-- METHOD:START -->'), 1)
        self.p.ok('harness', 'entry', 'Claude Code', '--write')
        self.assertEqual(self.p.read('CLAUDE.md'), text)


class Models(ProjectCase):
    def test_list_and_set(self):
        p = self.new()
        self.assertIn(STRONG.replace('claude-opus-5-5', 'Claude Opus 5.5'), p.ok('models', 'list'))
        p.refused('models', 'set', 'Tiny 1', '--tier', 'Z', '--source', 'https://example.invalid')
        p.ok('models', 'set', 'Tiny 1', '--tier', 'A', '--source', 'https://example.invalid/2026-11')
        ticket = p.add('Écrire une note')
        self.assertNotIn('Explicit rules', p.ok('brief', ticket, '--role', 'builder', '--model', 'Tiny 1'))
        p.ok('models', 'set', 'Tiny 1', '--tier', 'C', '--source', 'https://example.invalid/2026-12')
        self.assertIn('Explicit rules', p.ok('brief', ticket, '--role', 'builder', '--model', 'tiny-1'))


class Init(ProjectCase):
    def test_init_names_the_project_and_creates_the_files(self):
        p = self.new()
        p.ok('init', '--name', 'Carnet', '--po', 'Camille')
        state = p.project()
        self.assertEqual((state['name'], state['po'], state['template']), ('Carnet', 'Camille', False))
        self.assertTrue((p.repo / 'Vision.md').is_file())
        self.assertTrue((p.repo / 'Retours-PO.md').is_file())


if __name__ == '__main__':
    unittest.main()
