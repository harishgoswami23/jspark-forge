'use strict';
// Build graphs with approvals off, the default (owner 2026-12-25: "everything must be automated"): a graph starts
// without TRUST GRAPH, a human step is passed by itself and recorded as approved by nobody, and messages that are no
// longer needed are answered in one line. "- approvals: on" in rules.md brings the waits back.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const FORGE = path.join(__dirname, '..', 'scripts', 'forge.js');
const SID = 'ga-1';

function project(graphs = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-graph-auto-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 'me@example.com'); g('config', 'user.name', 'me');
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n'); g('add', '-A'); g('commit', '-qm', 'start');
  fs.mkdirSync(path.join(dir, '.jspark-forge', 'state'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.jspark-forge', 'graphs'), { recursive: true });
  require('../scripts/lib/paths').markOwn(dir);
  for (const [n, t] of Object.entries(graphs)) fs.writeFileSync(path.join(dir, '.jspark-forge', 'graphs', `${n}.md`), t);
  return dir;
}
const env = (dir, sid = SID) => Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: dir, CLAUDE_CODE_SESSION_ID: sid, CLAUDE_CODE_SESSION_ATTENDED: '1', JSPARK_FORGE_APPROVALS: '' });
const cli = (dir, args, sid) => spawnSync(process.execPath, [FORGE, 'graph', ...args], { cwd: dir, encoding: 'utf8', env: env(dir, sid) }).stdout;
const hook = (dir, event, input, sid = SID) => {
  const r = spawnSync(process.execPath, [FORGE, event], { encoding: 'utf8', env: env(dir, sid),
    input: JSON.stringify(Object.assign({ session_id: sid, cwd: dir, source: 'startup' }, input)) });
  return r.stdout ? JSON.parse(r.stdout) : null;
};
const said = (dir, prompt) => JSON.stringify(hook(dir, 'UserPromptSubmit', { prompt }));
const st = dir => JSON.parse(fs.readFileSync(path.join(dir, '.jspark-forge', 'state', 'graph-g.json'), 'utf8'));
const writeGraph = (dir, t) => fs.writeFileSync(path.join(dir, '.jspark-forge', 'graphs', 'g.md'), t);
const trustRecord = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, '.jspark-forge', 'state', 'graph-trust.json'), 'utf8')); } catch { return {}; } };
const ran = (dir, command) => hook(dir, 'PostToolUse', { tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: 'ok' } });
const approvalsOn = dir => fs.writeFileSync(path.join(dir, '.jspark-forge', 'rules.md'), '## Settings\n- approvals: on\n');

const gates = (cmd = 'node --version') => `# Graph: g
## check (gate)
- run: ${cmd}

## last (gate)
- after: check
- run: node -v
`;

const HUMAN = `# Graph: g
## first (gate)
- run: node --version

## decide (human)
- after: first
- say: Read the findings and reply DONE decide.

## second (gate)
- after: decide
- run: node -v
`;

const TWO = `# Graph: g
## decide (human)
- say: Pick the plan.

## sign (human)
- after: decide
- ahead: no
- say: Sign the release.

## check (gate)
- after: sign
- run: node --version
`;

test('a graph with gate commands starts with no trust, lists them and says why; nothing is recorded as trusted', () => {
  const dir = project({ g: gates() });
  const out = cli(dir, ['start', 'g']);
  assert.match(out, /Started build graph g/);
  assert.match(out, /- node --version\n- node -v/);
  assert.match(out, /without TRUST GRAPH because approvals are off.*- approvals: on.*rules\.md/);
  assert.doesNotMatch(out, /send exactly/i);
  assert.equal((trustRecord(dir).trusted || {}).g, undefined, 'nobody trusted it, so turning approvals on asks');
  approvalsOn(dir);
  assert.match(cli(dir, ['start', 'g']), /TRUST GRAPH g/);
});

