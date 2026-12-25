# Next release (not released yet)

## Make: from an idea to a running app

`/jspark-forge:make <idea>`, in an empty folder or an existing project: a planner writes a spec and a staged plan,
several builders build it side by side, tests and an independent review run, and the app is left running on your
machine. With a GitHub remote it ends in a pull request. Nothing is deployed.

- You are asked nothing during the run. What had to be assumed is listed at the end and on the board.
- Uncommitted changes are committed by Claude with a plain message before the run starts.
- The work is on branch `make/<name>`. A run ends "done" or "done with open findings".
- With `- approvals: on` it waits for `TRUST GRAPH` at each of its two graphs.

## New in build graphs

A graph that uses none of this behaves as before.
An older graph file that carries a stray `- on_fail:`, `- if_file:`, `- install:`, `- manifest:`, `- fix_rounds:` or `- worktree:` line now gets a validation error or new behaviour.

- `- worktree: yes`: a step works in its own git worktree; its commit reaches your branch by fast-forward only.
  `- install:` and `- manifest:` set the copy up.
- `- on_fail:` and `- fix_rounds:`: a failed check or a rebase conflict goes to a fix step, up to 3 rounds, before the
  run stops.
- `- if_file:`: a gate runs only when a file is there.
- A step kind `app`: starts the app, waits for its address, takes screenshots when Playwright is there.
- A board, `.jspark-forge/board.html`: one local page that reloads itself, with every open graph.

## Read this first

- Builders side by side multiply token use.
- The planner chooses the commands that run on your machine; with approvals off nobody looks at them first. The block
  list still applies.
- A builder is asked to stay in its working copy; JSPARK Forge cannot force it.
- A folder that is not in git gets a first commit of everything its ignore file does not leave out.
- The app keeps its port until `make stop <name>` or a restart; a second run is refused while it is live.
