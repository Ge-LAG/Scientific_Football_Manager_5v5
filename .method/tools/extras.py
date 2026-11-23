"""V8 helpers around the loop: bounded hand-overs, red-green proofs and harness entry files."""
from contextlib import contextmanager
from datetime import date
import json
import platform
import re
import tempfile
import time
from pathlib import Path

import durability as d
import loop as lp
from storage import atomic_write

BRIEF_ROLES = ('implementer', 'test-author', 'auditor', 'beta-tester', 'explorer')
CODE_ROLES = {'implementer', 'test-author', 'auditor'}
MARK_START, MARK_END = '<!-- METHOD:START -->', '<!-- METHOD:END -->'
BOUNDARIES = {
    'implementer': 'Change code and this lot\'s work record only. No backlog, loop, vision or po command except po ask. Commit on the lot branch; never push beyond the working branch. Stop at review.',
    'test-author': 'Write the acceptance tests of this lot from its criteria, before or apart from the implementation. Do not read the implementation diff. Commit tests only.',
    'auditor': 'You did not build this candidate. Judge code and tests against the criteria; fix what you find and say so. Run the gate yourself. No conclusion is handed to you.',
    'beta-tester': 'You did not build or audit this candidate. Do not read the source or the work records before observing a defect. Judge against Vision.md and the mandate only.',
    'explorer': 'You walk journeys and report facts with evidence. You do not judge, close lots or change code. Your report is a claim the judge replays.',
}
RETURN = ('Return, in this order: state (review, blocked or the verdict) · result observed · evidence (commit, checks and outcomes, files) · '
          'open items and questions filed with po ask · next action and role. Facts only; an unavailable check is written as unavailable.')


def brief(root, p, entries, read, work, role, model):
    """A bounded hand-over for one role on one lot: what a sub-agent or a fresh session needs, and nothing else."""
    if role not in BRIEF_ROLES:
        raise lp.LoopError(f'brief serves: {", ".join(BRIEF_ROLES)}. The orchestrator and the PO agent read next and their role card.')
    l = p['loop']
    lot = next((e for e in entries if e['id'] == work), None) if work else None
    if work and (not lot or lot['kind'] != 'work'):
        raise lp.LoopError(f'{work}: not a work record')
    if role in CODE_ROLES - {'auditor'} and not lot:
        raise lp.LoopError(f'A brief for the {role} names its lot: brief W-ID --role {role} --model MODEL')
    risk = (lot or {}).get('risk') or l.get('risk') or 'normal'
    if risk not in lp.RISKS:
        raise lp.LoopError(f'{work}: data-risk must be one of {", ".join(lp.RISKS)}')
    verdict = lp.assess_role(root, p, role, model, risk)
    level = p['autonomy']['level']
    head = [f'BRIEF · role {role} · lot {work or "whole candidate"} · risk {risk} · model {verdict["model"]} (tier {verdict["tier"]}, minimum {verdict["need"]})',
            f'Cycle {l["cycle"]} · step {l["step"]} · autonomy {level} · candidate {(l["candidate"] or "none yet")[:12]} · vision_frozen {l["vision_frozen"] or "not frozen"}',
            'Boundaries: ' + BOUNDARIES[role], RETURN]
    if verdict['warning']:
        head.append('Routing: ' + verdict['warning'])
    mandate = l.get('mandate')
    if mandate and role in {'beta-tester', 'explorer', 'auditor'}:
        head.append(f'Mandate of the cycle: {mandate["text"]} Targets: {", ".join(mandate["targets"]) or "none"}.')
    if role in {'beta-tester', 'explorer'}:
        head.append('Launch and test data: the Beta-test line of the project profile (read profile). Report in French from templates/betatest.html.')
        stale = lp.stale_promises(root, p)
        if stale:
            head.append('Also look at: ' + ', '.join(stale) + '.')
    parts = ['\n'.join(head), read(f'role-{role}')]
    if lp.tier_rank(verdict['tier']) >= lp.TIERS.index('B'):
        parts.append(read('guided'))
    if lot and role in CODE_ROLES:
        parts.append(read(work))
    return '\n\n'.join(parts)


# ---------- Red-green proof ----------

@contextmanager
def checkout(repo, commit):
    holder = Path(tempfile.mkdtemp(prefix='method-proof-'))
    tree = holder / 'checkout'
    lp.git(repo, 'worktree', 'add', '--detach', str(tree), commit)
    try:
        yield tree / lp.git(repo, 'rev-parse', '--show-prefix')
    finally:
        lp.git(repo, 'worktree', 'remove', '--force', str(tree), check=False)
        lp.remove_tree(holder)
        lp.git(repo, 'worktree', 'prune', check=False)


def run_side(repo, commit, overlay, tests, setup, step, logs):
    """Run the proving command on one commit; None when the checkout could not even be prepared."""
    with checkout(repo, commit) as work:
        if overlay and tests:
            lp.git(work, 'checkout', overlay, '--', *tests)
        for prepare in setup:
            if lp.run_step(prepare, work, logs)['exit_code']:
                return None
        return lp.run_step(step, work, logs)


