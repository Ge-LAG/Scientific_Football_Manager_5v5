"""Vision.md: the only product authority. Its foundations belong to the PO; the tool only checks, counts and journals."""
import re
import shutil

import base as b
from storage import atomic_write

BEGIN, END, JOURNAL = '<!-- FONDATIONS:DEBUT -->', '<!-- FONDATIONS:FIN -->', '<!-- JOURNAL -->'
PLACEHOLDER = 'À_COMPLÉTER'
ID_LINE = re.compile(r'^[ \t]*(?:[#>*+\-]+[ \t]*)*(?:\*\*)?([RP]\d{1,3})\b(?:\*\*)?[ \t]*[.:·)—–\-]', re.M)
ID_TOKEN = re.compile(r'[RP]\d{1,3}')
STALE_AFTER = 3


def vision_file(root):
    return b.code_root(root) / b.VISION


def read_vision(root):
    try:
        return vision_file(root).read_text(encoding='utf-8-sig').replace('\r\n', '\n')
    except FileNotFoundError:
        raise b.MethodError(f'{b.VISION} is missing: run vision init, then build it with the PO') from None


def foundations(text):
    start, stop = text.find(BEGIN), text.find(END)
    if start < 0 or stop < start:
        raise b.MethodError(f'{b.VISION}: foundation markers are missing')
    return text[start + len(BEGIN):stop].strip()


def vision_ids(text):
    """Numbered promises, defined where a line starts with the id: results R1… and journeys P1…"""
    found = dict.fromkeys(match.group(1) for match in ID_LINE.finditer(text.split(JOURNAL, 1)[0]))
    return sorted(found, key=lambda ident: (ident[0] != 'R', int(ident[1:])))


def project_ids(root):
    try:
        return vision_ids(read_vision(root))
    except b.MethodError:
        return []


def promise_lines(root, ids):
    """The line of Vision.md that defines each promise, so a brief carries the promise itself."""
    try:
        text = read_vision(root).split(JOURNAL, 1)[0]
    except b.MethodError:
        return {}
    lines = {}
    for line in text.splitlines():
        match = ID_LINE.match(line)
        if match and match.group(1) in ids and match.group(1) not in lines:
            lines[match.group(1)] = ' '.join(line.strip().lstrip('#>*+- ').split())
    return lines


def current_sha(root):
    try:
        return b.text_sha(read_vision(root))
    except b.MethodError:
        return None


def depth(root):
    """How much the vision gives to decide with. Counts only: depth is judged by the PO and the orchestrator."""
    text = read_vision(root)
    base = foundations(text)
    ids = vision_ids(text)
    wanted = ('Comment arbitrer', 'Décisions déjà prises', 'Ce que le PO garde pour lui',
              'Ce que le produit ne sera jamais', 'Ce que seul un humain peut juger')
    missing = [title for title in wanted if title.casefold() not in base.casefold()]
    examples = len(re.findall(r'^[ \t]*[-*][ \t]*(?:\*\*)?D\d+', base, flags=re.M))
    results = [i for i in vision_ids(base) if i[0] == 'R']
    journeys = [i for i in ids if i[0] == 'P']
    advice = []
    if len(results) < 3:
        advice.append('Fewer than 3 numbered results: ask the PO what someone using the product must be able to observe.')
    if len(journeys) < 2:
        advice.append('Fewer than 2 numbered journeys: write each main use as a story, with what happens when it goes wrong.')
    if missing:
        advice.append('Foundation sections absent: ' + ', '.join(missing) + '. Product decisions are weaker without them.')
    if examples < 3:
        advice.append('Fewer than 3 decided examples (D1…): put real dilemmas of this product to the PO and record the answers.')
    hypotheses = len(re.findall(r'^[ \t]*(?:[-*][ \t]*)?(?:\*\*)?Hypoth[èe]se\b', text.split(JOURNAL, 1)[0], flags=re.M))
    return {'results': results, 'journeys': journeys, 'decided_examples': examples, 'missing_sections': missing,
            'hypotheses': hypotheses, 'foundations_chars': len(base), 'placeholders': text.count(PLACEHOLDER), 'advice': advice}


def parse_covers(value):
    """"R1:held P2:partial": what a use test observed of each numbered promise."""
    covers = {}
    for token in (value or '').split():
        ident, _, state = token.partition(':')
        if not ID_TOKEN.fullmatch(ident) or state not in b.COVER_STATES:
            raise b.MethodError(f'--covers: "{token}" is not ID:state, with state among {", ".join(b.COVER_STATES)}')
        covers[ident] = state
    return covers


def coverage(root):
    """Latest observation of each promise across deliveries; "unseen" never erases an earlier observation."""
    seen = {}
    for delivery in b.load_deliveries(root)['deliveries']:
        for ident, state in (delivery.get('covers') or {}).items():
            if state != 'unseen' or ident not in seen:
                seen[ident] = {'state': state, 'delivery': delivery['n']}
    return seen


