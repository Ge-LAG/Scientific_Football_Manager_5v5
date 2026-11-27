"""What to do now, the PO's page in French, hand-overs, checkpoints, setup and registries."""
import html
import json
import re
import subprocess
import sys

import base as b
import board
import delivery as dv
import gate
import vision as vi
from storage import atomic_write

LEVEL_FR = {'branch': 'Branche de travail seule', 'preprod': 'Fusion et préprod', 'production': 'Jusqu’à la production'}
RUN_FR = {'idle': 'pas encore lancé', 'running': 'en cours', 'paused': 'en pause', 'stopped': 'arrêté', 'done': 'terminé'}
REASON_FR = {'budget': 'le budget que vous aviez fixé est atteint'}
ACTION_FR = {'commit-local': 'enregistré en local', 'push-branch': 'poussé sur la branche de travail', 'merge-main': 'fusionné dans la branche principale',
             'deploy-preprod': 'déployé en préproduction', 'deploy-production': 'déployé en production'}
COVER_FR = {'held': 'tenu', 'partial': 'partiel', 'failed': 'non tenu', 'unseen': 'non observé', 'never': 'jamais observé'}
RISK_FR = {'low': 'faible', 'normal': 'normal', 'high': 'élevé'}
SEVERITY_FR = {'critical': 'critique', 'high': 'élevée', 'medium': 'moyenne', 'low': 'faible'}
CARD_KIND_FR = {'decide': 'À décider', 'task': 'À faire'}
MARK_START, MARK_END = '<!-- METHOD:START -->', '<!-- METHOD:END -->'
STALE_CLAIM_DAYS = 3
FRONTIER_SHOWN = 15

BOUNDARIES = {
    'builder': 'Change code for this ticket only, on the branch or in the worktree named here. Commit there; do not merge, push further or deploy.',
    'reviewer': 'You did not build this change. Judge the code and the tests against the criteria. Report, do not fix. No conclusion is handed to you.',
    'tester': 'You did not build or review this change. Do not read the source before you have observed a defect. Judge against Vision.md and the promises named here.',
    'scout': 'Answer the one question of this ticket and bring back facts. You decide nothing about the product and change no product code.'}
RETURN = ('Return one state, then facts only: DONE · DONE_WITH_CONCERNS (name them) · NEEDS_CONTEXT (say what is missing) · BLOCKED (say what you tried). '
          'Then: what you changed or observed, the commit, each check you ran with its real outcome, open questions, the skills you opened. '
          'A check you could not run is written as not run.')


# ---------- setup ----------

def init(root, p, name, po):
    p['name'] = b.need(name, 'Pass --name with the name of the project')
    p['template'] = False
    if (po or '').strip():
        p['po'] = po.strip()
    created = vi.init(root)
    return f'Project "{p["name"]}" initialised.' + (f' Created: {", ".join(created)}.' if created else '') + ' Next: next.'


def setup_missing(root, p):
    missing = []
    if p['template']:
        missing.append('name the project: init --name "…" (it also creates Vision.md and Retours-PO.md)')
    if not p['autonomy'].get('chosen_by'):
        missing.append('ask the PO how far agents may go alone, then autonomy set (no answer means autonomy set branch)')
    if not p['vision'].get('foundations_sha256'):
        missing.append('build Vision.md with the PO, who may launch the vision-interview skill, then vision accept')
    if not p['required_means']:
        missing.append('declare what a use test of this product needs: means set web-ui cli …')
    if not b.load_gates(root).get('checks'):
        missing.append('declare the project\'s checks in gates.json')
    return missing


OLD_START = re.compile(r'START\.html')


def entry_files(root):
    return list(dict.fromkeys(harness['entry_file'] for harness in b.load_harnesses(root)['harnesses']))


def stale_entry_lines(root, repo=None, own_block=True):
    """Lines of the tools' entry files that still send agents to an older method: its start page or its commands.
    With own_block=False the method's own pointer block is skipped: a migration rewrites it."""
    repo = repo or b.code_root(root)
    found = []
    for name in entry_files(root):
        if not (repo / name).is_file():
            continue
        inside = False
        for number, line in enumerate((repo / name).read_text(encoding='utf-8-sig', errors='replace').splitlines(), 1):
            inside = (inside or MARK_START in line) and MARK_END not in line
            if (own_block or not (inside or MARK_END in line)) and (OLD_START.search(line) or b.gone_calls(line)):
                found.append(f'{name}, line {number}')
    return found


# ---------- next ----------

def verdict_state(data, ticket):
    seen = {}
    for verdict in data['pending']:
        if ticket['id'] in verdict['tickets']:
            seen[verdict['kind']] = f'{verdict["result"]} by {verdict["by"]}'
    return ', '.join(f'{kind}: {seen.get(kind, "none")}' for kind in b.VERDICT_KINDS)


