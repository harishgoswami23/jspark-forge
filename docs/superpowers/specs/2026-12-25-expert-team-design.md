# The expert team: a make run staffed like a strong IT department

Date: 2026-12-25. Status: design. The owner chose the direction; details marked "my call" are Claude's.
Builds on `docs/superpowers/specs/2026-12-25-make-design.md` (branch `dev/make`, pull request 22).

## Intent and why

The owner [2026-12-25]: "What about the whole IT team of experts? Including cyber security", then: "make best team
of experts. I don't need an average team."

A make run today has four roles: planner, builders, one general reviewer, automatic test checks
(`scripts/lib/make-plan.js` `buildGraph`). Nobody checks security, the data model, how the app runs, how it looks,
or whether what was built is what the idea asked for. The owner wants a whole team, and a strong one.

## What "best, not average" means here (my calls)

An average expert review is a general read with general advice. These seven rules are what make this team better,
and each is something JSPARK Forge can check or the charter can demand:

1. **A charter per expert, not a general brief.** Each expert has its own agent file with what it is responsible
   for, the named method it works by, and what it must never wave through.
2. **Evidence or it is not a finding.** Every finding carries `file:line`, the concrete failure (input, then the wrong
   result), and proof: a command and its output, a failing test, a request and its answer, or a screenshot. A claim
   without proof is filed as "not verified" and never counts as High.
3. **Twice in a run.** The experts whose mistakes are cheapest to fix on paper (architect, security, product owner,
   database) read the plan before anything is built. All experts read the code after it is built.
4. **Against the running app, not only the code.** QA, security, UX and performance work on the app that the app
   step started, on its local address only.
5. **Independent.** Experts cannot edit files (as the reviewer today), run on the strongest model, and do not see each
   other's findings.
6. **One voice at the end.** A tech lead merges the findings: removes doubles, settles contradictions between experts
   (and writes which side won and why), ranks them. Builders get one list.
7. **Never "clean" when it is not.** After the fixes, the lead checks again, once, by running each proof. Anything High
   that is still open makes the run end "done with open findings", named in the summary and on the board.

## The team

Existing: planner, builder, reviewer (code quality and correctness), checker.

New helpers (agent files in `agents/`, all read-only, strongest model):

| Helper | Responsible for | Method it must follow | On the plan | On the code | On the running app |
|---|---|---|---|---|---|
| `architect` | Structure, boundaries, stack choice, what will be hard to change later | Names each quality the idea needs (scale, change, failure) and where the structure serves or blocks it | yes | yes | |
| `security` | Threats, sign-in and permissions, input handling, secrets, dependencies, data exposure | STRIDE threat model on the plan; OWASP ASVS and Top 10 on the code; runs the stack's dependency audit; probes the local app | yes | yes | yes |
| `product` | That what is built is what the idea asked for; acceptance of each requirement | A table: each requirement in the idea and spec, met / partly / not, with where | yes | | yes |
| `database` | Schema, keys, indexes, migrations, data loss on change | Reads every migration and query path; names the query that will be slow or wrong | yes | yes | |
| `qa` | Behaviour from a user's side: flows, edge cases, error states | Writes test cases from the spec, runs them against the app (Playwright when there), reports each as pass or fail with steps | | | yes |
| `devops` | Build, start, configuration, logs, health, what breaks on another machine | Follows the README on a clean copy; twelve-factor points that apply | | yes | |
| `performance` | Slow paths, memory, bundle and load size | Measures (timings, sizes) before it claims; names the measured number | | yes | yes |
| `ux` | Screens, wording, accessibility | 17 criteria of WCAG 2.1 AA on the screenshots and the page; loads the frontend-design and brand skills | | | yes |
| `writer` | README, setup steps, user-facing docs | Follows the docs as a new person; each missing or wrong step is a finding | | yes | |
| `lead` | Merging findings into one ranked list; settling contradictions; the final check | Never adds findings of its own without proof; keeps every expert's finding traceable | merges | merges | merges |

Ten new helpers; with the four existing ones the team is fourteen roles.

## Who works on a given run

- The planner writes into `tracks.json` an `experts` object: for each expert `true`, or `false` with a `why` (one
  line). Default when absent: all on.
- JSPARK Forge switches some off by fact, and says so: `database` when the planner says there is no stored data;
  `ux`, `qa`'s browser cases and `performance`'s page checks when there is no `app.url`.
- `security`, `product` and `lead` cannot be switched off by the planner (`checkTracks` refuses). For `product`:
  never off for the planner; lean leaves product out and the summary says so.
- Every expert that did not work is listed in the summary with the reason. No silent skips.

## The flow

```
<name>-plan    plan (planner)
               -> check-plan (gate)
               -> plan-architect | plan-security | plan-product | plan-database     (side by side)
               -> plan-lead (lead: one list)  -> plan-revise (planner works on it)  -> check-plan-2 (gate)
<name>-build   build-<track> x N  -> install -> tests                                (as today)
               -> code review, side by side: review | security | architect | database | devops | performance | writer
               -> code-lead (one list) -> fix-review (builder) -> tests-final
               -> app (started, answers, screenshots)
               -> live review, side by side: qa | security-live | ux | product-live | performance-live
               -> live-lead (one list; also re-checks the code findings) -> fix-live (builder)
               -> tests-last (gate) -> app-final (the app is started again from the fixed code)
               -> verify (lead: which findings are still open)  -> make finish
```

