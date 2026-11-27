"""The map: one list of tickets, what is still unclear, what is out of scope, and the product decisions."""
import json
import re

import base as b
import vision as vi

CARD_FIELDS = ('why', 'recommend', 'where', 'how', 'expect', 'if_nothing', 'minutes', 'script')


def canonical(ident):
    """T-12, t-12 and T-012 name the same ticket."""
    text = (ident or '').strip()
    match = re.fullmatch(r'[Tt]-?0*(\d+)', text)
    return f'T-{int(match.group(1)):03d}' if match else text


def find(m, ident):
    wanted = canonical(ident)
    ticket = next((t for t in m['tickets'] if t['id'] == wanted), None)
    if not ticket:
        raise b.MethodError(f'Unknown ticket: {ident}. List them with ticket list --status all.')
    return ticket


def claimers(ticket):
    """Everyone who ever held the ticket: releasing it does not make its builder a stranger to the code."""
    names = [ticket.get('claimed_by'), *(entry.get('was') for entry in ticket.get('history', []))]
    return [name for name in names if name]


def check_risk(ticket):
    if ticket['type'] == 'deliver' and ticket.get('risk') == 'low' and ticket.get('serves'):
        raise b.MethodError(f'{label(ticket)} serves {", ".join(ticket["serves"])}: a ticket that advances a promise changes what a user '
                            'observes, so it is not low risk. Declare normal, or drop --serves if it truly changes no behavior.')


def label(ticket):
    return f'"{ticket["title"]}" ({ticket["id"]})'


def title_key(title):
    return re.sub(r'\W+', ' ', title.casefold()).strip()


def blockers(m, ticket):
    """Tickets this one still waits for."""
    state = {t['id']: t['status'] for t in m['tickets']}
    return [i for i in ticket.get('blocked_by', []) if state.get(i) not in b.CLOSED]


def frontier(m):
    """What any agent may take now: open, for an agent, unblocked, unclaimed."""
    return [t for t in m['tickets'] if t['status'] == 'open' and t['for'] == 'agent' and not blockers(m, t)]


def for_po(m):
    return [t for t in m['tickets'] if t['status'] == 'open' and t['for'] == 'po']


def open_severe(m):
    return [t for t in m['tickets'] if t['status'] not in b.CLOSED and t.get('severity') in b.SEVERE]


def card_from(a, existing=None):
    card = dict(existing or {})
    for field in CARD_FIELDS:
        value = getattr(a, field, None)
        if value not in (None, [], ''):
            card[field] = value
    return card


def require_card(card):
    if not (card.get('where') or '').strip() or not [s for s in card.get('how') or [] if s.strip()]:
        raise b.MethodError('A ticket for the PO is a card they act on: pass --where (the place: application, folder, page) '
                            'and --how (each step, with the exact command when there is one).')


def check_serves(root, serves):
    for ident in serves:
        if not vi.ID_TOKEN.fullmatch(ident):
            raise b.MethodError(f'--serves takes promise ids of Vision.md such as R1 or P2, not "{ident}"')
    known = vi.project_ids(root)
    unknown = [i for i in serves if known and i not in known]
    if unknown:
        raise b.MethodError(f'Vision.md defines no promise {", ".join(unknown)}. Defined: {", ".join(known)}.')


def check_blockers(m, ids, own=None):
    """The blockers under their stored ids. A ticket never waits, even through others, for itself."""
    found = [find(m, ident)['id'] for ident in dict.fromkeys(ids)]
    if own:
        waits = {t['id']: t.get('blocked_by', []) for t in m['tickets']}
        seen, queue = set(), list(found)
        while queue:
            current = queue.pop()
            if current == own:
                raise b.MethodError(f'{own} would wait for itself: one of these tickets already waits for it, directly or through others.')
            if current not in seen:
                seen.add(current)
                queue.extend(waits.get(current, []))
    return found


def check_title(m, title, own=None):
    twin = next((t for t in m['tickets'] if t['id'] != own and t['status'] not in b.CLOSED
                 and title_key(t['title']) == title_key(title)), None)
    if twin:
        raise b.MethodError(f'An open ticket already has this title: {label(twin)}. Update it instead.')


