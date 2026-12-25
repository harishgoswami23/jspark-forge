'use strict';
// One run from `make start` to `make finish` (plan 2026-12-25-make, Task 12): the real commands as child processes on a
// temporary repository, approvals off. No real helper: the test plays each one (its start is told to the hook, it
// writes the files and commits, then reports). No browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const FORGE = path.join(__dirname, '..', 'scripts', 'forge.js');
const G = require('../scripts/lib/graph-run');
const A = require('../scripts/lib/app-step');
const SID = 'e2e-1';
const skip = G.gateShell() ? false : 'no shell to run commands with (Git Bash not found)';
const IDENTITY = { GIT_AUTHOR_NAME: 'me', GIT_AUTHOR_EMAIL: 'me@example.com', GIT_COMMITTER_NAME: 'me', GIT_COMMITTER_EMAIL: 'me@example.com' };
Object.assign(process.env, IDENTITY);
const ASSUMED = 'One page, no sign-in: the idea names no accounts.';

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = file => fs.readFileSync(file, 'utf8');
const commit = (cwd, files, msg) => {
  for (const [f, t] of Object.entries(files)) write(path.join(cwd, f), t);
  git(cwd, 'add', '--', ...Object.keys(files)); git(cwd, 'commit', '-qm', msg);
  return git(cwd, 'rev-parse', 'HEAD');
};
const env = dir => Object.assign({}, process.env, IDENTITY, { CLAUDE_PROJECT_DIR: dir, CLAUDE_CODE_SESSION_ID: SID,
  CLAUDE_CODE_SESSION_ATTENDED: '1', JSPARK_FORGE_APPROVALS: '', JSPARK_FORGE_NO_BROWSER: '1' });
const forge = (dir, ...args) => {
  const r = spawnSync(process.execPath, [FORGE, ...args], { cwd: dir, encoding: 'utf8', env: env(dir) });
  assert.equal(r.status, 0, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
  return r.stdout;
};
const make = (dir, ...args) => forge(dir, 'make', ...args);
const graph = (dir, ...args) => forge(dir, 'graph', ...args);

const at = (dir, ...p) => path.join(dir, '.jspark-forge', ...p);
const json = file => JSON.parse(read(file));
const record = (dir, name) => json(at(dir, 'state', `make-${name}.json`));
const state = (dir, g) => json(at(dir, 'state', `graph-${g}.json`));
const board = dir => read(at(dir, 'board.html'));

// A helper starts: the hook is the proof a report is checked against.
function helper(dir, type, id) {
  const r = spawnSync(process.execPath, [FORGE, 'SubagentStart'], { encoding: 'utf8', env: env(dir),
    input: JSON.stringify({ session_id: SID, cwd: dir, agent_type: `jspark-forge:${type}`, agent_id: id }) });
  assert.equal(r.status, 0, r.stderr);
}
function report(dir, g, step, outputs = {}) {
  write(at(dir, 'state', `report-${step}.json`), JSON.stringify(outputs));
  return graph(dir, 'done', g, step, '--from', `.jspark-forge/state/report-${step}.json`);
}
// graph next, which must hand out exactly the steps named.
function next(dir, g, ...steps) {
  const out = graph(dir, 'next', g);
  const handed = [...out.matchAll(/^Step (\S+?)(?: \((?:agent|gate|app|human)\))?: (?:use|Run|run|Show)/mg)].map(m => m[1]);
  assert.deepEqual(handed.sort(), steps.slice().sort(), out);
  return out;
}
function gate(dir, g, step) {
  const out = graph(dir, 'gate', g, step);
  assert.match(out, new RegExp(`Step ${step} \\(gate\\) passed\\.`), out);
}

// An agent step without a working copy: handed out, a helper runs, it reports.
function agentStep(dir, g, step, type, outputs) {
  next(dir, g, step);
  helper(dir, type, `${step}-helper`);
  assert.match(report(dir, g, step, outputs), new RegExp(`^${step} done\\.`));
}

// From `make start` to a finished plan graph, with the test as the planner, then `make graph`.
function building(idea, app, tracks) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge e2e-'));
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'core.autocrlf', 'false');
  commit(dir, { 'README.md': 'x\n' }, 'start');
  const started = make(dir, 'start', idea);
  const m = /^Make run (\S+) started on branch make\/\S+ \(from main\)/m.exec(started);
  assert.ok(m, started);
  const name = m[1];
  const plan = `${name}-plan`;
  assert.equal(record(dir, name).state, 'planning');

  next(dir, plan, 'plan');
  write(at(dir, 'make', name, 'spec.md'), `# Spec\n## Assumptions\n- ${ASSUMED}\n`);
  write(at(dir, 'make', name, 'plan.md'), '# Plan\n');
  write(at(dir, 'make', name, 'tracks.json'), JSON.stringify({ app, assumptions: [ASSUMED],
    tracks: tracks.map(([id, ...can]) => ({ id, title: id, can_change: can, after: [] })) }));
  for (const [id] of tracks) write(at(dir, 'briefs', `${name}-${id}.md`), 'Goal: build it\n');
  helper(dir, 'planner', 'planner-1');
  assert.match(report(dir, plan, 'plan', { tracks_path: `.jspark-forge/make/${name}/tracks.json` }), /^plan done\./);
  next(dir, plan, 'check-plan');
  gate(dir, plan, 'check-plan');
  assert.match(graph(dir, 'next', plan), /finished/);

  assert.match(make(dir, 'graph', name), new RegExp(`Wrote build graph ${name}-build`));
  assert.equal(record(dir, name).state, 'building');
  return { dir, name, build: `${name}-build`, base: git(dir, 'rev-parse', 'HEAD') };
}

