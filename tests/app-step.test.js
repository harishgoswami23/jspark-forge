'use strict';
// Make, spec section 5: start the app, wait for its address, screenshots when Playwright is there, stop.
// The app is a tiny Node server in a temporary folder. It writes its own process id to pid.txt and ends by itself after
// a minute, and every test stops what it started in t.after, so a failing test leaves no process behind.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const A = require('../scripts/lib/app-step');
const shell = require('../scripts/lib/graph-run').gateShell();

const skip = shell ? false : 'no shell to start the app with (Git Bash not found)';
const NODE = `"${process.execPath.replace(/\\/g, '/')}"`;
const SERVER = [
  "const fs = require('fs');",
  "fs.writeFileSync('pid.txt', String(process.pid));",
  "const [port, status, answer] = process.argv.slice(2);",
  "console.log('server starting');",
  "if (answer !== 'never') require('http').createServer((q, r) => { r.statusCode = Number(status || 200); r.end('hi'); }).listen(Number(port), '127.0.0.1');",
  'setTimeout(() => process.exit(0), 60000);', ''].join('\n');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});
const answers = url => new Promise(res => {
  const q = http.get(url, { agent: false, timeout: 1000 }, r => { r.resume(); res(true); });
  q.on('timeout', () => q.destroy());
  q.on('error', () => res(false));
});
async function until(fn, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true;
  return false;
}
const serverPid = dir => { try { return Number(fs.readFileSync(path.join(dir, 'pid.txt'), 'utf8')); } catch { return 0; } };

async function app(t, extra = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jf app-'));
  fs.writeFileSync(path.join(dir, 'server.js'), SERVER);
  const port = await freePort();
  const pids = [];
  t.after(async () => {
    for (const pid of pids) A.stop(pid);
    const own = serverPid(dir);
    if (own && A.alive(own)) { try { process.kill(own); } catch { /* gone */ } }
    if (own) await until(() => !A.alive(own), 5000);
  });
  const url = `http://127.0.0.1:${port}`;
  const start = async (opts = {}) => {
    const r = await A.start({ dir, cmd: `${NODE} server.js ${port} ${extra}`, url, log: path.join(dir, 'logs', 'app.log'), shell, everyMs: 100, timeoutMs: 20000, ...opts });
    if (r.ok) pids.push(r.pid);
    return r;
  };
  return { dir, port, url, start, pids };
}

test('the app answers: ok with pid, port and status 200, and it is left running', { skip }, async t => {
  const a = await app(t);
  const r = await a.start();
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.port, a.port);
  assert.equal(r.status, 200);
  assert.ok(r.ms >= 0);
  assert.ok(A.alive(r.pid));
  assert.ok(await answers(a.url));
  assert.match(fs.readFileSync(path.join(a.dir, 'logs', 'app.log'), 'utf8'), /server starting/);
});

test('a 404 passes (below 500)', { skip }, async t => {
  const a = await app(t, '404');
  const r = await a.start();
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.status, 404);
});

test('a 500 does not pass, and the process is stopped', { skip }, async t => {
  const a = await app(t, '500');
  const r = await a.start({ timeoutMs: 2500 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /did not answer in 2\.5 s/);
  assert.ok(await until(async () => !(await answers(a.url))));
});

test('the command ends early: failed with the exit code and the last log lines', { skip }, async t => {
  const a = await app(t);
  const r = await a.start({ cmd: 'for i in $(seq 1 30); do echo line$i; done; echo boom; exit 3' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /the command ended \(exit 3\) before http:\/\/127\.0\.0\.1:\d+ answered/);
  assert.match(r.tail, /boom/);
  assert.equal(r.tail.split('\n').length, 25);
});

test('the url never answers: failed after the limit and the process is stopped', { skip }, async t => {
  const a = await app(t, '200 never');
  const r = await a.start({ timeoutMs: 1500 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /did not answer in 1\.5 s/);
  assert.match(r.tail, /server starting/);
  const own = serverPid(a.dir);
  assert.ok(own > 0);
  assert.ok(await until(() => !A.alive(own)), 'the server process is gone');
});

test('something already answers on the port: refused, nothing started', { skip }, async t => {
  const a = await app(t);
  const other = http.createServer((q, res) => { res.statusCode = 500; res.end(); });
  await new Promise(r => other.listen(a.port, '127.0.0.1', r));
  t.after(() => { other.closeAllConnections(); other.close(); });
  const r = await a.start();
  assert.equal(r.ok, false);
  assert.match(r.reason, /^something already answers at http:\/\/127\.0\.0\.1:\d+; stop it first$/);
  assert.equal(fs.existsSync(path.join(a.dir, 'logs', 'app.log')), false);
  await sleep(300);
  assert.equal(serverPid(a.dir), 0);
});

test('no shell: said plainly, nothing started', async t => {
  const a = await app(t);
  const r = await a.start({ shell: null });
  assert.equal(r.ok, false);
  assert.match(r.reason, /Git Bash/);
});

test('stop ends the app: the url no longer answers', { skip }, async t => {
  const a = await app(t);
  const r = await a.start();
  assert.equal(r.ok, true, r.reason);
  assert.equal(A.stop(r.pid), true);
  assert.ok(await until(async () => !(await answers(a.url))));
  assert.ok(await until(() => !A.alive(r.pid) && !A.alive(serverPid(a.dir))));
});

test('the app keeps running after the program that started it ends', { skip }, async t => {
  const a = await app(t);
  const code = `require(${JSON.stringify(require.resolve('../scripts/lib/app-step'))}).start(${JSON.stringify({
    dir: a.dir, cmd: `${NODE} server.js ${a.port}`, url: a.url, log: path.join(a.dir, 'app.log'), shell, everyMs: 100, timeoutMs: 20000,
  })}).then(r => console.log(JSON.stringify(r)));`;
  const p = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 30000 });
  const r = JSON.parse(p.stdout);
  if (r.pid) a.pids.push(r.pid);
  assert.equal(p.status, 0, p.stderr);
  assert.equal(r.ok, true, r.reason);
  assert.ok(await answers(a.url));
});

test('stop and alive ignore a number that is not a process id', () => {
  for (const pid of [0, -1, 1.5, null, undefined, 'x']) {
    assert.equal(A.stop(pid), false, String(pid));
    assert.equal(A.alive(pid), false, String(pid));
  }
});

const FAKE = [
  "const fs = require('fs');",
  "const [cmd, url, file] = process.argv.slice(2);",
  "if (/bad/.test(url)) process.exit(1);",
  "if (/slow/.test(url)) setTimeout(() => {}, 30000);",
  "else fs.writeFileSync(file, cmd + ' ' + url);", ''].join('\n');

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jf shots-'));
  const fake = path.join(dir, 'fake.js');
  fs.writeFileSync(fake, FAKE);
  return { dir, fake, outDir: path.join(dir, 'out', 'shots'), find: () => [process.execPath, fake] };
}
const read = f => fs.readFileSync(f, 'utf8');

