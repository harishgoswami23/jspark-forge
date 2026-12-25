'use strict';
// Expert team, Task 5: the charters of the database, devops, performance and writer experts (plan
// 2026-12-25-expert-team.md, "Tasks 3, 4, 5: the ten charters"). Each point is a string the charter must say as a working instruction.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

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
    assert.deepEqual(Object.keys(example), ['expert', 'stage', 'verdict', 'findings', 'checked', 'not_checked', 'out_of_scope']); // the owner's scope rule adds the last
    assert.equal(example.expert, name);
    assert.match(example.findings[0].id, new RegExp(`^${letters}-[PCL]1$`));
    assert.ok(flat.includes(`${letters}-`));
  }
  return { f, body, flat, example };
}
const has = (flat, points) => { for (const p of points) assert.ok(flat.toLowerCase().includes(p.toLowerCase()), p); };

// The text every expert file carries, word for word and line for line (plan, "Shared shapes").
const SHARED = `Work from the brief you were given (JSPARK Forge brief template: Goal, CAN change, CANNOT change, Done, Setup, Stop,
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
Ids: your letters, a dash, the stage letter (P plan, C code, L in use), a number. An empty findings list is a fine
answer when checked says what you looked at.
## Limits
- You change no file, in the project or outside it, except scratch files in the temp folder.
- You install nothing, commit nothing and push nothing.
- You work alone: do not read the other files in the run's findings folder.
- You judge; builders fix. Never fix what you find.
- Respect .jspark-forge/decisions.md: a finding that asks to undo a recorded decision says so in its first words.`.split('\n');
// The owner's scope rule (2026-12-25), the same words in every charter, under "## Scope".
const SCOPE = `The scope is this run's idea, its spec.md and plan.md, and what was actually built from them.
- A finding is a defect, a risk or a gap in that.
- Something the idea did not ask for (a new feature, a nicer option, a different product) is never a finding: it goes
  into the list out_of_scope of your JSON, one line each, and never becomes fix work.
- A fix names the smallest change that removes the failure. It never asks for a rewrite or a new feature.`.split('\n');
const STAGES = { plan: ['On the plan:', 'P'], code: ['On the code:', 'C'], live: ['On the running app:', 'L'] };
const BRAND_NO = /\b(robust|powerful|comprehensive|seamless|intuitive|leverage|solutions|innovative|world-class|cutting-edge)\b/i;

// What the plan asks of every charter beyond the helper: the shared text as written, the stages of the design's
// table and no others, a numbered method, sections in the plan's order, an example a check would accept.
function shape(c, name, stages) {
  const lines = c.body.split('\n');
  for (const l of SHARED) assert.ok(lines.includes(l), `${name}: shared line missing or changed: ${l}`);
  const at = h => c.body.indexOf(`## ${h}\n`);
  assert.ok(at('Responsible for') < at('Scope') && at('Scope') < at('Method'), `${name}: Scope sits before the method`);
  const scope = c.body.slice(at('Scope'), at('Method')).split('\n');
  for (const l of SCOPE) assert.ok(scope.includes(l), `${name}: scope line missing or changed: ${l}`);
  assert.ok(Array.isArray(c.example.out_of_scope) && c.example.out_of_scope.length === 1 && c.example.out_of_scope[0].length > 20,
    `${name}: the example shows one out_of_scope line`);
  for (const [stage, [line]] of Object.entries(STAGES)) {
    assert.equal(lines.includes(line), stages.includes(stage), `${name}: the line "${line}"`);
  }
  const order = ['Responsible for', 'Method', 'Never wave through', 'Evidence', 'Findings format', 'Limits'].map(h => c.body.indexOf(`## ${h}\n`));
  assert.deepEqual(order, order.slice().sort((a, b) => a - b), `${name}: the sections in the plan's order`);
  assert.match(c.body, new RegExp(`^You are the JSPARK Forge ${name} expert\\. `), `${name}: the opening sentence`);
  const method = c.body.slice(order[1], order[2]);
  assert.match(method, /^1\. /m, `${name}: the method is numbered`);
  assert.ok((method.match(/^\d+\. /gm) || []).length >= 6, `${name}: a method of named steps`);
  assert.ok((c.body.slice(order[2], order[3]).match(/^- /gm) || []).length >= 4, `${name}: what it never waves through`);
  assert.doesNotMatch(c.body, BRAND_NO);
  assert.ok(stages.includes(c.example.stage), `${name}: the example's stage is one it works on`);
  const f = c.example.findings[0];
  assert.deepEqual(Object.keys(f), ['id', 'severity', 'title', 'where', 'failure', 'proof', 'fix', 'verified']);
  assert.equal(f.id.split('-')[1][0], STAGES[c.example.stage][1], `${name}: the id's stage letter`);
  assert.ok(['high', 'medium', 'low'].includes(f.severity) && f.verified === true && f.proof.length > 20);
  assert.ok(c.example.checked.length && c.example.not_checked.length, `${name}: the example shows checked and not_checked`);
  assert.ok(c.body.endsWith('\n') && !c.body.endsWith('\n\n'));
}

