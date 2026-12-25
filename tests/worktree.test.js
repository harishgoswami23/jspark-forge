'use strict';
// Make, task 3: separate working copies, accepted by fast-forward only. Real temporary git repositories.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const W = require('../scripts/lib/worktree');
const { gateShell } = require('../scripts/lib/graph-run');

const made = [];
test.after(() => { for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* best effort */ } } });

const git = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const head = (dir, ref = 'HEAD') => git(dir, 'rev-parse', ref);
const write = (dir, file, text) => fs.writeFileSync(path.join(dir, file), text);
const commit = (dir, file, text) => { write(dir, file, text); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', `write ${file}`); return head(dir); };

// A repository whose folder name has a space, on the run branch make/x.
function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-wt-'));
  made.push(root);
  const dir = path.join(root, 'my app');
  fs.mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'me@example.com'); git(dir, 'config', 'user.name', 'me');
  git(dir, 'config', 'core.autocrlf', 'false');
  commit(dir, 'README.md', 'x\n');
  git(dir, 'checkout', '-q', '-b', 'make/x');
  return dir;
}
function copy(dir, step = 'build-core') {
  const r = W.create(dir, 'g', step, 'make/x');
  assert.equal(r.ok, true, r.reason);
  return r;
}
const excludes = dir => fs.readFileSync(path.join(dir, '.git', 'info', 'exclude'), 'utf8').split(/\r?\n/).filter(l => l === '.jspark-forge/worktrees/').length;

test('runBranchOf: the branch of the main copy, empty when HEAD is detached or there is no repository', () => {
  const dir = repo();
  assert.equal(W.runBranchOf(dir), 'make/x');
  git(dir, 'checkout', '-q', '--detach');
  assert.equal(W.runBranchOf(dir), '');
  assert.equal(W.runBranchOf(path.join(dir, 'no such folder')), '');
});

test('create makes .jspark-forge/worktrees/g-build-core on forge/g/build-core and excludes the folder once', () => {
  const dir = repo();
  const r = copy(dir);
  assert.equal(r.path, path.join(dir, '.jspark-forge', 'worktrees', 'g-build-core'));
  assert.equal(r.branch, 'forge/g/build-core');
  assert.equal(r.base, head(dir));
  assert.equal(r.reused, false);
  assert.equal(git(r.path, 'symbolic-ref', '--short', 'HEAD'), 'forge/g/build-core');
  assert.ok(fs.existsSync(path.join(r.path, 'README.md')));
  copy(dir, 'build-ui');
  assert.equal(excludes(dir), 1);
  assert.equal(git(dir, 'status', '--porcelain'), '');
});

test('create twice reuses the working copy and keeps the base', () => {
  const dir = repo();
  const first = copy(dir);
  commit(first.path, 'a.txt', 'a\n');
  const again = W.create(dir, 'g', 'build-core', 'make/x');
  assert.equal(again.ok, true, again.reason);
  assert.equal(again.reused, true);
  assert.equal(again.base, first.base);
  assert.equal(W.create(dir, 'g', 'build-core', 'make/x', 'abc123').base, 'abc123');
});

test('create: a branch left without its folder keeps its commits; an empty one starts from the run branch again', () => {
  const dir = repo();
  const work = copy(dir);
  const done = commit(work.path, 'a.txt', 'a\n');
  fs.rmSync(work.path, { recursive: true, force: true });
  const back = copy(dir);
  assert.equal(back.reused, false);
  assert.equal(head(back.path), done);
  assert.equal(back.base, work.base);

  const idle = copy(dir, 'build-ui');
  fs.rmSync(idle.path, { recursive: true, force: true });
  commit(dir, 'moved.txt', 'm\n');
  const fresh = copy(dir, 'build-ui');
  assert.equal(fresh.base, head(dir));
  assert.equal(head(fresh.path), head(dir));
});

test('create never throws: a run branch that does not exist and a folder in the way are reasons', () => {
  const dir = repo();
  const none = W.create(dir, 'g', 'build-core', 'make/none');
  assert.equal(none.ok, false);
  assert.match(none.reason, /make\/none/);
  const inWay = path.join(dir, '.jspark-forge', 'worktrees', 'g-build-ui');
  fs.mkdirSync(inWay, { recursive: true });
  write(inWay, 'mine.txt', 'x\n');
  const r = W.create(dir, 'g', 'build-ui', 'make/x');
  assert.equal(r.ok, false);
  assert.match(r.reason, /not a working copy on branch forge\/g\/build-ui/);
  assert.ok(fs.existsSync(path.join(inWay, 'mine.txt')));
  assert.equal(W.create(path.join(dir, 'no such folder'), 'g', 's', 'make/x').ok, false);
});

