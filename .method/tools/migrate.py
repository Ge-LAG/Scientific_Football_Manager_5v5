"""Move a project from METHOD V7 or V8 to V9. Run from the new kit. The old state is kept whole under .method/archive/."""
import fnmatch
import hashlib
import html
import json
import re
import shutil
import subprocess
from pathlib import Path

import base as b
import gate
import status as st
import vision as vi
from storage import workspace_lock

KIT_STATE = {'project.json', 'map.json', 'deliveries.json', 'gates.json', 'STATUS.html', 'evidence', '__pycache__',
             '.method.lock', '.method-cache.json', 'archive'}
VOLATILE = {'.method.lock', '.method-cache.json', '.method-dirty'}
KIND = {'bug': 'bug', 'ui': 'ui', 'idea': 'idea', 'debt': 'debt', 'roadmap': 'feature'}
TITLE_MAX = 110
UNFINISHED = {'draft', 'ready', 'active', 'blocked', 'planned'}
OPEN_TITLE = 'Reprendre sur la carte ce que l’ancienne méthode tenait encore ouvert'
# The one call of the old tool that V9 renamed: its validate is what validate --project-ready was.
READY_OPTION = re.compile(rb'(method\.py(?:\\?["\'])?\s+validate)\s+--project-ready\b')
SHOWN = 12


def short(text, limit=80):
    text = ' '.join(html.unescape(text or '').split())
    return text if len(text) <= limit else text[:limit].rsplit(' ', 1)[0] + '…'


def open_records(old, backlog):
    """What the HTML records of the earlier method still held open. V9 does not read them, and a project that never ran
    a V7 or V8 loop kept its open work there, not in the backlog. A lot the backlog names travels with its item."""
    with_item = {item.get('work') for item in backlog if item.get('work')}
    found = {'lots': [], 'findings': [], 'constraints': 0, 'decisions': 0, 'in_review': 0}
    for folder in ('work', 'records'):
        for path in sorted((old / folder).glob('*.html')) if (old / folder).is_dir() else []:
            try:
                with path.open(encoding='utf-8', errors='replace') as stream:
                    head = stream.read(4000)
            except OSError:
                continue
            state, kind, title = (re.search(rf'data-{name}="([^"]*)"', head) for name in ('status', 'kind', 'title'))
            if not state:
                continue
            state, kind = state.group(1), kind.group(1) if kind else folder
            title = short(title.group(1) if title else '')
            if title.casefold().startswith(path.stem.casefold()):
                title = title[len(path.stem):].lstrip(' —–-:·')
            line = f'{path.stem} [{state}] {title}'.rstrip()
            if kind == 'work' and state in UNFINISHED and path.stem not in with_item:
                found['lots'].append(line)
            elif kind == 'finding' and state in UNFINISHED:
                found['findings'].append(line)
            elif kind in {'constraint', 'decision'} and state == 'active':
                found[kind + 's'] += 1
            elif kind in {'work', 'finding'} and state == 'review':
                found['in_review'] += 1
    return found


def open_detail(found, version, where):
    parts = [f'The migration from METHOD {version} carried the backlog, the product questions and what waited for the PO. It did not carry the '
             f'HTML records of the earlier method one by one: they are whole under {where}/, and the tool no longer reads them. '
             'What they still held open:']
    if found['lots']:
        parts.append(f'Work records not finished ({len(found["lots"])}): {"; ".join(found["lots"])}.')
    if found['findings']:
        parts.append(f'Findings not closed ({len(found["findings"])}): {"; ".join(found["findings"])}.')
    if found['constraints'] or found['decisions']:
        parts.append(f'In force, and no longer served to agents by the tool: {found["constraints"]} constraint record(s) and '
                     f'{found["decisions"]} decision record(s) with status active, in {where}/records/.')
    if found['in_review']:
        parts.append(f'Also there, built and never formally closed: {found["in_review"]} record(s) in status review. They need no ticket.')
    parts.append('For each work record and finding listed: add a ticket (ticket add, with its real risk, the promises it serves, a severity for '
                 'a defect), or note why not: done since, superseded, or already on the map (ticket list --grep). Read the resume point first: '
                 'what the PO paused or postponed still holds. Decide where the constraints and decisions that still bind live now: Vision.md '
                 'part B for product rules, the entry file for technical ones. Then ticket resolve.')
    return '\n'.join(parts)


