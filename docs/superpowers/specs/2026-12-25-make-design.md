# Make: from an idea to a running app, built by a team

Date: 2026-12-25. Status: design, approach chosen by the owner; details below marked "my call" are Claude's.

## Intent and why

The owner [2026-12-25]: "everything must be automated to speed up the development. We are becoming the bottleneck."
After approvals were switched off (v0.9.0), the owner chose to build "the first two together":

1. **Idea to running app.** The person types an idea in plain words. JSPARK Forge turns it into a spec and a staged
   plan, builds it without them, and ends with the app running on their machine.
2. **A team, not one assistant.** Several builders work at the same time, with a reviewer and a tester, and a board
   that shows who is doing what.

The owner chose where "done" ends: **running on my machine** (a local link plus a pull request), not deployed.

## Goals

- One command: `/jspark-forge:make <idea>`, in an empty folder or an existing project.
- No questions during the run. What the planner had to assume is written down and listed at the end.
- Builders that run side by side never share a working copy of the code.
- Every stage is on the build-graph record: it survives a crash, a usage limit and a new session, as graphs do today.
- A board the person can leave open: stages, who is on each, time and tokens so far, the app's link when it is up.
- The end: tests pass, an independent review was done and its findings fixed, the app answers on its local address,
  screenshots are saved, and a pull request is open when the project has a GitHub remote.

## Non-goals

- Deploying, or choosing a host.
- More than one make run in a project at a time (first version).
- A new runner outside Claude Code. Claude still runs the loop; JSPARK Forge keeps the record and the checks.
- Choosing the tech stack by rule. The planner chooses and writes the reason; an existing project keeps its stack.

## Anti-goals (a failure even if it "works")

- A run that ends "done" with failing tests, or with an app that does not start.
- Two builders changing the same files in one working copy.
- A board that shows anything other than what the record says.
- A wait for the person in the default mode (approvals off).
- Assumptions hidden inside the code instead of listed.

## Constraints (from the code as it is)

- A graph is fixed before its run (`scripts/lib/graph.js`, `docs/spec.md` 5.10). The number of builders is only
  known after planning. So a make run is **two graphs**: a small fixed one that plans, and a second one that JSPARK
  Forge writes from the plan.
- Step kinds today: agent, parallel, gate, human (`scripts/lib/graph.js:5`); helpers: planner, reviewer, builder,
  checker (`:6`); `max_parallel` 1 to 8 (`:58`); a gate command is one simple command of at most 200 characters (`:78`).
- JSPARK Forge hands out work; it cannot stop Claude doing something else. What is enforced and what is only asked
  for must be said, as the README does for graphs today.
- With `- approvals: on`, a generated graph needs `TRUST GRAPH` like any other; make then waits there, by design.
- UI rule: the board is something a user sees, so it is built with the frontend-design and jspark-brand skills.

## Approaches

| | What | Trade-off |
|---|---|---|
| **A. On top of build graphs (chosen)** | A command and skill; the planner writes spec, plan and a tracks file; JSPARK Forge writes the build graph from it and the existing runner runs it | Reuses record, gates, resume, usage cap. New: generator, separate working copies, board, app step |
| B. A runner outside Claude Code | JSPARK Forge starts several Claude processes itself | Independent of one session, but a second system to keep alive, new ways to fail, fast usage burn |
| C. Instructions only | A skill that tells Claude to plan, split and build | Quick, but nothing is checked or recorded |

The owner said "go ahead" to A.

## The design

### 1. The flow

```
/jspark-forge:make <idea>
  -> make start        idea saved; git repo made if there is none; graph <name>-plan written and started; board opened
  -> <name>-plan       plan (planner)  ->  check-plan (gate: the tracks file is valid)
  -> make graph        JSPARK Forge writes <name>-build from the tracks file and starts it
  -> <name>-build      build-<track> x N (builders, own working copies, up to 3 at once)
                       -> tests (gate) -> review (reviewer) -> fix-review (builder) -> tests-final (gate)
                       -> app (the app is started and answers; screenshots)
  -> make finish       pull request when there is a remote; summary: link, screenshots, assumptions, cost
```

`<name>` is a short slug made from the idea (my call: first words, at most 24 characters, made unique).

### 2. What the planner writes

Into `.jspark-forge/make/<name>/`:

- `spec.md`: what is built and for whom, with a section **Assumptions** (each one line: what was assumed and why).
- `plan.md`: the tasks, grouped into tracks.
- `tracks.json`, the only file JSPARK Forge reads:

