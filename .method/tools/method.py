"""METHOD V9 command line. Run `next` first; docs/reference.md lists every command."""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import base as b  # noqa: E402
import board  # noqa: E402
import delivery as dv  # noqa: E402
import gate  # noqa: E402
import migrate as mg  # noqa: E402
import status as st  # noqa: E402
import vision as vi  # noqa: E402
from storage import workspace_lock  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def card_options(parser):
    parser.add_argument('--why')
    parser.add_argument('--where')
    parser.add_argument('--how', nargs='+')
    parser.add_argument('--expect')
    parser.add_argument('--if-nothing', dest='if_nothing')
    parser.add_argument('--recommend')
    parser.add_argument('--minutes', type=int)
    parser.add_argument('--script')


def ticket_fields(parser):
    parser.add_argument('--detail')
    parser.add_argument('--criteria', nargs='+')
    parser.add_argument('--serves', nargs='*')
    parser.add_argument('--risk', choices=b.RISKS)
    parser.add_argument('--kind', choices=b.KINDS)
    parser.add_argument('--severity', choices=b.SEVERITIES)
    parser.add_argument('--blocked-by', dest='blocked_by', nargs='+')
    parser.add_argument('--origin')
    parser.add_argument('--for', dest='for_', choices=('po', 'agent'))
    card_options(parser)