def gates_for_v9(old):
    """gates.json as the project wrote it, except the one call V9 renamed. Returns its bytes, the number of calls renamed,
    and the steps that still call what V9 does not have."""
    path = old / 'gates.json'
    if not path.is_file():
        return None, 0, []
    raw, renamed = READY_OPTION.subn(rb'\1', path.read_bytes())
    try:
        gone = gate.gone_calls(json.loads(raw.decode('utf-8-sig')))
    except ValueError:
        gone = []
    return raw, renamed, gone


def evidence_ignores(old_lines, kit_lines):
    """Lines of the old .method/.gitignore that can match under evidence/. The file moves to the archive with everything
    else it covered and keeps applying there; evidence/ stays in place, so its lines are written again, for evidence/ only."""
    have = {line.strip().lstrip('/') for line in kit_lines}
    carried = []
    for raw in old_lines:
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        mark, pattern = ('!', line[1:]) if line.startswith('!') else ('', line)
        body = pattern.lstrip('/')
        if not body or body in have:
            continue
        first, _, rest = body.partition('/')
        if body.rstrip('/') == 'evidence':
            scoped = '/evidence/'
        elif '/' not in pattern.rstrip('/'):
            scoped = '/evidence/**/' + body          # a name wherever it is: wherever it is under evidence/
        elif first == '**':
            scoped = '/evidence/' + body
        elif rest and fnmatch.fnmatchcase('evidence', first):
            scoped = '/evidence/' + rest
        else:
            continue                                  # a path of the old .method that moved to the archive with the file
        if scoped.lstrip('/') not in have and mark + scoped not in carried:
            carried.append(mark + scoped)
    return carried


def outside_calls(repo, skip=()):
    """Files outside .method, tracked or new, that still call an older method: {path: [(line, what)]}.
    Read-only, found by git grep. None when the project is not in a Git repository."""
    if not b.is_repo(repo):
        return None
    done = subprocess.run(['git', '-C', str(repo), 'grep', '-n', '-I', '-z', '--untracked', '-e', r'method\.py', '-e', r'START\.html',
                           '--', '.', ':(exclude).method'], capture_output=True)
    if done.returncode > 1:
        return None
    found = {}
    for record in done.stdout.decode('utf-8', errors='replace').split('\n'):
        path, _, rest = record.partition('\0')
        match = re.match(r'(\d+)[\0:](.*)', rest, flags=re.S)
        if not match or path in skip:
            continue
        text = match.group(2)[:4000]
        signs = (['START.html'] if st.OLD_START.search(text) else []) + b.gone_calls(text)
        if signs:
            found.setdefault(path, []).append((int(match.group(1)), ', '.join(dict.fromkeys(signs))))
    return found


def git_list(repo, *args):
    """Paths printed by a git command with -z; empty when git refuses."""
    done = subprocess.run(['git', '-C', str(repo), *args], capture_output=True)
    return [path for path in done.stdout.decode('utf-8', errors='replace').split('\0') if path] if done.returncode == 0 else []


def ignore_line(path):
    """A .gitignore line that names exactly this path of .method."""
    line = re.sub(r'([\\*?\[\]])', r'\\\1', path)
    stripped = line.rstrip(' ')
    return '/' + stripped + '\\ ' * (len(line) - len(stripped))


def short_title(text, used, legacy):
    text = ' '.join((text or '').split()) or legacy
    if len(text) > TITLE_MAX:
        text = text[:TITLE_MAX].rsplit(' ', 1)[0].rstrip(' ,;:(') + '…'
    key = text.casefold()
    if key in used:
        text = f'{text} [{legacy}]'
    used.add(text.casefold())
    return text


