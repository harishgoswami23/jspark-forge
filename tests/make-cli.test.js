'use strict';
// The `make` command (plan 2026-12-25-make, Task 9): start, check, graph, status, finish, stop and the line a new
// session gets. Each test works in a temporary folder; approvals are off unless a test says otherwise; no browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn, spawnSync, execFileSync } = require('node:child_process');

const FORGE = path.join(__dirname, '..', 'scripts', 'forge.js');
const M = require('../scripts/lib/make');
const G = require('../scripts/lib/graph-run');
const A = require('../scripts/lib/app-step');
const team = require('../scripts/lib/team');
const { finding, expertFile, leadFile, openFile, fill } = require('./helpers/findings-fixtures');
const SID = 'mk-1';
const skip = G.gateShell() ? false : 'no shell to run commands with (Git Bash not found)';
const IDENTITY = { GIT_AUTHOR_NAME: 'me', GIT_AUTHOR_EMAIL: 'me@example.com', GIT_COMMITTER_NAME: 'me', GIT_COMMITTER_EMAIL: 'me@example.com' };
Object.assign(process.env, IDENTITY);

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'forge make-'));
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = file => fs.readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const branch = dir => git(dir, 'symbolic-ref', '--short', 'HEAD');
const run = require('./helpers/make-run')(FORGE, SID);
const { env, forge, make, graph, helper, play } = run;
const hook = (dir, event, input) => spawnSync(process.execPath, [FORGE, event], { encoding: 'utf8', env: env(dir),
  input: JSON.stringify(Object.assign({ session_id: SID, cwd: dir, source: 'startup' }, input)) });

const at = (dir, ...p) => path.join(dir, '.jspark-forge', ...p);
const { record, state: graphState } = run;
const board = dir => read(at(dir, 'board.html'));

function repo(files = { 'README.md': 'x\n' }) {
  const dir = temp();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'core.autocrlf', 'false');
  for (const [f, t] of Object.entries(files)) write(path.join(dir, f), t);
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'start');
  return dir;
}
const started = (idea = 'A tiny hello page', mode = 'full') => {
  const dir = repo();
  const out = make(dir, 'start', '--team', mode, idea);
  const name = /^Make run (\S+) started/m.exec(out);
  assert.ok(name, out);
  return { dir, name: name[1], out };
};

const TRACKS = (extra = {}) => Object.assign({
  app: { test: 'node check.js', start: 'node server.js', url: 'http://127.0.0.1:4555' },
  tracks: [{ id: 'core', title: 'The page', can_change: ['src/**'], after: [] }],
  assumptions: ['One page, no sign-in: the idea names no accounts.'],
}, extra);
// What the planner leaves behind.
function planFiles(dir, name, tracks = TRACKS()) {
  write(at(dir, 'make', name, 'spec.md'), '# Spec\n## Assumptions\n');
  write(at(dir, 'make', name, 'plan.md'), '# Plan\n');
  write(at(dir, 'make', name, 'tracks.json'), JSON.stringify(tracks));
  for (const t of tracks.tracks) write(at(dir, 'briefs', `${name}-${t.id}.md`), 'Goal: build it\n');
}
// The plan graph, run to its end with the test as the planner. Lean unless a test needs the whole team: fewer steps.
function planned(tracks, idea, mode = 'lean') {
  const r = started(idea, mode);
  const { dir, name } = r;
  const { out } = play(dir, `${name}-plan`, { agent: step => {
    if (step.id !== 'plan') return null;
    planFiles(dir, name, tracks);
    return { tracks_path: `.jspark-forge/make/${name}/tracks.json` };
  } });
  assert.match(out.join(''), /finished/);
  return r;
}
const findingsFile = (dir, name, base) => at(dir, 'make', name, 'findings', `${base}.json`);
// The findings of a code stage as the run would leave them: the expert files, the merged list and the open list.
// found: overrides of one reviewer finding each; stateOf: what the last check says of a merged finding.
function findingsOfRun(dir, name, { found = [], stateOf, verdict } = {}) {
  const files = {
    reviewer: expertFile('reviewer', 'code', found.map((over, i) => finding('reviewer', 'code', i + 1, over))),
    security: expertFile('security', 'code'),
  };
  for (const [e, f] of Object.entries(files)) write(findingsFile(dir, name, `code-${e}`), JSON.stringify(f));
  const code = leadFile('code', files);
  write(findingsFile(dir, name, 'code'), JSON.stringify(code));
  fill(dir, name, record(dir, name).team);
  const open = openFile({ code }, stateOf);
  if (verdict) open.verdict = verdict;
  write(findingsFile(dir, name, 'open'), JSON.stringify(open));
}
// The build graph's record as it is when its run has finished (the run itself is the end-to-end test's job). app: what
// the last app step recorded; first: what the app step it replaced recorded.
function built(dir, name, { app = {}, first = {}, ...found } = {}) {
  const file = at(dir, 'state', `graph-${name}-build.json`);
  const s = json(file);
  for (const [id, st] of Object.entries(s.steps)) if (st.state !== 'standby') Object.assign(st, { state: 'done', doneAt: Date.now(), minutes: 1, tokens: id === 'code-lead' ? 2000 : 0 });
  findingsOfRun(dir, name, found);
  const apps = s.graph.steps.filter(x => x.kind === 'app').map(x => x.id);
  apps.forEach((id, i) => {
    s.steps[id].app = Object.assign({ pid: 0, port: 4555, url: 'http://127.0.0.1:4555', at: Date.now(), log: '.jspark-forge/state/applog.log',
      shots: [], note: 'no screenshots: Playwright not found' }, i === apps.length - 1 ? app : first);
  });
  s.finished = Date.now();
  fs.writeFileSync(file, JSON.stringify(s));
  fs.rmSync(at(dir, 'state', 'graph-active.json'), { force: true });
}
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function server(dir) {
  const port = await freePort();
  write(path.join(dir, '.jspark-forge', 'state', 'srv.js'), `require('http').createServer((q, r) => r.end('ok')).listen(${port}, '127.0.0.1');\n`);
  const child = spawn(process.execPath, [at(dir, 'state', 'srv.js')], { detached: true, stdio: 'ignore' });
  child.unref();
  return { pid: child.pid, port, url: `http://127.0.0.1:${port}` };
}
const gone = async pid => { for (let i = 0; i < 100 && A.alive(pid); i++) await new Promise(r => setTimeout(r, 100)); return !A.alive(pid); };