```json
{
  "app":   { "install": "npm install", "test": "npm test", "start": "npm run dev", "url": "http://localhost:3000" },
  "tracks": [
    { "id": "core", "title": "Data and rules", "can_change": ["src/core/**", "tests/core/**"], "after": [] },
    { "id": "ui",   "title": "Screens",        "can_change": ["src/ui/**"],                     "after": ["core"] }
  ],
  "assumptions": ["Single user, no sign-in: the idea names no accounts."]
}
```

Rules JSPARK Forge checks (the `check-plan` gate, and again in `make graph`):

- 1 to 6 tracks; ids as graph step ids; `after` names existing tracks, no cycle.
- Two tracks that can run at the same time must not have overlapping `can_change` (compared as path prefixes before
  the first wildcard; when it cannot tell, it counts as overlapping and the planner must add an `after`).
- `install`, `test`, `start` are each one simple command by the gate rule; `url` is `http://localhost` or
  `http://127.0.0.1` with a port. `start` and `url` may be absent (a library or a command-line tool): then the app
  step runs `test` only and says so.
- A brief exists for each track: `.jspark-forge/briefs/<name>-<id>.md`, in the brief template's shape.

The first track with no `after` sets the project up (scaffold, dependencies, a first passing test) when the folder is
empty; the planner is told so.

### 3. The generated graph

Written by `make graph` to `.jspark-forge/graphs/<name>-build.md`, from the tracks file only (same input, same
graph). `max_parallel: 3` (my call; the plan-usage cap still applies). Tracks with the same `after` set form a
`parallel` step. No human steps: there is nobody to wait for. With approvals on, the person sees the commands in the
usual `TRUST GRAPH` message.

### 4. Separate working copies (new step field `- worktree: yes`)

For an agent step that carries it:

- At hand-out, JSPARK Forge creates a git worktree at `.jspark-forge/worktrees/<graph>-<step>` on a new branch
  `forge/<graph>/<step>`, starting from the run's branch as it is then, and prints its path in the hand-out. The
  folder is added to `.git/info/exclude`.
- The builder works and commits only there. Its brief says: before reporting, rebase onto the run's branch.
- At `graph done`, JSPARK Forge accepts the step only if its commit descends from the run branch's head, and then
  moves the run branch forward to it (fast-forward only). If the branch has moved on, the report is refused with
  "rebase onto <branch> and report again": JSPARK Forge never resolves a conflict itself.
- The worktree is removed when the step is done; kept, and named, when it failed.

Enforced: the fast-forward check and the branch move. Asked for: that the builder stays inside its worktree and its
`can_change` (as today for briefs).

### 5. The app step (new step kind `app`)

Fields: `start:` (one simple command), `url:`, optional `shots:` (paths under the url, default `/`).

- JSPARK Forge starts the command itself in the background with its output in a log, and waits up to 120 s for the
  url to answer with a status below 500. It records the process id, the port and the time.
- Screenshots, best effort: when Playwright is available in the project or through `npx`, one PNG per `shots` path
  into `.jspark-forge/make/<name>/shots/`; when not, the step says "no screenshots: Playwright not found" and still
  passes on the url check.
- Fails with the last log lines when the command exits early or the url never answers.
- The app is left running at the end (that is the deliverable). `make stop <name>` stops it; a new session's status
  line says it is still running.
- The block list applies to `start` as it does to gate commands.

### 6. The board

- One static file, `.jspark-forge/board.html`, rewritten by JSPARK Forge on every change of a graph's record. It
  reloads itself every 5 seconds. No server, no network, no script that reads anything else.
- Shows every open graph: columns Waiting, Working, Done, Failed; one card per step with its helper, how long, and
  tokens where known; a header with the idea, total time and tokens, and the app's link once the app step passed;
  the list of assumptions; for a failed step its reason.
- Built with the frontend-design and jspark-brand skills; checked on a real screenshot.
- Opened once in the default browser by `make start` (my call); its path is always printed.
- It also serves plain `/jspark-forge:build` runs.

### 7. The command surface

- Skill `skills/make/SKILL.md`: the loop for Claude (start, run the plan graph, `make graph`, run the build graph,
  `make finish`), written like `skills/build/SKILL.md`.
- `forge.js make start|check|graph|status|finish|stop <name>`.
- `make finish`: prints the summary (app link, screenshots, assumptions, review verdict, time and tokens) and the
  exact `git push` and `gh pr create` commands when a GitHub remote exists; Claude runs them. Asked for, not enforced.
- An empty folder: `make start` runs `git init` and makes a first empty commit (worktrees need one).