def fingerprint(folder, skip=()):
    """One digest for a whole tree: every file's path and bytes, so a move can be proven lossless."""
    digest = hashlib.sha256()
    count = 0
    for path in sorted(p for p in folder.rglob('*') if p.is_file()):
        relative = path.relative_to(folder).as_posix()
        if relative.split('/')[0] in skip or path.name in VOLATILE or '__pycache__' in relative.split('/'):
            continue
        digest.update(relative.encode('utf-8') + b'\0' + hashlib.sha256(path.read_bytes()).digest())
        count += 1
    return digest.hexdigest(), count


def record_title(old, ident):
    """The title of an old HTML record, read from its data-title attribute."""
    for path in old.rglob('*.html'):
        if ident not in path.name:
            continue
        match = re.search(r'data-title="([^"]+)"', path.read_text(encoding='utf-8', errors='replace'))
        if match:
            return html.unescape(match.group(1))
    return None


def plan(kit, repo):
    old = repo / '.method'
    p = b.read_json(old / 'project.json', None)
    if p is None:
        raise b.MethodError(f'{old / "project.json"} not found: pass the folder of a project that holds a .method folder')
    schema = p.get('schema_version')
    if schema == b.SCHEMA:
        raise b.MethodError('This project is already on METHOD V9.')
    if schema not in {2, 3}:
        raise b.MethodError(f'Unknown schema {schema}: this migration reads METHOD V7 (schema 2) and V8 (schema 3). '
                            'Bring an older project to V7 or V8 first with the tools of that version.')
    loop = p.get('loop') or {}
    if loop.get('state') == 'running' and loop.get('step') not in (None, 'plan'):
        raise b.MethodError(f'A cycle is in progress (cycle {loop.get("cycle")}, step {loop.get("step")}): finish it, or close it with '
                            'loop advance --carry under the old tools, then migrate. A migration never interrupts a verification.')
    known = set(vi.vision_ids((repo / b.VISION).read_text(encoding='utf-8-sig'))) if (repo / b.VISION).is_file() else set()
    backlog = (b.read_json(old / 'backlog.json', None) or {}).get('items', [])
    ledger = (b.read_json(old / 'po.json', None) or {}).get('entries', [])
    cycles = (b.read_json(old / 'cycles.json', None) or {}).get('cycles', [])
    registry = b.read_json(old / 'models.json', None) or b.read_json(old / 'testers.json', None) or {}
    version = p.get('method_version', '?')

    tickets, used, counts = [], set(), {'tickets': 0, 'for_po': 0, 'decisions': 0, 'left_in_archive': 0}

    def ticket(**fields):
        ident = f'T-{len(tickets) + 1:03d}'
        base = {'id': ident, 'for': 'agent', 'status': 'open', 'detail': '', 'criteria': [], 'serves': [], 'blocked_by': [],
                'origin': None, 'created': b.today(), 'closed': None, 'claimed_by': None}
        base.update(fields)
        tickets.append(base)
        return base

    for item in backlog:
        if item.get('status') not in {'open', 'planned', 'blocked', 'po-review'}:
            counts['left_in_archive'] += 1
            continue
        legacy = item['id']
        origin = item.get('origin') or ''
        origin = 'use' if origin.startswith('BT-') else 'review' if origin.startswith('AU-') else origin or None
        notes = [f'Carried from {legacy} (METHOD {version}): {" ".join((item.get("title") or "").split())}']
        if item.get('vision'):
            notes.append(f'Vision: {item["vision"]}')
        if item.get('status') == 'blocked':
            notes.append(f'Was blocked: {item.get("reason") or "no reason recorded"}. Check the reason still holds.')
        serves = [i for i in dict.fromkeys(vi.ID_TOKEN.findall(item.get('vision') or '')) if i in known]
        kind = KIND.get(item.get('type'), 'feature')
        if item.get('status') == 'po-review':
            ticket(title=short_title(item.get('title'), used, legacy), type='decide', **{'for': 'po'}, detail=' '.join(notes), legacy=legacy,
                   needs_card=True, card={'why': 'Cette idée touche à la vision : elle attendait votre avis.'}, origin=origin, created=item.get('created') or b.today())
            counts['for_po'] += 1
            continue
        fields = dict(title=short_title(item.get('title'), used, legacy), type='deliver', risk='normal', kind=kind, detail=' '.join(notes),
                      serves=serves, origin=origin, legacy=legacy, found_in=0, created=item.get('created') or b.today())
        # The old tools counted a severe bug, interface problem or debt item as a defect that holds a merge.
        if kind in {'bug', 'ui', 'debt'} and item.get('severity') in b.SEVERITIES:
            fields['severity'] = item['severity']
        ticket(**fields)
        counts['tickets'] += 1

    escalated = set()
    for entry in ledger:
        legacy, question = entry['id'], entry.get('question') or entry['id']
        state = entry.get('status')
        if state == 'open':
            ticket(title=short_title(question, used, legacy), type='decide', legacy=legacy,
                   detail=f'Carried from {legacy}: {question}' + (f' Options: {entry["options"]}' if entry.get('options') else ''))
            counts['tickets'] += 1
        elif state == 'escalated':
            escalated.add(entry.get('todo'))
            ticket(title=short_title(question, used, legacy), type='decide', **{'for': 'po'}, legacy=legacy, needs_card=True,
                   detail=f'Carried from {legacy}: {question}', card={'why': question})
            counts['for_po'] += 1
        elif entry.get('choice'):
            by_po = entry.get('by') == 'PO'
            ticket(title=short_title(question, used, legacy), type='decide', status='resolved', legacy=legacy, answer=entry['choice'],
                   closed=entry.get('decided_on') or b.today(), resolved_by=entry.get('by'),
                   decision=None if by_po else {'class': entry.get('kind') or 'in-vision', 'choice': entry['choice'], 'why': entry.get('why') or '',
                                                'basis': entry.get('basis') or '', 'by': entry.get('by'), 'model': entry.get('model'),
                                                'tier': entry.get('tier'), 'date': entry.get('decided_on'), 'confirmed': bool(entry.get('confirmed')),
                                                'overruled': state == 'overruled', 'po_quote': entry.get('po_quote')})
            if by_po:
                tickets[-1].pop('decision')
                tickets[-1]['po_quote'] = entry.get('po_quote')
            counts['decisions'] += 1

    for todo in p.get('po_todo') or []:
        if todo.get('id') in escalated:
            continue
        text = ' '.join((todo.get('text') or '').split())
        ticket(title=short_title(text, used, todo.get('id', 'PO')), type='task', **{'for': 'po'}, legacy=todo.get('id'), needs_card=True,
               detail=text, created=todo.get('date') or b.today(), card={'why': text})
        counts['for_po'] += 1
    for ident in p.get('pending_acceptance') or []:
        title = record_title(old, ident) or f'Vérification humaine {ident}'
        ticket(title=short_title(title, used, ident), type='task', **{'for': 'po'}, legacy=ident, needs_card=True,
               detail=f'Human check carried from {ident}: see archive for the sheet.',
               card={'why': 'Vérification que seul un humain peut faire. Facultative.', 'if_nothing': 'Rien n’est bloqué : la vérification reste notée comme non faite.'})
        counts['for_po'] += 1

    name = f'v{version}-{b.today()}'
    records = open_records(old, backlog)
    listing = None
    if records['lots'] or records['findings'] or records['constraints'] or records['decisions']:
        criteria = ['Every work record and finding listed is a ticket, or has a stated reason not to be'] if records['lots'] or records['findings'] else []
        if records['constraints'] or records['decisions']:
            criteria.append('The constraints and decisions that still bind are where agents read them')
        listing = ticket(title=short_title(OPEN_TITLE, used, 'migration'), type='task', origin='migration',
                         detail=open_detail(records, version, f'.method/archive/{name}'),
                         criteria=[f'A{number} {text}' for number, text in enumerate(criteria, 1)])['id']
    gates, renamed, gone = gates_for_v9(old)
    kit_ignore = (kit / '.gitignore').read_text(encoding='utf-8-sig').splitlines() if (kit / '.gitignore').is_file() else []
    old_ignore = (old / '.gitignore').read_text(encoding='utf-8-sig', errors='replace').splitlines() if (old / '.gitignore').is_file() else []
    entries = st.entry_files(kit)

    deliveries = []
    for cycle in cycles:
        integration = cycle.get('integration')
        if not integration or not cycle.get('candidate'):
            continue
        tester = cycle.get('tester') or {}
        deliveries.append({
            'n': cycle['cycle'], 'date': cycle.get('date'), 'commit': cycle['candidate'], 'action': integration.get('action', 'commit-local'),
            'ref': integration.get('ref') or '', 'tickets': [], 'titles': [f'Cycle {cycle["cycle"]} de la méthode {version}'],
            'risk': cycle.get('risk') or 'normal', 'by': (cycle.get('actors') or {}).get('orchestrator') or '?', 'model': tester.get('model') or '?',
            'builders': [], 'verdicts': [], 'covers': cycle.get('covers') or {}, 'note': cycle.get('note') or '',
            'late': {'review': [], 'use': []}, 'integrity': {'flags': 0}, 'legacy': f'v{version}'})

    fresh = b.default_project()
    fresh.update(template=False, name=p.get('name') or repo.name, po=p.get('po') or fresh['po'])
    fresh['autonomy'].update({k: v for k, v in (p.get('autonomy') or {}).items() if k in fresh['autonomy']})
    fresh['vision'].update({k: v for k, v in (p.get('vision') or {}).items() if k in fresh['vision']})
    fresh['required_means'] = [m for m in registry.get('required_means') or [] if m in b.MEANS]
    for target, dep in (p.get('deployments') or {}).items():
        fresh['deployments'][target] = {k: dep.get(k) for k in ('commit', 'ref', 'date', 'by', 'authority', 'quote', 'question', 'rollback', 'problem')}
        fresh['deployments'][target]['delivery'] = dep.get('cycle')
    if loop.get('state') == 'paused':
        fresh['run'].update(state='paused', reason=loop.get('reason'), resume_on=loop.get('resume_on'))
    fresh['resume'] = {'state': f'Projet passé de la méthode {version} à la {b.VERSION} le {b.today()}. L’ancien état est conservé sous .method/archive.',
                       'next': p.get('next_action') or 'Lancer next.', 'how': 'python .method/tools/method.py next', 'by': 'migrate',
                       'at': b.now(), 'blocker': None}
    counts['deliveries'] = len(deliveries)
    return {'old': old, 'version': version, 'name': name, 'project': fresh, 'counts': counts, 'registry': registry,
            'map': {'schema_version': 1, 'next': len(tickets) + 1, 'tickets': tickets, 'fog': [], 'out_of_scope': []},
            'deliveries': {'schema_version': 1, 'pending': [], 'deliveries': deliveries, 'briefs': []},
            'records': records, 'listing': listing, 'gates': gates, 'renamed': renamed, 'gone': gone,
            'ignore': evidence_ignores(old_ignore, kit_ignore),
            # Read before anything moves: the migration rewrites the method's own block of an entry file, nothing else of it.
            'stale': st.stale_entry_lines(kit, repo, own_block=False), 'outside': outside_calls(repo, skip=entries)}


