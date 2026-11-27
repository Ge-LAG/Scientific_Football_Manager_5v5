"""The local gate and the red-green proof: declared checks on a clean copy of one exact commit."""
from contextlib import contextmanager
import hashlib
import json
import os
import platform
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import base as b
import vision as vi

TEST_PATH = re.compile(r'(^|/)(tests?|__tests__|specs?|e2e|journeys)/|(^|/)test_[^/]+\.py$|[._-](test|spec)\.[A-Za-z]+$'
                       r'|_test\.(py|go|rs|rb|php)$|Tests?\.(java|kt|cs|swift)$')
SKIP_MARK = re.compile(r'\.skip\(|\b(?:xit|xdescribe|xtest)\(|\.only\(|\.todo\(|pytest\.mark\.(?:skip|xfail)|unittest\.skip|pytest\.skip\('
                       r'|@Ignore\b|@Disabled\b|\bt\.Skip\(|#\[ignore\]')
ASSERTION = re.compile(r'\bassert|\bexpect\(|\.should\b|\bverify\(|\bEXPECT_|\bASSERT_')


def remove_tree(path):
    """Remove a checkout, including read-only files and package-store paths too long for Windows."""
    def force(function, target, _):
        try:
            os.chmod(target, stat.S_IWRITE)
            function(target)
        except OSError:
            pass
    target = str(Path(path).resolve())
    if os.name == 'nt' and not target.startswith('\\\\?\\'):
        target = '\\\\?\\' + target
    handler = 'onexc' if sys.version_info >= (3, 12) else 'onerror'
    try:
        shutil.rmtree(target, **{handler: force})
    except OSError:
        pass


def stop_tree(process):
    if os.name == 'nt':
        subprocess.run(['taskkill', '/T', '/F', '/PID', str(process.pid)], capture_output=True)
    else:
        os.killpg(process.pid, signal.SIGKILL)
    process.wait()


def log_name(name):
    return re.sub(r'[^\w.-]+', '-', name) + '.log'


def run_step(step, work, logs):
    name, command = step['name'], step['command']
    cwd = (work / step.get('cwd', '.')).resolve()
    if not cwd.is_relative_to(work.resolve()) or not cwd.is_dir():
        raise b.MethodError(f'gates.json: {name} has an invalid cwd')
    log = logs / log_name(name)
    began = time.monotonic()
    env = dict(os.environ, CI='true', METHOD_GATE='1')
    with log.open('wb') as stream:
        process = subprocess.Popen(command, shell=True, cwd=cwd, stdout=stream, stderr=subprocess.STDOUT, env=env,
                                   stdin=subprocess.DEVNULL, start_new_session=os.name != 'nt')
        try:
            code = process.wait(timeout=int(step.get('timeout_s', 3600)))
        except subprocess.TimeoutExpired:
            stop_tree(process)
            code = 124
    return {'name': name, 'command': command, 'exit_code': code, 'duration_s': round(time.monotonic() - began, 1),
            'log_sha256': hashlib.sha256(log.read_bytes()).hexdigest(), 'log_bytes': log.stat().st_size}


def gate_file(root, commit):
    return root / 'evidence' / 'gates' / f'{commit[:12]}.json'


def checked_gates(root):
    gates = b.load_gates(root)
    if not gates.get('checks'):
        raise b.MethodError('gates.json declares no check: declare the project\'s checks first (docs/reference.md)')
    if gates.get('checkout', 'clean') not in {'clean', 'in-place'}:
        raise b.MethodError('gates.json: checkout must be clean or in-place')
    for step in [*gates.get('setup', []), *gates['checks']]:
        if not isinstance(step, dict) or not step.get('name') or not step.get('command'):
            raise b.MethodError('gates.json: every step is an object with a name and a command')
        if step.get('kind') and step['kind'] not in b.CHECK_KINDS:
            raise b.MethodError(f'gates.json: {step["name"]} has an unknown kind; kinds: {", ".join(b.CHECK_KINDS)}')
        if not all(isinstance(i, str) and vi.ID_TOKEN.fullmatch(i) for i in step.get('covers', [])):
            raise b.MethodError(f'gates.json: {step["name"]}: covers lists vision ids such as P1')
    return gates