def next_info(root, p):
    """What any agent resuming from nothing must know and do now."""
    m, data = b.load_map(root), b.load_deliveries(root)
    run = p['run']
    level = p['autonomy']['level']
    dv.budget_check(p)
    info = {'method': b.VERSION, 'project': p['name'], 'run': run['state'], 'autonomy': level,
            'allowed': dv.allowed_actions(level), 'resume': {k: v for k, v in p['resume'].items() if v}, 'attention': []}
    attention = info['attention']
    feedback = vi.inbox_text(root)
    if feedback:
        attention.append(f'{b.INBOX} holds PO feedback: run inbox and act on it first; the PO overrides agent choices.')
        if re.search(r'\bPAUSE\b', feedback):
            attention.append('The PO wrote PAUSE: run pause --reason "PAUSE written by the PO" now, before anything else.')
    stale_pointers = stale_entry_lines(root)
    if stale_pointers:
        attention.append('Entry files still send agents to an older method (its start page or its commands): remove those lines, '
                         'then harness entry NAME --write. ' + '; '.join(stale_pointers[:6]) + '.')
    broken_checks = gate.gone_calls(b.load_gates(root))
    if broken_checks:
        attention.append(gate.gone_calls_text(broken_checks[:6]))
    missing = setup_missing(root, p)
    if run['state'] == 'idle':
        info['do'] = ('Set the project up: ' + '; '.join(missing) + '.') if missing else 'Everything is set: run start, with the budget the PO gave.'
    elif run['state'] == 'paused':
        if run.get('resume_on') and run['resume_on'] <= b.today():
            info['do'] = f'Pause date reached: run resume, then next. Reason was: {run["reason"]}.'
        else:
            info['do'] = (f'Wait until {run["resume_on"]}.' if run.get('resume_on') else 'Wait for the PO.') + f' Reason: {run["reason"]}.'
    elif run['state'] in {'stopped', 'done'}:
        info['do'] = (f'The run is {run["state"]} ({run.get("reason") or "no reason recorded"}). Report in French from status; '
                      'start again only on a PO request, with run start --po-said.')
    else:
        problem = vi.problem(root, p)
        if problem:
            attention.append(problem)
    if run.get('deliveries') or run.get('until'):
        info['budget'] = {'deliveries': f'{run.get("delivered", 0)}/{run["deliveries"]}' if run.get('deliveries') else None, 'until': run.get('until')}
    # Severe defects first, then what the PO asked for, then the oldest.
    ready = sorted(board.frontier(m), key=lambda t: (t.get('severity') not in b.SEVERE, t.get('origin') != 'PO', t['id']))
    info['frontier'] = [board.line(m, t) for t in ready[:FRONTIER_SHOWN]]
    info['frontier_more'] = max(0, len(ready) - FRONTIER_SHOWN)
    info['in_progress'] = [board.line(m, t) + (f' · {verdict_state(data, t)}' if t['status'] == 'built' else '')
                           for t in m['tickets'] if t['status'] in {'claimed', 'built'}]
    waiting = board.for_po(m)
    info['waiting_for_po'] = len(waiting)
    stale = [t for t in m['tickets'] if t['status'] == 'claimed' and t.get('claimed_on')
             and (b.date.fromisoformat(b.today()) - b.date.fromisoformat(t['claimed_on'])).days >= STALE_CLAIM_DAYS]
    if stale:
        attention.append('Claimed for several days, check the work is alive or ticket release: ' + ', '.join(board.label(t) for t in stale) + '.')
    rough = [t for t in waiting if t.get('needs_card')]
    if rough:
        attention.append('Cards for the PO carried over as raw text: rewrite each with ticket update --where --how, one action or decision per card: '
                         + ', '.join(board.label(t) for t in rough) + '.')
    silent = [t for t in m['tickets'] if (t.get('decision') or {}).get('class') == 'vision-silent'
              and not t['decision'].get('confirmed') and not t['decision'].get('overruled')]
    if silent:
        try:
            written = vi.depth(root)['hypotheses']
        except b.MethodError:
            written = 0
        if written < len(silent):
            attention.append(f'{len(silent)} assumption(s) were decided where the vision is silent, {written} are written in part B of Vision.md: '
                             'add each on a line starting with "Hypothèse", then vision record.')
    if run['state'] == 'running':
        owed = vi.stale_promises(root)
        blocked = [t for t in m['tickets'] if t['status'] == 'open' and t['for'] == 'agent' and board.blockers(m, t)]
        if not info['frontier'] and not info['in_progress']:
            if blocked:
                attention.append('Every ticket left is blocked: ' + ', '.join(board.label(t) for t in blocked[:5])
                                 + '. If they wait for the PO, tell the PO once, with the status page, then wait.')
            elif m['fog']:
                attention.append('The frontier is empty but some things are still unclear: turn what is now sharp into tickets (map).')
            elif owed:
                attention.append(f'Nothing is left to build, yet {", ".join(owed)} were never observed as held, or not for long. Do not invent a ticket '
                                 'to finish: run a use test and a review of the whole product against Vision.md and add what they find.')
            else:
                attention.append('Nothing is left to build and every numbered promise was observed as held: the objective is reached. '
                                 'Report to the PO, then run stop --reason "objective reached".'
                                 + (f' {len(waiting)} card(s) still await the PO.' if waiting else ''))
        elif owed:
            attention.append(f'Promises to look at first, never or long observed: {", ".join(owed)} (vision map).')
    info['read'] = ['START.md', 'roles/orchestrator.md']
    return info