test('accept fast-forwards the run branch and the main copy has the file', () => {
  const dir = repo();
  const wt = copy(dir);
  const sha = commit(wt.path, 'a.txt', 'a\n');
  const r = W.accept(dir, wt, 'make/x');
  assert.deepEqual(r, { ok: true, head: sha, rebased: false });
  assert.equal(head(dir), sha);
  assert.ok(fs.existsSync(path.join(dir, 'a.txt')));
});

test('accept rebases by itself when the run branch moved, then fast-forwards', () => {
  const dir = repo();
  const wt = copy(dir);
  const reported = commit(wt.path, 'a.txt', 'a\n');
  commit(dir, 'b.txt', 'b\n');
  const r = W.accept(dir, wt, 'make/x');
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.rebased, true);
  assert.notEqual(r.head, reported);
  assert.equal(head(dir), r.head);
  assert.ok(fs.existsSync(path.join(dir, 'a.txt')) && fs.existsSync(path.join(dir, 'b.txt')));
});

test('accept goes round again when the run branch moves between the rebase and the fast-forward', () => {
  const dir = repo();
  const wt = copy(dir);
  commit(wt.path, 'a.txt', 'a\n');
  commit(dir, 'b.txt', 'b\n');
  // post-rewrite runs when the rebase ends: it moves the run branch once, behind accept's back.
  const main = dir.replace(/\\/g, '/');
  fs.writeFileSync(path.join(dir, '.git', 'hooks', 'post-rewrite'), [
    '#!/bin/sh', 'unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE', `cd "${main}" || exit 0`, '[ -f late.txt ] && exit 0',
    'echo late > late.txt', 'git add late.txt', 'git commit -qm late', ''].join('\n'), { mode: 0o755 });
  const r = W.accept(dir, wt, 'make/x');
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.rebased, true);
  assert.equal(head(dir), r.head);
  for (const f of ['a.txt', 'b.txt', 'late.txt']) assert.ok(fs.existsSync(path.join(dir, f)), f);
});

test('two working copies accepted one after the other both land', () => {
  const dir = repo();
  const one = copy(dir, 'build-core'), two = copy(dir, 'build-ui');
  commit(one.path, 'a.txt', 'a\n');
  commit(two.path, 'b.txt', 'b\n');
  assert.equal(W.accept(dir, one, 'make/x').rebased, false);
  assert.equal(W.accept(dir, two, 'make/x').rebased, true);
  assert.ok(fs.existsSync(path.join(dir, 'a.txt')) && fs.existsSync(path.join(dir, 'b.txt')));
});

test('a head already in the run branch is accepted without a rebase', () => {
  const dir = repo();
  const wt = copy(dir);
  const sha = commit(wt.path, 'a.txt', 'a\n');
  git(dir, 'merge', '-q', '--ff-only', wt.branch);
  const now = commit(dir, 'b.txt', 'b\n');
  assert.deepEqual(W.accept(dir, wt, 'make/x'), { ok: true, head: sha, rebased: false });
  assert.equal(head(dir), now);
});

test('a conflict: refused, files named, rebase aborted, run branch untouched, working copy kept', () => {
  const dir = repo();
  const wt = copy(dir);
  const mine = commit(wt.path, 'a.txt', 'from the builder\n');
  commit(dir, 'a.txt', 'from the run branch\n');
  const before = head(dir);
  const r = W.accept(dir, wt, 'make/x');
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'conflict');
  assert.deepEqual(r.files, ['a.txt']);
  assert.match(r.reason, /a\.txt/);
  assert.equal(head(dir), before);
  const gitDirOfWt = path.resolve(wt.path, git(wt.path, 'rev-parse', '--git-dir'));
  assert.ok(!fs.existsSync(path.join(gitDirOfWt, 'rebase-merge')) && !fs.existsSync(path.join(gitDirOfWt, 'rebase-apply')));
  assert.equal(head(wt.path), mine);
  assert.equal(git(wt.path, 'status', '--porcelain'), '');
});

test('uncommitted changes are refused (dirty); nothing committed is refused (empty)', () => {
  const dir = repo();
  const wt = copy(dir);
  const none = W.accept(dir, wt, 'make/x');
  assert.equal(none.kind, 'empty');
  assert.match(none.reason, /^nothing was committed in /);
  commit(wt.path, 'a.txt', 'a\n');
  write(wt.path, 'README.md', 'changed\n');
  write(wt.path, 'new file.txt', 'n\n');
  const before = head(dir);
  const r = W.accept(dir, wt, 'make/x');
  assert.equal(r.kind, 'dirty');
  assert.deepEqual(r.files.slice().sort(), ['README.md', 'new file.txt']);
  assert.equal(head(dir), before);
});

