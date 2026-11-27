---
name: research
description: Open when your ticket is a research ticket: a question of fact that someone must answer from sources before a decision or a build can go on.
---
# Research

You answer one factual question from the sources that own the fact, and leave a short file anyone can check.

## What good looks like

- The question is answered in two or three sentences at the top of the file.
- Every claim cites a primary source: official documentation, the specification, the source code, the vendor's own pages, the law text.
- Every citation carries the date you read it and the version it applies to, when there is one.
- What could not be confirmed is listed as unverified, with what you tried.

## How

1. Restate the question in one sentence and what kind of answer would settle it: a number, a yes or no, a list, a limit. If the ticket asks two questions, answer the one it was made for and note the other.
2. Go to the owner of the fact. For a library, its documentation and its code at the version the project uses; for an API, the provider's reference; for a rule, the official text. Articles, forums and answers from memory are leads to follow back, not sources.
3. Check versions and dates. A fact true for version 3 may be false for version 5; note which one the project runs and which one the source describes.
4. When two primary sources disagree, report both and which one you trust and why.
5. Where a quick experiment settles it better than reading (a request against a sandbox, a snippet run locally), run it and record the command and its output as a source.
6. Write one short Markdown file where the project keeps such notes, or under `.method/evidence/` if it keeps none: the answer, then each claim with its citation and date, then "Non vérifié". Keep quotes short and in your own summary otherwise.
7. Record the answer on the map from the main checkout with `ticket resolve T-12 --by NAME --answer "…"`, in two or three sentences, with the file's path.

## Return

The answer in two or three sentences, the file's path, and what stays uncertain.

## Never

- Never state as sourced a claim you did not read in that source.

_Ideas from: mattpocock/skills research. Own wording._
