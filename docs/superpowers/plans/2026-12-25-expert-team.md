# Expert Team Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A make run is staffed by ten expert helpers (architect, security, product, database, qa, devops, performance, ux, writer, lead) that read the plan, the code and the running app, file findings with proof in one checked format, and never let a run end "done" with a High finding open.

**Architecture:** Nothing new runs the work: the two make graphs get more steps. Each expert step is followed by a check step (`make check-findings`) whose failure goes back to the same expert through the existing fix rounds; a lead merges each stage into one list that the builder's fix step reads; a last lead step writes which findings are still open, and `make finish` reads that file itself. The runner gains two small things: `{forge}` at the start of a gate command, and `- replaces:` on an app step.

**Tech Stack:** Node >= 18 (CommonJS, built-ins only), git, `node --test`. Playwright only if the project already has it.

**Spec:** `docs/superpowers/specs/2026-12-25-expert-team-design.md`, on top of `docs/superpowers/specs/2026-12-25-make-design.md`. Where this plan's last two sections differ from the design, this plan wins.

## Global Constraints

- No new npm dependencies; `package.json` is not changed.
- A graph that uses neither `{forge}` nor `- replaces:` behaves exactly as before: same `hash`, `runHash`, `stepsHash`, same record keys, same messages. The guard is `tests/graph-worktree.test.js:62` ("graphs without the new fields keep their hashes and record keys"); Tasks 6 and 7 run it.
- Every git call carries `--no-optional-locks`.
- Plain words in everything a person or Claude reads: what happened, then what to do. The product is always "JSPARK Forge", never "Forge" alone (`tests/lint.test.js:110`). No em dash and no en dash in any agent file, brief, message, skill or doc; each task's test asserts `/[\u2013\u2014]/` does not match what it wrote. None of the brand's forbidden words (robust, powerful, comprehensive, seamless, intuitive, leverage, solutions, innovative, world-class, cutting-edge).
- A builder runs only the tests of what it changed (`node --require ./tests/helpers/isolate.js --test <files>`), never `npm test` (decision D-002). The whole suite runs once, by the main session, after Task 14.
- Builders of one wave work in the same working copy on files no other task of the wave touches. They do not run `git add`, `git commit`, `git stash` or `git checkout`: the main session commits each task after its report, and only when the output has the exact line `ℹ fail 0`.
- No module builds a `.jspark-forge` path with `path.join` itself (`tests/paths.test.js:35`): use `paths.repoForgeDir` / `paths.forgeDir`. Display strings such as `.jspark-forge/make/<name>/findings/code.json` are fine.
- The board is UI: its task loads `frontend-design:frontend-design` and `jspark-brand` first and checks a real screenshot.
- Exact values: `max_parallel: 3` in both graphs; `fix_rounds: 2` on every check; a findings file at most 200 KB and 60 findings; a gate command at most 200 characters after `{forge}` is written out; the experts' model is the strongest tier of `rules/model-tiers.json`.
- Nothing here goes against `.jspark-forge/decisions.md` (D-001: a helper's report is never the user's message; D-002: tests; D-003: speed tests).

## Review Focus