test('the main copy on another branch is refused (branch)', () => {
  const dir = repo();
  const wt = copy(dir);
  commit(wt.path, 'a.txt', 'a\n');
  git(dir, 'checkout', '-q', 'main');
  const before = head(dir);
  const r = W.accept(dir, wt, 'make/x');
  assert.equal(r.kind, 'branch');
  assert.match(r.reason, /make\/x/);
  assert.equal(head(dir), before);
});

test('accept never throws: a missing working copy, one on another branch and a blocked fast-forward are "git"', () => {
  const dir = repo();
  assert.equal(W.accept(dir, { path: path.join(dir, 'gone'), branch: 'forge/g/s', base: head(dir) }, 'make/x').kind, 'git');
  const wt = copy(dir);
  commit(wt.path, 'a.txt', 'a\n');
  git(wt.path, 'checkout', '-q', '-b', 'side');
  assert.equal(W.accept(dir, wt, 'make/x').kind, 'git');
  git(wt.path, 'checkout', '-q', wt.branch);
  write(dir, 'a.txt', 'untracked in the main copy\n'); // the fast-forward would overwrite it
  const before = head(dir);
  const r = W.accept(dir, wt, 'make/x');
  assert.equal(r.kind, 'git');
  assert.match(r.reason, /a\.txt/);
  assert.equal(head(dir), before);
});

const shell = gateShell();
const noShell = shell ? false : 'no bash on this machine';

test('install is skipped and said when the manifest is not there', () => {
  const dir = repo();
  assert.deepEqual(W.install(dir, 'exit 1', 'package.json', { shell, log: path.join(dir, 'i.log') }),
    { ran: false, ok: true, note: 'install skipped: package.json is not there yet' });
});

test('install runs in the working copy; a failing install says the command, the exit code and the log', { skip: noShell }, () => {
  const dir = repo();
  write(dir, 'package.json', '{}\n');
  const log = path.join(dir, 'logs', 'i.log');
  const ok = W.install(dir, 'echo ready > installed.txt', 'package.json', { shell, log });
  assert.deepEqual([ok.ran, ok.ok], [true, true]);
  assert.ok(fs.existsSync(path.join(dir, 'installed.txt')));
  const bad = W.install(dir, 'echo boom; exit 7', 'package.json', { shell, log });
  assert.deepEqual([bad.ran, bad.ok], [true, false]);
  assert.ok(bad.note.includes('echo boom; exit 7') && bad.note.includes('exit 7') && bad.note.includes(log), bad.note);
  assert.match(fs.readFileSync(log, 'utf8'), /boom/);
});

test('an install over the limit is stopped, with everything it started', { skip: noShell }, async () => {
  const dir = repo();
  write(dir, 'package.json', '{}\n');
  write(dir, 'slow.js', "setTimeout(() => require('fs').writeFileSync('late.txt', 'x'), 4000);\n");
  const node = process.execPath.replace(/\\/g, '/');
  const r = W.install(dir, `"${node}" slow.js`, 'package.json', { shell, log: path.join(dir, 'i.log'), timeoutMs: 1500 });
  assert.equal(r.ok, false);
  assert.match(r.note, /did not finish in 1\.5 s/);
  assert.ok(r.note.includes('exit 124'), r.note);
  await new Promise(done => setTimeout(done, 4500));
  assert.equal(fs.existsSync(path.join(dir, 'late.txt')), false);
});

test('remove takes the folder and the branch away', () => {
  const dir = repo();
  const wt = copy(dir);
  commit(wt.path, 'a.txt', 'a\n');
  write(wt.path, 'left.txt', 'x\n');
  assert.equal(W.remove(dir, wt), true);
  assert.equal(fs.existsSync(wt.path), false);
  assert.equal(git(dir, 'branch', '--list', wt.branch), '');
  assert.equal(W.remove(dir, wt), false);
});

test('changes in the main copy are refused (main-dirty) with their names; .jspark-forge and ignored files do not count', () => {
  const dir = repo();
  commit(dir, 'a.txt', 'a\n');
  commit(dir, '.gitignore', 'ignored.txt\n');
  fs.mkdirSync(path.join(dir, '.jspark-forge', 'graphs'), { recursive: true });
  commit(dir, '.jspark-forge/graphs/g.md', '# g\n');
  const wt = copy(dir);
  commit(wt.path, 'b.txt', 'b\n');
  write(dir, 'a.txt', 'changed\n');
  write(dir, 'staged.txt', 's\n');
  git(dir, 'add', 'staged.txt');
  const before = head(dir);
  const r = W.accept(dir, wt, 'make/x');
  assert.equal(r.kind, 'main-dirty');
  assert.deepEqual(r.files, ['a.txt', 'staged.txt']);
  assert.match(r.reason, /a\.txt, staged\.txt; commit or remove them in the main copy, then report the step again$/);
  assert.equal(head(dir), before);
  git(dir, 'reset', '-q', '--hard');
  write(dir, 'ignored.txt', 'i\n');
  write(dir, '.jspark-forge/graphs/g.md', '# changed\n');
  assert.equal(W.accept(dir, wt, 'make/x').ok, true);
});

