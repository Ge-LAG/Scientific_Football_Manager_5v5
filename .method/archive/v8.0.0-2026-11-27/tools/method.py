#!/usr/bin/env python3
"""METHOD V8: offline retrieval, deterministic views and the autonomous loop; Python 3.10+, stdlib only."""
from __future__ import annotations
import argparse
from datetime import date
import os
from types import SimpleNamespace
import hashlib
import html
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
import time
import unicodedata
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
import durability as d
import loop as lp
import extras
from storage import workspace_lock, atomic_write
VERSION = '8.0.0'
SCHEMA = 3
AUTO_PREFIX = {'work': 'W', 'audit': 'AU', 'betatest': 'BT', 'acceptance': 'UAT', 'authorization': 'AUTH',
               'constraint': 'C', 'decision': 'D', 'incident': 'INC', 'release': 'REL'}
VOID = set('area base br col embed hr img input link meta param source track wbr'.split())
BLOCK = set('article section h1 h2 h3 h4 p li ul ol dl dt dd pre table tr div blockquote'.split())
STATES = {'draft', 'ready', 'active', 'blocked', 'review', 'accepted', 'released', 'archived'}

class MethodError(Exception):
    pass

def digest(data):
    return hashlib.sha256(data).hexdigest()

def same_source(raw, stored):
    """Compare content, tolerating the line endings a Git checkout may apply."""
    plain = raw.replace(b'\r\n', b'\n')
    return stored in {digest(raw), digest(plain), digest(plain.replace(b'\n', b'\r\n'))}

def encode(data):
    return json.dumps(data, ensure_ascii=False, indent=2) + '\n'

def safe_path(root, relative):
    path = (root / relative).resolve()
    if not path.is_relative_to(root.resolve()):
        raise MethodError(f'Path outside method root: {relative}')
    return path

class Page(HTMLParser):
    """Parse balanced semantic HTML; keep article text and link destinations."""
    def __init__(self, raw, label):
        super().__init__(convert_charrefs=True)
        self.label, self.stack, self.ids, self.links = label, [], set(), []
        self.meta, self.parts, self.active, self.pre, self.hidden = None, [], False, 0, 0
        self.criteria, self.evidence, self.capture = [], [], []
        self.feed(raw.replace('\r\n', '\n'))
        self.close()
        if self.stack:
            raise MethodError(f'{label}: unclosed {self.stack[-1]}')
        self.text = re.sub(r'\n[ \t]*\n(?:[ \t]*\n)+', '\n\n', ''.join(self.parts)).strip()

    def handle_starttag(self, tag, pairs):
        attrs = dict(pairs)
        if ('data-criterion' in attrs or 'data-evidence-for' in attrs) and tag not in {'p', 'li'}:
            raise MethodError('Criteria and evidence must use visible p/li elements')
        if 'data-criterion' in attrs and self.active and not self.hidden:
            item = {'id': attrs['data-criterion'], 'text': ''}
            self.criteria.append(item)
            self.capture.append((len(self.stack), item))
        if 'data-evidence-for' in attrs and self.active and not self.hidden:
            item = {key: attrs.get('data-' + key, '') for key in ('result', 'ref', 'check', 'by', 'date', 'waiver')}
            item.update({'for': attrs['data-evidence-for'], 'text': ''})
            self.evidence.append(item)
            self.capture.append((len(self.stack), item))
        if tag not in VOID:
            self.stack.append(tag)
        ident = attrs.get('id')
        if ident:
            if ident in self.ids:
                raise MethodError(f'{self.label}: duplicate anchor {ident}')
            self.ids.add(ident)
        if tag == 'article' and 'data-method' in attrs:
            if self.meta is not None:
                raise MethodError(f'{self.label}: one indexed article per file required')
            self.meta, self.active = attrs, True
        if tag in {'script', 'style', 'template'}:
            self.hidden += 1
        if tag == 'pre':
            self.pre += 1
        if self.active and not self.hidden:
            if tag in BLOCK or tag == 'br':
                self.parts.append('\n')
            if tag == 'li':
                self.parts.append('- ')
            if tag in {'td', 'th'}:
                self.parts.append(' | ')
        for key in ('href', 'src', 'data-ref'):
            if attrs.get(key):
                self.links.append(attrs[key])
        if self.active and tag == 'a':
            self.link_target = attrs.get('href', '')

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        if not self.stack or self.stack[-1] != tag:
            raise MethodError(f'{self.label}: unbalanced closing tag {tag}')
        if self.active and not self.hidden:
            if tag == 'a' and getattr(self, 'link_target', ''):
                self.parts.append(f' [{self.link_target}]')
            if tag in BLOCK:
                self.parts.append('\n')
        if tag == 'article':
            self.active = False
        if tag in {'script', 'style', 'template'}:
            self.hidden -= 1
        if tag == 'pre':
            self.pre -= 1
        self.stack.pop()
        self.capture = [(depth, item) for depth, item in self.capture if depth < len(self.stack)]

    def handle_data(self, data):
        for _, item in self.capture:
            item['text'] = (item['text'] + ' ' + data.strip()).strip()
        if self.active and not self.hidden:
            self.parts.append(data if self.pre else re.sub(r'\s+', ' ', data))

def source_inventory(root):
    """Use cached directory stats; resolve reparse points before following them."""
    root = root.resolve()
    files = []
    start = root / 'START.html'
    if start.exists():
        safe_path(root, 'START.html')
        files.append((start, start.stat()))
    pending = [root / name for name in ('docs', 'work', 'records', 'templates') if (root / name).exists()]
    seen = set()
    while pending:
        folder = pending.pop()
        resolved = folder.resolve()
        if not resolved.is_relative_to(root):
            raise MethodError(f'Path outside method root: {folder}')
        if resolved in seen:
            continue
        seen.add(resolved)
        with os.scandir(folder) as children:
            for child in children:
                stat = child.stat(follow_symlinks=False)
                reparse = child.is_symlink() or getattr(stat, 'st_file_attributes', 0) & 0x400
                if reparse:
                    safe_path(root, Path(child.path).relative_to(root))
                if child.is_dir():
                    pending.append(Path(child.path))
                elif child.name.lower().endswith('.html') and child.is_file():
                    files.append((Path(child.path), child.stat() if reparse else stat))
    yield from sorted(files, key=lambda pair: pair[0])


def sources(root):
    return (path for path, _ in source_inventory(root))


def scan(root, incremental=False, overrides=None):
    entries, pages, seen = [], {}, set()
    overrides = overrides or {}
    cache = {}
    if incremental:
        try:
            cache = json.loads((root / '.method-cache.json').read_text(encoding='utf-8'))
        except (OSError, ValueError):
            pass
    updated_cache = {}
    for path, stat in source_inventory(root):
        rel = path.relative_to(root).as_posix()
        signature = [VERSION, stat.st_size, stat.st_mtime_ns]
        old = cache.get(rel)
        if old and old.get('signature') == signature and rel not in overrides:
            entry = old['entry']
            if entry['id'].casefold() in seen:
                raise MethodError(f"Duplicate record id: {entry['id']}")
            seen.add(entry['id'].casefold())
            entries.append(entry)
            pages[rel] = SimpleNamespace(links=entry['links'], ids=set(entry['anchors']), text='TO_CONFIGURE' if entry['has_placeholder'] else '')
            updated_cache[rel] = old
            continue
        raw = overrides.get(rel, path.read_bytes())
        page = Page(raw.decode('utf-8'), rel)
        if page.meta is None:
            raise MethodError(f'{rel}: missing article data-method')
        m = page.meta
        required = ('id', 'data-title', 'data-summary', 'data-tags', 'data-kind', 'data-status')
        if any(not m.get(key) for key in required):
            raise MethodError(f'{rel}: incomplete article metadata')
        if not re.fullmatch(r'[A-Za-z][A-Za-z0-9_-]*', m['id']):
            raise MethodError(f'{rel}: invalid record id')
        if m['data-kind'] not in {'entry', 'guide', 'project', 'template', 'work', 'decision', 'finding', 'acceptance', 'release', 'authorization', 'incident', 'constraint', 'audit', 'betatest'}:
            raise MethodError(f'{rel}: invalid record kind')
        if m['data-status'] not in STATES:
            raise MethodError(f'{rel}: invalid status')
        if m['id'].casefold() in seen:
            raise MethodError(f"Duplicate record id: {m['id']}")
        seen.add(m['id'].casefold())
        entry = dict(id=m['id'], path=rel, title=m['data-title'],
                            summary=m['data-summary'], tags=m['data-tags'].split(),
                            kind=m['data-kind'], status=m['data-status'],
                            sha256=digest(raw), chars=len(page.text), size=stat.st_size, mtime_ns=stat.st_mtime_ns, **d.metadata(page))
        entries.append(entry)
        pages[rel] = page
        updated_cache[rel] = {'signature': signature, 'entry': entry}
    if incremental and not overrides:
        atomic_write(root / '.method-cache.json', encode(updated_cache))
    return entries, pages