def add(root, a):
    m = b.load_map(root)
    title = b.need(a.title, 'Give the ticket a title people can read: --title "…"')
    if a.type not in b.TYPES:
        raise b.MethodError(f'--type is one of {", ".join(b.TYPES)}')
    check_title(m, title)
    serves = list(a.serves or [])
    check_serves(root, serves)
    blocked = check_blockers(m, a.blocked_by or [])
    who = 'po' if a.for_ == 'po' else 'agent'
    ticket = {'id': f'T-{m["next"]:03d}', 'title': title, 'type': a.type, 'for': who, 'status': 'open',
              'detail': (a.detail or '').strip(), 'criteria': [c.strip() for c in a.criteria or [] if c.strip()],
              'serves': serves, 'blocked_by': blocked, 'origin': (a.origin or '').strip() or None,
              'created': b.today(), 'closed': None, 'claimed_by': None}
    if a.type == 'deliver':
        ticket.update(risk=a.risk or 'normal', kind=a.kind or 'feature')
    elif a.risk or a.kind:
        raise b.MethodError('--risk and --kind describe a deliver ticket')
    if a.severity:
        ticket['severity'] = a.severity
    card = card_from(a)
    if who == 'po':
        if a.type == 'deliver':
            raise b.MethodError('A deliver ticket is built by agents. What the PO must do or decide is a task or a decide ticket.')
        require_card(card)
    if card:
        ticket['card'] = card
    check_risk(ticket)
    m['tickets'].append(ticket)
    m['next'] += 1
    b.save_map(root, m)
    return f'Added {label(ticket)}.'


def update(root, a):
    m = b.load_map(root)
    ticket = find(m, a.ticket)
    if ticket['status'] in b.CLOSED:
        raise b.MethodError(f'{label(ticket)} is {ticket["status"]}: add a new ticket instead of reopening history.')
    if (a.title or '').strip():
        check_title(m, a.title, ticket['id'])
        ticket['title'] = a.title.strip()
    if a.detail is not None:
        ticket['detail'] = a.detail.strip()
    if a.criteria:
        ticket['criteria'] = [c.strip() for c in a.criteria if c.strip()]
    if a.serves is not None:
        check_serves(root, a.serves)
        ticket['serves'] = list(a.serves)
    if a.blocked_by:
        ticket['blocked_by'] = sorted({*ticket.get('blocked_by', []), *check_blockers(m, a.blocked_by, ticket['id'])})
    if a.unblock:
        freed = {canonical(i) for i in a.unblock}
        ticket['blocked_by'] = [i for i in ticket.get('blocked_by', []) if i not in freed]
    if a.origin:
        ticket['origin'] = a.origin.strip()
    if a.risk or a.kind:
        if ticket['type'] != 'deliver':
            raise b.MethodError('--risk and --kind describe a deliver ticket')
        if a.risk and b.RISKS.index(a.risk) < b.RISKS.index(ticket['risk']):
            judged = any(ticket['id'] in v['tickets'] for v in b.load_deliveries(root)['pending'])
            if ticket['status'] == 'built' or judged:
                raise b.MethodError(f'{label(ticket)}: the risk is declared before the work is judged. It cannot be lowered once the ticket '
                                    'is built or a verdict exists. If it was framed wrong, drop it and add a new ticket.')
        ticket['risk'], ticket['kind'] = a.risk or ticket['risk'], a.kind or ticket['kind']
    check_risk(ticket)
    if a.severity:
        ticket['severity'] = a.severity
    card = card_from(a, ticket.get('card'))
    if a.for_:
        if a.for_ == 'po' and ticket['type'] == 'deliver':
            raise b.MethodError('A deliver ticket is built by agents')
        ticket['for'] = a.for_
        if a.for_ == 'po':
            ticket['claimed_by'], ticket['status'] = None, 'open'
    if ticket['for'] == 'po':
        require_card(card)
    if card:
        ticket['card'] = card
    b.save_map(root, m)
    return f'Updated {label(ticket)}.'


def claim(root, a):
    m = b.load_map(root)
    ticket = find(m, a.ticket)
    by = b.need(a.by, 'Pass --by with the name of the session or agent that takes the ticket')
    if ticket['for'] != 'agent':
        raise b.MethodError(f'{label(ticket)} waits for the PO; an agent cannot claim it.')
    if ticket['status'] != 'open':
        holder = f' by {ticket["claimed_by"]}' if ticket.get('claimed_by') else ''
        raise b.MethodError(f'{label(ticket)} is {ticket["status"]}{holder}. Take another ticket from the frontier.')
    waiting = blockers(m, ticket)
    if waiting:
        raise b.MethodError(f'{label(ticket)} is blocked by {", ".join(label(find(m, i)) for i in waiting)}.')
    repo = b.code_root(root)
    # Where the work starts from: the reviewer reads the change from this commit on.
    base = b.git(repo, 'rev-parse', '--verify', '--quiet', 'HEAD', check=False) if b.is_repo(repo) else ''
    ticket.update(status='claimed', claimed_by=by, claimed_on=b.today(), model=(a.model or '').strip() or None,
                  branch=(a.branch or '').strip() or None, base=ticket.get('base') or base or None)
    b.save_map(root, m)
    return f'{label(ticket)} claimed by {by}.'