def gone_calls(gates):
    """Steps of a gates.json that call this tool with a command or an option only an older method had: such a step can only fail."""
    if not isinstance(gates, dict):
        return []
    steps = [*(gates.get('setup') or []), *(gates.get('checks') or [])]
    return [(str(step.get('name') or '?'), call) for step in steps if isinstance(step, dict)
            for call in b.gone_calls(str(step.get('command') or ''))]


def gone_calls_text(calls):
    return ('gates.json: ' + '; '.join(f'{name} calls method.py {call}' for name, call in calls)
            + '. METHOD V9 no longer has that, so the gate can only fail: fix or remove each call (docs/migration.md, What is gone).')


def gates_digest(gates):
    return hashlib.sha256(json.dumps(gates, sort_keys=True).encode()).hexdigest()


def estimate(root):
    """Seconds the latest passing gate took, so an agent sets its timeout and waits for the end."""
    latest = None
    for path in (root / 'evidence' / 'gates').glob('*.json'):
        run = b.read_json(path, None)
        if isinstance(run, dict) and run.get('result') == 'pass' and (not latest or path.stat().st_mtime > latest[0]):
            latest = (path.stat().st_mtime, sum(step.get('duration_s', 0) for step in run.get('steps', [])))
    return latest[1] if latest else None


def failures(root, result, lines=25, chars=2000):
    """Each failing step with the end of its log: what to fix, without opening the logs. Printed, never stored."""
    logs = gate_file(root, result['commit']).parent / 'logs' / result['commit'][:12]
    out = []
    for step in result.get('steps', []):
        if not step['exit_code']:
            continue
        why = 'timed out' if step['exit_code'] == 124 else f'exit {step["exit_code"]}'
        out.append(f'FAILED {step["name"]} ({why}, {step["duration_s"]} s): {step["command"]}')
        try:
            tail = '\n'.join((logs / log_name(step['name'])).read_text(encoding='utf-8', errors='replace').splitlines()[-lines:])[-chars:]
        except OSError:
            tail = ''
        out.extend('  | ' + line for line in tail.splitlines())
    ran = {step['name'] for step in result.get('steps', [])}
    skipped = [step['name'] for step in b.load_gates(root).get('checks', []) if step.get('name') not in ran]
    if out and skipped:
        out.append(f'Not run after the failing setup: {", ".join(skipped)}')
    return '\n'.join(out)


def integrity_base(root):
    """The last delivered commit: what the tests looked like when work was last accepted."""
    return next((d['commit'] for d in reversed(b.load_deliveries(root)['deliveries']) if d.get('commit')), None)


def test_integrity(repo, base, commit):
    """Deterministic signs that tests were weakened between two commits. Signs, not verdicts."""
    def mine(path):
        return not path.startswith('.method/') and TEST_PATH.search(path)
    # Without this, Git quotes a path with an accent and its changes would go unseen.
    plain = ('-c', 'core.quotePath=false')
    status = b.git(repo, *plain, 'diff', '--name-status', '--no-renames', '--relative', base, commit, '--')
    deleted = sorted(line.split('\t', 1)[1] for line in status.splitlines() if line.startswith('D\t') and mine(line.split('\t', 1)[1]))
    skips, delta, current = set(), {}, None
    for line in b.git(repo, *plain, 'diff', '-U0', '--no-renames', '--relative', base, commit, '--').splitlines():
        if line.startswith('+++ '):
            current = line[6:] if line.startswith('+++ b/') and mine(line[6:]) else None
        elif line.startswith('--- ') or not current:
            continue
        elif line[:1] in '+-':
            if line[0] == '+' and SKIP_MARK.search(line):
                skips.add(current)
            if ASSERTION.search(line):
                delta[current] = delta.get(current, 0) + (1 if line[0] == '+' else -1)
    fewer = sorted(path for path, count in delta.items() if count < 0)
    return {'base': base, 'deleted_tests': deleted, 'skips_added': sorted(skips), 'assertions_removed': fewer,
            'flags': len(deleted) + len(skips) + len(fewer)}


