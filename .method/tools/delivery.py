"""Verdicts, the delivery check of the six rules, autonomy, deployments and the run budget."""
from datetime import date
from pathlib import Path

import base as b
import board
import gate
import vision as vi


# ---------- autonomy ----------

def autonomy_set(p, level, by, quote, risk, question=''):
    if level not in b.LEVELS:
        raise b.MethodError(f'Unknown level: {level}. Levels: {", ".join(b.LEVELS)}')
    by, quote, question = (by or '').strip(), (quote or '').strip(), (question or '').strip()
    if level != 'branch' and (not by or not quote):
        raise b.MethodError('A level above branch needs the PO\'s name and quoted words; an agent cannot choose it')
    if level != 'branch' and not question:
        raise b.MethodError('Pass --question with what the PO was asked. A green light for one deployment is not a level: '
                            'use deploy record --po-said instead')
    if level == 'production' and not risk:
        raise b.MethodError('Production is risky: state the risk to the PO, then pass --risk-acknowledged')
    p['autonomy'] = {'level': level, 'chosen_by': by or 'default', 'chosen_on': b.today(), 'quote': quote or None,
                     'question': question or None}
    return f'Autonomy: {level}.'


def allowed_actions(level):
    rank = b.LEVELS.index(level)
    return [action for action, needed in b.ACTIONS.items() if needed <= rank]


def means_set(p, means):
    unknown = [m for m in means if m not in b.MEANS]
    if unknown or not means:
        raise b.MethodError(f'means set takes what a use test needs for this product, among: {", ".join(b.MEANS)}')
    p['required_means'] = list(dict.fromkeys(means))
    return 'A use test of this product needs: ' + ', '.join(p['required_means']) + '.'


# ---------- verdicts ----------

def report_path(root, value):
    """A report is a file the judge wrote under .method/evidence: no file, no verdict."""
    raw = Path(b.need(value, 'Pass --report with the file the judge wrote under .method/evidence/reports/'))
    candidates = [raw] if raw.is_absolute() else [b.code_root(root) / raw, root / raw]
    found = next((c.resolve() for c in candidates if c.is_file()), None)
    if not found:
        raise b.MethodError(f'Report not found: {value}. No evidence, no verdict: write the report first.')
    evidence = (root / 'evidence').resolve()
    if not found.is_relative_to(evidence):
        raise b.MethodError(f'The report must live under {evidence}, so it travels with the project.')
    return found.relative_to(root.resolve()).as_posix()


def same_name(name):
    """Eve, eve and " Eve " are one agent."""
    return ' '.join((name or '').split()).casefold()


def builders_of(tickets):
    """Everyone who ever claimed one of these tickets, as names to compare with a judge's."""
    return {same_name(name) for ticket in tickets for name in board.claimers(ticket)}