// ---------- start ----------
test('an empty folder: git init, an empty first commit, branch make/<name>, the plan graph started, the board written', () => {
  const dir = temp();
  const out = make(dir, 'start', 'A tiny hello page');
  assert.match(out, /Make run a-tiny-hello-page started on branch make\/a-tiny-hello-page \(from main\)/);
  assert.match(out, /Made a git repository and a first commit/);
  assert.match(out, /Board: .*board\.html/);
  assert.match(out, /Next: node ".*forge\.js" graph next a-tiny-hello-page-plan\n$/);
  assert.equal(out.match(/^Next: /mg).length, 1);
  assert.equal(branch(dir), 'make/a-tiny-hello-page');
  assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), '1');
  assert.equal(git(dir, 'ls-files'), '');
  assert.match(out, /^Team: full \(4 experts read the plan before anything is built\)\.$/m);
  assert.equal(read(at(dir, 'make', 'a-tiny-hello-page', 'idea.md')), 'A tiny hello page\n');
  assert.ok(fs.existsSync(at(dir, 'briefs', 'a-tiny-hello-page-plan.md')));
  assert.equal(fs.existsSync(at(dir, 'briefs', 'a-tiny-hello-page-fix.md')), false);
  assert.match(read(at(dir, 'graphs', 'a-tiny-hello-page-plan.md')), /- run: \{forge\} make check a-tiny-hello-page/);
  assert.equal(graphState(dir, 'a-tiny-hello-page-plan').steps.plan.state, 'waiting');
  assert.match(board(dir), /A tiny hello page/);
});

test('a folder with files and no git: one first commit of everything the ignore file allows', () => {
  const dir = temp();
  write(path.join(dir, '.gitignore'), 'secret.txt\n');
  write(path.join(dir, 'secret.txt'), 's\n');
  write(path.join(dir, 'src', 'a.js'), '1\n');
  assert.match(make(dir, 'start', 'Add a page'), /started on branch make\/add-a-page/);
  assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), '1');
  assert.deepEqual(git(dir, 'ls-files').split('\n'), ['.gitignore', 'src/a.js']);
});

test('no idea: how to give one, and nothing is made', () => {
  const dir = temp();
  assert.match(make(dir, 'start'), /make start <idea>/);
  assert.equal(fs.existsSync(path.join(dir, '.git')), false);
  assert.match(forge(dir, ['make']).stdout, /^Usage: forge\.js make start\|check\|check-findings\|graph\|status\|finish\|stop <name> .*--team full\|lean.*<name> <stage> <expert>/);
});