// Both tracks handed out together, each with a working copy of its own. -> { <track>: its folder }
function buildHandOut({ dir, name, build }, ...ids) {
  const out = next(dir, build, ...ids.map(id => `build-${id}`));
  const copies = {};
  for (const id of ids) {
    const wt = state(dir, build).steps[`build-${id}`].worktree;
    assert.equal(wt.branch, `forge/${build}/build-${id}`);
    assert.equal(git(wt.path, 'symbolic-ref', '--short', 'HEAD'), wt.branch);
    assert.ok(out.includes(wt.path.replace(/\\/g, '/')), out);
    copies[id] = wt.path;
    helper(dir, 'builder', `builder-${id}`);
  }
  assert.equal(new Set(Object.values(copies)).size, ids.length);
  assert.equal(git(dir, 'symbolic-ref', '--short', 'HEAD'), `make/${name}`);
  return { out, copies };
}
const built = (run, id, sha) => report(run.dir, run.build, `build-${id}`, { [`${id}_commit`]: sha });

// The review, its fixes, the tests once more and the second review.
function reviews({ dir, name, build }, { open = [] } = {}) {
  const make_ = `.jspark-forge/make/${name}`;
  write(path.join(dir, make_, 'review.md'), 'README.md:1 say what this is\n');
  agentStep(dir, build, 'review', 'reviewer', { verdict: 'good enough', findings_path: `${make_}/review.md` });
  next(dir, build, 'fix-review');
  helper(dir, 'builder', 'fix-review-helper');
  const sha = commit(dir, { 'README.md': 'A tiny hello page.\n' }, 'fix the review finding');
  assert.match(report(dir, build, 'fix-review', { fix_commit: sha }), /^fix-review done\./);
  next(dir, build, 'tests-final');
  gate(dir, build, 'tests-final');
  write(path.join(dir, make_, 'open-findings.md'), open.map(l => `${l}\n`).join(''));
  agentStep(dir, build, 'review-2', 'reviewer', { open_findings: String(open.length), open_findings_path: `${make_}/open-findings.md` });
}