def verdict_add(root, p, a):
    m, data = b.load_map(root), b.load_deliveries(root)
    if a.kind not in b.VERDICT_KINDS or a.result not in {'pass', 'fail'}:
        raise b.MethodError('--kind is review or use, --result is pass or fail')
    by = b.need(a.by, 'Pass --by with the name of the agent that judged')
    model = b.need(a.model, 'Pass --model with the model that judged')
    repo = b.code_root(root)
    if not b.is_repo(repo):
        raise b.MethodError('A verdict names a commit: it needs a Git repository')
    commit = b.resolve_commit(repo, a.commit)
    tickets = [board.find(m, ident) for ident in dict.fromkeys(a.tickets or [])]
    if not tickets:
        raise b.MethodError('Pass --tickets with the tickets judged')
    for ticket in tickets:
        if ticket['type'] != 'deliver' or ticket['status'] in b.CLOSED:
            raise b.MethodError(f'{board.label(ticket)}: a verdict judges a deliver ticket that is not closed yet.')
    if same_name(by) in builders_of(tickets):
        raise b.MethodError(f'Rule 2: whoever judges did not build. {by} claimed one of these tickets; another agent judges.')
    verdict = {'kind': a.kind, 'commit': commit, 'by': by, 'model': model, 'tier': b.tier_of(root, model), 'result': a.result,
               'report': report_path(root, a.report), 'tickets': [t['id'] for t in tickets], 'date': b.today(), 'at': b.now(),
               'limits': (a.limits or '').strip() or None}
    notes = []
    if a.kind == 'use':
        covers = vi.parse_covers(a.covers)
        served = sorted({i for t in tickets for i in t.get('serves', [])})
        if a.result == 'pass':
            missing = [i for i in served if i not in covers]
            bad = [f'{i}:{covers[i]}' for i in served if covers.get(i) in {'failed', 'unseen'}]
            if missing:
                raise b.MethodError(f'Rule 4: the tickets serve {", ".join(served)}; --covers judges every one. Missing: {", ".join(missing)}.')
            if bad:
                raise b.MethodError(f'A use verdict cannot pass while a targeted promise is failed or unseen ({", ".join(bad)}). '
                                    'Record --result fail, or observe it.')
        means = list(dict.fromkeys(a.means or []))
        unknown = [x for x in means if x not in b.MEANS]
        if unknown:
            raise b.MethodError(f'--means is among: {", ".join(b.MEANS)}')
        missing_means = [x for x in p['required_means'] if x not in means]
        verdict.update(covers=covers, means=means, missing_means=missing_means, vision_sha256=vi.current_sha(root))
        if missing_means:
            notes.append(f'Not tested through {", ".join(missing_means)}, which this product requires: the delivery stays on the working branch.')
    if verdict['tier'] in {None, 'C'}:
        notes.append(f'{model} is {"not in the model registry" if verdict["tier"] is None else "rated C"}: '
                     'a small or unknown model judging is shown to the PO.')
    data['pending'].append(verdict)
    b.save_deliveries(root, data)
    return f'{a.kind} verdict recorded: {a.result} on {commit[:12]} by {by}.' + ''.join(' ' + n for n in notes)


def latest_verdict(data, repo, kind, ticket_id, commit):
    """The newest verdict of a kind that judged this ticket on this exact code."""
    for verdict in reversed(data['pending']):
        if verdict['kind'] == kind and ticket_id in verdict['tickets'] and b.same_code(repo, verdict['commit'], commit):
            return verdict
    return None


# ---------- what the delivered ref must carry ----------

def assert_integrated(root, action, ref, commit):
    """A local ref must really carry the verified commit; a deployment target can only be stated.

    Returns the commit the ref points at, and the files a merge brought from the main branch's own history."""
    repo = b.code_root(root)
    if action not in {'commit-local', 'push-branch', 'merge-main'}:
        moved = b.code_drift(root, commit)
        if moved:
            raise b.MethodError(f'the working tree differs from {commit[:12]}, so what would be deployed is not what was verified: '
                                f'{", ".join(moved[:5])}')
        return None, []
    tip = b.git(repo, 'rev-parse', '--verify', '--quiet', f'{ref}^{{commit}}', check=False)
    if not tip:
        raise b.MethodError(f'{ref} is not a local branch or commit: pass the branch that carries the delivery')
    if not b.is_ancestor(repo, commit, tip):
        raise b.MethodError(f'{ref} does not contain {commit[:12]}')
    if action == 'push-branch' and not b.git(repo, 'for-each-ref', '--contains', commit, 'refs/remotes', check=False):
        raise b.MethodError('no remote branch contains the commit: push it, or use commit-local when the project has no remote')
    moved = b.ref_drift(repo, commit, tip)
    if action == 'merge-main':
        assert_merged(root, repo, ref, commit, tip, moved)
        return tip, moved
    if moved:
        raise b.MethodError(f'{ref} has unverified code beyond {commit[:12]}: {", ".join(moved[:5])}')
    return tip, []