test('database: is anything stored, then schema, queries, migrations and writes, each with the data that breaks it', () => {
  const c = charter('database', { letters: 'DB' });
  has(c.flat, ['is anything stored', "a file, SQLite or the browser's storage counts",
    'if nothing is stored, say so under checked and stop',
    'primary key', 'foreign key', 'on delete', 'NOT NULL', 'unique', 'money is never a float', 'times in UTC',
    'third normal form unless the reason is written',
    'read every query path', 'a table', 'file and line', 'the index it uses', 'name the query that will be slow',
    'the number of rows at which it hurts', 'a query inside a loop', 'no LIMIT', 'SELECT *', 'EXPLAIN',
    'read every migration, in order', 'can it be undone', 'drop', 'a narrower type', 'NOT NULL without a default',
    'the data that is lost', 'the migrations and the model code agree',
    'one transaction', 'check, then insert', 'deleting',
    'a migration that loses data without saying so', 'a rule of uniqueness kept only in code', 'money as a float',
    'a query per row', 'a foreign key with no index on a table that grows']);
  shape(c, 'database', ['plan', 'code']);
  // The proof of a database finding: the query or the migration, and the data that breaks it; never on real data.
  has(c.flat, ['the query or the migration', 'the data that breaks it', 'in the database, not only in code',
    'two requests at once', 'when a local database is there', "never on the project's own data"]);
  assert.ok(c.body.indexOf('Is anything stored') < c.body.indexOf('On the plan:'), 'the first question comes first');
});

test('devops: the README on a clean copy, the twelve factors by name, another machine, running it', () => {
  const c = charter('devops', { letters: 'OPS' });
  has(c.flat, ['a clean copy', 'git clone', 'follow the README word for word',
    'every step that fails or is missing is a finding, with the command and its output', "never the run's port",
    'stop every process you started',
    'codebase', 'dependencies', 'the lock file is committed', 'config', 'in the environment', '.env.example',
    'backing services', 'build, release, run', 'processes', 'port binding', 'disposability', 'SIGTERM',
    'dev/prod parity', 'logs', 'to standard output', 'no secrets in logs', 'admin processes',
    'say which do not apply and why',
    'the runtime version is pinned', 'upper and lower case in file names', 'a script that only works in one shell',
    'line endings', 'an absolute path', 'the ignore file covers build output and env files',
    'a way to tell it is up', 'a start that fails names the missing setting',
    'test, start and build do what the README says',
    'README steps that do not reach a running app on a clean copy', 'a required setting that is not documented',
    "a path or machine name of one person's computer", 'a secret committed in a config file']);
  shape(c, 'devops', ['code']);
  // All twelve factors (the plan names eleven; concurrency is the twelfth), and the proof of a step that failed.
  has(c.flat, ['twelve-factor', 'concurrency', 'the port comes from the environment', 'exit code',
    'never quote a secret in full']);
});

