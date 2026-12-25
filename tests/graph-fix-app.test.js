'use strict';
// The runner, fix rounds and the app step (make design, section 5 and settled points 2 to 4): a failed check with
// "on_fail:" goes to its fix step and runs again, a fix step never needed stays on standby, and a step of kind "app"
// starts the app and leaves it running. A graph without these fields behaves as before.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const FORGE = path.join(__dirname, '..', 'scripts', 'forge.js');
const G = require('../scripts/lib/graph-run');
const A = require('../scripts/lib/app-step');
const SID = 'fa-1';
const skip = G.gateShell() ? false : 'no shell to run commands with (Git Bash not found)';

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const commit = (cwd, files, msg = 'work') => {
  for (const [f, t] of Object.entries(files)) write(path.join(cwd, f), t);
  git(cwd, 'add', '-A', ...Object.keys(files)); git(cwd, 'commit', '-qm', msg);
  return git(cwd, 'rev-parse', 'HEAD');
};
function project(graph, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge graph fix-'));
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 'me@example.com'); git(dir, 'config', 'user.name', 'me');
  git(dir, 'config', 'core.autocrlf', 'false');
  commit(dir, Object.assign({ 'README.md': 'x\n', '.gitignore': '.jspark-forge/\n' }, files), 'start');
  fs.mkdirSync(path.join(dir, '.jspark-forge', 'state'), { recursive: true });
  require('../scripts/lib/paths').markOwn(dir);
  write(path.join(dir, '.jspark-forge', 'graphs', 'g.md'), graph);
  return dir;
}
const env = (dir, approvals, extra) => Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: dir, CLAUDE_CODE_SESSION_ID: SID, CLAUDE_CODE_SESSION_ATTENDED: '1', JSPARK_FORGE_APPROVALS: approvals }, extra);
const run = (dir, args, { approvals = '', extra } = {}) => spawnSync(process.execPath, [FORGE, 'graph', ...args], { cwd: dir, encoding: 'utf8', env: env(dir, approvals, extra) }).stdout;
const cli = (dir, ...args) => run(dir, args);
const hook = (dir, event, input, sid = SID) => spawnSync(process.execPath, [FORGE, event], { encoding: 'utf8', env: env(dir, ''),
  input: JSON.stringify(Object.assign({ session_id: sid, cwd: dir, source: 'startup' }, input)) });
const stateFile = dir => path.join(dir, '.jspark-forge', 'state', 'graph-g.json');
const st = dir => JSON.parse(fs.readFileSync(stateFile(dir), 'utf8'));
const helper = (dir, id = 'a1', type = 'builder') => hook(dir, 'SubagentStart', { agent_type: `jspark-forge:${type}`, agent_id: id });
const report = (dir, id, rep = {}) => {
  write(path.join(dir, '.jspark-forge', 'state', `report-${id}.json`), JSON.stringify(rep));
  return cli(dir, 'done', 'g', id, '--from', `.jspark-forge/state/report-${id}.json`);
};
const wtDir = (dir, id) => path.join(dir, '.jspark-forge', 'worktrees', `g-${id}`);

const FAIL = "const fs = require('fs'); if (!fs.existsSync('fixed.txt')) { console.log('boom-output'); process.exit(1); }\n";
const fixStep = (id = 'fix-tests') => `## ${id} (agent)\n- helper: builder\n`;
const GATE = (extra = '') => `# Graph: g\n## tests (gate)\n- run: node fail.js\n- on_fail: fix-tests\n${extra}\n${fixStep()}`;

test('a gate without on_fail fails and stops the run exactly as before', { skip }, () => {
  const dir = project('# Graph: g\n## tests (gate)\n- run: node fail.js\n', { 'fail.js': FAIL });
  cli(dir, 'start', 'g');
  assert.match(cli(dir, 'next', 'g'), /JSPARK Forge records each exit code; a failing one stops the run\.\n/);
  const out = cli(dir, 'gate', 'g', 'tests');
  assert.match(out, /Step tests \(gate\) failed: "node fail\.js" exited 1\..*Show the user the command and its output; the run is stopped\.\n$/);
  assert.equal(st(dir).steps.tests.state, 'failed');
  assert.equal('fixRounds' in st(dir).steps.tests, false);
  assert.match(cli(dir, 'next', 'g'), /^Stopped: tests failed/);
});