def project(root, content=None):
    p = json.loads(content if content is not None else (root / 'project.json').read_text(encoding='utf-8'))
    required = {'schema_version', 'method_version', 'template', 'name', 'revision', 'updated_at',
                'po', 'focus_id', 'next_action', 'profile_id', 'roadmap_id', 'autonomy', 'vision', 'loop',
                'blocked_on', 'pending_acceptance', 'external_authorizations'}
    if isinstance(p, dict) and p.get('schema_version') == 1:
        raise MethodError('project.json: V6 schema; run the upgrade command')
    if isinstance(p, dict) and p.get('schema_version') == 2:
        raise MethodError('project.json: V7 schema; run the upgrade command, then read docs/migration.html')
    if not isinstance(p, dict) or not required.issubset(p):
        raise MethodError('project.json: missing required fields')
    if p['schema_version'] != SCHEMA:
        raise MethodError('project.json: unsupported schema')
    for key, value in lp.default_loop().items():
        p['loop'].setdefault(key, value)
    lp.check_schema(p)
    if type(p['template']) is not bool or type(p['revision']) is not int or p['revision'] < 1:
        raise MethodError('project.json: invalid template flag or revision')
    date.fromisoformat(p['updated_at'])
    for field in ('name', 'method_version', 'po', 'next_action', 'profile_id', 'roadmap_id'):
        if not isinstance(p[field], str) or not p[field].strip():
            raise MethodError(f'project.json: invalid {field}')
    if p['focus_id'] is not None and not isinstance(p['focus_id'], str):
        raise MethodError('project.json: focus_id must be an id or null')
    for field in ('blocked_on', 'pending_acceptance', 'external_authorizations'):
        if not isinstance(p[field], list) or any(not isinstance(x, str) for x in p[field]):
            raise MethodError(f'project.json: {field} must contain record ids')
    return p

def state_text(p):
    return encode(p).strip()

def context_state(p):
    """Current pointers for every agent's hot context; the state command gives the complete file."""
    compact = {k: v for k, v in p.items() if k not in {'schema_version', 'autonomy', 'vision', 'loop', 'deployments', 'po_todo'}}
    compact['autonomy'] = p['autonomy']['level']
    compact['vision_revision'] = p['vision']['revision']
    compact['loop'] = {k: v for k, v in p['loop'].items() if k in {'state', 'cycle', 'step', 'candidate'} and v is not None}
    return json.dumps(compact, ensure_ascii=False)

def index_content(entries):
    return encode({'schema_version': 2, 'generated': True, 'entries': entries})

def stable_entries(entries):
    """Index facts that survive a checkout; size, stamps and raw hash belong to the local copy."""
    return [{k: v for k, v in e.items() if k not in {'size', 'mtime_ns', 'sha256'}} for e in entries]

def same_view(name, stored, value):
    if name in {'index.json', 'archive-index.json'}:
        return stable_entries(json.loads(stored)['entries']) == stable_entries(json.loads(value)['entries'])
    return stored == value

def render(root, entries, p, part=0, archive=False, fingerprint=None):
    esc = html.escape
    cards = []
    visible = [e for e in entries if (e['status'] == 'archived') == archive]
    for e in visible[part * 100:(part + 1) * 100]:
        search = esc(' '.join([e['id'], e['title'], e['summary'], *e['tags']]), quote=True)
        cards.append(f'<div class="card" data-search="{search}"><h3><a href="{esc(e["path"])}#{e["id"]}">{esc(e["title"])}</a></h3><p>{esc(e["summary"])}</p><span class="meta">{e["id"]} · {e["kind"]} · {e["status"]} · {e["chars"]:,} characters</span></div>')
    fingerprint = fingerprint or digest((index_content(stable_entries(entries)) + encode(p)).encode('utf-8'))
    stem = 'archive' if archive else 'index'
    previous = f'<a href="{stem}{"" if part == 1 else "-" + str(part)}.html">Previous</a>' if part else ''
    following = f'<a href="{stem}-{part + 2}.html">Next</a>' if (part + 1) * 100 < len(visible) else ''
    navigation = f'<p>{len(visible)} records · Page {part + 1} · {previous} {following} · <a href="{"index" if archive else "archive"}.html">{"Active records" if archive else "History"}</a></p>'
    return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="method-fingerprint" content="{fingerprint}"><title>METHOD V8 — Autonomous delivery method</title><link rel="stylesheet" href="assets/method.css"><script src="assets/index.js" defer></script></head>
