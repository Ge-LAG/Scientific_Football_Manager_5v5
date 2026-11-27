---
name: prototype
description: Open when your ticket is a prototype ticket: a question of how something should look or behave that is easier to answer by reacting to a rough version.
---
# Prototype

You build the cheapest thing that lets the question be answered by looking at it or playing with it, then you throw it away and keep only what it taught.

## What good looks like

- The artifact answers the ticket's question and nothing else.
- It starts with one command, or opens with a double click.
- Its state is visible at every moment, so a reaction can be precise.
- It is obviously throwaway, lives on its own branch, and never reaches the working branch.
- What it showed is written in the ticket's answer.

## How

1. Name the question, and pick the shape it calls for:
   - **Logic or state** ("does this flow of states make sense?", "what happens when two edits cross?"): one runnable file, typically a single HTML page or script, with buttons that drive the model and a few guided scenarios through the awkward cases.
   - **Interface** ("which layout serves this job?"): two or three clearly different variants on one page, switched by a control or a URL parameter. Different means a different idea, not a different color.
   If the question is unclear and nobody can say, choose from the code it touches and write your assumption at the top.
2. Cut a throwaway branch and name the files so nobody mistakes them for product code.
3. Keep it rough: no tests, no persistence (memory only, or a scratch file named as such), no error handling beyond what keeps it running, no polish.
4. Show the full state after every action or variant switch: the current values, the transitions taken, the data on screen.
5. Write the one command to run it at the top of the file and in your report.
6. Try it yourself. Note what each variant or scenario reveals: what feels wrong, what breaks, what is clearly better.
7. Commit it on the throwaway branch. From the main checkout, record what it showed with `ticket resolve T-12 --by NAME --answer "…"`: the question, what each variant revealed, any reaction collected, and the branch name.

## Return

The answer in two or three sentences, the branch and the command to run it, and what stays open for the orchestrator to decide.

_Ideas from: mattpocock/skills prototype. Own wording._
