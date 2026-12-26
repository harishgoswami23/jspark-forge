'use strict';
// The runner, expert team: a gate line that starts with "{forge} " is run with this machine's forge.js, and an app step
// with "replaces:" first stops the app that an earlier app step started. A graph without either behaves as before.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawnSync, execFileSync } = require('node:child_process');

const FORGE = path.join(__dirname, '..', 'scripts', 'forge.js');
const G = require('../scripts/lib/graph-run');
const A = require('../scripts/lib/app-step');
const SID = 'gr-1';
const skip = G.gateShell() ? false : 'no shell to run commands with (Git Bash not found)';
const WRITTEN = `node "${FORGE.replace(/\\/g, '/')}"`;
const NODE = `"${process.execPath.replace(/\\/g, '/')}"`;

const git = (cwd, ...a) => execFileSync('git', ['--no-optional-locks', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
function project(t, graph, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge graph rp-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the run's folder goes at the end */ } });
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 'me@example.com'); git(dir, 'config', 'user.name', 'me');
  git(dir, 'config', 'core.autocrlf', 'false');
  for (const [f, text] of Object.entries(Object.assign({ 'README.md': 'x\n', '.gitignore': '.jspark-forge/\n' }, files))) write(path.join(dir, f), text);
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'start');
  fs.mkdirSync(path.join(dir, '.jspark-forge', 'state'), { recursive: true });
  require('../scripts/lib/paths').markOwn(dir);
  write(path.join(dir, '.jspark-forge', 'graphs', 'g.md'), graph);
  return dir;
}
const env = (dir, approvals) => Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: dir, CLAUDE_CODE_SESSION_ID: SID, CLAUDE_CODE_SESSION_ATTENDED: '1', JSPARK_FORGE_APPROVALS: approvals });
const run = (dir, args, approvals = '') => spawnSync(process.execPath, [FORGE, 'graph', ...args], { cwd: dir, encoding: 'utf8', env: env(dir, approvals) }).stdout;
const cli = (dir, ...args) => run(dir, args);
const stateFile = dir => path.join(dir, '.jspark-forge', 'state', 'graph-g.json');
const st = dir => JSON.parse(fs.readFileSync(stateFile(dir), 'utf8'));
const gate = lines => `# Graph: g\n## check (gate)\n${lines}`;

test('a graph with neither {forge} nor replaces: no replaces key in its guard or its run copy', t => {
  const dir = project(t, `${gate('- run: node -v\n')}## app (app)\n- start: npm start\n- url: http://localhost:3999\n`);
  const L = G.load(dir, 'g');
  assert.equal('replaces' in L.guard, false);
  assert.deepEqual(L.runs, ['node -v', 'npm start']);
  cli(dir, 'start', 'g');
  const [check, app] = st(dir).graph.steps;
  assert.deepEqual(Object.keys(check), ['id', 'kind', 'helper', 'brief', 'needs', 'gives', 'after', 'steps', 'run', 'say', 'estimate', 'ahead', 'before', 'retry']);
  assert.equal('replaces' in app, false);
  assert.match(cli(dir, 'next', 'g'), /Step check \(gate\)/);
});

test('{forge}: the commands shown hold the written-out command; the run copy and the guard keep the line as written', t => {
  const dir = project(t, gate('- run: {forge} graph status\n- retry: {forge} graph status g\n'));
  const L = G.load(dir, 'g');
  assert.deepEqual(L.errs, []);
  assert.deepEqual(L.runs, [`${WRITTEN} graph status`, `${WRITTEN} graph status g`]);
  assert.deepEqual(L.guard.gates[0], ['check', ['{forge} graph status'], '{forge} graph status g']);
  cli(dir, 'start', 'g');
  assert.equal(st(dir).graph.steps[0].run[0], '{forge} graph status');
  assert.equal(st(dir).graph.steps[0].retry, '{forge} graph status g');
});

test('{forge}: the gate is handed out written out, and graph gate passes it', { skip }, t => {
  const dir = project(t, gate('- run: {forge} graph status\n'));
  cli(dir, 'start', 'g');
  const hand = cli(dir, 'next', 'g');
  assert.ok(hand.includes(`\n  ${WRITTEN} graph status\n`), hand);
  assert.doesNotMatch(hand, /\{forge\}/);
  assert.match(cli(dir, 'gate', 'g', 'check'), /Step check \(gate\) passed/);
  assert.equal(st(dir).steps.check.state, 'done');
});

