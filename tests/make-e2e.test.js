'use strict';
// Whole make runs with the expert team, from `make start` to the end (plan 2026-12-25-expert-team, Task 14): the real
// commands as child processes on a temporary repository, approvals off. No real helper: the test plays the planner, the
// builders, every expert, the leads and the last check. No browser. The full team only where a case is about it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const FORGE = path.join(ROOT, 'scripts', 'forge.js');
const G = require('../scripts/lib/graph-run');
const A = require('../scripts/lib/app-step');
const F = require('../scripts/lib/findings');
const team = require('../scripts/lib/team');
const { finding, expertFile, leadFile } = require('./helpers/findings-fixtures');

const SID = 'e2e-1';
const skip = G.gateShell() ? false : 'no shell to run commands with (Git Bash not found)';
const IDENTITY = { GIT_AUTHOR_NAME: 'me', GIT_AUTHOR_EMAIL: 'me@example.com', GIT_COMMITTER_NAME: 'me', GIT_COMMITTER_EMAIL: 'me@example.com' };
Object.assign(process.env, IDENTITY);
const ASSUMED = 'One page, no sign-in: the idea names no accounts.';
const { env, forge, make, graph, helper, report, state, record, play } = require('./helpers/make-run')(FORGE, SID);

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = file => fs.readFileSync(file, 'utf8');
const commit = (cwd, files, msg) => {
  for (const [f, t] of Object.entries(files)) write(path.join(cwd, f), t);
  git(cwd, 'add', '--', ...Object.keys(files)); git(cwd, 'commit', '-qm', msg);
  return git(cwd, 'rev-parse', 'HEAD');
};
const at = (dir, ...p) => path.join(dir, '.jspark-forge', ...p);
const board = dir => read(at(dir, 'board.html'));
const listFile = (dir, name, base) => JSON.parse(read(at(dir, 'make', name, 'findings', `${base}.json`)));
const stepsOf = (dir, g) => state(dir, g).steps;
const remove = dir => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* best effort */ } };

const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const portFree = port => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(port, '127.0.0.1', () => s.close(() => res(true))); });
const status = url => new Promise(res => { http.get(url, { agent: false }, r => { r.resume(); res(r.statusCode); }).on('error', () => res(null)); });
const gone = async pid => { for (let i = 0; i < 100 && A.alive(pid); i++) await new Promise(r => setTimeout(r, 100)); return !A.alive(pid); };
// Every app a build graph started that is still there, whatever failed on the way.
function stopApps(dir, build) {
  let steps = {};
  try { steps = stepsOf(dir, build); } catch { /* the build graph never started */ }
  for (const s of Object.values(steps)) if (s.app && A.alive(s.app.pid)) A.stop(s.app.pid);
}

const SERVER = "require('http').createServer((q, r) => r.end(require('fs').readFileSync('public/index.html'))).listen(Number(process.argv[2]), '127.0.0.1');\n";
const CHECK = "require('fs').accessSync('server.js'); require('fs').accessSync('public/index.html');\n";
const webApp = port => ({ test: 'node check.js', start: `node server.js ${port}`, url: `http://127.0.0.1:${port}` });
const WEB_FILES = { 'server.js': SERVER, 'check.js': CHECK, 'public/index.html': '<h1>hello</h1>\n' };
const LIBRARY = { test: 'node --version' };

// ---------- the planner and the builders ----------
// tracks: [[id, ...can_change]]. What the planner leaves behind.
function planFiles(dir, name, { app, tracks, experts }) {
  write(at(dir, 'make', name, 'spec.md'), `# Spec\n## Assumptions\n- ${ASSUMED}\n`);
  write(at(dir, 'make', name, 'plan.md'), '# Plan\n');
  write(at(dir, 'make', name, 'tracks.json'), JSON.stringify({ app, experts, assumptions: [ASSUMED],
    tracks: tracks.map(([id, ...can]) => ({ id, title: id, can_change: can, after: [] })) }));
  for (const [id] of tracks) write(at(dir, 'briefs', `${name}-${id}.md`), 'Goal: build it\n');
}
const planner = (dir, name, plan) => () => { planFiles(dir, name, plan); return { tracks_path: `.jspark-forge/make/${name}/tracks.json` }; };