test('a failing gate with on_fail hands its fix step out with the failing output, then runs again', { skip }, () => {
  const dir = project(GATE(), { 'fail.js': FAIL });
  cli(dir, 'start', 'g');
  assert.equal(st(dir).steps['fix-tests'].state, 'standby');
  const first = cli(dir, 'next', 'g');
  assert.match(first, /if one fails, the run is not stopped: run graph next/);
  assert.doesNotMatch(first, /fix-tests \(agent\)/);
  const out = cli(dir, 'gate', 'g', 'tests');
  assert.match(out, /boom-output/);
  assert.match(out, /Step tests \(gate\) failed: "node fail\.js" exited 1\..*Not stopped: fix round 1 of 2 goes to fix-tests\. Now run: node ".*forge\.js" graph next g/);
  assert.doesNotMatch(out, /the run is stopped/);
  assert.equal(st(dir).steps.tests.state, 'waiting');
  assert.match(cli(dir, 'status', 'g'), /- tests: waiting \("node fail\.js" exited 1\)/);
  const hand = cli(dir, 'next', 'g');
  assert.match(hand, /Step fix-tests \(agent\): use the Agent tool/);
  assert.match(hand, /This is fix round 1 of 2 for step tests, which failed: "node fail\.js" exited 1\./);
  assert.match(hand, /Log of the failed run: \.jspark-forge\/state\/gatelog-g-tests-1\.log\./);
  assert.doesNotMatch(hand, /Step tests \(gate\): Run each/);
  assert.match(report(dir, 'fix-tests'), /^Refused: no builder helper ran since fix-tests was handed out/);
  helper(dir);
  write(path.join(dir, 'fixed.txt'), 'x\n');
  assert.match(report(dir, 'fix-tests'), /^fix-tests done\./);
  assert.match(cli(dir, 'next', 'g'), /Step tests \(gate\): Run each command/);
  assert.equal('fixing' in st(dir).steps.tests, false);
  assert.match(cli(dir, 'gate', 'g', 'tests'), /Step tests \(gate\) passed\./);
  assert.match(cli(dir, 'next', 'g'), /Build graph g finished\./);
});

test('after the last round the gate fails and the run stops; every run and round is in the record', { skip }, () => {
  const dir = project(GATE(), { 'fail.js': FAIL });
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g');
  for (const round of [1, 2]) {
    assert.match(cli(dir, 'gate', 'g', 'tests'), new RegExp(`Not stopped: fix round ${round} of 2`));
    assert.match(cli(dir, 'next', 'g'), new RegExp(`This is fix round ${round} of 2`));
    helper(dir, `a${round}`);
    hook(dir, 'PostToolUse', { tool_name: 'Agent', tool_input: { description: '[graph g/fix-tests] fix-tests' }, tool_response: { totalTokens: 1000 * round } });
    assert.match(report(dir, 'fix-tests'), /^fix-tests done\./);
    const last = cli(dir, 'next', 'g');
    assert.match(last, round === 1 ? /the run is not stopped/ : /a failing one stops the run\./);
  }
  const out = cli(dir, 'gate', 'g', 'tests');
  assert.match(out, /the run is stopped\.\n$/);
  assert.doesNotMatch(out, /Not stopped/);
  const s = st(dir);
  assert.equal(s.steps.tests.state, 'failed');
  assert.equal(s.steps.tests.runs.length, 3);
  assert.equal(s.steps.tests.fixRounds, 2);
  assert.deepEqual(s.steps['fix-tests'].rounds.map(r => [r.round, r.for, r.tokens]), [[1, 'tests', 1000]]);
  assert.equal(s.steps['fix-tests'].tokens, 2000);
  assert.match(cli(dir, 'status', 'g'), /3k tokens/); // both rounds are counted
  assert.match(cli(dir, 'next', 'g'), /^Stopped: tests failed/);
});

test('a gate run through the Bash tool: the hook starts the fix round and keeps the output in a log', () => {
  const dir = project(GATE(), { 'fail.js': FAIL });
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g');
  hook(dir, 'PostToolUseFailure', { tool_name: 'Bash', tool_input: { command: 'node fail.js' }, error: 'Command failed with exit code 1\nboom-output' });
  assert.equal(st(dir).steps.tests.state, 'waiting');
  assert.equal(st(dir).steps['fix-tests'].state, 'waiting');
  const hand = cli(dir, 'next', 'g');
  assert.match(hand, /This is fix round 1 of 2 for step tests, which failed: "node fail\.js" exited 1\..*Log of the failed run: (\S+)\.( |$)/m);
  assert.match(fs.readFileSync(path.join(dir, hand.match(/Log of the failed run: (\S+\.log)/)[1]), 'utf8'), /boom-output/);
});