def next_text(info):
    out = [f'METHOD {info["method"]} · {info["project"]} · run {info["run"]} · autonomy {info["autonomy"]} (allowed: {", ".join(info["allowed"])})']
    if info.get('budget'):
        out.append('Budget: ' + ' · '.join(f'{k} {v}' for k, v in info['budget'].items() if v))
    if info['resume']:
        resume = info['resume']
        out.append('Resume point: ' + ' · '.join(f'{k}: {resume[k]}' for k in ('state', 'next', 'how', 'blocker', 'by', 'at') if resume.get(k)))
    if info.get('do'):
        out.append('Do: ' + info['do'])
    if info['attention']:
        out.append('Attention:')
        out.extend('  - ' + line for line in info['attention'])
    out.append('Frontier (open, unblocked, unclaimed, for an agent):' + ('' if info['frontier'] else ' none'))
    out.extend('  ' + line for line in info['frontier'])
    if info.get('frontier_more'):
        out.append(f'  … and {info["frontier_more"]} more: ticket list')
    if info['in_progress']:
        out.append('In progress:')
        out.extend('  ' + line for line in info['in_progress'])
    out.append(f'Waiting for the PO: {info["waiting_for_po"]} card(s)' + (' (status shows them)' if info['waiting_for_po'] else ''))
    out.append('Read: ' + ', '.join(info['read']) + '; exact commands in docs/reference.md')
    return '\n'.join(out)


# ---------- hand-over ----------

def skill_description(root, name):
    path = root / 'skills' / name / 'SKILL.md'
    if not path.is_file():
        known = sorted(x.name for x in (root / 'skills').iterdir() if x.is_dir()) if (root / 'skills').is_dir() else []
        raise b.MethodError(f'Unknown skill: {name}. Skills of this kit: {", ".join(known)}')
    match = re.search(r'^description:\s*(.+)$', path.read_text(encoding='utf-8'), flags=re.M)
    return match.group(1).strip() if match else ''


def brief(root, p, a):
    """A bounded hand-over for one role on one ticket: what a sub-agent or a fresh session needs, and nothing else."""
    if a.role not in b.ROLES:
        raise b.MethodError(f'brief serves: {", ".join(b.ROLES)}. The orchestrator reads next and its role card.')
    model = b.need(a.model, 'Name the model with --model: an unnamed sub-agent inherits the most expensive one')
    m = b.load_map(root)
    ticket = board.find(m, a.ticket)
    fits = ticket['type'] in {'research', 'prototype', 'task'} if a.role == 'scout' else ticket['type'] == 'deliver'
    if not fits:
        raise b.MethodError('A builder, a reviewer and a tester work on a deliver ticket; a scout on a research, prototype or task ticket. '
                            'A decide ticket is settled by the orchestrator, with decide.')
    skills = list(dict.fromkeys(a.skills or []))
    if len(skills) > b.MAX_SKILLS:
        raise b.MethodError(f'At most {b.MAX_SKILLS} skills per hand-over: keep the ones this ticket needs.')
    tier = b.tier_of(root, model)
    repo = b.code_root(root)
    head = [f'BRIEF · role {a.role} · ticket {board.label(ticket)} · {ticket["type"]}'
            + (f' · risk {ticket["risk"]}' if ticket['type'] == 'deliver' else '')
            + f' · model {model} ({"tier " + tier if tier else "not in the model registry"})',
            f'Project: {p["name"]} · autonomy {p["autonomy"]["level"]} · repository: {repo}',
            f'State commands run from the main checkout only: python "{root / "tools" / "method.py"}" …']
    if ticket.get('detail'):
        head.append('Outcome: ' + ticket['detail'])
    if ticket.get('criteria'):
        head.append('Criteria:')
        head.extend('  ' + c for c in ticket['criteria'])
    if ticket.get('serves'):
        lines = vi.promise_lines(root, ticket['serves'])
        head.append('Serves these promises of Vision.md:')
        head.extend(f'  {i}: {lines.get(i, "(see Vision.md)")}' for i in ticket['serves'])
    if a.role == 'builder':
        head.append('Branch: ' + (ticket.get('branch') or 'the one the orchestrator names'))
    if a.role in {'reviewer', 'tester'}:
        commit = ticket.get('commit')
        head.append('Commit to judge: ' + (commit[:12] if commit else 'the one the orchestrator names'))
    if a.role == 'reviewer' and ticket.get('commit'):
        base = ticket.get('base') or gate.integrity_base(root)
        if base:
            head.append(f'Review range: {base[:12]}..{ticket["commit"][:12]}')
        if gate.gate_file(root, ticket['commit']).is_file():
            head.append(f'Gate result: {gate.gate_file(root, ticket["commit"])}')
    if a.role == 'tester':
        if p['required_means']:
            head.append('A use test of this product needs: ' + ', '.join(p['required_means']) + '. Name the means you really used.')
        extra = [i for i in vi.stale_promises(root) if i not in ticket.get('serves', [])]
        if extra:
            head.append('If effort remains, also look at: ' + ', '.join(extra) + '.')
    head.append('Boundaries: ' + BOUNDARIES[a.role])
    if skills:
        head.append('Skills chosen for this ticket; open one only when you need it:')
        for name in skills:
            head.append(f'  - {name}: {skill_description(root, name)} → {root / "skills" / name / "SKILL.md"}')
            if name not in b.ROLE_SKILLS[a.role]:
                head.append(f'    (note: {name} is not one of the usual skills of a {a.role})')
    head.append(RETURN)
    parts = ['\n'.join(head), (root / 'roles' / f'{a.role}.md').read_text(encoding='utf-8').strip()]
    if tier in {None, 'B', 'C'}:
        parts.append((root / 'docs' / 'guided.md').read_text(encoding='utf-8').strip())
    data = b.load_deliveries(root)
    data['briefs'].append({'ticket': ticket['id'], 'role': a.role, 'model': model, 'skills': skills, 'at': b.now()})
    b.save_deliveries(root, data)
    return '\n\n---\n\n'.join(parts)