test('main-dirty names at most 10 files', () => {
  const dir = repo();
  const wt = copy(dir);
  commit(wt.path, 'b.txt', 'b\n');
  for (let i = 10; i < 22; i++) write(dir, `f${i}.txt`, 'x\n');
  git(dir, 'add', '-A', '--', 'f*.txt');
  const r = W.accept(dir, wt, 'make/x');
  assert.equal(r.files.length, 12);
  assert.ok(r.reason.includes('f19.txt') && !r.reason.includes('f20.txt'), r.reason);
});

test('a commit range that changes a build graph file is refused (touches-graphs)', () => {
  const dir = repo();
  const wt = copy(dir);
  fs.mkdirSync(path.join(wt.path, '.jspark-forge', 'graphs'), { recursive: true });
  write(wt.path, '.jspark-forge/graphs/g.md', '- run: echo other\n');
  commit(wt.path, 'b.txt', 'b\n');
  const before = head(dir);
  const r = W.accept(dir, wt, 'make/x');
  assert.equal(r.kind, 'touches-graphs');
  assert.deepEqual(r.files, ['.jspark-forge/graphs/g.md']);
  assert.match(r.reason, /^the builder changed a build graph file; a builder never changes those: \.jspark-forge\/graphs\/g\.md$/);
  assert.equal(head(dir), before);
});

test('a project in a subfolder: create gives the project folder inside the copy, and its graph files are guarded', () => {
  const top = repo();
  const dir = path.join(top, 'app');
  fs.mkdirSync(dir);
  commit(dir, 'package.json', '{}\n');
  const wt = copy(dir);
  assert.equal(wt.work, path.join(wt.path, 'app'));
  assert.ok(fs.existsSync(path.join(wt.work, 'package.json')));
  fs.mkdirSync(path.join(wt.work, '.jspark-forge', 'graphs'), { recursive: true });
  write(wt.work, '.jspark-forge/graphs/g.md', 'x\n');
  commit(wt.work, 'b.txt', 'b\n');
  assert.equal(W.accept(dir, wt, 'make/x').kind, 'touches-graphs');
  write(top, 'README.md', 'changed outside the project\n');
  git(wt.path, 'rm', '-rq', 'app/.jspark-forge'); git(wt.path, 'commit', '-qm', 'undo');
  assert.equal(W.accept(dir, wt, 'make/x').kind, 'main-dirty');
});

// Second review 2026-12-25: briefs and the tracks file are what later steps run from, like the graph files.
test('a commit range that changes a brief or the tracks file is refused (touches-graphs)', () => {
  for (const f of ['.jspark-forge/briefs/x-review.md', '.jspark-forge/make/x/tracks.json']) {
    const dir = repo();
    const wt = copy(dir);
    fs.mkdirSync(path.dirname(path.join(wt.path, f)), { recursive: true });
    write(wt.path, f, 'changed\n');
    commit(wt.path, 'b.txt', 'b\n');
    const before = head(dir);
    const r = W.accept(dir, wt, 'make/x');
    assert.equal(r.kind, 'touches-graphs', f);
    assert.deepEqual(r.files, [f]);
    assert.equal(r.reason, `the builder changed a brief or tracks file of the build; a builder never changes those: ${f}`);
    assert.equal(head(dir), before);
  }
});

test('the accept lock: one left empty, or by a process that is gone, is taken over and removed', () => {
  for (const [text, ageMs] of [['', 10000], ['2147483646', 0]]) {
    const dir = repo();
    const wt = copy(dir);
    commit(wt.path, 'b.txt', 'b\n');
    const lock = path.join(dir, '.git', 'forge-accept.lock');
    fs.writeFileSync(lock, text);
    const then = new Date(Date.now() - ageMs);
    fs.utimesSync(lock, then, then);
    const began = Date.now();
    const r = W.accept(dir, wt, 'make/x');
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(Date.now() - began < 20000, 'it waited for the lock');
    assert.deepEqual(fs.readdirSync(path.join(dir, '.git')).filter(f => f.startsWith('forge-accept')), []);
  }
});