// The last step of a project with nothing to start (a plain check), then make finish.
function finishWithoutApp(run) {
  const { dir, name, build } = run;
  next(dir, build, 'app');
  gate(dir, build, 'app');
  assert.match(graph(dir, 'next', build), /Build graph \S+ finished\./);
  return finish(run);
}
function finish({ dir, name }) {
  const out = make(dir, 'finish', name);
  const summary = read(at(dir, 'make', name, 'summary.md'));
  assert.ok(out.startsWith(summary), out);
  return { out, summary, rec: record(dir, name) };
}

const linear = ({ dir, name, base }) => {
  assert.equal(git(dir, 'symbolic-ref', '--short', 'HEAD'), `make/${name}`);
  assert.equal(git(dir, 'rev-list', '--merges', `${base}..HEAD`), '');
};
// No working copy and no branch of one is left.
function copiesGone({ dir }, copies) {
  for (const p of Object.values(copies)) assert.equal(fs.existsSync(p), false, p);
  assert.equal(git(dir, 'worktree', 'list').split('\n').length, 1);
  assert.equal(git(dir, 'branch', '--list', 'forge/*'), '');
}
// The fix steps of both graphs that were ever asked for.
const fixed = ({ dir, name }) => [`${name}-plan`, `${name}-build`].flatMap(g => {
  const s = state(dir, g);
  return s.graph.steps.map(x => x.onFail).filter(id => id && s.steps[id].state !== 'standby');
});
const remove = dir => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* best effort */ } };

const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const portFree = port => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(port, '127.0.0.1', () => s.close(() => res(true))); });
const status = url => new Promise(res => { http.get(url, { agent: false }, r => { r.resume(); res(r.statusCode); }).on('error', () => res(null)); });
const gone = async pid => { for (let i = 0; i < 100 && A.alive(pid); i++) await new Promise(r => setTimeout(r, 100)); return !A.alive(pid); };

const SERVER = "require('http').createServer((q, r) => r.end(require('fs').readFileSync('public/index.html'))).listen(Number(process.argv[2]), '127.0.0.1');\n";
const CHECK = "require('fs').accessSync('server.js'); require('fs').accessSync('public/index.html');\n";

