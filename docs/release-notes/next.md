# Next release (not released yet)

## The record guard never asks (issue #18)

- The `forge-state` block no longer opens an approval window. A session left alone cannot wait on it.
- Writing JSPARK Forge's notes file (`.jspark-forge/state/notes.md`) by its path is never what gets a command refused.
  The rest of the command is still judged.
- A variable set earlier in the same line (`F=work/plan`, then `$F/progress.md`; in PowerShell `$F = 'work/plan'`) is
  resolved before the command is judged. Only a plain one: set once, one word, in a statement of its own.
- A command that still cannot be read is allowed when the file it changes cannot be the record, and otherwise refused
  at once with the simpler form to use (one plain command, or the Write tool). Claude rewrites it and carries on.
- A change to the record (`state/graph-*`, `state/confirm.json`) is refused as before, also through a variable
  (that used to be a question; it is now a plain refusal).
- Every such decision is in the action log as an `AUTO` line.
- Also closed, found in review: PowerShell `Rename-Item` to a record file's name, a record file later in a comma list
  of paths, `cd -`, and Windows short names (`CONFIR~1.JSO`).
- `- disable: forge-state` in your personal `rules.md` switches off the "cannot be read" refusals and keeps the
  refusal of real changes to the record.