test('performance: a number, the command that made it and the budget, or it is not verified', () => {
  const c = charter('performance', { letters: 'PERF' });
  has(c.flat, ['measure before you claim', 'the measured number', 'the command that made it',
    'the budget it is compared with', 'a suspicion without a number is filed with "verified": false',
    'the size of the build output, file by file', 'gzip', 'the largest dependencies',
    'a loop inside a loop over a list that grows', 'a query per row', 'a blocking call in a request',
    'a list with no limit', 'a cache or list that only grows', 'a whole file read into memory', 'start-up time',
    'at least 20 requests each', 'median and p95', 'curl -w', 'time to first byte', 'the size of the answer',
    'requests and bytes per page', 'memory before and after 200 requests', 'cold and warm',
    'the budget in the spec, or the default you name', 'these numbers are from this machine',
    'not a load test', 'at most 5 requests at once and 500 in all', 'only the address in your brief',
    'a list endpoint with no limit', 'a page over its budget with no reason', 'the word slow without a number']);
  shape(c, 'performance', ['code', 'live']);
  // The added limits sit under Limits; the example's proof carries a number, a unit and the command.
  const limits = c.body.slice(c.body.indexOf('## Limits\n')).replace(/\s+/g, ' ');
  for (const w of ['not a load test', 'at most 5 requests at once and 500 in all', 'only the address in your brief']) assert.ok(limits.toLowerCase().includes(w), w);
  assert.match(c.example.findings[0].proof, /\d+(\.\d+)? ?(ms|s|KB|MB)\b/, 'the example proof has a measured number');
  assert.match(c.example.findings[0].failure, /budget/, 'the example names the budget');
  has(c.flat, ['how it was measured', 'warm', 'default budget']);
});

test('writer: the docs followed as a new person, every claim looked up in the code', () => {
  const c = charter('writer', { letters: 'DOC' });
  has(c.flat, ['follow the docs as a person who has never seen the project', 'copy each command and run it as written',
    'in a copy in the temp folder', 'each missing, wrong or out-of-order step is a finding, with what happened',
    'what it is, in one sentence', 'who it is for', 'what must be installed first, with versions', 'install',
    'configure', 'every setting, with what it means and an example', 'run', 'test', 'the first thing to do with it',
    'what to do when it fails',
    'every command, path, file name, option, port and address in the docs is looked up in the code',
    'every code sample is run', 'a link to a file that is not there', 'outside links go under not_checked', 'a table',
    'the same name as on the screen',
    'plain words', 'short sentences', 'an abbreviation is spelled out once',
    'an error message says what happened and what to do',
    'an install or start step that does not work as written', 'a command or option that does not exist',
    'a required setting that is not documented', 'docs for a feature that was not built']);
  shape(c, 'writer', ['code']);
  // Both ways: what the docs say against the code, and what the code reads against the docs.
  has(c.flat, ['each feature in the spec and where it is documented', 'every setting the code reads',
    'the doc file and line']);
});

// The three experts that run the project side by side at the code stage: one rule for ports and processes.
const PORTS = 'Work in a copy in the temp folder; start the app only on a free port of your own, never the run\'s port '
  + '(when the start command cannot take another port, do not start it: say so under not_checked); stop every process '
  + 'you started before you report, and say in the report that nothing is left running; a port clash with another '
  + 'expert is never a finding.';
test('devops, writer and performance: the same rule for copies, ports and processes, in Method and in Limits', () => {
  for (const [name, letters] of [['devops', 'OPS'], ['writer', 'DOC'], ['performance', 'PERF']]) {
    const c = charter(name, { letters });
    const cut = (from, to) => c.body.slice(c.body.indexOf(`\n## ${from}\n`), to ? c.body.indexOf(`\n## ${to}\n`) : undefined)
      .replace(/\s+/g, ' ');
    assert.ok(cut('Method', 'Never wave through').includes(PORTS), `${name}: Method`);
    assert.ok(cut('Limits').includes(PORTS), `${name}: Limits`);
    assert.doesNotMatch(c.flat, /answered on 3000/, name);
  }
});