function start(idea, mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge e2e-'));
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'core.autocrlf', 'false');
  commit(dir, { 'README.md': 'x\n' }, 'start');
  const started = make(dir, 'start', '--team', mode, idea);
  const m = /^Make run (\S+) started on branch make\/\S+ \(from main\)/m.exec(started);
  assert.ok(m, started);
  const name = m[1];
  assert.equal(record(dir, name).state, 'planning');
  return { dir, name, plan: `${name}-plan`, build: `${name}-build` };
}

// From a finished plan graph to the build graph.
function makeGraph(run) {
  const { dir, name } = run;
  assert.match(make(dir, 'graph', name), new RegExp(`Wrote build graph ${name}-build`));
  assert.equal(record(dir, name).state, 'building');
  return Object.assign(run, { base: git(dir, 'rev-parse', 'HEAD') });
}

// make start, the plan graph played to its end, make graph.
function building(idea, plan, { mode = 'lean', findings } = {}) {
  const run = start(idea, mode);
  const { out, handed } = play(run.dir, run.plan, { findings, agent: step => (step.id === 'plan' ? planner(run.dir, run.name, plan)() : null) });
  assert.match(out.join(''), new RegExp(`Build graph ${run.plan} finished\\.`), out.slice(-3).join('\n'));
  return Object.assign(makeGraph(run), { planned: handed });
}

// files: { <track>: what its builder commits }. copies is filled with each builder's working copy.
const builders = (dir, files, copies = {}) => step => {
  const track = (/^build-(.+)$/.exec(step.id) || [])[1];
  if (track) {
    copies[track] = step.worktree.path;
    return { [`${track}_commit`]: commit(step.worktree.work || step.worktree.path, files[track], track) };
  }
  if (step.id === 'fix-review') return { fix_commit: git(dir, 'rev-parse', 'HEAD') };
  if (step.id === 'fix-live') return { live_fix_commit: git(dir, 'rev-parse', 'HEAD') };
  return null;
};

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
// The fix and redo steps of both graphs that were ever asked for.
const fixed = ({ dir, plan, build }) => [plan, build].flatMap(g => {
  const s = state(dir, g);
  return s.graph.steps.map(x => x.onFail).filter(id => id && s.steps[id].state !== 'standby');
});