test('a human step between two steps is passed by itself, recorded as approved by nobody, and the next step is handed out', () => {
  const dir = project({ g: HUMAN });
  cli(dir, ['start', 'g']);
  cli(dir, ['next', 'g']);
  ran(dir, 'node --version');
  const n = cli(dir, ['next', 'g']);
  assert.match(n, /Step decide \(human\) was passed without a person/);
  assert.match(n, /Read the findings and reply DONE decide\./);
  assert.match(n, /summary/);
  assert.match(n, /Step second \(gate\): Run each command/);
  const d = st(dir).steps.decide;
  assert.equal(d.state, 'done');
  assert.match(d.note, /^not approved by anyone: approvals are off \(\d{4}-\d\d-\d\d \d\d:\d\d\)$/);
  assert.match(cli(dir, ['status', 'g']), /- decide: done \(not approved by anyone: approvals are off/);
});

test('two human steps in a row, one marked "- ahead: no", are both passed at once', () => {
  const dir = project({ g: TWO });
  cli(dir, ['start', 'g']);
  const n = cli(dir, ['next', 'g']);
  assert.match(n, /Step decide \(human\) was passed without a person[\s\S]*Pick the plan\./);
  assert.match(n, /Step sign \(human\) was passed without a person[\s\S]*Sign the release\./);
  assert.match(n, /Step check \(gate\): Run each command/);
  assert.equal(st(dir).steps.sign.state, 'done');
});

test('typed TRUST GRAPH, DONE, APPROVE AHEAD and CANCEL APPROVAL are answered as not needed and change nothing', () => {
  const dir = project({ g: HUMAN });
  cli(dir, ['start', 'g']);
  for (const p of ['TRUST GRAPH g', 'DONE decide', 'APPROVE AHEAD g decide', 'CANCEL APPROVAL g decide']) {
    assert.match(said(dir, p), /not needed.*approvals are off/, p);
  }
  assert.equal(st(dir).steps.decide.state, 'waiting');
  assert.equal(st(dir).ahead, undefined);
  assert.deepEqual(trustRecord(dir), {});
});

test('a human step already waiting when approvals are turned off is passed at the next graph next', () => {
  const dir = project({ g: TWO });
  approvalsOn(dir);
  cli(dir, ['start', 'g']);
  said(dir, 'TRUST GRAPH g');
  cli(dir, ['start', 'g']);
  cli(dir, ['next', 'g']);
  assert.equal(st(dir).steps.decide.state, 'running');
  fs.unlinkSync(path.join(dir, '.jspark-forge', 'rules.md'));
  assert.match(cli(dir, ['next', 'g']), /Step decide \(human\) was passed without a person/);
  assert.equal(st(dir).steps.decide.state, 'done');
});

test('gate commands changed mid-run are accepted and said; only the new commands pass, and a changed gate runs again', () => {
  const dir = project({ g: gates() });
  cli(dir, ['start', 'g']);
  cli(dir, ['next', 'g']);
  ran(dir, 'node --version');
  cli(dir, ['next', 'g']);
  writeGraph(dir, gates('node -p 1'));
  const n = cli(dir, ['next', 'g']);
  assert.match(n, /commands, gates or human steps changed.*approvals are off.*accepted/i);
  assert.match(n, /node -p 1/);
  assert.match(n, /Run again because they changed: check\./);
  assert.match(n, /Step check \(gate\): Run each command/);
  ran(dir, 'node --version');
  assert.equal(st(dir).steps.check.state, 'running', 'the old command does not pass the gate');
  ran(dir, 'node -p 1');
  assert.equal(st(dir).steps.check.state, 'done');
});

test('any other change to the graph file still stops the run', () => {
  const dir = project({ g: HUMAN });
  cli(dir, ['start', 'g']);
  writeGraph(dir, HUMAN.replace('Read the findings', 'Read the notes'));
  assert.match(cli(dir, ['next', 'g']), /changed since the run started, so the run is stopped/);
});

test('"- approvals: on" in rules.md brings the waits back: start asks for TRUST GRAPH and a human step waits', () => {
  const dir = project({ g: TWO });
  approvalsOn(dir);
  assert.match(cli(dir, ['start', 'g']), /send exactly this as your whole message: TRUST GRAPH g/);
  assert.match(said(dir, 'TRUST GRAPH g'), /you trusted/);
  cli(dir, ['start', 'g']);
  assert.match(cli(dir, ['next', 'g']), /only the user's own message DONE decide completes it/);
  assert.equal(st(dir).steps.decide.state, 'running');
});
