'use strict';
// The app step of a build graph (make, spec section 5): start the app in the background, wait for its address, take
// screenshots when Playwright is there, and stop it again.
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { spawn, spawnSync } = require('child_process');

const TRY_MS = 2000;
const TAIL_LINES = 25;
const sleep = ms => new Promise(res => setTimeout(res, ms));
const isPid = pid => Number.isInteger(pid) && pid > 0; // never 0 or below: that would signal whole groups

function alive(pid) {
  if (!isPid(pid)) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// Ends the process and everything it started. True when the signal was delivered.
function stop(pid) {
  if (!isPid(pid)) return false;
  if (process.platform === 'win32') {
    return spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 30000 }).status === 0;
  }
  try { process.kill(-pid, 'SIGTERM'); return true; } catch { return false; }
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

function tailOf(log) {
  let text = '';
  try { text = fs.readFileSync(log, 'utf8'); } catch { return ''; }
  const lines = text.replace(/\r/g, '').split('\n');
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.slice(-TAIL_LINES).join('\n');
}

async function start({ dir, cmd, url, log, shell, timeoutMs = 120000, everyMs = 500 }) {
  const no = reason => ({ ok: false, reason, tail: '' });
  let port;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return no(`${url} is not an http address; correct the url`);
    port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
  } catch { return no(`${url} is not an http address; correct the url`); }
  if (!shell) return no('Git Bash was not found on this machine, so the app was not started; install Git for Windows');
  // Otherwise an app left over from an earlier run would answer for this one.
  if (await ask(url) !== null) return no(`something already answers at ${url}; stop it first`);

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

module.exports = { start, shots, stop, alive };