def built(root, a):
    m = b.load_map(root)
    ticket = find(m, a.ticket)
    by = b.need(a.by, 'Pass --by with the name of the agent that built it')
    if ticket['type'] != 'deliver' or ticket['status'] not in {'claimed', 'built'}:
        raise b.MethodError(f'{label(ticket)}: only a claimed deliver ticket can be marked built.')
    if ticket['claimed_by'] != by:
        raise b.MethodError(f'{label(ticket)} was claimed by {ticket["claimed_by"]}, not by {by}.')
    repo = b.code_root(root)
    commit = b.resolve_commit(repo, a.commit) if b.is_repo(repo) else b.need(a.commit, 'Pass --commit')
    ticket.update(status='built', commit=commit)
    b.save_map(root, m)
    return f'{label(ticket)} built at {commit[:12]}. It still needs the gate, and at normal or high risk a review and a use verdict.'


def release(root, a):
    m = b.load_map(root)
    ticket = find(m, a.ticket)
    b.need(a.by, 'Pass --by')
    if ticket['status'] not in {'claimed', 'built'}:
        raise b.MethodError(f'{label(ticket)} is {ticket["status"]}: nothing to release.')
    ticket.setdefault('history', []).append({'released_by': a.by.strip(), 'was': ticket['claimed_by'], 'at': b.today(),
                                             'reason': (a.reason or '').strip() or None})
    ticket.update(status='open', claimed_by=None)
    b.save_map(root, m)
    return f'{label(ticket)} is back on the frontier.'


def resolve(root, a):
    m = b.load_map(root)
    ticket = find(m, a.ticket)
    by = b.need(a.by, 'Pass --by')
    answer = b.need(a.answer, 'Pass --answer with what was found or done, and the resulting facts')
    if ticket['type'] == 'deliver':
        raise b.MethodError(f'{label(ticket)} is closed by deliver, once the six rules hold.')
    if ticket['type'] == 'decide':
        raise b.MethodError(f'{label(ticket)} is a product question: settle it with decide, or with po answer once escalated.')
    if ticket['for'] == 'po':
        raise b.MethodError(f'{label(ticket)} is the PO\'s: record their words with po answer.')
    if ticket['status'] in b.CLOSED:
        raise b.MethodError(f'{label(ticket)} is already {ticket["status"]}.')
    ticket.update(status='resolved', answer=answer, resolved_by=by, closed=b.today())
    b.save_map(root, m)
    return f'{label(ticket)} resolved.' + unblocked_note(m, ticket)


def drop(root, a):
    m = b.load_map(root)
    ticket = find(m, a.ticket)
    by = b.need(a.by, 'Pass --by')
    reason = b.need(a.reason, 'Say why with --reason, so it is not proposed again')
    if ticket['status'] in b.CLOSED:
        raise b.MethodError(f'{label(ticket)} is already {ticket["status"]}.')
    said = (a.po_said or '').strip()
    if ticket.get('origin') == 'PO' and not said:
        raise b.MethodError(f'{label(ticket)} is a PO request: agents cannot reject it. If the PO withdrew it, pass --po-said with their words.')
    ticket.update(status='dropped', answer=reason, resolved_by=by, closed=b.today())
    if said:
        ticket['po_quote'] = said
    if a.out_of_scope:
        m['out_of_scope'].append({'text': ticket['title'], 'reason': reason, 'date': b.today()})
    b.save_map(root, m)
    return f'{label(ticket)} dropped.' + unblocked_note(m, ticket)


def unblocked_note(m, closed):
    freed = [t for t in frontier(m) if closed['id'] in t.get('blocked_by', [])]
    return ' Now on the frontier: ' + ', '.join(label(t) for t in freed) + '.' if freed else ''