// ---------- the whole team ----------
test('the whole team on a web app: every expert files and is checked, a refused file is redone, a high finding is fixed, app-final replaces the app', { skip }, async () => {
  const port = await freePort();
  const app = webApp(port);
  const url = app.url;
  const why = 'no docs beyond the README';
  let secTries = 0;
  const high = finding('security', 'code', 1, { where: 'server.js:1' });
  const findings = (stage, expert, usual) => {
    if (stage === 'code' && expert === 'security') return [++secTries === 1 ? { ...high, verified: false } : high];
    if (stage === 'code' && expert === 'performance') return [finding('performance', 'code', 1, { severity: 'low', title: 'Caching is missing' })];
    if (stage === 'code' && expert === 'lead') return { ...usual, contradictions: [{ between: ['SEC-C1', 'PERF-C1'], about: 'caching an owner check', settled: 'security wins: no cache' }] };
    return undefined;
  };
  const run = start('A tiny "hello" <page>', 'full');
  const { dir, name, plan, build } = run;
  try {
    assert.equal(name, 'a-tiny-hello-page');
    const planned = play(dir, plan, { findings, agent: step => (step.id === 'plan' ? planner(dir, name, { app,
      experts: { writer: { on: false, why } }, tracks: [['core', 'server.js', 'check.js'], ['ui', 'public/**']] })() : null) });
    for (const e of team.STAGES.plan) assert.ok(planned.handed.includes(`plan-${e}`) && planned.handed.includes(`check-plan-${e}`), e);
    for (const s of ['plan-lead', 'check-plan-lead', 'plan-revise', 'check-plan-2']) assert.ok(planned.handed.includes(s), s);
    assert.equal(listFile(dir, name, 'plan').expert, 'lead');
    makeGraph(run);

    const copies = {};
    const agent = builders(dir, { core: { 'server.js': SERVER, 'check.js': CHECK }, ui: { 'public/index.html': '<h1>hello</h1>\n' } }, copies);
    // Held at the redo step: first the refusal, then a report without a new helper.
    const first = play(dir, build, { agent, findings, until: id => id === 'redo-code-security' });
    assert.match(first.out.join('\n'), /Refused: \.jspark-forge\/make\/\S+\/findings\/code-security\.json\n- finding SEC-C1 is high but not proven[\s\S]*Not stopped: fix round 1 of 2 goes to redo-code-security/);
    assert.match(report(dir, build, 'redo-code-security'), /^Refused: no security helper ran since redo-code-security was handed out/);
    const rest = play(dir, build, { agent, findings });
    assert.match(rest.out.join('\n'), new RegExp(`Build graph ${build} finished\\.`), rest.out.slice(-3).join('\n'));
    assert.equal(secTries, 2);

    const s = state(dir, build);
    const handed = first.handed.concat(rest.handed);
    const working = { code: team.STAGES.code.filter(e => e !== 'writer'), live: team.STAGES.live };
    for (const [stage, experts] of Object.entries(working)) {
      for (const e of [...experts, 'lead']) {
        const id = `${stage}-${e}`;
        assert.ok(handed.includes(id) && handed.includes(`check-${id}`), id);
        assert.equal(s.steps[id].state, 'done', id);
        assert.equal(s.steps[`check-${id}`].state, 'done', `check-${id}`);
      }
    }
    assert.ok(!handed.includes('code-writer') && !s.steps['code-writer']);
    assert.deepEqual(['verify', 'check-verify'].map(id => s.steps[id].state), ['done', 'done']);

    // Two builders side by side: the second one's commit was put onto the first one's.
    assert.equal(s.steps['build-core'].rebased, undefined);
    assert.equal(s.steps['build-ui'].outputs.ui_commit, s.steps['build-ui'].rebased.to);
    assert.notEqual(s.steps['build-ui'].rebased.to, s.steps['build-ui'].rebased.from);
    copiesGone(run, copies);
    linear(run);

    // The lead's lists and the last check.
    const code = listFile(dir, name, 'code');
    assert.deepEqual(code.findings.flatMap(f => f.sources).sort(), ['PERF-C1', 'SEC-C1']);
    assert.deepEqual(listFile(dir, name, 'live').findings, []);
    assert.deepEqual(listFile(dir, name, 'open').findings.map(f => f.state), ['fixed', 'fixed']);

    const first_ = s.steps.app.app;
    const last = s.steps['app-final'].app;
    assert.notEqual(last.pid, first_.pid);
    assert.ok(await gone(first_.pid), 'the first app is still alive');
    assert.match(rest.out.join('\n'), new RegExp(`The app that app started \\(process ${first_.pid}\\) was stopped first`));
    assert.equal(await status(url), 200);

    const { out, summary, rec } = finish(run);
    assert.equal(rec.state, 'done');
    assert.deepEqual(rec.openFindings, []);
    assert.equal(rec.runBranch, `make/${name}`);
    assert.equal(rec.startBranch, 'main');
    assert.equal(rec.app.url, url);
    assert.equal(rec.app.pid, last.pid);
    assert.equal(rec.verdict, 'checked again');
    assert.deepEqual(rec.assumptions, [ASSUMED]);
    assert.match(summary, new RegExp(`Make run ${name}: done\\n`));
    assert.ok(summary.includes(`running at ${url} (process ${last.pid})`), summary);
    assert.ok(summary.includes(ASSUMED), summary);
    assert.match(summary, /Review verdict: checked again/);
    assert.match(summary, /Team \(full\):\n/);
    assert.match(summary, /- security: plan, code, in use\n/);
    assert.match(summary, /Did not work:\n- writer \(code\): no docs beyond the README/);
    assert.match(summary, /- security \(plan, code, running app\): 1 high, 0 medium, 0 low\n/);
    assert.match(summary, /Findings: 2 in all: 2 fixed, 0 open, 0 not verified/);
    assert.match(summary, /Open findings: none/);
    assert.match(summary, /Contradictions the lead settled:\n- SEC-C1 and PERF-C1: security wins: no cache/);
    assert.match(summary, /no screenshots?\b|shot-1\.png/);
    assert.ok(!summary.includes('curl'), 'a proof reached the summary');
    assert.ok(!summary.includes(high.failure), 'a failure text reached the summary');
    assert.match(out, /No GitHub remote, so no pull request/);

    const page = board(dir);
    assert.ok(page.includes('A tiny &quot;hello&quot; &lt;page&gt;'), 'the idea is not on the board as text');
    assert.ok(!page.includes('<page>') && !page.includes('curl -s -b'));
    for (const id of ['plan', 'check-plan', 'plan-lead', 'build-core', 'build-ui', 'tests', 'code-security', 'redo-code-security', 'fix-review',
      'app', 'live-qa', 'live-lead', 'app-final', 'verify']) assert.ok(page.includes(`<b>${id}</b>`), id);
    assert.ok(page.includes(`href="${url}"`) && page.includes(ASSUMED));
    for (const t of ['security', 'Not on this run', why]) assert.ok(page.includes(t), t);

    assert.match(make(dir, 'stop', name), new RegExp(`The app \\(process ${last.pid}\\) was stopped`));
    assert.ok(await gone(last.pid), 'the app is still alive');
    assert.equal(await status(url), null);
    assert.ok(await portFree(port), 'the port is still taken');
    assert.equal(record(dir, name).closed, true);
    assert.equal(record(dir, name).state, 'done');
    assert.ok(!board(dir).includes('&quot;hello&quot;'));
  } finally {
    stopApps(dir, build);
    remove(dir);
  }
});