test('a fix step never needed stays standby, is not counted, and the run still finishes', { skip }, () => {
  const dir = project(GATE(), { 'fail.js': FAIL, 'fixed.txt': 'x\n' });
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g');
  cli(dir, 'gate', 'g', 'tests');
  const out = cli(dir, 'next', 'g');
  assert.match(out, /Build graph g finished\./);
  assert.match(out, /So far: 1 of 1 steps done/);
  assert.equal(st(dir).steps['fix-tests'].state, 'standby');
  assert.match(cli(dir, 'status', 'g'), /^Build graph g: 1 of 1 steps done\./);
  assert.match(cli(dir, 'status', 'g'), /- fix-tests: standby \(runs only if its check fails\)/);
});

test('approvals off, the graph changed during the run: a fix step stays on standby', () => {
  const dir = project(GATE(), { 'fail.js': FAIL });
  cli(dir, 'start', 'g');
  write(path.join(dir, '.jspark-forge', 'graphs', 'g.md'), GATE().replace('node fail.js', 'node fail.js --again'));
  const out = cli(dir, 'next', 'g');
  assert.match(out, /Changed while running/);
  assert.doesNotMatch(out, /fix-tests \(agent\)/);
  assert.equal(st(dir).steps['fix-tests'].state, 'standby');
});

const COPY = `# Graph: g\n- max_parallel: 1\n\n## build-core (agent)\n- helper: builder\n- worktree: yes\n- gives: core_commit\n- on_fail: fix-build-core\n\n${fixStep('fix-build-core')}`;

test('a rebase conflict with on_fail: the fix step gets the working copy; when it reports, the first report is accepted', () => {
  const dir = project(COPY, { 'a.txt': 'start\n' });
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g'); helper(dir);
  const sha = commit(wtDir(dir, 'build-core'), { 'a.txt': 'builder\n' });
  const moved = commit(dir, { 'a.txt': 'main\n' }, 'moved');
  const out = report(dir, 'build-core', { core_commit: sha });
  assert.match(out, /^Step build-core \(agent\) failed: the rebase onto main stopped on: a\.txt\. Not stopped: fix round 1 of 2 goes to fix-build-core\./);
  assert.equal(git(dir, 'rev-parse', 'main'), moved);
  assert.equal(st(dir).steps['build-core'].state, 'running');
  assert.deepEqual(st(dir).steps['build-core'].pendingReport, { core_commit: sha });
  assert.match(cli(dir, 'status', 'g'), /- build-core: waiting for fix step fix-build-core/);
  assert.match(report(dir, 'build-core', { core_commit: sha }), /^build-core is waiting for fix step fix-build-core/);
  assert.match(cli(dir, 'fail', 'g', 'build-core', 'x'), /^build-core is waiting for fix step fix-build-core/);
  // The waiting step holds no helper's place, even at max_parallel 1.
  const hand = cli(dir, 'next', 'g');
  assert.match(hand, /Step fix-build-core \(agent\): use the Agent tool/);
  assert.match(hand, /This is fix round 1 of 2 for step build-core, which failed: the rebase onto main stopped on: a\.txt\./);
  assert.match(hand, /Work in its working copy: \S.*worktrees\/g-build-core\. The rebase was undone; rebase onto main there, resolve the conflicts in the named files, and report; do not push or merge\./);
  // A new session does not count the waiting step as cut off.
  assert.doesNotMatch(spawnSync(process.execPath, [FORGE, 'graph', 'takeover', 'g'], { cwd: dir, encoding: 'utf8', env: env(dir, '', { CLAUDE_CODE_SESSION_ID: 'fa-2' }) }).stdout, /Interrupted[^\n]*build-core, /);
  assert.equal(st(dir).steps['build-core'].state, 'running');
  cli(dir, 'takeover', 'g');
  cli(dir, 'rerun', 'g', 'fix-build-core'); cli(dir, 'next', 'g'); helper(dir, 'a2');
  const wt = wtDir(dir, 'build-core');
  spawnSync('git', ['rebase', 'main'], { cwd: wt });
  write(path.join(wt, 'a.txt'), 'both\n');
  assert.match(report(dir, 'fix-build-core'), /^Refused: .*g-build-core.*Nothing recorded/);
  git(wt, 'add', 'a.txt');
  execFileSync('git', ['-c', 'core.editor=true', 'rebase', '--continue'], { cwd: wt, stdio: 'ignore' });
  const done = report(dir, 'fix-build-core');
  assert.match(done, /^fix-build-core done\. build-core is done too: its earlier report is accepted\./);
  const head = git(dir, 'rev-parse', 'main');
  const step = st(dir).steps['build-core'];
  assert.equal(step.state, 'done');
  assert.equal(step.outputs.core_commit, head);
  assert.deepEqual(step.rebased, { from: sha, to: head });
  assert.equal('pendingReport' in step || 'fixing' in step, false);
  assert.equal(step.worktree.removed, true);
  assert.equal(fs.existsSync(wt), false);
  assert.match(cli(dir, 'next', 'g'), /Build graph g finished\./);
});