def assert_merged(root, repo, ref, commit, tip, moved):
    """What a merge takes from the work is the verified commit; its first parent is the main branch's own history."""
    parents = b.git(repo, 'rev-list', '--parents', '-n', '1', tip).split()[1:]
    if not moved:
        if len(parents) < 2 and not b.git(repo, 'for-each-ref', f'refs/heads/{ref}', f'refs/remotes/{ref}'):
            raise b.MethodError(f'{ref} is a plain commit: pass the main branch you merged into')
        return
    work = parents[1] if len(parents) == 2 else None
    if not work or not b.is_ancestor(repo, commit, work) or b.ref_drift(repo, commit, work):
        raise b.MethodError(f'{ref} has unverified code beyond {commit[:12]}: {", ".join(moved[:5])}')
    # Exit status 1 means conflicts; the first line of output is still the automatic result.
    automatic = b.git(repo, 'merge-tree', '--write-tree', parents[0], work, check=False).split()
    if not automatic:
        raise b.MethodError('checking a merge needs Git 2.38 or later')
    added = b.ref_drift(repo, automatic[0], tip)
    if added:
        raise b.MethodError(f'the merge commit adds code nobody verified: {", ".join(added[:5])}. Verify it as a new commit.')
    # The merged result is new code as a whole: the main branch had history of its own. It is proven like any delivered commit.
    _, reason = gate.passing(root, tip)
    if reason:
        raise b.MethodError(f'{ref} had history of its own, so the merge commit {tip[:12]} is not the code that was checked: {reason}')


# ---------- deliver: the six rules ----------