def listing(root, a):
    m = b.load_map(root)
    rows = m['tickets']
    status = a.status or 'open'
    if status != 'all':
        rows = [t for t in rows if t['status'] == status]
    if a.type:
        rows = [t for t in rows if t['type'] == a.type]
    if a.for_:
        rows = [t for t in rows if t['for'] == a.for_]
    if a.grep:
        needle = a.grep.casefold()
        rows = [t for t in rows if needle in json.dumps(t, ensure_ascii=False).casefold()]
    total = len(rows)
    rows = rows[-(a.limit or 30):]
    lines = [line(m, t) for t in rows]
    if total > len(rows):
        lines.insert(0, f'{total - len(rows)} older ticket(s) not shown; raise --limit or narrow with --grep.')
    return '\n'.join(lines) if lines else 'No ticket matches.'


def line(m, ticket):
    bits = [ticket['id'], ticket['type']]
    if ticket['type'] == 'deliver':
        bits.append(ticket['risk'])
    if ticket.get('severity'):
        bits.append(ticket['severity'])
    if ticket.get('serves'):
        bits.append('serves ' + ' '.join(ticket['serves']))
    bits.append(f'"{ticket["title"]}"')
    if ticket['status'] != 'open':
        bits.append(ticket['status'] + (f' by {ticket["claimed_by"]}' if ticket.get('claimed_by') and ticket['status'] in {'claimed', 'built'} else ''))
    waiting = blockers(m, ticket)
    if waiting:
        bits.append('waits for ' + ' '.join(waiting))
    if ticket['for'] == 'po' and ticket['status'] == 'open':
        bits.append('for the PO')
    return ' · '.join(bits)


def show(root, ident):
    return json.dumps(find(b.load_map(root), ident), ensure_ascii=False, indent=2)


# ---------- fog and scope ----------

def fog_add(root, text):
    m = b.load_map(root)
    m['fog'].append({'text': b.need(text, 'Say what is still unclear'), 'added': b.today()})
    b.save_map(root, m)
    return f'Noted as still unclear ({len(m["fog"])} in all).'


def fog_clear(root, number, ticket):
    m = b.load_map(root)
    if not 1 <= number <= len(m['fog']):
        raise b.MethodError(f'No fog line {number}: map lists them, numbered from 1')
    became = find(m, ticket) if ticket else None
    entry = m['fog'].pop(number - 1)
    if became:
        became['from_fog'] = entry['text']
    b.save_map(root, m)
    return f'Cleared: {entry["text"]}' + (f' It became {label(became)}.' if became else '')


def scope_out(root, text, reason):
    m = b.load_map(root)
    m['out_of_scope'].append({'text': b.need(text, 'Say what is out of scope'), 'date': b.today(),
                              'reason': b.need(reason, 'Say why with --reason, so it is not proposed again')})
    b.save_map(root, m)
    return 'Recorded as out of scope.'


# ---------- product decisions ----------

def decide(root, a):
    m = b.load_map(root)
    by = b.need(a.by, 'Pass --by with the name of the session deciding as PO agent')
    model = b.need(a.model, 'Pass --model with the model that decides: product decisions go to the strongest model')
    if a.kind not in b.DECISION_CLASSES:
        raise b.MethodError(f'--class is one of {", ".join(b.DECISION_CLASSES)}')
    choice = b.need(a.choice, 'Pass --choice with the decision')
    why = b.need(a.why, 'Pass --why with the reason')
    basis = b.need(a.basis, 'No basis, no decision: pass --basis with the passage of Vision.md it rests on (an id such as R2 or D4, or a '
                            'section title). For a vision-silent choice, name the nearest principle.')
    if a.ticket == 'new':
        check_title(m, b.need(a.title, 'decide new needs --title with the question'))
        ticket = {'id': f'T-{m["next"]:03d}', 'title': a.title.strip(), 'type': 'decide',
                  'for': 'agent', 'status': 'open', 'detail': '', 'criteria': [], 'serves': [], 'blocked_by': [], 'origin': None,
                  'created': b.today(), 'closed': None, 'claimed_by': None}
        m['tickets'].append(ticket)
        m['next'] += 1
    else:
        ticket = find(m, a.ticket)
    if ticket['type'] != 'decide':
        raise b.MethodError(f'{label(ticket)} is not a product question (type decide).')
    if ticket['for'] == 'po':
        raise b.MethodError(f'{label(ticket)} was handed to the PO: only their words settle it, with po answer.')
    if ticket['status'] in b.CLOSED:
        raise b.MethodError(f'{label(ticket)} is already {ticket["status"]}.')
    ticket.update(status='resolved', answer=choice, closed=b.today(), resolved_by=by,
                  decision={'class': a.kind, 'choice': choice, 'why': why, 'basis': basis, 'by': by, 'model': model,
                            'tier': b.tier_of(root, model), 'date': b.today(), 'confirmed': False, 'overruled': False})
    b.save_map(root, m)
    note = ('' if a.kind == 'in-vision' else ' The PO sees it as an assumption: write it into part B of Vision.md on a line '
            'starting with "Hypothèse", then vision record.')
    return f'Decided {label(ticket)}: {choice}.{note}' + unblocked_note(m, ticket)


