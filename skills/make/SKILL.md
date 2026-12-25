---
name: make
description: Use when the user runs /jspark-forge:make or asks to build an app or a feature from an idea without being asked questions.
---
Build the user's idea into an app that runs on their machine. The idea: $ARGUMENTS

A make run is two build graphs: `<name>-plan`, where a planner writes the spec, the plan and the tracks, and experts
read them, and `<name>-build`, where builders, checks and the team of experts do the work. JSPARK Forge keeps the record
and checks it; you do the work it hands out. By default you never ask the user anything during the run: the planner
writes down what it had to assume, and you list it at the end. If no idea was given, say how to give one
(`/jspark-forge:make <idea>`) and stop.

The team. Experts judge, builders fix. On the plan: architect, security, product and database. On the code: reviewer,
security, architect, database, devops, performance and writer. On the running app: qa, security, ux, product and
performance. A lead merges each stage into one list and, at the end, says which findings are still open. The default is
the whole team. When the user runs `/jspark-forge:make --team lean <idea>`, pass `--team lean` to `make start`, before
the idea and outside its quotes: `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" make start --team lean '<idea>'`. Lean
is the reviewer and security only, with the lead.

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
   - The steps of the plan graph are `plan`, `check-plan`, `fix-plan`; for each expert `plan-<expert>` and its check
     `check-plan-<expert>`; `plan-lead` and `check-plan-lead`; then `plan-revise` (the planner works the lead's list
     into the spec and the plan) and `check-plan-2`. The experts' steps follow "Findings files" below.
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
   - The steps of the build graph, in order: `build-<track>` and `fix-build-<track>`, `install`, `tests`, `fix-tests`;
     the code stage, `code-<expert>` with its `check-code-<expert>`, then `code-lead`, `fix-review`, `tests-final`,
     `fix-tests-final`; `app` and `fix-app`; the running app stage, `live-<expert>` with its check, then `live-lead`,
     `fix-live`, `tests-last`, `app-final`; then `verify` and `check-verify`. A stage with no expert on it is not in the
     graph, and neither is `app-final` when there is no address. Tracks that start together are also grouped in
     parallel steps, `tracks-<n>`, which you do not hand out yourself.
   - `fix-review` and `fix-live` are builder steps and always report the commit their hand-out asks for (`fix_commit`
     for `fix-review`): the current one when there was nothing to fix.
   - A fix round (`Not stopped: fix round`) is not the end of the run: run `graph next` and hand out what it prints.
   - When `graph next` prints the app step (a project with nothing to start has a plain check there instead), run
     `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" graph app <name>-build app` as a command of its own, with a 5-minute
     limit, not in the background. It starts the app, waits for its address and leaves the app running.
   - For `app-final`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" graph app <name>-build app-final` the same way.
     It stops the first app itself and starts it again from the fixed code: do not run `make stop` before it.

Findings files (both graphs). The experts and the lead cannot write files: each ends its report with one JSON block, and
you save it. This holds for every step `<stage>-<expert>`, `<stage>-lead` and `verify`, and for their redo steps.
- Dispatch the experts that are printed together in one message. Give each expert only its brief and the hand-out.
  Never paste one expert's findings into another expert's prompt; only the lead reads them, from the files its brief
  names.
- Take the JSON block at the end of the helper's report and save it with the Write tool, word for word, to the path its
  brief names: `.jspark-forge/make/<name>/findings/<stage>-<expert>.json` for an expert,
  `.jspark-forge/make/<name>/findings/<stage>.json` for a lead, `.jspark-forge/make/<name>/findings/open.json` for
  `verify`. Save the object only, without the fence lines. Then report the step's field with that path and run the
  `graph done` command it printed.
- Never correct, shorten or complete the JSON yourself. A report with no JSON block is not saved: dispatch a new helper
  of the same kind for the step. Never fix a finding yourself and never skip an expert: fixing is the builder's step,
  and who is on the run is decided before it.
- The check steps run `make check-findings`; run each command exactly as printed. A check that prints `Refused:` is not
  the end of the run. First run `graph next`: it hands out `redo-<stage>-<expert>` (or `redo-<stage>-lead`, or
  `redo-verify`). Then dispatch the same expert again with the Agent tool, a new helper of that kind (a message to the
  earlier one does not count), with the brief, the refusal's lines and its own earlier JSON. Save the corrected block
  over the file, report the redo step with the command its hand-out prints, and run `graph next`, which runs the check
  again. Keep this order (the refusal's last line gives the same one): a redo step can only be reported after a
  helper that started once it was handed out. At most 2 times, then the run stops.

The scope, and an end. The briefs say both rules; hold to them when you report.
- The scope of a run is its idea, `spec.md` and `plan.md`, and what was built from them. A finding is a defect, a risk
  or a gap in that. Something the idea did not ask for is not a finding: it goes to the list `out_of_scope`, is shown in
  the summary as a suggestion and is never worked on. A real bug or security weakness in what was built is in scope
  also when no requirement names it. The qa expert finds bugs in two passes: test cases from the spec, then a bug hunt
  with a fixed list.
- A run ends. The stages are fixed (plan, code, running app, one last check) and no expert asks for another round. The
  last check, by the lead, decides only on findings already listed and adds none: something new is one line under
  `out_of_scope` that starts "seen late:". A finding without proof never rises above low. A failed check gets at most 2
  fix rounds. Only an open high finding ends a run "done with open findings" (so does a list of findings that cannot be
  read, because nothing in it can be taken as checked). Do not start another review, and do not ask for one.

4. Finish. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" make finish <name>` and show the summary as printed. If
   it prints a `git push` line and a `gh pr create` line (the project has a GitHub remote), run both as printed, in
   that order; if one fails, say so. When it says why there is no pull request command, run only what it printed and
   tell the user why. Then tell the user, in plain words:
   - the app's link, or why there is no app to start;
   - the board's path;
   - the screenshots, or why there are none;
   - every assumption, one line each;
   - who worked and who did not, and why;
   - the findings by severity, and the verdict of the last check;
   - each open finding (a run with a high finding open is never called clean), and those not verified;
   - the findings the lead lowered and the files ignored. The summary also lists each finding the lead lowered in
     severity. It names each findings file that was ignored because its expert was not on this run. A run whose merged
     list of findings is missing ends "done with open findings".
   - the suggestions outside the scope, said to be suggestions that nothing was done about;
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
  limit; the block list covers the start command and the working copies. For the team: the shape of every findings
  file and the proof behind a high finding; that every expert on the run filed before the lead merged; that a redo is
  done by a new helper of the same kind; that the last check adds no finding and keeps each severity; that an open high
  finding ends the run "done with open findings".
- Asked for: that a builder stays in its working copy and inside the folders its track may change (the check at report
  time catches a builder that did not commit there, not one that also edited the main copy); that you run `git push`
  and open the pull request. For the team: that an expert followed its method in depth; that the security probe stayed
  on the run's own address; that a proof is true; that a finding is inside the scope (enforced: without
  proof it is never high, and low on the lead's list); that an expert changed no file (it has no edit tools, but it has a shell).
- Also true: builders that run side by side use several times the tokens, and a product from one sentence is only as
  good as the assumptions listed.
- Cost of the team: each expert is a helper on the strongest model. A whole team is about 20 such runs where a run
  without the team had 2; `--team lean` is about 8. That is several times the tokens and time.
- The team's verdict is not compliance sign-off: nothing is certified. The findings files stay on this machine: they are
  not committed, because they can hold working attack input, and the summary never holds a proof.