test('make start --team lean: the record says lean, the plan graph has plan-security only, the message says so', () => {
  const { dir, name, out } = started('A tiny hello page', 'lean');
  assert.match(out, /^Team: lean \(the reviewer and security only\)\.$/m);
  assert.equal(name, 'a-tiny-hello-page');
  assert.deepEqual(record(dir, name).team, team.resolve(null, 'lean'));
  assert.equal(read(at(dir, 'make', name, 'idea.md')), 'A tiny hello page\n');
  const g = read(at(dir, 'graphs', `${name}-plan.md`));
  assert.match(g, /## plan-security \(agent\)/);
  assert.doesNotMatch(g, /plan-(architect|product|database)/);
  assert.ok(fs.existsSync(at(dir, 'briefs', `${name}-plan-security.md`)));
  assert.equal(fs.existsSync(at(dir, 'briefs', `${name}-plan-architect.md`)), false);
});

test('make start --team wizard, or no value: refused, nothing made', () => {
  for (const args of [['--team', 'wizard', 'A page'], ['--team'], ['--team=lean', 'A page']]) {
    const dir = repo();
    assert.equal(make(dir, 'start', ...args), 'The team is full or lean. Example: make start --team lean <idea>\n', args.join(' '));
    assert.equal(branch(dir), 'main');
    assert.equal(git(dir, 'branch', '--list', 'make/*'), '');
    assert.equal(fs.existsSync(at(dir)), false);
  }
});

test('make start writes the plan-stage briefs; the plan graph has no path of this machine', () => {
  const { dir, name } = started();
  for (const id of ['plan', 'plan-architect', 'plan-security', 'plan-product', 'plan-database', 'plan-lead', 'plan-revise']) {
    assert.ok(fs.existsSync(at(dir, 'briefs', `${name}-${id}.md`)), id);
  }
  assert.doesNotMatch(read(at(dir, 'graphs', `${name}-plan.md`)), /forge\.js/);
  assert.deepEqual(record(dir, name).team, team.resolve(null, 'full'));
});

test('uncommitted changes: refused, the files listed, no branch made', () => {
  const dir = repo();
  write(path.join(dir, 'README.md'), 'changed\n');
  write(path.join(dir, 'new file.txt'), 'n\n');
  const out = make(dir, 'start', 'A page');
  assert.match(out, /README\.md/);
  assert.match(out, /new file\.txt/);
  assert.match(out, /Commit them, then start again\./);
  assert.equal(branch(dir), 'main');
  assert.equal(git(dir, 'branch', '--list', 'make/*'), '');
});

test('more than 20 uncommitted files: 20 are listed and the rest counted', () => {
  const dir = repo();
  for (let i = 0; i < 25; i++) write(path.join(dir, `f${String(i).padStart(2, '0')}.txt`), 'n\n');
  const out = make(dir, 'start', 'A page');
  assert.equal(out.match(/^- f\d\d\.txt$/mg).length, 20);
  assert.match(out, /and 5 more/);
});

test('a repo being reviewed: refused with one line naming /jspark-forge:init --mine, and it is not marked as own', () => {
  const dir = repo();
  git(dir, 'remote', 'add', 'origin', 'https://github.com/someone/else.git');
  git(dir, 'config', 'user.email', 'reviewer@example.org');
  const out = make(dir, 'start', 'A page');
  assert.equal(out, 'This repository is set up as one you are reviewing, so make is off. If it is yours, run /jspark-forge:init --mine and start again.\n');
  assert.equal(require('../scripts/lib/paths').isOwn(dir), false);
  assert.equal(fs.existsSync(path.join(dir, '.jspark-forge')), false);
  assert.equal(branch(dir), 'main');
});

test('a second make start while one is open is refused', () => {
  const { dir, name } = started();
  const out = make(dir, 'start', 'Another thing');
  assert.match(out, new RegExp(`Make run ${name} is still open \\(one at a time\\)\\. See it: .*make status ${name}; end it: .*make stop ${name}`));
  assert.equal(git(dir, 'branch', '--list', 'make/*').split('\n').length, 1);
});

test('a detached HEAD is refused', () => {
  const dir = repo();
  git(dir, 'checkout', '-q', '--detach');
  assert.match(make(dir, 'start', 'A page'), /No branch is checked out/);
  assert.equal(git(dir, 'branch', '--list', 'make/*'), '');
});

test('a plugin path too long for the longest check command is refused before anything changes', () => {
  for (const [dirs, idea] of [[45, 'A page'], [30, 'A page']]) { // 30: "make check" would still fit, "make check-findings" does not
    const dir = temp();
    const out = M.start(dir, idea, SID, { forgeJs: `C:/${'long/'.repeat(dirs)}forge.js` });
    assert.match(out, /plugin folder path is too long/);
    assert.match(out, /shorter/);
    assert.equal(fs.existsSync(path.join(dir, '.git')), false);
  }
});

test('the record has idea, runBranch make/<name>, startBranch main, planGraph, state planning', () => {
  const { dir, name } = started();
  const r = record(dir, name);
  assert.equal(r.name, name);
  assert.equal(r.idea, 'A tiny hello page');
  assert.equal(r.runBranch, `make/${name}`);
  assert.equal(r.startBranch, 'main');
  assert.equal(r.planGraph, `${name}-plan`);
  assert.equal(r.buildGraph, null);
  assert.equal(r.state, 'planning');
  assert.equal(r.closed, false);
  assert.ok(r.startedAt > 0);
});

test('an earlier run or branch of the same name is not used again', () => {
  const { dir, name } = started();
  make(dir, 'stop', name);
  git(dir, 'checkout', '-q', 'main');
  assert.match(make(dir, 'start', 'A tiny hello page'), new RegExp(`Make run ${name}-2 started`));
});

test('the board is opened once, through the opener given', () => {
  const dir = repo();
  const opened = [];
  const out = M.start(dir, 'A page', SID, { open: f => opened.push(f) });
  assert.match(out, /Make run a-page started/);
  assert.equal(opened.length, 1);
  assert.match(opened[0], /board\.html$/);
});

test('approvals on: make start ends at the TRUST GRAPH message and waits there', () => {
  const dir = repo();
  const out = forge(dir, ['make', 'start', 'A page'], 'on').stdout;
  assert.match(out, /send exactly this as your whole message: TRUST GRAPH a-page-plan/);
  assert.match(out, /After TRUST GRAPH: node ".*forge\.js" graph start a-page-plan, then graph next a-page-plan\n$/);
  assert.equal(fs.existsSync(at(dir, 'state', 'graph-a-page-plan.json')), false);
  assert.equal(record(dir, 'a-page').state, 'planning');
});

// ---------- check ----------
test('make check: exit 1 and one line per problem; exit 0 when valid', () => {
  const { dir, name } = started();
  let r = forge(dir, ['make', 'check', name]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /tracks\.json is missing/);
  write(at(dir, 'make', name, 'tracks.json'), '{ nope');
  r = forge(dir, ['make', 'check', name]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /tracks\.json is not valid JSON/);
  write(at(dir, 'make', name, 'tracks.json'), JSON.stringify(TRACKS()));
  r = forge(dir, ['make', 'check', name]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /track "core" has no brief/);
  assert.equal(r.stdout.trim().split('\n').length, 1);
  planFiles(dir, name, TRACKS({ app: {} }));
  r = forge(dir, ['make', 'check', name]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /app\.test/);
  planFiles(dir, name);
  r = forge(dir, ['make', 'check', name]);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'The tracks file is valid: 1 track.\n');
});