test('no Playwright: the note says so and there are no files', async () => {
  const p = project();
  assert.deepEqual(await A.shots({ dir: p.dir, url: 'http://127.0.0.1:1', paths: ['/'], outDir: p.outDir, find: () => null }),
    { files: [], note: 'no screenshots: Playwright not found' });
});

test('with a (fake) Playwright command one file per path is asked for', async () => {
  const p = project();
  const r = await A.shots({ dir: p.dir, url: 'http://127.0.0.1:1/', paths: ['/', '/about?a=1&b=2'], outDir: p.outDir, find: p.find });
  assert.equal(r.note, '');
  assert.deepEqual(r.files, [path.join(p.outDir, 'shot-1.png'), path.join(p.outDir, 'shot-2.png')]);
  assert.equal(read(r.files[0]), 'screenshot http://127.0.0.1:1/');
  assert.equal(read(r.files[1]), 'screenshot http://127.0.0.1:1/about?a=1&b=2');
});

test('no paths means the front page', async () => {
  const p = project();
  const r = await A.shots({ dir: p.dir, url: 'http://127.0.0.1:1', outDir: p.outDir, find: p.find });
  assert.equal(r.files.length, 1);
  assert.equal(read(r.files[0]), 'screenshot http://127.0.0.1:1/');
});

test('a failing or hanging shot is noted and the others are still taken; an old picture is not passed off', async () => {
  const p = project();
  fs.mkdirSync(p.outDir, { recursive: true });
  fs.writeFileSync(path.join(p.outDir, 'shot-1.png'), 'old');
  const r = await A.shots({ dir: p.dir, url: 'http://127.0.0.1:1', paths: ['/bad', '/ok', '/slow'], outDir: p.outDir, find: p.find, timeoutMs: 3000 });
  assert.deepEqual(r.files, [path.join(p.outDir, 'shot-2.png')]);
  assert.match(r.note, /\/bad/);
  assert.match(r.note, /\/slow/);
  assert.equal(fs.existsSync(path.join(p.outDir, 'shot-1.png')), false);
});

test("the project's own Playwright is found and run", async () => {
  const p = project();
  fs.mkdirSync(path.join(p.dir, 'node_modules', '.bin'), { recursive: true });
  fs.mkdirSync(path.join(p.dir, 'node_modules', 'playwright'), { recursive: true });
  // Outside Windows the file in .bin is what runs, so there it is the fake itself.
  fs.writeFileSync(path.join(p.dir, 'node_modules', '.bin', 'playwright'), process.platform === 'win32' ? '#!/bin/sh\n' : `#!/usr/bin/env node\n${FAKE}`, { mode: 0o755 });
  fs.writeFileSync(path.join(p.dir, 'node_modules', 'playwright', 'cli.js'), FAKE);
  const r = await A.shots({ dir: p.dir, url: 'http://127.0.0.1:1', paths: ['/'], outDir: p.outDir });
  assert.equal(r.note, '');
  assert.equal(r.files.length, 1);
});