# ---------- checkpoint ----------

def journal_write(p, by, tool, state, following, how, blocker):
    """The optional cross-tool journal. An unreachable journal never stops the work."""
    config = p.get('checkpoint') or {}
    if not config.get('journal') or not config.get('project'):
        return None
    command = [sys.executable, config['journal'], 'checkpoint', '--project', config['project'], '--author', by, '--tool', tool or 'unknown',
               '--surface', 'local', '--state', state, '--next', following, '--how', how]
    if blocker:
        command += ['--blocked', blocker]
    try:
        done = subprocess.run(command, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=120)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f'Journal not written ({exc}): the resume point is in project.json; write the journal record later.'
    if done.returncode:
        return f'Journal not written ({(done.stderr or done.stdout).strip()[:200]}): the resume point is in project.json.'
    return 'Cross-tool journal written.'


def checkpoint(root, p, by, state, following, how, tool=None, blocker=None):
    by = b.need(by, 'Pass --by with your session or agent name')
    state = b.need(state, 'Pass --state: where things stand')
    following = b.need(following, 'Pass --next: the next action')
    how = b.need(how, 'Pass --how: the exact command, path, branch or address to resume from')
    p['resume'] = {'state': state, 'next': following, 'how': how, 'by': by, 'at': b.now(), 'blocker': (blocker or '').strip() or None}
    note = journal_write(p, by, tool, state, following, how, p['resume']['blocker'])
    return 'Resume point written.' + (f' {note}' if note else '')


def checkpoint_set(p, journal, project):
    path = b.need(journal, 'Pass --journal with the path of the journal script')
    p['checkpoint'] = {'journal': path, 'project': b.need(project, 'Pass --project with the slug of this project in the journal')}
    return f'Checkpoints will also be written to the journal {path}, project {project}.'


# ---------- validate ----------

def validate(root, p):
    """State consistency. Returns the list of problems; empty means sound."""
    problems = []
    m, data = b.load_map(root), b.load_deliveries(root)
    ids = [t['id'] for t in m['tickets']]
    if len(ids) != len(set(ids)):
        problems.append('map.json: duplicate ticket ids')
    for ticket in m['tickets']:
        if ticket.get('type') not in b.TYPES or ticket.get('status') not in b.STATES or ticket.get('for') not in {'agent', 'po'}:
            problems.append(f'{ticket.get("id")}: unknown type, status or reader')
            continue
        missing = [i for i in ticket.get('blocked_by', []) if i not in ids]
        if missing:
            problems.append(f'{ticket["id"]}: blocked by unknown ticket(s) {", ".join(missing)}')
        if ticket['status'] in {'claimed', 'built'} and not ticket.get('claimed_by'):
            problems.append(f'{ticket["id"]}: {ticket["status"]} without a claimer')
        if ticket['for'] == 'po' and ticket['status'] == 'open' and not ticket.get('needs_card'):
            card = ticket.get('card') or {}
            if not card.get('where') or not card.get('how'):
                problems.append(f'{ticket["id"]}: a card for the PO without where or how')
        if ticket['type'] == 'deliver' and ticket.get('risk') not in b.RISKS:
            problems.append(f'{ticket["id"]}: unknown risk')
    for verdict in data['pending']:
        if any(i not in ids for i in verdict['tickets']):
            problems.append(f'A pending {verdict["kind"]} verdict names an unknown ticket')
    if b.load_gates(root).get('checks'):
        try:
            gate.checked_gates(root)
        except b.MethodError as exc:
            problems.append(str(exc))
    broken_checks = gate.gone_calls(b.load_gates(root))
    if broken_checks:
        problems.append(gate.gone_calls_text(broken_checks))
    if p['vision'].get('foundations_sha256'):
        issue = vi.problem(root, p)
        if issue:
            problems.append(issue)
    return problems


# ---------- French summary and page ----------