def escalate(root, a):
    m = b.load_map(root)
    ticket = find(m, a.ticket)
    by = b.need(a.by, 'Pass --by')
    if ticket['type'] not in {'decide', 'task'}:
        raise b.MethodError(f'{label(ticket)}: only a product question or a manual task can go to the PO.')
    if ticket['status'] in b.CLOSED:
        raise b.MethodError(f'{label(ticket)} is already {ticket["status"]}.')
    card = card_from(a, ticket.get('card'))
    b.need(card.get('why'), 'Pass --why: what makes this the PO\'s call, in French, and why now')
    require_card(card)
    ticket.update({'for': 'po', 'status': 'open', 'claimed_by': None, 'card': card, 'escalated': {'by': by, 'at': b.today()}})
    b.save_map(root, m)
    return f'{label(ticket)} is now a card for the PO. Work that does not depend on it continues.'


def po_answer(root, a):
    m = b.load_map(root)
    ticket = find(m, a.ticket)
    quote = b.need(a.quote, 'Pass --quote with the PO\'s exact words')
    if ticket['for'] != 'po' or ticket['status'] != 'open':
        raise b.MethodError(f'{label(ticket)} is not waiting for the PO.')
    ticket.update(status='resolved', answer=quote, po_quote=quote, resolved_by='PO', closed=b.today())
    b.save_map(root, m)
    return f'{label(ticket)} settled by the PO.' + unblocked_note(m, ticket)


def po_ruling(root, a, action):
    m = b.load_map(root)
    ticket = find(m, a.ticket)
    quote = b.need(a.quote, 'Pass --quote with the PO\'s exact words')
    decision = ticket.get('decision')
    if not decision:
        raise b.MethodError(f'{label(ticket)} holds no decision taken in the PO\'s place.')
    if action == 'overrule':
        decision.update(overruled=True, confirmed=False, po_quote=quote, ruled_on=b.today())
        ticket['answer'] = quote
        message = (f'{label(ticket)} overruled by the PO. Turn their ruling into a ticket with --origin PO, and propose it as a '
                   'decided example (a D line) for part A of Vision.md.')
    else:
        decision.update(confirmed=True, overruled=False, po_quote=quote, ruled_on=b.today())
        message = f'{label(ticket)} confirmed by the PO.'
    b.save_map(root, m)
    return message


# ---------- the map as text ----------

def map_text(root):
    m = b.load_map(root)
    promises = vi.promise_map(root)
    owed = promises['never_observed'] + promises['not_held']
    out = [f'Destination: {b.VISION}, {promises["ids"]} numbered promise(s)' + (f'; not yet observed as held: {" ".join(owed)}' if owed else '')]

    def section(title, rows, empty=None):
        if rows:
            out.append(title)
            out.extend('  ' + row for row in rows)
        elif empty:
            out.append(f'{title} {empty}')

    section('Frontier (open, unblocked, unclaimed, for an agent):', [line(m, t) for t in frontier(m)], 'none')
    section('In progress:', [line(m, t) for t in m['tickets'] if t['status'] in {'claimed', 'built'}])
    section('Blocked:', [line(m, t) for t in m['tickets'] if t['status'] == 'open' and t['for'] == 'agent' and blockers(m, t)])
    section('Waiting for the PO:', [line(m, t) for t in for_po(m)])
    section('Still unclear:', [f'{n}. {f["text"]}' for n, f in enumerate(m['fog'], 1)])
    section('Out of scope:', [f'- {s["text"]} ({s["reason"]})' for s in m['out_of_scope'][-10:]])
    decided = [t for t in m['tickets'] if t['status'] == 'resolved' and t['type'] != 'deliver'][-10:]
    section('Decisions so far:', [f'- "{t["title"]}" → {t.get("answer", "")}' for t in decided])
    return '\n'.join(out)