def integrity_since(repo, bases, commit):
    """Signs on the tests between where the work started and a commit.

    Each base is a candidate start: the last delivery, or where a ticket was claimed. When the work ran in parallel on
    another branch, the start is where that branch left the base. The oldest start wins, so nothing is missed."""
    starts = []
    for base in bases:
        if not base or not b.git(repo, 'rev-parse', '--verify', '--quiet', f'{base}^{{commit}}', check=False):
            continue
        start = base if b.is_ancestor(repo, base, commit) else b.git(repo, 'merge-base', base, commit, check=False)
        if start and start != commit:
            starts.append(start)
    if not starts:
        return {'base': None, 'flags': 0}
    oldest = max(dict.fromkeys(starts), key=lambda start: int(b.git(repo, 'rev-list', '--count', f'{start}..{commit}') or 0))
    return test_integrity(repo, oldest, commit)


def locked_write(lock, action):
    """Another command may hold the lock briefly; a finished run must not lose its result."""
    for attempt in range(60):
        try:
            with lock():
                return action()
        except RuntimeError:
            if attempt == 59:
                raise
            time.sleep(1)


def run(root, ref, by, force, lock):
    """Run the declared checks on a clean checkout. Long-running, so it holds no lock until it writes."""
    repo = b.code_root(root)
    if not b.is_repo(repo):
        raise b.MethodError('gate run needs a Git repository')
    b.need(by, 'Name the agent running the gate with --by')
    gates = checked_gates(root)
    mode = gates.get('checkout', 'clean')
    commit = b.resolve_commit(repo, ref)
    config = gates_digest(gates)
    target = gate_file(root, commit)
    earlier = b.read_json(target, None)
    if earlier and not force and earlier['result'] == 'pass' and earlier['config_sha256'] == config:
        return dict(earlier, reused=True)
    logs = target.parent / 'logs' / commit[:12]
    logs.mkdir(parents=True, exist_ok=True)
    expected = estimate(root)
    if expected:
        print(f'Gate on {commit[:12]}: the last passing run took about {max(1, round(expected / 60))} min. '
              'Run it in the background and wait for it to end; an interrupted gate proves nothing.', file=sys.stderr)
    holder, results, leftover = None, [], None
    try:
        if mode == 'clean':
            holder = Path(tempfile.mkdtemp(prefix='method-gate-'))
            checkout = holder / 'checkout'
            b.git(repo, 'worktree', 'add', '--detach', str(checkout), commit)
            work = checkout / b.git(repo, 'rev-parse', '--show-prefix')
        else:
            if b.git(repo, 'rev-parse', 'HEAD') != commit:
                raise b.MethodError('An in-place gate only runs on the current HEAD')
            moved = b.code_drift(root, commit)
            if moved:
                raise b.MethodError(f'An in-place gate needs an unmodified tree; changed: {", ".join(moved[:5])}')
            work = repo
        # A run that crashes must not leave an earlier pass standing.
        target.unlink(missing_ok=True)
        for step in gates.get('setup', []):
            results.append(run_step(step, work, logs))
            if results[-1]['exit_code']:
                break
        else:
            results.extend(run_step(step, work, logs) for step in gates['checks'])
    finally:
        if holder:
            b.git(repo, 'worktree', 'remove', '--force', str(checkout), check=False)
            remove_tree(holder)
            b.git(repo, 'worktree', 'prune', check=False)
            leftover = str(holder) if holder.exists() else None
    # What the reviewer reads. deliver computes the signs again, against the last delivery as it stands then.
    integrity = integrity_since(repo, [integrity_base(root)], commit)
    outcome = {'schema_version': 2, 'commit': commit, 'date': b.today(), 'by': by.strip(), 'checkout': mode,
               'platform': platform.platform(), 'config_sha256': config,
               'result': 'pass' if all(r['exit_code'] == 0 for r in results) else 'fail', 'steps': results, 'integrity': integrity}
    if leftover:
        outcome['cleanup_warning'] = f'Could not remove the checkout, a process may hold it open: {leftover}'
    locked_write(lock, lambda: b.write_json(target, outcome))
    return outcome