def describe(result, repo, applied=None):
    c = result['counts']
    lines = [f'Migration of {repo} from METHOD {result["version"]} to {b.VERSION}',
             f'  {c["tickets"]} open item(s) become tickets on the map',
             f'  {c["for_po"]} card(s) for the PO, carried as raw text: rewrite each with ticket update --where --how',
             f'  {c["decisions"]} product decision(s) carried with their basis',
             f'  {c["deliveries"]} integrated cycle(s) kept as past deliveries, with what they observed of each promise',
             f'  {c["left_in_archive"]} closed item(s) stay in the archive, with every old record, guide and report']
    records = result['records']
    if result['listing']:
        lines.append(f'  The old HTML records are not carried one by one: one task ticket lists what they still held open, '
                     f'{len(records["lots"])} unfinished work record(s), {len(records["findings"])} open finding(s), '
                     f'{records["constraints"]} constraint(s) and {records["decisions"]} decision(s) in force')
        lines += [f'    {label}: {b.summarize(rows, 6)}' for label, rows in (('work', records['lots']), ('findings', records['findings'])) if rows]
    lines.append('  Kept as they are: Vision.md, Retours-PO.md, evidence/, the autonomy level and the accepted vision'
                 + ('' if result['renamed'] else ', gates.json'))
    if result['renamed']:
        lines.append(f'  gates.json: kept, except {result["renamed"]} call(s) of validate --project-ready, which become validate: '
                     'V9 has one validate, and the old option would fail the gate')
    if result['gone']:
        lines.append('  ' + gate.gone_calls_text(result['gone']))
    if result['ignore'] and not applied:
        lines.append(f'  .gitignore: {len(result["ignore"])} line(s) of the project that cover evidence/ are carried, and every path Git '
                     f'ignored under .method stays ignored: {", ".join(result["ignore"])}')
    stale = applied['stale'] if applied else result['stale']
    outside = result['outside']
    if outside is None:
        lines.append('  Not in a Git repository: the files outside .method were not searched for calls of the old method')
    elif outside:
        lines.append(f'  Outside .method, {len(outside)} file(s) still call what V9 no longer has. The migration does not change them: '
                     'adapt them after it (docs/migration.md, After the migration)')
        lines += [f'    {path}: ' + b.summarize([f'line {number} ({what})' for number, what in hits]) for path, hits in list(outside.items())[:SHOWN]]
        if len(outside) > SHOWN:
            lines.append(f'    and {len(outside) - SHOWN} more file(s)')
    if stale and not applied:
        lines.append('  Entry files get the V9 pointer; these lines of theirs still send agents to the old method and are yours to remove: '
                     + b.summarize(stale, SHOWN))
    if applied:
        lines.append(f'Applied. Old state: {applied["archive"]} ({applied["files"]} files, digest unchanged by the move: {applied["digest"][:16]}).')
        lines += [f'  Pointer to the method written in {name}' for name in applied['entries']]
        if stale:
            lines.append('  These lines still send agents to the old method; remove them by hand, the tool does not rewrite your text:')
            lines += [f'    {where}' for where in stale]
        if applied['ignored']:
            lines.append(f'  .gitignore: {len(applied["ignored"])} line(s) written so that what Git ignored under .method stays ignored: '
                         + b.summarize(applied['ignored'], SHOWN))
        lines += [f'  Warning: {warning}' for warning in applied['warnings']]
        if applied['in_git']:
            lines.append('Nothing was committed or staged. Review with git status, then, on a branch:')
            lines.append('  git add -A -- ' + ' '.join(['.method', *applied['entries']]))
            # Each command stands alone on its line, so that it can be pasted into any shell.
            if applied['status_tracked']:
                lines += ['  Git tracked STATUS.html; V9 generates it and no longer tracks it:', '  git rm --cached -- .method/STATUS.html']
            hidden = applied['hidden']
            if hidden:
                lines.append(f'  {len(hidden)} file(s) of the old state that Git tracked are now hidden by an ignore rule of this repository'
                             + (f' ({applied["rule"]})' if applied['rule'] else '') + ': the archive is not whole in Git until they are added'
                             + (f'. The first {SHOWN}:' if len(hidden) > SHOWN else ':'))
                lines.append('  git add -f -- ' + ' '.join(f'"{path}"' for path in hidden[:SHOWN]))
        else:
            lines.append('Nothing was committed: this project is not in a Git repository.')
        lines.append('Next: python .method/tools/method.py next')
    else:
        lines.append('Nothing was changed. Run again with --apply to perform it.')
    return '\n'.join(lines)


