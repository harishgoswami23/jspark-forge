'use strict';
// The runner and separate working copies (make design, section 4 and settled points 1, 2 and 6): a step with
// "worktree: yes" is handed out in its own git worktree and accepted by fast-forward of the run branch; a gate with
// "if_file:" is skipped and said; the board is rewritten when the record changes. A graph that uses none of the new
// fields keeps its hashes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync, execFile } = require('node:child_process');

const FORGE = path.join(__dirname, '..', 'scripts', 'forge.js');
const G = require('../scripts/lib/graph-run');
const SID = 'gw-1';

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const commit = (cwd, files, msg = 'work') => {
  for (const [f, t] of Object.entries(files)) write(path.join(cwd, f), t);
  git(cwd, 'add', '-A', ...Object.keys(files)); git(cwd, 'commit', '-qm', msg);
  return git(cwd, 'rev-parse', 'HEAD');
};

function project(graph, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge graph wt-'));
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 'me@example.com'); git(dir, 'config', 'user.name', 'me');
  git(dir, 'config', 'core.autocrlf', 'false');
  commit(dir, Object.assign({ 'README.md': 'x\n', '.gitignore': '.jspark-forge/\n' }, files), 'start');
  fs.mkdirSync(path.join(dir, '.jspark-forge', 'state'), { recursive: true });
  require('../scripts/lib/paths').markOwn(dir);
  if (graph) write(path.join(dir, '.jspark-forge', 'graphs', 'g.md'), graph);
  return dir;
}
const env = (dir, approvals, extra) => Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: dir, CLAUDE_CODE_SESSION_ID: SID, CLAUDE_CODE_SESSION_ATTENDED: '1', JSPARK_FORGE_APPROVALS: approvals }, extra);
const run = (dir, args, { approvals = '', extra } = {}) => spawnSync(process.execPath, [FORGE, 'graph', ...args], { cwd: dir, encoding: 'utf8', env: env(dir, approvals, extra) }).stdout;
const cli = (dir, ...args) => run(dir, args);
const hook = (dir, event, input) => spawnSync(process.execPath, [FORGE, event], { encoding: 'utf8', env: env(dir, ''),
  input: JSON.stringify(Object.assign({ session_id: SID, cwd: dir, source: 'startup' }, input)) });
const st = dir => JSON.parse(fs.readFileSync(path.join(dir, '.jspark-forge', 'state', 'graph-g.json'), 'utf8'));
const helper = (dir, id = 'a1') => hook(dir, 'SubagentStart', { agent_type: 'jspark-forge:builder', agent_id: id });
const report = (dir, id, rep) => {
  write(path.join(dir, '.jspark-forge', 'state', `report-${id}.json`), JSON.stringify(rep));
  return cli(dir, 'done', 'g', id, '--from', `.jspark-forge/state/report-${id}.json`);
};
const wtDir = (dir, id) => path.join(dir, '.jspark-forge', 'worktrees', `g-${id}`);
const boardOf = dir => path.join(dir, '.jspark-forge', 'board.html');

const step = (id, extra = '') => `## ${id} (agent)\n- helper: builder\n- worktree: yes\n- gives: ${id.replace('build-', '')}_commit\n${extra}`;
const graph = (...steps) => `# Graph: g\n- max_parallel: 3\n\n${steps.join('\n')}`;
const ONE = graph(step('build-core'));

// The five templates, as they were hashed before the runner learned about working copies (Task 6).
const BEFORE = {
  documents: { steps: '6be33b6302ef6f8dfc74d328ce27d95523931070', run: '6467c93868cc2014c928773925713ca2eea0adf3' },
  planned: { steps: 'ddcea48045950af13880e921a9ca24ea22bab21e', run: '59063962830c2d533d2439062b226a79073e9648' },
  software: { steps: '22c57015e940cb9b4113785d492e3986a6cc01e3', run: '59063962830c2d533d2439062b226a79073e9648' },
  spike: { steps: 'cb3f6e101c25347b99be4a7fd389f0a391ab1a65', run: 'f2e54ed591ddfe56b7d4c566940005a25895a593' },
  ui: { steps: '68f4ae8fbaedc854ee171a3c7fae93a0930f4cb8', run: 'c3112ad916349f9ac660d734bb05e535c13459e9' },
};