test('an idea becomes a running app: two builders side by side; record, board and summary agree', { skip }, async () => {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const run = building('A tiny "hello" <page>', { install: 'node --version', manifest: 'package.json', test: 'node check.js',
    start: `node server.js ${port}`, url }, [['core', 'server.js', 'check.js', 'package.json'], ['ui', 'public/**']]);
  const { dir, name, build } = run;
  let pid = 0;
  try {
    assert.equal(name, 'a-tiny-hello-page');
    // Neither working copy has the manifest yet, so neither is installed, and the hand-outs say so.
    const { out, copies } = buildHandOut(run, 'core', 'ui');
    assert.equal(out.match(/In that folder: install skipped: package\.json is not there yet/g).length, 2, out);
    const core = commit(copies.core, { 'server.js': SERVER, 'check.js': CHECK, 'package.json': '{}\n' }, 'core');
    const ui = commit(copies.ui, { 'public/index.html': '<h1>hello</h1>\n' }, 'ui');
    assert.match(built(run, 'core', core), /^build-core done\./);
    assert.match(built(run, 'ui', ui), /^build-ui done\./);
    const steps = state(dir, build).steps;
    assert.equal(steps['build-core'].rebased, undefined);
    assert.equal(steps['build-ui'].rebased.from, ui);
    assert.equal(steps['build-ui'].outputs.ui_commit, steps['build-ui'].rebased.to);
    assert.notEqual(steps['build-ui'].rebased.to, ui);
    copiesGone(run, copies);
    linear(run);
    for (const f of ['server.js', 'check.js', 'public/index.html']) assert.ok(fs.existsSync(path.join(dir, f)), f);
    assert.deepEqual(git(dir, 'ls-tree', '-r', '--name-only', `make/${name}`, '--', 'server.js', 'public').split('\n'),
      ['public/index.html', 'server.js']);

    next(dir, build, 'install');
    gate(dir, build, 'install');
    next(dir, build, 'tests');
    gate(dir, build, 'tests');
    assert.equal(record(dir, name).state, 'building');
    reviews(run);
    next(dir, build, 'app');
    const app = graph(dir, 'app', build, 'app');
    pid = ((state(dir, build).steps.app.app) || {}).pid || 0;
    assert.match(app, new RegExp(`Step app(?: \\(app\\))? passed: ${url} answers \\(status 200\\)`), app);
    assert.equal(await status(url), 200);
    assert.match(graph(dir, 'next', build), /Build graph \S+ finished\./);
    assert.deepEqual(fixed(run), []);

    const { out: said, summary, rec } = finish(run);
    assert.equal(rec.state, 'done');
    assert.deepEqual(rec.openFindings, []);
    assert.equal(rec.runBranch, `make/${name}`);
    assert.equal(rec.startBranch, 'main');
    assert.equal(rec.app.url, url);
    assert.equal(rec.app.pid, pid);
    assert.equal(rec.verdict, 'good enough');
    assert.deepEqual(rec.assumptions, [ASSUMED]);
    assert.match(summary, new RegExp(`Make run ${name}: done\\n`));
    assert.ok(summary.includes(`running at ${url} (process ${pid})`), summary);
    assert.ok(summary.includes(ASSUMED), summary);
    assert.match(summary, /Review verdict: good enough/);
    assert.match(summary, /Open findings: none/);
    assert.match(summary, /no screenshots?\b|shot-1\.png/);
    assert.match(said, /No GitHub remote, so no pull request/);
    const page = board(dir);
    assert.ok(page.includes('A tiny &quot;hello&quot; &lt;page&gt;'), page);
    assert.ok(!page.includes('<page>'));
    for (const s of ['plan', 'check-plan', 'build-core', 'build-ui', 'install', 'tests', 'review', 'fix-review', 'tests-final', 'review-2', 'app']) {
      assert.ok(page.includes(`<b>${s}</b>`), s);
    }
    assert.ok(page.includes(`href="${url}"`) && page.includes(ASSUMED));

    assert.match(make(dir, 'stop', name), new RegExp(`The app \\(process ${pid}\\) was stopped`));
    assert.ok(await gone(pid), 'the app is still alive');
    assert.equal(await status(url), null);
    assert.ok(await portFree(port), 'the port is still taken');
    assert.equal(record(dir, name).closed, true);
    assert.equal(record(dir, name).state, 'done');
    assert.ok(!board(dir).includes('&quot;hello&quot;'));
  } finally {
    if (A.alive(pid)) A.stop(pid);
    remove(dir);
  }
});

test('the tests fail once: a fix round makes them pass and the run ends done', { skip }, () => {
  const run = building('A tiny hello page', { test: 'node check.js' }, [['core', 'check.js', 'word.txt']]);
  const { dir, build } = run;
  try {
    const { copies } = buildHandOut(run, 'core');
    const check = "if (require('fs').readFileSync('word.txt', 'utf8').trim() !== 'good') { console.log('word is wrong'); process.exit(1); }\n";
    assert.match(built(run, 'core', commit(copies.core, { 'check.js': check, 'word.txt': 'bad\n' }, 'core')), /^build-core done\./);
    next(dir, build, 'tests');
    assert.match(graph(dir, 'gate', build, 'tests'), /word is wrong[\s\S]*Not stopped: fix round 1 of 2 goes to fix-tests\./);
    const hand = next(dir, build, 'fix-tests');
    assert.match(hand, /This is fix round 1 of 2 for step tests/);
    helper(dir, 'builder', 'fix-tests-helper');
    commit(dir, { 'word.txt': 'good\n' }, 'fix the tests');
    assert.match(report(dir, build, 'fix-tests'), /^fix-tests done\./);
    next(dir, build, 'tests');
    gate(dir, build, 'tests');
    reviews(run);
    const { rec } = finishWithoutApp(run);
    const { tests, 'fix-tests': fix } = state(dir, build).steps;
    assert.equal(tests.fixRounds, 1);
    assert.deepEqual(tests.runs.map(r => r.exit), [1, 0]);
    assert.equal(fix.fixFor, 'tests');
    assert.equal(fix.state, 'done');
    assert.deepEqual(fixed(run), ['fix-tests']);
    assert.equal(rec.state, 'done');
    linear(run);
    copiesGone(run, copies);
  } finally { remove(dir); }
});