def merge_models(kit, registry):
    """The kit's registry, plus the models only this project rated."""
    merged = b.read_json(kit / 'models.json', None) or {'schema_version': 2, 'models': []}
    known = {b.model_key(m['name']) for m in merged['models']}
    merged['models'] += [m for m in registry.get('models') or [] if m.get('name') and m.get('tier') in b.TIERS and b.model_key(m['name']) not in known]
    return merged


def apply(kit, repo, result):
    old = result['old']
    new = repo / '.method-v9-new'
    if new.exists():
        raise b.MethodError(f'{new} exists from an earlier attempt: check it, remove it, then run again')
    # What Git knows under .method, read before anything moves: the files it tracks, and the new ones it does not ignore.
    # Every other file is one it ignores.
    in_git = b.is_repo(repo)
    tracked = git_list(repo, 'ls-files', '-z', '--', '.method') if in_git else []
    loose = git_list(repo, 'ls-files', '-z', '--others', '--exclude-standard', '--', '.method') if in_git else []
    # A command of the old tools running right now would be cut in two by the move.
    had_lock = (old / '.method.lock').exists()
    try:
        with workspace_lock(old):
            pass
    except RuntimeError:
        raise b.MethodError('Another method command is running in this project: wait for it to end, then migrate.') from None
    if not had_lock:
        (old / '.method.lock').unlink(missing_ok=True)
    name = result['name']
    before, files = fingerprint(old, skip=('evidence',))
    archive = new / 'archive' / name
    moved = evidence_out = False
    try:
        shutil.copytree(kit, new, ignore=lambda folder, names: [n for n in names if Path(folder) == kit and n in KIT_STATE or n == '__pycache__'])
        b.write_json(new / 'project.json', result['project'])
        b.write_json(new / 'map.json', result['map'])
        b.write_json(new / 'deliveries.json', result['deliveries'])
        b.write_json(new / 'models.json', merge_models(kit, result['registry']))
        if result['gates'] is not None:
            (new / 'gates.json').write_bytes(result['gates'])
        else:
            shutil.copyfile(kit / 'gates.json', new / 'gates.json')
        archive.parent.mkdir(parents=True)
        old.rename(archive)
        moved = True
        after, _ = fingerprint(archive, skip=('evidence',))
        if after != before:
            raise b.MethodError('The archive does not match the old state byte for byte')
        if (archive / 'evidence').is_dir():
            (archive / 'evidence').rename(new / 'evidence')
            evidence_out = True
        else:
            (new / 'evidence').mkdir()
        new.rename(old)
    except Exception as exc:
        if not moved:
            # Nothing of the old state is in the new folder yet: it can go.
            shutil.rmtree(new, ignore_errors=True)
            raise
        # From here the old state lives inside the new folder: that folder is never deleted while it holds it.
        if evidence_out:
            (new / 'evidence').rename(archive / 'evidence')
        if not old.exists():
            archive.rename(old)
            shutil.rmtree(new, ignore_errors=True)
            raise
        rescue = repo / f'.method-rescued-{name}'
        archive.rename(rescue)
        raise b.MethodError(f'Migration interrupted ({exc}): something recreated {old.name} while it was being moved. The old state is whole in '
                            f'{rescue}. Remove the new {old.name} and {new.name} folders, rename {rescue.name} to {old.name}, then run again.') from exc
    for volatile in VOLATILE:
        (old / 'archive' / name / volatile).unlink(missing_ok=True)
    # From here the migration is done: what follows can only warn.
    warnings, entries = [], []
    for harness in b.load_harnesses(old)['harnesses']:
        target = repo / harness['entry_file']
        try:
            if harness['entry_file'] in entries or not target.is_file() or '.method' not in target.read_text(encoding='utf-8-sig'):
                continue
            # The pointer is added; the rest of the file is the project's own text and is left untouched.
            st.harness_entry(old, harness['name'], True)
            entries.append(harness['entry_file'])
        except (OSError, ValueError) as error:
            warnings.append(f'{harness["entry_file"]}: pointer not written ({error}); run harness entry "{harness["name"]}" --write')
    try:
        st.write_status(old, b.load_project(old))
    except (OSError, ValueError) as error:
        warnings.append(f'STATUS.html not written ({error}); run status')
    kept = {'ignored': [], 'hidden': [], 'rule': ''}
    try:
        kept = keep_ignored(repo, old, name, result['version'], result['ignore'], tracked, loose, in_git)
    except (OSError, ValueError) as error:
        warnings.append(f'.gitignore not completed ({error}): before git add, check with git status that nothing Git ignored is now listed')
    return {'archive': f'.method/archive/{name}', 'files': files, 'digest': before, 'entries': entries,
            'stale': st.stale_entry_lines(old), 'warnings': warnings, 'in_git': in_git,
            'status_tracked': '.method/STATUS.html' in tracked, **kept}


