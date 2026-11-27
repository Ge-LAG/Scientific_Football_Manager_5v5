"""The map: tickets, frontier, blocking, fog, scope, product decisions, PO cards and the inbox (docs/reference.md, The map;
Product decisions)."""
import json
import unittest

from helpers import ProjectCase, STRONG


class MapCase(ProjectCase):
    def setUp(self):
        self.p = self.new()
        self.p.write_vision()
        self.p.write_inbox()


class Tickets(MapCase):
    def test_every_ticket_type_can_be_added(self):
        for type_ in ('deliver', 'decide', 'research', 'prototype', 'task'):
            ident = self.p.add(f'Ticket de type {type_}', type_)
            t = self.p.ticket_state(ident)
            self.assertEqual((t['type'], t['status'], t['for']), (type_, 'open', 'agent'))

    def test_unknown_type_is_refused(self):
        self.p.refused('ticket', 'add', '--type', 'epic', '--title', 'Un grand chantier')
        self.assertEqual(self.p.map()['tickets'], [])

    def test_ticket_without_title_is_refused(self):
        self.p.refused('ticket', 'add', '--type', 'task', '--title', '   ')

    def test_duplicate_open_title_is_refused(self):
        self.p.add('Ajouter un bouton Enregistrer')
        self.assertRefusedWith(self.p, 'already has this title', 'ticket', 'add', '--type', 'deliver', '--title', 'ajouter un bouton enregistrer !')
        self.assertEqual(len(self.p.map()['tickets']), 1)

    def test_title_of_a_dropped_ticket_can_be_reused(self):
        first = self.p.add('Ajouter un bouton')
        self.p.ok('ticket', 'drop', first, '--by', 'orchestra', '--reason', 'remplacé')
        self.p.add('Ajouter un bouton')

    def test_serves_must_name_promises_vision_defines(self):
        ident = self.p.add('Écrire une note', 'deliver', '--serves', 'R1', 'P2')
        self.assertEqual(self.p.ticket_state(ident)['serves'], ['R1', 'P2'])
        self.assertRefusedWith(self.p, 'R9', 'ticket', 'add', '--type', 'deliver', '--title', 'Autre', '--serves', 'R9')
        self.p.refused('ticket', 'add', '--type', 'deliver', '--title', 'Autre encore', '--serves', 'feature-12')
        self.p.refused('ticket', 'update', ident, '--serves', 'P7')
        self.assertEqual(self.p.ticket_state(ident)['serves'], ['R1', 'P2'])

    def test_risk_defaults_to_normal_and_is_declared(self):
        ident = self.p.add('Écrire une note')
        self.assertEqual(self.p.ticket_state(ident)['risk'], 'normal')
        high = self.p.add('Changer le format des fichiers', 'deliver', '--risk', 'high')
        self.assertEqual(self.p.ticket_state(high)['risk'], 'high')
        self.p.refused('ticket', 'add', '--type', 'deliver', '--title', 'X', '--risk', 'extreme')

    def test_low_risk_never_serves_a_promise(self):
        # reference.md: "A ticket that serves a promise changes what a user observes, so it is never low risk."
        self.p.refused('ticket', 'add', '--type', 'deliver', '--title', 'Retoucher le texte', '--risk', 'low', '--serves', 'R1')
        ident = self.p.add('Retoucher le texte', 'deliver', '--risk', 'low')
        self.p.refused('ticket', 'update', ident, '--serves', 'R1')
        self.assertEqual(self.p.ticket_state(ident)['serves'], [])

    def test_short_and_padded_ids_name_the_same_ticket(self):
        # reference.md: "Ids are written T-012; T-12 names the same ticket."
        for _ in range(12):
            self.p.add(f'Ticket {_}')
        self.assertEqual(json.loads(self.p.ok('ticket', 'show', 'T-12'))['id'], 'T-012')
        self.p.ok('ticket', 'claim', 'T-12', '--by', 'bob')
        self.assertEqual(self.p.ticket_state('T-012')['claimed_by'], 'bob')
        blocked = self.p.add('Attend le douze', 'deliver', '--blocked-by', 'T-12')
        self.assertEqual(self.p.ticket_state(blocked)['blocked_by'], ['T-012'])

    def test_list_and_show(self):
        ident = self.p.add('Écrire une note')
        self.assertIn('Écrire une note', self.p.ok('ticket', 'list'))
        self.assertEqual(json.loads(self.p.ok('ticket', 'show', ident))['title'], 'Écrire une note')
        self.p.refused('ticket', 'show', 'T-999')