<body><header><a class="brand" href="index.html">METHOD / V8</a><a href="docs/adoption.html#adoption">Adopt the method</a></header><main>
<p class="eyebrow">Production software · Autonomous loop · Routed by model tier</p><h1>Agents loop.<br>A PO agent decides inside the vision.</h1><p class="lede">The PO builds the vision once and may step in at any time. English working instructions between agents. French for the PO, Vision.md and user-facing deliverables.</p>
<div class="note"><strong>{esc(p['name'])}</strong> · {'Template — not configured for production' if p['template'] else 'Loop ' + esc(p['loop']['state']) + ' · autonomy ' + esc(p['autonomy']['level'])} · Revision {p['revision']} · {esc(p['updated_at'])}<br>{esc(p['next_action'])}<br><a href="STATUS.html">Page d’avancement</a> · <a href="project.json">Canonical project state</a> · <a href="START.html#start">Start an agent</a></div>
<h2>Find the next useful reference</h2>{navigation}<label for="search">Filter this page by title, summary or keyword</label><input id="search" type="search" placeholder="Try: loop, vision, beta test, gate…"><p id="results" role="status" aria-live="polite">{len(cards)} references</p><div class="grid">{''.join(cards)}</div>
<h2>Current state · generated view</h2><pre><code>{esc(state_text(p))}</code></pre><p>Edit HTML sources and project.json, then run <code>python tools/method.py reindex</code> from this folder. This page is regenerated; do not edit it by hand. No external service or network request is needed.</p></main><footer>METHOD {VERSION} · Selective retrieval, explicit acceptance, reproducible evidence.</footer></body></html>
'''

def check_links(root, pages):
    cache = dict(pages)
    for rel, page in pages.items():
        for link in page.links:
            u = urlsplit(link)
            if u.scheme or u.netloc:
                if u.scheme not in {'https', 'http', 'mailto'}:
                    raise MethodError(f'{rel}: unsupported URL scheme in {link}')
                continue
            target = (root / Path(rel).parent / unquote(u.path)).resolve() if u.path else root / rel
            if not target.is_relative_to(d.code_root(root).resolve()):
                raise MethodError(f'{rel}: link outside project {link}')
            if not target.is_file() and os.path.relpath(target, root).replace('\\', '/') not in cache:
                raise MethodError(f'{rel}: broken link {link}')
            if u.fragment:
                target_rel = os.path.relpath(target, root).replace('\\', '/')
                if target.suffix != '.html':
                    raise MethodError(f'{rel}: fragment on non-HTML file {link}')
                if target_rel not in cache:
                    cache[target_rel] = Page(target.read_text(encoding='utf-8'), target_rel)
                if unquote(u.fragment) not in cache[target_rel].ids:
                    raise MethodError(f'{rel}: missing anchor {link}')

def check_state(p, entries, ready=False):
    by_id = {e['id']: e for e in entries}
    refs = [p['profile_id'], p['roadmap_id'], *p['blocked_on'], *p['pending_acceptance'], *p['external_authorizations']]
    if p['focus_id']:
        refs.append(p['focus_id'])
    for ref in refs:
        if ref not in by_id or by_id[ref]['kind'] == 'template' or by_id[ref]['status'] == 'archived':
            raise MethodError(f'project.json: unresolved active record {ref}')
    if p['focus_id'] and by_id[p['focus_id']]['kind'] != 'work':
        raise MethodError('project.json: focus_id must reference work')
    for ref in p['external_authorizations']:
        if by_id[ref]['kind'] != 'authorization' or by_id[ref]['status'] != 'accepted':
            raise MethodError('project.json: external_authorizations needs accepted authorization records')
    for ref in p['pending_acceptance']:
        if by_id[ref]['kind'] != 'acceptance' or by_id[ref]['status'] in {'accepted', 'released', 'archived'}:
            raise MethodError('project.json: pending_acceptance needs open acceptance records')
    if p['focus_id'] and by_id[p['focus_id']]['status'] in {'released', 'archived'}:
        raise MethodError('project.json: focus points to closed history')
    if ready:
        if p['template']:
            raise MethodError('Project not configured: set template=false')
        for ref in filter(None, (p['profile_id'], p['roadmap_id'], p['focus_id'])):
            if by_id[ref]['status'] == 'draft':
                raise MethodError(f'Project record still draft: {ref}')

def load_index(root, fresh=False):
    if (root / '.method-dirty').exists():
        raise MethodError('Index stale: interrupted publication; run reindex to recover')
    entries = []
    for name in ('index.json', 'archive-index.json'):
        data = json.loads((root / name).read_text(encoding='utf-8'))
        if data.get('schema_version') != 2:
            raise MethodError('Unsupported index version; run reindex')
        entries.extend(data['entries'])
    if fresh:
        actual = {p.relative_to(root).as_posix(): (p, st) for p, st in source_inventory(root)}
        stored = {e['path']: e for e in entries}
        moved = actual.keys() != stored.keys()
        for rel, (path, st) in actual.items() if not moved else ():
            e = stored[rel]
            if [st.st_size, st.st_mtime_ns] != [e['size'], e['mtime_ns']] and not same_source(path.read_bytes(), e['sha256']):
                moved = True
                break
        if moved:
            raise MethodError('Index stale (added, changed or removed HTML); run reindex')
    return entries

def read_record(root, entries, ident):
    matches = [e for e in entries if e['id'] == ident]
    if len(matches) != 1:
        raise MethodError(f'Unknown record: {ident}; search or reindex first')
    e = matches[0]
    raw = safe_path(root, e['path']).read_bytes()
    if not same_source(raw, e['sha256']):
        raise MethodError(f'{ident}: stale index; run reindex --full')
    page = Page(raw.decode('utf-8'), e['path'])
    return f"REF {e['id']} | {e['kind']} | {e['status']} | {e['path']}#{e['id']} | sha256:{e['sha256']}\n{page.text}"

def norm(text):
    return ''.join(c for c in unicodedata.normalize('NFKD', text.lower()) if not unicodedata.combining(c))

def search(root, entries, query, limit, include_archive=False, full_text=False, offset=0):
    terms = re.findall(r'[\w-]+', norm(query))
    if not terms:
        raise MethodError('Provide at least one search term')
    scored = []
    for e in entries:
        if e['status'] == 'archived' and not include_archive:
            continue
        header = norm(' '.join([e['id'], e['title'], *e['tags']]))
        summary = norm(e['summary'])
        score = sum(4 * (t in header) + (t in summary) for t in terms)
        if full_text:
            body = norm(read_record(root, entries, e['id']))
            score += sum(t in body for t in terms)
        if score:
            scored.append((score, e))
    scored.sort(key=lambda item: (-item[0], item[1]['id']))
    lines = [f"{e['id']} | {e['path']}#{e['id']} | {e['chars']} chars\n  {e['summary']}" for _, e in scored[offset:offset + limit]]
    if scored and not lines:
        return f'{len(scored)} matches; no results at offset {offset}. Use a smaller --offset.'
    return (f'{len(scored)} matches; showing {offset + 1}-{min(offset + limit, len(scored))}. Use --offset for more.\n' + '\n'.join(lines)) if lines else 'No match. Try synonyms or search --full-text. No document body was returned.'

def emit(text, max_chars):
    if len(text) > max_chars:
        raise MethodError(f'Output has {len(text)} characters; budget is {max_chars}. Read fewer records or explicitly raise --max-chars. Nothing was truncated.')
    print(text)


def lot_ids(root):
    """Ids held by other worktrees and unmerged branches: parallel lots must not reuse them."""
    prefix = lp.git(root, 'rev-parse', '--show-prefix')
    here = Path(lp.git(root, 'rev-parse', '--show-toplevel')).resolve()
    held = {}
    for line in lp.git(root, 'worktree', 'list', '--porcelain', check=False).splitlines():
        tree = Path(line[len('worktree '):]) if line.startswith('worktree ') else None
        if tree and tree.resolve() != here:
            for folder in ('records', 'work'):
                for path in (tree / prefix / folder).glob('*.html'):
                    held.setdefault(path.stem.lower(), f'worktree {tree.name}')
    branches = lp.git(root, 'for-each-ref', '--no-merged', 'HEAD', '--sort=-committerdate', '--count=100', '--format=%(refname:short)', 'refs/heads', check=False)
    for branch in branches.split():
        for name in lp.git(root, 'ls-tree', '-r', '--name-only', branch, '--', 'records', 'work', check=False).splitlines():
            held.setdefault(Path(name).stem.lower(), f'branch {branch}')
    return held


def next_free_id(kind, taken):
    if kind not in AUTO_PREFIX:
        raise MethodError(f'Pass an explicit id for a {kind}: its prefix depends on what it records')
    numbers = [int(i.rsplit('-', 1)[1]) for i in taken if re.fullmatch(AUTO_PREFIX[kind].lower() + r'-\d+', i)]
    return f'{AUTO_PREFIX[kind]}-{max(numbers, default=0) + 1:03d}'


def create_record(root, kind, ident, title, summary):
    if not lp.is_repo(root):
        return write_record(root, kind, ident, title, summary, {})
    shared = (Path(root) / lp.git(root, 'rev-parse', '--git-common-dir')).resolve()
    # One record at a time across worktrees, so two lots cannot take the same id.
    for attempt in range(30):
        try:
            with workspace_lock(shared):
                return write_record(root, kind, ident, title, summary, lot_ids(root))
        except RuntimeError:
            if attempt == 29:
                raise
            time.sleep(0.5)


def write_record(root, kind, ident, title, summary, held):
    templates = {'work': 'work', 'decision': 'decision', 'finding': 'finding',
                 'acceptance': 'acceptance', 'release': 'release', 'audit': 'audit', 'betatest': 'betatest',
                 'authorization': 'authorization', 'incident': 'incident', 'constraint': 'constraint'}
    if kind not in templates or not re.fullmatch(r'[A-Za-z][A-Za-z0-9_-]*', ident):
        raise MethodError('Invalid record kind or id')
    entries, _ = scan(root, incremental=True)
    if ident == 'auto':
        ident = next_free_id(kind, {e['id'].lower() for e in entries} | set(held))
    if any(e['id'].lower() == ident.lower() for e in entries):
        raise MethodError(f'Record id already exists: {ident}')
    if ident.lower() in held:
        raise MethodError(f'Record id {ident} is held by {held[ident.lower()]}: parallel lots must not reuse it. Pass auto to take the next free id.')
    if not title.strip() or not summary.strip():
        raise MethodError('Title and summary cannot be empty')
    source = root / 'templates' / (templates[kind] + '.html')
    raw = source.read_text(encoding='utf-8')
    old = 'tpl-' + templates[kind]
    raw = raw.replace(f'id="{old}"', f'id="{ident}"')
    raw = raw.replace('data-kind="template"', f'data-kind="{kind}"')
    for attr, value in (('data-title', title), ('data-summary', summary)):
        raw = re.sub(attr + r'="[^"]*"', lambda m: attr + '="' + html.escape(value, quote=True) + '"', raw, count=1)
    raw = re.sub(r'<title>.*?</title>', lambda m: '<title>' + html.escape(title) + ' · METHOD V8</title>', raw, count=1)
    raw = re.sub(r'<h1>.*?</h1>', lambda m: '<h1>' + html.escape(title) + '</h1>', raw, count=1)
    raw = re.sub(r'<p class="eyebrow">.*?</p>', lambda m: f'<p class="eyebrow">{kind} / {ident}</p>', raw, count=1)
    raw = raw.replace(f'template · {old}', f'{kind} · {ident}')
    raw = re.sub(r'<p class="note">.*?</p>', '<p class="note">Draft. Replace the placeholder fields, remove unused fields and record actual evidence before acceptance.</p>', raw, count=1)
    raw = re.sub(r'<p>Copy to .*?</p>', '', raw, count=1)
    raw = re.sub(r'href="([a-z-]+\.html#tpl-[^"]+)"', r'href="../templates/\1"', raw)
    folder = 'work' if kind == 'work' else 'records'
    destination = safe_path(root, f'{folder}/{ident}.html')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open('x', encoding='utf-8', newline='\n') as stream:
        stream.write(raw)
    return destination.relative_to(root).as_posix()


def generated_views(root, entries, p):
    views = {}
    fingerprint = digest((index_content(stable_entries(entries)) + encode(p)).encode('utf-8'))
    for archive in (False, True):
        count = sum((e['status'] == 'archived') == archive for e in entries)
        stem = 'archive' if archive else 'index'
        for part in range(max(1, (count + 99) // 100)):
            name = stem + ('' if part == 0 else '-' + str(part + 1)) + '.html'
            views[name] = render(root, entries, p, part, archive, fingerprint)
    views['STATUS.html'] = lp.render_status(root, entries, p, VERSION)
    return views

def verify_and_publish(root, write=False, ready=False, full=False, check_only=False):
    if write and full and (root / '.method-cache.json').exists():
        (root / '.method-cache.json').unlink()
    entries, pages = scan(root, incremental=write)
    p = project(root)
    check_state(p, entries, ready)
    d.check_structure(entries)
    if ready:
        by_id = {e['id']: e for e in entries}
        for ident in filter(None, (p['profile_id'], p['roadmap_id'], p['focus_id'])):
            if by_id[ident]['has_placeholder']:
                raise MethodError(f'Unfilled project record: {ident}')
        problem = lp.readiness_problem(root, p)
        if problem:
            raise MethodError(problem)
    views = generated_views(root, entries, p)
    pages.update({name: Page(view, name) for name, view in views.items()})
    check_links(root, pages)
    if check_only:
        return entries
    payloads = {
        'index.json': index_content([e for e in entries if e['status'] != 'archived']),
        'archive-index.json': index_content([e for e in entries if e['status'] == 'archived']),
        **views,
    }
    if write:
        atomic_write(root / '.method-dirty', 'Publication in progress; recover with reindex.\n')
        for name, value in payloads.items():
            atomic_write(root / name, value)
        # Remove only obsolete generated page names inside the verified method root.
        for pattern in ('index-*.html', 'archive-*.html'):
            for path in root.glob(pattern):
                if re.fullmatch(r'(index|archive)-[0-9]+\.html', path.name) and path.name not in views:
                    safe_path(root, path.name).unlink()
        (root / '.method-dirty').unlink()
    else:
        if (root / '.method-dirty').exists():
            raise MethodError('Interrupted publication; run reindex')
        for name, value in payloads.items():
            if not same_view(name, (root / name).read_text(encoding='utf-8'), value):
                raise MethodError('Generated index/view stale; run reindex')
        errors = [i for i in d.health(root, entries, p) if i['level'] == 'error']
        if errors:
            raise MethodError('Lifecycle errors: ' + '; '.join(i['id'] + '/' + i['code'] for i in errors[:10]) + '. Run health for actions.')
    return entries

def replacement(root, relative, content, expected):
    path = safe_path(root, relative)
    allowed = {p.relative_to(root).as_posix() for p in sources(root)} | {'project.json'}
    if relative not in allowed:
        raise MethodError('replace accepts existing canonical HTML or project.json only')
    current = path.read_bytes()
    if not re.fullmatch('[0-9a-f]{64}', expected) or digest(current) != expected:
        raise MethodError('Revision conflict: source changed since it was read. Re-read and merge; do not reuse the old replacement.')
    if relative == 'project.json':
        old, candidate = project(root), project(root, content)
        if candidate['revision'] != old['revision'] + 1:
            raise MethodError('project.json revision must increase by exactly one')
        if any(candidate.get(field) != old.get(field) for field in ('autonomy', 'vision', 'loop', 'deployments', 'po_todo')):
            raise MethodError('Autonomy, vision and loop state change only through their commands')
        entries, pages = scan(root)
        check_state(candidate, entries)
    else:
        old = Page(current.decode('utf-8'), relative)
        candidate_page = Page(content, relative)
        if not candidate_page.meta or candidate_page.meta.get('id') != old.meta.get('id'):
            raise MethodError('A record id is immutable; create a successor record')
        if candidate_page.meta.get('data-kind') != old.meta.get('data-kind'):
            raise MethodError('A record kind is immutable; create a new record')
        if old.meta['data-status'] == 'draft' and candidate_page.meta['data-status'] == 'archived' and candidate_page.meta.get('data-supersedes'):
            raise MethodError('An unapproved proposal cannot establish replacement lineage when archived')
        if old.meta['data-status'] == 'archived':
            raise MethodError('Archived history is immutable; create a successor record')
        if int(candidate_page.meta.get('data-revision', '1')) != int(old.meta.get('data-revision', '1')) + 1:
            raise MethodError('Record data-revision must increase by exactly one')
        entries, pages = scan(root, overrides={relative: content.encode('utf-8')})
        d.check_structure(entries)
        check_state(project(root), entries)
        check_links(root, pages)
        ident = candidate_page.meta['id']
        entry = next(e for e in entries if e['id'] == ident)
        if entry['status'] in d.CLOSED or entry['kind'] == 'constraint' and entry['status'] == 'active':
            ids = d.required(entries, task=ident if entry['kind'] == 'work' else None, paths=list(d.watched(root, entry.get('watch', []))), seeds=[ident], allow_closed=True)
            errors = [i for i in d.health(root, entries, project(root), selected=ids) if i['level'] == 'error']
            if errors:
                raise MethodError('Closure/review blocked: ' + '; '.join(i['id'] + '/' + i['code'] for i in errors))
    # Readers/writers share an OS lock; source replacement is atomic. An interrupted
    # multi-view publication stays explicitly dirty until reindex repairs it.
    atomic_write(root / '.method-dirty', 'Source updated; run reindex to recover publication.\n')
    atomic_write(path, content)
    verify_and_publish(root, write=True)


def set_attributes(raw, changes):
    """Set or add metadata on the indexed article tag only."""
    tags = re.finditer(r'''<article\b(?:[^>"']|"[^"]*"|'[^']*')*>''', raw)
    match = next((t for t in tags if re.search(r'\sdata-method\b', t.group(0))), None)
    if not match:
        raise MethodError('Record has no indexed article')
    tag = match.group(0)
    for key, value in changes.items():
        pair = f'{key}="{html.escape(str(value), quote=True)}"'
        if re.search(rf'\b{key}="[^"]*"', tag):
            tag = re.sub(rf'\b{key}="[^"]*"', lambda _: pair, tag, count=1)
        else:
            tag = tag[:-1] + ' ' + pair + '>'
    return raw[:match.start()] + tag + raw[match.end():]


def indexed_source(root, ident):
    entries, _ = scan(root)
    e = next((x for x in entries if x['id'] == ident), None)
    if not e or e['status'] == 'archived':
        raise MethodError(f'Unknown or archived record: {ident}')
    data = safe_path(root, e['path']).read_bytes()
    return e, data.decode('utf-8'), digest(data)


def close_record(root, ident, status, candidate, environment):
    """Bind the evidence digest in one step; replacement enforces the closure contract."""
    e, raw, expected = indexed_source(root, ident)
    if e['kind'] not in d.GATED or status not in d.CLOSED:
        raise MethodError('close applies to work, findings, releases and other gated records, as accepted or released')
    changes = {'data-status': status, 'data-revision': e['revision'] + 1}
    if candidate:
        changes['data-candidate'] = candidate
    if environment:
        changes['data-environment'] = environment
    raw = set_attributes(raw, changes)
    entries, _ = scan(root, overrides={e['path']: raw.encode('utf-8')})
    current = next(x for x in entries if x['id'] == ident)
    raw = set_attributes(raw, {'data-evidence-digest': d.binding(root, current, entries)[0]})
    replacement(root, e['path'], raw, expected)


def rebind_report(root, ident, candidate, by, reverified):
    """Point an audit or beta-test report at a new candidate, only if its verdict still covers the code."""
    e, raw, expected = indexed_source(root, ident)
    if e['kind'] not in {'audit', 'betatest'}:
        raise MethodError('rebind applies to audit and betatest records')
    repo = d.code_root(root)
    commit = lp.resolve_commit(repo, candidate)
    try:
        moved = lp.ref_drift(repo, lp.resolve_commit(repo, e['candidate']), commit)
    except ValueError:
        moved = ['the previous candidate cannot be found']
    if moved and not (reverified or '').strip():
        raise MethodError(f'Code changed since {e["candidate"]}: {", ".join(moved[:5])}. Verify again and pass --reverified "what was checked", or write a new report.')
    note = f'Report rebound to {commit[:12]} on {date.today().isoformat()} by {by}. ' + (f'Re-verified: {reverified}' if moved else 'No code changed since the previous candidate.')
    raw = set_attributes(raw, {'data-candidate': commit, 'data-revision': e['revision'] + 1})
    raw = raw.replace('</article>', f'<p>{html.escape(note)}</p></article>', 1)
    replacement(root, e['path'], raw, expected)


def review_record(root, ident, until, trigger):
    """Record an applicability review actually performed on a decision or constraint."""
    e, raw, expected = indexed_source(root, ident)
    if e['kind'] not in {'decision', 'constraint'}:
        raise MethodError('review applies to decisions and constraints')
    d.iso(until, '--until')
    changes = {'data-reviewed': date.today().isoformat(), 'data-review-by': until, 'data-revision': e['revision'] + 1}
    if trigger:
        changes['data-review-trigger'] = trigger
    raw = set_attributes(raw, changes)
    entries, _ = scan(root, overrides={e['path']: raw.encode('utf-8')})
    current = next(x for x in entries if x['id'] == ident)
    raw = set_attributes(raw, {'data-review-digest': d.review_binding(root, current, entries)})
    replacement(root, e['path'], raw, expected)


def save_state(root, p, tolerant=False):
    p['revision'] += 1
    p['updated_at'] = date.today().isoformat()
    atomic_write(root / 'project.json', encode(p))
    try:
        verify_and_publish(root, write=True)
    except (MethodError, ValueError) as exc:
        if not tolerant:
            raise
        print(f'State saved; views not published: {exc}', file=sys.stderr)


def upgrade_registry(root):
    """V7 kept a beta-tester registry; V8 routes every role. The project's own tiers, sources and acceptances are kept."""
    old, new = root / 'testers.json', root / 'models.json'
    kit = lp.read_json(new, None)
    if not old.exists():
        if kit is None:
            lp.write_json(new, lp.load_models(root))
        return
    mine = lp.read_json(old, {})
    merged = kit or {'schema_version': 2, 'reviewed_on': None, 'review_every_days': 30, 'caution': '', 'models': []}
    merged['required_means'] = mine.get('required_means', [])
    merged['acceptances'] = [dict(a, role=a.get('role', 'beta-tester')) for a in mine.get('acceptances', [])]
    known = {lp.model_key(m['name']) for m in merged['models']}
    merged['models'] += [m for m in mine.get('models', []) if lp.model_key(m['name']) not in known]
    lp.write_json(new, merged)
    old.unlink()


def upgrade_project(root):
    """Move a V6 or V7 project.json to the V8 schema; never raises autonomy, accepts a vision or rates a model."""
    p = json.loads((root / 'project.json').read_text(encoding='utf-8'))
    before = p.get('schema_version')
    if before == SCHEMA:
        if p.get('method_version') == VERSION:
            return 'Already on this version.'
        earlier = p.get('method_version')
        p['method_version'] = VERSION
        save_state(root, p)
        return f'Method version updated from {earlier} to {VERSION}.'
    if before not in {1, 2}:
        raise MethodError('Unknown project.json schema')
    if before == 1:
        for field in ('mode', 'cto'):
            p.pop(field, None)
        p.update(autonomy=lp.default_autonomy(), vision=lp.default_vision(), loop=lp.default_loop())
    elif p['loop'].get('state') == 'running' and p['loop'].get('step') != 'plan':
        raise MethodError('A V7 cycle is in progress: finish it or close it with loop advance --carry under the V7 tools, then upgrade at the plan step')
    for key, value in lp.default_loop().items():
        p['loop'].setdefault(key, value)
    p.update(schema_version=SCHEMA, method_version=VERSION, revision=p['revision'] + 1, updated_at=date.today().isoformat())
    atomic_write(root / 'project.json', encode(p))
    upgrade_registry(root)
    for name, value in (('backlog.json', lp.load_backlog(root)), ('cycles.json', lp.load_cycles(root)), ('gates.json', lp.load_gates(root)),
                        ('po.json', lp.load_po(root))):
        if not (root / name).exists():
            lp.write_json(root / name, value)
    verify_and_publish(root, write=True, full=True)
    if before == 1:
        return 'Upgraded to the V8 schema. Autonomy stays branch and unconfirmed; the PO still chooses it and accepts Vision.md.'
    return ('Upgraded from V7 to the V8 schema. Autonomy, vision and backlog are unchanged. Next: number the promises of Vision.md (R1, P1…), '
            'add data-risk to open lots, and declare models with --model at each step. See docs/migration.html.')


def main(argv=None):
    pre = argparse.ArgumentParser(add_help=False)
    pre.add_argument('--root', type=Path, default=ROOT)
    opts, rest = pre.parse_known_args(argv)
    try:
        # A gate or a proof can run for a long time; it takes the lock only to write its result.
        if rest[:2] in (['gate', 'run'], ['proof', 'run']):
            return _main(argv)
        with workspace_lock(opts.root.resolve()):
            return _main(argv)
    except (OSError, RuntimeError, ValueError) as exc:
        print(f'ERROR: {exc}', file=sys.stderr)
        return 1

def run_gate_command(root, args):
    commit = lp.resolve_commit(d.code_root(root), args.commit)
    if args.action == 'show':
        result = lp.read_json(lp.gate_file(root, commit), None)
        if result is None:
            raise MethodError(f'No gate recorded for {commit[:12]}')
    else:
        result = lp.gate_run(root, commit, args.by, args.force, lambda: workspace_lock(root))
    print(encode(result), end='')
    if result['result'] != 'pass':
        print(f"Logs: {lp.gate_file(root, commit).parent / 'logs' / commit[:12]}", file=sys.stderr)
    return 0 if result['result'] == 'pass' else 1


def loop_command(root, args):
    p = project(root)
    action = getattr(args, 'action', None)
    # Refuse a broken workspace before any state moves, so a retry never repeats a half-done step.
    safety = action in {'pause', 'stop'} or args.command == 'autonomy'
    reading = args.command in {'next', 'status', 'route', 'brief', 'harness'} or action in {'show', 'init', 'check', 'list', 'map', 'depth', 'decisions'}
    if not reading and not safety:
        verify_and_publish(root, check_only=True)
    if args.command == 'next':
        print(encode(lp.next_action(root, p)), end='')
    elif args.command == 'route':
        print(encode(lp.route(root, p, args.role, args.model, args.risk)), end='')
    elif args.command == 'brief':
        entries = load_index(root, fresh=True)
        emit(extras.brief(root, p, entries, lambda ident: read_record(root, entries, ident), args.work, args.role, args.model), args.max_chars)
    elif args.command == 'harness':
        if action == 'list':
            print(extras.harness_list(root))
        elif action == 'show':
            print(extras.harness_show(root, args.name))
        else:
            print(extras.harness_entry(root, args.name, args.write))
    elif (args.command, action) == ('vision', 'map'):
        print(encode(lp.vision_map(root, p)), end='')
    elif (args.command, action) == ('vision', 'depth'):
        print(encode(lp.vision_depth(root)), end='')
    elif (args.command, action) == ('po', 'decisions'):
        print(lp.po_decisions(root, args.status, args.limit))
    elif args.command == 'po' and action in {'ask', 'decide', 'escalate', 'overrule', 'confirm', 'answer', 'mandate'}:
        if action == 'ask':
            message = lp.po_ask(root, p, args.by, args.text, args.work, args.options)[0] + ' filed. Continue what does not depend on it; the PO agent answers.'
        elif action == 'decide':
            message = lp.po_decide(root, p, args)
        elif action == 'escalate':
            message = lp.po_escalate(root, p, args.id, args.by, args.text)
        elif action == 'mandate':
            message = lp.po_mandate(root, p, scan(root)[0], args)
        else:
            message = lp.po_ruling(root, p, args.id, action, args.quote)
        save_state(root, p)
        print(message)
    elif (args.command, action) == ('models', 'list'):
        print(lp.tester_list(root))
    elif args.command in {'models', 'crew'}:
        if action == 'set':
            message = lp.tester_model_set(root, p, args)
        elif action == 'reviewed':
            message = lp.tester_reviewed(root)
        else:
            message = lp.crew_accept(root, p, args)
        verify_and_publish(root, write=True)
        print(message)
    elif args.command == 'status':
        print(lp.status_summary(root, p))
    elif (args.command, action) == ('autonomy', 'show'):
        print(encode(dict(p['autonomy'], allowed=lp.allowed_actions(p['autonomy']['level']))), end='')
    elif args.command == 'autonomy':
        message = lp.autonomy_set(p, args.level, args.by, args.quote, args.risk_acknowledged, args.question)
        save_state(root, p, safety)
        print(message)
    elif (args.command, action) == ('vision', 'init'):
        created = lp.vision_init(root)
        print('Created: ' + ', '.join(created) if created else 'Nothing to create; nothing overwritten.')
    elif (args.command, action) == ('vision', 'check'):
        problem = lp.vision_problem(root, p)
        print(problem or f"Vision OK; revision {p['vision']['revision']}.")
        return 1 if problem else 0
    elif args.command == 'vision':
        message = lp.vision_accept(root, p, args.by, args.quote) if action == 'accept' else lp.vision_record(root, p, args.source, args.note, args.po_said)
        save_state(root, p)
        print(message)
    elif (args.command, action) == ('deploy', 'check'):
        print(lp.deploy_check(root, p, args.target, args.commit))
    elif args.command == 'deploy':
        message = lp.deploy_record(root, p, args)
        save_state(root, p)
        print(message)
    elif (args.command, action) == ('po', 'list'):
        print('\n'.join(f"{t['id']} | {t['date']} | {t['text']}" for t in p.get('po_todo') or []) or 'Nothing waits for the PO.')
    elif args.command == 'po':
        message = lp.po_add(p, args.text) if action == 'add' else lp.po_done(p, args.id)
        save_state(root, p)
        print(message)
    elif (args.command, action) == ('tester', 'list'):
        print(lp.tester_list(root))
    elif (args.command, action) == ('tester', 'check'):
        print(encode(lp.assess_tester(root, p, args.model, args.means)), end='')
    elif args.command == 'tester':
        if action == 'require':
            message = lp.tester_require(root, p, args.means)
        elif action == 'model-set':
            message = lp.tester_model_set(root, p, args)
        elif action == 'reviewed':
            message = lp.tester_reviewed(root)
        else:
            message = lp.tester_accept(root, p, args)
        verify_and_publish(root, write=True)
        print(message)
    elif (args.command, action) == ('backlog', 'list'):
        print(lp.backlog_list(root, args.status, args.type, args.limit))
    elif args.command == 'backlog':
        if action == 'add':
            message = lp.backlog_add(root, p, args)
        elif action == 'update':
            message = lp.backlog_update(root, p, args)
        elif action == 'fix':
            message = lp.backlog_fix(root, p, scan(root)[0], args.ids, args.work)
        else:
            message = lp.backlog_plan(root, p, scan(root)[0], args.ids, args.work)
        verify_and_publish(root, write=True)
        print(message)
    else:
        if action == 'start':
            message = lp.loop_start(root, p, args.max_cycles, lambda: verify_and_publish(root, ready=True), args.po_said)
        elif action == 'advance':
            args.action = args.integration
            message = lp.loop_advance(root, p, scan(root)[0], args)
        elif action == 'pause':
            message = lp.loop_pause(p, args.reason, args.until)
        elif action == 'resume':
            message = lp.loop_resume(p, args.po_said)
        else:
            message = lp.loop_stop(p, args.reason)
        lp.refresh_next_action(p)
        save_state(root, p, safety)
        print(message)
    return 0


def _main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=ROOT)
    commands = parser.add_subparsers(dest='command', required=True)
    new = commands.add_parser('new', help='Create one draft HTML record; never overwrite')
    new.add_argument('kind', choices=['work', 'decision', 'finding', 'acceptance', 'release', 'authorization', 'incident', 'constraint', 'audit', 'betatest'])
    new.add_argument('id', help='record id, or auto for the next id free across worktrees and unmerged branches')
    new.add_argument('--title', required=True)
    new.add_argument('--summary', required=True)
    reindex = commands.add_parser('reindex', help='Regenerate indexes and views from canonical sources')
    reindex.add_argument('--full', action='store_true', help='Discard local cache and reparse every source')
    validate = commands.add_parser('validate', help='Check HTML, links, state and generated views')
    validate.add_argument('--project-ready', action='store_true', help='Check adoption fields, not software release readiness')
    health = commands.add_parser('health', help='Exceptions only: lifecycle, evidence, review and growth')
    health.add_argument('--at', help='YYYY-MM-DD; deterministic audit date')
    health.add_argument('--limit', type=int, default=30)
    health.add_argument('--offset', type=int, default=0)
    fp = commands.add_parser('fingerprint', help='Current bindings; records no approval or test result')
    fp.add_argument('id')
    fp.add_argument('--from-file', type=Path, help='Evaluate a proposed record before a guarded replacement')
    change = commands.add_parser('replace', help='Atomic compare-and-swap of a canonical source, then reindex')
    change.add_argument('path')
    change.add_argument('--from-file', type=Path, required=True)
    change.add_argument('--expect', required=True, help='Full SHA-256 from the source originally read')
    for cmd in ('read', 'context', 'state'):
        sub = commands.add_parser(cmd)
        sub.add_argument('--max-chars', type=int, default=12000)
        if cmd == 'read':
            sub.add_argument('ids', nargs='+')
        if cmd == 'context':
            sub.add_argument('--task', help='Real work record id; defaults to project focus_id')
            sub.add_argument('--paths', nargs='*', default=[], help='Actual changed repository-relative paths')
            sub.add_argument('--manifest', action='store_true', help='List every required reference without bodies')
    sub = commands.add_parser('search')
    sub.add_argument('query')
    sub.add_argument('--limit', type=int, default=5)
    sub.add_argument('--offset', type=int, default=0)
    sub.add_argument('--archive', action='store_true')
    sub.add_argument('--full-text', action='store_true')
    sub.add_argument('--max-chars', type=int, default=5000)
    sub = commands.add_parser('metrics', help='Reproducible character counts; not a token billing estimate')
    sub.add_argument('--baseline', type=Path, help='V5 directory for the historical mandatory method pair')
    commands.add_parser('next', help='What any agent resuming from nothing must do now')
    commands.add_parser('status', help='Short French progress summary for the PO')
    commands.add_parser('upgrade', help='Move a V6 or V7 project.json to the V8 schema')
    sub = commands.add_parser('route', help='Minimum model tier per role at a risk, and whether a model fits')
    sub.add_argument('--role', choices=sorted(lp.ROLE_MIN))
    sub.add_argument('--model')
    sub.add_argument('--risk', choices=lp.RISKS)
    sub = commands.add_parser('brief', help='Bounded hand-over for one role on one lot; checks the routing')
    sub.add_argument('work', nargs='?', help='Work record id; optional for the auditor, beta tester and explorer')
    sub.add_argument('--role', required=True, choices=extras.BRIEF_ROLES)
    sub.add_argument('--model', required=True, help='The model that will hold the role')
    sub.add_argument('--max-chars', type=int, default=12000)
    harness = commands.add_parser('harness', help='Rules and entry file for the tool an agent runs in').add_subparsers(dest='action', required=True)
    harness.add_parser('list')
    sub = harness.add_parser('show')
    sub.add_argument('name')
    sub = harness.add_parser('entry')
    sub.add_argument('name')
    sub.add_argument('--write', action='store_true', help='Create the entry file or append the pointer; never rewrites existing text')
    proof = commands.add_parser('proof', help='Red-green proof that a test catches a defect').add_subparsers(dest='action', required=True)
    sub = proof.add_parser('run')
    sub.add_argument('--red', required=True, help='Commit before the fix')
    sub.add_argument('--green', required=True, help='Commit with the fix and its test')
    sub.add_argument('--cmd', required=True, help='Exact test command')
    sub.add_argument('--tests', nargs='*', help='Test paths taken from green and laid over red')
    sub.add_argument('--by', required=True)
    sub.add_argument('--item', help='Backlog item this proof is for')
    sub.add_argument('--no-setup', action='store_true', help='Skip the setup steps of gates.json')
    sub.add_argument('--timeout', type=int, default=1800)
    models = commands.add_parser('models', help='Model registry: tiers S, A, B, C for every role').add_subparsers(dest='action', required=True)
    models.add_parser('list')
    models.add_parser('reviewed')
    sub = models.add_parser('set')
    sub.add_argument('name')
    sub.add_argument('--tier', required=True, choices=lp.TIERS)
    sub.add_argument('--source', required=True)
    sub.add_argument('--note')
    sub.add_argument('--alias', action='append')
    sub.add_argument('--family', help='Vendor or model family; a different family audits differently')
    sub.add_argument('--price', help='Input / output price per million tokens, with its date')
    crew = commands.add_parser('crew', help='Who may hold a role').add_subparsers(dest='action', required=True)
    sub = crew.add_parser('accept', help='The PO accepts a model below the minimum for a role, at the current level')
    sub.add_argument('--role', required=True, choices=sorted(lp.ROLE_MIN))
    sub.add_argument('--model', required=True)
    sub.add_argument('--missing', nargs='*', choices=lp.MEANS)
    sub.add_argument('--by', required=True)
    sub.add_argument('--question', required=True, help='What the PO was asked: name the role, the model and the level')
    sub.add_argument('--quote', required=True)
    sub = commands.add_parser('close', help='Close a record and bind its evidence digest in one step')
    sub.add_argument('id')
    sub.add_argument('--status', default='accepted', choices=['accepted', 'released'])
    sub.add_argument('--candidate')
    sub.add_argument('--environment')
    sub = commands.add_parser('review', help='Record a review actually performed on a decision or constraint')
    sub.add_argument('id')
    sub.add_argument('--until', required=True, help='Next review date, YYYY-MM-DD')
    sub.add_argument('--trigger')
    autonomy = commands.add_parser('autonomy', help='The PO chooses at project start; default branch').add_subparsers(dest='action', required=True)
    autonomy.add_parser('show')
    sub = autonomy.add_parser('set')
    sub.add_argument('level', choices=lp.LEVELS)
    sub.add_argument('--by', default='')
    sub.add_argument('--quote', default='')
    sub.add_argument('--risk-acknowledged', action='store_true')
    sub.add_argument('--question', default='', help='What the PO was asked')
    vision = commands.add_parser('vision', help='Vision.md lifecycle').add_subparsers(dest='action', required=True)
    vision.add_parser('init')
    vision.add_parser('check')
    vision.add_parser('map', help='Each numbered promise: last observation, cycle, replays in the gate')
    vision.add_parser('depth', help='What the vision gives agents to decide with, and what to ask the PO next')
    sub = vision.add_parser('accept')
    sub.add_argument('--by', required=True)
    sub.add_argument('--quote', required=True)
    sub = vision.add_parser('record')
    sub.add_argument('--source', required=True)
    sub.add_argument('--note', required=True)
    sub.add_argument('--po-said', action='store_true', help='The PO changed it during this cycle; moves the frozen target')
    backlog = commands.add_parser('backlog', help='Single backlog of bugs, UI problems, ideas, debt and roadmap lots').add_subparsers(dest='action', required=True)
    sub = backlog.add_parser('add')
    sub.add_argument('--type', required=True, choices=lp.TYPES)
    sub.add_argument('--title', required=True)
    sub.add_argument('--origin', required=True)
    sub.add_argument('--severity', default='medium', choices=lp.SEVERITIES)
    sub.add_argument('--effort', default='M', choices=sorted(lp.EFFORT))
    sub.add_argument('--impact', type=int, default=3)
    sub.add_argument('--vision')
    sub.add_argument('--changes-vision', action='store_true')
    sub.add_argument('--irreversible', action='store_true')
    sub.add_argument('--force', action='store_true')
    sub = backlog.add_parser('update')
    sub.add_argument('id')
    sub.add_argument('--status', choices=lp.ITEM_STATES)
    sub.add_argument('--reason')
    sub.add_argument('--severity')
    sub.add_argument('--external-ref')
    sub.add_argument('--po-said', action='store_true')
    sub = backlog.add_parser('plan')
    sub.add_argument('ids', nargs='+')
    sub.add_argument('--work', required=True)
    sub = backlog.add_parser('fix', help='During a fix round: link a defect found in this cycle to the lot correcting it')
    sub.add_argument('ids', nargs='+')
    sub.add_argument('--work', required=True)
    sub = backlog.add_parser('list')
    sub.add_argument('--status', choices=lp.ITEM_STATES)
    sub.add_argument('--type', choices=lp.TYPES)
    sub.add_argument('--limit', type=int, default=30)
    gate = commands.add_parser('gate', help='Local CI on a clean checkout of one commit').add_subparsers(dest='action', required=True)
    sub = gate.add_parser('run')
    sub.add_argument('--commit', default='HEAD')
    sub.add_argument('--by', required=True)
    sub.add_argument('--force', action='store_true', help='Run again even if this commit already passed')
    sub = gate.add_parser('show')
    sub.add_argument('--commit', default='HEAD')
    control = commands.add_parser('loop', help='Loop state and step gates').add_subparsers(dest='action', required=True)
    sub = control.add_parser('start')
    sub.add_argument('--max-cycles', type=int, default=lp.DEFAULT_MAX_CYCLES)
    sub.add_argument('--po-said', action='store_true', help='The PO asked to start again after a stop')
    sub = control.add_parser('advance')
    sub.add_argument('--by')
    sub.add_argument('--model', help='The model holding the role of this step; at build, the weakest model that wrote code')
    sub.add_argument('--harness', help='The tool it runs in, such as "Claude Code, local"')
    sub.add_argument('--tokens', type=int, help='Usage this role reports for the step, when the harness shows it')
    sub.add_argument('--tests-reviewed', help='At audit: why each removed test, skip or assertion flagged by the gate is legitimate')
    sub.add_argument('--candidate')
    sub.add_argument('--report')
    sub.add_argument('--action', dest='integration')
    sub.add_argument('--ref')
    sub.add_argument('--note')
    sub.add_argument('--fix', action='store_true', help='Return to build; limited rounds per cycle')
    sub.add_argument('--carry', action='store_true', help='Close the cycle without integrating')
    sub.add_argument('--severe-fixed', type=int, help='Critical or high defects the auditor fixed during this audit')
    sub.add_argument('--vision-unchanged', action='store_true', help='This cycle taught nothing that belongs in Vision.md')
    sub.add_argument('--tester-model', help='The model doing the beta test')
    sub.add_argument('--tester-env', help='Where it works: tool, local or cloud')
    sub.add_argument('--tester-means', nargs='*', choices=lp.MEANS, help='What it can really drive in that environment')
    sub.add_argument('--tester-limits', help='What limits its observation, such as simulated clicks')
    sub.add_argument('--rollback', help='For deploy-production: how the way back was tested')
    deploy = commands.add_parser('deploy', help='Check and record what really goes online').add_subparsers(dest='action', required=True)
    sub = deploy.add_parser('check')
    sub.add_argument('--target', required=True, choices=lp.DEPLOY_TARGETS)
    sub.add_argument('--commit', default='HEAD')
    sub = deploy.add_parser('record')
    sub.add_argument('--target', required=True, choices=lp.DEPLOY_TARGETS)
    sub.add_argument('--commit', default='HEAD')
    sub.add_argument('--ref', required=True, help='Address or identifier observed online')
    sub.add_argument('--by', required=True)
    sub.add_argument('--rollback')
    sub.add_argument('--po-said', help="The PO's exact words approving this deployment only")
    sub.add_argument('--question', help='What the PO was asked')
    po = commands.add_parser('po', help='What waits for the PO, shown on the status page').add_subparsers(dest='action', required=True)
    po.add_parser('list')
    sub = po.add_parser('add')
    sub.add_argument('--text', required=True)
    sub = po.add_parser('done')
    sub.add_argument('id')
    sub = po.add_parser('mandate', help='PO agent: the intention of the cycle and the promises the tester must judge')
    sub.add_argument('--by', required=True)
    sub.add_argument('--model', required=True)
    sub.add_argument('--harness')
    sub.add_argument('--text', required=True, help='In French: what this cycle brings to the person described in Vision.md')
    sub.add_argument('--targets', nargs='*', default=[], help='Vision ids, such as R1 P2')
    sub = po.add_parser('ask', help='Any agent: file a product question instead of guessing or waiting')
    sub.add_argument('--by', required=True)
    sub.add_argument('--text', required=True)
    sub.add_argument('--work')
    sub.add_argument('--options')
    sub = po.add_parser('decide', help='PO agent: answer in the PO\'s place, citing Vision.md')
    sub.add_argument('id', help='PD-ID, or new with --text')
    sub.add_argument('--by', required=True)
    sub.add_argument('--model', required=True)
    sub.add_argument('--harness')
    sub.add_argument('--text', help='The question, when id is new')
    sub.add_argument('--work')
    sub.add_argument('--choice', required=True)
    sub.add_argument('--why', required=True)
    sub.add_argument('--basis', required=True, help='Vision.md id or section the choice rests on')
    sub.add_argument('--class', dest='kind', required=True, choices=lp.PD_CLASSES)
    sub.add_argument('--irreversible', action='store_true')
    sub = po.add_parser('escalate', help='Hand a question to the PO, once, in French, without blocking the rest')
    sub.add_argument('id')
    sub.add_argument('--by', required=True)
    sub.add_argument('--text', required=True)
    for name, text in (('overrule', 'The PO overturns a decision'), ('confirm', 'The PO confirms a decision'), ('answer', 'The PO answers an escalated question')):
        sub = po.add_parser(name, help=text)
        sub.add_argument('id')
        sub.add_argument('--quote', required=True, help="The PO's exact words")
    sub = po.add_parser('decisions')
    sub.add_argument('--status', choices=['open', 'decided', 'escalated', 'overruled'])
    sub.add_argument('--limit', type=int, default=30)
    sub = commands.add_parser('rebind', help='Point an audit or beta-test report at a new candidate')
    sub.add_argument('id')
    sub.add_argument('--candidate', required=True)
    sub.add_argument('--by', required=True)
    sub.add_argument('--reverified', help='What was checked again, when the code changed')
    tester = commands.add_parser('tester', help='Beta tester: model registry and environment means').add_subparsers(dest='action', required=True)
    tester.add_parser('list')
    tester.add_parser('reviewed')
    sub = tester.add_parser('require')
    sub.add_argument('means', nargs='+', choices=lp.MEANS)
    sub = tester.add_parser('check')
    sub.add_argument('--model', required=True)
    sub.add_argument('--means', nargs='*', default=[], choices=lp.MEANS)
    sub = tester.add_parser('model-set')
    sub.add_argument('name')
    sub.add_argument('--tier', required=True, choices=lp.TIERS)
    sub.add_argument('--source', required=True)
    sub.add_argument('--note')
    sub.add_argument('--alias', action='append')
    sub = tester.add_parser('accept')
    sub.add_argument('--question', required=True, help='What the PO was asked: name the model and the level')
    sub.add_argument('--model', required=True)
    sub.add_argument('--missing', nargs='*', choices=lp.MEANS)
    sub.add_argument('--by', required=True)
    sub.add_argument('--quote', required=True)
    sub = control.add_parser('pause')
    sub.add_argument('--reason', required=True)
    sub.add_argument('--until')
    sub = control.add_parser('resume')
    sub.add_argument('--po-said', action='store_true', help='The PO asked to resume after a no-progress pause')
    sub = control.add_parser('stop')
    sub.add_argument('--reason', required=True)
    args = parser.parse_args(argv)
    root = args.root.resolve()
    try:
        if args.command == 'new':
            path = create_record(root, args.kind, args.id, args.title, args.summary)
            verify_and_publish(root, write=True)
            print(f'Created draft: {path}. Fill it, then run reindex.')
        elif args.command in {'reindex', 'validate'}:
            entries = verify_and_publish(root, write=args.command == 'reindex', ready=getattr(args, 'project_ready', False), full=getattr(args, 'full', False))
            print(f'OK: {len(entries)} HTML records; links, dependencies, lifecycle structure and generated views verified. Software tests are separate.')
        elif args.command == 'replace':
            replacement(root, args.path, args.from_file.read_text(encoding='utf-8-sig'), args.expect)
            print(f'Updated {args.path}; revision checked and views published.')
        elif args.command == 'fingerprint':
            overrides = None
            if args.from_file:
                indexed = load_index(root)
                e = next((e for e in indexed if e['id'] == args.id), None)
                if not e:
                    raise MethodError('Unknown record')
                overrides = {e['path']: args.from_file.read_bytes()}
            entries, _ = scan(root, overrides=overrides)
            e = next((e for e in entries if e['id'] == args.id), None)
            if not e:
                raise MethodError('Unknown record')
            evidence, files, refs = d.binding(root, e, entries)
            emit(encode({'id': e['id'], 'source_sha256': e['sha256'],
                         'evidence_digest': evidence, 'review_digest': d.review_binding(root, e, entries),
                         'watched_files': files, 'required_refs': refs,
                         'meaning': 'Computed bindings only; no test run or approval is asserted.'}), 12000)
        elif args.command == 'health':
            entries, _ = scan(root)
            d.check_structure(entries)
            issues = d.health(root, entries, project(root), d.iso(args.at, '--at') if args.at else None)
            if not 1 <= args.limit <= 100 or args.offset < 0:
                raise MethodError('Use a limit from 1 to 100 and a nonnegative offset')
            emit(encode({'total': len(issues), 'offset': args.offset,
                         'issues': issues[args.offset:args.offset + args.limit]}), 20000)
            return 1 if any(i['level'] == 'error' for i in issues) else 0
        elif args.command == 'upgrade':
            print(upgrade_project(root))
        elif args.command in {'close', 'review'}:
            if args.command == 'close':
                close_record(root, args.id, args.status, args.candidate, args.environment)
            else:
                review_record(root, args.id, args.until, args.trigger)
            print(f'{args.id}: updated and bound. This records no test result or approval by itself.')
        elif args.command == 'gate':
            return run_gate_command(root, args)
        elif args.command == 'rebind':
            rebind_report(root, args.id, args.candidate, args.by, args.reverified)
            print(f'{args.id}: rebound.')
        elif args.command == 'proof':
            result = extras.proof_run(root, project(root), args, lambda: workspace_lock(root))
            print(encode(result), end='')
            return 0 if result['result'] == 'proved' else 1
        elif args.command in {'next', 'status', 'autonomy', 'vision', 'backlog', 'loop', 'tester', 'deploy', 'po',
                              'models', 'crew', 'route', 'brief', 'harness'}:
            return loop_command(root, args)
        elif args.command == 'state':
            emit('REF project.json | sha256:' + digest((root / 'project.json').read_bytes()) + '\n' + state_text(project(root)), args.max_chars)
        else:
            entries = load_index(root, fresh=args.command in {'search', 'context', 'metrics'})
            if args.command == 'read':
                emit('\n\n'.join(read_record(root, entries, i) for i in dict.fromkeys(args.ids)), args.max_chars)
            elif args.command == 'search':
                if not 1 <= args.limit <= 20 or args.offset < 0:
                    raise MethodError('--limit must be between 1 and 20')
                emit(search(root, entries, args.query, args.limit, args.archive, args.full_text, args.offset), args.max_chars)
            elif args.command == 'context':
                p = project(root)
                check_state(p, entries)
                ident = args.task or p['focus_id']
                task_entry = next((e for e in entries if e['id'] == ident), None)
                touched = list(args.paths) + list(d.watched(root, task_entry.get('watch', [])) if task_entry else {})
                ids = d.required(entries, task=ident, paths=touched, seeds=['core', p['profile_id']])
                by_id = {e['id']: e for e in entries}
                if args.manifest:
                    emit(encode({'required': [{'id': i, 'path': by_id[i]['path'], 'chars': by_id[i]['chars'], 'sha256': by_id[i]['sha256']} for i in ids], 'instruction': 'Read all required records before acting; no optional hyperlink expansion.'}), args.max_chars)
                else:
                    errors = [i for i in d.health(root, entries, p, selected=ids) if i['level'] == 'error']
                    if errors:
                        raise MethodError('Required context needs review: ' + '; '.join(i['id'] + '/' + i['code'] for i in errors) + '. Use context --manifest and health; continue unrelated work.')
                    text = '\n\n'.join([context_state(p), *(read_record(root, entries, i) for i in ids)])
                    emit(text, args.max_chars)
            elif args.command == 'metrics':
                p = project(root)
                text = '\n\n'.join([context_state(p), read_record(root, entries, 'core'), read_record(root, entries, p['profile_id'])])
                data = {'unit': 'Unicode characters, not tokens', 'html_records': len(entries),
                        'all_extracted_chars': sum(e['chars'] for e in entries), 'bootstrap_chars_without_task': len(text),
                        'bootstrap_includes': ['project.json', 'core', p['profile_id']],
                        'task_and_optional_modules': 'excluded; vary by project',
                        'html_entrypoint_raw_chars': len((root / 'START.html').read_text(encoding='utf-8')),
                        'initial_context_with_html_entrypoint_chars': len(text) + len((root / 'START.html').read_text(encoding='utf-8'))}
                if args.baseline:
                    files = [args.baseline / 'METHOD-TEMPLATE.md', args.baseline / 'METHOD-TEMPLATE.json']
                    baseline = sum(len(f.read_text(encoding='utf-8-sig')) for f in files)
                    data.update(v5_mandatory_method_pair_chars=baseline,
                                reduction_vs_v5_pair_percent=round(100 * (1 - len(text) / baseline), 1),
                                reduction_including_entrypoint_percent=round(100 * (1 - data['initial_context_with_html_entrypoint_chars'] / baseline), 1),
                                baseline_scope='V5 full method MD+JSON only; excludes missing project state and plans')
                print(encode(data), end='')
        return 0
    except (MethodError, OSError, ValueError, KeyError, TypeError) as exc:
        print(f'ERROR: {exc}', file=sys.stderr)
        return 1

if __name__ == '__main__':
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
        sys.stderr.reconfigure(encoding='utf-8')
    sys.exit(main())