test('make check: security switched off is one of the problems, exit 1', () => {
  const { dir, name } = started();
  planFiles(dir, name, TRACKS({ experts: { security: { on: false, why: 'a toy' } } }));
  const r = forge(dir, ['make', 'check', name]);
  assert.equal(r.status, 1);
  assert.equal(r.stdout, 'expert "security" cannot be switched off: security, product and lead work on every run.\n');
});

test('make check-findings: exit 1 with the refusal for a bad file, exit 0 for a good one, by the team of the record', () => {
  const { dir, name } = started('A tiny hello page', 'lean');
  const file = findingsFile(dir, name, 'plan-security');
  write(file, JSON.stringify(expertFile('security', 'plan', [finding('security', 'plan', 1, { verified: false })])));
  let r = forge(dir, ['make', 'check-findings', name, 'plan', 'security']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, new RegExp(`^Refused: \\.jspark-forge/make/${name}/findings/plan-security\\.json\\n- finding SEC-P1 is high but not proven`));
  write(file, JSON.stringify(expertFile('security', 'plan')));
  r = forge(dir, ['make', 'check-findings', name, 'plan', 'security']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^The findings of security \(plan\) are valid: 0 findings/);
  r = forge(dir, ['make', 'check-findings', name, 'plan', 'architect']); // off: the record says lean
  assert.equal(r.status, 1);
  assert.equal(r.stdout, 'architect is not on this run at the plan stage, so there is nothing to check.\n');
  r = forge(dir, ['make', 'check-findings', 'nope', 'plan', 'security']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^No make run "nope"/);
});

test('after make graph, check-findings and finish go by the team on record, not by tracks.json as it is now', { skip }, () => {
  const { dir, name } = planned(undefined, undefined, 'full');
  make(dir, 'graph', name);
  write(at(dir, 'make', name, 'tracks.json'), JSON.stringify(TRACKS({ experts: { database: { on: false, why: 'no' } } })));
  write(findingsFile(dir, name, 'code-database'), JSON.stringify(expertFile('database', 'code', [finding('database', 'code', 1)])));
  write(findingsFile(dir, name, 'code'), JSON.stringify(leadFile('code', [])));
  const r = forge(dir, ['make', 'check-findings', name, 'code', 'lead']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /finding DB-C1 of database is in no merged finding/);
});

// ---------- graph ----------
test('make graph: the team is on record with who is off and why, and the message names them', { skip }, () => {
  const tracks = TRACKS({ app: { test: 'node check.js' }, experts: { writer: { on: false, why: 'no docs beyond the README' } } });
  const { dir, name } = planned(tracks, undefined, 'full');
  const out = make(dir, 'graph', name);
  assert.deepEqual(record(dir, name).team, team.resolve(tracks, 'full'));
  assert.match(out, /^Team: reviewer, security, architect, database, devops, performance, qa, product\.$/m);
  assert.match(out, /^Not on this run: writer \(no docs beyond the README\); security \(no app\.url: there is nothing running to probe\); ux \(no app\.url: there is no page to look at\); performance \(no app\.url: there is no address to time\)\.$/m);
  assert.match(make(dir, 'status', name), /^Team: full \(architect, security, product, database, reviewer, devops, performance, qa\)\.$/m);
});