// The plugin is updated in the middle of a run: its folder is another one, and the old one is gone.
function plugin(t) {
  // The real path: on macOS the temp folder is a link, and the runner names the script it was started from.
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'forge-plugin-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const at = v => path.join(base, v, 'scripts', 'forge.js').replace(/\\/g, '/');
  for (const part of ['scripts', 'rules', 'templates']) fs.cpSync(path.join(__dirname, '..', part), path.join(base, 'v1', part), { recursive: true });
  const as = (dir, v, ...args) => spawnSync(process.execPath, [at(v), 'graph', ...args], { cwd: dir, encoding: 'utf8', env: env(dir, '') }).stdout;
  return { at, as, update: () => fs.renameSync(path.join(base, 'v1'), path.join(base, 'v2')) };
}

test('{forge}: a plugin update in the middle of a run: the gate is handed out and run from the new folder', { skip }, t => {
  for (const handedBefore of [false, true]) {
    const dir = project(t, gate('- run: {forge} graph status\n'));
    const p = plugin(t);
    p.as(dir, 'v1', 'start', 'g');
    if (handedBefore) assert.ok(p.as(dir, 'v1', 'next', 'g').includes(`\n  node "${p.at('v1')}" graph status\n`));
    p.update();
    const hand = p.as(dir, 'v2', 'next', 'g');
    if (!handedBefore) assert.ok(hand.includes(`\n  node "${p.at('v2')}" graph status\n`), hand);
    // Handed out before: the line only reminds, and cuts a long command short, so the old folder must be gone from it.
    else assert.ok(!hand.includes(p.at('v1')) && hand.includes('/v2/scripts/forge.js'), hand);
    const out = p.as(dir, 'v2', 'gate', 'g', 'check');
    assert.match(out, /Step check \(gate\) passed/);
    assert.ok(out.includes(`running: node "${p.at('v2')}" graph status\n`), out);
  }
});

test('{forge}: a command run with the Bash tool is recorded for the gate that waits for it', { skip }, t => {
  const dir = project(t, gate('- run: {forge} graph status\n'));
  cli(dir, 'start', 'g');
  cli(dir, 'next', 'g');
  G.onCommand(dir, { session_id: SID, cwd: dir, tool_input: { command: `${WRITTEN} graph status` }, tool_response: { stdout: '' } }, true);
  assert.equal(st(dir).steps.check.state, 'done');
});

test('{forge}: a record with the command already written out still runs', { skip }, t => {
  const dir = project(t, gate('- run: {forge} graph status\n'));
  cli(dir, 'start', 'g');
  const s = st(dir);
  s.graph.steps[0].run = [`${WRITTEN} graph status`];
  fs.writeFileSync(stateFile(dir), JSON.stringify(s));
  assert.ok(cli(dir, 'next', 'g').includes(`\n  ${WRITTEN} graph status\n`));
  assert.match(cli(dir, 'gate', 'g', 'check'), /Step check \(gate\) passed/);
});

test('{forge} only at the start of a line: "echo {forge}" is left as it is', t => {
  const dir = project(t, gate('- run: echo {forge} x\n'));
  assert.deepEqual(G.load(dir, 'g').runs, ['echo {forge} x']);
  cli(dir, 'start', 'g');
  assert.deepEqual(st(dir).graph.steps[0].run, ['echo {forge} x']);
});

test('{forge}: a line that is too long once written out is an error, for run and for retry', t => {
  const long = `{forge} ${'a'.repeat(200 - '{forge} '.length)}`; // 200 as written, longer once written out
  const msg = 'gate "check": with {forge} written out the command is over 200 characters or holds a character a command cannot have; install the JSPARK Forge plugin in a shorter, plain path';
  const dir = project(t, gate(`- run: ${long}\n- retry: ${long.slice(0, -1)}b\n`));
  const L = G.load(dir, 'g');
  assert.deepEqual(L.errs.map(e => e.message), [msg, msg]);
  assert.equal(L.stepsHash, '');
  assert.ok(cli(dir, 'start', 'g').includes(msg));
  assert.equal(fs.existsSync(stateFile(dir)), false);
});

const TWO = (url = 'http://localhost:3999', start = 'npm start', finalStart = start) => '# Graph: g\n' +
  `## app (app)\n- start: ${start}\n- url: ${url}\n\n## app-final (app)\n- after: app\n- replaces: app\n- start: ${finalStart}\n- url: ${url}\n`;

test('approvals on: TRUST GRAPH lists the written-out command and says which app is stopped first', t => {
  const dir = project(t, `${TWO()}## check (gate)\n- run: {forge} graph status\n`);
  const L = G.load(dir, 'g');
  assert.deepEqual(L.guard.replaces, [['app-final', 'app']]);
  const out = run(dir, ['start', 'g'], 'on');
  assert.ok(out.includes(`\n- ${WRITTEN} graph status\n`), out);
  assert.match(out, /^App app-final first stops the app that app started\.$/m);
  assert.match(out, /TRUST GRAPH g/);
});

