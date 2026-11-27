"""Vision.md: init, accept, record, check, depth (docs/reference.md, Vision)."""
import json
import unittest

from helpers import ProjectCase, vision_text


class Vision(ProjectCase):
    def setUp(self):
        self.p = self.new()

    def test_init_creates_vision_and_inbox_once(self):
        out = self.p.ok('vision', 'init')
        self.assertTrue((self.p.repo / 'Vision.md').is_file())
        self.assertTrue((self.p.repo / 'Retours-PO.md').is_file())
        self.assertIn('Vision.md', out)
        self.p.write('Vision.md', 'mon texte')
        self.p.ok('vision', 'init')
        self.assertEqual(self.p.read('Vision.md'), 'mon texte')

    def test_accept_refuses_the_template_placeholders(self):
        self.p.ok('vision', 'init')
        self.assertRefusedWith(self.p, 'À_COMPLÉTER', 'vision', 'accept', '--by', 'Guillaume', '--quote', 'OK')
        self.assertIsNone(self.p.project()['vision']['foundations_sha256'])

    def test_accept_refuses_a_single_leftover_placeholder(self):
        self.p.write('Vision.md', vision_text(part_b_extra='\nÀ_COMPLÉTER\n'))
        self.p.refused('vision', 'accept', '--by', 'Guillaume', '--quote', 'OK')

    def test_accept_needs_a_result_in_part_a(self):
        self.p.write('Vision.md', vision_text(results=()))
        self.assertRefusedWith(self.p, 'R1', 'vision', 'accept', '--by', 'Guillaume', '--quote', 'OK')

    def test_accept_needs_the_result_inside_the_foundations(self):
        text = vision_text(results=()).replace('### Les grandes fonctions', 'R1. Un résultat écrit hors de la partie A.\n\n### Les grandes fonctions')
        self.p.write('Vision.md', text)
        self.p.refused('vision', 'accept', '--by', 'Guillaume', '--quote', 'OK')

    def test_accept_needs_a_journey(self):
        self.p.write('Vision.md', vision_text(journeys=()))
        self.assertRefusedWith(self.p, 'P1', 'vision', 'accept', '--by', 'Guillaume', '--quote', 'OK')

    def test_accept_needs_the_po_name_and_words(self):
        self.p.write_vision()
        self.p.refused('vision', 'accept', '--by', 'Guillaume', '--quote', '  ')
        self.p.refused('vision', 'accept', '--quote', 'OK')

    def test_check_before_and_after_accept(self):
        self.p.write_vision()
        code, out, _ = self.p.run('vision', 'check')
        self.assertEqual(code, 1, out)
        self.p.accept_vision()
        code, out, _ = self.p.run('vision', 'check')
        self.assertEqual(code, 0, out)
        v = self.p.project()['vision']
        self.assertEqual(v['accepted_by'], 'Guillaume')
        self.assertIn('Révision 1', self.p.read('Vision.md').split('<!-- JOURNAL -->')[1])

    def test_check_detects_an_unrecorded_change_and_record_fixes_it(self):
        self.p.write_vision()
        self.p.accept_vision()
        text = self.p.read('Vision.md').replace('Sobre et rassurant.', 'Sobre, rassurant et rapide.')
        self.p.write('Vision.md', text)
        code, out, _ = self.p.run('vision', 'check')
        self.assertEqual(code, 1)
        self.assertIn('vision record', out)
        self.p.refused('vision', 'record', '--source', 'orchestra', '--note', ' ')
        self.p.ok('vision', 'record', '--source', 'orchestra', '--note', 'Le ton devient aussi rapide.')
        code, out, _ = self.p.run('vision', 'check')
        self.assertEqual(code, 0, out)
        journal = self.p.read('Vision.md').split('<!-- JOURNAL -->')[1]
        self.assertIn('Le ton devient aussi rapide.', journal)
        self.assertEqual(self.p.project()['vision']['revision'], 2)

    def test_check_detects_a_changed_foundation_and_only_accept_confirms_it(self):
        self.p.write_vision()
        self.p.accept_vision()
        text = self.p.read('Vision.md').replace('Un réseau social.', 'Un réseau social, ni une messagerie.')
        self.p.write('Vision.md', text)
        code, out, _ = self.p.run('vision', 'check')
        self.assertEqual(code, 1)
        self.assertIn('foundations', out.lower())
        self.p.refused('vision', 'record', '--source', 'orchestra', '--note', 'Ajout')
        self.p.accept_vision()
        self.assertEqual(self.p.run('vision', 'check')[0], 0)

    def test_record_refused_before_accept(self):
        self.p.write_vision()
        self.p.refused('vision', 'record', '--source', 'orchestra', '--note', 'Ajout')

    def test_accept_refuses_without_journal_marker(self):
        self.p.write('Vision.md', vision_text().replace('<!-- JOURNAL -->', ''))
        self.p.refused('vision', 'accept', '--by', 'Guillaume', '--quote', 'OK')

    def test_depth_counts_without_judging(self):
        self.p.write_vision()
        depth = json.loads(self.p.ok('vision', 'depth'))
        self.assertEqual(depth['results'], ['R1', 'R2'])
        self.assertEqual(depth['journeys'], ['P1', 'P2'])

    def test_vision_map_lists_each_promise(self):
        self.p.write_vision()
        promises = json.loads(self.p.ok('vision', 'map'))
        self.assertEqual([r['id'] for r in promises['promises']], ['R1', 'R2', 'P1', 'P2'])
        self.assertEqual(promises['never_observed'], ['R1', 'R2', 'P1', 'P2'])

    def test_vision_map_names_the_replay_of_a_journey(self):
        self.p.write_vision()
        self.p.set_gates(extra={'checks': [{'name': 'parcours', 'kind': 'journey', 'command': 'python -c "pass"', 'covers': ['P1']}]})
        rows = {r['id']: r for r in json.loads(self.p.ok('vision', 'map'))['promises']}
        self.assertEqual(rows['P1']['replays'], ['parcours'])
        self.assertEqual(rows['P2']['replays'], [])

    def test_means_set_accepts_only_known_means(self):
        self.p.ok('means', 'set', 'web-ui', 'cli')
        self.assertEqual(self.p.project()['required_means'], ['web-ui', 'cli'])
        self.p.refused('means', 'set', 'telepathy')
        self.assertEqual(self.p.project()['required_means'], ['web-ui', 'cli'])


if __name__ == '__main__':
    unittest.main()