test('make graph: a lean run keeps the lean team, and a whole team names nobody as left out', { skip }, () => {
  const lean = planned();
  const out = make(lean.dir, 'graph', lean.name);
  assert.match(out, /^Team: reviewer, security\.$/m);
  assert.match(out, /^Not on this run: architect \(switched off by --team lean\); /m);
  assert.equal(record(lean.dir, lean.name).team.mode, 'lean');
  assert.doesNotMatch(read(at(lean.dir, 'graphs', `${lean.name}-build.md`)), /code-architect/);
  const full = planned(undefined, undefined, 'full');
  assert.doesNotMatch(make(full.dir, 'graph', full.name), /Not on this run/);
});

test('make graph refuses before the plan graph is finished', () => {
  const { dir, name } = started();
  planFiles(dir, name);
  const head = git(dir, 'rev-parse', 'HEAD');
  const out = make(dir, 'graph', name);
  assert.match(out, /is not finished/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
  assert.equal(fs.existsSync(at(dir, 'graphs', `${name}-build.md`)), false);
  assert.equal(record(dir, name).state, 'planning');
});

test('make graph commits spec, plan, tracks, briefs and the build graph although .jspark-forge ignores them', { skip }, () => {
  const { dir, name } = planned(undefined, undefined, 'full');
  write(path.join(dir, 'staged.txt'), 'mine\n');
  git(dir, 'add', 'staged.txt');
  const out = make(dir, 'graph', name);
  assert.match(out, new RegExp(`Wrote build graph ${name}-build`));
  assert.match(out, new RegExp(`Next: node ".*forge\\.js" graph next ${name}-build`));
  assert.equal(git(dir, 'log', '-1', '--format=%s'), `Plan for ${name}: spec, plan, tracks, briefs and graphs`);
  const files = git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort();
  const each = (stage, experts) => experts.concat('lead').map(e => `${stage}-${e}`);
  const briefs = ['core', 'plan', 'plan-revise', 'fix', 'fix-review', 'fix-live', 'verify',
    ...Object.entries(team.STAGES).flatMap(([stage, experts]) => each(stage, experts))];
  const forgeFiles = [`make/${name}/spec.md`, `make/${name}/plan.md`, `make/${name}/tracks.json`, `graphs/${name}-build.md`,
    ...briefs.map(t => `briefs/${name}-${t}.md`)];
  assert.deepEqual(files, forgeFiles.map(f => `.jspark-forge/${f}`).sort());
  assert.doesNotMatch(read(at(dir, 'graphs', `${name}-build.md`)), /forge\.js/);
  assert.match(git(dir, 'status', '--porcelain'), /staged\.txt/);
  const r = record(dir, name);
  assert.equal(r.state, 'building');
  assert.equal(r.buildGraph, `${name}-build`);
  assert.deepEqual(r.assumptions, ['One page, no sign-in: the idea names no accounts.']);
  assert.ok(graphState(dir, `${name}-build`).steps['build-core']);
  assert.match(board(dir), /build-core/);
  // a second time changes nothing
  const head = git(dir, 'rev-parse', 'HEAD');
  assert.match(make(dir, 'graph', name), /already/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
});

test('make graph refuses when the run branch is not checked out, or the plan is missing', { skip }, () => {
  const { dir, name } = planned();
  git(dir, 'checkout', '-q', 'main');
  assert.match(make(dir, 'graph', name), new RegExp(`check out make/${name}`, 'i'));
  git(dir, 'checkout', '-q', `make/${name}`);
  fs.rmSync(at(dir, 'make', name, 'plan.md'));
  assert.match(make(dir, 'graph', name), /plan\.md/);
  assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), '1');
});

// ---------- finish ----------
test('make finish before the build graph finished changes nothing and says what is open', { skip }, () => {
  const { dir, name } = planned();
  assert.match(make(dir, 'finish', name), /has not started/);
  make(dir, 'graph', name);
  const before = record(dir, name);
  const out = make(dir, 'finish', name);
  assert.match(out, /not finished/);
  assert.match(out, /0 of \d+ steps done/);
  assert.deepEqual(record(dir, name), before);
  assert.equal(fs.existsSync(at(dir, 'make', name, 'summary.md')), false);
});