- `max_parallel` stays 3 (my call: the plan-usage cap; raising it is one line later).
- A stage with no expert switched on is left out of the graph.
- `app-final` starts the app again, so it must stop the app that `app` left running: new field on an app step,
  `- replaces: <app step>` (stopped only when it is still that app, `app-step.js` `owns`).
- Graph size: 40 working steps and 22 on standby for a web app with the whole team (two tracks, with an install).

## Findings: one format, checked by JSPARK Forge

Each expert writes `.jspark-forge/make/<name>/findings/<stage>-<expert>.json`:

```json
{ "expert": "security", "stage": "code", "verdict": "one line",
  "findings": [ { "id": "SEC-1", "severity": "high", "title": "...", "where": "src/api/notes.js:41",
                  "failure": "a signed-in user reads another user's note by id",
                  "proof": "curl ... returned 200 with the other user's note", "fix": "check the owner in the query",
                  "verified": true } ],
  "checked": ["what was looked at and found fine, one line each"],
  "not_checked": ["what could not be checked, and why"] }
```

A gate after each expert step (`make check-findings <name> <stage> <expert>`) refuses a file that: is not valid; has
a finding without `where`, `failure` or `fix`; has a `high` finding with `verified: false` or an empty `proof`; has
an empty `checked` and an empty `findings` (an expert that looked at nothing). A refusal goes back to the same expert
(fix round, at most 2).

The lead writes `findings/<stage>.json`: every finding with its sources, the merged severity, contradictions and how
they were settled, and the order to fix them in. `verify` writes `findings/open.json`.

## What is enforced and what is asked

Enforced by JSPARK Forge: the shape and evidence rule of each findings file; that every expert switched on has a
file before the lead runs; that `security` and `lead` ran, and `product` in a full team (never off for the planner;
lean leaves product out and the summary says so); that open High findings set "done with open findings"; that experts
work through helpers of their own kind (the existing helper evidence check).

Asked for, not enforced: that the method in a charter was followed in depth; that the security probe stays on the
run's own local address (it is told so, and told never to touch another host); that a "proof" is true.

## The board and the summary

- The board: a team panel (each expert: waiting, working, done, skipped with the reason), and findings counted by
  severity and state (open, fixed, not verified). Built with the frontend-design and jspark-brand skills, checked on
  a screenshot.
- `summary.md` and the pull request body: who worked and who did not and why; findings by expert and severity; each
  open finding; contradictions the lead settled.

## Security of the security expert

- It never runs against anything but `app.url` of this run (local address by the existing url rule).
- Its dependency audit is a read: `npm audit`, `pip-audit`, `cargo audit` and the like when present; nothing is
  installed for it.
- Its findings can hold working attack input against the user's own app. They stay in the project; in `summary.md`
  (which becomes the pull request body) High security findings appear with title and place only, not the proof.

## Non-goals

- Experts that write product code. Builders fix; experts judge.
- Compliance sign-off (SOC 2, ISO, GDPR as a legal matter). The security expert names risks; it certifies nothing.
- Penetration testing of anything not started by this run.
- Experts in plain `/jspark-forge:build` graphs by default. The helpers exist and any graph may name them; only
  make generates the full team.

## Cost, stated

Each expert is a helper run on the strongest model, some twice or three times. A run with the whole team is
several times the tokens and time of a run today. `make start --team lean` (my call) keeps today's four roles plus
`security`; the default is the whole team, as the owner asked.

## Constraints from the code as it is

- Helper names are a closed set: `scripts/lib/graph.js:6` (`HELPERS`), tested in `tests/agents.test.js`; the model
  per helper is in each `agents/<name>.md` front matter.
- The build graph is written from `tracks.json` only (`scripts/lib/make-plan.js` `buildGraph`): same input, same graph.
- A builder's commit may not change briefs, graphs or the tracks file (`scripts/lib/worktree.js` `accept`); experts
  do not commit at all, so findings files are written in the main copy. They are not committed, because they can hold
  working attack input against the user's own app.
- An expert has no edit tools, so it cannot write its findings file itself: it ends its report with the JSON, and
  Claude (the runner) saves it with the Write tool, then `make check-findings <name> <stage> <expert>` checks the
  file. Settled in the plan: experts get no Write tool.

## Risks

- More experts mean more findings that contradict each other; the lead is the answer, and its mistakes are now the
  run's mistakes.
- The evidence rule can be met with invented proof. The re-check after fixes and the QA run against the real app are
  the counterweight; it is not a guarantee.
- Cost, above.

## Added by the owner after the plan (2026-12-25)

The owner: "QA & bug finding should be done within the scope".

- The scope of a run is its idea, `spec.md` and `plan.md`, and what was built from them. A finding is a defect, a risk
  or a gap in that.
- Something the idea did not ask for is not a finding: it goes to the list `out_of_scope`, is shown in the summary as a
  suggestion, and is never worked on.
- A real bug or security weakness in what was built is in scope also when no requirement names it.
- The QA expert finds bugs in two passes: test cases from the spec, then a bug hunt with a fixed list.

The owner: "AI models keep finding bugs in one another". So a run ends.

- The stages are fixed: plan, code, running app, one last check. No expert asks for another round.
- The last check (the lead) decides only on findings already listed and adds none; something new is a line "seen late:"
  under `out_of_scope`.
- A finding without proof never rises above low.
- A failed check gets at most 2 fix rounds.
- Only an open high finding ends a run "done with open findings" (as built, so does a findings list that cannot be
  read, since nothing in it was checked).