class Frontier(MapCase):
    def titles(self):
        return '\n'.join(self.p.frontier())

    def test_frontier_is_open_for_agent_unblocked_unclaimed(self):
        free = self.p.add('Libre')
        claimed = self.p.add('Déjà pris')
        self.p.ok('ticket', 'claim', claimed, '--by', 'bob')
        blocker = self.p.add('Bloquant', 'research')
        self.p.add('Bloqué', 'deliver', '--blocked-by', blocker)
        self.p.add('Pour le PO', 'task', '--for', 'po', '--where', 'Console', '--how', 'Créer le compte')
        resolved = self.p.add('Déjà résolu', 'research')
        self.p.ok('ticket', 'resolve', resolved, '--by', 'sam', '--answer', 'trouvé')
        frontier = self.titles()
        self.assertIn('Libre', frontier)
        self.assertIn('Bloquant', frontier)
        for absent in ('Déjà pris', '"Bloqué"', 'Pour le PO', 'Déjà résolu'):
            self.assertNotIn(absent, frontier)
        self.assertTrue(free)

    def test_map_text_shows_frontier(self):
        self.p.add('Libre')
        text = self.p.ok('map')
        self.assertIn('Frontier', text)
        self.assertIn('Libre', text)

    def test_resolving_a_blocker_unblocks(self):
        blocker = self.p.add('Trouver la bibliothèque', 'research')
        waiting = self.p.add('Écrire une note', 'deliver', '--blocked-by', blocker)
        self.assertNotIn('Écrire une note', self.titles())
        self.assertRefusedWith(self.p, 'blocked', 'ticket', 'claim', waiting, '--by', 'bob')
        out = self.p.ok('ticket', 'resolve', blocker, '--by', 'sam', '--answer', 'on prend la bibliothèque standard')
        self.assertIn('Écrire une note', out)
        self.assertIn('Écrire une note', self.titles())
        self.p.ok('ticket', 'claim', waiting, '--by', 'bob')

    def test_dropping_a_blocker_unblocks(self):
        blocker = self.p.add('Maquette', 'prototype')
        self.p.add('Écrire une note', 'deliver', '--blocked-by', blocker)
        self.p.ok('ticket', 'drop', blocker, '--by', 'orchestra', '--reason', 'inutile')
        self.assertIn('Écrire une note', self.titles())

    def test_unblock_by_update(self):
        blocker = self.p.add('Question', 'research')
        waiting = self.p.add('Écrire une note', 'deliver', '--blocked-by', blocker)
        self.p.ok('ticket', 'update', waiting, '--unblock', blocker)
        self.assertIn('Écrire une note', self.titles())

    def test_unknown_or_self_blocker_is_refused(self):
        self.p.refused('ticket', 'add', '--type', 'deliver', '--title', 'X', '--blocked-by', 'T-042')
        ident = self.p.add('Écrire une note')
        self.p.refused('ticket', 'update', ident, '--blocked-by', ident)

    def test_next_orders_severe_defects_then_po_requests(self):
        self.p.add('Ancien ticket')
        self.p.add('Demande du PO', 'deliver', '--origin', 'PO')
        self.p.add('Plantage au démarrage', 'deliver', '--kind', 'bug', '--severity', 'critical')
        frontier = self.p.frontier()
        self.assertIn('Plantage au démarrage', frontier[0])
        self.assertIn('Demande du PO', frontier[1])
        self.assertIn('Ancien ticket', frontier[2])

    def test_next_shows_fifteen_of_the_frontier(self):
        for n in range(17):
            self.p.add(f'Ticket numéro {n}')
        info = json.loads(self.p.ok('next', '--json'))
        self.assertEqual(len(info['frontier']), 15)
        self.assertEqual(info['frontier_more'], 2)