// ---------- the owner's two rules, on a project with nothing to start ----------
test('a library: qa and product only in use, no app-final; suggestions stay out of the fix list, the lead and the last check are refused when they break the rules', { skip }, () => {
  const tries = { lead: 0, verify: 0 };
  const findings = (stage, expert, usual) => {
    if (stage === 'code' && expert === 'reviewer') {
      return [finding('reviewer', 'code', 1, { title: 'The count is off by one' }),
        finding('reviewer', 'code', 2, { severity: 'medium', title: 'An empty name may crash', verified: false, proof: '' })];
    }
    if (stage === 'code' && expert === 'performance') return [finding('performance', 'code', 1, { severity: 'low', title: 'No cache' })];
    if (stage === 'code' && expert === 'security') return { ...usual, out_of_scope: ['a plugin system would be nice'] };
    if (stage === 'code' && expert === 'lead') {
      const from = id => usual.findings.find(f => f.sources[0] === id);
      const [high, medium, cache] = ['REV-C1', 'REV-C2', 'PERF-C1'].map(from);
      if (++tries.lead === 1) { // the medium one has no proof, and the proven high one is moved out of scope
        const kept = [medium, cache];
        return { ...usual, findings: kept, order: kept.map(f => f.id), out_of_scope: ['REV-C1: not asked for'] };
      }
      const kept = [high, { ...medium, severity: 'low', why_lower: 'no proof was given' }];
      return { ...usual, findings: kept, order: kept.map(f => f.id), out_of_scope: ['PERF-C1: the idea asks for no cache'] };
    }
    if (stage === 'verify') {
      if (++tries.verify === 1) {
        const added = { id: 'C-9', severity: 'high', title: 'Something new', where: 'src/a.js', state: 'open' };
        return { ...usual, findings: [...usual.findings, added] };
      }
      return { ...usual, out_of_scope: ['seen late: the exit code is not documented'] };
    }
    return undefined;
  };
  const unused = why => ({ on: false, why });
  const experts = { architect: unused('one file'), database: unused('nothing is stored'), devops: unused('nothing is run'), writer: unused('no docs asked for') };
  const run = building('A tiny counting library', { app: LIBRARY, experts, tracks: [['core', 'lib.js']] }, { mode: 'full' });
  const { dir, name, build } = run;
  try {
    const { out, handed } = play(dir, build, { findings, agent: builders(dir, { core: { 'lib.js': 'module.exports = 1;\n' } }) });
    const said = out.join('\n');
    assert.match(said, new RegExp(`Build graph ${build} finished\\.`), out.slice(-3).join('\n'));

    assert.deepEqual(handed.filter(id => /^live-/.test(id)), ['live-qa', 'live-product', 'live-lead']);
    const steps = state(dir, build).graph.steps;
    assert.equal(steps.find(x => x.id === 'app').kind, 'gate');
    assert.ok(!steps.some(x => x.id === 'app-final' || x.kind === 'app'));

    assert.match(said, /- merged finding C-\d is medium without proof/);
    assert.match(said, /- finding REV-C1 of reviewer is high and proven, so it cannot be out of scope/);
    assert.match(said, /- C-9 is not on a merged list: the last check adds no new finding/);
    assert.deepEqual(fixed(run), ['redo-code-lead', 'redo-verify']);
    assert.deepEqual(tries, { lead: 2, verify: 2 });

    // What the builder fixes from holds no suggestion.
    const list = listFile(dir, name, 'code').findings;
    assert.deepEqual(list.map(f => f.title).sort(), ['An empty name may crash', 'The count is off by one']);

    const { summary, rec } = finish(run);
    assert.equal(rec.state, 'done');
    assert.deepEqual(rec.openFindings, []);
    const outside = summary.split('Suggestions outside the scope (not worked on):\n')[1];
    assert.ok(outside, summary);
    assert.deepEqual(outside.split('\n\n')[0].split('\n'), [
      '- security (code): a plugin system would be nice',
      '- lead (code): PERF-C1: the idea asks for no cache',
      '- lead (last check): seen late: the exit code is not documented',
    ]);
    assert.ok(!summary.includes('plugin system') || summary.indexOf('plugin system') > summary.indexOf('Suggestions outside'));
    assert.match(summary, /- database \(code\): nothing is stored/);
    assert.match(summary, /- security \(in use\): no app\.url: there is nothing running to probe/);
    assert.match(summary, /- ux \(in use\): no app\.url: there is no page to look at/);
    assert.match(summary, /- performance \(in use\): no app\.url: there is no address to time/);
    assert.match(summary, /- qa: no browser cases, there is no app\.url/);
    assert.match(summary, /App: no app to start/);
  } finally { remove(dir); }
});

