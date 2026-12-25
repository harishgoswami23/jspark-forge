---
name: build
description: Use when the user runs /jspark-forge:build or asks to run, continue or check a build graph (a build written as steps in .jspark-forge/graphs/<name>.md), or to start one from a template.
---
Run a build graph step by step. JSPARK Forge keeps the record and checks it; you do the work it hands out.

1. (In a graph file, a human step that must always have the person there at the time, such as a release, carries the
   line `- ahead: no`; the templates mark their release steps this way. Do not remove it.) If the user named no graph, list `.jspark-forge/graphs/*.md`. To start from a template, copy one of
   `${CLAUDE_PLUGIN_ROOT}/templates/graphs/` (software, documents, spike, ui, or planned when the spec and plan are already written) to `.jspark-forge/graphs/<name>.md` with the
   Write tool, never over an existing file, change its first line to `# Graph: <name>` (the title must match the file
   name), and help the user fill in its briefs. After copying a template: (a) set every `run:` line to the project's
   real commands (the template says `npm test` only as a placeholder): look at the `scripts` in package.json and at the
   lock file (package-lock.json, pnpm-lock.yaml, yarn.lock) to pick npm, pnpm or yarn, or use the project's own runner
   (pytest, go test ./..., and so on), and remove the template's comment lines about it once done; (b) say in each build
   brief that the builder commits its work on the current branch (no merge, no push), because the review step needs
   those commits. Then run
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" graph check <name>` and fix what it reports.
2. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" graph start <name>` (or `graph status <name>` to see a run in
   progress). By default approvals are off: the graph starts at once and lists the commands it will run; go on to
   step 3. Only where a rules.md says `- approvals: on` does it ask for `TRUST GRAPH <name>`: then show the user the
   commands it lists and stop: only the user types that. The user may also send it before you run `graph start`: JSPARK Forge then trusts the graph as it is and
   shows them what they trusted. They may name several graphs in one message (`TRUST GRAPH <a> <b>`); if one cannot
   be trusted, none is, and the answer gives the exact text for the rest. Every `TRUST GRAPH` message gets an answer; if the user says theirs got none, run
   `/jspark-forge:doctor`.
3. Loop: run `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" graph next <name>` and do exactly what it prints:
   - **agent step:** use the Agent tool with the subagent_type and the description it gives (keep the
     `[graph <name>/<step>]` marker); pass the brief and the inputs. Several agent steps printed together run side by
     side (dispatch them in one message). Write each helper's declared fields as JSON to the report file it names with the
     Write tool (never through the shell), then run the `graph done` command it prints as a command of its own. If a step fails, run `graph fail` with the reason.
   - **step with a working copy:** the hand-out names a folder and a branch. Put them in the helper's prompt: it works
     and commits only there. Give `graph next` a 10-minute limit (it makes the working copy and runs its install). If
     it says a working copy is made first, run `graph next` again. If it says a step was skipped, say so in your
     summary.
   - **fix round** (`Not stopped: fix round`, when a check or a step has `on_fail:`): the run goes on. Run
     `graph next`, which hands the named fix step the failing output; after it, the check runs again.
   - **app step:** run `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" graph app <name> <step>` with the Bash tool as a
     command of its own, with a 5-minute limit, not in the background. It starts the app, waits for its address and
     leaves it running.
   - **`{forge}` in a gate:** a `run:` line that begins `{forge} ` in the graph file means this machine's JSPARK Forge
     command line. The hand-out prints it written out: run what is printed. An app step with `- replaces:` stops the
     earlier step's app itself.
   - **gate step:** run each command with the Bash tool exactly as written, one per call. JSPARK Forge records the
     exit codes; if one fails, the run stops: show the user the command and its output. If a command can take longer
     than 9 minutes (a long end-to-end suite), do not run it directly: one tool call waits 10 minutes at most, and a
     command moved to the background is not recorded. Run
     `node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js" graph gate <name> <step>` with the Bash tool in the background
     instead: it runs the gate's commands itself and records their exit codes. When it ends, run `graph next` again.
     A gate can have `before:` lines (free memory, a port, a container). If `graph next` or `graph gate` says the gate
     is "not started" or "was not run" and what is missing, tell the user in plain words and wait: nothing failed, and
     you do not work around it. A gate can have a `retry:` line: when the full command fails, the gate is not failed
     yet: the retry command (only what failed) is next, then the full command once more; `graph gate` does all three
     by itself, and `graph next` names the command when you run them by hand. Never call a gate passed on a retry.
     `graph gate` keeps the output in a log file and prints the counts, the failing tests and, on a failure, the last
     lines: read the log only when those are not enough. When the user asks how far a background gate has got, run
     `graph status <name>` (it says "31 of 63 tests done, 0 failed"); do not read the log for that. When a message
     names flaky tests, tell the user their names: a flaky test is not a fixed test.
   - **human step:** with approvals off (the default) the step is passed by itself and recorded as not approved by
     anyone: do what the message says (keep its instruction text for your summary to the user, and carry on). With
     `- approvals: on`: show the user the instruction and stop. Only the user's own message `DONE <step>` completes it.
     The user may give their decision before the run reaches a step, by typing `APPROVE AHEAD <name> <step>` as their
     whole message (and withdraw it with `CANCEL APPROVAL <name> <step>`). You never type, suggest sending on their
     behalf, or imitate either: when the user asks how to leave a build running, tell them the message and which
     steps it applies to. A step marked `- ahead: no` (a release) always waits for them. When `graph next` prints
     that a step "is done: approved ahead by the person at <time>", tell the user so, with the instruction it prints,
     and go on. If a command prints that an approval given ahead was cancelled, tell the user.
   - **"is not started: build graph <other> has <step> under way":** two graphs never run helper steps or checks at
     the same moment unless both carry a `- lock: <name>` header line with different names. Nothing failed: go on
     with the other graph, and run `graph next` again when that step is done. Do not add or change a `- lock:` line
     to get past it; that is the user's call (it needs their `TRUST GRAPH` again).
   - **interrupted / stopped / finished:** show the user and wait.
   More than one graph can be open. `graph status` with no name lists every open graph and what each waits for;
   a graph waiting for the user does not hold up another one. When the same human step waits in two graphs, the
   user sends `DONE <name> <step>`.
4. Never add steps, skip a human step, edit `.jspark-forge/state/graph-*` files, or report outputs a helper did not
   give. After the run, show what each step returned and the time and tokens per step from `graph status <name>`.