test('a second conflict asks for another fix round; with none left the step fails and the copy is kept', () => {
  const dir = project(COPY.replace('- on_fail: fix-build-core\n', '- on_fail: fix-build-core\n- fix_rounds: 1\n'), { 'a.txt': 'start\n' });
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g'); helper(dir);
  const sha = commit(wtDir(dir, 'build-core'), { 'a.txt': 'builder\n' });
  commit(dir, { 'a.txt': 'main\n' }, 'moved');
  report(dir, 'build-core', { core_commit: sha });
  cli(dir, 'next', 'g'); helper(dir, 'a2');
  const out = report(dir, 'fix-build-core'); // nothing was resolved: the same conflict
  assert.match(out, /^fix-build-core done\. build-core failed: the rebase onto main stopped on: a\.txt\. Its working copy is kept: .*g-build-core\. The run is stopped\./);
  assert.equal(st(dir).steps['build-core'].state, 'failed');
  assert.equal(fs.existsSync(wtDir(dir, 'build-core')), true);
});

test('if_file is part of what TRUST GRAPH covers, only when a gate uses it', () => {
  const plain = '# Graph: g\n## check (gate)\n- run: node -v\n';
  const dir = project(plain);
  assert.equal('ifFiles' in G.load(dir, 'g').guard, false);
  trust(dir);
  assert.match(run(dir, ['start', 'g'], { approvals: 'on' }), /^Started build graph g/);
  cli(dir, 'stop', 'g');
  write(path.join(dir, '.jspark-forge', 'graphs', 'g.md'), plain.replace('- run', '- if_file: package.json\n- run'));
  assert.deepEqual(G.load(dir, 'g').guard.ifFiles, [['check', 'package.json']]);
  const out = run(dir, ['start', 'g'], { approvals: 'on' });
  assert.match(out, /Skipped when the file is not in the project: check \(package\.json\)\./);
  assert.match(out, /TRUST GRAPH g/);
});

// The person is asked at graph start (approvals on) and answers with their own message.
function trust(dir) {
  run(dir, ['start', 'g'], { approvals: 'on' });
  spawnSync(process.execPath, [FORGE, 'UserPromptSubmit'], { encoding: 'utf8', env: env(dir, 'on'), input: JSON.stringify({ session_id: SID, cwd: dir, prompt: 'TRUST GRAPH g' }) });
}

// git reset --hard is held by the block list and let through when approvals are off: the gate runner's rule.
test('installs and app starts follow the gate runner\'s block-list rules', { skip }, () => {
  const graph = '# Graph: g\n## build-core (agent)\n- helper: builder\n- worktree: yes\n- gives: core_commit\n- install: git reset --hard\n- manifest: README.md\n';
  const off = project(graph);
  cli(off, 'start', 'g');
  assert.match(cli(off, 'next', 'g'), /installed with "git reset --hard"/);
  const on = project(graph);
  trust(on);
  run(on, ['start', 'g'], { approvals: 'on' });
  assert.match(run(on, ['next', 'g'], { approvals: 'on' }), /failed: install "git reset --hard" was not run/);
});