def proof_run(root, p, a, lock):
    """Prove that a test catches a defect: it fails on the code before the fix and passes on the fix."""
    repo = d.code_root(root)
    if not lp.is_repo(repo):
        raise lp.LoopError('proof run needs a Git repository')
    by = lp.require_actor(a.by)
    red, green = lp.resolve_commit(repo, a.red), lp.resolve_commit(repo, a.green)
    if red == green or not lp.is_ancestor(repo, red, green):
        raise lp.LoopError('--red is the commit before the fix and --green the commit with it: red must be an ancestor of green')
    if not (a.cmd or '').strip():
        raise lp.LoopError('Pass --cmd with the exact test command, narrow enough to run only the proving tests')
    tests = [t for t in (a.tests or []) if t.strip()]
    for path in tests:
        if path.startswith(('-', '/')) or '..' in Path(path).parts:
            raise lp.LoopError(f'--tests takes repository-relative paths: {path}')
    backlog = lp.load_backlog(root)
    item = next((i for i in backlog['items'] if i['id'] == a.item), None) if a.item else None
    if a.item and not item:
        raise lp.LoopError(f'Unknown backlog item: {a.item}')
    setup = [] if a.no_setup else lp.load_gates(root).get('setup', [])
    folder = root / 'evidence' / 'proofs'
    name = f'{green[:12]}-{re.sub(r"[^A-Za-z0-9]+", "-", a.item or "proof").strip("-").lower()}'
    logs = folder / 'logs' / name
    sides = {}
    for label, commit, overlay in (('red', red, green), ('green', green, None)):
        side_logs = logs / label
        side_logs.mkdir(parents=True, exist_ok=True)
        step = {'name': f'proof-{label}', 'command': a.cmd, 'timeout_s': a.timeout}
        sides[label] = run_side(repo, commit, overlay, tests, setup, step, side_logs)
    if sides['red'] is None or sides['green'] is None or 124 in (sides['red']['exit_code'], sides['green']['exit_code']):
        result, reason = 'inconclusive', 'setup failed or the command timed out on one side; a failure for that reason proves nothing'
    elif sides['red']['exit_code'] == 0:
        result, reason = 'not-proved', 'the command passes on the code before the fix: this test does not catch the defect'
    elif sides['green']['exit_code'] != 0:
        result, reason = 'not-proved', 'the command still fails on the fix'
    else:
        result, reason = 'proved', 'fails before the fix, passes with it; read the red log to confirm it fails for the defect and not for another reason'
    outcome = {'schema_version': 1, 'result': result, 'reason': reason, 'red': red, 'green': green, 'command': a.cmd, 'tests_overlaid': tests,
               'item': a.item, 'by': by, 'date': date.today().isoformat(), 'platform': platform.platform(), 'sides': sides}
    target = folder / f'{name}.json'
    for attempt in range(60):
        try:
            with lock():
                lp.write_json(target, outcome)
                if item and result == 'proved':
                    fresh = lp.load_backlog(root)
                    next(i for i in fresh['items'] if i['id'] == a.item)['proof'] = f'evidence/proofs/{name}.json'
                    lp.write_json(root / 'backlog.json', fresh)
            return outcome
        except RuntimeError:
            if attempt == 59:
                raise
            time.sleep(1)


# ---------- Harnesses ----------

def harness_find(root, name):
    key = lp.model_key(name)
    data = lp.load_harnesses(root)
    found = next((h for h in data['harnesses'] if key in {lp.model_key(h['name']), *map(lp.model_key, h.get('aliases', []))}), None)
    if not found:
        raise lp.LoopError(f'Unknown harness: {name}. Known: {", ".join(h["name"] for h in data["harnesses"])}. '
                           'For another tool, read docs/harness.html and apply the common rules.')
    return found, data


def harness_list(root):
    data = lp.load_harnesses(root)
    lines = [f"Checked on {data.get('checked_on', '?')}. {data.get('caution', '')}"]
    lines += [f"{h['name']} | entry {h['entry_file']} | UI means: {', '.join(h.get('means', [])) or 'none built in'} | {h.get('fit', '')}" for h in data['harnesses']]
    return '\n'.join(lines)


def harness_entry(root, name, write):
    """The pointer a harness loads at session start. It points at the method; it never copies it."""
    found, data = harness_find(root, name)
    target = d.code_root(root) / found['entry_file']
    block = f"{MARK_START}\n{data['pointer'].strip()}\n{MARK_END}\n"
    if not write:
        return f'{found["entry_file"]}:\n{block}'
    if not target.resolve().is_relative_to(d.code_root(root).resolve()):
        raise lp.LoopError('Entry file outside the project')
    existing = target.read_text(encoding='utf-8-sig') if target.exists() else None
    if existing is not None and MARK_START in existing:
        return f'{found["entry_file"]} already points at the method; nothing changed.'
    target.parent.mkdir(parents=True, exist_ok=True)
    if existing is None:
        atomic_write(target, (found.get('entry_header') or '') + block)
        return f'Created {found["entry_file"]}.'
    atomic_write(target, existing.rstrip('\n') + '\n\n' + block)
    return f'Pointer appended to {found["entry_file"]}; the rest of the file is untouched.'


def harness_show(root, name):
    return json.dumps(harness_find(root, name)[0], ensure_ascii=False, indent=2)