def system_cards(root, p):
    """What only the PO can do before anything else, as cards."""
    cards = []
    reply = 'Dans la conversation avec l’agent, ou dans Retours-PO.md à la racine du projet.'
    if not p['template'] and not p['autonomy'].get('chosen_by'):
        cards.append({'title': 'Dire jusqu’où les agents peuvent aller seuls', 'kind': 'À décider', 'where': reply,
                      'why': 'Rien ne démarre tant que ce choix n’est pas fait.',
                      'how': ['Choisissez : branche de travail seule (par défaut), fusion et préproduction, ou jusqu’à la production.',
                              'Répondez en une phrase.'],
                      'if_nothing': 'Les agents restent sur la branche de travail : vous décidez de chaque fusion et de chaque déploiement.'})
    if not p['template'] and not p['vision'].get('foundations_sha256'):
        cards.append({'title': 'Construire et accepter la vision du produit', 'kind': 'À faire', 'where': 'Vision.md, à la racine du projet.',
                      'why': 'Les agents décident à votre place à partir de ce document : c’est le moment qui compte le plus.',
                      'how': ['Demandez à l’agent de lancer l’entretien de vision.', 'Répondez à ses questions, puis relisez la partie A.',
                              'Dites que vous l’acceptez.'],
                      'if_nothing': 'Aucun travail ne peut commencer.'})
    run = p['run']
    if run['state'] == 'stopped':
        cards.append({'title': 'Dire si le travail reprend', 'kind': 'À décider', 'where': reply,
                      'why': 'Le travail est arrêté : ' + REASON_FR.get(run.get('reason'), run.get('reason') or 'raison non précisée') + '.',
                      'how': ['Dites si les agents repartent, et avec quel budget : un nombre de livraisons, une date, ou les deux.'],
                      'if_nothing': 'Rien ne bouge.'})
    if run['state'] == 'paused' and not run.get('resume_on'):
        cards.append({'title': 'Lever la pause', 'kind': 'À décider', 'where': reply, 'why': f'Le travail est en pause : {run.get("reason")}.',
                      'how': ['Dites que le travail peut reprendre, ou ce qui manque.'], 'if_nothing': 'Rien ne bouge.'})
    return cards


def ticket_card(ticket):
    card = dict(ticket.get('card') or {})
    card.update(title=ticket['title'], kind=CARD_KIND_FR.get(ticket['type'], 'À voir'))
    if ticket.get('needs_card'):
        card.setdefault('why', ticket.get('detail', ''))
        card['carried'] = True
    return card


def status_summary(root, p):
    m, data = b.load_map(root), b.load_deliveries(root)
    run = p['run']
    head = f'Travail {RUN_FR[run["state"]]}'
    if run.get('reason'):
        head += f' ({REASON_FR.get(run["reason"], run["reason"])})'
    opened = [t for t in m['tickets'] if t['status'] not in b.CLOSED]
    lines = [f'{p["name"]} : {head}.', f'Autonomie : {LEVEL_FR[p["autonomy"]["level"]]}.',
             f'Carte : {len(opened)} ticket(s) ouverts, dont {len(board.open_severe(m))} défaut(s) grave(s) ; '
             f'{sum(t["status"] == "resolved" for t in m["tickets"])} réglé(s).']
    if data['deliveries']:
        last = data['deliveries'][-1]
        lines.append(f'Dernière livraison : n° {last["n"]}, le {last["date"]}, {ACTION_FR.get(last["action"], last["action"])}. {last["note"]}')
    if p['resume'].get('next'):
        lines.append(f'Prochaine action : {p["resume"]["next"]}')
    cards = [c['title'] for c in system_cards(root, p)] + [t['title'] for t in board.for_po(m)]
    lines.append('À vous de jouer : ' + (' ; '.join(cards) if cards else 'rien. Tout continue sans vous.'))
    return '\n'.join(lines)


def rich(text):
    """Escaped text, with `code` spans kept as code."""
    return re.sub(r'`([^`]+)`', r'<code>\1</code>', html.escape(str(text or '')))


def render_card(card):
    parts = [f'<article class="card"><p class="tag">{html.escape(card["kind"])}</p><h3>{rich(card["title"])}</h3>']
    for key, label in (('why', 'Pourquoi maintenant'), ('recommend', 'Ma recommandation'), ('where', 'Où')):
        if card.get(key):
            parts.append(f'<p><strong>{label}.</strong> {rich(card[key])}</p>')
    steps = [s for s in card.get('how') or [] if str(s).strip()]
    if steps:
        parts.append('<p><strong>Comment.</strong></p><ol>' + ''.join(f'<li>{rich(s)}</li>' for s in steps) + '</ol>')
    if card.get('script'):
        parts.append(f'<p><strong>Script guidé.</strong> <code>{html.escape(card["script"])}</code> : il affiche chaque étape et attend votre accord.</p>')
    for key, label in (('expect', 'Vous devez voir'), ('if_nothing', 'Si vous ne faites rien')):
        if card.get(key):
            parts.append(f'<p><strong>{label}.</strong> {rich(card[key])}</p>')
    if card.get('minutes'):
        parts.append(f'<p><strong>Temps.</strong> Environ {int(card["minutes"])} minute(s).</p>')
    if card.get('carried'):
        parts.append('<p><em>Fiche reprise telle quelle de l’ancienne méthode. L’agent doit la réécrire : où, et comment pas à pas.</em></p>')
    return ''.join(parts) + '</article>'


