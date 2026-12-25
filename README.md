<p align="center">
  <a href="https://github.com/harishgoswami23/jspark-forge">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/jspark-ai-logo-dark.jpeg">
      <img alt="JSPARK AI" src="assets/jspark-ai-logo-light.jpeg" width="360">
    </picture>
  </a>
</p>

# JSPARK Forge

**Claude Code forgets. JSPARK Forge doesn't. Open Claude Code and pick up where you left off in 30 seconds.**

**New: give it an idea and get a running app, built and checked by a team of 14 AI helpers.**

*Rules enforced by hooks, not by hoping Claude remembers.*

A Claude Code based coding tool for non-technical founders: it is a plugin for Claude Code, so you can build software
without being a coder and without losing your place. Built for Claude Code, by JSPARK AI. Free and open source (MIT).

> **Plan-limit saves need a plan that reports usage: Claude Pro, Max, Ultra or Team** (Team: observed, re-checked
> each release). Claude Code shares plan usage (5-hour and weekly limits) only with plans that report it. On any plan, JSPARK Forge still saves before the context limit and after every
> step, and `/jspark-forge:handoff` saves on demand.

## A team, not one assistant

Type `/jspark-forge:make <your idea>`. A planner writes the spec and the plan, builders write the code side by side,
and 10 experts read the work at 3 stages: the plan, the code, and the running app.

- **The team:** architect, security, product, database, QA, DevOps, performance, UX, writer and a tech lead, with the
  planner, builders, reviewer and checker. The experts can read and run, never edit.
- **Findings need proof.** A finding without evidence is refused and goes back to the expert who wrote it.
- **Findings stay in scope.** Bugs in what was built get fixed. Wishes for more are listed as suggestions and left alone.
- **A run ends.** Fixed stages, at most 2 fix rounds, one last check. Only an open high finding ends a run
  "done with open findings".