def passing(root, commit):
    """The gate result for a commit when it passes under the current gates.json, else the reason it does not count."""
    gates = checked_gates(root)
    result = b.read_json(gate_file(root, commit), None)
    if result is None:
        return None, f'no gate was run on {commit[:12]}: gate run --commit {commit[:12]} --by NAME'
    if result['result'] != 'pass':
        return None, f'the gate failed on {commit[:12]}: gate show --commit {commit[:12]}'
    if result['config_sha256'] != gates_digest(gates):
        return None, f'gates.json changed since the gate ran on {commit[:12]}: run it again'
    return result, None


# ---------- red-green proof ----------

@contextmanager
def checkout_of(repo, commit):
    holder = Path(tempfile.mkdtemp(prefix='method-proof-'))
    tree = holder / 'checkout'
    b.git(repo, 'worktree', 'add', '--detach', str(tree), commit)
    try:
        yield tree / b.git(repo, 'rev-parse', '--show-prefix')
    finally:
        b.git(repo, 'worktree', 'remove', '--force', str(tree), check=False)
        remove_tree(holder)
        b.git(repo, 'worktree', 'prune', check=False)


def run_side(repo, commit, overlay, tests, setup, step, logs):
    """Run the proving command on one commit; None when the checkout could not even be prepared."""
    with checkout_of(repo, commit) as work:
        if overlay and tests:
            b.git(work, 'checkout', overlay, '--', *tests)
        for prepare in setup:
            if run_step(prepare, work, logs)['exit_code']:
                return None
        return run_step(step, work, logs)


def proof_run(root, a, lock):
    """Prove that a test catches a defect: it fails on the code before the fix and passes on the fix."""
    repo = b.code_root(root)
    if not b.is_repo(repo):
        raise b.MethodError('proof run needs a Git repository')
    by = b.need(a.by, 'Name the agent running the proof with --by')
    red, green = b.resolve_commit(repo, a.red), b.resolve_commit(repo, a.green)
    if red == green or not b.is_ancestor(repo, red, green):
        raise b.MethodError('--red is the commit before the fix and --green the commit with it: red must be an ancestor of green')
    b.need(a.cmd, 'Pass --cmd with the exact test command, narrow enough to run only the proving tests')
    tests = [t for t in (a.tests or []) if t.strip()]
    for path in tests:
        if path.startswith(('-', '/')) or '..' in Path(path).parts:
            raise b.MethodError(f'--tests takes repository-relative paths: {path}')
    if a.ticket and not any(t['id'] == a.ticket for t in b.load_map(root)['tickets']):
        raise b.MethodError(f'Unknown ticket: {a.ticket}')
    setup = [] if a.no_setup else b.load_gates(root).get('setup', [])
    folder = root / 'evidence' / 'proofs'
    name = f'{green[:12]}-{re.sub(r"[^A-Za-z0-9]+", "-", a.ticket or "proof").strip("-").lower()}'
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
               'ticket': a.ticket, 'by': by, 'date': b.today(), 'platform': platform.platform(), 'sides': sides}
    target = folder / f'{name}.json'

    def write():
        b.write_json(target, outcome)
        if a.ticket and result == 'proved':
            m = b.load_map(root)
            next(t for t in m['tickets'] if t['id'] == a.ticket)['proof'] = f'evidence/proofs/{name}.json'
            b.save_map(root, m)
    locked_write(lock, write)
    return outcome
