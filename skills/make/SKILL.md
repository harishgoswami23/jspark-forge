---
name: make
description: Use when the user runs /jspark-forge:make or asks to build an app or a feature from an idea without being asked questions.
---
Build the user's idea into an app that runs on their machine. The idea: $ARGUMENTS

A make run is two build graphs: `<name>-plan`, where a planner writes the spec, the plan and the tracks, and
`<name>-build`, where builders, checks and a reviewer do the work. JSPARK Forge keeps the record and checks it; you do
the work it hands out. By default you never ask the user anything during the run: the planner writes down what it had
to assume, and you list it at the end. If no idea was given, say how to give one (`/jspark-forge:make <idea>`) and
stop.

1. Start. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" make start <idea>` with the idea in single quotes, so the
   shell changes nothing in it (write a `'` inside the idea as `'\''`). It saves the idea to
   `.jspark-forge/make/<name>/idea.md`, which the planner reads, and prints `<name>`, the path of the board and the
   next command. It also starts the plan graph: do not run `graph start` yourself (the one exception is approvals on,
   below).
   - If it refuses because of uncommitted changes, commit them with a plain message and start again, without asking.
     One exception: if a listed file holds a secret (a password, a key, an `.env` file), do not commit it; tell the
     user which file and stop.
   - If the refusal names `/jspark-forge:init --mine`, tell the user what it said and stop. Never run that command for
     them.
   - If it refuses because the app of an earlier run is still running, run the `make stop <name>` it names, then start
     again, without asking.
   - Any other refusal (a make run that is still open, no branch checked out): tell the user what it said and stop.
2. Plan. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" graph next <name>-plan` and do what it prints, with the
   loop of step 3 of `${CLAUDE_PLUGIN_ROOT}/skills/build/SKILL.md` (read that file now), until it says finished.
   - `check-plan` checks the planner's tracks file. When it fails, the run does not stop: a fix round goes to the
     planner by itself. Run `graph next` and send what the check said back to the planner, as the hand-out gives it.
     This happens at most 2 times. If the check fails after that, the run stops: tell the user what the check said and
     stop.
3. Build. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" make graph <name>`. It writes and starts the build graph
   and commits the plan files. Then loop on `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" graph next <name>-build`,
   with the same loop, until it says finished.
   - Give `graph next` a 10-minute limit: it makes the working copies and runs their installs.
   - When several hand-outs are printed together, dispatch all of them in one message, so the builders work at the same
     time.
   - Each builder works only in the working copy its hand-out names, and commits there, never in the main copy.
     Tell each builder: inside a working copy JSPARK Forge refuses a command it cannot read clearly (a `node -e` or
     `python -c` string that writes files, a delete or write through a variable, files piped into a delete); use the
     edit tools and plain commands instead. Put
     the folder, the branch and the hand-out's other lines in the helper's prompt, word for word.
   - The steps of the build graph are `build-<track>` and `fix-build-<track>`, `install`, `tests`, `fix-tests`,
     `review`, `fix-review`, `tests-final`, `fix-tests-final`, `review-2`, `app` and `fix-app`. Tracks that start
     together are also grouped in parallel steps, `tracks-<n>`, which you do not hand out yourself.
   - The reviewer cannot write files: it returns the text in its report. Before you run `graph done`, save that text
     yourself with the Write tool, word for word, under `.jspark-forge/make/<name>/`: `review.md` for step `review`,
     `open-findings.md` for step `review-2` (an empty file when nothing is open). `findings_path` and
     `open_findings_path` must name a file that exists.
   - `fix-review` always reports a commit in `fix_commit`: the current one when there was nothing to fix.
   - A fix round (`Not stopped: fix round`) is not the end of the run: run `graph next` and hand out what it prints.
   - When `graph next` prints the app step (a project with nothing to start has a plain check there instead), run
     `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" graph app <name>-build app` as a command of its own, with a 5-minute
     limit, not in the background. It starts the app, waits for its address and leaves the app running.
4. Finish. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" make finish <name>` and show the summary as printed. If
   it prints a `git push` line and a `gh pr create` line (the project has a GitHub remote), run both as printed, in
   that order; if one fails, say so. When it says why there is no pull request command, run only what it printed and
   tell the user why. Then tell the user, in plain words:
   - the app's link, or why there is no app to start;
   - the board's path;
   - the screenshots, or why there are none;
   - every assumption, one line each;
   - the review's verdict and any open findings (a run with open findings is never called clean);
   - what the summary lists under "Changes and retries": a graph changed during the run, flaky checks, fix rounds;
   - the time and tokens;
   - the pull request's link, when one was opened;
   - that the app keeps running and holds its port until
     `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" make stop <name>`.

If a report is refused with "the main copy has changes that are not committed", tell the user which files and whose
they seem to be; never discard them. Commit them on the run branch only when they are plainly this run's own work,
then report the step again.

If `make stop` says a process "could not be confirmed" as the app, do not end it yourself: tell the user its number
and the address.

If a run stops (a step failed and no fix round is left), do not call it done and do not run `make finish`: tell the
user which step failed, why, and which working copy was kept. To go on, run `graph rerun <name>-build <step>` (it hands
the step out again in the same working copy); to see where things stand,
`node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" make status <name>`; to end the run,
`node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" make stop <name>`. After a new session or a usage limit, run
`make status <name>` and go on with `graph next`.

Approvals. With approvals off (the default), never ask the user anything during a run. Only where a rules.md says
`- approvals: on` does `make start`, and then `make graph`, end by asking for `TRUST GRAPH <graph>`: show the commands
it lists and stop, by design. Only the user types that. Then run the `graph start <graph>` command that make printed
(the graph was not started while it waited), and after it `graph next`.

What is enforced and what is only asked for. Say it this way if the user asks, and never promise more.
- Enforced: the run's branch only moves forward to a builder's commit (fast-forward only; JSPARK Forge rebases when the
  branch has moved, and never resolves a conflict); the checks run and their exit codes are recorded; fix rounds have a
  limit; the block list covers the start command and the working copies.
- Asked for: that a builder stays in its working copy and inside the folders its track may change (the check at report
  time catches a builder that did not commit there, not one that also edited the main copy); that you run `git push`
  and open the pull request.
- Also true: builders that run side by side use several times the tokens, and a product from one sentence is only as
  good as the assumptions listed.