def deliver(root, p, a):
    repo = b.code_root(root)
    if not b.is_repo(repo):
        raise b.MethodError('deliver needs a Git repository')
    m, data = b.load_map(root), b.load_deliveries(root)
    by = b.need(a.by, 'Pass --by with the name of the orchestrating session')
    model = b.need(a.model, 'Pass --model with the model that orchestrates')
    note = b.need(a.note, 'Pass --note: one sentence in French, for the PO, saying what this delivery brings')
    following = b.need(a.next, 'Rule 6: pass --next with the next action, so anyone can resume')
    if a.action not in b.ACTIONS:
        raise b.MethodError(f'--action is one of {", ".join(b.ACTIONS)}')
    ref = b.need(a.ref, 'Pass --ref with the branch that carries the delivery, or the address deployed to')
    tickets = [board.find(m, ident) for ident in dict.fromkeys(a.tickets or [])]
    if not tickets:
        raise b.MethodError('Pass --tickets with what is delivered')
    for ticket in tickets:
        if ticket['type'] != 'deliver':
            raise b.MethodError(f'{board.label(ticket)} is not a deliver ticket.')
        if ticket['status'] in b.CLOSED:
            raise b.MethodError(f'{board.label(ticket)} is already {ticket["status"]}.')
    commit = b.resolve_commit(repo, a.commit)
    ids = [t['id'] for t in tickets]
    builders = builders_of(tickets)
    risk = max((t.get('risk', 'normal') for t in tickets), key=b.RISKS.index)
    beyond_branch = b.ACTIONS[a.action] >= 1
    problems = []

    # Rule 5: what is the PO's stays the PO's.
    level = p['autonomy']['level']
    if p['run']['state'] in {'paused', 'stopped'}:
        problems.append(f'Rule 5: the run is {p["run"]["state"]} ({p["run"].get("reason") or "no reason recorded"}). '
                        'Delivering again is the PO\'s call: run resume, or run start --po-said with their words.')
    if a.action not in allowed_actions(level):
        problems.append(f'Rule 5: {a.action} exceeds the autonomy level {level} (allowed: {", ".join(allowed_actions(level))}).')
    if vi.inbox_text(root):
        problems.append(f'Rule 5: {b.INBOX} holds PO feedback. Read it with inbox, act on it, then inbox done.')
    vision_issue = vi.problem(root, p)
    if vision_issue:
        problems.append('Rule 5: ' + vision_issue)
    for ticket in tickets:
        waiting = board.blockers(m, ticket)
        if waiting:
            problems.append(f'Rule 5: {board.label(ticket)} still waits for {", ".join(board.label(board.find(m, i)) for i in waiting)}.')

    # Rule 1: delivered means proven.
    try:
        result, reason = gate.passing(root, commit)
    except b.MethodError as exc:
        result, reason = None, str(exc)
    if reason:
        problems.append('Rule 1: ' + reason + '.')
    for ticket in tickets:
        if ticket['status'] != 'built':
            problems.append(f'Rule 1: {board.label(ticket)} is {ticket["status"]}, not built. Run ticket claim for whoever built it, then '
                            'ticket built --commit REF: that ties the ticket to its code and tells the judge from the builder.')
        elif not b.is_ancestor(repo, ticket['commit'], commit):
            problems.append(f'Rule 1: {commit[:12]} does not contain {ticket["commit"][:12]}, where {board.label(ticket)} was built: '
                            'its code is not in what you deliver.')

    # Rules 2 and 4: an independent review and an independent use, with their evidence.
    used = []
    if risk != 'low':
        for kind in b.VERDICT_KINDS:
            for ticket in tickets:
                verdict = latest_verdict(data, repo, kind, ticket['id'], commit)
                if not verdict:
                    problems.append(f'Rule 2: no {kind} verdict on the code of {commit[:12]} for {board.label(ticket)}. '
                                    f'An agent that did not build it judges, then verdict add --kind {kind}.')
                    continue
                if verdict not in used:
                    used.append(verdict)
                if verdict['result'] != 'pass':
                    problems.append(f'Rule 2: the latest {kind} verdict for {board.label(ticket)} is a fail ({verdict["report"]}).')
                if same_name(verdict['by']) in builders:
                    problems.append(f'Rule 2: {verdict["by"]} claimed one of these tickets and cannot hold the {kind} verdict.')
                if not (root / verdict['report']).is_file():
                    problems.append(f'Rule 4: the {kind} report {verdict["report"]} is missing. No evidence, no verdict.')
        uses = [v for v in used if v['kind'] == 'use']
        covers = {}
        for verdict in uses:
            covers.update(verdict.get('covers') or {})
        served = sorted({i for t in tickets for i in t.get('serves', [])})
        unjudged = [i for i in served if covers.get(i) in {None, 'failed', 'unseen'}]
        if uses and unjudged:
            problems.append(f'Rule 4: promises served but not observed as held or partial: {", ".join(unjudged)}.')
        sha = vi.current_sha(root)
        if any(v.get('vision_sha256') and v['vision_sha256'] != sha for v in uses):
            problems.append('Rule 4: Vision.md changed since the use verdict, so the target moved. Judge again against the current vision.')
        if risk == 'high' and {same_name(v['by']) for v in used if v['kind'] == 'review'} & {same_name(v['by']) for v in uses}:
            problems.append('Rule 2: at high risk the review and the use verdict come from two different agents.')
    else:
        # Low risk is delivered on the gate alone, but it erases nothing that was observed.
        uses, covers = [], {}
        for ticket in tickets:
            if ticket.get('serves'):
                problems.append(f'Rule 2: {board.label(ticket)} serves {", ".join(ticket["serves"])}, so it changes what a user observes: '
                                'it is not low risk. Declare its real risk.')
            for kind in b.VERDICT_KINDS:
                verdict = latest_verdict(data, repo, kind, ticket['id'], commit)
                if verdict and verdict['result'] != 'pass':
                    problems.append(f'Rule 2: a {kind} verdict on this code is a fail for {board.label(ticket)} ({verdict["report"]}). '
                                    'A low risk does not erase it.')

    # Rule 3: no test weakened to pass. Computed now, not read from the gate: the last delivery may have moved since it ran.
    last = gate.integrity_base(root)
    integrity = gate.integrity_since(repo, [last] if last else [t.get('base') for t in tickets], commit)
    if integrity.get('flags') and not (a.tests_reviewed or '').strip():
        signs = [f'{name}: {", ".join(integrity[name])}' for name in ('deleted_tests', 'skips_added', 'assertions_removed') if integrity.get(name)]
        problems.append('Rule 3: the gate shows signs on the tests (' + '; '.join(signs) + '). '
                        'Restore what should not have gone and explain the rest with --tests-reviewed "…".')

    # Beyond the working branch, the bar rises.
    if beyond_branch:
        held = [t for t in board.open_severe(m) if t['id'] not in ids]
        if held:
            problems.append('Rule 5: open critical or high defects hold anything beyond the working branch: '
                            + ', '.join(board.label(t) for t in held) + '.')
        untested = sorted({x for v in uses for x in v.get('missing_means') or []})
        if untested:
            problems.append(f'Rule 4: the use test did not go through {", ".join(untested)}, which this product requires. '
                            'Stay on the working branch, or test with those means.')
    if a.action == 'deploy-production':
        if not (a.rollback or '').strip():
            problems.append('Rule 5: production needs --rollback with how the way back was tested.')
        weak = [v['model'] for v in uses if v.get('tier') not in {'S', 'A'}]
        if weak:
            problems.append(f'Rule 2: a production delivery is not judged by a small or unknown model ({", ".join(weak)}).')
    tip, brought = None, []
    try:
        tip, brought = assert_integrated(root, a.action, ref, commit)
    except b.MethodError as exc:
        problems.append(f'Rule 1: {exc}.')

    if problems:
        raise b.MethodError('Not delivered. ' + ' '.join(f'[{n}] {text}' for n, text in enumerate(problems, 1)))

    # Record. Defects that reviews and use tests recorded since the previous delivery are counted with this one.
    n = max((d['n'] for d in data['deliveries']), default=0) + 1
    since = max((d.get('date') or '' for d in data['deliveries']), default='')
    late = {'review': [], 'use': []}
    for ticket in m['tickets']:
        if ticket.get('origin') in late and ticket.get('found_in') is None and (ticket.get('created') or '') >= since:
            ticket['found_in'] = n
            late[ticket['origin']].append(ticket['id'])
    found = [board.find(m, i) for i in late['review'] + late['use']]
    named = sorted({s for brief in data['briefs'] if brief['ticket'] in ids for s in brief.get('skills', [])})
    for ticket in tickets:
        ticket.update(status='resolved', closed=b.today(), delivery=n, commit=commit)
    delivery = {
        'n': n, 'date': b.today(), 'at': b.now(), 'commit': commit, 'tip': tip, 'merge_brought': len(brought), 'action': a.action,
        'ref': ref, 'tickets': ids, 'titles': [t['title'] for t in tickets], 'risk': risk, 'by': by, 'model': model,
        'builders': [{'by': t.get('claimed_by'), 'model': t.get('model')} for t in tickets],
        'verdicts': [{k: v.get(k) for k in ('kind', 'by', 'model', 'tier', 'result', 'report', 'missing_means', 'limits')} for v in used],
        'gate': f'evidence/gates/{commit[:12]}.json', 'integrity': {'flags': integrity.get('flags', 0), 'explained': (a.tests_reviewed or '').strip() or None},
        'covers': covers, 'vision_sha256': vi.current_sha(root), 'unverified': (a.unverified or '').strip() or None,
        'note': note, 'tokens': a.tokens, 'late': late, 'severe_found': sum(t.get('severity') in b.SEVERE for t in found),
        'skills_named': named, 'skills_opened': sorted(set(a.skills_opened or []))}
    data['deliveries'].append(delivery)
    closed = {t['id'] for t in m['tickets'] if t['status'] in b.CLOSED}
    data['pending'] = [v for v in data['pending'] if not set(v['tickets']) <= closed]
    data['briefs'] = [brief for brief in data['briefs'] if brief['ticket'] not in ids]
    if a.action.startswith('deploy-'):
        record_deployment(p, a.action[7:], commit, ref, by, a.rollback, 'level', delivery=n)
    p['run']['delivered'] = p['run'].get('delivered', 0) + 1
    budget_check(p)
    b.save_map(root, m)
    b.save_deliveries(root, data)
    lines = [f'Delivery {n} recorded: {", ".join(board.label(t) for t in tickets)} at {commit[:12]}, {a.action} on {ref}.']
    if risk == 'low':
        lines.append('Low risk: delivered on the gate alone, and shown as such to the PO.')
    if brought:
        lines.append(f'The merge also carries {len(brought)} file(s) of the main branch\'s own history: the merge commit {tip[:12]} '
                     'passed the gate, but that history was not judged again here.')
    if found:
        lines.append(f'{len(found)} defect(s) were recorded by reviews and use tests since the previous delivery: '
                     + ', '.join(board.label(t) for t in found)
                     + '. Give each the cheapest check that would have caught it earlier: a test, a lint rule, a replay in the gate.')
    if p['run']['state'] == 'stopped':
        lines.append('The budget of this run is reached: report to the PO; starting again is their call.')
    return delivery, '\n'.join(lines)