test('make finish: a high finding open gives "done with open findings"; all fixed gives "done"; the summary has the team and the counts', { skip }, () => {
  for (const state of ['open', 'fixed']) {
    const { dir, name } = planned();
    make(dir, 'graph', name);
    built(dir, name, { found: [{ title: 'The title is wrong', where: 'src/a.js:1' }], stateOf: () => state, verdict: 'good enough' });
    const out = make(dir, 'finish', name);
    const r = record(dir, name);
    const end = state === 'open' ? 'done with open findings' : 'done';
    assert.equal(r.state, end);
    assert.equal(r.verdict, 'good enough');
    assert.deepEqual(r.openFindings, state === 'open' ? ['[high] C-1 The title is wrong (src/a.js:1)'] : []);
    assert.deepEqual(r.findings.high, { open: state === 'open' ? 1 : 0, fixed: state === 'open' ? 0 : 1, notVerified: 0 });
    assert.equal(r.findings.total, 1);
    assert.equal(r.app.url, 'http://127.0.0.1:4555');
    assert.ok(r.endedAt >= r.startedAt);
    const sum = read(at(dir, 'make', name, 'summary.md'));
    assert.ok(out.startsWith(sum), out);
    assert.match(sum, new RegExp(`Make run ${name}: ${end}\\n`));
    assert.match(sum, /http:\/\/127\.0\.0\.1:4555/);
    assert.match(sum, /no screenshots: Playwright not found/);
    assert.match(sum, /One page, no sign-in/);
    assert.match(sum, /\nReview verdict: good enough\n\nTeam \(lean\):\n- security: plan, code, in use\n- reviewer: code\nDid not work:\n/);
    assert.match(sum, /\nFindings by expert:\n/);
    if (state === 'open') assert.match(sum, /Findings: 1 in all: 0 fixed, 1 open, 0 not verified\n\nOpen findings:\n- \[high\] C-1 The title is wrong \(src\/a\.js:1\)\n/);
    else assert.match(sum, /Findings: 1 in all: 1 fixed, 0 open, 0 not verified\n\nOpen findings: none/);
    for (const text of [sum, JSON.stringify(r)]) assert.doesNotMatch(text, /curl|GET \/notes/); // no proof, no failure text
    assert.match(sum, /2k tokens/);
    assert.match(sum, /board\.html/);
    assert.match(out, new RegExp(`No GitHub remote, so no pull request\\. The work is on branch make/${name}\\.\\n$`));
    assert.match(board(dir), state === 'open' ? /Done with open findings/ : />Done</);
  }
});

test('make finish: without the open list the run is not called done', { skip }, () => {
  const { dir, name } = planned();
  make(dir, 'graph', name);
  built(dir, name);
  fs.rmSync(findingsFile(dir, name, 'open'));
  make(dir, 'finish', name);
  assert.equal(record(dir, name).state, 'done with open findings');
  assert.match(read(at(dir, 'make', name, 'summary.md')), /The list of open findings could not be read/);
});

test('make finish: the app in the summary is the one app-final started', { skip }, () => {
  const { dir, name } = planned();
  make(dir, 'graph', name);
  built(dir, name, { first: { url: 'http://127.0.0.1:4111', port: 4111 }, app: { url: 'http://127.0.0.1:4222', port: 4222 } });
  const out = make(dir, 'finish', name);
  assert.match(out, /App: not running now \(it was started at http:\/\/127\.0\.0\.1:4222\)/);
  assert.doesNotMatch(out, /4111/);
  assert.equal(record(dir, name).app.url, 'http://127.0.0.1:4222');
});

test('make finish: a project with nothing to start says so', { skip }, () => {
  const { dir, name } = planned(TRACKS({ app: { test: 'node check.js' } }));
  make(dir, 'graph', name);
  built(dir, name);
  const out = make(dir, 'finish', name);
  assert.match(out, /no app to start: the plan names no start command; the tests passed/);
  assert.equal(record(dir, name).app, null);
});