def bullets(values, empty):
    values = list(values)
    return '<ul>' + ''.join(f'<li>{v}</li>' for v in values) + '</ul>' if values else f'<p>{empty}</p>'


def table(headers, rows, empty):
    rows = list(rows)
    if not rows:
        return f'<p>{empty}</p>'
    head = ''.join(f'<th>{h}</th>' for h in headers)
    body = ''.join('<tr>' + ''.join(f'<td>{cell}</td>' for cell in row) + '</tr>' for row in rows)
    return f'<div class="wrap"><table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>'


def who(verdicts, kind):
    names = [f'{v["by"]} ({v["model"]}{"" if v.get("tier") in {"S", "A"} else " *"})' for v in verdicts if v['kind'] == kind]
    return ', '.join(names)


CSS = (':root{--ink:#142d38;--muted:#536770;--line:#d5dedc;--accent:#14695d;--paper:#f5f5ef;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;'
       'font-size:17px;line-height:1.6;color:var(--ink);background:var(--paper)}*{box-sizing:border-box}body{margin:0}'
       'main{max-width:1000px;margin:auto;padding:32px 28px 60px}h1{font-size:2.2rem;line-height:1.15;margin:8px 0 12px}'
       'h2{font-size:1.4rem;margin-top:40px;border-top:1px solid var(--line);padding-top:22px}h3{font-size:1.12rem;margin:4px 0 10px}'
       'p,li{max-width:80ch}.eyebrow,.tag{font-size:.75rem;text-transform:uppercase;letter-spacing:.12em;color:var(--accent);font-weight:700;margin:0}'
       '.lede{font-size:1.1rem;color:var(--muted)}.note{padding:14px 18px;background:#e6efea;border-left:3px solid var(--accent)}'
       '.card{background:#fff;border:1px solid var(--line);border-left:4px solid var(--accent);padding:18px 22px;border-radius:6px;margin:16px 0}'
       '.card p{margin:8px 0}code{font-family:Consolas,monospace;font-size:.88em;background:#eef1ec;padding:1px 5px;border-radius:3px;overflow-wrap:anywhere}'
       '.wrap{overflow:auto}table{border-collapse:collapse;width:100%;font-size:.88rem;margin:16px 0}'
       'td,th{text-align:left;border-bottom:1px solid var(--line);padding:9px 10px;vertical-align:top}th{background:#e6ebe5}'
       'footer{max-width:1000px;margin:auto;padding:18px 28px;border-top:1px solid var(--line);font-size:.8rem;color:var(--muted)}'
       '@media print{body{background:#fff}.card{break-inside:avoid}}')