# ---------- deployments ----------

def verified_delivery(root, commit):
    """The newest delivery whose code this commit carries exactly: the commit judged, or the merge commit that was gated."""
    repo = b.code_root(root)
    for delivery in reversed(b.load_deliveries(root)['deliveries']):
        for verified in (delivery.get('commit'), delivery.get('tip')):
            known = verified and b.git(repo, 'rev-parse', '--verify', '--quiet', f'{verified}^{{commit}}', check=False)
            if known and b.is_ancestor(repo, verified, commit) and not b.ref_drift(repo, verified, commit):
                return delivery
    return None


def deployment_problem(root, p, target, commit):
    """Why the agents' own authority does not cover this deployment, or None."""
    level = p['autonomy']['level']
    action = f'deploy-{target}'
    if action not in allowed_actions(level):
        return f'{action} exceeds the autonomy level {level}'
    if vi.inbox_text(root):
        return f'{b.INBOX} has unread PO feedback'
    if p['run']['state'] == 'paused':
        return 'the run is paused'
    if b.code_drift(root, commit):
        return f'the working tree differs from {commit[:12]}, so what would be deployed is not what was verified'
    delivery = verified_delivery(root, commit)
    if not delivery:
        return f'{commit[:12]} does not carry exactly the code of a delivery'
    uses = [v for v in delivery.get('verdicts', []) if v['kind'] == 'use']
    untested = sorted({x for v in uses for x in v.get('missing_means') or []})
    if untested:
        return f'the use test of that delivery did not go through {", ".join(untested)}'
    if target == 'production' and any(v.get('tier') not in {'S', 'A'} for v in uses):
        return 'that delivery was judged by a small or unknown model'
    held = board.open_severe(b.load_map(root))
    if held:
        return 'unresolved critical or high defects: ' + ', '.join(board.label(t) for t in held)
    return None