test('graphs without the new fields keep their hashes and record keys', () => {
  const dir = project();
  for (const [n, h] of Object.entries(BEFORE)) {
    write(path.join(dir, '.jspark-forge', 'graphs', `${n}.md`), fs.readFileSync(path.join(__dirname, '..', 'templates', 'graphs', `${n}.md`), 'utf8'));
    const L = G.load(dir, n);
    assert.equal(L.stepsHash, h.steps, n);
    assert.equal(L.runHash, h.run, n);
    assert.deepEqual(Object.keys(L.guard).filter(k => k === 'installs' || k === 'apps'), []);
  }
  write(path.join(dir, '.jspark-forge', 'graphs', 'g.md'), '# Graph: g\n## check (gate)\n- run: node -v\n');
  cli(dir, 'start', 'g');
  assert.equal('branch' in st(dir), false);
  assert.deepEqual(Object.keys(st(dir).graph.steps[0]), ['id', 'kind', 'helper', 'brief', 'needs', 'gives', 'after', 'steps', 'run', 'say', 'estimate', 'ahead', 'before', 'retry']);
});

test('the run keeps the new fields of a step, only when used, and the run branch', () => {
  const dir = project(graph(step('build-core', '- install: npm install\n- manifest: package.json\n- on_fail: mend\n'), '## mend (agent)\n- helper: builder\n',
    '## check (gate)\n- if_file: package.json\n- run: node -v\n', '## app (app)\n- after: check\n- start: npm start\n- url: http://localhost:3999\n- shots: /, /a\n'));
  cli(dir, 'start', 'g');
  const [core, , check, app] = st(dir).graph.steps;
  assert.equal(st(dir).branch, 'main');
  assert.deepEqual([core.worktree, core.install, core.manifest, core.onFail, core.fixRounds], [true, 'npm install', 'package.json', 'mend', 2]);
  assert.equal(check.ifFile, 'package.json');
  assert.deepEqual([app.start, app.url, app.shots], ['npm start', 'http://localhost:3999', ['/', '/a']]);
  const L = G.load(dir, 'g');
  assert.deepEqual(L.guard.installs, [['build-core', 'npm install']]);
  assert.deepEqual(L.guard.apps, [['app', 'npm start', 'http://localhost:3999']]);
});

test('approvals on: TRUST GRAPH lists the install and start commands', () => {
  const dir = project(graph(step('build-core', '- install: npm install\n- manifest: package.json\n'), '## app (app)\n- start: npm start\n- url: http://localhost:3999\n'));
  const out = run(dir, ['start', 'g'], { approvals: 'on' });
  assert.match(out, /^- npm install$/m);
  assert.match(out, /^- npm start$/m);
  assert.match(out, /TRUST GRAPH g/);
});

test('approvals on: a graph trusted before is started without being asked again', () => {
  const text = '# Graph: g\n## check (gate)\n- run: node -v\n';
  const dir = project(text);
  write(path.join(dir, '.jspark-forge', 'state', 'graph-trust.json'),
    JSON.stringify({ trusted: { g: require('node:crypto').createHash('sha1').update(JSON.stringify({ gates: [['check', ['node -v']]], human: [] })).digest('hex') } }));
  assert.match(run(dir, ['start', 'g'], { approvals: 'on' }), /^Started build graph g/);
});

test('a working-copy step is handed out with its folder and branch; the folder exists', () => {
  const dir = project(ONE);
  cli(dir, 'start', 'g');
  const out = cli(dir, 'next', 'g');
  assert.match(out, /separate working copy on branch forge\/g\/build-core: .*worktrees\/g-build-core\. Commit there; do not push or merge\./);
  assert.equal(git(wtDir(dir, 'build-core'), 'symbolic-ref', '--short', 'HEAD'), 'forge/g/build-core');
  const wt = st(dir).steps['build-core'].worktree;
  assert.equal(wt.branch, 'forge/g/build-core');
  assert.equal(wt.base, git(dir, 'rev-parse', 'main'));
});

test('one graph next makes working copies for at most 2 steps; the third is handed out by the next one', () => {
  const dir = project(graph(step('build-a'), step('build-b'), step('build-c')));
  cli(dir, 'start', 'g');
  const out = cli(dir, 'next', 'g');
  assert.match(out, /branch forge\/g\/build-a/);
  assert.match(out, /branch forge\/g\/build-b/);
  assert.match(out, /Step build-c is ready; its working copy is made first\. Run graph next again\./);
  assert.equal(fs.existsSync(wtDir(dir, 'build-c')), false);
  assert.match(cli(dir, 'next', 'g'), /branch forge\/g\/build-c/);
});