class Lifecycle(MapCase):
    def test_claim_records_who_and_leaves_the_frontier(self):
        ident = self.p.add('Écrire une note')
        self.p.ok('ticket', 'claim', ident, '--by', 'bob', '--model', STRONG, '--branch', 'feat/note')
        t = self.p.ticket_state(ident)
        self.assertEqual((t['status'], t['claimed_by'], t['branch']), ('claimed', 'bob', 'feat/note'))

    def test_claim_refusals(self):
        ident = self.p.add('Écrire une note')
        self.p.ok('ticket', 'claim', ident, '--by', 'bob')
        self.assertRefusedWith(self.p, 'bob', 'ticket', 'claim', ident, '--by', 'alice')
        card = self.p.add('Créer le compte', 'task', '--for', 'po', '--where', 'Console', '--how', 'Cliquer')
        self.p.refused('ticket', 'claim', card, '--by', 'alice')
        self.p.refused('ticket', 'claim', ident)  # no --by

    def test_built_only_by_the_claimer_and_only_for_deliver(self):
        ident = self.p.add('Écrire une note')
        self.p.refused('ticket', 'built', ident, '--by', 'bob', '--commit', 'abc123')  # not claimed
        self.p.ok('ticket', 'claim', ident, '--by', 'bob')
        self.p.refused('ticket', 'built', ident, '--by', 'alice', '--commit', 'abc123')
        research = self.p.add('Chercher', 'research')
        self.p.ok('ticket', 'claim', research, '--by', 'sam')
        self.p.refused('ticket', 'built', research, '--by', 'sam', '--commit', 'abc123')

    def test_release_puts_back_on_frontier(self):
        ident = self.p.add('Écrire une note')
        self.p.refused('ticket', 'release', ident, '--by', 'bob')  # nothing to release
        self.p.ok('ticket', 'claim', ident, '--by', 'bob')
        self.p.ok('ticket', 'release', ident, '--by', 'orchestra', '--reason', 'session perdue')
        t = self.p.ticket_state(ident)
        self.assertEqual((t['status'], t['claimed_by']), ('open', None))
        self.assertIn('Écrire une note', '\n'.join(self.p.frontier()))

    def test_resolve_closes_research_prototype_task(self):
        for type_ in ('research', 'prototype', 'task'):
            ident = self.p.add(f'Travail {type_}', type_)
            self.p.ok('ticket', 'resolve', ident, '--by', 'sam', '--answer', 'fait')
            self.assertEqual(self.p.ticket_state(ident)['status'], 'resolved')
            self.p.refused('ticket', 'resolve', ident, '--by', 'sam', '--answer', 'encore')

    def test_resolve_refusals(self):
        deliver = self.p.add('Écrire une note')
        self.assertRefusedWith(self.p, 'deliver', 'ticket', 'resolve', deliver, '--by', 'sam', '--answer', 'fait')
        decide = self.p.add('Quelle couleur ?', 'decide')
        self.assertRefusedWith(self.p, 'decide', 'ticket', 'resolve', decide, '--by', 'sam', '--answer', 'bleu')
        card = self.p.add('Créer le compte', 'task', '--for', 'po', '--where', 'Console', '--how', 'Cliquer')
        self.assertRefusedWith(self.p, 'po answer', 'ticket', 'resolve', card, '--by', 'sam', '--answer', 'fait')
        task = self.p.add('Copier les fichiers', 'task')
        self.p.refused('ticket', 'resolve', task, '--by', 'sam', '--answer', ' ')

    def test_drop_needs_a_reason_and_can_rule_out_of_scope(self):
        ident = self.p.add('Exporter en PDF')
        self.p.refused('ticket', 'drop', ident, '--by', 'orchestra')
        self.p.refused('ticket', 'drop', ident, '--by', 'orchestra', '--reason', '  ')
        self.p.ok('ticket', 'drop', ident, '--by', 'orchestra', '--reason', 'hors sujet', '--out-of-scope')
        self.assertEqual(self.p.ticket_state(ident)['status'], 'dropped')
        self.assertIn('Exporter en PDF', json.dumps(self.p.map()['out_of_scope'], ensure_ascii=False))
        self.p.refused('ticket', 'drop', ident, '--by', 'orchestra', '--reason', 'encore')

    def test_po_request_is_not_dropped_without_the_po_words(self):
        ident = self.p.add('Mode sombre', 'deliver', '--origin', 'PO')
        self.assertRefusedWith(self.p, '--po-said', 'ticket', 'drop', ident, '--by', 'orchestra', '--reason', 'pas utile')
        self.assertEqual(self.p.ticket_state(ident)['status'], 'open')
        self.p.ok('ticket', 'drop', ident, '--by', 'orchestra', '--reason', 'retiré', '--po-said', 'Laisse tomber le mode sombre.')
        t = self.p.ticket_state(ident)
        self.assertEqual(t['status'], 'dropped')
        self.assertIn('Laisse tomber le mode sombre.', json.dumps(t, ensure_ascii=False))

    def test_po_request_drop_refuses_blank_po_words(self):
        # Derived from "ticket drop then needs --po-said" with "the PO's exact words": blank text is not the PO's words.
        ident = self.p.add('Mode sombre', 'deliver', '--origin', 'PO')
        self.p.refused('ticket', 'drop', ident, '--by', 'orchestra', '--reason', 'retiré', '--po-said', '   ')
        self.assertEqual(self.p.ticket_state(ident)['status'], 'open')

    def test_closed_ticket_is_not_updated(self):
        ident = self.p.add('Chercher', 'research')
        self.p.ok('ticket', 'resolve', ident, '--by', 'sam', '--answer', 'fait')
        self.p.refused('ticket', 'update', ident, '--detail', 'autre chose')