def record_deployment(p, target, commit, ref, by, rollback, authority, quote=None, question=None, problem=None, delivery=None):
    if target == 'production' and not (rollback or '').strip():
        raise b.MethodError('Production needs --rollback with how the way back was tested')
    p.setdefault('deployments', {})[target] = {
        'commit': commit, 'ref': ref.strip(), 'date': b.today(), 'by': by.strip(), 'delivery': delivery, 'authority': authority,
        'quote': quote, 'question': question, 'rollback': (rollback or '').strip() or None, 'problem': problem}


def deploy_check(root, p, target, ref):
    commit = b.resolve_commit(b.code_root(root), ref)
    problem = deployment_problem(root, p, target, commit)
    if problem:
        raise b.MethodError(f'Do not deploy on the agents\' authority: {problem}. Ask the PO once; if they want it anyway, '
                            'record it with deploy record --po-said.')
    return f'{commit[:12]} may be deployed to {target} at the {p["autonomy"]["level"]} level.'


def deploy_record(root, p, a):
    commit = b.resolve_commit(b.code_root(root), a.commit)
    ref = b.need(a.ref, 'Pass --ref with the address or identifier observed')
    by = b.need(a.by, 'Pass --by')
    problem = deployment_problem(root, p, a.target, commit)
    delivery = verified_delivery(root, commit)
    number = delivery['n'] if delivery else None
    if a.po_said is not None:
        said = b.need(a.po_said, 'Pass --po-said with the PO\'s words')
        question = b.need(a.question, 'Pass --question with what the PO was asked')
        record_deployment(p, a.target, commit, ref, by, a.rollback, 'po', said, question, problem, number)
        return (f'{a.target} recorded on the PO\'s word for this deployment only; the autonomy level does not change.'
                + (f' Reported as unverified: {problem}.' if problem else ''))
    if problem:
        raise b.MethodError(f'{problem}. A PO green light for this deployment goes through --po-said and --question.')
    record_deployment(p, a.target, commit, ref, by, a.rollback, 'level', delivery=number)
    return f'{a.target} recorded: {commit[:12]}.'