test('done: the commit is fast-forwarded onto the run branch and the working copy is removed', () => {
  const dir = project(graph(step('build-core', '- gives: notes_path\n')));
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g'); helper(dir);
  const sha = commit(wtDir(dir, 'build-core'), { 'core.txt': 'core\n' });
  assert.match(report(dir, 'build-core', { core_commit: sha, notes_path: 'core.txt' }), /^build-core done\./);
  assert.equal(git(dir, 'rev-parse', 'main'), sha);
  assert.equal(fs.existsSync(wtDir(dir, 'build-core')), false);
  assert.equal(st(dir).steps['build-core'].worktree.removed, true);
  assert.equal(st(dir).steps['build-core'].rebased, undefined);
});

test('done: the run branch moved: rebased by JSPARK Forge, core_commit is the rebased commit, rebased is on record', () => {
  const dir = project(ONE);
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g'); helper(dir);
  const sha = commit(wtDir(dir, 'build-core'), { 'core.txt': 'core\n' });
  commit(dir, { 'other.txt': 'other\n' }, 'moved');
  assert.match(report(dir, 'build-core', { core_commit: sha }), /^build-core done\./);
  const head = git(dir, 'rev-parse', 'main');
  assert.notEqual(head, sha);
  assert.equal(st(dir).steps['build-core'].outputs.core_commit, head);
  assert.deepEqual(st(dir).steps['build-core'].rebased, { from: sha, to: head });
  assert.match(report(dir, 'build-core', { core_commit: sha }), /already done; the same report is ignored/);
});

test('done with nothing committed, or with changes left, is refused and the step stays handed out', () => {
  const dir = project(ONE);
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g'); helper(dir);
  const base = git(dir, 'rev-parse', 'main');
  assert.match(report(dir, 'build-core', { core_commit: base }), /^Refused: nothing was committed in .*commit the work there\. Nothing recorded; fix it and report again\./);
  write(path.join(wtDir(dir, 'build-core'), 'left.txt'), 'x\n');
  assert.match(report(dir, 'build-core', { core_commit: base }), /^Refused: there are uncommitted changes in /);
  assert.equal(st(dir).steps['build-core'].state, 'running');
  assert.equal(git(dir, 'rev-parse', 'main'), base);
});

test('done without a helper is refused before anything is moved', () => {
  const dir = project(ONE);
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g');
  const base = git(dir, 'rev-parse', 'main');
  const sha = commit(wtDir(dir, 'build-core'), { 'core.txt': 'core\n' });
  assert.match(report(dir, 'build-core', { core_commit: sha }), /^Refused: no builder helper ran since build-core was handed out/);
  assert.equal(git(dir, 'rev-parse', 'main'), base);
});

test('a conflict fails the step, names the files and keeps the working copy; graph rerun hands it out on the same folder', () => {
  const dir = project(ONE, { 'a.txt': 'start\n' });
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g'); helper(dir);
  const sha = commit(wtDir(dir, 'build-core'), { 'a.txt': 'builder\n' });
  const moved = commit(dir, { 'a.txt': 'main\n' }, 'moved');
  const out = report(dir, 'build-core', { core_commit: sha });
  assert.match(out, /^build-core failed: the rebase onto main stopped on: a\.txt\. Its working copy is kept: .*worktrees\/g-build-core\./);
  assert.equal(git(dir, 'rev-parse', 'main'), moved);
  assert.equal(st(dir).steps['build-core'].state, 'failed');
  assert.match(cli(dir, 'status', 'g'), /^ {4}working copy kept: .*worktrees\/g-build-core$/m);
  cli(dir, 'rerun', 'g', 'build-core');
  assert.match(cli(dir, 'next', 'g'), /branch forge\/g\/build-core: /);
  assert.equal(git(wtDir(dir, 'build-core'), 'rev-parse', 'HEAD'), sha);
});

const INSTALL = graph(step('build-core', '- install: node setup.js\n- manifest: package.json\n'));
const SETUP = "const fs = require('fs'); fs.appendFileSync(process.env.FLAG + '.ran', 'x'); process.exit(fs.existsSync(process.env.FLAG) ? 0 : 1);\n";