// ---------- the lean team ----------
test('--team lean, a high finding left open: only reviewer, security and lead work; done with open findings, without proof or failure text', { skip }, async () => {
  const app = webApp(await freePort());
  const [proof, failure] = ['PROOF-TEXT-9c1d', 'FAILURE-TEXT-7f3a'];
  const findings = (stage, expert, usual) => {
    if (stage === 'code' && expert === 'reviewer') return [finding('reviewer', 'code', 1, { title: 'The title is wrong', where: 'public/index.html:1', proof, failure })];
    if (stage === 'verify') return { ...usual, findings: usual.findings.map(({ proof: _, ...f }) => ({ ...f, state: 'open' })) };
    return undefined;
  };
  const run = building('A tiny hello page', { app, tracks: [['core', 'server.js', 'check.js', 'public/**']] });
  const { dir, name, build, planned } = run;
  try {
    const { out, handed } = play(dir, build, { findings, agent: builders(dir, { core: WEB_FILES }) });
    assert.match(out.join('\n'), new RegExp(`Build graph ${build} finished\\.`), out.slice(-3).join('\n'));
    const experts = [run.plan, build].flatMap(g => state(dir, g).graph.steps.filter(x => x.kind === 'agent' && !['planner', 'builder'].includes(x.helper)))
      .map(x => x.id).filter(id => !id.startsWith('redo-'));
    assert.deepEqual(experts, ['plan-security', 'plan-lead', 'code-reviewer', 'code-security', 'code-lead', 'live-security', 'live-lead', 'verify']);
    const all = planned.concat(handed);
    for (const id of experts) assert.ok(all.includes(id), id);
    assert.ok(handed.includes('app-final'));

    const { summary, rec } = finish(run);
    assert.equal(rec.state, 'done with open findings');
    assert.deepEqual(rec.openFindings, ['[high] C-1 The title is wrong (public/index.html:1)']);
    assert.match(summary, new RegExp(`Make run ${name}: done with open findings\\n`));
    assert.match(summary, /Open findings:\n- \[high\] C-1 The title is wrong \(public\/index\.html:1\)\n/);
    assert.match(summary, /Team \(lean\):\n/);
    assert.match(summary, /- qa \(in use\): switched off by --team lean/);
    assert.ok(!summary.includes(proof) && !summary.includes(failure), summary);
    const page = board(dir);
    assert.match(page, />Done with open findings</);
    assert.ok(page.includes('The title is wrong') && page.includes('public/index.html:1'));
    assert.ok(!page.includes(proof) && !page.includes(failure), 'proof or failure text is on the board');
    make(dir, 'stop', name);
  } finally {
    stopApps(dir, build);
    remove(dir);
  }
});