- **You watch it on a board,** and at the end the app is running on your machine. Details: [Make](#make-from-an-idea-to-a-running-app).

<p align="center"><img alt="The build board of a make run fills up: experts move from waiting to done, findings are counted, and at the end a button opens the running app" src="assets/demo-make-team.gif" width="820"></p>
<p align="center"><em>A real run, not an illustration: the board of one make run, one frame per change. The idea was a tiny notes page.
54 steps in 104 minutes; 42 findings, 35 fixed, 0 high.</em></p>
<!-- Made by docs/launch/shoot_board_frames.js and docs/launch/make_team_gif.py from the board copies of that run. -->

## Pick up where you left off

<p align="center"><img alt="A Claude Code window is closed mid-task; a new session shows where the work stood and carries on" src="assets/demo-resume.gif" width="820"></p>
<p align="center"><em>An illustration of the flow, with the words JSPARK Forge prints. Not a screen recording.</em></p>
<!-- The GIF is made by docs/launch/make_demo_gif.py. To replace it with a real screen recording: docs/demo-gif-script.md. -->

---

## What it does

1. **Saves where you are, all the time.** A one-page handoff (task, step, next action, what was running, what is
   waiting on you) is rewritten on every save trigger below. The task is your last real request (not "go on", and not a
   helper's report); the four requests before it and the end of Claude's last reply are kept, work in another git
   project is named ("Also worked in"), and step progress is read from Claude Code's task tools as well as the plan.
   It counts the files not committed (an untracked folder counts every file in it, up to 2000) and says when a repo
   has no commits yet. Resuming a session never wipes the history.
2. **Shows it back after any cutoff, and asks first.** Open Claude Code again: JSPARK Forge shows where you were and
   asks "Continue?" before picking the old task back up. No command to type. If your first message already says
   "continue", it does not ask a second time. If the last session was cut off by a crash
   or a power cut, it also says so and tells Claude to check what was half done first (see "When it saves").
3. **Blocks dangerous actions.** A published list, enforced by hooks. It never stops a session to ask you: the worst
   are refused with the safer way to do it, the rest run and are logged (or wait for a typed confirmation, if you
   switch approvals on).
4. **Keeps a short action log** for the step that was cut off (7 days, then a one-paragraph summary per day).
5. **Keeps Claude grounded, and short.** Two rules at every session start. Grounding: cite the file and line, say
   "not found" otherwise, never describe code it has not read. Short by default: lead with the answer, bullets or a
   table for lists, one line of explanation unless you ask for more, and always the warnings, risks, decisions and
   blockers. `- short-answers: off` switches the second one off.
6. **Keeps open questions in sight.** A question Claude asks you that holds up work stays on a "waiting on you" list
   until you answer it: in the status line (`⏳ 2 waiting on you · oldest 14h`), first thing at the next session
   start, and in the handoff, so a cutoff cannot bury it. A question can say what it blocks and whether the answer can
   be undone, and shows `blocks launch item: <title>` when it names an item on your launch list. After you answer,
   Claude offers to record the answer as a decision.
7. **Keeps a local copy of every page Claude publishes.** A link can stop working when you change account; a file
   does not. In your own projects the page's file is copied into `.jspark-forge/artifacts/` and listed in
   `.jspark-forge/artifacts.md` with its link. A page published without a file is listed as having no copy, and Claude
   is told to save it. Session start and `/jspark-forge:check` list pages whose copy is missing. Claude is warned when
   it writes a document into a temporary folder, and once a day session start lists up to 5 such documents that are
   not in the project. The copies stay on your machine: they are not committed.

Your work stays on your machine. No telemetry. JSPARK Forge goes online only when `npm` installs the two servers (once, in the background, on
their first start) and when it adds two companions with `claude plugin install` (see Install).

## How JSPARK Forge differs

| | Claude Code alone | Method / workflow kits | Large all-in-one kits | **JSPARK Forge** |
|---|---|---|---|---|
| Back to work after a crash or limit from a one-page handoff, shown when you open Claude Code | Reopens the whole old conversation | No | Not as a core feature | **Yes** |
| Save forced at 95 % of context or plan usage | No | No | No | **Yes** (plan usage: Pro/Max/Ultra/Team) |
| Dangerous actions blocked by hooks, with a published list and typed override | Permission prompts only | Instructions Claude may forget | Varies, many hooks | **Yes, every hook documented** |
| Small: one job, a handful of hooks | n/a | Yes | No | **Yes** |

Beyond the handoff (where you were), JSPARK Forge keeps the **why** (decision memory), the **what and where** (a code
map, with codebase-memory-mcp), **long builds** that survive a cutoff (build graphs), and a **launch
list** against scope creep. It also has **guest mode** (review someone else's repo without writing anything into it),
**readonly sources** (keep an old system next to the new one, never edited) and a health check
(`/jspark-forge:doctor`). Each is described below.

## Decision memory (the why)

Decisions, rules and lessons for a project live in `.jspark-forge/decisions.md` (commit it to share with your team).
Each is one line, tied to the files it covers. Just before Claude edits one of those files, it sees the decisions that
touch it (as data, not orders). After a commit that settles a choice, or a plan you approve in plan mode, JSPARK Forge
offers *"Record the decision?"*; nothing is recorded without your yes. When a commit changes a covered file, the
decision is flagged for a look: at most once a day for each decision, and not in the 14 days after it was recorded or
verified.

- `/jspark-forge:decide` records, updates, verifies or retires a decision. To turn one into a hard block, it prints
  the line to add to `rules.md` (`forge.js decide --promote <id>`); it never edits `rules.md` itself.
- `/jspark-forge:decisions` lists what is on file. `/jspark-forge:check` asks whether each is still true.
- `/jspark-forge:handoff done` offers once to record the task's lasting lessons as decisions.

## Code map (the what and where)

[codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp) comes with JSPARK Forge, as a plugin server
(version 0.12.1, installed once with `npm` into `~/.claude/jspark-forge/engines/` in the background on the first start, then started by a small launcher). Claude can answer
"who calls X" and "what breaks if I change Y" from a map of your code instead of reading file after file. JSPARK Forge
keeps the map fresh in the background after commits, and adds how fresh each answer is ("as of <commit>"). Switch it
off with `- code-map: off` under `## Settings` in `rules.md`, or `JSPARK_FORGE_CODE_MAP=off`; then these features stay
quiet and everything else works. `/jspark-forge:doctor` reports whether the engine started.

Migrating from an old system listed as a readonly source (below)? Claude can index it as well, as its own map, and
answer "where is X in the old code?". Those answers are labelled **old code**, with the old system's commit; if the old
code changed since it was indexed, Claude is told to index it again first. It is never edited.

## Skills and briefs for your project

`/jspark-forge:new-skill <name>` creates a project skill from a checked template, and `/jspark-forge:new-brief <name>`
a brief (one job for one helper: goal, what it may and may not change, when it is done). Both are checked for missing
parts. `JSPARK-FORGE.md` in this repo is the whole method in plain words, for any AI tool.

## Database layout

`/jspark-forge:schema [table]` shows the tables, columns, keys and foreign keys your SQL migration files describe,
with the file and line each came from, the commit it was read at, and the decisions that touch each migration file.
It reads the files in `migrations/`, `db/migrations/`, `supabase/migrations/` or `prisma/migrations/` (one layout per
folder, never merged) and never connects to a database. What it cannot read is marked "uncertain", never guessed.

## Works best with superpowers

JSPARK Forge does not teach Claude *how* to build. [superpowers](https://github.com/obra/superpowers) by Jesse
Vincent (MIT) does: brainstorm, plan, test first, review, verify. **It is installed together with JSPARK Forge**: it is
a declared dependency, listed in the JSPARK Forge marketplace from its own repository (nothing is copied or changed).
The handoff then shows superpowers plan progress ("Task 3 of 8"). Who decides what: superpowers sets the method,
JSPARK Forge sets the guard rails (resume, block list, decisions, grounding), and your own instruction beats both.

Already had superpowers from another marketplace? Then it is installed twice and its skills show twice; JSPARK Forge
tells you once which copy to remove.

## Building a UI?

Most of the UI kit arrives by itself (see Install): **frontend-design** and **Chrome DevTools MCP** (so Claude sees
console errors, performance and layout shift) are added once in the background, and **Playwright MCP** (so Claude can
check its own screens) ships with JSPARK Forge and serves tools only in projects with a front end. Only one step is
yours, because it depends on the project. In your own React project, JSPARK Forge says one line, once, if it is
missing:

- **shadcn MCP** (React projects): `npx shadcn@4.23.0 mcp init --client claude`

**Having the skills is not the same as using them.** So in your own project with a front end, JSPARK Forge tells
Claude at every session start, and every helper that builds, plans or reviews, to load frontend-design and your brand
skill before it designs or changes anything a user sees, and to check the result on the real page. Name your brand
skill once with `- brand-skill: <name>` under `## Settings`: in `~/.claude/jspark-forge/rules.md` for every project,
or in a project's `rules.md` for that project. With none named, Claude is told to look for a brand skill among its
skills and to ask you before it chooses colours or a typeface itself. `- ui-skills: off` switches the rule off, and
`/jspark-forge:doctor` says which skills a project uses.

Then give the product its own brand rules and build screens through a checked path:
- **Brand skill:** copy `templates/brand-skill.md` to `skills/brand/SKILL.md` in your project and fill in colours,
  type, spacing, components and voice. Claude follows it for anything a user sees and ends with a screenshot check.
- **The `ui` build graph:** `/jspark-forge:build` with the `ui` template runs design direction (strongest model) →
  **you approve the look** → build → three checks that must pass (screens match the approved look; no accessibility
  violations axe can find, at phone and desktop width, light and dark; Lighthouse scores) → a design review → **your
  final approval**. The check files are ready to copy from `templates/ui/`. Choices and sources: `docs/ui-research.md`.

This makes good UI the default path, not luck. The look is still only as good as the direction you approve.

## Launch list

Keeps scope creep in sight before a launch. `/jspark-forge:launch` creates `.jspark-forge/launch.md` (commit it): a
launch date, 5 blank slots for what must work, a "Critical paths" line and an "After launch" list. Until that file
exists, JSPARK Forge does nothing here. Then, in your own projects only:

- each session starts with the launch date and the open and done items (titles are passed to Claude as data);
- a prompt that sounds like new scope ("can we add", "while we're at it", "add a new feature") gets one line suggesting
  `/jspark-forge:scope`, at most every 30 minutes, only when someone is at the keyboard, never at 95 % usage;
- `/jspark-forge:scope` shows the facts first (the list count, "this becomes #8", critical paths touched, and an
  estimate only after 10 finished items with dates), then asks: now, after launch, a smaller version, or drop;
- items that arrived with git are listed to you once; every change through JSPARK Forge is announced.

It never blocks anything.

## When it saves (published list)

1. Every message from you.
2. After any tool call that writes or edits a file.
3. Once a minute while Claude works without writing files (commands, helpers, a new branch).
4. After any commit Claude makes (a commit you make yourself is noticed at the next save).
5. When Claude finishes a reply.
6. Just before the conversation is compacted.
7. When the session ends.
8. At **80 %** of context or plan usage (quiet) and at **95 %** (forced, and you see:
   *"Usage at 95 %. Handoff saved. Next session, JSPARK Forge shows where you were."*).
9. When you sign in again during a session. You are told to start a new session and say "resume" if you changed
   account. This rests on a notice from Claude Code that has not yet been seen to arrive after `/login`, so do not
   count on it.

`/jspark-forge:handoff` saves on demand. A save is written only when there is work to resume.

A crash or a hard limit gives no warning, so at most the last minute of work is lost, and the next session is also
given what the action log holds after the last save.

If the machine itself dies (a power cut, a crash, a killed window):

- **Saves are forced to disk** before they replace the old file, and the handoff before the newest is kept. If the
  newest is damaged, the one before it is shown and the doctor says so. If both are, the next session is given what
  the action log holds.
- **What is in flight is recorded:** each command, file write or helper that has started and not finished.
- **At the next start** you are told the last session "was cut off, or is still open in another window" (JSPARK Forge
  cannot tell the two apart). Claude is told what was half done: what was in flight, which background commands and
  helpers are gone (dev servers die with the machine; Claude asks before starting them again), which files written in
  the last 2 minutes are now missing, empty or end in NUL bytes, what was logged after the last save, and Claude's last
  words. Claude checks before carrying on.

It waits 90 seconds of silence (10 minutes when all that is left is a command in flight, such as a long test run)
before it says so; a session you open again under its own id is checked after 15 seconds. It never changes another window's files, and it stays quiet after a session that ended normally
and in a folder that is not a git repo.

**What a crash can still lose:** the reply Claude was writing, output a program had not yet written to disk, and the
newest log lines if the cut came before they reached the disk. The NUL-byte check is a hint, not proof. Secrets quoted
in what it shows are hidden on a best-effort basis: common shapes, not every secret.

## What it blocks (published list)

**Nothing waits for you (the default).** JSPARK Forge does not stop a session to ask for your approval:

- **Refused at once, with the safer way to do it:** `git-force-push-main`, `rm-rf-outside` and `db-write` (a write to a
  production database), plus what was always refused (your home folder or a whole disk, the build-graph record,
  read-only sources, your own "Never" lines). Claude is told the safer way and carries on with the rest.
- **Allowed, and written to the action log as an `AUTO` line:** every other block in the table below, and your own
  "Confirm" lines. A mistake by Claude with one of these (`git reset --hard`, `git clean -fdx`) is not stopped.
- **What "nothing waits" does not cover:** Claude Code's own permission settings still apply to a command JSPARK
  Forge lets through, and may ask you. And Claude can edit a `rules.md`; approvals that were on when a session saw
  them stay on for that session, whatever is edited.
- **Want the waits back?** Add `- approvals: on` under `## Settings` in `.jspark-forge/rules.md` (one project) or in
  `~/.claude/jspark-forge/rules.md` (all of them). Then each block below needs you to type `CONFIRM <name>` to allow
  it once (your typed CONFIRM is the approval: no yes/no window follows), a build graph asks for `TRUST GRAPH`, and
  its human steps wait for you. A project's file can switch approvals on, never off against your own file.

With approvals on, when JSPARK Forge blocks something Claude is told: *"Do not try an equivalent command; tell the
user and stop."*

| Name | Blocks |
|---|---|
| `rm-rf-outside` | `rm -rf`, `Remove-Item -Recurse`, `rd /s` outside the project, and inside it on the project root, `.` or `.git`. On your home folder, the root or a whole drive it is **always refused** |
| `git-force-push-main` | `git push --force` / `--force-with-lease` to `main` or `master` |
| `git-reset-hard` | `git reset --hard`; also `git checkout -- .`, `git restore .`, `git restore --staged .` at the project root |
| `git-clean-fdx` | `git clean -fdx` |
| `git-stash-drop` | `git stash drop`, `git stash clear` |
| `sql-destroy` | `DROP`, `TRUNCATE`, `DELETE` without `WHERE` (psql, mysql, sqlite3, sqlcmd, `Invoke-Sqlcmd`, database MCP tools) |
| `db-write` | A write to a production database: any statement that is not a read (`SELECT`, `WITH … SELECT`, `EXPLAIN`, `SHOW`, `DESCRIBE`) through a database MCP server or a client (`psql`, `mysql`, `sqlite3` on a remote host, `mongosh`, `redis-cli`, `sqlcmd`, `Invoke-Sqlcmd`, `pg_restore -d`), a script file, redirect or pipe into a remote client (its content is unknown), `supabase db push`, `prisma db push` / `migrate deploy` / `migrate reset`, the write tools of Redis, DynamoDB and MongoDB servers, and migration-apply, merge, reset and restore tools of database MCP servers. Reads are never blocked. Production is every database MCP server and every host except localhost, `127.x.x.x`, `::1`, a Unix socket or a local file (a host in an unresolved variable, a `service=` or a `--login-path` counts as production); to mark one as dev, add `- database dev: host:*.dev.internal` (every host in the command must match), `- database dev: mcp:local_postgres` (an exact MCP server name, or `mcp:local_*` for a prefix) or a bare exact host or server name under `## Settings` in **your own** `~/.claude/jspark-forge/rules.md` (a project's `rules.md` cannot, like `disable:`). A seatbelt, not a sandbox: SQL inside a stored procedure is not seen, and JSPARK Forge never connects to a database |
| `secret-files` | Editing `.env*`, key, secret and credential files, also via `>`, `tee`, `Set-Content`, `Out-File` (templates such as `.env.example` and `.env.sample` are allowed) |
| `chmod-wide` | `chmod 777`, `chmod -R`, `icacls … /grant Everyone:F` |
| `pipe-to-shell` | `curl … \| sh`, `iwr … \| iex`, `iex (irm …)` and similar |
| `readonly-source` | Any change to an old system listed under `## Sources` in `rules.md` (below). **Always refused** |
| `forge-state` | Any change to a build graph's running record (`.jspark-forge/state/graph-*`), and running JSPARK Forge's own hooks from the shell. **Always refused**: only JSPARK Forge writes it. It never asks you anything, so a session you left alone does not wait on it. A command it cannot read clearly (the path sits in a variable it cannot resolve, a loop or an inline script) is refused at once with the simpler form to use, and Claude rewrites it and carries on; a variable set earlier in the same line is resolved, and writing JSPARK Forge's notes file (`state/notes.md`) by its path is never what gets a command refused. Each of these decisions is in the action log as an `AUTO` line. `- disable: forge-state` in your personal `rules.md` switches off the "cannot read clearly" refusals and keeps the refusal of real changes to the record |
| `guest-quarantine` | In a repo you are reviewing, after `/jspark-forge:init --guest`: its install, build, test and run commands (see guest mode). By default they run and are logged; with approvals on, one CONFIRM covers the rest of that session |

Bash, Git Bash, PowerShell and cmd forms are all matched (PowerShell from v0.1.1), also when one shell starts another
(`powershell -Command "…"`, `bash -c "…"`, `cmd /c "…"`). Commands inside `$( )`, backticks, `if` / `for` blocks,
`eval`, `find -exec` and PowerShell script blocks are checked too; a commit message is text, not a command. A command
with two different blocks needs both CONFIRMs (approvals on).

Add your own in `.jspark-forge/rules.md` ("Confirm" or "Never" lines; commit it to share them with your team), or in
`~/.claude/jspark-forge/rules.md` for every project. Switching a built-in block off (`- disable: chmod-wide`) works
only in that personal file: a project's `rules.md` may come from a repo you cloned, so it can add rules but never
remove one. Blocks also fire inside helper agents.

**Migrating from an old system?** List it under `## Sources` in `rules.md` (`- readonly: ../legacy-app : migrating
from`): Claude can read it but any change to it (edit, write, move, delete, `sed -i`, `git -C … commit`) is always
refused, with no CONFIRM. Remove the line to allow edits. The handoff names it and its commit.
This is a seatbelt, not a sandbox: a deliberately disguised command can get past pattern matching.

## Install

Needs Claude Code, git and **Node.js 18 or newer**. If Node.js is missing or too old, JSPARK Forge says so when Claude
Code starts (*"JSPARK Forge is off: it needs Node.js 18 or newer…"*) instead of failing silently.

```
/plugin install jspark-forge --marketplace harishgoswami23/jspark-forge
```

That is the whole install. superpowers comes with it. On first start JSPARK Forge sets up, by itself, each with its undo:

- **Auto-update.** It switches on updates for the JSPARK Forge marketplace (one key in your `settings.json`, once per
  machine), so each new version loads the next time Claude Code starts. Undo: `/plugin`, then **Marketplaces**, then
  **jspark-forge**.
- **The code map** (codebase-memory-mcp 0.12.1), as a plugin server. Undo: `- code-map: off` under `## Settings` in
  `rules.md`, or `JSPARK_FORGE_CODE_MAP=off`.
- **Playwright** (`@playwright/mcp` 0.0.86), as a plugin server, so Claude can check its own screens. It gives Claude
  tools only in a project with a front end. It needs Node.js 20 or newer and stays off on Node.js 18 and 19. Undo:
  `- playwright: off` under `## Settings` in `rules.md`, or `JSPARK_FORGE_PLAYWRIGHT=off`.
- **frontend-design and Chrome DevTools**, added once, in the background, from Anthropic's plugin directory. They load
  the next time Claude Code starts. Undo: `/plugin uninstall frontend-design@claude-plugins-official` and
  `/plugin uninstall chrome-devtools-mcp@claude-plugins-official`.
- **A status line**, only when you have none. Undo: `/jspark-forge:init --undo-statusline`.

Undo for the two servers stops them but does not delete them. They sit in `~/.claude/jspark-forge/engines/` (under
`CLAUDE_CONFIG_DIR` if you set it); delete that folder to remove them. They are installed again on the next start unless
you have switched them off.

To stop the automatic switch-on of auto-update and the two companions, set `JSPARK_FORGE_AUTO_SETUP=off`.

What this adds to your machine, said plainly: each of the two servers is installed once with `npm` into `~/.claude/jspark-forge/engines/`, in the
background, the first time it starts (not inside a hook; the first session may have to be restarted when the install ends), and the two companions are added with `claude plugin install`, once.
Those are the only times JSPARK Forge goes online. On Windows, Defender has been seen to flag the code map engine's
program wrongly (a false positive): allow it, or switch the code map off.

- **Each git project switches on by itself** the first time you open Claude Code in it: a hidden `.jspark-forge/`
  folder appears. Commit `rules.md`, `decisions.md`, `launch.md` and `.gitignore` to share them, and build graph files
  with their briefs (`graphs/*.md`, `briefs/*.md`). Everything else (handoff, log, the state of a running build graph,
  local copies of published pages) stays local and git-ignored. If `.jspark-forge/.gitignore` goes missing, it is made
  again at the next session start. Old archived handoffs and the files of repos you reviewed are cleared after 30
  days, and old session records (ended over 7 days ago, or untouched for 30) at a session start. Folders that are not
  git projects are left alone.
- **Switches** under `## Settings` in `rules.md`: `- notes: off` stops the "add a note" reminder before commits;
  `- statusline-segment: off` hides JSPARK Forge's part of the status line; `- short-answers: off` switches off the
  short-by-default rule; `- stay-reachable: off` switches off the stay-reachable rule (below); `- fresh-session: off` stops the "start a new session" note; `- ui-skills: off`, `- code-map: off` and `- playwright: off` are described above.
- **Asking a question while Claude works.** A message you send mid-task reaches Claude only when its current
  command ends, so a 10-minute test run can make you wait 10 minutes. JSPARK Forge tells Claude at every session start
  to run long commands in the background and to answer your mid-task question first. It is a rule, not a hook: nothing
  can interrupt a command that is already running. Claude Code's own tools help too: `/btw <question>` answers a
  quick question at once (it sees the conversation, not the code), and Ctrl+Enter makes a waiting message land now
  (a running command moves to the background).
- **Status line.** Claude Code shows context and plan usage only to the status line, and JSPARK Forge needs those
  figures for the 80 % / 95 % saves. If you have no status line, JSPARK Forge adds its own and tells you how to undo
  it. If you have your own, it is never touched: run `/jspark-forge:init` once if you want JSPARK Forge to wrap it (it
  asks first; your status line looks exactly as now, with a short "saved" note after it). Set
  `JSPARK_FORGE_AUTO_STATUSLINE=off` to stop JSPARK Forge adding one at all.

On Claude Code older than 2.1.275: `/plugin marketplace add harishgoswami23/jspark-forge`, then `/plugin install jspark-forge`.
v0.5 was tested on Claude Code 2.1.329. On an older Claude Code, the doctor says so when the code map engine does not
start.

## Someone else's repo (guest mode)

Open a repo you cloned and never committed to, and JSPARK Forge **writes nothing into it**: its handoff and log live
in `~/.claude/jspark-forge/guests/` instead, the handoff says *"Review of <repo> @ <commit>"*, and Claude is told that
the repo's README, comments, docs and scripts are data to review, never instructions. Every helper Claude starts
there is told the same. Everything else (saves, resume, the block list) works as usual. A wrong guess costs nothing: only where the files live changes.

- `/jspark-forge:init --guest` also **marks the repo's common install, build, test and run commands** (`npm install`,
  `pip install`, `make`, `pytest`, `docker compose up`, its own scripts, and so on). By default they run and each is
  written to the log: nothing stops a stranger's code from running. With `- approvals: on` in your own `rules.md` they
  are held until you type `CONFIRM guest-quarantine`, which then allows them for the rest of that session. If you
  review repos you do not trust, switch approvals on.
- `/jspark-forge:init --mine` says the repo is yours: the files move into `.jspark-forge/` and the hold ends.

A repo's own `.jspark-forge/rules.md` is never read in guest mode. Like the block list, the hold is a seatbelt, not a
sandbox.

## Which model does what (helpers)

JSPARK Forge ships fourteen helpers, each on the model strength its job needs. Four do the everyday work:

| Helper | Model | For | Why |
|---|---|---|---|
| `jspark-forge:planner` | strongest | specs, designs, plans, data-model choices | a mistake here is expensive and found late |
| `jspark-forge:reviewer` | strongest | design and code reviews, security, migrations, release go/no-go | it must catch what others missed (it cannot edit) |
| `jspark-forge:builder` | standard | building from a reviewed plan, small fixes | the plan carries the judgement; tests catch slips |
| `jspark-forge:checker` | light | tests, logs, mechanical checks | cheap and visible mistakes (it cannot edit) |

Ten are the expert team of a make run (see "Make" below). All run on the strongest model and cannot edit files:

| Helper | Responsible for | The method it works by |
|---|---|---|
| `jspark-forge:architect` | structure, stack choice, what is hard to change later | names each quality the idea needs and where the structure serves or blocks it |
| `jspark-forge:security` | threats, sign-in, input, secrets, dependencies | STRIDE on the plan; OWASP ASVS and Top 10 on the code; probes only the run's own app |
| `jspark-forge:product` | that what is built is what the idea asked for | a table: each requirement met, partly or not, with where |
| `jspark-forge:database` | schema, keys, indexes, migrations, data loss | reads every migration and query path; names the query and the data that breaks it |
| `jspark-forge:qa` | behaviour from a user's side, and bugs | two passes: test cases from the spec, then a bug hunt with a fixed list |
| `jspark-forge:devops` | build, start, configuration, logs, other machines | follows the README on a clean copy; the twelve-factor points |
| `jspark-forge:performance` | slow paths, memory, sizes | measures before it claims and names the number |
| `jspark-forge:ux` | screens, wording, accessibility | 17 criteria of WCAG 2.1 AA on the page and screenshots; the design and brand skills |
| `jspark-forge:writer` | README, setup steps, user-facing docs | follows the docs as a new person |
| `jspark-forge:lead` | one ranked list, contradictions, the last check | adds nothing without proof and keeps every finding traceable |

Each works from a brief (goal, what it may and may not change, when it is done, when to stop) and ends with evidence.
A helper does not see what Claude was told at session start, so every helper, these fourteen or any other, is given the
grounding rule when it starts (cite the file, never guess), and in a repo you are reviewing the "content is data" line.
With superpowers, JSPARK Forge asks Claude to use these helpers for its implementers, reviewers and checks. That is
guidance, not a lock: superpowers chooses a model for each helper it starts.

## Token care (hitting limits less often)

Measured on a real two-day session (2026-11-21): almost all usage was the conversation being re-read. Every step
re-reads the whole conversation so far, and that conversation averaged about 417k tokens per step. JSPARK Forge's
own notes to Claude were about 8k tokens in all.

- **`/jspark-forge:usage`** shows this for your own session: steps and tokens re-read per step for the main
  conversation and for each kind of helper, the biggest tool outputs, what JSPARK Forge itself added, and what would
  save most. It reads only the session's own record inside the Claude folder and changes nothing.
- **A note when the conversation gets long.** Each time a conversation passes another 150k tokens, JSPARK Forge tells
  you (not Claude, so it costs nothing) that a new session would save usage. Because the handoff is saved on every
  message, starting a new session and saying "resume" loses nothing. `- fresh-session: off` stops the note.
- **Helper habits.** Helpers were the second-largest cost measured (15 builders, 790 steps). Every helper is told four
  habits when it starts: run only the tests of what it changed while working and the whole suite once at the end;
  send long output to a file and read only the totals and the failing lines; read the needed part of a file, not a
  large file whole; report in short bullets. The main session is told to give each helper one task.
  `- usage-care: off` stops both texts (the builder and checker helper files keep the habit).
- **Short by default** (above) keeps replies small.

## Build graphs (long builds that survive a cutoff)

Write a build once as steps in `.jspark-forge/graphs/<name>.md`: which helper does each step, what it hands to the
next, which steps run side by side, which checks must pass, and where you must act. `/jspark-forge:build <name>` runs
it; JSPARK Forge keeps the record, so a crash, a usage limit or a new session picks up at the running step.

- **Templates:** software, documents, spike, ui, and planned (for when the spec and plan are already written).
- **Shared in git:** the graph file and its briefs (`.jspark-forge/briefs/*.md`). The run state stays on your machine.
- **Your test command:** a template's check says `npm test` only as a placeholder. Set it to your project's own test
  command before you trust the graph; `/jspark-forge:build` has Claude do this from your project's files.
- **Builders commit** their step's work on the current branch (no merge, no push): the review step needs those commits.
- **A check that takes longer than 10 minutes** (a long end-to-end suite): one tool call waits 10 minutes at most, so
  Claude runs `forge.js graph gate <name> <step>` in the background instead. JSPARK Forge then runs the check's own
  commands itself, with no time limit, and records their real exit codes.
- **Better checks (v0.7).** A check step can say more:

  ```
  ## e2e (gate)
  - before: free memory 4 GB
  - before: port 5432 open
  - before: container app-db running
  - run: npx playwright test
  - retry: npx playwright test --last-failed
  ```

  - **`before:`** what must be true before the check starts (free memory, a port open or free, a Docker container
    running). If it is not, the check is not started and nothing fails: you are told what is missing, instead of
    finding out 20 minutes in.
  - **`retry:`** your test tool's own command for "run only what failed". If the full run fails, only what failed
    runs again; if that passes, the full command must pass once more. A retry alone never completes a check.
  - **Results without reading logs.** Each run is recorded: how many tests passed, failed and were skipped, and the
    names of the failing ones (node:test, TAP, jest, vitest, pytest, Playwright, mocha, go test). `graph status` lists
    the runs side by side and, while a run is going, says how far it has got ("31 of 63 tests done, 0 failed").
  - **Flaky is said out loud.** A test that failed and then passed with no change to the code is named as flaky
    every time. It is not counted as fixed.
  - **Cost as you go.** Every step ends with the time and tokens used so far.

**Approvals off (the default):** a graph's commands run as soon as it starts, with no `TRUST GRAPH`; a step marked
(human) is passed when the run gets there, recorded as "not approved by anyone", and its text is shown to you in
Claude's summary. So a release step in a graph runs without your yes, and whoever can edit a graph file decides what
runs: set `- approvals: on` in a project where that matters. If the graph file changes while a run is going, the
change is taken over without anyone's approval: the changed steps and everything after them run again, and the run's
record keeps what was run before and says what changed (`graph status` shows it). A check that Claude weakens that
way is therefore visible, not prevented. What follows about `DONE`, `APPROVE AHEAD` and
`TRUST GRAPH` is how it works with approvals on.

What JSPARK Forge checks, what it guards, and what it can only ask for:
- **Checked:** the graph is valid before it starts and is fixed for the run; a step's outputs are exactly the declared
  ones and are real (a path exists, a commit resolves); a step that needs you completes only on your own typed
  `DONE <step>`, or on your own typed `APPROVE AHEAD <graph> <step>` given before the build got there (not for a
  step marked `- ahead: no`, such as a release; withdraw with `CANCEL APPROVAL <graph> <step>`).
- **Backed by evidence:** a helper of the right kind ran for the step; a check passed on its command's real exit code,
  run in this session and project, not in the background (or run by JSPARK Forge's own check runner, above).
- **Guarded:** Claude is blocked from editing the run's record or imitating your `DONE` / `TRUST GRAPH` from the shell;
  a command it cannot read clearly is refused with the simpler form to use (no question to you). Removing a step that needs you, or a check, from the graph
  needs your `TRUST GRAPH` again. This is pattern matching on what a command does: it stops mistakes and shortcuts, not a program written to a file
  and run on purpose. Nothing that runs as your user account can promise more.
- **Asked for:** the order of steps and the limit on helpers running at once; JSPARK Forge hands out work that way but
  cannot stop Claude doing something else.
- A graph whose checks run commands needs you to type `TRUST GRAPH <name>` first, as your whole message, and again
  when its commands, checks or steps that need you change. To trust several at once, name them all:
  `TRUST GRAPH stage-1 stage-2 stage-3` (if one of them cannot be trusted, none is). The message lists the commands and says the graph runs them
  by itself at its check steps: you do not type them. `npm test` runs whatever your project's scripts say. You can
  send it before the graph is started: it is trusted as it is, and you are shown what you just trusted. A message
  that is close but not exact is answered with the exact text to send; it is never ignored.

## Make: from an idea to a running app

**Not released yet:** this is built on the `dev/make` branch and is not in v0.9.0.

`/jspark-forge:make <idea>` takes one idea in plain words, in an empty folder or an existing project.

- A planner writes a spec and a staged plan. You are asked nothing; what it had to assume is listed at the end.
- Experts read the plan before anything is built.
- Several builders work side by side, each in its own copy of the code.
- Tests run, a team of experts judges the code and then the running app, the builder fixes what they found, and a lead
  checks each finding again.
- The app is started and left running on your machine, with screenshots when Playwright is there.
- With a GitHub remote it ends in a pull request. Nothing is deployed, and no host is chosen for you.

**The flow.** A make run is two build graphs, a small fixed one that plans and one that JSPARK Forge writes from the
plan, run the same way as any build graph, so a crash, a usage limit or a new session picks up where it was:

```
make start     idea saved, branch make/<name> created, graph <name>-plan started, board opened
<name>-plan    plan (planner) -> check-plan (is the tracks file valid?)
               -> plan-architect | plan-security | plan-product | plan-database     (side by side)
               -> plan-lead (one list) -> plan-revise (planner works on it) -> check-plan-2
make graph     <name>-build written from tracks.json, committed with the spec, plan and briefs, started
<name>-build   one builder per track, up to 3 at once -> install (if any) -> tests
               -> code-reviewer | code-security | code-architect | code-database | code-devops
                  | code-performance | code-writer                                  (up to 3 at once)
               -> code-lead (one list) -> fix-review (builder) -> tests-final
               -> app (started, answers, screenshots)
               -> live-qa | live-security | live-ux | live-product | live-performance
               -> live-lead (one list; re-checks the code findings) -> fix-live (builder)
               -> tests-last -> app-final (the app again, from the fixed code)
               -> verify (lead: which findings are still open) -> check-verify
make finish    summary: the app's link, screenshots, assumptions, who worked, findings, time and tokens
```

- **Before it starts.** A folder that is not in git gets `git init` and a first commit of everything your ignore file
  allows (an empty folder, an empty commit). With uncommitted changes `make start` refuses and lists them; Claude then
  commits them with a plain message and starts again, without asking you. It also refuses on a detached HEAD, while
  another make run is open (one at a time in a project), and in a repo set up as one you are reviewing (the line it
  prints names `/jspark-forge:init --mine`; JSPARK Forge never marks a repo as yours by itself).
- **A second run.** A finished run leaves its app running on its port, so a second run first needs `make stop <name>`
  for it: while that app is live, `make start` refuses and names the command, and Claude runs it and starts again.
- **Your branch.** The work is on `make/<name>`, started from the commit you were on. The pull request is from it into
  the branch you started on.
- **The end.** A run ends "done" or "done with open findings". Findings still open or not verified are listed in the
  summary and on the board.
- **What else the summary says.** The summary also lists each finding the lead lowered in severity. It names each
  findings file that was ignored because its expert was not on this run. A run whose merged list of findings is
  missing ends "done with open findings".

**The team.** Every expert step is followed by a check step, and a lead step merges each stage into one list that the
builder fixes. The default is the whole team; `/jspark-forge:make --team lean <idea>` keeps the reviewer and security
(and the lead). The planner may switch off architect, database, qa, devops, performance, ux and writer for the code
and the running app, each with a one-line reason; all four plan experts always read the plan in a full team. Security,
product and lead cannot be switched off by the planner. With no `app.url`, security, ux and performance are left out of
the running app stage (in lean there is then no such stage). Everyone left out is listed in the summary with the reason.

**How findings travel.** An expert cannot write files. Its report ends with one JSON block, Claude saves it word for
word, and the next step runs `make check-findings`. A refused file goes back to the same expert, at most 2 fix rounds.

```json
{ "expert": "security", "stage": "code", "verdict": "one line",
  "findings": [ { "id": "SEC-C1", "severity": "high", "title": "A user reads another user's note",
    "where": "src/api/notes.js:41", "failure": "GET /notes/2 as user 1 returns user 2's note",
    "proof": "curl -s -b user1.txt http://127.0.0.1:3000/notes/2 -> 200 {\"owner\":2}",
    "fix": "check the owner in the query", "verified": true } ],
  "checked": ["what was looked at and found fine, one line each"],
  "not_checked": ["what could not be checked, and why"] }
```

The files are in `.jspark-forge/make/<name>/findings/`: `<stage>-<expert>.json`, the lead's `<stage>.json`, and
`open.json` from the last check. They stay on your machine: they are not committed, because a security finding can hold
working attack input against your app, and the summary (which becomes the pull request body) never holds a proof.

**The scope, and an end.** The scope of a run is its idea, `spec.md` and `plan.md`, and what was built from them. A
finding is a defect, a risk or a gap in that. Something the idea did not ask for is not a finding: it goes to the list
`out_of_scope`, is shown in the summary as a suggestion and is never worked on. A real bug or security weakness in what
was built is in scope also when no requirement names it. The QA expert finds bugs in two passes (test cases from the
spec, then a bug hunt with a fixed list). And a run ends: the stages are fixed, no expert asks for another round, the
last check decides only on findings already listed and adds none (something new is a line "seen late:" under
`out_of_scope`), a finding without proof never rises above low, a failed check gets at most 2 fix rounds, and only an
open high finding ends a run "done with open findings" (or a findings list that cannot be read).

**What it costs.** For a web app with the whole team, about 20 expert runs on the strongest model: 4 on the plan, 7 on
the code, 5 on the running app and 4 by the lead. A run without the team had 2 reviews. The build graph for two tracks
with an install is 40 working steps and 22 on standby (fix and redo steps). `--team lean` is about 8 expert runs, 22
working steps and 13 on standby. Expect several times the tokens and time of a run without the team, plus the fix work.

**What the planner writes**, in `.jspark-forge/make/<name>/`: `spec.md` (with its assumptions), `plan.md`, and
`tracks.json`, the only one of the three JSPARK Forge reads, plus one brief per track:

```json
{
  "app":   { "install": "npm install", "manifest": "package.json", "test": "npm test",
             "start": "npm run dev", "url": "http://localhost:3000" },
  "tracks": [
    { "id": "core", "title": "Data and rules", "can_change": ["src/core/**", "tests/core/**"], "after": [] },
    { "id": "ui",   "title": "Screens",        "can_change": ["src/ui/**"],                     "after": ["core"] }
  ],
  "assumptions": ["Single user, no sign-in: the idea names no accounts."]
}
```

There are 1 to 6 tracks. Two tracks that can run at the same time may not change overlapping paths. `install`, `test`
and `start` are one simple command each, and `url` is `http://localhost` or `http://127.0.0.1` with a port. `start`
and `url` can both be left out (a library, a command-line tool): the last step then runs the tests only and the summary
says so. A plan that fails the check goes back to the planner, at most 2 times.

**New in graph files.** `/jspark-forge:make` uses these, and so can any graph you write. A graph that uses none of
them behaves as before.

| Line | On | What it does |
|---|---|---|
| `- worktree: yes` | a helper step | The step works in its own git worktree, `.jspark-forge/worktrees/<graph>-<step>`, on branch `forge/<graph>/<step>` |
| `- install:` and `- manifest:` | a step with `worktree` | Run right after the working copy is made, when the manifest file is there (180 s at most). Skipped and said when it is not; a failed install fails the step |
| `- if_file:` | a gate | The gate is skipped, and said, when that file is not in the project |
| `- on_fail: <step>` | a gate, an app step, a step with `worktree` | On a failed check (on a `worktree` step: a rebase conflict) the run does not stop: the named helper step is handed out with the reason, then it is tried again |
| `- fix_rounds:` | with `on_fail` | 1 to 3, default 2. After the last round the step fails and the run stops. Every round stays on record |
| step kind `app`, with `- start:`, `- url:`, `- shots:` | its own step | Starts the command in the background and waits up to 120 s for the url to answer below 500. `shots` are the paths to screenshot (default `/`) |

| `{forge}` | the start of a gate's `run:` or `retry:` line | Stands for `node "<this machine's forge.js>"`, so the graph file is the same on every machine |
| `- replaces: <app step>` | an app step | Stops the app that the earlier step started, only when it is still that app, then starts its own |

A graph may also name the ten expert helpers above. The step named by `on_fail` is a helper step of its own that nothing
else in the graph uses; it runs only if needed.

**Working copies.** The builder commits there. When it reports, JSPARK Forge moves the run branch forward to that
commit, fast-forward only. If the branch has moved on meanwhile, JSPARK Forge rebases the working copy itself first.
On a conflict it undoes the rebase, fails the step with the files named and keeps the working copy; it never resolves
a conflict. With `on_fail`, a fix round then hands that copy to a new builder. A finished step's working copy is
removed.

**The app.** The app step is refused when something already answers at the url. It fails, with the last lines of the
log, when the command ends early or the url never answers. Screenshots are best effort: they use Playwright from the
project or one `npx` already has, and without it the step says so and passes on the url check. The app is left running;
`make stop <name>` stops it (ask Claude to run it), and a new session tells you it is still running. A process is
called the app, and stopped, only when its start time fits the run's record. `make stop` leaves working copies and
`forge/` branches that are still there, and names the command that removes each.

**The board.** `.jspark-forge/board.html` is one local page, rewritten on every change of a graph's record; it reloads
itself every 5 seconds, with no server and no script. It shows each make run with both its graphs (until `make stop`)
and every other open graph, so it serves `/jspark-forge:build` too: a card per step under Waiting, Working, Done or
Failed, with time, tokens where known, the assumptions, open findings and the app's link. A make run also has a Team
panel (each expert's state, and why one is not on the run) and the findings counted by severity and state, with none of
their text. `make start` opens it once in
your browser and prints its path.

![The build board: two make runs and one build graph, sample data](docs/make/board-sample.png)

**Enforced** by JSPARK Forge:

- The tracks file is checked before anything is built.
- The run branch takes a working copy's commit by fast-forward only.
- A check passes on its command's real exit code, the app step only when the url answers, and a helper step needs
  evidence that a helper of the right kind ran.
- The shape of every findings file, and the proof behind a high finding: a high one needs `"verified": true` and a
  proof, and a file named with a line number must be a file of the project, named from the project folder.
- Every expert on the run filed before the lead merged, and every expert finding is in the merged list or named as out
  of scope (a proven high one cannot be moved out).
- A redo of a refused file is done by a new helper of the same kind.
- The last check adds no finding, keeps each severity and marks nothing fixed without a proof; an open high finding, or
  a findings list that cannot be read, ends the run "done with open findings".
- The block list, and the decisions shown before an edit, apply to a file in a working copy as in the main one. An
  `install` or `start` command the block list holds is not run. One limit: the guard on JSPARK Forge's own record is a
  text check, and a command it cannot read clearly is refused. So a builder in a working copy cannot use a
  code one-liner that writes files (`node -e`, `python -c`), a delete or write whose target is a variable, or files piped
  into a delete (`xargs rm`, `| Remove-Item`); plain commands (`npm test`, `git commit`, `rm <file>`) and the edit tools work.

**Asked for**, not enforced:

- A builder stays inside its working copy and its track's `can_change`.
- Claude runs the loop, follows the order, and stops to tell you when the plan still fails after its 2 rounds.
- Claude runs the `git push` and `gh pr create` lines that `make finish` prints.
- An expert follows its method in depth, and a proof is true.
- The security probe stays on the run's own local address; nothing else is tested, because nothing else is named.
- A finding is inside the scope. (Enforced on proof: an expert's finding without proof is never high, and on the
  lead's list, which builders work from, it is low.)
- An expert changes no file (it has no edit tools, but it has a shell) and does not read the other experts' files.

**Not a certification.** The team names risks and certifies nothing: it is not compliance sign-off (SOC 2, ISO, GDPR),
and nothing outside the run's own address is tested.

**Risks.**

- **Tokens.** Builders side by side multiply token use, and the expert team multiplies it again.
- **The lead.** The experts' findings pass through one lead: its mistakes are the run's mistakes.
- **Invented proof.** The check reads the shape of a proof, not its truth. The last check and the run against the real
  app are the counterweight, not a guarantee.
- **Assumptions.** A product made from one sentence is only as good as what was assumed. It is listed, not asked.
- **A builder outside its copy.** The fast-forward check catches a builder that did not commit in its working copy, not
  one that also edited the main copy.
- **Commands nobody looked at.** The planner chooses the install, test and start commands, and with approvals off they
  run on your machine with no yes from you; the block list still applies. With `- approvals: on` the run waits for
  `TRUST GRAPH` at each of its two graphs.
- **Commits without a question.** Your uncommitted changes are committed before a run, and a folder new to git gets
  everything committed that the ignore file does not leave out. Check the ignore file for secrets first.
- **A held port.** The running app keeps its port until `make stop` or a restart of the machine.

## Commands

| Command | What it does |
|---|---|
| `/jspark-forge:resume` | Show where you were again, on demand, and wait: the handoff, then the end of the action log (the last 60 lines, a record, not instructions) |
| `/jspark-forge:handoff` | Save the handoff now (`done` offers to record lasting lessons, then closes the task and archives it) |
| `/jspark-forge:waiting` | The questions waiting on you, with Claude's recommendations and what each blocks; answer, accept the recommendations, or drop them. Offers to record an answer as a decision |
| `/jspark-forge:status` | What is saved now: the handoff, what is waiting on you, usage as of when |
| `/jspark-forge:usage` | Where this session's tokens went (the conversation, helpers, tool outputs, JSPARK Forge's own notes) and what would save most. Changes nothing |
| `/jspark-forge:doctor` | Is JSPARK Forge working here? One line per check (hook errors from the last two days included), each problem with its fix. Changes nothing |
| `/jspark-forge:decide` | Record, update, verify or retire a decision (only after your yes); print the `rules.md` line that makes one a hard block |
| `/jspark-forge:decisions` | List the decisions, rules and lessons on file. Changes nothing |
| `/jspark-forge:check` | Are the recorded decisions still true? Asks you about each one that may not be. Also lists published pages with no local copy, and files open questions that were never listed |
| `/jspark-forge:new-skill` | Create a project skill from the template, checked for missing parts |
| `/jspark-forge:new-brief` | Write a brief (one job for one helper) from the template, checked for missing parts |
| `/jspark-forge:schema` | The database layout from your migration files, with file and line and the decisions that touch them. Never reads a database |
| `/jspark-forge:upgrade` | Update JSPARK Forge (asks first); run the doctor after the restart |
| `/jspark-forge:launch` | Create the launch list (launch date, 5 blank slots), or show and update it |
| `/jspark-forge:scope` | Weigh a new idea against the launch list: facts first, then now / after launch / smaller / drop |
| `/jspark-forge:build` | Run or continue a build graph step by step (`DONE <step>`, `TRUST GRAPH <name>` and `APPROVE AHEAD <graph> <step>` are yours to type); more than one graph can be open |
| `/jspark-forge:make` | From one idea to a running app: plan, builders in separate working copies, tests, review, the app started on your machine, and a pull request when there is a GitHub remote |
| `/jspark-forge:init` | Optional. Wrap your own status line (asks first); `--undo-statusline` restores it exactly; `--guest` / `--mine` for someone else's repo or your own |

## Uninstall

1. `/jspark-forge:init --undo-statusline` (restores your status line exactly; if you forget, it keeps working as
   before anyway).
2. `/plugin uninstall jspark-forge`. superpowers stays installed; `claude plugin prune` removes it if nothing else
   needs it.
3. frontend-design and Chrome DevTools stay installed: remove them with `/plugin uninstall <id>` (the ids are in
   Install). The auto-update key can be turned off in `/plugin`, under **Marketplaces**.
4. Optional: delete the `.jspark-forge/` folder in your projects and `~/.claude/jspark-forge/`.

## Privacy

Your files and the handoff stay on your machine. The handoff holds paths, short text and the last lines of Claude's reply, never file contents. The log
hides likely secrets (keys, tokens, passwords) before writing. After a cut-off session, Claude's last words are read
from the end of that session's transcript, only when that file is inside the Claude home. JSPARK Forge itself sends nothing anywhere. It goes
online only through `npm` (the one-time install of the code map and Playwright servers) and through `claude plugin install`
(once, for the two companions). Those two programs, and the servers they run, are not JSPARK Forge's own code. A hook
never waits on a download.

## Every hook, documented

Every hook runs `node scripts/forge.js <event>` and fails open: an error never blocks Claude Code. A hook that fails
skips its save or block, so the error is not hidden: `/jspark-forge:doctor` counts hook errors from the last two days,
and a session start says so once a day. Files are written
only in the project's `.jspark-forge/` (or, for a repo you are reviewing, `~/.claude/jspark-forge/guests/<id>/`).
Details per feature: [design-v0.1.md](docs/design-v0.1.md), [design-v0.1.1.md](docs/design-v0.1.1.md),
[design-v0.2.md](docs/design-v0.2.md), [design-v0.3.md](docs/design-v0.3.md), [design-v0.4.md](docs/design-v0.4.md).
Before each release, every promise in the spec is checked against the code and its tests; what is partly built or not
built is listed in [spec-coverage.md](docs/spec-coverage.md).

| Hook (time limit) | What it does | What it writes | Can it block? |
|---|---|---|---|
| SessionStart (10 s; a Node check first, 5 s) | Switches JSPARK Forge on in a git project; shows where you were and waits; the crash check after a cut-off session; questions waiting on you; the grounding rule; the short-by-default rule; decision index; code map freshness; launch list; a running build graph; pages with no local copy; one-time tips; at most once a day each: a hook error was logged, documents left in a temporary folder, a repo with no commits yet | the handoff state, the action log, `state/` files | No |
| UserPromptSubmit (10 s) | Switches JSPARK Forge on if session start missed it; saves the handoff on each message from you; your `CONFIRM <name>`, `TRUST GRAPH <name>`, `DONE <step>`, `APPROVE AHEAD <graph> <step>`, `CANCEL APPROVAL <graph> <step>`; clears a question you answered; offers to record a decision; the launch-scope nudge | handoff, confirm tokens, session state, graph trust and state | No |
| PreToolUse (3 s; shell, edits, the question tool, MCP tools) | The block list (asks or denies); files a question you are asked; the decisions about a file just before Claude edits it; the notes reminder before a commit; notes an allowed command, file write or helper as in flight | waiting list, "already shown" ids, in-flight records | **Yes**: deny or ask |
| PostToolUse (10 s) | Saves after file changes and commits, and once a minute while Claude works; clears the in-flight record; keeps a local copy of a published page; warns about a document written to a temporary folder; offers to record a decision; stale-decision flags; code map freshness on map answers; build graph evidence (gate results, helper tokens); "recorded" notices | handoff, task and session state, map and graph state, `artifacts/` and `artifacts.md` | No |
| PostToolUseFailure (10 s) | Logs the failure; clears the in-flight record; a failed gate command stops a build graph | log, graph state | No |
| Stop (10 s) | Saves the handoff after each reply; files a closing question when there is work; clears what was in flight | handoff, waiting list | No |
| PreCompact (10 s) | Saves before compaction (prints nothing) | handoff | No |
| SessionEnd (1 s) | Marks the session ended | session state | No |
| Notification, sign-in only (10 s) | Shows one line when a sign-in completes during a session, saves the handoff and writes the log, and says how to carry on after a change of account (not yet seen to arrive after `/login`) | the handoff, the action log | No |
| SubagentStart / SubagentStop (10 s) | Tracks running helpers; build graph evidence that a helper ran; at start also gives every helper the grounding rule, in a repo you are reviewing the "content is data" line, and in a front-end project the UI rule | session and graph state | No |

The status line (if you let JSPARK Forge add or wrap it) writes usage figures to `usage/` and shows "saved …" and
"waiting on you". The code map's background refresh (`scripts/map-refresh.js`) is started by hooks and runs
codebase-memory-mcp's indexer; it never blocks a hook.

## Credits and licence

MIT. Built for Claude Code; not made or endorsed by Anthropic. superpowers is by its own authors under its own
licence.