def promise_map(root):
    ids = project_ids(root)
    seen = coverage(root)
    replays = {}
    for check in b.load_gates(root).get('checks', []):
        for ident in check.get('covers', []) if isinstance(check, dict) else []:
            replays.setdefault(ident, []).append(check.get('name', '?'))
    last = max((d['n'] for d in b.load_deliveries(root)['deliveries']), default=0)
    rows = [{'id': i, 'state': seen.get(i, {}).get('state', 'never'), 'delivery': seen.get(i, {}).get('delivery'),
             'age': last - seen[i]['delivery'] if i in seen else None, 'replays': replays.get(i, [])} for i in ids]
    return {'ids': len(ids), 'never_observed': [r['id'] for r in rows if r['state'] in {'never', 'unseen'}],
            'not_held': [r['id'] for r in rows if r['state'] in {'partial', 'failed'}],
            'without_replay': [r['id'] for r in rows if r['id'][0] == 'P' and not r['replays']], 'promises': rows}


def stale_promises(root, limit=4):
    """What a tester should look at first: never observed, then not held, then the oldest observation."""
    rows = promise_map(root)['promises']
    order = {'never': 0, 'unseen': 0, 'failed': 1, 'partial': 1, 'held': 2}
    rows.sort(key=lambda r: (order[r['state']], -(r['age'] or 0)))
    return [r['id'] for r in rows[:limit] if r['state'] != 'held' or (r['age'] or 0) >= STALE_AFTER]


def problem(root, p):
    """None when the PO accepted the foundations and every later change was recorded."""
    v = p['vision']
    if not v.get('foundations_sha256'):
        return 'The PO has not accepted the vision foundations yet: build Vision.md with the PO, then vision accept.'
    try:
        text = read_vision(root)
        if b.text_sha(foundations(text)) != v['foundations_sha256']:
            return 'Vision foundations changed since the PO accepted them. Only the PO can confirm them: vision accept.'
    except b.MethodError as exc:
        return str(exc)
    if b.text_sha(text) != v.get('sha256'):
        return 'Vision.md has unrecorded changes: run vision record --source WHO --note "what changed".'
    return None


def init(root):
    created = []
    target = vision_file(root)
    if not target.exists():
        shutil.copyfile(root / 'templates' / b.VISION, target)
        created.append(b.VISION)
    inbox = b.code_root(root) / b.INBOX
    if not inbox.exists():
        atomic_write(inbox, b.INBOX_TEMPLATE)
        created.append(b.INBOX)
    return created


def append_journal(root, p, text, source, note):
    v = p['vision']
    v['revision'] += 1
    line = f'- Révision {v["revision"]} · {b.today()} · {" ".join(source.split())} · {" ".join(note.split())}\n'
    text = text.rstrip('\n') + '\n' + line
    atomic_write(vision_file(root), text)
    v['sha256'] = b.text_sha(text)


def accept(root, p, by, quote):
    b.need(by, 'Name the PO with --by')
    b.need(quote, 'Quote the words by which the PO accepted the foundations with --quote')
    text = read_vision(root)
    if PLACEHOLDER in text or 'TO_CONFIGURE' in text:
        raise b.MethodError(f'{b.VISION} still contains {PLACEHOLDER} fields')
    if JOURNAL not in text:
        raise b.MethodError(f'{b.VISION}: journal marker missing')
    if not any(i[0] == 'R' for i in vision_ids(foundations(text))) or not any(i[0] == 'P' for i in vision_ids(text)):
        raise b.MethodError(f'{b.VISION} needs numbered promises before the PO accepts it: at least one observable result in the '
                            'foundations, on a line starting with "R1.", and one journey on a line starting with "P1.". Testers report against these ids.')
    p['vision'].update(foundations_sha256=b.text_sha(foundations(text)), accepted_by=by.strip(), accepted_on=b.today())
    append_journal(root, p, text, 'PO', f'Fondations acceptées par {by.strip()}')
    return f'Foundations accepted by {by.strip()}; vision revision {p["vision"]["revision"]}.'


def record(root, p, source, note):
    b.need(source, 'Name the source of the change with --source')
    b.need(note, 'Describe what changed with --note')
    text = read_vision(root)
    if b.text_sha(foundations(text)) != p['vision'].get('foundations_sha256'):
        raise b.MethodError('Foundations changed or were never accepted: the PO confirms them with vision accept; agents only change part B.')
    if JOURNAL not in text or PLACEHOLDER in text:
        raise b.MethodError(f'{b.VISION}: journal marker missing or {PLACEHOLDER} left')
    append_journal(root, p, text, source, note)
    return f'Vision revision {p["vision"]["revision"]} recorded.'


def journal(root, limit=5):
    try:
        text = read_vision(root)
    except b.MethodError:
        return []
    lines = [x[2:] for x in text.split(JOURNAL, 1)[-1].splitlines() if x.startswith('- ')] if JOURNAL in text else []
    return lines[-limit:][::-1]


def inbox_text(root):
    try:
        text = (b.code_root(root) / b.INBOX).read_text(encoding='utf-8-sig', errors='replace')
    except FileNotFoundError:
        return ''
    return re.sub(r'<!--.*?-->', '', text, flags=re.S).strip()


def inbox_done(root, p, by):
    b.need(by, 'Pass --by with the name of the agent that processed the feedback')
    if not inbox_text(root):
        return f'{b.INBOX} holds no feedback.'
    atomic_write(b.code_root(root) / b.INBOX, b.INBOX_TEMPLATE)
    p['inbox_processed'] = {'by': by.strip(), 'at': b.now()}
    return f'{b.INBOX} emptied. Its content must now live in tickets, overruled decisions or vision changes.'