def build_parser():
    parser = argparse.ArgumentParser(prog='method.py', description='METHOD V9. Run next first; docs/reference.md lists every command.')
    sub = parser.add_subparsers(dest='command', required=True)

    x = sub.add_parser('next')
    x.add_argument('--json', action='store_true')
    sub.add_parser('status')
    sub.add_parser('validate')
    sub.add_parser('map')
    x = sub.add_parser('init')
    x.add_argument('--name', required=True)
    x.add_argument('--po')

    x = sub.add_parser('checkpoint')
    x.add_argument('action', nargs='?', choices=('set',))
    x.add_argument('--by')
    x.add_argument('--state')
    x.add_argument('--next')
    x.add_argument('--how')
    x.add_argument('--tool')
    x.add_argument('--blocker')
    x.add_argument('--journal')
    x.add_argument('--project')

    x = sub.add_parser('harness').add_subparsers(dest='action', required=True)
    x.add_parser('list')
    x.add_parser('show').add_argument('name')
    y = x.add_parser('entry')
    y.add_argument('name')
    y.add_argument('--write', action='store_true')

    x = sub.add_parser('autonomy').add_subparsers(dest='action', required=True)
    x.add_parser('show')
    y = x.add_parser('set')
    y.add_argument('level', choices=b.LEVELS)
    y.add_argument('--by', default='')
    y.add_argument('--quote', default='')
    y.add_argument('--question', default='')
    y.add_argument('--risk-acknowledged', dest='risk', action='store_true')

    x = sub.add_parser('vision').add_subparsers(dest='action', required=True)
    for name in ('init', 'check', 'depth', 'map'):
        x.add_parser(name)
    y = x.add_parser('accept')
    y.add_argument('--by', required=True)
    y.add_argument('--quote', required=True)
    y = x.add_parser('record')
    y.add_argument('--source', required=True)
    y.add_argument('--note', required=True)

    x = sub.add_parser('means').add_subparsers(dest='action', required=True)
    x.add_parser('set').add_argument('means', nargs='+')

    x = sub.add_parser('models').add_subparsers(dest='action', required=True)
    x.add_parser('list')
    y = x.add_parser('set')
    y.add_argument('name')
    y.add_argument('--tier', required=True)
    y.add_argument('--source', required=True)
    y.add_argument('--family')
    y.add_argument('--note')
    y.add_argument('--price')

    x = sub.add_parser('ticket').add_subparsers(dest='action', required=True)
    y = x.add_parser('add')
    y.add_argument('--type', required=True, choices=b.TYPES)
    y.add_argument('--title', required=True)
    ticket_fields(y)
    y = x.add_parser('update')
    y.add_argument('ticket')
    y.add_argument('--title')
    y.add_argument('--unblock', nargs='+')
    ticket_fields(y)
    y = x.add_parser('list')
    y.add_argument('--status', choices=(*b.STATES, 'all'))
    y.add_argument('--type', choices=b.TYPES)
    y.add_argument('--for', dest='for_', choices=('po', 'agent'))
    y.add_argument('--grep')
    y.add_argument('--limit', type=int)
    x.add_parser('show').add_argument('ticket')
    y = x.add_parser('claim')
    y.add_argument('ticket')
    y.add_argument('--by', required=True)
    y.add_argument('--model')
    y.add_argument('--branch')
    y = x.add_parser('built')
    y.add_argument('ticket')
    y.add_argument('--by', required=True)
    y.add_argument('--commit', required=True)
    y = x.add_parser('release')
    y.add_argument('ticket')
    y.add_argument('--by', required=True)
    y.add_argument('--reason')
    y = x.add_parser('resolve')
    y.add_argument('ticket')
    y.add_argument('--by', required=True)
    y.add_argument('--answer', required=True)
    y = x.add_parser('drop')
    y.add_argument('ticket')
    y.add_argument('--by', required=True)
    y.add_argument('--reason', required=True)
    y.add_argument('--out-of-scope', dest='out_of_scope', action='store_true')
    y.add_argument('--po-said', dest='po_said')

    x = sub.add_parser('fog').add_subparsers(dest='action', required=True)
    x.add_parser('add').add_argument('text')
    y = x.add_parser('clear')
    y.add_argument('number', type=int)
    y.add_argument('--ticket')
    x = sub.add_parser('scope').add_subparsers(dest='action', required=True)
    y = x.add_parser('out')
    y.add_argument('text')
    y.add_argument('--reason', required=True)

    x = sub.add_parser('decide')
    x.add_argument('ticket', help='a decide ticket, or "new" with --title')
    x.add_argument('--title')
    x.add_argument('--by', required=True)
    x.add_argument('--model', required=True)
    x.add_argument('--class', dest='kind', required=True, choices=b.DECISION_CLASSES)
    x.add_argument('--choice', required=True)
    x.add_argument('--why', required=True)
    x.add_argument('--basis', required=True)
    x = sub.add_parser('escalate')
    x.add_argument('ticket')
    x.add_argument('--by', required=True)
    card_options(x)
    x = sub.add_parser('po').add_subparsers(dest='action', required=True)
    for name in ('answer', 'overrule', 'confirm'):
        y = x.add_parser(name)
        y.add_argument('ticket')
        y.add_argument('--quote', required=True)
    x = sub.add_parser('inbox')
    x.add_argument('action', nargs='?', choices=('done',))
    x.add_argument('--by')

    x = sub.add_parser('gate').add_subparsers(dest='action', required=True)
    y = x.add_parser('run')
    y.add_argument('--commit', required=True)
    y.add_argument('--by', required=True)
    y.add_argument('--force', action='store_true')
    x.add_parser('show').add_argument('--commit', required=True)
    x = sub.add_parser('proof').add_subparsers(dest='action', required=True)
    y = x.add_parser('run')
    y.add_argument('--red', required=True)
    y.add_argument('--green', required=True)
    y.add_argument('--cmd', required=True)
    y.add_argument('--by', required=True)
    y.add_argument('--tests', nargs='*')
    y.add_argument('--ticket')
    y.add_argument('--no-setup', dest='no_setup', action='store_true')
    y.add_argument('--timeout', type=int, default=1800)

    x = sub.add_parser('verdict').add_subparsers(dest='action', required=True)
    y = x.add_parser('add')
    y.add_argument('--kind', required=True, choices=b.VERDICT_KINDS)
    y.add_argument('--commit', required=True)
    y.add_argument('--by', required=True)
    y.add_argument('--model', required=True)
    y.add_argument('--result', required=True, choices=('pass', 'fail'))
    y.add_argument('--report', required=True)
    y.add_argument('--tickets', nargs='+', required=True)
    y.add_argument('--covers')
    y.add_argument('--means', nargs='*')
    y.add_argument('--limits')

    x = sub.add_parser('deliver')
    x.add_argument('--tickets', nargs='+', required=True)
    x.add_argument('--commit', required=True)
    x.add_argument('--action', required=True, choices=tuple(b.ACTIONS))
    x.add_argument('--ref', required=True)
    x.add_argument('--by', required=True)
    x.add_argument('--model', required=True)
    x.add_argument('--note', required=True)
    x.add_argument('--next', required=True)
    x.add_argument('--tests-reviewed', dest='tests_reviewed')
    x.add_argument('--unverified')
    x.add_argument('--rollback')
    x.add_argument('--tokens', type=int)
    x.add_argument('--skills-opened', dest='skills_opened', nargs='*')
    x.add_argument('--tool')

    x = sub.add_parser('deploy').add_subparsers(dest='action', required=True)
    y = x.add_parser('check')
    y.add_argument('--target', required=True, choices=b.DEPLOY_TARGETS)
    y.add_argument('--commit', required=True)
    y = x.add_parser('record')
    y.add_argument('--target', required=True, choices=b.DEPLOY_TARGETS)
    y.add_argument('--commit', required=True)
    y.add_argument('--ref', required=True)
    y.add_argument('--by', required=True)
    y.add_argument('--rollback')
    y.add_argument('--question')
    y.add_argument('--po-said', dest='po_said')

    x = sub.add_parser('brief')
    x.add_argument('ticket')
    x.add_argument('--role', required=True, choices=b.ROLES)
    x.add_argument('--model', required=True)
    x.add_argument('--skills', nargs='*')

    x = sub.add_parser('run').add_subparsers(dest='action', required=True)
    y = x.add_parser('start')
    y.add_argument('--deliveries', type=int)
    y.add_argument('--until')
    y.add_argument('--po-said', dest='po_said')
    y = x.add_parser('pause')
    y.add_argument('--reason', required=True)
    y.add_argument('--until')
    x.add_parser('resume')
    x.add_parser('stop').add_argument('--reason', required=True)

    x = sub.add_parser('migrate')
    x.add_argument('project_dir')
    x.add_argument('--apply', action='store_true')
    return parser


