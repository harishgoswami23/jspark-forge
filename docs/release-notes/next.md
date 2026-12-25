# Next release (not released yet)

## Make: from an idea to a running app

`/jspark-forge:make <idea>`, in an empty folder or an existing project: a planner writes a spec and a staged plan,
several builders build it side by side, tests run and a team of experts judges the work, and the app is left
running on your machine. With a GitHub remote it ends in a pull request. Nothing is deployed.

- You are asked nothing during the run. What had to be assumed is listed at the end and on the board.
- Uncommitted changes are committed by Claude with a plain message before the run starts.
- The work is on branch `make/<name>`. A run ends "done" or "done with open findings".
- With `- approvals: on` it waits for `TRUST GRAPH` at each of its two graphs.

## The expert team

Ten expert helpers judge a make run: architect, security, product, database, qa, devops, performance, ux, writer and
lead. They read the plan before anything is built, then the code, then the running app. Builders fix what they file.

- The default is the whole team. `/jspark-forge:make --team lean <idea>` keeps the reviewer and security, with the lead.
- A finding carries its proof, in one format that JSPARK Forge checks. A high finding without proof is refused.
- A run with a high finding still open ends "done with open findings". Open medium and low ones are listed.
- The scope is the idea, the spec, the plan and what was built. Anything else is a suggestion, never worked on. The
  stages are fixed, so experts cannot keep asking for another round.
- Findings files stay on your machine and are not committed; the summary never holds a proof.
- It costs much more: about 20 expert runs on the strongest model (lean: about 8), several times the tokens and time of
  a run without the team.
- A make run started before the team (on the unreleased make branch) is not carried over; start it again.
- It certifies nothing: no compliance sign-off, and nothing outside the run's own local address is tested.
- New in graph files: `{forge}` at the start of a gate's `run:` line, `- replaces:` on an app step, and ten more helper
  names.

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