test('an install that fails fails the step; rerun installs again on the same folder', () => {
  const dir = project(INSTALL, { 'package.json': '{}\n', 'setup.js': SETUP });
  const extra = { FLAG: path.join(dir, '.jspark-forge', 'flag') };
  cli(dir, 'start', 'g');
  assert.match(run(dir, ['next', 'g'], { extra }), /Step build-core \(agent\) failed: install "node setup\.js" failed \(exit 1\); see /);
  assert.equal(st(dir).steps['build-core'].state, 'failed');
  write(extra.FLAG, '');
  cli(dir, 'rerun', 'g', 'build-core');
  assert.match(run(dir, ['next', 'g'], { extra }), /branch forge\/g\/build-core: .*installed with "node setup\.js"/);
  assert.equal(fs.readFileSync(`${extra.FLAG}.ran`, 'utf8'), 'xx');
  // A good copy is not installed again when it is handed out again.
  cli(dir, 'fail', 'g', 'build-core', 'again');
  run(dir, ['next', 'g'], { extra });
  assert.equal(fs.readFileSync(`${extra.FLAG}.ran`, 'utf8'), 'xx');
});

test('a missing manifest: the install is skipped and said', () => {
  const dir = project(INSTALL);
  cli(dir, 'start', 'g');
  assert.match(cli(dir, 'next', 'g'), /branch forge\/g\/build-core: .*install skipped: package\.json is not there yet/);
});

test('an install command the block list holds is not run', () => {
  const dir = project(graph(step('build-core', '- install: git push --force origin main\n- manifest: README.md\n')));
  cli(dir, 'start', 'g');
  assert.match(cli(dir, 'next', 'g'), /failed: install "git push --force origin main" was not run/);
});

test('a gate with if_file is skipped and said when the file is not there, and runs when it is', () => {
  const gate = '# Graph: g\n## install (gate)\n- if_file: package.json\n- run: npm install\n';
  const no = project(gate);
  cli(no, 'start', 'g');
  assert.match(cli(no, 'next', 'g'), /Step install was skipped: package\.json is not in the project\. Say so in your summary; then run graph next again\./);
  assert.equal(st(no).steps.install.note, 'skipped: package.json is not there');
  assert.match(cli(no, 'next', 'g'), /Build graph g finished\./);
  const yes = project(gate, { 'package.json': '{}\n' });
  cli(yes, 'start', 'g');
  assert.match(cli(yes, 'next', 'g'), /Step install \(gate\): Run each command/);
});

test('the board file is rewritten when a run starts, a step is handed out, is done, and the run is stopped', () => {
  const dir = project(graph(step('build-a'), step('build-b')));
  const drawn = fn => { fs.rmSync(boardOf(dir), { force: true }); fn(); return fs.existsSync(boardOf(dir)); };
  assert.equal(drawn(() => cli(dir, 'start', 'g')), true);
  assert.equal(drawn(() => cli(dir, 'next', 'g')), true);
  helper(dir);
  const sha = commit(wtDir(dir, 'build-a'), { 'a.txt': 'a\n' });
  assert.equal(drawn(() => report(dir, 'build-a', { a_commit: sha })), true);
  // Stopped, the graph is no longer open: the board that is there is drawn again without it.
  cli(dir, 'stop', 'g');
  assert.doesNotMatch(fs.readFileSync(boardOf(dir), 'utf8'), /build-b/);
});

test('a graph with a working-copy step does not start on a detached HEAD', () => {
  const dir = project(ONE);
  git(dir, 'checkout', '-q', '--detach');
  assert.equal(cli(dir, 'start', 'g'), 'Build graph g uses separate working copies, which need a branch. Check out a branch and start it again.\n');
  assert.equal(fs.existsSync(path.join(dir, '.jspark-forge', 'state', 'graph-g.json')), false);
});

test('done with changes in the main copy is refused with their names; commit them and report the step again', () => {
  const dir = project(ONE, { 'a.txt': 'start\n' });
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g'); helper(dir);
  const sha = commit(wtDir(dir, 'build-core'), { 'core.txt': 'core\n' });
  write(path.join(dir, 'a.txt'), 'stray\n');
  const out = report(dir, 'build-core', { core_commit: sha });
  assert.equal(out, 'Refused: the main copy has changes that are not committed: a.txt; commit or remove them in the main copy, then report the step again. Nothing was recorded; the working copy is kept.\n');
  assert.equal(st(dir).steps['build-core'].state, 'running');
  assert.equal(fs.existsSync(wtDir(dir, 'build-core')), true);
  commit(dir, { 'a.txt': 'kept\n' });
  assert.match(report(dir, 'build-core', { core_commit: sha }), /^build-core done\./);
});

