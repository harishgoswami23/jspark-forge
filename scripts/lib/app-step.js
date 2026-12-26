'use strict';
// The app step of a build graph (make, spec section 5): start the app in the background, wait for its address, take
// screenshots when Playwright is there, and stop it again.
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const https = require('https');
const { spawn, spawnSync } = require('child_process');

const TRY_MS = 2000;
const TAIL_LINES = 25;
const sleep = ms => new Promise(res => setTimeout(res, ms));
const isPid = pid => Number.isInteger(pid) && pid > 0; // never 0 or below: that would signal whole groups

function alive(pid) {
  if (!isPid(pid)) return false;
  try { process.kill(pid, 0); } catch (e) { return e.code === 'EPERM'; }
  return !ended(pid);
}

// A process that has ended but whose parent has not yet taken note still answers a signal (Linux, macOS): it holds
// no port and runs nothing, so it does not count as alive.
function ended(pid) {
  if (process.platform === 'win32') return false;
  if (process.platform === 'linux') {
    try { // the state is the first field after the name, which is in brackets and may hold anything
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) === 'Z';
    } catch { return false; }
  }
  const r = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8', timeout: 3000 });
  return r.status === 0 && /^Z/.test(String(r.stdout || '').trim());
}

// When the process started (ms), or null when that cannot be read. It starts a program (PowerShell on Windows, ps
// elsewhere), so it is for the few places that claim an app is running or stop it, never for a hot path.
// PowerShell can take longer than 6 s to start on a busy machine (seen on CI): a wrong "not this app" leaves an app
// running, so the wait is generous.
const START_ASK_MS = 20000;
// The places that only show "running" are reached from hooks, which Claude Code ends after 10 s (hooks/hooks.json):
// there the wait stays under that limit, and a slow answer reads as "not running" for a minute.
const SHOW_ASK_MS = 6000;
function startedAt(pid, askMs = START_ASK_MS) {
  const win = process.platform === 'win32';
  // The full path on Windows: a bare name would be looked for in the project folder first.
  const file = win ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'ps';
  const args = win ? ['-NoProfile', '-NonInteractive', '-Command',
    `[int64]((Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime() - [datetime]'1970-01-01').TotalMilliseconds`]
    : ['-o', 'lstart=', '-p', String(pid)];
  const r = spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: askMs, env: win ? process.env : { ...process.env, LC_ALL: 'C' } });
  const said = String(r.stdout || '').trim();
  const ms = r.status === 0 && said ? (win ? Number(said) : Date.parse(said)) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

// Whether the process in a record ({ pid, at }) is still the app: process numbers are used again, so a live number is
// not enough. `at` is the moment just before the app was started (graph-run app()); records are also written by hand
// in tests and by older code at the end of the step, so a start up to five minutes before `at` still counts.
function owns(app, askMs = START_ASK_MS) {
  if (!app || !Number.isFinite(app.at) || !alive(app.pid)) return false;
  const started = startedAt(app.pid, askMs);
  return started !== null && started >= app.at - 5 * 60000 && started <= app.at + 30000;
}

// owns() with its answer kept in a file for a minute, for the places that only show "running" and are asked often
// (the board on every change of a record, the note at a session start): asking costs seconds on Windows. A process
// that is gone is seen at once; never use this before stopping a process.
function ownsRecent(app, file, ttlMs = 60000) {
  if (!app || !Number.isFinite(app.at) || !alive(app.pid)) return false;
  const key = `${app.pid}:${app.at}`;
  let kept = {};
  try { kept = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { /* no answer kept yet */ }
  const now = Date.now();
  const k = kept[key];
  if (k && typeof k.ok === 'boolean' && now - k.t >= 0 && now - k.t < ttlMs) return k.ok;
  const ok = module.exports.owns(app, SHOW_ASK_MS);
  const out = {};
  for (const [id, v] of Object.entries(kept)) if (v && now - v.t < ttlMs) out[id] = v; // old answers are dropped
  out[key] = { ok, t: now };
  try { fs.writeFileSync(file, JSON.stringify(out)); } catch { /* the answer is still right, only not kept */ }
  return ok;
}

// Ends the process and everything it started. True when the signal was delivered.
function stop(pid) {
  if (!isPid(pid)) return false;
  if (process.platform === 'win32') {
    const was = alive(pid);
    // taskkill also reports a failure when a process of the tree ended by itself while it was at work.
    return spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 30000 }).status === 0 ||
      (was && !alive(pid));
  }
  try { process.kill(-pid, 'SIGTERM'); return true; } catch { /* not the first of a group: only itself */ }
  try { process.kill(pid, 'SIGTERM'); return true; } catch { return false; }
}

// The status the address answers with, or null when nothing answers.
function ask(url, ms = TRY_MS) {
  return new Promise(resolve => {
    let timer = null;
    const done = v => { clearTimeout(timer); resolve(v); };
    try {
      const req = (url.startsWith('https:') ? https : http).get(url, { agent: false, rejectUnauthorized: false }, res => {
        done(res.statusCode);
        req.destroy();
      });
      req.on('error', () => done(null));
      timer = setTimeout(() => { req.destroy(); done(null); }, ms);
    } catch { done(null); }
  });
}