# ---------- the run and its budget ----------

def readiness_problem(root, p):
    """A run needs a named project, the two moments that belong to the PO, and something to check with."""
    if p.get('template'):
        return 'Name the project first: init --name "…". It also creates Vision.md and Retours-PO.md.'
    if not p['autonomy'].get('chosen_by'):
        return 'Autonomy level not chosen: ask the PO (docs/reference.md); no answer means autonomy set branch.'
    if not p['required_means']:
        return 'Declare what a use test needs for this product: means set web-ui cli …'
    if not b.load_gates(root).get('checks'):
        return 'Declare the project\'s checks in gates.json.'
    return vi.problem(root, p)


def run_start(root, p, a):
    run = p['run']
    if run['state'] == 'running':
        raise b.MethodError('The run is already going. next says what can move.')
    if run['state'] == 'paused':
        raise b.MethodError('The run is paused, not over: run resume continues it with its budget; run stop ends it.')
    if run['state'] in {'stopped', 'done'} and not (a.po_said or '').strip():
        raise b.MethodError('Starting again after a stop is the PO\'s call: pass --po-said with their words.')
    problem = readiness_problem(root, p)
    if problem:
        raise b.MethodError(problem)
    if a.deliveries is not None and a.deliveries < 1:
        raise b.MethodError('--deliveries is a positive number')
    if a.until:
        try:
            if date.fromisoformat(a.until) < date.today():
                raise ValueError
        except ValueError:
            raise b.MethodError('--until is a date from today on, such as 2026-12-31') from None
    p['run'] = {'state': 'running', 'started_on': b.today(), 'deliveries': a.deliveries, 'until': a.until or None, 'delivered': 0,
                'reason': None, 'resume_on': None, 'po_said': (a.po_said or '').strip() or None}
    budget = ' and '.join(x for x in (f'{a.deliveries} deliveries' if a.deliveries else '', f'until {a.until}' if a.until else '') if x)
    return 'Run started' + (f', budget: {budget}.' if budget else ', with no budget set: it stops when the map is empty or the PO says so.')


def run_pause(p, reason, until):
    if p['run']['state'] != 'running':
        raise b.MethodError('Nothing is running.')
    p['run'].update(state='paused', reason=b.need(reason, 'Pass --reason'), resume_on=until or None)
    return 'Run paused' + (f' until {until}.' if until else '; it waits for the PO.')


def run_resume(p):
    if p['run']['state'] != 'paused':
        raise b.MethodError('The run is not paused.')
    p['run'].update(state='running', reason=None, resume_on=None)
    return 'Run resumed.'


def run_stop(p, reason):
    if p['run']['state'] not in {'running', 'paused'}:
        raise b.MethodError('Nothing is running.')
    p['run'].update(state='stopped', reason=b.need(reason, 'Pass --reason'), resume_on=None)
    return 'Run stopped. Starting again is the PO\'s call.'


def budget_check(p):
    """Stop the run when the PO's budget is spent."""
    run = p['run']
    if run['state'] != 'running':
        return False
    spent = run.get('deliveries') and run.get('delivered', 0) >= run['deliveries']
    late = run.get('until') and b.today() > run['until']
    if spent or late:
        run.update(state='stopped', reason='budget')
        return True
    return False