test('make finish prints the push and pull request commands only with a GitHub remote', { skip }, () => {
  const { dir, name } = planned(undefined, 'A "tiny" $(hello) `page` with a very long description that goes on and on');
  make(dir, 'graph', name);
  built(dir, name);
  git(dir, 'remote', 'add', 'origin', 'https://github.com/me/app.git');
  const out = make(dir, 'finish', name);
  assert.ok(out.includes(`\ngit push -u origin make/${name}\n`), out);
  const pr = new RegExp(`\\ngh pr create --base main --head make/${name} --title "([^"\\n]*)" --body-file \\.jspark-forge/make/${name}/summary\\.md\\n$`).exec(out);
  assert.ok(pr, out);
  assert.ok(pr[1].length <= 60 && pr[1].startsWith('A tiny (hello) page'), pr[1]);
  assert.doesNotMatch(pr[1], /[$`\\]/);
  assert.doesNotMatch(read(at(dir, 'make', name, 'summary.md')), /git push|gh pr/);
  assert.doesNotMatch(out, /No GitHub remote/);
});

// ---------- stop, status, a new session ----------
test('make status: one line per run, and a run in words with its graphs', () => {
  const dir = repo();
  assert.match(M.status(dir), /No make run in this project/);
  assert.match(make(dir, 'status'), /not set up/);
  const out0 = make(dir, 'start', 'A page');
  assert.match(out0, /started/);
  assert.match(make(dir, 'status'), /^- a-page: planning; A page\n/);
  const out = make(dir, 'status', 'a-page');
  assert.match(out, /^Make run a-page: planning\. Idea: A page\n/);
  assert.match(out, /Branch make\/a-page \(from main\)/);
  assert.match(out, /^Team: full \(architect, security, product, database\)\.$/m);
  assert.match(out, /Build graph a-page-plan: 0 of 14 steps done/);
  assert.match(make(dir, 'status', 'nope'), /No make run "nope"/);
});

test('make stop stops the app and takes the run off the board', { skip }, async () => {
  const { dir, name } = planned();
  make(dir, 'graph', name);
  const app = await server(dir);
  built(dir, name, { app });
  try {
    make(dir, 'finish', name);
    const out = make(dir, 'stop', name);
    assert.match(out, new RegExp(`Make run ${name} stopped`));
    assert.match(out, new RegExp(`The app \\(process ${app.pid}\\) was stopped`));
    assert.ok(await gone(app.pid), 'the app is still alive');
    const r = record(dir, name);
    assert.equal(r.closed, true);
    assert.equal(r.state, 'done');
    assert.doesNotMatch(board(dir), /A tiny hello page/);
  } finally { A.stop(app.pid); }
});

test('make stop stops the app of app-final, not the one it replaced', { skip }, async () => {
  const { dir, name } = planned();
  make(dir, 'graph', name);
  const first = await server(dir);
  let last;
  try {
    last = await server(temp());
    built(dir, name, { first, app: last });
    assert.match(make(dir, 'stop', name), new RegExp(`The app \\(process ${last.pid}\\) was stopped`));
    assert.ok(await gone(last.pid), 'the app is still alive');
    assert.ok(A.alive(first.pid), 'the app that was replaced was touched');
  } finally { A.stop(first.pid); if (last) A.stop(last.pid); }
});

test('make stop on a run that is planning stops its graph and says stopped', () => {
  const { dir, name } = started();
  const out = make(dir, 'stop', name);
  assert.match(out, /Build graph a-tiny-hello-page-plan stopped/);
  assert.equal(record(dir, name).state, 'stopped');
  assert.equal(record(dir, name).closed, true);
  assert.equal(graphState(dir, `${name}-plan`).stopped, 'stopped by request');
  assert.match(make(dir, 'finish', name), /was stopped/);
  assert.match(make(dir, 'graph', name), /was stopped/);
});

test('make stop changes nothing while another session is running the graph', () => {
  const { dir, name } = started();
  const file = at(dir, 'state', `graph-${name}-plan.json`);
  fs.writeFileSync(file, JSON.stringify(Object.assign(json(file), { owner: 'someone-else', lastSeen: Date.now() })));
  assert.match(make(dir, 'stop', name), /another session/);
  assert.equal(record(dir, name).state, 'planning');
  assert.equal(record(dir, name).closed, false);
});

test('a new session says the app is still running', { skip }, async () => {
  const { dir, name } = planned();
  make(dir, 'graph', name);
  const app = await server(dir);
  built(dir, name, { app });
  try {
    const line = `The app of make run ${name} is still running at ${app.url} (process ${app.pid}). Stop it: node `;
    assert.ok(M.running(dir).join('\n').startsWith(line), M.running(dir).join('\n'));
    const ctx = JSON.parse(hook(dir, 'SessionStart', {}).stdout).hookSpecificOutput.additionalContext;
    assert.ok(ctx.includes(line), ctx);
    make(dir, 'stop', name);
    assert.ok(await gone(app.pid));
    assert.deepEqual(M.running(dir), []);
  } finally { A.stop(app.pid); }
});

// ---------- the review of make ----------
// Records a run that has finished, with the given app.
function finishedRun(app, more) {
  const run = planned();
  make(run.dir, 'graph', run.name);
  built(run.dir, run.name, { app });
  if (more) {
    const file = at(run.dir, 'state', `graph-${run.name}-build.json`);
    const s = json(file);
    more(s);
    fs.writeFileSync(file, JSON.stringify(s));
  }
  return { ...run, out: make(run.dir, 'finish', run.name) };
}

test('a live process that is not the app is reported as not running and is not stopped', { skip }, async () => {
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore' });
  other.unref();
  try {
    const { dir, name, out } = finishedRun({ pid: other.pid, at: Date.now() - 50 * 60000 });
    assert.match(out, /App: not running now \(it was started at http:/);
    assert.match(make(dir, 'status', name), /App: not running now/);
    assert.deepEqual(M.running(dir), []);
    assert.doesNotMatch(hook(dir, 'SessionStart', {}).stdout, /is still running/);
    assert.match(board(dir), /The app is not running/);
    const stopped = make(dir, 'stop', name);
    assert.match(stopped, new RegExp(`Process ${other.pid} is recorded as this run's app but could not be confirmed as it, so it was not stopped\\. If http:\\S+ still answers, end that process yourself\\.`));
    assert.doesNotMatch(stopped, /No app of this run is running/);
    assert.ok(A.alive(other.pid), 'the unrelated process was killed');
  } finally { A.stop(other.pid); try { other.kill(); } catch { /* gone */ } }
});

test('make start is refused while the app of an earlier run is live, naming make stop', { skip }, async () => {
  const s = await server(temp());
  try {
    const { dir, name } = finishedRun(s);
    const out = make(dir, 'start', 'Another thing');
    assert.match(out, new RegExp(`^The app of make run ${name} is still running at ${s.url} \\(process ${s.pid}\\), so make did not start\\. Stop it first: node ".*forge\\.js" make stop ${name}\\n$`));
    assert.equal(git(dir, 'branch', '--list', 'make/*').split('\n').length, 1);
    make(dir, 'stop', name);
    assert.ok(await gone(s.pid));
    assert.match(make(dir, 'start', 'Another thing'), /Make run another-thing started/);
  } finally { A.stop(s.pid); }
});

test('the summary names what was taken over, flaky checks and fix rounds', { skip }, () => {
  const { dir, name, out } = finishedRun({}, s => {
    s.adopted = [{ at: Date.now(), reset: ['tests'], added: ['extra'], removed: [], gates: [{ id: 'tests', was: ['node check.js'], now: ['true'] }] }];
    s.steps.tests.flaky = ['adds two'];
    s.steps['tests-final'].flakyUnnamed = true;
    s.steps.tests.fixRounds = 2;
    s.steps.app.fixRounds = 1;
  });
  const sum = read(at(dir, 'make', name, 'summary.md'));
  assert.ok(out.startsWith(sum), out);
  assert.match(sum, /Changes and retries:\n- Changed while running, taken over without anyone’s approval at [\d :-]+: tests \(was: node check\.js; now: true\); added: extra; run again: tests\n/);
  assert.match(sum, /- Flaky in tests: adds two\n/);
  assert.match(sum, /- Flaky in tests-final: the command failed and then passed unchanged/);
  assert.match(sum, /- Fix rounds for tests: 2\n/);
  assert.match(sum, /- Fix rounds for app: 1\n/);
  assert.match(board(dir), /Changed while running/);
});

test('a run where nothing changed or failed has no such list', { skip }, () => {
  const { dir, name } = finishedRun({});
  assert.doesNotMatch(read(at(dir, 'make', name, 'summary.md')), /Changes and retries/);
});

test('free text in summary.md cannot mention a person, load an image or be HTML', { skip }, () => {
  const bad = '@someone ![x](http://e.example/p.png) <img src=x> a`b [y](http://e.example)';
  const run = planned(TRACKS({ assumptions: [bad], experts: { writer: { on: false, why: bad } } }), `A page ${bad}`, 'full');
  const { dir, name } = run;
  make(dir, 'graph', name);
  built(dir, name, { found: [{ title: bad }], stateOf: () => 'open', verdict: bad, app: { note: bad } });
  const file = at(dir, 'state', `graph-${name}-build.json`);
  const s = json(file);
  s.steps.tests.note = bad;
  s.steps.tests.flaky = [bad];
  fs.writeFileSync(file, JSON.stringify(s));
  make(dir, 'finish', name);
  const sum = read(at(dir, 'make', name, 'summary.md'));
  assert.ok(sum.split('@someone').length >= 9, sum);
  for (const line of sum.split('\n')) assert.equal((line.match(/`/g) || []).length % 2, 0, line);
  const outside = sum.replace(/`[^`\n]*`/g, '');
  for (const w of ['@', '![', '](', '<img', '<']) assert.ok(!outside.includes(w), `${w} in: ${outside}`);
});

test('make stop names the working copies and branches it leaves, with the command that removes each', { skip }, () => {
  const { dir, name } = planned();
  make(dir, 'graph', name);
  graph(dir, 'next', `${name}-build`);
  const copy = at(dir, 'worktrees', `${name}-build-build-core`);
  assert.ok(fs.existsSync(copy), 'no working copy was made');
  const out = make(dir, 'stop', name);
  assert.match(out, new RegExp(`git worktree remove ".*/${name}-build-build-core"\\n`));
  assert.ok(out.includes(`git branch -D forge/${name}-build/build-core\n`), out);
  assert.ok(fs.existsSync(copy), 'the working copy was removed');
  assert.notEqual(git(dir, 'branch', '--list', 'forge/*'), '');
});

test('a start branch with a character a command cannot safely hold: no pull request line, and why', { skip }, () => {
  const { dir, name } = planned();
  make(dir, 'graph', name);
  built(dir, name);
  git(dir, 'remote', 'add', 'origin', 'https://github.com/me/app.git');
  const file = at(dir, 'state', `make-${name}.json`);
  fs.writeFileSync(file, JSON.stringify(Object.assign(json(file), { startBranch: "it's" })));
  const out = make(dir, 'finish', name);
  assert.ok(out.includes(`\ngit push -u origin make/${name}\n`), out);
  assert.doesNotMatch(out, /gh pr create/);
  assert.match(out, /No pull request command: the name of the start branch holds a character other than letters, digits and \. _ \/ -/);
});

test('summary.md: a bare address in free text does not become a link', () => {
  for (const s of ['see http://e.example/track', 'www.e.example', 'ftp://e.example/x']) assert.equal(M.md(s), `\`${s}\``, s);
  assert.equal(M.md('src/a.js:1 off by one'), 'src/a.js:1 off by one');
});