def keep_ignored(repo, method, name, version, lines, tracked, loose, in_git):
    """Keep out of Git what Git ignored, and say what it tracked that is now hidden.

    The old .gitignore moved to the archive with everything it covered, except evidence/: its lines for evidence/ are written
    again. A rule written elsewhere that named a path of .method (the repository's own .gitignore, .git/info/exclude) no longer
    names it once the path is in the archive: what such a rule covered gets a line of its own."""
    target = method / '.gitignore'
    written = []

    def write(new):
        if not new:
            return
        text = target.read_text(encoding='utf-8', errors='replace') if target.is_file() else ''
        head = '' if written else f'# Carried by the migration from METHOD {version}: what Git ignored under .method stays ignored.\n'
        with target.open('a', encoding='utf-8', newline='\n') as stream:
            stream.write(('' if not text or text.endswith('\n') else '\n') + head + '\n'.join(new) + '\n')
        written.extend(new)

    # Written first, so that what these lines already cover is not named again path by path.
    write(lines)
    if not in_git:
        return {'ignored': written, 'hidden': [], 'rule': ''}
    archive = f'.method/archive/{name}/'

    def place(path):
        """Where a file of the old .method is now."""
        return path if path.startswith('.method/evidence/') else archive + path[len('.method/'):]

    was_tracked = {place(path) for path in tracked if path.startswith('.method/')}
    known = was_tracked | {place(path) for path in loose if path.startswith('.method/')}
    visible = set(git_list(repo, 'ls-files', '-z', '--others', '--exclude-standard', '--', archive.rstrip('/'), '.method/evidence'))
    # A file Git neither tracked nor listed as new was ignored. If Git lists it now, the rule that covered it no longer does.
    holds = {'/'.join(parts[:depth]) for parts in (path.split('/') for path in known) for depth in range(1, len(parts))}
    new = []
    for path in sorted(visible - known):
        parts = path.split('/')
        chosen = path
        # The highest folder, below evidence/ or the archive, that holds nothing Git knew: one line covers it whole.
        for depth in range((3 if path.startswith(archive) else 2) + 1, len(parts)):
            if '/'.join(parts[:depth]) not in holds:
                chosen = '/'.join(parts[:depth]) + '/'
                break
        line = ignore_line(chosen[len('.method/'):])
        if line not in new:
            new.append(line)
    write(new)
    hidden = sorted(path for path in was_tracked if path.startswith(archive) and path not in visible and (repo / path).is_file())
    rule = b.git(repo, 'check-ignore', '-v', '--', hidden[0], check=False).split('\t')[0] if hidden else ''
    return {'ignored': written, 'hidden': hidden, 'rule': rule}


def migrate(kit, project_dir, do_apply):
    repo = Path(project_dir).resolve()
    if repo.name == '.method':
        repo = repo.parent
    if repo == kit or kit in repo.parents:
        raise b.MethodError('Pass the folder of the project to migrate, not the kit')
    result = plan(kit, repo)
    applied = apply(kit, repo, result) if do_apply else None
    return describe(result, repo, applied)