test('security cannot be switched off: the plan check refuses and the planner gets it back; make check and make graph refuse', { skip }, () => {
  const good = { app: LIBRARY, tracks: [['core', 'core/**']] };
  const off = { ...good, experts: { security: { on: false, why: 'a toy' } } };
  const run = start('A tiny hello page', 'lean');
  const { dir, name, plan } = run;
  try {
    const { out } = play(dir, plan, { agent: step => {
      if (step.id === 'plan') return planner(dir, name, off)();
      if (step.id !== 'fix-plan') return null;
      planFiles(dir, name, good);
      return {};
    } });
    assert.match(out.join('\n'), /expert "security" cannot be switched off: security, product and lead work on every run[\s\S]*Not stopped: fix round 1 of 2 goes to fix-plan/);
    assert.match(out.join('\n'), new RegExp(`Build graph ${plan} finished\\.`));

    planFiles(dir, name, off);
    const checked = forge(dir, ['make', 'check', name]);
    assert.equal(checked.status, 1, checked.stdout + checked.stderr);
    assert.match(checked.stdout, /expert "security" cannot be switched off/);
    assert.match(make(dir, 'graph', name), /The plan cannot be built yet, so nothing changed:\n[\s\S]*expert "security" cannot be switched off/);
    assert.equal(record(dir, name).state, 'planning');
    assert.equal(fs.existsSync(at(dir, 'graphs', `${run.build}.md`)), false);
  } finally { remove(dir); }
});

test('a findings file refused a third time: the run stops and says so, and it is not called done', { skip }, () => {
  let tries = 0;
  const findings = (stage, expert) => (stage === 'code' && expert === 'security'
    ? (tries++, [finding('security', 'code', 1, { verified: false })]) : undefined);
  const run = building('A tiny hello page', { app: LIBRARY, tracks: [['core', 'page.txt']] });
  const { dir, name, build } = run;
  try {
    const { out } = play(dir, build, { findings, agent: builders(dir, { core: { 'page.txt': 'hello\n' } }) });
    assert.match(out.at(-1), /^Stopped: check-code-security failed \(.*\)\. Show this to the user\./m, out.slice(-3).join('\n'));
    assert.equal(tries, 3);
    const steps = stepsOf(dir, build);
    assert.equal(steps['check-code-security'].state, 'failed');
    assert.equal(steps['code-lead'].state, 'waiting');
    assert.match(make(dir, 'finish', name), new RegExp(`^Make run ${name} is not finished, so nothing changed`));
    assert.equal(record(dir, name).state, 'building');
    assert.equal(fs.existsSync(at(dir, 'make', name, 'summary.md')), false);
  } finally { remove(dir); }
});