// ---------- the app step ----------
const SERVER = [
  "const fs = require('fs');",
  "fs.writeFileSync('pid.txt', String(process.pid));",
  "console.log('server starting');",
  "if (fs.existsSync('up.txt')) require('http').createServer((q, r) => r.end('hi')).listen(Number(process.argv[2]), '127.0.0.1');",
  'setTimeout(() => process.exit(0), 60000);', ''].join('\n');
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const APP = (port, extra = '') => `# Graph: g\n## app (app)\n- start: node server.js ${port}\n- url: http://127.0.0.1:${port}\n${extra}`;
const noShots = async () => ({ files: [], note: 'no screenshots: Playwright not found' });
const quick = o => A.start(Object.assign({}, o, { timeoutMs: 2000, everyMs: 100 }));
async function appProject(t, { up = true, extra = '' } = {}) {
  const port = await freePort();
  const dir = project(APP(port, extra), Object.assign({ 'server.js': SERVER }, up ? { 'up.txt': 'x\n' } : {}));
  t.after(() => {
    let rec = null;
    try { rec = st(dir); } catch { /* never started */ }
    if (rec && rec.steps.app && rec.steps.app.app) A.stop(rec.steps.app.app.pid);
    try { process.kill(Number(fs.readFileSync(path.join(dir, 'pid.txt'), 'utf8'))); } catch { /* gone */ }
  });
  cli(dir, 'start', 'g');
  return { dir, port, url: `http://127.0.0.1:${port}` };
}
const inProcess = async (dir, opts) => {
  const keep = [process.env.JSPARK_FORGE_APPROVALS, process.env.CLAUDE_PROJECT_DIR];
  process.env.JSPARK_FORGE_APPROVALS = '';
  try { return await G.app(dir, 'g', 'app', SID, Object.assign({ shots: noShots }, opts)); }
  finally { process.env.JSPARK_FORGE_APPROVALS = keep[0]; if (keep[1] === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = keep[1]; }
};

test('an app step: graph next says how, graph app starts the app and records pid, port and url', { skip }, async t => {
  const { dir, port, url } = await appProject(t);
  const hand = cli(dir, 'next', 'g');
  assert.match(hand, /^Step app: run this with the Bash tool as a command of its own, with a 5-minute limit, not in the background: node ".*forge\.js" graph app g app\n/m);
  assert.match(cli(dir, 'status', 'g'), /- app: waiting to be run/);
  assert.match(cli(dir, 'next', 'g'), /Step app still needs: node ".*" graph app g app/);
  const out = cli(dir, 'app', 'g', 'app');
  assert.match(out, new RegExp(`^Step app passed: ${url} answers \\(status 200\\)\\. The app is left running \\(process \\d+\\)\\.`));
  assert.match(out, /screenshot/i);
  assert.match(out, /Now run: node ".*" graph next g\n$/);
  const rec = st(dir).steps.app;
  assert.equal(rec.state, 'done');
  assert.deepEqual([rec.app.port, rec.app.url, rec.app.log], [port, url, '.jspark-forge/state/applog-g-app.log']);
  assert.ok(A.alive(rec.app.pid));
  assert.ok(Number.isFinite(rec.app.at) && Array.isArray(rec.app.shots) && typeof rec.app.note === 'string');
  assert.match(cli(dir, 'status', 'g'), new RegExp(`app: ${url} \\(process ${rec.app.pid}\\)`));
  assert.match(cli(dir, 'next', 'g'), /Build graph g finished\./);
});

test('screenshots are asked into the make folder; an earlier app of the step is stopped first', { skip }, async t => {
  const { dir } = await appProject(t, { extra: '- shots: /, /a\n' });
  cli(dir, 'next', 'g');
  const old = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  t.after(() => old.kill());
  const rec = st(dir);
  rec.steps.app.app = { pid: old.pid, at: Date.now() };
  fs.writeFileSync(stateFile(dir), JSON.stringify(rec));
  let asked = null;
  const out = await inProcess(dir, { shots: async o => { asked = o; return { files: [path.join(o.outDir, 'shot-1.png')], note: '' }; } });
  assert.match(out, /^Step app passed/);
  assert.match(out, /Screenshots: \.jspark-forge\/make\/g\/shots\/shot-1\.png\./);
  assert.deepEqual(asked.paths, ['/', '/a']);
  assert.equal(asked.outDir, path.join(dir, '.jspark-forge', 'make', 'g', 'shots'));
  assert.deepEqual(st(dir).steps.app.app.shots, ['.jspark-forge/make/g/shots/shot-1.png']);
  for (let i = 0; i < 50 && A.alive(old.pid); i++) await new Promise(r => setTimeout(r, 100));
  assert.equal(A.alive(old.pid), false);
});

test('an app that never answers fails with the last log lines and goes to its fix step', { skip }, async t => {
  const { dir } = await appProject(t, { up: false, extra: `- on_fail: fix-app\n- fix_rounds: 1\n\n${fixStep('fix-app')}` });
  cli(dir, 'next', 'g');
  const out = await inProcess(dir, { start: quick });
  assert.match(out, /^Step app failed: .* did not answer in 2 s\./);
  assert.match(out, /server starting/);
  assert.match(out, /Not stopped: fix round 1 of 1 goes to fix-app\./);
  assert.equal(st(dir).steps.app.state, 'waiting');
  const hand = cli(dir, 'next', 'g');
  assert.match(hand, /This is fix round 1 of 1 for step app, which failed: .*did not answer.*Log of the failed run: \.jspark-forge\/state\/applog-g-app\.log\./);
  helper(dir);
  report(dir, 'fix-app');
  assert.match(cli(dir, 'next', 'g'), /^Step app: run this/m);
  const last = await inProcess(dir, { start: quick });
  assert.match(last, /the run is stopped\./);
  assert.equal(st(dir).steps.app.state, 'failed');
});

test('a start command the block list holds is not run: approvals off failed and refused, on only said', async t => {
  const extra = { extra: `- on_fail: fix-app\n\n${fixStep('fix-app')}` };
  const asked = (await appProject(t, extra)).dir;
  cli(asked, 'next', 'g');
  const never = () => assert.fail('the app must not be started');
  const keep = process.env.JSPARK_FORGE_APPROVALS;
  process.env.JSPARK_FORGE_APPROVALS = 'on';
  const said = await G.app(asked, 'g', 'app', SID, { blocked: () => 'because', start: never });
  process.env.JSPARK_FORGE_APPROVALS = keep;
  assert.match(said, /^Not run: "node server\.js \d+" \(because\)\. Tell the user; the app step never runs what the block list would hold\./);
  assert.equal(st(asked).steps.app.state, 'running');
  const { dir } = await appProject(t, extra);
  cli(dir, 'next', 'g');
  const out = await inProcess(dir, { blocked: () => 'because', start: never });
  assert.match(out, /^Step app failed: "node server\.js \d+" was not run \(because\)\./);
  assert.equal(st(dir).steps.app.refused, true);
  assert.equal(st(dir).steps.app.state, 'failed');
  assert.equal(st(dir).steps['fix-app'].state, 'standby');
});

test('graph app is refused for another session, another kind, and a step that was not handed out', async t => {
  const { dir } = await appProject(t);
  assert.match(cli(dir, 'app', 'g', 'app'), /^app is not running \(waiting\)/);
  assert.match(cli(dir, 'app', 'g', 'nope'), /has no step "nope"/);
  cli(dir, 'next', 'g');
  assert.match(await G.app(dir, 'g', 'app', 'other', {}), /being run by another session/);
});

test('a builder commit that changes a build graph file goes to the fix step; restored, the step is accepted', () => {
  const dir = project(COPY);
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g'); helper(dir);
  const copy = wtDir(dir, 'build-core');
  write(path.join(copy, '.jspark-forge', 'graphs', 'g.md'), '# changed\n');
  git(copy, 'add', '-f', '.jspark-forge/graphs/g.md'); git(copy, 'commit', '-qm', 'graph');
  const sha = commit(copy, { 'core.txt': 'core\n' });
  const out = report(dir, 'build-core', { core_commit: sha });
  assert.match(out, /^Step build-core \(agent\) failed: the builder changed a build graph file; a builder never changes those: .*Not stopped: fix round 1 of 2 goes to fix-build-core\./);
  const hand = cli(dir, 'next', 'g');
  assert.match(hand, /Work in its working copy: \S.*worktrees\/g-build-core\. Put the build graph files back as they are on main, commit, and report; do not push or merge\./);
  assert.doesNotMatch(hand, /rebase/);
  helper(dir, 'a2');
  git(copy, 'rm', '-q', '.jspark-forge/graphs/g.md'); git(copy, 'commit', '-qm', 'undo');
  assert.match(report(dir, 'fix-build-core'), /build-core is done too/);
});

test('approvals on: on_fail, fix_rounds and manifest are part of what TRUST GRAPH covers', () => {
  const base = '# Graph: g\n## build-core (agent)\n- helper: builder\n- worktree: yes\n- gives: core_commit\n- install: npm install\n- manifest: package.json\n' +
    '## check (gate)\n- run: node -v\n\n' + fixStep('mend') + '## app (app)\n- after: check\n- start: npm start\n- url: http://localhost:3999\n';
  const failing = base.replace('- run: node -v\n', '- run: node -v\n- on_fail: mend\n');
  const changes = [[base, failing], [failing, failing.replace('- on_fail: mend\n', '- on_fail: mend\n- fix_rounds: 3\n')], [base, base.replace('manifest: package.json', 'manifest: other.json')]];
  for (const [was, now] of changes) {
    const dir = project(was);
    trust(dir);
    assert.match(run(dir, ['start', 'g'], { approvals: 'on' }), /^Started build graph g/);
    cli(dir, 'stop', 'g');
    write(path.join(dir, '.jspark-forge', 'graphs', 'g.md'), now);
    const out = run(dir, ['start', 'g'], { approvals: 'on' });
    assert.match(out, /TRUST GRAPH g/, now);
    assert.match(out, /App app waits for http:\/\/localhost:3999\./);
    assert.match(out, /Install of build-core runs when (package|other)\.json is in the working copy\./);
  }
  const dir = project(failing);
  assert.match(run(dir, ['start', 'g'], { approvals: 'on' }), /Fix rounds: check goes to mend, at most 2\./);
});

test('a recorded process that is not the earlier app any more is not stopped, and that is said', { skip }, async t => {
  const { dir } = await appProject(t);
  cli(dir, 'next', 'g');
  const other = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  t.after(() => other.kill());
  const rec = st(dir);
  rec.steps.app.app = { pid: other.pid, at: Date.now() - 10 * 60000 }; // recorded before this process started
  fs.writeFileSync(stateFile(dir), JSON.stringify(rec));
  const out = await inProcess(dir);
  assert.match(out, /^An earlier app of this step is recorded but its process is not that app any more; nothing was stopped\.\nStep app passed/);
  assert.ok(A.alive(other.pid));
});

// Second review 2026-12-25: the record's time is when the app was started, not when the step ended (screenshots can
// take minutes), so the process is still known as the app afterwards.
test('the app record carries the time the app was started, and the process is owned after slow screenshots', { skip }, async t => {
  const { dir } = await appProject(t, { extra: '- shots: /\n' });
  cli(dir, 'next', 'g');
  const before = Date.now();
  const out = await inProcess(dir, { shots: async () => { await new Promise(r => setTimeout(r, 1500)); return { files: [], note: '' }; } });
  assert.match(out, /^Step app passed/);
  const s = st(dir).steps.app;
  assert.ok(s.app.at >= before && s.app.at <= s.doneAt - 1500, `at ${s.app.at}, done ${s.doneAt}`);
  assert.equal(A.owns(s.app), true);
  assert.equal(A.owns({ pid: s.app.pid, at: s.app.at - 6 * 60000 }), false);
});

// Known gap after the second review: a port another program holds (an earlier run's app that could not be confirmed)
// is not the app's fault, so it does not fail the step or use a fix round.
test('a port that something else holds: the app step is not failed and no fix round is used', { skip }, async t => {
  const { dir, port } = await appProject(t, { extra: `- on_fail: fix-app\n- fix_rounds: 1\n\n${fixStep('fix-app')}` });
  const other = require('node:net').createServer(c => c.end()).listen(port, '127.0.0.1');
  await new Promise(r => other.once('listening', r));
  t.after(() => other.close());
  cli(dir, 'next', 'g');
  const before = st(dir).steps.app.state;
  const out = await inProcess(dir, { start: quick });
  assert.match(out, new RegExp(`^Step app was not started: something already answers at http://127\\.0\\.0\\.1:${port}; stop it first\\. The step is not failed\\.`));
  assert.match(out, /make stop <name>/);
  assert.match(out, /graph app g app/);
  const s = st(dir).steps.app;
  assert.equal(s.state, before);
  assert.equal(s.fixRounds || 0, 0);
  assert.equal(s.app, undefined);
  await new Promise(r => other.close(r));
  assert.match(await inProcess(dir, { start: quick }), /^Step app passed/);
});
