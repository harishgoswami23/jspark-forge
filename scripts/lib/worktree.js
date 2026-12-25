'use strict';
// Separate working copies for builders (make design, section 4 and settled points 1, 2 and 6): one git worktree per
// step on its own branch, accepted back only by fast-forward of the run branch. A conflict is never resolved here.
// Everything is synchronous and nothing throws: a problem comes back as { ok: false, reason }.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const paths = require('./paths');

function git(cwd, ...args) {
  const r = spawnSync('git', ['--no-optional-locks', '-c', 'core.quotePath=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
  return { ok: r.status === 0, out: String(r.stdout || '').replace(/\s+$/, ''),
    err: String(r.stderr || (r.error && r.error.message) || '').trim() };
}
const lines = text => text.split('\n').filter(Boolean);
const said = r => lines(r.err || r.out).slice(-6).join(' ').trim() || 'git gave no message';
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const sha = (cwd, ref) => git(cwd, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`).out;
const isAncestor = (cwd, older, newer) => git(cwd, 'merge-base', '--is-ancestor', older, newer).ok;

// The branch of the main copy; '' when HEAD is detached (or there is no repository).
function runBranchOf(dir) {
  const r = git(dir, 'symbolic-ref', '--quiet', '--short', 'HEAD');
  return r.ok ? r.out : '';
}

// The line that keeps the working copies out of "git status", added to the repository's own exclude file once.
function exclude(dir) {
  const file = git(dir, 'rev-parse', '--git-path', 'info/exclude');
  if (!file.ok) return;
  const target = path.resolve(dir, file.out);
  const line = `${prefixOf(dir)}.jspark-forge/worktrees/`; // prefix: a project in a subfolder
  let text = '';
  try { text = fs.readFileSync(target, 'utf8'); } catch { /* not there yet */ }
  if (text.split(/\r?\n/).includes(line)) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.appendFileSync(target, `${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`);
}

const onBranch = (wtPath, branch) => {
  const top = git(wtPath, 'rev-parse', '--show-toplevel'); // a plain folder answers with the main copy's top
  return top.ok && paths.normPath(top.out) === paths.normPath(wtPath) && runBranchOf(wtPath) === branch;
};

// The project's own folder below the repository's top, '' or ending in "/".
const prefixOf = dir => git(dir, 'rev-parse', '--show-prefix').out;

// -> { ok: true, path, work, branch, base, reused } | { ok: false, reason }. base: the commit the copy started from.
// path: the copy's top, for git. work: the project's folder in it (the same, unless the project is in a subfolder).
function create(dir, graph, step, runBranch, keptBase) {
  try {
    const wtPath = path.join(paths.repoForgeDir(dir), 'worktrees', `${graph}-${step}`);
    const branch = `forge/${graph}/${step}`;
    const startedAt = () => keptBase || git(dir, 'merge-base', runBranch, branch).out;
    const made = (base, reused) => {
      const work = path.resolve(wtPath, prefixOf(dir)); // no "/" at the end
      fs.mkdirSync(work, { recursive: true }); // a project folder with nothing committed yet
      return { ok: true, path: wtPath, work, branch, base, reused };
    };
    if (fs.existsSync(wtPath)) {
      if (!onBranch(wtPath, branch)) {
        return { ok: false, reason: `${wtPath} is there but is not a working copy on branch ${branch}; finish or remove what is in it, then try again` };
      }
      exclude(dir);
      return made(startedAt(), true);
    }
    const tip = sha(dir, runBranch);
    if (!tip) return { ok: false, reason: `there is no commit on branch ${runBranch} to start from; make one, then try again` };
    exclude(dir);
    git(dir, 'worktree', 'prune'); // a folder deleted by hand is still registered
    // A branch left behind with commits of its own is picked up as it is; one with nothing new starts again.
    const left = !!sha(dir, `refs/heads/${branch}`) && !isAncestor(dir, branch, runBranch);
    const add = git(dir, 'worktree', 'add', ...(left ? [wtPath, branch] : ['-B', branch, wtPath, runBranch]));
    if (!add.ok) return { ok: false, reason: `the working copy could not be made: ${said(add)}` };
    return made(left ? startedAt() : tip, false);
  } catch (e) {
    return { ok: false, reason: `the working copy could not be made: ${e.message}` };
  }
}

// Runs the command in a process of its own that can stop the whole tree at the limit: spawnSync alone would stop only
// the shell and leave the install running in the folder.
const LIMITED = `
const { spawn, spawnSync } = require('child_process');
const [shell, cmd, ms] = process.argv.slice(1);
const win = process.platform === 'win32';
const child = spawn(shell, ['-c', cmd], { stdio: 'inherit', windowsHide: true, detached: !win });
const timer = setTimeout(() => {
  if (win) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }
  process.exit(124);
}, Number(ms));
child.on('error', () => process.exit(127));
child.on('exit', code => { clearTimeout(timer); process.exit(code === null ? 1 : code); });
`;

// -> { ran, ok, note }. No manifest yet (an empty project's first track): skipped and said.
function install(wtPath, cmd, manifest, { shell, log, timeoutMs = 180000 } = {}) {
  if (!fs.existsSync(path.join(wtPath, manifest))) return { ran: false, ok: true, note: `install skipped: ${manifest} is not there yet` };
  if (!shell) return { ran: false, ok: false, note: `install not run: "${cmd}" needs Git Bash, which was not found` };
  let fd = null;
  try {
    if (log) { fs.mkdirSync(path.dirname(log), { recursive: true }); fd = fs.openSync(log, 'w'); }
    const out = fd === null ? 'ignore' : fd;
    const from = Date.now();
    const r = spawnSync(process.execPath, ['-e', LIMITED, shell, cmd, String(timeoutMs)],
      { cwd: wtPath, stdio: ['ignore', out, out], windowsHide: true, timeout: timeoutMs + 30000 });
    if (r.status === 0) return { ran: true, ok: true, note: `installed with "${cmd}"` };
    const code = r.status === null ? 124 : r.status;
    const late = code === 124 && Date.now() - from >= timeoutMs;
    const what = late ? `did not finish in ${timeoutMs / 1000} s and was stopped (exit ${code})` : `failed (exit ${code})`;
    return { ran: true, ok: false, note: `install "${cmd}" ${what}${log ? `; see ${log}` : ''}` };
  } catch (e) {
    return { ran: false, ok: false, note: `install "${cmd}" could not be run: ${e.message}` };
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch { /* closed */ } }
  }
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// One take-over at a time: while one moves the run branch, the main copy's files look like changes to another.
// The lock is a file holding its owner's process number. It is linked into place whole, so it is never seen empty
// (where links do not work it is made the old way, and an empty one counts as left behind after 5 s).
const LOCK_WAIT_MS = 120000;
const LOCK_OLD_MS = 100000; // under the wait, so a waiter takes a lock over before it gives up
function takeLock(file, mine) {
  try { fs.linkSync(mine, file); return true; } catch (e) {
    if (e.code === 'EEXIST') return false;
    if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EXDEV'].includes(e.code)) throw e;
  }
  try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); return true; } catch (e) {
    if (e.code === 'EEXIST' || e.code === 'EPERM') return false;
    throw e;
  }
}
// A lock left by a report that was killed is moved aside under a name of its own first: two waiters cannot both
// remove it, and one that moved a lock made meanwhile puts it back.
function clearStale(file) {
  let text; let age;
  try { text = fs.readFileSync(file, 'utf8'); age = Date.now() - fs.statSync(file).mtimeMs; } catch { return; }
  const pid = Number(text);
  const left = pid > 0 ? !alive(pid) : age > 5000;
  if (!left && age <= LOCK_OLD_MS) return;
  const aside = `${file}.old.${process.pid}.${Date.now()}`;
  try { fs.renameSync(file, aside); } catch { return; }
  let moved = null;
  try { moved = fs.readFileSync(aside, 'utf8'); } catch { /* gone */ }
  if (moved !== text) { try { fs.linkSync(aside, file); } catch { /* another lock is there already */ } }
  try { fs.unlinkSync(aside); } catch { /* gone */ }
}
function oneAtATime(dir, fn) {
  const file = path.resolve(dir, git(dir, 'rev-parse', '--git-path', 'forge-accept.lock').out || '.git/forge-accept.lock');
  const mine = `${file}.${process.pid}.${Date.now()}`;
  fs.writeFileSync(mine, String(process.pid));
  try {
    const until = Date.now() + LOCK_WAIT_MS;
    while (!takeLock(file, mine)) {
      clearStale(file);
      if (Date.now() >= until) throw new Error('another report is still being taken over; report again');
      sleep(50);
    }
    try { return fn(); } finally {
      // Only its own lock: one held past LOCK_OLD_MS may have been taken over.
      try { if (fs.readFileSync(file, 'utf8') === String(process.pid)) fs.unlinkSync(file); } catch { /* gone */ }
    }
  } finally { try { fs.unlinkSync(mine); } catch { /* gone */ } }
}
const named = files => files.slice(0, 10).join(', ');

// -> { ok: true, head, rebased } | { ok: false, kind, reason, files }.
// kind: branch|dirty|empty|main-dirty|conflict|touches-graphs|git.
function accept(dir, wt, runBranch) {
  const no = (kind, reason, files = []) => ({ ok: false, kind, reason, files });
  const offBranch = () => no('branch', `the main copy is not on branch ${runBranch}; check it out, then report again`);
  const take = () => {
    if (!runBranch || runBranchOf(dir) !== runBranch) return offBranch();
    if (!fs.existsSync(wt.path) || !onBranch(wt.path, wt.branch)) {
      return no('git', `${wt.path} is not a working copy on branch ${wt.branch}; put it back on that branch, then report again`);
    }
    const status = git(wt.path, 'status', '--porcelain', '--untracked-files=all');
    if (!status.ok) return no('git', `git status failed in ${wt.path}: ${said(status)}`);
    if (status.out) {
      const files = lines(status.out).map(l => l.slice(3).replace(/^"|"$/g, ''));
      return no('dirty', `there are uncommitted changes in ${wt.path}: ${named(files)}; commit them there`, files);
    }
    const nothing = () => no('empty', `nothing was committed in ${wt.path}; commit the work there`);
    if (sha(wt.path, 'HEAD') === wt.base) return nothing();
    // What is not committed in the main copy would stay behind, and a later commit there would pick it up.
    const own = `${prefixOf(dir)}.jspark-forge/`;
    const main = git(dir, 'status', '--porcelain', '--untracked-files=no', '--no-renames');
    if (!main.ok) return no('git', `git status failed in the main copy: ${said(main)}`);
    const stray = lines(main.out).map(l => l.slice(3).replace(/^"|"$/g, '')).filter(f => !f.startsWith(own));
    if (stray.length) {
      return no('main-dirty', `the main copy has changes that are not committed: ${named(stray)}; commit or remove them in the main copy, then report the step again`, stray);
    }

    let rebased = false, last = null;
    for (let round = 0; round < 3; round++) {
      if (runBranchOf(dir) !== runBranch) return offBranch();
      const tip = sha(dir, `refs/heads/${runBranch}`);
      let head = sha(wt.path, 'HEAD');
      if (!tip || !head) return no('git', `the commits of ${runBranch} and ${wt.branch} could not be read`);
      if (isAncestor(dir, head, tip)) return { ok: true, head, rebased };
      if (!isAncestor(wt.path, tip, head)) {
        const r = git(wt.path, '-c', 'rebase.autoStash=false', '-c', 'rebase.updateRefs=false', 'rebase', runBranch);
        if (!r.ok) {
          const files = lines(git(wt.path, 'diff', '--name-only', '--diff-filter=U').out);
          git(wt.path, 'rebase', '--abort');
          if (!files.length) return no('git', `the rebase onto ${runBranch} failed: ${said(r)}`);
          return no('conflict', `the rebase onto ${runBranch} stopped on: ${files.join(', ')}`, files);
        }
        rebased = true;
        head = sha(wt.path, 'HEAD');
      }
      // The gate commands live in the graph files: a change to them never comes in with a builder's work.
      const changed = git(wt.path, 'diff', '--name-only', '--no-renames', tip, head);
      if (!changed.ok) return no('git', `what ${wt.branch} changes could not be read: ${said(changed)}`);
      // So do the briefs later steps are handed, and the tracks file the build graph is written from.
      const under = (f, sub) => f.toLowerCase().startsWith(`${own}${sub}`.toLowerCase());
      const graphs = lines(changed.out).filter(f => under(f, 'graphs/'));
      if (graphs.length) return no('touches-graphs', `the builder changed a build graph file; a builder never changes those: ${named(graphs)}`, graphs);
      const briefs = lines(changed.out).filter(f => under(f, 'briefs/') || (under(f, 'make/') && /\/tracks\.json$/i.test(f)));
      if (briefs.length) return no('touches-graphs', `the builder changed a brief or tracks file of the build; a builder never changes those: ${named(briefs)}`, briefs);
      last = git(dir, '-c', 'merge.autoStash=false', 'merge', '--ff-only', wt.branch);
      if (last.ok) return { ok: true, head, rebased };
      // Go round again only when something else moved meanwhile: the run branch, or a lock another git holds.
      if (sha(dir, `refs/heads/${runBranch}`) === tip) {
        if (!/\.lock\b/.test(last.err)) break;
        sleep(300);
      }
    }
    return no('git', `${runBranch} could not be moved forward to ${wt.branch}: ${said(last)}`);
  };
  try {
    return oneAtATime(dir, take);
  } catch (e) {
    return no('git', `the work could not be taken over: ${e.message}`);
  }
}

// -> true when both the folder and its branch are gone now.
function remove(dir, wt) {
  try {
    const folder = git(dir, 'worktree', 'remove', '--force', wt.path);
    if (!folder.ok) return false;
    return git(dir, 'branch', '-D', wt.branch).ok;
  } catch { return false; }
}

module.exports = { runBranchOf, create, install, accept, remove };