def render_status(root, p):
    esc = html.escape
    m, data = b.load_map(root), b.load_deliveries(root)
    titles = {t['id']: t['title'] for t in m['tickets']}
    run = p['run']
    cards = system_cards(root, p) + [ticket_card(t) for t in board.for_po(m)]
    your_part = ''.join(render_card(c) for c in cards) or '<p>Rien. Tout continue sans vous.</p>'

    deliveries = data['deliveries'][-10:][::-1]
    delivered = []
    for d in deliveries:
        verdicts = d.get('verdicts') or []
        if d.get('legacy'):
            checked = 'livraison antérieure à la V9'
        elif d['risk'] == 'low':
            checked = 'contrôle automatique seul (changement sans effet sur le comportement)'
        else:
            checked = f'relecture : {esc(who(verdicts, "review")) or "-"} · usage : {esc(who(verdicts, "use")) or "-"}'
        gaps = [d['unverified']] if d.get('unverified') else []
        gaps += ['non testé par ' + ', '.join(v['missing_means']) for v in verdicts if v.get('missing_means')]
        gaps += ['non jugé : ' + v['limits'] for v in verdicts if v.get('limits')]
        if d.get('merge_brought'):
            gaps.append(f'la fusion a aussi apporté {d["merge_brought"]} fichier(s) propres à la branche principale, contrôlés mais non rejugés ici')
        delivered.append([d['n'], esc(d['date']), '<br>'.join(rich(t) for t in d.get('titles') or []) + f'<br><em>{rich(d.get("note", ""))}</em>',
                          f'{esc(ACTION_FR.get(d["action"], d["action"]))}<br><code>{esc(d.get("ref") or "")}</code>', checked,
                          esc(' ; '.join(gaps)) or '-'])
    delivered_table = table(['N°', 'Date', 'Ce qui est livré', 'Où', 'Vérifié par (* = petit modèle ou modèle non classé)', 'Non vérifié'],
                            delivered, 'Aucune livraison pour le moment.')

    decisions = [t for t in m['tickets'] if t.get('decision')]
    decisions.sort(key=lambda t: (t['decision'].get('class') != 'vision-silent' or t['decision'].get('confirmed') or t['decision'].get('overruled'),
                                  -int(t['id'][2:])))

    def nature(decision):
        if decision.get('overruled'):
            return 'annulée par vous'
        if decision.get('confirmed'):
            return 'confirmée par vous'
        return 'hypothèse, à confirmer ou à annuler' if decision['class'] == 'vision-silent' else 'dans la vision'
    decision_rows = [[rich(t['title']), rich(t['decision']['choice']), rich(t['decision']['why']), rich(t['decision']['basis']),
                      nature(t['decision'])] for t in decisions[:12]]
    decision_table = table(['Question', 'Décision', 'Raison', 'Appui dans la vision', 'Nature'], decision_rows,
                           'Aucune décision prise à votre place.')

    moving = [f'{rich(t["title"])} : pris par {esc(t["claimed_by"])}' + (' ; construit, en attente de vérification' if t['status'] == 'built' else '')
              for t in m['tickets'] if t['status'] in {'claimed', 'built'}]
    stuck = [f'{rich(t["title"])} : attend ' + ', '.join('« ' + rich(titles.get(i, i)) + ' »' for i in board.blockers(m, t))
             for t in m['tickets'] if t['status'] == 'open' and t['for'] == 'agent' and board.blockers(m, t)]
    frontier = board.frontier(m)
    ready = [rich(t['title']) for t in frontier[:12]] + ([f'et {len(frontier) - 12} autre(s)'] if len(frontier) > 12 else [])
    severe = [f'{rich(t["title"])} (gravité {SEVERITY_FR[t["severity"]]})' for t in board.open_severe(m)]

    promises = vi.promise_map(root)['promises']
    promise_rows = [[r['id'], COVER_FR[r['state']], r['delivery'] or '-', esc(', '.join(r['replays'])) or '-'] for r in promises]
    promise_table = table(['Promesse', 'Dernier constat', 'Livraison', 'Rejouée automatiquement par'], promise_rows,
                          'La vision ne numérote aucune promesse (R1, P1…) : son respect ne peut pas être suivi.')

    label = {'preprod': 'Préproduction', 'production': 'Production'}
    online = []
    for target, dep in (p.get('deployments') or {}).items():
        origin = 'sur votre feu vert, sans la couverture habituelle' if dep.get('problem') else 'vérifié avant déploiement'
        word = f', d’après vos mots : « {esc(dep["quote"])} »' if dep.get('quote') else ''
        online.append(f'{label.get(target, esc(target))} : <code>{esc(dep["commit"][:12])}</code>, le {esc(dep["date"])}, {esc(dep["ref"])}, {origin}{word}')

    cost_rows = []
    for d in deliveries:
        if d.get('legacy'):
            continue
        late = d.get('late') or {}
        builders = ', '.join(sorted({f'{x["by"]} ({x.get("model") or "?"})' for x in d.get('builders') or []}))
        skills = ', '.join(f'{s}{" ✓" if s in (d.get("skills_opened") or []) else ""}' for s in d.get('skills_named') or []) or '-'
        cost_rows.append([d['n'], RISK_FR.get(d['risk'], '-'), esc(f'{d["by"]} ({d["model"]})'), esc(builders) or '-',
                          f'{d["tokens"]:,}'.replace(',', ' ') if d.get('tokens') else '-',
                          f'{len(late.get("review", []))} / {len(late.get("use", []))}', d.get('integrity', {}).get('flags', 0), esc(skills)])
    cost_table = table(['N°', 'Risque', 'Orchestré par', 'Construit par', 'Jetons déclarés', 'Défauts vus à la relecture / à l’usage',
                        'Signaux sur les tests', 'Skills donnés (✓ = ouvert)'], cost_rows, 'Aucune livraison pour le moment.')

    resume = p['resume']
    where = (f'<strong>Où on en est :</strong> {rich(resume["state"])}<br><strong>Prochaine action :</strong> {rich(resume["next"])}'
             + (f'<br><strong>Blocage :</strong> {rich(resume["blocker"])}' if resume.get('blocker') else '')) if resume.get('state') else 'Aucun point de reprise enregistré.'
    reason = f' ({esc(REASON_FR.get(run.get("reason"), run.get("reason")))})' if run.get('reason') else ''
    autonomy_word = f' D’après vos mots : « {esc(p["autonomy"]["quote"])} ».' if p['autonomy'].get('quote') else ''
    budget = ' · '.join(x for x in (f'{run.get("delivered", 0)} livraison(s) sur {run["deliveries"]}' if run.get('deliveries') else '',
                                    f'jusqu’au {run["until"]}' if run.get('until') else '') if x)
    return f'''<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Avancement · {esc(p['name'])}</title><style>{CSS}</style></head>
<body><main>
<p class="eyebrow">Avancement · page générée le {esc(b.today())}</p><h1>{esc(p['name'])}</h1>
<p class="lede">Travail {esc(RUN_FR[run['state']])}{reason}.{' Budget : ' + esc(budget) + '.' if budget else ''}</p>
<div class="note">{where}<br><strong>Autonomie :</strong> {LEVEL_FR[p['autonomy']['level']]}.{autonomy_word}</div>
<h2>À vous de jouer</h2>{your_part}
<p>Pour répondre, réorienter le projet ou annuler une décision : écrivez dans <code>{b.INBOX}</code>, à la racine du projet, ou parlez à l’agent. Vos mots passent avant les choix des agents. Pour tout arrêter, écrivez <code>PAUSE</code>.</p>
<h2>Livré</h2>{delivered_table}
<h2>Décidé à votre place</h2><p>L’orchestrateur tranche les questions de produit en s’appuyant sur <code>{b.VISION}</code>. Les hypothèses, prises là où la vision ne disait rien, sont en tête.</p>{decision_table}
<h2>En cours, en attente, bloqué</h2>
<h3>En cours</h3>{bullets(moving, 'Rien en cours.')}
<h3>Prêt à être pris</h3>{bullets(ready, 'Rien.')}
<h3>Bloqué</h3>{bullets(stuck, 'Rien de bloqué.')}
<h3>Défauts graves ouverts</h3>{bullets(severe, 'Aucun.')}
<h3>Encore flou</h3>{bullets((rich(f['text']) for f in m['fog']), 'Rien.')}
<h3>Hors périmètre</h3>{bullets((f'{rich(s["text"])} ({rich(s["reason"])})' for s in m['out_of_scope'][-10:]), 'Rien.')}
<h2>Respect de la vision</h2>{promise_table}
<h2>En ligne</h2>{bullets(online, 'Rien n’est enregistré comme déployé.')}
<h2>Coût</h2>{cost_table}
<h2>Vision · révision {p['vision'].get('revision', 0)}</h2>{bullets((esc(x) for x in vi.journal(root)), 'Aucune évolution enregistrée.')}
</main><footer>METHOD {b.VERSION} · Page générée, à ne pas modifier.</footer></body></html>
'''