1. **The JSON was saved with its fence or with words around it** (` ```json ` first line, a sentence before the brace, a byte order mark, CRLF). Expected: the mark and CRLF are accepted; a fence or prose is refused with the parser's message and "save only the JSON object". Pinned in Task 2.
2. **An honest "nothing wrong"** on a tiny app: no findings, three lines under `checked`. Expected: valid. Empty `findings` and empty `checked`: refused. Pinned in Task 2.
3. **Attack input and markup in a finding** (`<script>`, `@name`, a link, back-ticks in `title`, `where`, `proof`). Expected: the board shows it as text; `summary.md` never holds a proof and wraps unsafe text as it does today (`scripts/lib/make.js:283`). Pinned in Tasks 9 and 10.
4. **The first app is gone, or its process number now belongs to something else, when `app-final` runs.** Expected: a dead app is not an error; a process that cannot be confirmed as that app is never stopped. Pinned in Task 7.
5. **Every switch at once** (lean, no `app.url`, the planner switches off all it may, one track, six tracks). Expected: every combination gives a valid graph, with the empty stage left out. Pinned in Task 8.

## Shared shapes (every task uses these names)

**Experts and stages.**

| Stage | Display word | Experts, in this order |
|---|---|---|
| `plan` | plan | architect, security, product, database |
| `code` | code | reviewer, security, architect, database, devops, performance, writer |
| `live` | in use | qa, security, ux, product, performance |

- Switchable by the planner (`tracks.json` `experts`): architect, database, qa, devops, performance, ux, writer. Never: security, product, lead. `reviewer` is not a key: it always works.
- Id letters: architect `ARC`, security `SEC`, product `PRO`, database `DB`, qa `QA`, devops `OPS`, performance `PERF`, ux `UX`, writer `DOC`, reviewer `REV`. Stage letters: plan `P`, code `C`, live `L`.
- Finding ids: an expert's `<LETTERS>-<stage letter><n>` (`SEC-C1`); a lead's merged `<stage letter>-<n>` (`C-1`).

**Step ids, fields and files** (`<s>` a stage, `<e>` an expert):

| What | Id or path |
|---|---|
| Expert step, its check, its redo step | `<s>-<e>`, `check-<s>-<e>`, `redo-<s>-<e>` |
| Lead step, its check, its redo step | `<s>-lead`, `check-<s>-lead`, `redo-<s>-lead` |
| Last check | `verify`, `check-verify`, `redo-verify` |
| Output field of an expert step, of a lead step, of `verify` | `<s>_<e>_path`, `<s>_findings_path`, `open_findings_path` |
| Expert file, merged list, open list | `.jspark-forge/make/<name>/findings/<s>-<e>.json`, `<s>.json`, `open.json` |
| Briefs | `.jspark-forge/briefs/<name>-<s>-<e>.md`, `<name>-<s>-lead.md`, `<name>-plan-revise.md`, `<name>-fix-review.md`, `<name>-fix-live.md`, `<name>-verify.md` |
| Check command | `{forge} make check-findings <name> <s> <e>`; for a lead `<s> lead`; for the last check `verify lead` |

**An expert's file** (the design's format, plus the id rule):

```json
{ "expert": "security", "stage": "code", "verdict": "one line",
  "findings": [ { "id": "SEC-C1", "severity": "high", "title": "A user reads another user's note",
    "where": "src/api/notes.js:41", "failure": "GET /notes/2 as user 1 returns user 2's note",
    "proof": "curl -s -b user1.txt http://127.0.0.1:3000/notes/2 -> 200 {\"owner\":2}",
    "fix": "check the owner in the query", "verified": true } ],
  "checked": ["what was looked at and found fine, one line each"],
  "not_checked": ["what could not be checked, and why"] }
```

**A lead's merged list** (`<s>.json`): `expert` is `"lead"`, `stage` the stage, `verdict`; `findings` as above with merged ids plus `sources` (expert finding ids) and, when the merged severity is below a source's, `why_lower`; `contradictions: [{ "between": ["SEC-C2", "PERF-C1"], "about": "...", "settled": "which side won and why" }]`; `order: ["C-2", "C-1"]` (the order to fix in). `live.json` may also hold `still_open: ["C-3"]`: code findings the lead found not fixed.

**The open list** (`open.json`): `{ "expert": "lead", "stage": "verify", "verdict": "one line", "findings": [ { "id": "C-1", "severity": "high", "title": "...", "where": "...", "state": "fixed" | "open" | "not verified", "proof": "how it was checked now" } ] }`.

**Make record** (`state/make-<name>.json`) gains: `team: { mode: 'full' | 'lean', stages: { plan: [], code: [], live: [] }, off: [{ expert, stage, why }], notes: [] }` and `findings: { high: { open, fixed, notVerified }, medium: {...}, low: {...}, total } | null`. `openFindings` stays a list of strings, now one per finding that is open or not verified: `[high] C-1 <title> (<where>)`. A record without `team` counts as `mode: 'full'`.

**Graph additions.** A gate `run:` or `retry:` line that starts with `{forge} ` is run as `node "<this machine's forge.js>" ...`. An app step may carry `- replaces: <app step>`; snapshot key `replaces`, guard key `replaces`, both only when used.

**Test helper for charters** (Tasks 3, 4 and 5 each paste it at the top of their own test file; no shared file, so the three can work at once):

```js
const ROOT = path.join(__dirname, '..');
const tiers = JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', 'model-tiers.json'), 'utf8'));
function charter(name, { tools = 'Read, Grep, Glob, Bash', letters, not = [] }) { // not: shared lines this file replaces
  const raw = fs.readFileSync(path.join(ROOT, 'agents', `${name}.md`), 'utf8').replace(/\r/g, '');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  assert.ok(m, `${name}: front matter`);
  const f = Object.fromEntries(m[1].split('\n').map(l => l.match(/^(\w+):\s*(.*)$/)).filter(Boolean).map(k => [k[1], k[2].trim()]));
  const body = m[2], flat = body.replace(/\s+/g, ' ');
  assert.equal(f.name, name);
  assert.equal(f.model, tiers.strongest.model);
  assert.equal(f.tools, tools);
  assert.match(f.description, /^Use for /);
  for (const w of ['strongest model', 'because', 'it cannot edit files']) assert.ok(f.description.includes(w), w);
  for (const h of ['Responsible for', 'Method', 'Never wave through', 'Evidence', 'Findings format', 'Limits']) assert.match(body, new RegExp(`^## ${h}$`, 'm'), h);
  for (const w of ['Goal', 'CAN change', 'CANNOT change', 'Done', 'Stop', 'JSPARK Forge', 'Evidence or it is not a finding',
    '"verified": false and is never high', 'You change no file', 'You install nothing', 'do not read the other files',
    'builders fix', '.jspark-forge/decisions.md', 'exactly one JSON block', 'not_checked'].filter(w => !not.includes(w))) assert.ok(flat.includes(w), `${name}: ${w}`);
  assert.doesNotMatch(raw, /[\u2013\u2014]/);
  assert.doesNotMatch(raw, /(?<!JSPARK )Forge/);
  assert.ok(raw.split('\n').every(l => l.length <= 120), `${name}: a line over 120 characters`);
  const block = body.match(/```json\n([\s\S]*?)\n```/);
  assert.ok(block, `${name}: the JSON example`);
  const example = JSON.parse(block[1]);
  if (letters) {
    assert.deepEqual(Object.keys(example), ['expert', 'stage', 'verdict', 'findings', 'checked', 'not_checked']);
    assert.equal(example.expert, name);
    assert.match(example.findings[0].id, new RegExp(`^${letters}-[PCL]1$`));
    assert.ok(flat.includes(`${letters}-`));
  }
  return { f, body, flat, example };
}
const has = (flat, points) => { for (const p of points) assert.ok(flat.toLowerCase().includes(p.toLowerCase()), p); };
```

**Charter text every expert file carries, word for word** (the ten differ only in the sections Responsible for, Method and Never wave through; `lead` swaps the JSON example and the id line for the merged shapes above):

````markdown
Work from the brief you were given (JSPARK Forge brief template: Goal, CAN change, CANNOT change, Done, Setup, Stop,
Outputs). Your CAN change is empty: you have no edit tools on purpose, so your findings stay independent of the work.
If the brief asks you to change files, say so and stop.

## Evidence
Evidence or it is not a finding. Every finding has:
- where: the file and line (src/api/notes.js:41), or the page address for something seen in the running app;
- failure: the input, then the wrong result;
- proof: a command and its output, a failing test, a request and its answer, or the path of a screenshot;
- fix: one specific change.
A claim you could not prove is filed with "verified": false and is never high. Do not guess: what you did not run or
read goes under not_checked, with the reason.
Severity. high: data is lost or exposed, a requirement of the idea is not met, the app does not start, or a main flow
fails. medium: wrong in an edge case, or costly to change later. low: polish.

## Findings format
End your report with exactly one JSON block and nothing after it. You cannot write files: the session that sent you
saves the block, word for word.
(the JSON example of "An expert's file" above, with this expert's name and letters)
Ids: your letters, a dash, the stage letter (P plan, C code, L in use), a number. An empty findings list is a fine
answer when checked says what you looked at.

## Limits
- You change no file, in the project or outside it, except scratch files in the temp folder.
- You install nothing, commit nothing and push nothing.
- You work alone: do not read the other files in the run's findings folder.
- You judge; builders fix. Never fix what you find.
- Respect .jspark-forge/decisions.md: a finding that asks to undo a recorded decision says so in its first words.
````

## Order and who can work side by side

| Wave | Tasks (side by side, no shared file) | Needs |
|---|---|---|
| 1 | 1, 2, 3, 4, 5, 6 | nothing |
| 2 | 7, 8, 9, 10 | 7: 6. 8: 1, 6. 9: 2. 10: 1, 2 |
| 3 | 11, 12, 13 | 11: 7, 8, 9, 10. 12 and 13: names from this plan only |
| 4 | 14, then the whole suite once (main session) | all |

Between waves these files are red and that is expected: after wave 2, `tests/make-cli.test.js` and `tests/make-e2e.test.js` (they still play the old review steps) until Tasks 11 and 14.

---

### Task 1: `team.js`: who works on a run, and the team's briefs

**Files:** Create `scripts/lib/team.js`. Test: create `tests/team.test.js`.

**Interfaces.** Consumes nothing. Produces (pure: no files, no processes):
- `EXPERTS` (the seven switchable names, in the order above), `ALWAYS = ['security', 'product', 'lead']`, `STAGES` (the table above), `MODES = ['full', 'lean']`, `WORD = { plan: 'plan', code: 'code', live: 'in use' }`.
- `stepId(stage, expert)`, `checkId(stage, expert)`, `redoId(stage, expert)`, `field(stage, expert)`, `leadField(stage)`, `findingsPath(name, base)` (`base` is `code-security`, `code` or `open`; returns the display path with forward slashes).
- `checkExperts(experts)` -> `string[]`. `undefined` is valid. Messages, exactly:
  - `"experts" must be an object: for each expert true, or {"on": false, "why": "one line"}.`
  - `"experts" names "<k>", which is not an expert (architect, security, product, database, qa, devops, performance, ux, writer).`
  - `expert "<k>" cannot be switched off: security, product and lead work on every run.`
  - `expert "<k>": to switch it off write {"on": false, "why": "one line"}; the reason is shown in the summary.` (for `false`, a missing or empty `why`, a `why` over 200 characters or with a line break)
- `resolve(tracks, mode)` -> the record's `team` value. `tracks` null (before planning): `stages.plan` only, `code` and `live` empty.
  - `full`: `plan` is all four, always. `code` and `live` are `STAGES` without the experts the planner switched off. Without `tracks.app.url`, `live` also loses security, ux and performance.
  - `lean`: `plan: ['security']`, `code: ['reviewer', 'security']`, `live: ['security']` with a url, else `[]`.
  - `off`: one entry per expert and stage left out. `why`: the planner's line; `switched off by --team lean`; `no app.url: there is nothing running to probe` (security), `no app.url: there is no page to look at` (ux), `no app.url: there is no address to time` (performance).
  - `notes`: without a url and with qa on, `qa: no browser cases, there is no app.url`.
- `takenIds(mode)` -> the track ids a brief or field of the team uses: every `<s>-<e>` and `<s>-lead`, plus `plan-revise`, `fix-live`, `live-fix`, `verify`.
- `planBriefs(name, mode)` and `buildBriefs(name, team, { url })` -> `{ '<file>.md': text }` in the shape of `templates/brief.md`, for the stage experts, the three leads, `plan-revise` and `verify` (not `fix-review`, `fix-live`: Task 8). Each text, checkable:
  - passes `lintBrief`; `CAN change: nothing: you have no edit tools. Your findings are saved for you.` (the planner's `plan-revise` brief instead has the plan brief's CAN change); `Outputs:` is the step's field.
  - Done names the file from `findingsPath` and says the report ends with one JSON block that the session saves there word for word.
  - Setup, by stage. plan: `idea.md`, `spec.md`, `plan.md`, `tracks.json` and the track briefs. code: the spec, the plan, then the code on this branch and its history. live with a url: `The app is running at <url>, started by JSPARK Forge. Work only against that address: never send a request to another host or port.` and the screenshots folder `.jspark-forge/make/<name>/shots/`. live without: `There is no app to start: use what was built as its README says.`
  - An expert that worked at an earlier stage is given the path of its own earlier file and told to say under `checked` which of those are fixed now. Every expert brief ends its Setup with `Do not read the other files in .jspark-forge/make/<name>/findings/.`
  - The `reviewer` brief holds the JSON example and the id line in full (its agent file is not changed), with letters `REV`.
  - A lead brief lists the expert files of its stage; `live-lead` also names `code.json` and `still_open`. `verify` lists the merged lists that exist, `plan-revise.md`, and the url when there is one. `plan-revise`: Done says `plan-revise.md` holds one line per finding of the list (its id, taken or not taken, what changed or why not) and that a high finding is taken unless it is wrong.

- [ ] **Step 1: failing tests**

```js
test('full team, web app: every stage in order, nothing off', () => {
  const t = T.resolve(WEB, 'full');
  assert.deepEqual(t.stages, T.STAGES); assert.deepEqual(t.off, []); assert.deepEqual(t.notes, []);
});
test('no app.url: security, ux and performance leave the live stage, each with its reason; qa gets a note', () => {
  const t = T.resolve(NO_URL, 'full');
  assert.deepEqual(t.stages.live, ['qa', 'product']);
  assert.deepEqual(t.off.map(o => `${o.expert}/${o.stage}`), ['security/live', 'ux/live', 'performance/live']);
  assert.deepEqual(t.notes, ['qa: no browser cases, there is no app.url']);
});
test('lean: reviewer and security; no live stage without a url', () => {
  assert.deepEqual(T.resolve(WEB, 'lean').stages, { plan: ['security'], code: ['reviewer', 'security'], live: ['security'] });
  assert.deepEqual(T.resolve(NO_URL, 'lean').stages.live, []);
  assert.ok(T.resolve(WEB, 'lean').off.every(o => o.why === 'switched off by --team lean'));
});
test('the planner switches an expert off: left out of code and live, still on the plan, the reason kept', () => {
  const t = T.resolve({ ...WEB, experts: { database: { on: false, why: 'nothing is stored' }, writer: { on: false, why: 'README only' } } }, 'full');
  assert.ok(t.stages.plan.includes('database')); assert.ok(!t.stages.code.includes('database')); assert.ok(!t.stages.code.includes('writer'));
  assert.deepEqual(t.off.find(o => o.expert === 'writer'), { expert: 'writer', stage: 'code', why: 'README only' });
});
test('before planning only the plan stage is known', () => assert.deepEqual(T.resolve(null, 'full').stages, { plan: T.STAGES.plan, code: [], live: [] }));
test('checkExperts: the four messages', () => {
  assert.deepEqual(T.checkExperts(undefined), []); assert.deepEqual(T.checkExperts({ ux: true, qa: { on: false, why: 'a library' } }), []);
  for (const k of ['security', 'product', 'lead']) assert.match(T.checkExperts({ [k]: { on: false, why: 'x' } })[0], /cannot be switched off: security, product and lead work on every run/);
  assert.match(T.checkExperts({ wizard: true })[0], /"wizard", which is not an expert/);
  for (const v of [false, { on: false }, { on: false, why: '' }, { on: false, why: 'a\nb' }, 'no']) assert.match(T.checkExperts({ ux: v })[0], /to switch it off write/);
  assert.match(T.checkExperts([])[0], /must be an object/);
});
test('ids, fields and paths', () => {
  assert.deepEqual([T.stepId('code', 'security'), T.checkId('live', 'qa'), T.redoId('plan', 'lead'), T.field('code', 'security'), T.leadField('live')],
    ['code-security', 'check-live-qa', 'redo-plan-lead', 'code_security_path', 'live_findings_path']);
  assert.equal(T.findingsPath('demo', 'open'), '.jspark-forge/make/demo/findings/open.json');
});
test('every brief passes the lint, names its file and field, and has no dash character', () => { /* planBriefs and buildBriefs for full, lean, NO_URL: lintBrief -> []; includes findingsPath; Outputs line; /[\u2013\u2014]/ absent; no bare "Forge" */ });
test('a live brief names the one address and forbids any other; without a url it says there is no app', ...);
test('the reviewer brief carries the format; the security brief at the code stage names its own plan file', ...);
```

- [ ] **Step 2:** run `node --require ./tests/helpers/isolate.js --test tests/team.test.js`; fails: module not found.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** run the file; `ℹ fail 0`.
- [ ] **Step 5 (main session):** `git --no-optional-locks add scripts/lib/team.js tests/team.test.js && git --no-optional-locks commit -m "Expert team: who works on a run, and the team's briefs"`

### Task 2: `findings.js`: the three checks and the count

**Files:** Create `scripts/lib/findings.js`, `tests/helpers/findings-fixtures.js`. Test: create `tests/findings.test.js`.

**Interfaces.** Consumes `paths.repoForgeDir`. Produces:
- `LETTERS` (the ten id letters above, keyed by helper name), `STAGE_LETTER`, `SEVERITIES = ['high', 'medium', 'low']`, `STATES = ['open', 'fixed', 'not verified']`.
- `checkExpert(text, { stage, expert, exists })` -> `string[]`; `exists(relPath)` -> boolean. Problems, exactly (`<id>` a finding's id, or `number <n>` when it has none):
  1. `it is not valid JSON (<parser message>). Save only the JSON object, without the fence lines or any words around it.`
  2. `it must be one object with "expert", "stage", "verdict", "findings", "checked" and "not_checked".`
  3. `"expert" is "<x>" and "stage" is "<y>", but this file is for <expert> at the <stage> stage.`
  4. `"verdict" must be one line of words.`
  5. `"findings", "checked" and "not_checked" must each be a list.`
  6. `finding <id> needs an id like <LETTERS>-<stage letter>1.`
  7. `finding <id> is listed twice.`
  8. `finding <id>: "severity" must be high, medium or low.`
  9. `finding <id> has no "<title|where|failure|fix>".` (one line per missing field)
  10. `finding <id>: "verified" must be true or false.`
  11. `finding <id> is high but not proven: a high finding needs "verified": true and a "proof" (a command and its output, a failing test, a request and its answer, or a screenshot). Prove it, or file it as medium with "verified": false.`
  12. `finding <id> says "verified": true but has no "proof".`
  13. `finding <id>: "where" names <file>, which is not in the project.` (only when `where` starts with a relative path followed by `:<line>` and is not an address; `exists` decides. A place without a line number is never looked up)
  14. `nothing was looked at: "findings" and "checked" are both empty. List what you checked, one line each.`
  15. `it is too large (over 200 KB or over 60 findings): keep each proof to the lines that matter.`
  A leading byte order mark and CRLF are accepted. Problem 1 or 2 ends the check.
- `checkLead(text, { stage, experts, codeIds })` -> `string[]`; `experts` is `{ <expert>: parsed file | null }` for every expert on at that stage; `codeIds` the merged ids of the code list (live only). Problems 1, 3, 4 as above (object keys: `expert`, `stage`, `verdict`, `findings`, `contradictions`, `order`), the per-finding problems 7 to 12 with `merged finding <id>`, and:
  - `the findings of <expert> are missing or not valid, so the list cannot be merged.`
  - `merged finding <id> needs an id like <stage letter>-1.`
  - `merged finding <id> names source "<s>", which no expert filed at this stage.`
  - `finding <s> of <expert> is in no merged finding: name it in "sources", so every finding can be traced.`
  - `merged finding <id> has no source and no proof: the lead adds a finding of its own only with "verified": true and a "proof".`
  - `merged finding <id> is <severity> but its source <s> is <higher>: keep the higher one, or say why in "why_lower".`
  - `contradiction <n> needs "between" (two or more finding ids of this stage), "about" and "settled" (which side won and why).`
  - `"order" must name every merged finding once (missing: <ids>; unknown: <ids>; twice: <ids>).` (only the parts that apply)
  - `"still_open" names "<id>", which is not in the code list.`
- `checkOpen(text, { merged })` -> `string[]`; `merged` is `[{ id, stage, severity, verified }]` from every merged list that exists. Problems 1, 3, 4, and:
  - `finding <id> of the <stage> list is missing: every merged finding gets a state.`
  - `"<id>" is in no merged list.` and `finding <id> is listed twice.`
  - `finding <id>: "state" must be open, fixed or not verified.`
  - `finding <id> is marked fixed without "proof": say how it was checked now (the command or request, and what it showed).`
  - `finding <id> is <x> in the merged list; its severity cannot change here.`
  - `finding <id> is marked not verified, but it was proven when it was filed: say open or fixed.`
- `file(dir, name, base)` -> absolute path. `read(dir, name)` -> `{ experts: { '<s>-<e>': object }, lists: { plan, code, live }, open }`, a missing or unparsable file as `null`; never throws.
- `tally(dir, name)` -> `null` when no merged list exists, else `{ high: { open, fixed, notVerified }, medium: {...}, low: {...}, total }`: from `open.json` when it parses, else every merged finding counts as open, or as not verified when its `verified` is false.
- Fixtures (`tests/helpers/findings-fixtures.js`, used by Tasks 9, 10, 11, 14): `finding(expert, stage, n, over)` (a valid high finding with proof), `expertFile(expert, stage, findings = [], over)` (valid; `checked: ['read the whole change']`), `leadFile(stage, expertFiles, over)` (one merged finding per source, `order` all), `openFile(lists, stateOf = () => 'fixed')` (valid; `proof` set for fixed).

- [ ] **Step 1: failing tests**

```js
const ok = (o, opt = CODE_SEC) => assert.deepEqual(F.checkExpert(JSON.stringify(o), opt), []);
const bad = (o, re, opt = CODE_SEC) => assert.match(F.checkExpert(typeof o === 'string' ? o : JSON.stringify(o), opt).join('\n'), re);
test('the fixtures are valid: an expert file with a high finding, and one with none but three things checked', () => { ok(X.expertFile('security', 'code', [X.finding('security', 'code', 1)])); ok(X.expertFile('security', 'code', [], { checked: ['a', 'b', 'c'] })); });
test('a byte order mark and CRLF are accepted; a fence or words around the object are not', () => {
  assert.deepEqual(F.checkExpert(`\uFEFF${JSON.stringify(X.expertFile('security', 'code')).replace(/,/g, ',\r\n')}`, CODE_SEC), []);
  for (const t of ['```json\n{}\n```', 'Here it is: {}', '']) bad(t, /not valid JSON .*Save only the JSON object/);
});
test('a file for another expert or stage is refused', () => bad(X.expertFile('qa', 'live'), /"expert" is "qa" and "stage" is "live", but this file is for security at the code stage/));
test('a finding without where, failure, fix or title is named, one line each', ...);
test('a high finding with verified false, or with an empty proof, is refused with what to do', () => {
  for (const over of [{ verified: false }, { proof: '' }, { proof: '   ' }]) bad(X.expertFile('security', 'code', [X.finding('security', 'code', 1, over)]), /SEC-C1 is high but not proven.*or file it as medium/);
});
test('medium with verified false and no proof is valid; verified true with no proof is not', ...);
test('ids: the letters and the stage letter; a double is named', () => { /* "SEC-1", "QA-C1", "SEC-P1" at the code stage -> /needs an id like SEC-C1/ */ });
test('where: a file with a line that is not in the project is refused; an address or a place without a line is not', ...);
test('nothing looked at: empty findings and empty checked', () => bad(X.expertFile('security', 'code', [], { checked: [] }), /nothing was looked at/));
test('not the expected shape is a refusal, never a throw', () => { for (const t of ['null', '3', '[]', '{"findings":3}', '{"expert":"security","stage":"code","verdict":"x","findings":[null],"checked":[],"not_checked":[]}']) assert.ok(F.checkExpert(t, CODE_SEC).length, t); });
test('61 findings or 201 KB is too large', ...);
test('lead: the merged fixture is valid; a lost finding, an unknown source, a lowered severity without why_lower, a bad order', () => {
  /* /finding SEC-C1 of security is in no merged finding/, /names source "X-1"/, /is medium but its source SEC-C1 is high/, /"order" must name every merged finding once \(missing: C-1\)/ */ });
test('lead: an expert file missing; a finding of its own without proof; a contradiction without settled; still_open outside the code list', ...);
test('open list: the fixture is valid; a missing id, an unknown id, fixed without proof, a changed severity, not verified for a proven one', ...);
test('tally: null without lists; all open before the open list; by state after it', () => { /* temp project; write code.json (1 high, 1 medium verified false), then open.json */ });
test('read never throws on a missing folder or a broken file', ...);
```

- [ ] **Step 2:** run `node --require ./tests/helpers/isolate.js --test tests/findings.test.js`; fails: module not found.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** run the file and `tests/paths.test.js`; `ℹ fail 0`.
- [ ] **Step 5 (main session):** commit `scripts/lib/findings.js tests/findings.test.js tests/helpers/findings-fixtures.js` as "Expert team: the findings format, checked".

### Tasks 3, 4, 5: the ten charters

Each task writes its agent files and one test file. Same front matter for all: `name`, `description: Use for <its work>. Runs on the strongest model, because <reason>; it cannot edit files.`, `model:` the strongest tier's model (today `fable`), `tools: Read, Grep, Glob, Bash` (ux: `Read, Grep, Glob, Bash, Skill`). No Edit, Write, NotebookEdit, WebFetch or WebSearch on any of them. The body: one opening sentence (`You are the JSPARK Forge <name> expert. ...`), the shared brief paragraph, then `## Responsible for`, `## Method` (numbered, split by stage with the lines `On the plan:`, `On the code:`, `On the running app:` as the table in the design has them), `## Never wave through`, then the three shared sections word for word. Aim under 110 lines a file.

The points below are the product. Each line is a string the test looks for (case ignored, white space flattened); the file must say each as a working instruction, in a sentence, not as a list of terms.

Steps for each of the three tasks:

- [ ] **Step 1:** write the test file: the charter helper from "Shared shapes", then per file `const c = charter('<name>', { letters: '<LETTERS>' }); has(c.flat, [ ...its points ]);` and the extra assertions named below.
- [ ] **Step 2:** run `node --require ./tests/helpers/isolate.js --test tests/<file>`; fails: no such file.
- [ ] **Step 3:** write the agent files.
- [ ] **Step 4:** run the file, then `tests/agents.test.js tests/gaps-model-map.test.js tests/plain.test.js`, then `node scripts/forge.js lint agents/<name>.md` for each; `ℹ fail 0` and `ok`.
- [ ] **Step 5 (main session):** commit the task's files.

#### Task 3: security, lead, architect

**Files:** Create `agents/security.md`, `agents/lead.md`, `agents/architect.md`. Test: create `tests/experts-a.test.js`.

**security** (letters `SEC`). Before writing, check the chapter names of OWASP ASVS 4.0.3 and the Top 10 of 2021 against a copy you can read; the names below are from memory.

| Section | Points the test looks for |
|---|---|
| On the plan | `STRIDE`; all six by name: `spoofing`, `tampering`, `repudiation`, `information disclosure`, `denial of service`, `elevation of privilege`; `trust boundar` (list the actors, entry points, stores and each boundary, then one row per element); `abuse case` per requirement; the plan must say `how people sign in`, `where secrets are kept` and which data is `personal data` |
| On the code: coverage | `ASVS` with its chapters by name: `Authentication`, `Session Management`, `Access Control`, `Validation, Sanitization and Encoding`, `Stored Cryptography`, `Error Handling and Logging`, `Data Protection`, `Communication`, `Business Logic`, `Files and Resources`, `API and Web Service`, `Configuration`; `Top 10` with `A01` to `A10` each by number and name (`Broken Access Control`, `Cryptographic Failures`, `Injection`, `Insecure Design`, `Security Misconfiguration`, `Vulnerable and Outdated Components`, `Identification and Authentication Failures`, `Software and Data Integrity Failures`, `Security Logging and Monitoring Failures`, `Server-Side Request Forgery`); `each of them is a finding, a line under checked, or a line under not_checked` |
| On the code: secrets | `git log` (the history too, not only the tree); `.env`; `BEGIN` (private keys); `the ignore file`; `never quote a secret in full` (first four characters) |
| On the code: authorization | `every route`; `a table`; the columns `who may call it` and `where the check is`; `another user's` (ask for a second user's object by id); `a row with no check is a finding` |
| On the code: input and sessions | `parameter` (queries built with parameters, never by joining text); `shell`; `path traversal`; `output encoding`; `file upload`; `HttpOnly`; `SameSite`; `CSRF`; `argon2`, `scrypt`, `bcrypt`; `rate limit`; `Content-Security-Policy`; `CORS` |
| On the code: dependencies | the audit command per stack: `npm audit`, `pnpm audit`, `pip-audit`, `cargo audit`, `govulncheck`, `bundler-audit`, `composer audit`, `dotnet list package --vulnerable`; `only when the tool is already there`; `the lock file` |
| On the running app | `only the address in your brief`; `never send a request to another host or port`; `before each request, check the host`; `no scanner`; `not a load test`; `test data you created`; the probes: `without signing in`, `as a second user`, `curl -sI` (headers), `error page` |
| Never wave through | `a route with no authorization check`; `a secret in the repository`; `a query built from user input`; `a password stored without`; `user input shown without escaping`; `a known vulnerability` |
| Limits (added) | `certifies nothing`; `SOC 2`; `attack input stays in your findings file` |

Extra assertions: `assert.doesNotMatch(c.f.tools, /Web/)`; the hard rule appears twice (Method and Limits): `c.flat.match(/another host/gi).length >= 2`.

**lead** (no letters; its example is the merged list, and its id line names `C-1`). The shared Limits line "do not read the other files" is replaced by `You are the only one who reads every expert's file`. Its test: `const c = charter('lead', { not: ['do not read the other files', 'not_checked'] })`, then `assert.deepEqual(Object.keys(c.example), ['expert', 'stage', 'verdict', 'findings', 'contradictions', 'order'])`, `assert.deepEqual(Object.keys(c.example.findings[0]).includes('sources'), true)` and `has(c.flat, ["You are the only one who reads every expert's file", ...its points])`.

| Section | Points |
|---|---|
| Merging | `same place and same failure` make one finding; `sources`; `every finding of every expert is in some merged finding`; `never drop a finding`; `take the highest severity`; `why_lower`; `never add a finding of your own without proof` |
| Contradictions | `two fixes that cannot both be done`; `between`, `about`, `settled`; `which side won and why`; the order that decides unless a reason is written: `correct and safe data first, then security, then what the idea asked for, then accessibility, then speed, then ease of change, then polish` |
| The order | `high first`; `a fix that others depend on comes before them`; `findings in the same file are listed together`; `not verified findings stay in the list and are never high` |
| On the running app | `still_open` (code findings that are not fixed) |
| The last check | `every merged finding of every stage gets a state`; `fixed`, `open`, `not verified`; `run the proof again`; `never mark a finding fixed on the builder's word`; `won't fix is open`; `the severity never changes here`; `only the address in your brief` |
| Never wave through | `a high finding lowered without a reason`; `a contradiction settled without saying who won`; `a finding marked fixed that you did not check` |

**architect** (letters `ARC`).

| Section | Points |
|---|---|
| Method | `quality` named from the idea, each as a scenario: `what happens`, `how the system should answer`, `how it is measured`; the qualities: `load`, `change`, `failure`, `data size`; `where the structure serves it or blocks it`; `a table` |
| On the plan | `the reason for the stack is written`; `an existing project keeps its stack`; `can_change` (track boundaries follow module boundaries); `shared code has one owner`; `hard to change later`: `the data model`, `the public interface`, `how people sign in`, `where state lives`; each with `the cost of changing it later` and `the other choice` |
| On the code | `planned against built` (a table of drift); `the direction of dependencies`; `a cycle` named module by module, found by reading the imports; `what happens when` a dependency is down; `one source of truth` |
| Never wave through | `a cycle between modules`; `business rules in the screen or the request handler`; `two sources of truth`; `code that cannot be tested without the network or the database` |

#### Task 4: product, qa, ux

**Files:** Create `agents/product.md`, `agents/qa.md`, `agents/ux.md`. Test: create `tests/experts-b.test.js`.

**product** (letters `PRO`).

| Section | Points |
|---|---|
| Method | `a table`; `each requirement in the idea and the spec`, numbered `R1`; the columns `its words`, `met, partly or not`, `where`, `how it was checked`; `read idea.md first` (the idea decides, the spec explains) |
| On the plan | `every requirement has a track`; `a requirement with no track is high`; `given, when, then` (an acceptance check per requirement); `can be read two ways` (name both and which the plan took); each assumption: `what the person loses if it is wrong` |
| On the running app | `walk each acceptance check yourself`; `from the README to the first success`; `the empty state`; `built but not asked for` (a finding, low or medium); `partly or not on a requirement of the idea is high` |
| Never wave through | `a requirement dropped without a word`; `a flow that cannot be finished end to end`; `an assumption that changes what is built and is not listed` |

**qa** (letters `QA`).

| Section | Points |
|---|---|
| Method | `write the cases from the spec, not from the code`; `a table`: `steps`, `expected`; by name: `equivalence partitioning`, `boundary value`, `state transition`, `error guessing`; `an exploratory session` with a written aim |
| The cases | `empty`, `one`, `the maximum`, `one more than the maximum`; `10,000 characters`; `emoji`; `right-to-left`; `spaces at the start and end`; `submit twice`; `the back button`; `reload in the middle`; `two tabs`; `reload: is the data still there`; `not found`; `the server fails` |
| On the running app | `run every case, not a sample`; `Playwright when the project has it or npx already has it, never installed`; without it `browser cases go under not_checked`; `console errors`; `pass or fail`; `steps to see it again`; `expected and actual`; `one line under checked per case that passed`; `test data you created`, named `qa-` |
| No app | `use it as its README says, with the same table` |
| Never wave through | `a main flow that fails`; `data lost on reload`; `a blank page or a stack trace for an error`; `a case you could not run reported as passed` |

**ux** (letters `UX`; tools include `Skill`).

| Section | Points |
|---|---|
| First | `load the frontend-design skill and the project's brand skill`; `never choose colours or a typeface yourself` |
| Method | `WCAG 2.1 AA`, by criterion number: `1.1.1`, `1.3.1`, `1.4.1`, `1.4.3`, `1.4.4`, `1.4.10`, `1.4.11`, `2.1.1`, `2.1.2`, `2.4.2`, `2.4.3`, `2.4.4`, `2.4.7`, `3.1.1`, `3.3.1`, `3.3.2`, `4.1.2`; `4.5:1` and `3:1`; `work the ratio out from the two colours and write it down`; `320`; `200 %` |
| On the running app | `the screenshots in your brief`; `375`, `768` and `1280`; `tab through every screen`; each screen in its states: `empty`, `loading`, `error`, `success`, `long content`; `every input has a visible label`; wording: `sentence case`, `a button says what it does`, `an error says what happened and what to do`, `one name for one thing`; the ten usability heuristics, among them `visibility of system status`, `user control`, `error prevention`, `recognition rather than recall` |
| Evidence (added) | `the screenshot's path and the measured value` |
| Never wave through | `text under 4.5:1`; `a control that cannot be reached by keyboard`; `an input without a label`; `an error state that shows nothing`; `a colour or typeface that is not the brand's` |

Extra assertion: `assert.equal(c.f.tools, 'Read, Grep, Glob, Bash, Skill')`.

#### Task 5: database, devops, performance, writer

**Files:** Create `agents/database.md`, `agents/devops.md`, `agents/performance.md`, `agents/writer.md`. Test: create `tests/experts-c.test.js`.

**database** (letters `DB`).

| Section | Points |
|---|---|
| First | `is anything stored`; `a file, SQLite or the browser's storage counts`; `if nothing is stored, say so under checked and stop` |
| Schema | `primary key`; `foreign key` with its `on delete` rule; `NOT NULL`; `unique` in the database, not only in code; `money is never a float`; `times in UTC`; `third normal form unless the reason is written` |
| Queries | `read every query path`; `a table`: the query, `file and line`, `the index it uses`; `name the query that will be slow`, with `the number of rows at which it hurts`; `a query inside a loop`; `no LIMIT`; `SELECT *`; `EXPLAIN` when a local database is there |
| Migrations | `read every migration, in order`; `can it be undone`; `drop`, `a narrower type`, `NOT NULL without a default` named with `the data that is lost`; `the migrations and the model code agree` |
| Writes | `one transaction`; `check, then insert` without a unique rule (two requests at once); `deleting`: what goes with it |
| Never wave through | `a migration that loses data without saying so`; `a rule of uniqueness kept only in code`; `money as a float`; `a query per row`; `a foreign key with no index on a table that grows` |

**devops** (letters `OPS`).

| Section | Points |
|---|---|
| Method | `a clean copy`: `git clone` into the temp folder; `follow the README word for word`; `every step that fails or is missing is a finding, with the command and its output`; `a port other than the run's`; `stop what you started` |
| Twelve-factor, by name | `codebase`, `dependencies` (declared, `the lock file is committed`), `config` (`in the environment`, `.env.example`), `backing services`, `build, release, run`, `processes`, `port binding` (the port comes from the environment), `disposability` (`SIGTERM`), `dev/prod parity`, `logs` (`to standard output`, `no secrets in logs`), `admin processes`; `say which do not apply and why` |
| Another machine | `the runtime version is pinned`; `upper and lower case in file names`; `a script that only works in one shell`; `line endings`; `an absolute path`; `the ignore file covers build output and env files` |
| Running it | `a way to tell it is up`; `a start that fails names the missing setting`; `test, start and build do what the README says` |
| Never wave through | `README steps that do not reach a running app on a clean copy`; `a required setting that is not documented`; `a path or machine name of one person's computer`; `a secret committed in a config file` |

**performance** (letters `PERF`).

| Section | Points |
|---|---|
| Rule | `measure before you claim`; every finding has `the measured number`, `the command that made it` and `the budget it is compared with`; `a suspicion without a number is filed with "verified": false` |
| On the code | `the size of the build output, file by file`, `gzip`; `the largest dependencies`; `a loop inside a loop over a list that grows`; `a query per row`; `a blocking call in a request`; `a list with no limit`; `a cache or list that only grows`; `a whole file read into memory`; `start-up time` |
| On the running app | `at least 20 requests each`; `median and p95`; `curl -w`; `time to first byte`; `the size of the answer`; `requests and bytes per page`; `memory before and after 200 requests`; `cold and warm`; `the budget in the spec, or the default you name`; `these numbers are from this machine` |
| Limits (added) | `not a load test`; `at most 5 requests at once and 500 in all`; `only the address in your brief` |
| Never wave through | `a query per row`; `a list endpoint with no limit`; `a page over its budget with no reason`; `the word slow without a number` |

**writer** (letters `DOC`).

| Section | Points |
|---|---|
| Method | `follow the docs as a person who has never seen the project`; `copy each command and run it as written`, in a copy in the temp folder; `each missing, wrong or out-of-order step is a finding, with what happened` |
| What the README must hold | `what it is, in one sentence`; `who it is for`; `what must be installed first, with versions`; `install`, `configure` (`every setting, with what it means and an example`), `run`, `test`; `the first thing to do with it`; `what to do when it fails` |
| Against the code | `every command, path, file name, option, port and address in the docs is looked up in the code`; `every code sample is run`; `a link to a file that is not there`; `outside links go under not_checked`; `a table`: each feature in the spec and where it is documented; `the same name as on the screen` |
| Words | `plain words`, `short sentences`, `an abbreviation is spelled out once`; `an error message says what happened and what to do` |
| Never wave through | `an install or start step that does not work as written`; `a command or option that does not exist`; `a required setting that is not documented`; `docs for a feature that was not built` |

### Task 6: `graph.js`: the ten helper names and `replaces`

**Files:** Modify `scripts/lib/graph.js:6`, `:79-81`, `:124`, `:130-160`; `scripts/lib/tiers.js:8`. Test: create `tests/graph-team-fields.test.js`.

**Interfaces.** Produces:
- `G.HELPERS` holds the fourteen names. The three messages at `:79-81` end with `(one of: planner, reviewer, builder, checker, architect, security, product, database, qa, devops, performance, ux, writer, lead)`; the words before the bracket stay (`tests/graph-file.test.js:72` matches `unknown helper "wizard"`).
- `tiers.HELPERS` holds the same fourteen, so `tierOfAgent('jspark-forge:security')` gives `strongest` once the agent file is there (and `null` before: it already fails open, `scripts/lib/tiers.js:28-31`).
- `validate` adds, in a pass after the steps like `fixTargets` (`:163`):
  - `"replaces:" belongs to an app step ("<id>" is <kind>)`
  - `app step "<id>": "replaces:" names a missing step "<x>"` / `must name another app step ("<x>" is <kind>)` / `cannot name itself`
  - `app step "<id>": "replaces: <x>" needs "<x>" to run first (add it to "after:", directly or through other steps)` (from `deps`, followed through)
- `parse` needs no change: an unknown key already lands on the step (`:55`).

- [ ] **Step 1: failing tests**

```js
test('each of the ten new helpers is a valid helper', () => { for (const h of ['architect', 'security', 'product', 'database', 'qa', 'devops', 'performance', 'ux', 'writer', 'lead']) ok(`# Graph: g\n## a (agent)\n- helper: ${h}\n`); });
test('an unknown helper is still refused, and the message lists the fourteen', () => bad('# Graph: g\n## a (agent)\n- helper: wizard\n', /unknown helper "wizard" \(one of: planner, reviewer, builder, checker, architect,.* lead\)/));
test('the model map knows the fourteen', () => assert.deepEqual([...require('../scripts/lib/tiers').HELPERS].sort(), [...G.HELPERS].sort()));
test('replaces: valid on an app step that comes after the app it names, directly or through other steps', () => ok(TWO_APPS));
test('replaces: not on a gate; not a missing step; not a gate; not itself; not without an after chain', () => { /* five bad() cases, one per message */ });
test('the five templates still validate', () => { /* templates/graphs/*.md -> [] */ });
```

- [ ] **Step 2:** run `node --require ./tests/helpers/isolate.js --test tests/graph-team-fields.test.js`; fails on `unknown helper "architect"`.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** run the file, then `tests/graph-file.test.js tests/graph-make-fields.test.js tests/graph-worktree.test.js tests/gaps-model-map.test.js`; `ℹ fail 0`.
- [ ] **Step 5 (main session):** commit `scripts/lib/graph.js scripts/lib/tiers.js tests/graph-team-fields.test.js` as "Expert team: ten helper names, and replaces on an app step".

### Task 7: the runner: `{forge}` and `replaces` (needs 6)

**Files:** Modify `scripts/lib/graph-run.js`: `load` 95-121, `snapshot` 126-132, `makeKeys` 135-143, `makeFacts` 213-216, `next` 794-797, `app` 1352-1433. Test: create `tests/graph-replaces.test.js`.

**Interfaces.** Produces:
- `expand(cmd)` (not exported): a line that starts with `{forge} ` becomes `node "<FORGE_JS>" ` plus the rest; any other line is returned as it is. Used in exactly two places: `snapshot` (a gate's `run` and `retry`: the run's copy, so what is handed out, matched and run is the written-out command) and the `runs` list of `load` (what TRUST GRAPH shows). `guard.gates`, and so `runHash`, keep the line as written: trust does not change with the machine or the plugin's version.
- `load` adds one error per gate line whose written-out form fails `G.isSimple`: `gate "<id>": with {forge} written out the command is over 200 characters or holds a character a command cannot have; install the JSPARK Forge plugin in a shorter, plain path`.
- `makeKeys`: `replaces` on an app step, only when set. `load`: `guard.replaces = [[id, replaces]]` only when not empty. `makeFacts`: `App <id> first stops the app that <x> started`.
- `next`, app branch: with `replaces`, the hand-out's second line ends `... It first stops the app that step <x> started.`
- `app()`: in its first `update`, also read `other = s.steps[x.replaces].app` when `x.replaces`. After the block list check and before `A.start`: when `other` and `A.alive(other.pid)`: `A.owns(other)` -> `A.stop`, wait up to 5 s, and the answer starts with `The app that <x> started (process <pid>) was stopped first.`; not owned -> `The app that <x> started is recorded as process <pid>, but that process could not be confirmed as it; nothing was stopped.` (the existing "something already answers" answer then covers a taken port, `:1404-1406`). `other` missing or dead: nothing said. On success the step records `replaced: { step, pid }` when something was stopped.

- [ ] **Step 1: failing tests** (CLI and hooks as in `tests/graph-worktree.test.js:25-47`; `opts.start` and `opts.shots` of `app()` for the app cases, real tiny servers for the stop cases as in `tests/app-step.test.js`)

```js
test('a graph with neither {forge} nor replaces: no replaces key in its guard or its run copy', () => { /* L.guard, st.graph.steps[0] keys as tests/graph-worktree.test.js:74 */ });
test('{forge}: the run copy and the commands shown hold the written-out command; the guard keeps the line as written', () => {
  const L = G.load(dir, 'g');
  assert.equal(L.runs[0], `node "${FORGE.replace(/\\/g, '/')}" graph status`); assert.deepEqual(L.guard.gates[0][1], ['{forge} graph status']);
  cli(dir, 'start', 'g'); assert.equal(st(dir).graph.steps[0].run[0], L.runs[0]);
});
test('{forge}: the gate is handed out written out, and graph gate passes it', ...);
test('{forge} only at the start of a line: "echo {forge}" is left as it is', ...);
test('approvals on: TRUST GRAPH lists the written-out command and says which app is stopped first', ...);
test('replaces: the first app is stopped, the second answers, replaced is on record', async () => { /* app then app-final on the same port; pid differs; !A.alive(first) */ });
test('replaces: the first app already ended: nothing is said about it and the second starts', ...);
test('replaces: a live process that is not that app (at far in the past) is not stopped, and the answer says so', ...);
```

- [ ] **Step 2:** run `node --require ./tests/helpers/isolate.js --test tests/graph-replaces.test.js`; fails.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** run the file, then `tests/graph-worktree.test.js tests/graph-fix-app.test.js tests/graph-run.test.js tests/graph-gate.test.js tests/graph-auto.test.js tests/graph-trust-early.test.js tests/v07.test.js tests/approvals-off.test.js`; `ℹ fail 0`; no `node` process of the test left.
- [ ] **Step 5 (main session):** commit `scripts/lib/graph-run.js tests/graph-replaces.test.js` as "Expert team: {forge} in a gate command, and an app step that replaces another".

### Task 8: `make-plan.js`: the tracks check and both graphs with the team (needs 1, 6)

**Files:** Modify `scripts/lib/make-plan.js:9` (`TAKEN_IDS`), `:76-112` (`checkTracks`), `:119-154` (`buildGraph`, `planGraph`), `:160-235` (`briefs`). Test: modify `tests/make-plan.test.js` (the tests at `:113-135`, `:158-187` are rewritten; the rest stays).

**Interfaces.** Consumes `team.*`, `G.parse`, `G.validate`. Produces:
- `checkTracks`: adds `team.checkExperts(obj.experts)`; a track id in `team.takenIds('full')` is refused with the existing "pick another" message.
- `planGraph(name, checkCommand, { mode = 'full' } = {})`: header `- max_parallel: 3`; steps as in "Settled in the plan", point 3.
- `buildGraph(name, tracks, { mode = 'full' } = {})`: steps as in "Settled in the plan", points 4 to 6. The build, `install`, `tests` and their fix steps are as today (`:120-136`). Same input, same text; no path of this machine in it (the check commands start with `{forge}`). The order in the file decides `G.order` where steps are free, and the tests compare it: within a stage write every expert step first, then every check, then the redo steps, then the lead, its check and its redo step (the same in `planGraph`).
- `briefs(name, idea, { tracks, mode = 'full' } = {})`: without `tracks`, the plan brief and `team.planBriefs`; with `tracks`, `<name>-fix.md` (as today), `<name>-fix-review.md`, `<name>-fix-live.md` (only with a live stage) and `team.buildBriefs`. `review.md`, `review-2.md` and their briefs are gone.
  - `fix-review`: Setup `read the list named in your inputs (code_findings_path): fix its findings in the order its "order" gives, high first`; Done `every finding is fixed, or your report says for which id why not; the tests pass; the fixes are committed; fix_commit is the last commit (the current one when there was nothing to fix)`.
  - `fix-live`: the same for `live_findings_path`, plus `and every code finding its "still_open" names (read them in code_findings_path)`; Outputs `live_fix_commit`.
  - The plan brief's `tracks.json` example gains `"experts":{"database":{"on":false,"why":"nothing is stored"}}` and the line `Switch an expert off only with a reason; security and product cannot be switched off.`

- [ ] **Step 1: failing tests** (replace and add)

```js
const ids = (g, re = /^(fix|redo)-/) => G.order(g).filter(id => !re.test(id));
test('the build graph, full team, web app: the exact steps in order', () => assert.deepEqual(ids(graphOf(EXAMPLE)), FULL_WEB)); // the list of point 4
test('no app.url: the app step is a check, qa and product use what was built, there is no app-final', () => assert.deepEqual(ids(graphOf(NO_URL)), FULL_NO_URL)); // point 5
test('--team lean: reviewer and security; without a url the live stage is left out', () => { assert.deepEqual(ids(graphOf(EXAMPLE, 'demo', 'lean')), LEAN_WEB); assert.deepEqual(ids(graphOf(NO_URL, 'demo', 'lean')), LEAN_NO_URL); });
test('an expert step: its helper, brief and field; its check runs make check-findings and goes back to the same expert, 2 rounds', () => {
  const g = graphOf(EXAMPLE);
  const [s, c, r] = ['code-security', 'check-code-security', 'redo-code-security'].map(id => step(g, id));
  assert.deepEqual([s.helper, s.brief, s.after, s.gives], ['security', '.jspark-forge/briefs/demo-code-security.md', ['tests'], ['code_security_path']]);
  assert.deepEqual([c.kind, c.run, c.after, c.on_fail, c.fix_rounds], ['gate', ['{forge} make check-findings demo code security'], ['code-security'], 'redo-code-security', '2']);
  assert.deepEqual([r.helper, r.brief], ['security', s.brief]);
});
test('the lead comes after every check of its stage; the fix step needs its list', () => {
  const g = graphOf(EXAMPLE);
  assert.deepEqual(step(g, 'code-lead').after, T.STAGES.code.map(e => `check-code-${e}`));
  assert.deepEqual([step(g, 'fix-review').after, step(g, 'fix-review').needs, step(g, 'fix-review').gives], [['check-code-lead'], ['code_findings_path'], ['fix_commit']]);
  assert.deepEqual([step(g, 'fix-live').needs, step(g, 'fix-live').gives], [['code_findings_path', 'live_findings_path'], ['live_fix_commit']]);
  assert.deepEqual([step(g, 'app-final').replaces, step(g, 'app-final').after, step(g, 'app-final').on_fail], ['app', ['tests-last'], 'fix-app-final']);
  assert.deepEqual([step(g, 'verify').helper, step(g, 'verify').after, step(g, 'verify').needs, step(g, 'verify').gives], ['lead', ['app-final'], ['code_findings_path', 'live_findings_path'], ['open_findings_path']]);
});
test('a switched-off expert has no step, and the lead does not wait for it', ...);
test('every combination is a valid graph: full and lean, url and none, 1 and 6 tracks, everything switched off that may be', () => { /* 2 x 2 x 2 x 2: G.validate -> [] */ });
test('same input, same graph; no path of this machine in it', () => { assert.equal(P.buildGraph('demo', EXAMPLE), P.buildGraph('demo', JSON.parse(JSON.stringify(EXAMPLE)))); assert.doesNotMatch(P.buildGraph('demo', EXAMPLE), /forge\.js/); });
test('the plan graph, full and lean: the exact steps; max_parallel 3; check-plan-2 goes back to the planner', () => { /* point 3 */ });
test('checkTracks: experts are checked; a track named like a team step is refused', () => {
  assert.match(errors({ ...EXAMPLE, experts: { security: { on: false, why: 'x' } } }), /cannot be switched off/);
  for (const id of ['code-security', 'plan-lead', 'verify', 'fix-live', 'live-fix', 'plan-revise']) assert.match(errors(make([track(id, ['src/**'])])), /pick another/);
});
test('briefs: before planning the plan-stage ones, after it the rest; each passes the lint whatever the idea says', ...);
```

`FULL_WEB`, `FULL_NO_URL`, `LEAN_WEB`, `LEAN_NO_URL` are the lists of points 4 to 6 below without the fix and redo steps.

- [ ] **Step 2:** run `node --require ./tests/helpers/isolate.js --test tests/make-plan.test.js`; the new tests fail.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** run the file and `tests/team.test.js`; `ℹ fail 0`.
- [ ] **Step 5 (main session):** commit `scripts/lib/make-plan.js tests/make-plan.test.js` as "Expert team: both graphs are written with the team".

### Task 9: the board: a team panel and the findings count (UI; needs 2)

Load `frontend-design:frontend-design` and `jspark-brand` first, and follow them. What is already fixed by the brand and the board as built (`scripts/lib/board.js:136-173`): Inter only, the exact colours, squared cards with one orange edge, spacing from 4, 8, 12, 16, 24, 32, 48, status colours for status only, a table with an ink header row and white bold text. The new parts sit between the app link and the graphs. Orange stays an accent: none is added by these panels.

**Files:** Modify `scripts/lib/board.js:104-132` (`collect`), `:136-173` (CSS), `:211-219` (`makeHtml`); `docs/make/board-sample.png` (made again from the new fixture). Test: modify `tests/board.test.js`.

**Interfaces.** Consumes `findings.tally(dir, name)`, `findings.LETTERS`, the record's `team`. Produces, per make run in `collect`:
- `team: [{ expert, state, stages, note }]`: one row per helper in `Object.keys(LETTERS)` or `lead` that has a step in the run's graphs or an entry in `team.off`, in the order reviewer, architect, security, product, database, qa, devops, performance, ux, writer, lead. `state`: `Working` when one of its steps (redo steps too) is running or interrupted; `Failed` when one failed; `Done` when all its steps that are not standby are done; `Not on this run` when it has no step; else `Waiting`. `stages`: the display words of the stages it has steps in. `note`: for `Not on this run` the reason; for an expert left out of one stage `Not <stage word>: <why>`. A run with no such helper (a record from before the team) gives `[]` and no panel.
- `findings`: the tally, or `null`.
- Copy (sentence case): panel titles `Team` and `Findings`; the states above; the table's header `Severity`, `Open`, `Fixed`, `Not verified`; rows `High`, `Medium`, `Low`; with no list yet `No findings filed yet`; under the table, while there is no open list, `Not checked again yet: every finding counts as open`.
- Every value goes through `esc`. Still no `<script`, no outside address.

- [ ] **Step 1: failing tests** (add; fixtures from `tests/helpers/findings-fixtures.js`)

```js
test('the team panel: one row per expert with its state and stages; a redo step that is running makes it Working', ...);
test('an expert that did not work is listed with its reason, as text', () => { /* team.off why '<b>none</b>' -> html includes '&lt;b&gt;none&lt;/b&gt;' and 'Not on this run' */ });
test('an expert left out of one stage keeps its row and says which stage and why', ...);
test('findings are counted by severity and state from the open list; before it every finding counts as open', ...);
test('no list yet: "No findings filed yet"; a run from before the team has neither panel', ...);
test('a finding title with markup never reaches the page as markup (the page shows counts, and the open list as text)', ...);
```

The tests at `tests/board.test.js:85`, `:97` and `:205` are run again unchanged: the model test gains `team: []` and `findings: null`.

- [ ] **Step 2:** run `node --require ./tests/helpers/isolate.js --test tests/board.test.js`; the new tests fail.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** run the file; `ℹ fail 0`. Then render a fixture (one run in the middle of the code stage: two experts working, three done, one failed, one not on this run with a reason, 2 high open, 3 medium fixed, 1 low not verified) to a file in the temp folder, open it, take a screenshot at 1280 and 375 px wide, look at both, and fix what is wrong: the panels must read before the step cards do, and nothing may overflow at 375. Save the 1280 one as `docs/make/board-sample.png`. Report both paths.
- [ ] **Step 5 (main session):** commit `scripts/lib/board.js tests/board.test.js docs/make/board-sample.png` as "Expert team: the board shows the team and the findings".

### Task 10: `make-team.js`: the check command and the end of a run (needs 1, 2)

**Files:** Create `scripts/lib/make-team.js`. Test: create `tests/make-team.test.js`.

**Interfaces.** Consumes `team.*`, `findings.*`, `paths.repoForgeDir`, `paths.forgeDir`. Produces:
- `teamOf(dir, name, mode)` -> `team.resolve(<tracks.json parsed, or null>, mode)`.
- `checkFindings(dir, name, stage, expert, { mode })` -> `{ text, code }`. Texts, exactly:
  - valid expert: `The findings of <expert> (<stage word>) are valid: <n> findings (<h> high, <m> medium, <l> low), <c> lines under "checked".`
  - valid lead: `The merged list of the <stage word> stage is valid: <n> findings from <k> experts, <c> contradictions settled.`
  - valid last check: `The list of what is still open is valid: <n> findings: <f> fixed, <o> open, <v> not verified.`
  - refused (code 1), for all three:
    ```
    Refused: .jspark-forge/make/<name>/findings/<base>.json
    - <problem>
    - <problem>
    Send these lines to the same expert (jspark-forge:<helper>), save its corrected JSON to that file, then run graph next.
    ```
  - the file is not there (code 1): the same frame with the one problem `the file is missing: save the expert's JSON block there, word for word.`
  - `There is no "<expert>" at the "<stage>" stage. Stages: plan, code, live, verify.` (code 1) and `<expert> is not on this run at the <stage word> stage, so there is nothing to check.` (code 1).
  - `exists` for problem 13 looks in the project folder; the lead's `experts` are the files of every expert `teamOf` has at that stage; the last check's `merged` comes from the lists that exist.
- `closing(dir, name, rec, { md })` -> `{ state, verdict, openFindings, findings, sections }`:
  - `state`: `done with open findings` when a finding of the open list is `high` and `open`, or when the open list is missing or does not pass `checkOpen`; else `done`.
  - `verdict`: the open list's, one line.
  - `openFindings`: one string per finding that is `open` or `not verified`: `[high] C-1 <title> (<where>)`, `[medium, not verified] ...`. Never a proof. Unreadable list: the one line `The list of open findings could not be read (.jspark-forge/make/<name>/findings/open.json).`
  - `findings`: `tally`.
  - `sections` (blocks for `summary.md`, every free text through `md`):
    1. `Team (<mode>):` with `- security: plan, code, in use` per expert that worked, then `Did not work:` with `- writer (code): <why>` per `off` entry and `- <note>` per note, or `Did not work: nobody was left out`.
    2. `Findings by expert:` with `- security: 1 high, 2 medium, 0 low` per expert file, or `Findings by expert: none filed`.
    3. `Findings: 9 in all: 7 fixed, 1 open, 1 not verified` (or `Findings: none`).
    4. `Open findings:` with the open ones, or `Open findings: none`.
    5. `Not verified:` with those, only when there are any.
    6. `Contradictions the lead settled:` with `- SEC-C2 and PERF-C1: <settled>`, only when there are any.

- [ ] **Step 1: failing tests** (a temporary project with `markOwn`, files written with the fixtures)

```js
test('check-findings: a valid expert file, a valid merged list and a valid open list each say what they hold, exit 0', ...);
test('check-findings: a refusal has the file, one line per problem and what to do next, exit 1', () => {
  assert.equal(r.code, 1);
  assert.match(r.text, /^Refused: \.jspark-forge\/make\/demo\/findings\/code-security\.json\n- finding SEC-C1 is high but not proven/);
  assert.match(r.text, /Send these lines to the same expert \(jspark-forge:security\), save its corrected JSON to that file, then run graph next\.\n$/);
});
test('check-findings: a missing file, an unknown stage, an expert that is not on this run', ...);
test('check-findings for the lead: an expert file that is missing is named; an expert that is switched off is not waited for', ...);
test('closing: a high finding open -> done with open findings; only medium open -> done, and it is still listed', ...);
test('closing: no open list, or one that does not pass the check -> done with open findings and the line that says so', ...);
test('closing: the summary blocks name who worked, who did not and why, the counts, and the contradiction', ...);
test('closing: no proof ever reaches the summary, and a title with markup is a code span', () => { /* proof 'curl ... DROP TABLE' absent from sections.join(); title '<img src=x>' wrapped by md */ });
```

- [ ] **Step 2:** run `node --require ./tests/helpers/isolate.js --test tests/make-team.test.js`; fails: module not found.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** run the file and `tests/paths.test.js`; `ℹ fail 0`.
- [ ] **Step 5 (main session):** commit `scripts/lib/make-team.js tests/make-team.test.js` as "Expert team: the findings check command and what the end of a run says".

### Task 11: `make.js` and the command line (needs 7, 8, 9, 10)

The largest task. It wires what waves 1 and 2 built; it adds no rule of its own.

**Files:** Modify `scripts/lib/make.js:89-157` (`start`), `:189-232` (`graph`), `:236-240` (`appOf`), `:263-272` and `:286-307` and `:324-354` (`finish` and the summary), `scripts/forge.js:1100-1119` (`cliMake`). Create `tests/helpers/make-run.js`. Test: modify `tests/make-cli.test.js` (`planned` `:69-82`, `built` `:84-99`, the tests at `:276` and `:324`, new tests).

**Interfaces.** Produces:
- `forge.js make start [--team full|lean] <idea...>`; another value: `The team is full or lean. Example: make start --team lean <idea>` and nothing is made. `forge.js make check-findings <name> <stage> <expert>` prints `makeTeam.checkFindings(...).text` and exits with its code. The usage line names both.
- `start(dir, idea, sid, { open, forgeJs, team = 'full' })`: the record gets `team: team.resolve(null, mode)`. The plan graph's check is `{forge} make check <name>`. The path check (`:97-101`) now tests the longest command written out: `node "<forge.js>" make check-findings <name> code performance`. It writes every file of `plan.briefs(name, idea, { mode })`. The start message gains one line: `Team: full (<n> experts read the plan before anything is built).` or `Team: lean (the reviewer and security only).`
- `graph()`: `plan.buildGraph(name, tracks, { mode })`; writes every file of `plan.briefs(name, idea, { tracks, mode })`; commits the same kinds of files as today (the build graph too: it holds no path of this machine any more); sets `rec.team = team.resolve(tracks, mode)`; its message gains `Team: <the experts of the code and live stages>.` and, when `off` is not empty, `Not on this run: <expert> (<why>); ...`.
- `appOf()`: the last app step in graph order that has an address, not the first.
- `finish()`: the app is the last app step's; `state`, `verdict`, `openFindings` and `findings` come from `makeTeam.closing`; `summaryText` puts `closing.sections` where "Review verdict" and "Open findings" are today, keeping the line `Review verdict: <verdict or "none given">` above them.
- `tests/helpers/make-run.js`, used by this task's tests and by Task 14: `module.exports = (FORGE, SID) => ({ env, forge, make, graph, helper, report, state, record, play })`. `play(dir, graphName, { agent, findings, until } = {})` runs `graph next` in a loop until it prints `finished` or `Stopped`, or `until(stepId)` is true (at most 200 turns), and for each step handed out:
  - a gate: `graph gate`; an app step: `graph app`;
  - an agent step: `agent(step)` when given and it returns outputs (the planner and builders are always the caller's); otherwise by helper: an expert writes `findings(stage, expert)` or `expertFile(expert, stage)` to its file and reports its field; `<s>-lead` writes `leadFile` from the files there; `verify` writes `openFile` (all fixed); a redo step writes the file again; `plan-revise` writes `plan-revise.md` and reports it. Before each report it tells the `SubagentStart` hook the step's helper.
  - returns `{ out: [every output], handed: [step ids in order] }`.

- [ ] **Step 1: failing tests** (rewrite `planned` and `built` on the new flow with `play`; `built` writes the lists and `open.json` with the fixtures instead of `review-2`'s outputs)

```js
test('make start --team lean: the record says lean, the plan graph has plan-security only, the message says so', ...);
test('make start --team wizard: refused, nothing made', () => { assert.match(out, /The team is full or lean/); assert.equal(branch(dir), 'main'); });
test('make start writes the plan-stage briefs; the plan graph has no path of this machine', () => assert.doesNotMatch(read(at(dir, 'graphs', `${name}-plan.md`)), /forge\.js/));
test('a plugin path too long for the longest check command is refused before anything changes', ...); // the test at :192, with the new longest command
test('make check: security switched off is one of the problems, exit 1', ...);
test('make check-findings: exit 1 with the refusal for a bad file, exit 0 for a good one', ...);
test('make graph: the team is on record with who is off and why, and the message names them', ...);
test('make graph commits spec, plan, tracks, briefs and the build graph', ...); // :276, with the new brief names
test('make finish: a high finding open gives "done with open findings"; all fixed gives "done"; the summary has the team and the counts', ...); // replaces :324
test('make finish: the app in the summary is the one app-final started', ...);
test('make stop stops the app of app-final, not the one it replaced', ...);
```

- [ ] **Step 2:** run `node --require ./tests/helpers/isolate.js --test tests/make-cli.test.js`; fails.
- [ ] **Step 3: implement.**
- [ ] **Step 4:** run the file and `tests/forge.test.js tests/board.test.js tests/make-team.test.js`; `ℹ fail 0`.
- [ ] **Step 5 (main session):** commit `scripts/lib/make.js scripts/forge.js tests/make-cli.test.js tests/helpers/make-run.js` as "Expert team: make runs with the team, and the summary says who worked and what is open".

### Task 12: the skills (side by side with 11 and 13)

**Files:** Modify `skills/make/SKILL.md` (the intro `:7-11`, step 1 `:13`, step 2 `:26-31`, step 3 `:43-50`, step 4 `:58-68`, the last section `:89-97`), `skills/build/SKILL.md` (one bullet). Test: modify `tests/make-skill.test.js` (`:42-48` is replaced; the rest stays).

**Interfaces.** The make skill says, as checkable points:
1. The team: who reads the plan, the code and the running app; the default is the whole team; `/jspark-forge:make --team lean <idea>` passes `--team lean` to `make start` (the reviewer and security only).
2. An expert cannot write files. For a step `<stage>-<expert>`, `<stage>-lead` or `verify`: take the one JSON block at the end of the helper's report and save it with the Write tool, word for word, to `.jspark-forge/make/<name>/findings/<stage>-<expert>.json` (`<stage>.json` for a lead, `open.json` for `verify`); then report the step's field with that path. Never correct, shorten or complete the JSON yourself.
3. A check that prints `Refused:` is not the end: run `graph next`; it hands out `redo-<...>`; dispatch the same expert again with the refusal's lines and its earlier JSON, save the corrected block over the file, report the redo step. At most 2 times, then the run stops.
4. Give each expert only its brief and the hand-out. Never paste one expert's findings into another expert's prompt; only the lead gets them.
5. The step names: the plan graph's (`plan-<expert>`, `check-plan-<expert>`, `plan-lead`, `plan-revise`, `check-plan-2`) and the build graph's (`code-<expert>`, `code-lead`, `fix-review`, `tests-final`, `app`, `live-<expert>`, `live-lead`, `fix-live`, `tests-last`, `app-final`, `verify`, `check-verify`).
6. `app-final`: run `graph app <name>-build app-final` like `app`; it stops the first app itself.
7. At the end also tell the user: who worked and who did not and why; the findings by severity; each open finding; that a run with a high finding open is never called clean.
8. Enforced: the shape of every findings file and the proof behind a high finding; that every expert on the run filed before the lead merged; that a redo is done by a new helper of the same kind; that an open high finding ends the run "done with open findings". Asked for: that an expert followed its method in depth; that the security probe stayed on the run's own address; that a proof is true; that an expert changed no file (it has no edit tools, but it has a shell). Cost: each expert is a helper on the strongest model; a whole team is about 20 such runs where a run without it had 2; `--team lean` is about 8.

- [ ] **Step 1: failing tests**: the skill passes `lintSkill`; it contains (white space flattened) `--team lean`, `word for word`, `findings/<stage>-<expert>.json`, `open.json`, `Never correct, shorten or complete the JSON yourself`, `redo-`, `the same expert`, `At most 2 times`, `Never paste one expert's findings into another expert's prompt`, each step name of point 5 in back-ticks, `graph app <name>-build app-final`, `never called clean`, `Enforced`, `Asked for`, `about 20`; it no longer contains `review-2` or `open-findings.md`; no em dash. The build skill contains `{forge}`.
- [ ] **Step 2:** run `node --require ./tests/helpers/isolate.js --test tests/make-skill.test.js`; fails.
- [ ] **Step 3:** write the texts.
- [ ] **Step 4:** run the file and `tests/lint.test.js tests/skills.test.js`; `ℹ fail 0`.
- [ ] **Step 5 (main session):** commit `skills/make/SKILL.md skills/build/SKILL.md tests/make-skill.test.js` as "Expert team: the make skill runs the team".

### Task 13: docs (side by side with 11 and 12)

**Files:** Modify `README.md` (`:342-357` the helpers table; the make section `:444-564`: the first list, the flow block `:459-466`, "The end" `:477`, the graph table `:503-510`, Enforced `:535-545`, Asked for `:547-551`, Risks `:553-564`), `docs/spec.md` (`:834-906`, section 5.10a: a new part "The expert team"; the two lines at `:745` and `:756` that say "four helpers"), `docs/changelog.md` (after Rev 26 at `:266`: `### Rev 27: the expert team, ten helpers that judge a make run (2026-12-25)`), `docs/release-notes/next.md`. Test: create `tests/team-docs.test.js`; `tests/make-docs.test.js` must still pass unchanged.

- [ ] **Step 1: failing tests**: the README's helpers section says `fourteen helpers` and has a row for each of the ten (`jspark-forge:security` and so on); its make section has `**The team.**`, the words `--team lean`, `check-findings`, `done with open findings`, `{forge}`, `replaces`, `Enforced` and `Asked for`, and under a line that starts `**What it costs.**` the numbers `20` and `8`; `docs/spec.md` 5.10a has `**The expert team.**` with the three stages and the words `certifies nothing`; the changelog has the Rev 27 heading; `docs/release-notes/next.md` has `## The expert team` and names `--team lean`; the new parts (the README's team paragraphs and helpers table, the spec's "The expert team" part, the Rev 27 entry, the release notes' new section, each cut out by its heading) hold no em dash, no en dash and no "Forge" without "JSPARK".
- [ ] **Step 2:** run `node --require ./tests/helpers/isolate.js --test tests/team-docs.test.js`; fails.
- [ ] **Step 3: write.**
  - The table of ten: helper, what it is responsible for, the method it works by (one line each, from the design's table).
  - The flow of both graphs as in "Settled", points 3 and 4, in the README's block style.
  - The findings format (the example above), where the files are, and that they stay on the machine: they are not committed and the summary never holds a proof.
  - Enforced and Asked for, as in Task 12 point 8, plus: not compliance sign-off (SOC 2, ISO, GDPR); nothing outside the run's own address is tested.
  - What it costs, in numbers: a web app with the whole team has about 20 helper runs on the strongest model (4 on the plan, 7 on the code, 5 on the running app, 4 by the lead) and about 40 steps; lean about 8. Several times the tokens and time of a run without the team.
  - New in graph files: `{forge}` at the start of a gate's `run:` line, and `- replaces:` on an app step; ten more helper names any graph may use.
  - Risks: the lead's mistakes are the run's mistakes; a proof can be invented; the cost.
- [ ] **Step 4:** run the file and `tests/make-docs.test.js tests/marketplace.test.js tests/plain.test.js`; `ℹ fail 0`.
- [ ] **Step 5 (main session):** commit the four docs and the test as "Expert team: README, spec 5.10a, changelog Rev 27, release notes".

### Task 14: whole runs with the team (needs all)

**Files:** Modify `tests/make-e2e.test.js` (the `reviews` helper `:124-136` and its callers; the tests at `:256`, `:286`, `:325` start with `--team lean`; the first test becomes the full-team run). No other file.

**Interfaces.** Consumes only the command line, the hooks, `tests/helpers/make-run.js` and `tests/helpers/findings-fixtures.js`. No real Claude: the test plays every helper.

- [ ] **Step 1: the tests** (approvals off, `JSPARK_FORGE_NO_BROWSER=1`, a free port, skipped with a reason when `gateShell()` is null)

```js
test('the whole team on a web app: a refused file goes back to the expert, a high finding is fixed and verified, an expert that was switched off is named', { skip }, async () => {
  // tracks.json: experts { writer: { on: false, why: 'no docs beyond the README' } }; start, url as today.
  // Plan graph with play(): plan, check-plan, the four plan experts and their checks, plan-lead, plan-revise, check-plan-2.
  // Build graph with play() until 'code-security'. Then by hand:
  //  1. save code-security.json with SEC-C1 high and "verified": false; report; graph gate check-code-security
  assert.match(gateOut, /Refused: \.jspark-forge\/make\/\S+\/findings\/code-security\.json\n- finding SEC-C1 is high but not proven[\s\S]*Not stopped: fix round 1 of 2 goes to redo-code-security/);
  //  2. graph next hands out redo-code-security; reporting it with no new helper is refused
  assert.match(report(dir, build, 'redo-code-security'), /^Refused: no security helper ran since redo-code-security was handed out/);
  //  3. helper start, the corrected file (verified true, a proof), report; the check passes
  // play() to the end, with the lead's default merge (C-1 from SEC-C1) and verify marking C-1 fixed with a proof.
  assert.ok(!handed.includes('code-writer'));
  assert.notEqual(steps['app-final'].app.pid, steps.app.app.pid); assert.ok(await gone(steps.app.app.pid)); assert.equal(await status(url), 200);
  assert.equal(rec.state, 'done'); assert.equal(rec.app.pid, steps['app-final'].app.pid);
  assert.match(summary, /- writer \(code\): no docs beyond the README/); assert.match(summary, /Findings: 1 in all: 1 fixed, 0 open, 0 not verified/);
  assert.match(summary, /Open findings: none/); assert.ok(!summary.includes('curl'));          // the proof never reaches the summary
  for (const s of ['Team', 'security', 'Not on this run', 'no docs beyond the README', 'Findings']) assert.ok(page.includes(s), s);
});
test('a high finding left open: done with open findings, in the summary and on the board, never called done', { skip }, () => {
  // --team lean, no url. REV-C1 high; verify marks C-1 open.
  assert.equal(rec.state, 'done with open findings'); assert.deepEqual(rec.openFindings, ['[high] C-1 The title is wrong (page.txt:1)']);
  assert.match(summary, /Make run \S+: done with open findings\n/); assert.match(board(dir), />Done with open findings</);
});
test('security cannot be switched off: the plan check refuses and the planner gets it back', { skip }, () => {
  // tracks.json: experts { security: { on: false, why: 'a toy' } }
  assert.match(gateOut, /expert "security" cannot be switched off: security, product and lead work on every run[\s\S]*Not stopped: fix round 1 of 2 goes to fix-plan/);
});
test('a file refused twice: after the second round the run stops, and make finish does not call it done', { skip }, ...);
test('every helper a graph may name has an agent file, and each expert\'s own example passes the check', () => {
  for (const h of require('../scripts/lib/graph').HELPERS) assert.ok(fs.existsSync(path.join(ROOT, 'agents', `${h}.md`)), h);
  /* for each of the nine experts: the JSON block of its agent file passes F.checkExpert at the stage it names */ });
```

The three earlier tests (a fix round for the tests, a rebase conflict, one finding open) keep what they prove and reach the end with `play()`.

- [ ] **Step 2:** run `node --require ./tests/helpers/isolate.js --test tests/make-e2e.test.js`. It must pass on the work of Tasks 1 to 13; what fails is fixed in the task that owns the code, by that task's builder, and this test runs again.
- [ ] **Step 3 (main session):** the whole suite once, output to a file in the temp folder: `npm test > "$TEMP/forge-team-suite.txt" 2>&1`; read only the totals and the failing lines; it ends with `ℹ fail 0`.
- [ ] **Step 4 (main session):** commit `tests/make-e2e.test.js` as "Expert team: whole runs with the team, end to end".

---

## Settled in the plan

1. **How an expert's findings file gets written (the design's open point).** The expert ends its report with one JSON block; the session that runs the graph saves it with the Write tool, word for word, to the path the brief names, exactly as it saves `review.md` today (`skills/make/SKILL.md:46-49`). No expert gets the Write tool, and there is no `make findings` save command. What then holds:
   - enforced: the ten agent files list no Edit, Write or NotebookEdit tool (tests in Tasks 3 to 5); the step's output field is a `*_path`, so `graph done` refuses a report whose file is not there (`scripts/lib/graph-run.js:922-927`); the check step refuses a file whose `expert` and `stage` are not the file's own, so one expert's answer cannot stand in for another's;
   - asked for: an expert has a shell (it must run audits, tests and requests), and a shell can write. The charter forbids it, the block list's guard on the record still applies, nothing more.
2. **Why the check commands start with `{forge}`.** A gate runs a command, and the command needs the path of `forge.js`. Written out in the graph file it would put this machine's path into a file that is committed (the plan graph was left out of the commit for that reason). `{forge}` keeps the file the same on every machine; the runner writes it out when a run starts (Task 7).
3. **The plan graph** (`- max_parallel: 3`). Full team, in order, with each step's `after`:
   `plan` · `check-plan` (plan; `on_fail: fix-plan`) · `plan-architect`, `plan-security`, `plan-product`, `plan-database` (each after `check-plan`) · `check-plan-<e>` (after its expert; `on_fail: redo-plan-<e>`) · `plan-lead` (after the four checks; gives `plan_findings_path`) · `check-plan-lead` (`on_fail: redo-plan-lead`) · `plan-revise` (planner; after `check-plan-lead`; needs `plan_findings_path`; gives `plan_revise_path`) · `check-plan-2` (after `plan-revise`; `{forge} make check <name>`; `on_fail: fix-plan-2`, a planner step on the `plan-revise` brief). Lean: the same with `plan-security` as the only expert. The plan graph is written before the planner has chosen anything, so the planner's switches cannot shorten it: in a full team all four always read the plan.
4. **The build graph, (a) a web app with all experts** (tracks `core`, then `ui`; with an install). In order, fix and redo steps left out:
   `build-core`, `build-ui`, `install`, `tests`, `code-reviewer`, `code-security`, `code-architect`, `code-database`, `code-devops`, `code-performance`, `code-writer`, `check-code-reviewer`, `check-code-security`, `check-code-architect`, `check-code-database`, `check-code-devops`, `check-code-performance`, `check-code-writer`, `code-lead`, `check-code-lead`, `fix-review`, `tests-final`, `app`, `live-qa`, `live-security`, `live-ux`, `live-product`, `live-performance`, `check-live-qa`, `check-live-security`, `check-live-ux`, `check-live-product`, `check-live-performance`, `live-lead`, `check-live-lead`, `fix-live`, `tests-last`, `app-final`, `verify`, `check-verify`.
   `after`: `code-<e>`: `tests` · `check-code-<e>`: `code-<e>` · `code-lead`: every `check-code-<e>` · `check-code-lead`: `code-lead` · `fix-review`: `check-code-lead` · `tests-final`: `fix-review` · `app`: `tests-final` · `live-<e>`: `app` · `check-live-<e>`: `live-<e>` · `live-lead`: every `check-live-<e>` (needs `code_findings_path`) · `check-live-lead`: `live-lead` · `fix-live`: `check-live-lead` · `tests-last`: `fix-live` (`on_fail: fix-tests-last`) · `app-final`: `tests-last` (`replaces: app`, `on_fail: fix-app-final`) · `verify`: `app-final` · `check-verify`: `verify` (`on_fail: redo-verify`).
   That is 40 working steps and 22 that stand by (fix and redo), not the design's "about 30".
5. **(b) No `app.url`.** `app` stays the check it is today (the test command). The live stage is `live-qa`, `live-product` (after `app`), their checks, `live-lead`, `check-live-lead`, `fix-live`, `tests-last`, then `verify` after `tests-last`. No `app-final`. security, ux and performance are left out of the live stage, each with its reason; qa gets a note.
6. **(c) `--team lean`.** Code stage `code-reviewer`, `code-security`; live stage `live-security` only; the rest as (a). Lean without a url has no live stage: `verify` comes after `app` and needs `code_findings_path` only; there is no `fix-live`, `tests-last` or `app-final`. Lean keeps the lead, because one list and the last check are the lead's; `product` is off in lean and the summary says `switched off by --team lean`.
7. **A stage with one expert still has its lead step.** One way through the code for every run; the lead's run on one small file is cheap.
8. **How the lead's list reaches the builder.** The lead step gives `<stage>_findings_path`; `fix-review` needs `code_findings_path`, `fix-live` needs `code_findings_path` and `live_findings_path`. The runner prints them as inputs in the hand-out (`scripts/lib/graph-run.js:761-763`), and the brief says to fix in the list's `order`. Code findings the live lead found not fixed travel as ids in `live.json`'s `still_open`.
9. **How `verify` decides "done with open findings".** It does not: it writes `open.json`, `check-verify` refuses a list that leaves a merged finding out, changes a severity or marks one fixed without proof, and `make finish` reads the file itself. The run is `done with open findings` when a finding is `high` and `open`, or when the file cannot be read or does not pass the check. Open medium and low findings are listed in the summary and on the board, and the run is `done`.
10. **Who checks again.** The lead, once, in `verify`, by running each proof again. An expert that works at a later stage is given its own earlier file and says under `checked` what is fixed. The experts are not all run a third time.
11. **`replaces:` on an app step.** It names another app step that runs before it. `graph app` stops that step's app first, only when the process is still that app (`app-step.js` `owns`, `scripts/lib/app-step.js:54-58`); a dead one is passed over; one that cannot be confirmed is left alone and said. From then on the run's app is the last app step's (`make.js` `appOf`).
12. **What `check-findings` prints.** Task 10 has the frame and Task 2 every line. Each refusal names the file, one problem per line in words that say what to do, and ends with who gets it back.
13. **Graphs that use none of this.** Unchanged: `{forge}` changes only lines that start with it; `replaces` and its guard key exist only when written; the helper list only grows. `tests/graph-worktree.test.js:62` stays as it is and passes; Task 7 adds a test that a plain graph has no `replaces` key. One message changes its ending: the list of helper names after "unknown helper".
14. **The findings files are not committed.** `.jspark-forge/.gitignore` already leaves `make/` out (`scripts/lib/setup.js:22`), and `make finish` commits nothing today. They hold working attack input; a commit would put it in the pull request.
15. **No expert has WebFetch or WebSearch.** "Never touch another host" is then also true of its tools, for all ten.
16. **`review.md`, `review-2` and the `verdict` output are gone.** The reviewer files findings in the same format as everyone (`code-reviewer`), with the format in its brief; the run's verdict is the open list's.

## Where the design is changed, and why

| Design said | The plan does | Why |
|---|---|---|
| Claude saves findings with `make findings <name> <stage> <expert>` | The Write tool, straight to the file | The command could only read a file Claude had already written; the check step does the checking |
| A gate runs `make check-findings ...` | The same, written `{forge} make check-findings ...` | Point 2 |
| "About 30 steps" | 40 working steps plus 22 standing by | Each expert step needs its check and its redo step to go back to the same expert with a limit of 2 |
| "The same experts check their own findings again" and, in the flow, the lead verifies | The flow: the lead, once | The two lines of the design disagree; a third run of every expert is the larger cost |
| `security`, `product` and `lead` can never be off; lean is "today's four roles plus security" | Never off for the planner; lean is reviewer, security and lead | The two lines disagree; lean without the lead would need a second way through the code |
| The planner's `experts` decide who works | They decide the code and live stages only | The plan graph is fixed before the planner writes anything (`docs/spec.md` 5.10) |
| Findings are "committed by make finish" and "stay in the project" | Not committed | Point 14 |
| Any open finding ends a run "done with open findings" (today) | Only an open high one | The design's rule 7; the others are still listed. A change from today's behaviour that the owner should know |
| `tests/lint.test.js` holds banned words (the brief) | It holds one wording rule (`Forge` without `JSPARK`, `:110`) | Read 2026-12-25. This plan's own tests carry the dash rule |

## Assumptions and open questions

- OWASP ASVS chapter names (4.0.3) and the Top 10 names (2021) are from memory; Task 3 checks them before writing.
- Make is not released, so a run started before this change is not carried over: its record has no `team` and its build graph still has `review-2`. `make finish` on such a run would say the open list could not be read. Left as it is.
- A whole-team run prints seven gate hand-outs at once after the code stage; each is one command. Open: should the checks of one stage become one command later?
- The runner's `Write` into `.jspark-forge/make/<name>/findings/` is assumed to be allowed by the hooks, as the write of `review.md` into `make/<name>/` is today; Task 14 proves the files and the checks, not the hook on a real Write.
- Whether a `fix-review` builder should be skipped when the merged list is empty (today it is still handed out and reports the current commit). Left as it is.

## Coverage

| Design part | Task |
|---|---|
| Rule 1, a charter per expert; the team table | 3, 4, 5 |
| Rule 2, evidence or it is not a finding | 2 (check), 3 to 5 (charter) |
| Rule 3, twice in a run; rule 4, against the running app | 1, 8 |
| Rule 5, independent | 3 to 5 (tools), 1 (briefs), 12 |
| Rule 6, one voice | 2 (`checkLead`), 3 (lead), 8 |
| Rule 7, never "clean" when it is not | 2 (`checkOpen`), 10, 11, 14 |
| Who works on a given run | 1, 8, 10, 11 |
| The flow; `replaces` | 6, 7, 8 |
| Findings: one format, checked | 2, 10, 11 |
| What is enforced and what is asked | 12, 13 |
| The board and the summary | 9, 10, 11 |
| Security of the security expert | 3, 10 (no proof in the summary), settled 14 and 15 |
| Non-goals | 13 |
| Cost, `--team lean` | 1, 8, 11, 12, 13 |
| Constraints from the code | 6 (helper names), 8 (same input, same graph), settled 1 |
| Risks | 13 |