// ---------- the runner's own trouble, with the team in the run ----------
test('two tracks change the same line and the tests fail once: each gets a fix step, the first one in the kept copy, and the run ends done', { skip }, () => {
  const run = building('A tiny hello page', { app: { test: 'node check.js' }, tracks: [['core', 'core/**'], ['ui', 'ui/**']] });
  const { dir, name, build } = run;
  try {
    const copies = {};
    const check = "if (require('fs').readFileSync('word.txt', 'utf8').trim() !== 'good') { console.log('word is wrong'); process.exit(1); }\n";
    const base = builders(dir, { core: { 'README.md': 'from core\n', 'check.js': check, 'word.txt': 'bad\n' }, ui: { 'README.md': 'from ui\n' } }, copies);
    const first = play(dir, build, { agent: base, until: id => id === 'fix-build-ui' });
    const hand = first.out.join('\n');
    assert.match(hand, /Step build-ui \(agent\) failed: the rebase onto \S+ stopped on: README\.md\. Not stopped: fix round 1 of 2 goes to fix-build-ui\./);
    assert.equal(read(path.join(dir, 'README.md')), 'from core\n');
    assert.ok(fs.existsSync(copies.ui), 'the working copy was not kept');
    assert.ok(hand.includes(`Work in its working copy: ${copies.ui.replace(/\\/g, '/')}. The rebase was undone; rebase onto make/${name} there, resolve the conflicts in the named files, and report`), hand);
    const ui = git(copies.ui, 'rev-parse', 'HEAD');

    helper(dir, 'builder');
    assert.equal(spawnSync('git', ['rebase', `make/${name}`], { cwd: copies.ui, env: env(dir) }).status === 0, false);
    write(path.join(copies.ui, 'README.md'), 'from core and ui\n');
    git(copies.ui, 'add', 'README.md');
    git(copies.ui, '-c', 'core.editor=true', 'rebase', '--continue');
    assert.match(report(dir, build, 'fix-build-ui'), /^fix-build-ui done\. build-ui is done too/);
    assert.equal(read(path.join(dir, 'README.md')), 'from core and ui\n');
    const step = stepsOf(dir, build)['build-ui'];
    assert.equal(step.state, 'done');
    assert.equal(step.outputs.ui_commit, git(dir, 'rev-parse', 'HEAD'));
    assert.equal(step.rebased.from, ui);
    copiesGone(run, copies);

    const agent = step => {
      if (step.id !== 'fix-tests') return base(step);
      commit(dir, { 'word.txt': 'good\n' }, 'fix the tests');
      return {};
    };
    const said = play(dir, build, { agent }).out.join('\n');
    assert.match(said, /word is wrong[\s\S]*Not stopped: fix round 1 of 2 goes to fix-tests\./);
    assert.match(said, /This is fix round 1 of 2 for step tests/);
    assert.match(said, new RegExp(`Build graph ${build} finished\\.`));
    const { tests, 'fix-tests': fix } = stepsOf(dir, build);
    assert.equal(tests.fixRounds, 1);
    assert.deepEqual(tests.runs.map(r => r.exit), [1, 0]);
    assert.equal(fix.fixFor, 'tests');
    assert.equal(fix.state, 'done');
    assert.equal(finish(run).rec.state, 'done');
    assert.deepEqual(fixed(run), ['fix-build-ui', 'fix-tests']);
    linear(run);
  } finally { remove(dir); }
});

// ---------- the agent files ----------
test('every helper a graph may name has an agent file, and each expert\'s own example passes the check', () => {
  for (const h of require('../scripts/lib/graph').HELPERS) assert.ok(fs.existsSync(path.join(ROOT, 'agents', `${h}.md`)), h);
  for (const e of Object.keys(F.LETTERS).filter(x => x !== 'reviewer')) { // the reviewer's format is in its brief
    const block = read(path.join(ROOT, 'agents', `${e}.md`)).replace(/\r/g, '').match(/```json\n([\s\S]*?)\n```/);
    assert.ok(block, e);
    const { stage } = JSON.parse(block[1]);
    assert.deepEqual(F.checkExpert(block[1], { stage, expert: e, exists: () => true }), [], e);
  }
});