### 8. Failure and resume

- Everything is graph state, so a cut-off run resumes with the existing resume and `graph next`.
- A failed track: the run stops as graphs do today; other tracks already handed out finish. `graph rerun` hands the
  track out again on its kept worktree.
- A plan that fails `check-plan`: the gate's output names each problem; the skill tells Claude to send it back to the
  planner (at most 2 times, then stop and say so).

## What is left to the builder

- The exact wording of messages; file layout inside `scripts/lib/` (suggested: `make.js`, `worktree.js`, `board.js`,
  `app-step.js`).
- How the board's HTML is generated (a template string is enough).
- Tests: unit tests for the tracks check, the generator (same input, same graph), the worktree accept and refuse
  paths with real temporary git repos, the app step with a tiny Node server, the board from a record.

## Risks, stated

- Parallel builders multiply token use.
- A product from one sentence is only as good as the assumptions; they are listed, not asked.
- JSPARK Forge cannot force a builder to stay in its worktree; the fast-forward check catches a builder that did not
  commit there, not one that also edited the main copy.
- An app left running holds a port until `make stop` or a restart.

## Settled after the builder check (2026-12-25)

A reviewer read this design as the builder who must plan from it and asked ten questions. All were settled by Claude
(my calls); where they differ from the text above, this section wins.

1. **The run's branch.** `make start` creates and checks out `make/<name>` from the commit the person is on, and
   remembers that starting branch. Worktrees start from `make/<name>` and only it is moved forward. The pull request
   is `make/<name>` into the starting branch.
2. **Who rebases.** JSPARK Forge does, mechanically: at `graph done` for a worktree step whose commit does not sit on
   the run branch's head, it runs `git rebase` in that worktree itself. Clean: it then fast-forwards as designed.
   Conflicts: it aborts the rebase, fails the step with the conflicting files as the reason, and keeps the worktree;
   the fix round (point 3) hands it to a new builder with that reason. Tests after a rebase are the `tests` gate's job.
3. **A failed check gets fix rounds (new gate field `- on_fail: <agent step>`, with `- fix_rounds:` 1 to 3, default 2).**
   When such a gate fails, the run does not stop: the named step is handed out with the gate's failing output, then
   the gate runs again. After the last round it fails and the run stops as today. Every run stays in the record. The
   same field on an agent step with `worktree: yes` covers a rebase conflict. The generated graph uses it on
   `check-plan` (fix step: planner), on each build step, on `tests`, `tests-final` and `app` (fix step: builder).
   A gate without `on_fail` behaves exactly as today.
4. **Review that is not clean.** `review` gives `verdict` and `findings`; `fix-review` (builder) works on them;
   `tests-final` runs; `review-2` (reviewer) checks only whether the findings were fixed and gives `open_findings`.
   The run then ends either "done" or "done with open findings", and the summary and the board list them. It is never
   reported as clean when it is not.
5. **What builders can see.** Before the build graph starts, `make graph` itself commits to the run branch:
   `.jspark-forge/make/<name>/spec.md`, `plan.md`, `tracks.json`, the briefs and the two graph files (added by path,
   whatever the ignore file says). So they are in every worktree and in the pull request. Screenshots, logs and the
   board stay local.
6. **Install.** `tracks.json` gains `app.manifest` (for example `package.json`). JSPARK Forge runs `install` right
   after creating a worktree, and in the main copy as an `install` gate before `tests`, whenever the manifest file
   exists there; when it does not (an empty project's first track), install is skipped and said. A failed install
   fails the step.
7. **The main copy.** `make start` refuses when the working copy has uncommitted changes, lists them, and the skill
   tells Claude to commit them first with a plain message and start again (no question to the person). A folder
   that is not in git: `git init` and a first commit of everything there (the ignore file is respected). An empty
   folder: an empty first commit.
8. **The board and a make record.** A make run has its own record, `.jspark-forge/state/make-<name>.json` (idea,
   run branch, starting branch, both graph names, app address and process id, assumptions, open findings, start and
   end times). The board shows each make run with both its graphs until `make stop <name>`, also after it finished,
   and below them any other open graph.
9. **A repo JSPARK Forge treats as one being reviewed.** `make start` refuses with one line naming
   `/jspark-forge:init --mine`. It never marks a repo as the person's own by itself.
10. **Hooks inside a worktree.** Required: the block list and the decisions shown before an edit apply to a file
    under `.jspark-forge/worktrees/<x>/` exactly as to the same path in the main copy. The plan's first task verifies
    how the hooks find the project today and adds the mapping if it is missing, with a test.