test('two tracks change the same line: the second report conflicts, its fix step gets the kept copy, the run goes on', { skip }, () => {
  const run = building('A tiny hello page', { test: 'node --version' }, [['core', 'core/**'], ['ui', 'ui/**']]);
  const { dir, name, build } = run;
  try {
    const { copies } = buildHandOut(run, 'core', 'ui');
    const core = commit(copies.core, { 'README.md': 'from core\n' }, 'core');
    const ui = commit(copies.ui, { 'README.md': 'from ui\n' }, 'ui');
    assert.match(built(run, 'core', core), /^build-core done\./);
    const clash = built(run, 'ui', ui);
    assert.match(clash, /Step build-ui \(agent\) failed: the rebase onto \S+ stopped on: README\.md\. Not stopped: fix round 1 of 2 goes to fix-build-ui\./, clash);
    assert.equal(read(path.join(dir, 'README.md')), 'from core\n');
    assert.equal(git(dir, 'rev-parse', 'HEAD'), core);
    assert.ok(fs.existsSync(copies.ui), 'the working copy was not kept');

    const hand = next(dir, build, 'fix-build-ui');
    assert.ok(hand.includes(`Work in its working copy: ${copies.ui.replace(/\\/g, '/')}. The rebase was undone; rebase onto make/${name} there, resolve the conflicts in the named files, and report`), hand);
    helper(dir, 'builder', 'fix-build-ui-helper');
    assert.equal(spawnSync('git', ['rebase', `make/${name}`], { cwd: copies.ui, env: env(dir) }).status === 0, false);
    write(path.join(copies.ui, 'README.md'), 'from core and ui\n');
    git(copies.ui, 'add', 'README.md');
    git(copies.ui, '-c', 'core.editor=true', 'rebase', '--continue');
    assert.match(report(dir, build, 'fix-build-ui'), /^fix-build-ui done\. build-ui is done too/);
    assert.equal(read(path.join(dir, 'README.md')), 'from core and ui\n');
    const step = state(dir, build).steps['build-ui'];
    assert.equal(step.state, 'done');
    assert.equal(step.outputs.ui_commit, git(dir, 'rev-parse', 'HEAD'));
    assert.equal(step.rebased.from, ui);
    copiesGone(run, copies);

    next(dir, build, 'tests');
    gate(dir, build, 'tests');
    reviews(run);
    const { rec } = finishWithoutApp(run);
    assert.equal(rec.state, 'done');
    assert.deepEqual(fixed(run), ['fix-build-ui']);
    linear(run);
  } finally { remove(dir); }
});

test('one finding still open: done with open findings, listed in the summary and on the board', { skip }, () => {
  const finding = 'README.md:1 the <title> is still wrong';
  const run = building('A tiny hello page', { test: 'node --version' }, [['core', 'page.txt']]);
  const { dir, name, build } = run;
  try {
    const { copies } = buildHandOut(run, 'core');
    assert.match(built(run, 'core', commit(copies.core, { 'page.txt': 'hello\n' }, 'core')), /^build-core done\./);
    next(dir, build, 'tests');
    gate(dir, build, 'tests');
    reviews(run, { open: [finding] });
    const { summary, rec } = finishWithoutApp(run);
    assert.equal(rec.state, 'done with open findings');
    assert.deepEqual(rec.openFindings, [finding]);
    assert.match(summary, new RegExp(`Make run ${name}: done with open findings\\n`));
    assert.ok(summary.includes(`Open findings:\n- \`${finding}\``), summary); // free text with < or @ is a code span
    const page = board(dir);
    assert.match(page, />Done with open findings</);
    assert.ok(page.includes('README.md:1 the &lt;title&gt; is still wrong'), page);
  } finally { remove(dir); }
});