def write_status(root, p):
    atomic_write(root / 'STATUS.html', render_status(root, p))


# ---------- harnesses and models ----------

def harness_find(root, name):
    key = b.model_key(name)
    data = b.load_harnesses(root)
    found = next((h for h in data['harnesses'] if key in {b.model_key(h['name']), *map(b.model_key, h.get('aliases', []))}), None)
    if not found:
        raise b.MethodError(f'Unknown tool: {name}. Known: {", ".join(h["name"] for h in data["harnesses"])}. '
                            'For another one, write the pointer of harnesses.json into its entry file by hand.')
    return found, data


def harness_list(root):
    data = b.load_harnesses(root)
    lines = [f'Checked on {data.get("checked_on", "?")}. {data.get("caution", "")}']
    lines += [f'{h["name"]} | entry {h["entry_file"]} | means: {", ".join(h.get("means", [])) or "none built in"} | {h.get("fit", "")}'
              for h in data['harnesses']]
    return '\n'.join(lines)


def harness_show(root, name):
    return json.dumps(harness_find(root, name)[0], ensure_ascii=False, indent=2)


def harness_entry(root, name, write):
    """The pointer a tool loads at session start. It points at the method; it never copies it."""
    found, data = harness_find(root, name)
    repo = b.code_root(root)
    target = repo / found['entry_file']
    block = f'{MARK_START}\n{data["pointer"].strip()}\n{MARK_END}\n'
    if not write:
        return f'{found["entry_file"]}:\n{block}'
    if not target.resolve().is_relative_to(repo.resolve()):
        raise b.MethodError('Entry file outside the project')
    existing = target.read_text(encoding='utf-8-sig') if target.exists() else None
    if existing is not None and MARK_START in existing and MARK_END in existing:
        start, stop = existing.index(MARK_START), existing.index(MARK_END) + len(MARK_END)
        if existing[start:stop].strip() == block.strip():
            return f'{found["entry_file"]} already points at the method; nothing changed.'
        atomic_write(target, existing[:start] + block.rstrip('\n') + existing[stop:])
        return f'Pointer in {found["entry_file"]} updated; the rest of the file is untouched.'
    target.parent.mkdir(parents=True, exist_ok=True)
    if existing is None:
        atomic_write(target, (found.get('entry_header') or '') + block)
        return f'Created {found["entry_file"]}.'
    atomic_write(target, existing.rstrip('\n') + '\n\n' + block)
    return f'Pointer appended to {found["entry_file"]}; the rest of the file is untouched.'


def models_list(root):
    data = b.load_models(root)
    lines = [f'Reviewed on {data.get("reviewed_on", "?")}. {data.get("caution", "")}']
    lines += [f'{m["tier"]} | {m["name"]} | {m.get("family", "?")} | {m.get("price", "")} | {m.get("note", "")}'
              for m in sorted(data['models'], key=lambda m: (b.TIERS.index(m['tier']), m['name']))]
    return '\n'.join(lines)


def models_set(root, a):
    if a.tier not in b.TIERS:
        raise b.MethodError(f'--tier is one of {", ".join(b.TIERS)}')
    source = b.need(a.source, 'Pass --source with the dated source of this rating: a tier is a judgment, say where it comes from')
    data = b.load_models(root)
    model = b.find_model(root, a.name)
    if model:
        model = next(x for x in data['models'] if x['name'] == model['name'])
    else:
        model = {'name': a.name.strip(), 'aliases': []}
        data['models'].append(model)
    model.update(tier=a.tier, source=source, checked_on=b.today())
    for key in ('family', 'note', 'price'):
        if getattr(a, key):
            model[key] = getattr(a, key).strip()
    b.write_json(root / 'models.json', data)
    return f'{model["name"]}: tier {a.tier}.'