class Cards(MapCase):
    def test_po_card_needs_where_and_how(self):
        self.assertRefusedWith(self.p, '--where', 'ticket', 'add', '--type', 'task', '--title', 'Créer le compte', '--for', 'po',
                               '--why', 'il faut un compte')
        self.p.refused('ticket', 'add', '--type', 'task', '--title', 'Créer le compte', '--for', 'po', '--where', 'Console')
        self.p.refused('ticket', 'add', '--type', 'task', '--title', 'Créer le compte', '--for', 'po', '--how', 'Cliquer')
        self.assertEqual(self.p.map()['tickets'], [])
        ident = self.p.add('Créer le compte', 'task', '--for', 'po', '--where', 'Console du fournisseur', '--how', 'Ouvrir', 'Créer')
        t = self.p.ticket_state(ident)
        self.assertEqual(t['for'], 'po')
        self.assertIn('Console du fournisseur', json.dumps(t, ensure_ascii=False))
        self.assertIn('Créer le compte', self.p.ok('ticket', 'list', '--for', 'po'))

    def test_turning_a_ticket_into_a_po_card_needs_where_and_how(self):
        ident = self.p.add('Acheter le domaine', 'task')
        self.p.refused('ticket', 'update', ident, '--for', 'po')
        self.assertEqual(self.p.ticket_state(ident)['for'], 'agent')

    def test_a_deliver_ticket_is_never_for_the_po(self):
        self.p.refused('ticket', 'add', '--type', 'deliver', '--title', 'Construire', '--for', 'po', '--where', 'Ici', '--how', 'Faire')


class FogAndScope(MapCase):
    def test_fog_add_and_clear(self):
        self.p.ok('fog', 'add', 'Faut-il gérer plusieurs carnets ?')
        self.assertIn('Faut-il gérer plusieurs carnets ?', self.p.ok('map'))
        self.p.refused('fog', 'clear', '3')
        ident = self.p.add('Plusieurs carnets ?', 'decide')
        self.p.refused('fog', 'clear', '1', '--ticket', 'T-099')
        self.p.ok('fog', 'clear', '1', '--ticket', ident)
        self.assertEqual(self.p.map()['fog'], [])
        self.assertNotIn('Faut-il gérer plusieurs carnets ?', self.p.ok('map'))

    def test_fog_clear_records_the_ticket_it_became(self):
        # reference.md: "fog clear N --ticket T-12 records that it became a ticket."
        self.p.ok('fog', 'add', 'Faut-il gérer plusieurs carnets ?')
        ident = self.p.add('Plusieurs carnets ?', 'decide')
        self.p.ok('fog', 'clear', '1', '--ticket', ident)
        state = json.dumps(self.p.map(), ensure_ascii=False)
        self.assertIn('Faut-il gérer plusieurs carnets ?', state,
                      'after fog clear --ticket, map.json keeps no record of the fog line nor of the ticket it became')

    def test_fog_add_refuses_blank(self):
        self.p.refused('fog', 'add', '  ')

    def test_scope_out_needs_a_reason(self):
        self.p.refused('scope', 'out', 'Partage public')
        self.p.refused('scope', 'out', 'Partage public', '--reason', ' ')
        self.p.ok('scope', 'out', 'Partage public', '--reason', 'pas un réseau social')
        self.assertEqual(self.p.map()['out_of_scope'][0]['text'], 'Partage public')
        self.assertIn('Partage public', self.p.ok('map'))


