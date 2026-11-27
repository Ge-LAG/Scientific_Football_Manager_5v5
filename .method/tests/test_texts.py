"""Lint of the kit's own texts: skills, role cards and the commands they write."""
import argparse
import re
import unittest
from pathlib import Path

from helpers import KIT

import base  # noqa: E402
import method  # noqa: E402

SKILLS = KIT / 'skills'
ROLES = KIT / 'roles'
PREFIX = re.compile(r'^python\s+(?:\.method/)?tools/method\.py\s+')


def skill_files():
    return sorted(SKILLS.glob('*/SKILL.md'))


def split_frontmatter(text):
    match = re.match(r'^---\n(.*?)\n---\n(.*)$', text.replace('\r\n', '\n'), flags=re.S)
    if not match:
        return None, text
    fields = {}
    for line in match.group(1).splitlines():
        key, sep, value = line.partition(':')
        if sep:
            fields[key.strip()] = value.strip()
    return fields, match.group(2)


def subcommands():
    """{command: (subparser, {action: subparser} or None)} as method.py knows them."""
    known = {}

    def children(parser):
        for action in parser._actions:
            if isinstance(action, argparse._SubParsersAction):
                return action.choices
        return None
    for name, parser in children(method.build_parser()).items():
        actions, required = children(parser), True
        if actions is None:
            required = False
            positional = [a for a in parser._actions if not a.option_strings and a.choices and a.dest == 'action']
            actions = {c: parser for c in positional[0].choices} if positional else None
        known[name] = (parser, actions, required)
    return known


def options_of(parser):
    return {opt for action in parser._actions for opt in action.option_strings}


def command_spans(path):
    """Backticked spans written as commands: a lowercase word followed by more, or the full python … method.py form."""
    spans = []
    for span in re.findall(r'`([^`\n]+)`', path.read_text(encoding='utf-8')):
        text = PREFIX.sub('', span.strip())
        first = text.split()[0] if text.split() else ''
        if text != span.strip() or (' ' in text and re.fullmatch(r'[a-z][a-z-]*', first) and '/' not in first):
            spans.append(text)
    return spans


class Skills(unittest.TestCase):
    def test_there_are_skills(self):
        self.assertTrue(skill_files())

    def test_frontmatter_name_and_description(self):
        for path in skill_files():
            fields, _ = split_frontmatter(path.read_text(encoding='utf-8'))
            with self.subTest(skill=path.parent.name):
                self.assertIsNotNone(fields, 'no frontmatter')
                self.assertEqual(fields.get('name'), path.parent.name)
                self.assertTrue(fields.get('description'))
                self.assertLessEqual(len(fields['description']), 200)

    def test_body_is_at_most_500_words(self):
        for path in skill_files():
            _, body = split_frontmatter(path.read_text(encoding='utf-8'))
            with self.subTest(skill=path.parent.name):
                self.assertLessEqual(len(body.split()), 500)

    def test_at_most_two_never_lines(self):
        for path in skill_files():
            _, body = split_frontmatter(path.read_text(encoding='utf-8'))
            match = re.search(r'^## Never\s*\n(.*?)(?=^#{1,2} |\Z)', body, flags=re.S | re.M)
            if not match:
                continue
            bullets = [line for line in match.group(1).splitlines() if re.match(r'^\s*[-*+]\s', line)]
            with self.subTest(skill=path.parent.name):
                self.assertLessEqual(len(bullets), 2)


class RoleCards(unittest.TestCase):
    def named_skills(self, path):
        names = set()
        for line in path.read_text(encoding='utf-8').splitlines():
            if line.lstrip('-* ').lower().startswith('skills'):
                names |= set(re.findall(r'`([a-z][a-z-]*)`', line))
        return names

    def test_every_skill_a_role_card_names_exists(self):
        for path in sorted(ROLES.glob('*.md')):
            names = self.named_skills(path)
            with self.subTest(role=path.stem):
                self.assertTrue(names, 'the card names no skill')
                for name in names:
                    self.assertTrue((SKILLS / name / 'SKILL.md').is_file(), f'{path.name} names {name}, which does not exist')

    def test_role_skills_exist_and_match_the_cards(self):
        for role, skills in base.ROLE_SKILLS.items():
            with self.subTest(role=role):
                self.assertLessEqual(len(skills), base.MAX_SKILLS)
                self.assertLessEqual(len(skills), 3)
                card = ROLES / f'{role}.md'
                self.assertTrue(card.is_file())
                named = self.named_skills(card)
                for skill in skills:
                    self.assertTrue((SKILLS / skill / 'SKILL.md').is_file(), skill)
                    self.assertIn(skill, named, f'{card.name} does not name {skill}')

    def test_every_briefable_role_has_a_card(self):
        for role in base.ROLES:
            self.assertTrue((ROLES / f'{role}.md').is_file(), role)


class WrittenCommands(unittest.TestCase):
    def texts(self):
        return [KIT / 'START.md', *sorted(ROLES.glob('*.md')), *skill_files()]

    def test_commands_start_with_a_command_the_tool_knows(self):
        known = subcommands()
        found = 0
        for path in self.texts():
            for span in command_spans(path):
                found += 1
                words = span.split()
                with self.subTest(file=path.relative_to(KIT).as_posix(), command=span):
                    self.assertIn(words[0], known)
                    parser, actions, required = known[words[0]]
                    if actions and required:
                        self.assertGreater(len(words), 1, 'the command needs an action')
                        self.assertIn(words[1], actions, f'unknown action {words[1]} of {words[0]}')
                    if actions and len(words) > 1 and words[1] in actions:
                        parser = actions[words[1]]
                    for option in re.findall(r'(?<!\S)(--[a-z][a-z-]*)', span):
                        self.assertIn(option, options_of(parser), f'{option} is not an option of {words[0]}')
        self.assertGreater(found, 10)

    def test_standalone_options_exist_somewhere(self):
        known = subcommands()
        every = set()
        for parser, actions, _ in known.values():
            every |= options_of(parser)
            for child in (actions or {}).values():
                every |= options_of(child)
        for path in self.texts():
            for span in re.findall(r'`(--[a-z][a-z-]*)', path.read_text(encoding='utf-8')):
                with self.subTest(file=path.name, option=span):
                    self.assertIn(span, every)

    def test_what_is_listed_as_gone_is_not_in_the_tool(self):
        # base.GONE_* is what validate, next and migrate report as a call of an older method: it must never name what V9 has.
        known = subcommands()
        for command in base.GONE_COMMANDS:
            self.assertNotIn(command, known)
        for command, forms in base.GONE_FORMS.items():
            self.assertIn(command, known)
            for form in forms:
                self.assertNotIn(form, known[command][1] or {}, f'{command} {form}')
        for command, options in base.GONE_OPTIONS.items():
            self.assertIn(command, known)
            parser, actions, _ = known[command]
            every = options_of(parser).union(*(options_of(child) for child in (actions or {}).values()))
            for option in options:
                self.assertNotIn(option, every, f'{command} {option}')

    def test_reference_commands_are_known(self):
        known = subcommands()
        text = (KIT / 'docs' / 'reference.md').read_text(encoding='utf-8')
        blocks = re.findall(r'^```\n(.*?)^```', text, flags=re.S | re.M)
        for block in blocks:
            for line in block.splitlines():
                for part in re.split(r'\s{3,}', line.strip()):
                    word = part.split()[0] if part.split() else ''
                    if not re.fullmatch(r'[a-z][a-z-]*', word):
                        continue
                    with self.subTest(command=part):
                        self.assertIn(word, known)


if __name__ == '__main__':
    unittest.main()