def dump(data):
    print(json.dumps(data, ensure_ascii=False, indent=2))


def dispatch(root, args):
    command, action = args.command, getattr(args, 'action', None)
    if command == 'migrate':
        print(mg.migrate(root, args.project_dir, args.apply))
        return 0
    if command == 'gate':
        repo = b.code_root(root)
        commit = b.resolve_commit(repo, args.commit)
        if action == 'show':
            result = b.read_json(gate.gate_file(root, commit), None)
            if result is None:
                raise b.MethodError(f'No gate recorded for {commit[:12]}')
        else:
            result = gate.run(root, commit, args.by, args.force, lambda: workspace_lock(root))
        dump(result)
        if result['result'] != 'pass':
            print(gate.failures(root, result), file=sys.stderr)
            print(f'Full logs: {gate.gate_file(root, commit).parent / "logs" / commit[:12]}', file=sys.stderr)
        return 0 if result['result'] == 'pass' else 1
    if command == 'proof':
        outcome = gate.proof_run(root, args, lambda: workspace_lock(root))
        dump(outcome)
        return 0 if outcome['result'] == 'proved' else 1

    p = b.load_project(root)
    changed = True  # most commands move state: save the project and refresh the PO's page
    out = None

    if command == 'next':
        before = json.dumps(p['run'], sort_keys=True)
        info = st.next_info(root, p)
        changed = json.dumps(p['run'], sort_keys=True) != before
        out = json.dumps(info, ensure_ascii=False, indent=2) if args.json else st.next_text(info)
    elif command == 'status':
        out = st.status_summary(root, p)
        st.write_status(root, p)
        changed = False
    elif command == 'validate':
        problems = st.validate(root, p)
        print('\n'.join(problems) if problems else 'State is sound.')
        return 1 if problems else 0
    elif command == 'map':
        out, changed = board.map_text(root), False
    elif command == 'init':
        out = st.init(root, p, args.name, args.po)
    elif command == 'checkpoint':
        if action == 'set':
            out = st.checkpoint_set(p, args.journal, args.project)
        else:
            out = st.checkpoint(root, p, args.by, args.state, args.next, args.how, args.tool, args.blocker)
    elif command == 'harness':
        changed = False
        out = (st.harness_list(root) if action == 'list' else st.harness_show(root, args.name) if action == 'show'
               else st.harness_entry(root, args.name, args.write))
    elif command == 'autonomy':
        if action == 'show':
            level = p['autonomy']['level']
            out, changed = json.dumps({**p['autonomy'], 'allowed': dv.allowed_actions(level)}, ensure_ascii=False, indent=2), False
        else:
            out = dv.autonomy_set(p, args.level, args.by, args.quote, args.risk, args.question)
    elif command == 'vision':
        if action == 'init':
            created = vi.init(root)
            out = ('Created: ' + ', '.join(created) + '. Build Vision.md with the PO, then vision accept.') if created else 'Vision.md and Retours-PO.md already exist.'
        elif action == 'check':
            problem = vi.problem(root, p)
            print(problem or 'Vision accepted and every change recorded.')
            return 1 if problem else 0
        elif action == 'depth':
            out, changed = json.dumps(vi.depth(root), ensure_ascii=False, indent=2), False
        elif action == 'map':
            out, changed = json.dumps(vi.promise_map(root), ensure_ascii=False, indent=2), False
        elif action == 'accept':
            out = vi.accept(root, p, args.by, args.quote)
        else:
            out = vi.record(root, p, args.source, args.note)
    elif command == 'means':
        out = dv.means_set(p, args.means)
    elif command == 'models':
        out = st.models_list(root) if action == 'list' else st.models_set(root, args)
        changed = False
    elif command == 'ticket':
        if action in {'list', 'show'}:
            out, changed = (board.listing(root, args) if action == 'list' else board.show(root, args.ticket)), False
        else:
            out = getattr(board, action)(root, args)
    elif command == 'fog':
        out = board.fog_add(root, args.text) if action == 'add' else board.fog_clear(root, args.number, args.ticket)
    elif command == 'scope':
        out = board.scope_out(root, args.text, args.reason)
    elif command == 'decide':
        out = board.decide(root, args)
    elif command == 'escalate':
        out = board.escalate(root, args)
    elif command == 'po':
        out = board.po_answer(root, args) if action == 'answer' else board.po_ruling(root, args, action)
    elif command == 'inbox':
        if action == 'done':
            out = vi.inbox_done(root, p, args.by)
        else:
            out, changed = vi.inbox_text(root) or f'{b.INBOX} holds no feedback.', False
    elif command == 'verdict':
        out = dv.verdict_add(root, p, args)
    elif command == 'deliver':
        delivery, out = dv.deliver(root, p, args)
        how = f'cd "{b.code_root(root)}" ; python .method/tools/method.py next'
        note = st.checkpoint(root, p, args.by, f'Livraison {delivery["n"]} : {args.note}', args.next, how, args.tool)
        out += '\n' + note
    elif command == 'deploy':
        if action == 'check':
            out, changed = dv.deploy_check(root, p, args.target, args.commit), False
        else:
            out = dv.deploy_record(root, p, args)
    elif command == 'brief':
        out = st.brief(root, p, args)
        changed = False
    elif command == 'run':
        out = (dv.run_start(root, p, args) if action == 'start' else dv.run_pause(p, args.reason, args.until) if action == 'pause'
               else dv.run_resume(p) if action == 'resume' else dv.run_stop(p, args.reason))
    if changed:
        b.save_project(root, p)
        st.write_status(root, p)
    if out:
        print(out)
    return 0


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding='utf-8', errors='replace')
        except (AttributeError, ValueError):
            pass
    pre = argparse.ArgumentParser(add_help=False)
    pre.add_argument('--root', type=Path, default=ROOT)
    opts, rest = pre.parse_known_args(argv)
    args = build_parser().parse_args(rest)
    root = opts.root.resolve()
    try:
        # A gate, a proof or a migration can run for a long time; they take the lock only to write.
        if args.command in {'gate', 'proof', 'migrate'}:
            return dispatch(root, args)
        with workspace_lock(root):
            return dispatch(root, args)
    except (OSError, RuntimeError, ValueError) as exc:
        print(f'ERROR: {exc}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