// Whether anything has the port. A connection is enough: a server too slow to answer an HTTP request still holds it.
function listening(hostname, port, ms = TRY_MS) {
  const hosts = hostname === 'localhost' ? ['127.0.0.1', '::1'] : [hostname.replace(/^\[|\]$/g, '')];
  return Promise.all(hosts.map(host => new Promise(resolve => {
    const socket = net.connect({ host, port });
    const done = v => { socket.destroy(); resolve(v); };
    socket.setTimeout(ms, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  }))).then(found => found.includes(true));
}

function tailOf(log) {
  let text = '';
  try { text = fs.readFileSync(log, 'utf8'); } catch { return ''; }
  const lines = text.replace(/\r/g, '').split('\n');
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.slice(-TAIL_LINES).join('\n');
}

async function start({ dir, cmd, url, log, shell, timeoutMs = 120000, everyMs = 500, freeMs = 0 }) {
  const no = reason => ({ ok: false, reason, tail: '' });
  let port, host;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return no(`${url} is not an http address; correct the url`);
    port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
    host = u.hostname;
  } catch { return no(`${url} is not an http address; correct the url`); }
  if (!shell) return no('Git Bash was not found on this machine, so the app was not started; install Git for Windows');
  // Otherwise an app left over from an earlier run would answer for this one.
  // freeMs: the caller has just stopped an app on this address; its last process may need a moment to let the port go.
  for (const until = Date.now() + freeMs; await listening(host, port);) {
    if (Date.now() >= until) return no(`something already answers at ${url}; stop it first`);
    await new Promise(r => setTimeout(r, 100));
  }

  let child, fd = null, ended = null;
  const began = Date.now();
  try {
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fd = fs.openSync(log, 'w');
    child = spawn(shell, ['-c', cmd], { cwd: dir, detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
    child.on('exit', (code, signal) => { ended = code === null ? signal : code; });
    child.on('error', e => { ended = e.code || 'not started'; });
    child.unref();
  } catch (e) {
    return no(`the app could not be started (${e.code || e.message}); check the folder and the command`);
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }

  const failed = reason => {
    // On Windows a process that has ended has no tree left to stop, and its number may already belong to another one.
    if (ended === null || process.platform !== 'win32') stop(child.pid);
    return { ok: false, reason, tail: tailOf(log) };
  };
  for (;;) {
    if (ended !== null) return failed(`the command ended (exit ${ended}) before ${url} answered`);
    const left = timeoutMs - (Date.now() - began);
    if (left <= 0) return failed(`${url} did not answer in ${timeoutMs / 1000} s`);
    const status = await ask(url, Math.min(TRY_MS, left));
    if (status !== null && status < 500 && ended === null) return { ok: true, pid: child.pid, port, ms: Date.now() - began, status };
    if (ended === null) await sleep(Math.min(everyMs, Math.max(0, timeoutMs - (Date.now() - began))));
  }
}

// Runs a program without a shell; true when it ends with exit 0 in time. One that takes too long is stopped with
// everything it started (a browser, say).
function run(argv, cwd, timeoutMs) {
  return new Promise(resolve => {
    let timer = null;
    const done = ok => { clearTimeout(timer); resolve(ok); };
    try {
      const child = spawn(argv[0], argv.slice(1), { cwd, stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' });
      child.on('error', () => done(false));
      child.on('exit', code => done(code === 0));
      timer = setTimeout(() => { stop(child.pid); done(false); }, timeoutMs);
    } catch { done(false); }
  });
}

// The command that runs Playwright, as a list (program first), or null. No shell is used, so the .cmd files Windows
// puts in node_modules/.bin are passed over for the JavaScript they would run.
async function find(dir) {
  if (fs.existsSync(path.join(dir, 'node_modules', '.bin', 'playwright'))) {
    if (process.platform !== 'win32') return [path.join(dir, 'node_modules', '.bin', 'playwright')];
    for (const pkg of [['playwright'], ['@playwright', 'test']]) {
      const cli = path.join(dir, 'node_modules', ...pkg, 'cli.js');
      if (fs.existsSync(cli)) return [process.execPath, cli];
    }
  }
  let npx = ['npx'];
  if (process.platform === 'win32') {
    const cli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
    if (!fs.existsSync(cli)) return null;
    npx = [process.execPath, cli];
  }
  const argv = [...npx, '--no-install', 'playwright'];
  return await run([...argv, '--version'], dir, 30000) ? argv : null;
}

async function shots({ dir, url, paths, outDir, find: finder = find, timeoutMs = 60000 }) {
  const files = [], notes = [];
  try {
    const prefix = await finder(dir);
    if (!prefix) return { files, note: 'no screenshots: Playwright not found' };
    fs.mkdirSync(outDir, { recursive: true });
    const list = paths && paths.length ? paths : ['/'];
    for (let i = 0; i < list.length; i++) {
      const file = path.join(outDir, `shot-${i + 1}.png`);
      const page = `${url.replace(/\/+$/, '')}/${String(list[i]).replace(/^\/+/, '')}`;
      fs.rmSync(file, { force: true });
      if (await run([...prefix, 'screenshot', page, file], dir, timeoutMs) && fs.existsSync(file)) files.push(file);
      else notes.push(`no screenshot of ${list[i]}: Playwright failed or took too long`);
    }
  } catch (e) {
    notes.push(`no screenshots: ${e.code || e.message}`);
  }
  return { files, note: notes.join('; ') };
}

module.exports = { start, shots, stop, alive, owns, ownsRecent };