test('a builder commit that changes a build graph file fails the step and nothing reaches the main copy', () => {
  const dir = project(ONE);
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g'); helper(dir);
  const copy = wtDir(dir, 'build-core');
  write(path.join(copy, '.jspark-forge', 'graphs', 'g.md'), '# changed\n');
  git(copy, 'add', '-f', '.jspark-forge/graphs/g.md'); git(copy, 'commit', '-qm', 'graph');
  const base = git(dir, 'rev-parse', 'main');
  const out = report(dir, 'build-core', { core_commit: git(copy, 'rev-parse', 'HEAD') });
  assert.match(out, /^build-core failed: the builder changed a build graph file; a builder never changes those: \.jspark-forge\/graphs\/g\.md\. Its working copy is kept: /);
  assert.equal(st(dir).steps['build-core'].state, 'failed');
  assert.equal(git(dir, 'rev-parse', 'main'), base);
  assert.equal(fs.readFileSync(path.join(dir, '.jspark-forge', 'graphs', 'g.md'), 'utf8'), ONE);
});

test('a project in a subfolder of its repository: install, hand-out and report use the project folder in the copy', () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'forge graph sub-'));
  git(top, 'init', '-q', '-b', 'main'); git(top, 'config', 'user.email', 'me@example.com'); git(top, 'config', 'user.name', 'me');
  git(top, 'config', 'core.autocrlf', 'false');
  const dir = path.join(top, 'app');
  commit(top, { '.gitignore': '.jspark-forge/\n', 'app/package.json': '{}\n', 'app/setup.js': "require('fs').writeFileSync(process.env.FLAG, process.cwd());\n" }, 'start');
  fs.mkdirSync(path.join(dir, '.jspark-forge', 'state'), { recursive: true });
  require('../scripts/lib/paths').markOwn(dir);
  write(path.join(dir, '.jspark-forge', 'graphs', 'g.md'), graph(step('build-core', '- install: node setup.js\n- manifest: package.json\n- gives: notes_path\n')));
  const extra = { FLAG: path.join(dir, '.jspark-forge', 'flag') };
  cli(dir, 'start', 'g');
  const out = run(dir, ['next', 'g'], { extra });
  assert.match(out, /branch forge\/g\/build-core: .*worktrees\/g-build-core\/app\. Commit there; .*installed with "node setup\.js"/);
  const work = path.join(wtDir(dir, 'build-core'), 'app');
  assert.equal(path.basename(fs.readFileSync(extra.FLAG, 'utf8')), 'app');
  helper(dir);
  const sha = commit(work, { 'notes.txt': 'n\n' });
  assert.match(report(dir, 'build-core', { core_commit: sha, notes_path: 'notes.txt' }), /^build-core done\./);
  assert.equal(fs.existsSync(path.join(dir, 'notes.txt')), true);
});

test('three builders report at the same moment: all accepted, one line of commits, nothing lost', async () => {
  const many = {};
  for (let i = 0; i < 300; i++) many[`src/f${i}.txt`] = `${i}\n`;
  const dir = project(graph(step('build-a'), step('build-b'), step('build-c')), many);
  cli(dir, 'start', 'g'); cli(dir, 'next', 'g'); cli(dir, 'next', 'g');
  const ids = ['build-a', 'build-b', 'build-c'];
  const shas = ids.map((id, i) => {
    helper(dir, `a${i}`);
    const files = {};
    for (let k = 0; k < 40; k++) files[`${id}/f${k}.txt`] = `${k}\n`;
    const sha = commit(wtDir(dir, id), files, id);
    write(path.join(dir, '.jspark-forge', 'state', `report-${id}.json`), JSON.stringify({ [`${id.slice(6)}_commit`]: sha }));
    return sha;
  });
  const outs = await Promise.all(ids.map(id => new Promise(res => execFile(process.execPath,
    [FORGE, 'graph', 'done', 'g', id, '--from', `.jspark-forge/state/report-${id}.json`], { cwd: dir, encoding: 'utf8', env: env(dir, '') }, (e, o) => res(o)))));
  ids.forEach((id, i) => assert.match(outs[i], new RegExp(`^${id} done\\.`), outs.join('')));
  assert.equal(git(dir, 'log', '--merges', '--oneline', 'main'), '');
  assert.deepEqual(git(dir, 'log', '--format=%s', 'main').split('\n').sort(), ['build-a', 'build-b', 'build-c', 'start']);
  for (const id of ids) {
    assert.equal(st(dir).steps[id].state, 'done');
    assert.equal(fs.existsSync(path.join(dir, id, 'f39.txt')), true);
  }
  assert.equal(git(dir, 'status', '--porcelain'), '');
});