// A number in a record proves nothing: Windows hands it to another program soon. Only the start time tells them apart.
test('owns: the app this run started is owned', { skip }, async t => {
  const a = await app(t);
  const r = await a.start();
  assert.equal(r.ok, true, r.reason);
  assert.equal(A.owns({ pid: r.pid, at: Date.now() }), true);
});

test('owns: a live process that did not start around the time of the record is not the app', () => {
  const started = Date.now() - process.uptime() * 1000; // this test process
  const owns = at => A.owns({ pid: process.pid, at });
  assert.equal(owns(started + 60000), true, 'recorded a minute after it started');
  assert.equal(owns(started + 50 * 60000), false, 'recorded 50 minutes after it started');
  assert.equal(owns(started - 60000), false, 'recorded before it started');
});

test('owns: false without a record, a record time, a process id or a live process', () => {
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  for (const a of [null, undefined, {}, { pid: process.pid }, { pid: process.pid, at: 'x' }, { pid: 0, at: Date.now() },
    { pid: -1, at: Date.now() }, { pid: gone, at: Date.now() }]) assert.equal(A.owns(a), false, JSON.stringify(a));
});

test('a server that accepts and never answers still has the port: refused, nothing started', { skip }, async t => {
  const a = await app(t);
  const held = [];
  const other = net.createServer(s => { held.push(s); s.on('error', () => {}); });
  await new Promise(r => other.listen(a.port, '127.0.0.1', r));
  t.after(() => { held.forEach(s => s.destroy()); other.close(); });
  const r = await a.start({ timeoutMs: 3000 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /^something already answers at http:\/\/127\.0\.0\.1:\d+; stop it first$/);
  assert.equal(fs.existsSync(path.join(a.dir, 'logs', 'app.log')), false);
});

// Review 2026-12-25: asking whether a process is the app costs seconds on Windows, so the places that only show
// "running" keep the answer for a minute.
test('ownsRecent keeps the answer in a file for a minute, and sees a process that is gone at once', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jf owns-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'app-owns.json');
  const asked = t.mock.method(A, 'owns', () => true);
  const app = { pid: process.pid, at: Date.now() };
  assert.equal(A.ownsRecent(app, file), true);
  assert.equal(A.ownsRecent(app, file), true);
  assert.equal(asked.mock.callCount(), 1, 'the second answer comes from the file');
  // Second review 2026-12-26: this is reached from hooks that are ended after 10 s, so the wait must stay under that.
  assert.ok(asked.mock.calls[0].arguments[1] < 10000, `asked with a wait of ${asked.mock.calls[0].arguments[1]} ms`);
  assert.equal(A.ownsRecent(app, file, 0), true);
  assert.equal(asked.mock.callCount(), 2, 'an answer older than the limit is asked again');
  assert.equal(A.ownsRecent({ pid: 2147483646, at: Date.now() }, file), false, 'a process that is gone');
  assert.equal(A.ownsRecent({ pid: process.pid }, file), false, 'a record with no time');
  assert.equal(asked.mock.callCount(), 2);
});

// First run on Linux (pull request 22): two faults Windows does not show.
test('stop ends a process that is not the first of a group', async () => {
  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  await new Promise(r => child.once('spawn', r));
  assert.equal(A.stop(child.pid), true);
  for (let i = 0; i < 50 && A.alive(child.pid); i++) await new Promise(r => setTimeout(r, 100));
  assert.equal(A.alive(child.pid), false);
});

test('a process that ended but was not yet noticed by its parent does not count as alive', { skip: process.platform === 'win32' && 'Windows keeps no such process' }, async () => {
  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  await new Promise(r => child.once('spawn', r));
  process.kill(child.pid, 'SIGKILL');
  // No await from here: this process cannot take note of its child's end, as when it waits inside spawnSync.
  let dead = false;
  for (let i = 0; i < 50 && !dead; i++) { dead = !A.alive(child.pid); if (!dead) spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 100)']); }
  assert.equal(dead, true);
});

// The caller has just stopped an app on this address: its last process may hold the port a moment longer.
test('freeMs: a port that is let go within the time is waited for, and the app starts', { skip }, async t => {
  const a = await app(t);
  const other = http.createServer((q, res) => { res.statusCode = 500; res.end(); });
  await new Promise(r => other.listen(a.port, '127.0.0.1', r));
  let closed = false;
  const close = () => { if (!closed) { closed = true; other.closeAllConnections(); other.close(); } };
  t.after(close);
  setTimeout(close, 700);
  const r = await a.start({ freeMs: 5000 });
  assert.equal(r.ok, true, r.reason);
  t.after(() => A.stop(r.pid));
});

test('freeMs: a port that stays taken is still refused after the time', { skip }, async t => {
  const a = await app(t);
  const other = http.createServer((q, res) => { res.statusCode = 500; res.end(); });
  await new Promise(r => other.listen(a.port, '127.0.0.1', r));
  t.after(() => { other.closeAllConnections(); other.close(); });
  const began = Date.now();
  const r = await a.start({ freeMs: 600 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /^something already answers at /);
  assert.ok(Date.now() - began >= 600);
});
