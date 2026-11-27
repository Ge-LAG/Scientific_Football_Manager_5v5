# Sources · METHOD V9

Read on 26 November 2026. No text of any source is reproduced in this kit: every skill and guide is written in its own words. The ideas are credited here and at the foot of each skill.

## Measured on our own projects

- The V8.1 kit: 37 pages of guides, 74 commands and sub-commands, 273 points where the tool refuses or stops.
- Control-Guard, 18 cycles from 10 to 26 November 2026 under METHOD V7.1.1, every role on Claude Opus 5.5: commit history, `cycles.json` and the PO's status page. One project, one model: enough to see what the route cost, not to compare with its absence.

## Skill collections

| Source | What V9 takes from it |
|---|---|
| [mattpocock/skills](https://github.com/mattpocock/skills), version 1.3.2 | Wayfinder: one map of tickets sized for a session, what is unclear, what is out of scope, naming things by their title. `grilling`: every ready question per round, each with a recommended answer. `to-tickets`: vertical slices. `tdd`, `diagnosing-bugs`, `code-review`, `research`, `prototype`, `implement-spec`, `retro`, `wizard`. Its stance: small composable skills rather than a framework that owns the process |
| [obra/superpowers](https://github.com/obra/superpowers), version 7.0.2 | Naming the model in each hand-over; four return states; a report is a claim; no small model as reviewer; change something after a failure. Its texts are not taken: its main skills run to 1,500–3,000 words with hard gates, and its author reports token cost as the most common complaint |
| [anthropics/skills](https://github.com/anthropics/skills) | `frontend-design`, `webapp-testing` |
| [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills), [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser) | `web-design-guidelines`; driving a page through its text structure |
| [getsentry/skills](https://github.com/getsentry/skills) | `find-bugs`, `security-review`: report only what is confirmed |
| [trailofbits/skills](https://github.com/trailofbits/skills) | The approach of `differential-review`. Its licence is share-alike: approach only |
| [EveryInc/compound-engineering-plugin](https://github.com/EveryInc/compound-engineering-plugin) | `ce-compound`: store a lesson in its cheapest durable form |
| [github/spec-kit](https://github.com/github/spec-kit) | `clarify`: few questions, each with a recommended answer |

Reviewed and not taken, because each is a complete method with its own route: spec-kit as a whole, [BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD), [gstack](https://github.com/garrytan/gstack), [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills).

## Evidence behind the design

- [Vercel, 27 January 2026](https://vercel.com/blog/agents-md-outperforms-skills-in-our-agent-evals), on its own test suite: a skill left to the agent was never opened in 56% of cases and scored like no documentation (53%); with an explicit instruction, 79%. Figures checked on the page. Hence: the orchestrator names the skills, and nothing essential lives in one.
- [Anthropic, optimizing for cost and intelligence](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence), measured in October and November 2026 and presented as indicative: a frontier orchestrator with mid-tier sub-agents scored about the same as the frontier model alone for about a third less; with small sub-agents the score fell (0.83 to 0.68 on a defect search; 72.1% to 68.8% on 134 coding tasks, for 30% less). Work made of one dependent chain, or fitting one context, did better without delegation. The page was read partly through summaries: check the figures again before quoting them elsewhere.
- [gstack-evals](https://github.com/garrytan/gstack-evals), kept by gstack's author: reports no measurable difference between skill packs on Claude Opus 5.5, and notes that opening a skill is not solving more tasks. Hence: the pilot records, skill by skill, whether it was opened and what it changed.
- Superpowers' own release notes: removing the rebuttal prose from its test-first skill lowered compliance from 8 to 5 runs in 10. Hence: that discipline is given to the tool (rules 1 and 3), not to prose.

## Not verified

- Which tools read `SKILL.md` and give each sub-agent its own model comes from each vendor's documentation. Nothing was run. Nothing was found for DeepSeek Harness.
- The tiers of `models.json` and the notes of `harnesses.json` are carried from the V8 registries, dated 11 November 2026: a dated reading of public leaderboards and vendor documentation, not the result of our own runs.