// ---------- the stop cases: real tiny servers ----------
const SERVER = [
  "const fs = require('fs');",
  "fs.appendFileSync('pids.txt', process.pid + '\\n');",
  "require('http').createServer((q, r) => r.end(String(process.pid))).listen(Number(process.argv[2]), '127.0.0.1');",
  'setTimeout(() => process.exit(0), 120000);', ''].join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});
const answer = url => new Promise(res => {
  const q = http.get(url, { agent: false, timeout: 2000 }, r => { let text = ''; r.on('data', d => { text += d; }); r.on('end', () => res(Number(text))); });
  q.on('timeout', () => q.destroy());
  q.on('error', () => res(0));
});
async function until(fn, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true;
  return false;
}
const OPTS = { blocked: () => null, shots: async () => ({ files: [], note: '' }) };
const serverPids = dir => { try { return fs.readFileSync(path.join(dir, 'pids.txt'), 'utf8').split('\n').filter(Boolean).map(Number); } catch { return []; } };

// Both app steps on one port, the first one started and the second handed out.
async function twoApps(t) {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  let dir = null;
  const started = [];
  const waits = []; // what each start was told about waiting for a port just let go
  t.after(async () => { // registered before the project's own removal, so it runs first
    for (const pid of started) if (A.alive(pid)) A.stop(pid);
    for (const pid of dir ? serverPids(dir) : []) if (A.alive(pid)) { try { process.kill(pid); } catch { /* gone */ } }
    for (const pid of dir ? serverPids(dir) : []) await until(() => !A.alive(pid), 5000);
  });
  dir = project(t, TWO(url, `${NODE} server.js ${port}`), { 'server.js': SERVER });
  const app = async id => {
    const out = await G.app(dir, 'g', id, SID, Object.assign({ start: o => { waits.push([id, o.freeMs]); return A.start(o); } }, OPTS));
    const a = (st(dir).steps[id] || {}).app;
    if (a) started.push(a.pid);
    return out;
  };
  cli(dir, 'start', 'g');
  cli(dir, 'next', 'g');
  assert.match(await app('app'), /Step app passed/);
  const hand = cli(dir, 'next', 'g');
  return { dir, url, app, hand, waits, first: st(dir).steps.app.app.pid };
}

test('replaces: the first app is stopped, the second answers, replaced is on record', { skip }, async t => {
  const a = await twoApps(t);
  assert.match(a.hand, /It starts the app with ".*", waits for .* to answer and leaves it running\. It first stops the app that step app started\.\n/);
  const before = await answer(a.url);
  const out = await a.app('app-final');
  assert.ok(out.startsWith(`The app that app started (process ${a.first}) was stopped first.\n`), out);
  assert.match(out, /Step app-final \(app\) passed/);
  const s = st(a.dir).steps['app-final'];
  assert.notEqual(s.app.pid, a.first);
  assert.equal(A.alive(a.first), false);
  assert.deepEqual(s.replaced, { step: 'app', pid: a.first });
  // Second review 2026-12-26: only a start that follows a stop waits for the port.
  assert.deepEqual(a.waits, [['app', 0], ['app-final', 5000]]);
  const after = await answer(a.url);
  assert.ok(after > 0);
  assert.notEqual(after, before);
});

test('replaces: the first app already ended: nothing is said about it and the second starts', { skip }, async t => {
  const a = await twoApps(t);
  A.stop(a.first);
  assert.ok(await until(async () => !A.alive(a.first) && (await answer(a.url)) === 0), 'the first app is gone');
  const out = await a.app('app-final');
  assert.match(out, /^Step app-final \(app\) passed/);
  assert.doesNotMatch(out, /The app that app started/);
  assert.equal('replaced' in st(a.dir).steps['app-final'], false);
});

test('replaces: a live process that is not that app (at far in the past) is not stopped, and the answer says so', { skip }, async t => {
  const a = await twoApps(t);
  const s = st(a.dir);
  s.steps.app.app.at = 1000;
  fs.writeFileSync(stateFile(a.dir), JSON.stringify(s));
  const out = await a.app('app-final');
  assert.ok(out.startsWith(`The app that app started is recorded as process ${a.first}, but that process could not be confirmed as it; nothing was stopped.\n`), out);
  assert.match(out, /Step app-final \(app\) was not started: something already answers at /);
  assert.equal(A.alive(a.first), true);
  assert.ok((await answer(a.url)) > 0);
  assert.equal(st(a.dir).steps['app-final'].state, 'running');
  assert.equal('replaced' in st(a.dir).steps['app-final'], false);
});