class Decisions(MapCase):
    def decide(self, ident, *extra, kind='in-vision', basis='R1'):
        args = ['decide', ident, '--by', 'orchestra', '--model', STRONG, '--choice', 'Bleu', '--why', 'sobre']
        if kind is not None:
            args += ['--class', kind]
        if basis is not None:
            args += ['--basis', basis]
        return args + list(extra)

    def test_decide_needs_a_basis(self):
        ident = self.p.add('Quelle couleur ?', 'decide')
        self.p.refused(*self.decide(ident, basis=None))
        self.p.refused(*self.decide(ident, basis='  '))
        self.assertEqual(self.p.ticket_state(ident)['status'], 'open')

    def test_decide_needs_a_class(self):
        ident = self.p.add('Quelle couleur ?', 'decide')
        self.p.refused(*self.decide(ident, kind=None))
        self.p.refused(*self.decide(ident, kind='obvious'))
        self.assertEqual(self.p.ticket_state(ident)['status'], 'open')

    def test_decide_settles_the_question_and_unblocks(self):
        ident = self.p.add('Quelle couleur ?', 'decide')
        waiting = self.p.add('Peindre le bouton', 'deliver', '--blocked-by', ident)
        self.p.ok(*self.decide(ident))
        t = self.p.ticket_state(ident)
        self.assertEqual(t['status'], 'resolved')
        self.assertEqual(t['decision']['basis'], 'R1')
        self.assertIn('Peindre le bouton', '\n'.join(self.p.frontier()))
        self.assertTrue(waiting)

    def test_decide_refusals(self):
        deliver = self.p.add('Construire')
        self.p.refused(*self.decide(deliver))
        ident = self.p.add('Quelle couleur ?', 'decide')
        self.p.ok(*self.decide(ident))
        self.p.refused(*self.decide(ident))

    def test_decide_new_files_and_settles(self):
        self.p.refused('decide', 'new', '--by', 'orchestra', '--model', STRONG, '--class', 'in-vision', '--choice', 'Oui',
                       '--why', 'simple', '--basis', 'R1')  # no --title
        out = self.p.ok('decide', 'new', '--title', 'Trier par date ?', '--by', 'orchestra', '--model', STRONG, '--class', 'in-vision',
                        '--choice', 'Oui', '--why', 'simple', '--basis', 'R1')
        self.assertIn('Trier par date ?', out)
        t = self.p.map()['tickets'][-1]
        self.assertEqual((t['type'], t['status'], t['title']), ('decide', 'resolved', 'Trier par date ?'))

    def test_vision_silent_decision_is_an_assumption_until_written(self):
        ident = self.p.add('Quelle police ?', 'decide')
        out = self.p.ok(*self.decide(ident, kind='vision-silent', basis='Comment arbitrer'))
        self.assertIn('assumption', out)
        attention = json.loads(self.p.ok('next', '--json'))['attention']
        self.assertTrue(any('assumption' in a for a in attention), attention)
        page = self.p.status_html()
        self.assertIn('Quelle police ?', page)
        self.assertIn('hypothèse, à confirmer', page)
        self.p.write_vision(part_b_extra='\nHypothèse : police système (décision « Quelle police ? »).\n')
        attention = json.loads(self.p.ok('next', '--json'))['attention']
        self.assertFalse(any('assumption' in a for a in attention), attention)

    def test_escalate_makes_a_po_card(self):
        ident = self.p.add('Payer un nom de domaine ?', 'decide')
        self.p.refused('escalate', ident, '--by', 'orchestra', '--where', 'Ici', '--how', 'Répondre')  # no --why
        self.p.refused('escalate', ident, '--by', 'orchestra', '--why', 'Dépense', '--how', 'Répondre')  # no --where
        self.p.refused('escalate', ident, '--by', 'orchestra', '--why', 'Dépense', '--where', 'Ici')  # no --how
        self.p.ok('escalate', ident, '--by', 'orchestra', '--why', 'C’est une dépense', '--where', 'Dans la conversation',
                  '--how', 'Dites oui ou non', '--recommend', 'Oui')
        t = self.p.ticket_state(ident)
        self.assertEqual((t['for'], t['status']), ('po', 'open'))
        self.assertRefusedWith(self.p, 'po answer', *self.decide(ident))
        self.p.refused('ticket', 'claim', ident, '--by', 'bob')

    def test_escalate_only_decide_or_task(self):
        ident = self.p.add('Construire')
        self.p.refused('escalate', ident, '--by', 'orchestra', '--why', 'X', '--where', 'Ici', '--how', 'Faire')

    def test_po_answer_settles_a_card_and_unblocks(self):
        ident = self.p.add('Payer un nom de domaine ?', 'decide')
        self.p.add('Mettre en ligne', 'deliver', '--blocked-by', ident)
        self.p.ok('escalate', ident, '--by', 'orchestra', '--why', 'Dépense', '--where', 'Conversation', '--how', 'Répondre')
        self.p.refused('po', 'answer', ident, '--quote', '  ')
        self.p.ok('po', 'answer', ident, '--quote', 'Oui, achète-le.')
        t = self.p.ticket_state(ident)
        self.assertEqual(t['status'], 'resolved')
        self.assertIn('Oui, achète-le.', json.dumps(t, ensure_ascii=False))
        self.assertIn('Mettre en ligne', '\n'.join(self.p.frontier()))

    def test_po_answer_refuses_a_ticket_not_waiting_for_the_po(self):
        ident = self.p.add('Quelle couleur ?', 'decide')
        self.p.refused('po', 'answer', ident, '--quote', 'Bleu')

    def test_po_overrule_and_confirm(self):
        first = self.p.add('Quelle police ?', 'decide')
        second = self.p.add('Quelle taille ?', 'decide')
        self.p.ok(*self.decide(first, kind='vision-silent', basis='Comment arbitrer'))
        self.p.ok(*self.decide(second, kind='vision-silent', basis='Comment arbitrer'))
        self.p.ok('po', 'overrule', first, '--quote', 'Non, une police avec empattements.')
        self.p.ok('po', 'confirm', second, '--quote', 'Oui, très bien.')
        self.assertTrue(self.p.ticket_state(first)['decision']['overruled'])
        self.assertTrue(self.p.ticket_state(second)['decision']['confirmed'])
        page = self.p.status_html()
        self.assertIn('annulée par vous', page)
        self.assertIn('confirmée par vous', page)
        attention = json.loads(self.p.ok('next', '--json'))['attention']
        self.assertFalse(any('assumption' in a for a in attention), attention)

    def test_po_ruling_needs_a_decision_and_words(self):
        ident = self.p.add('Quelle couleur ?', 'decide')
        self.p.refused('po', 'overrule', ident, '--quote', 'Non')
        self.p.ok(*self.decide(ident))
        self.p.refused('po', 'confirm', ident, '--quote', ' ')


class Inbox(MapCase):
    def test_inbox_prints_the_po_words_without_the_template(self):
        self.assertIn('no feedback', self.p.ok('inbox'))
        self.p.write_inbox('Je voudrais un mode sombre.\n')
        out = self.p.ok('inbox')
        self.assertIn('Je voudrais un mode sombre.', out)
        self.assertNotIn('Écrivez ici', out)

    def test_inbox_done_empties_the_file(self):
        self.p.write_inbox('Je voudrais un mode sombre.\n')
        self.p.refused('inbox', 'done')
        self.p.ok('inbox', 'done', '--by', 'orchestra')
        self.assertNotIn('mode sombre', self.p.read('Retours-PO.md'))
        self.assertIn('no feedback', self.p.ok('inbox'))
        attention = json.loads(self.p.ok('next', '--json'))['attention']
        self.assertFalse(any('Retours-PO.md' in a for a in attention), attention)


if __name__ == '__main__':
    unittest.main()
