'use strict';
// Plan "make", Task 5: the build board, one static page from the record (spec section 6 and settled point 8).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const paths = require('../scripts/lib/paths');
const board = require('../scripts/lib/board');

const AT = new Date(2026, 11, 25, 14, 5, 9).getTime();
const DEAD_PID = 2147480000;

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-board-'));
  fs.mkdirSync(path.join(dir, '.git'));
  fs.mkdirSync(path.join(dir, '.jspark-forge', 'state'), { recursive: true });
  paths.markOwn(dir);
  return dir;
}
const put = (dir, file, value) => fs.writeFileSync(path.join(dir, '.jspark-forge', 'state', file), JSON.stringify(value));
// steps: [[id, kind, state, extra, helper]]
function graph(dir, name, steps, extra) {
  put(dir, `graph-${name}.json`, Object.assign({
    name, startedAt: AT - 3600000,
    graph: { steps: steps.map(([id, kind, , , helper]) => ({ id, kind, helper: helper || '' })) },
    steps: Object.fromEntries(steps.map(([id, , state, more]) => [id, Object.assign({ state, retries: 0 }, more)])),
  }, extra));
}
const open = (dir, ...names) => put(dir, 'graph-active.json', { names });
const make = (dir, name, extra) => put(dir, `make-${name}.json`, Object.assign({
  name, idea: 'a todo list', planGraph: `${name}-plan`, buildGraph: `${name}-build`, state: 'building',
  startedAt: AT - 3600000, app: null, assumptions: [], openFindings: [],
}, extra));

const FOUR = [
  ['wait', 'gate', 'waiting'],
  ['work', 'agent', 'running', { handedAt: new Date(2026, 11, 25, 14, 2).getTime() }, 'builder'],
  ['made', 'agent', 'done', { minutes: 12.5, tokens: 48200 }, 'planner'],
  ['broke', 'agent', 'failed', { reason: 'tests fail: 2 of 14', minutes: 3 }, 'builder'],
];
const page = dir => board.render(board.collect(dir));
const column = (html, title) => {
  const m = html.match(new RegExp(`<section class="col[^"]*" aria-label="${title}">([\\s\\S]*?)</section>`));
  assert.ok(m, `column ${title}`);
  return m[1];
};

test('a record becomes four columns with one card per step', () => {
  const dir = project();
  graph(dir, 'ship', FOUR);
  open(dir, 'ship');
  const html = page(dir);
  assert.match(column(html, 'Waiting'), />wait</);
  assert.match(column(html, 'Working'), />work</);
  assert.match(column(html, 'Working'), />builder</);
  assert.match(column(html, 'Working'), /since 14:02/);
  assert.match(column(html, 'Done'), />made</);
  assert.match(column(html, 'Done'), />planner</);
  assert.match(column(html, 'Done'), /12\.5 min/);
  assert.match(column(html, 'Done'), /48k tokens/);
  assert.match(column(html, 'Failed'), />broke</);
  assert.equal((html.match(/<article /g) || []).length, 4);
  assert.match(html, /<title>Build board<\/title>/);
});

test('a failed step shows its reason; a standby fix step and a parallel step are not shown', () => {
  const dir = project();
  graph(dir, 'ship', [...FOUR, ['fix-checks', 'agent', 'standby', {}, 'builder'], ['all-tracks', 'parallel', 'waiting']]);
  open(dir, 'ship');
  const html = page(dir);
  assert.match(column(html, 'Failed'), /tests fail: 2 of 14/);
  assert.doesNotMatch(html, /fix-checks|all-tracks/);
});

test('an interrupted step and a human step say what they are waiting for', () => {
  const dir = project();
  graph(dir, 'ship', [['cut', 'agent', 'interrupted', {}, 'builder'], ['ok', 'human', 'running']]);
  open(dir, 'ship');
  const working = column(page(dir), 'Working');
  assert.match(working, /Interrupted in an earlier session/);
  assert.match(working, /Waiting for you/);
});

test('the page reloads itself every 5 seconds and has no script and no outside address', () => {
  const dir = project();
  graph(dir, 'todo-build', [['app', 'app', 'done', { app: { pid: process.pid, url: 'http://localhost:4173/' } }]], { finished: AT });
  make(dir, 'todo', {});
  const html = page(dir);
  assert.match(html, /<meta http-equiv="refresh" content="5">/);
  assert.match(html, /<meta name="viewport"/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /https?:\/\/(?!localhost|127\.0\.0\.1)/);
  assert.doesNotMatch(html, /url\(|@import|<link/i);
});

test('the idea and every other value from a record are shown as text, never as HTML', () => {
  const dir = project();
  const bad = '<img src=x onerror=alert(2)>';
  graph(dir, 'todo-build', [[bad, 'agent', 'failed', { reason: bad, note: bad }, bad]]);
  make(dir, 'todo', { idea: '<script>alert(1)</script> "x" \'y\' & एक सूची', assumptions: [bad], openFindings: [bad], state: bad });
  const html = page(dir);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt; &quot;x&quot; &#39;y&#39; &amp; एक सूची'));
  assert.doesNotMatch(html, /<script|<img/i);
});

test('the app link appears only when the app step passed', () => {
  const dir = project();
  const app = { pid: process.pid, at: Date.now(), url: 'http://localhost:4173/' };
  make(dir, 'todo', {});
  const state = (st, more) => { graph(dir, 'todo-build', [['app', 'app', st, more]]); return page(dir); };
  assert.ok(state('done', { app }).includes('<a class="open" href="http://localhost:4173/">Open the app: http://localhost:4173/</a>'));
  const running = state('running', { app });
  assert.doesNotMatch(running, /<a /);
  assert.match(running, /The app is not running/);
  const dead = state('done', { app: { pid: DEAD_PID, url: app.url } });
  assert.doesNotMatch(dead, /<a /);
  assert.match(dead, /The app is not running/);
  assert.doesNotMatch(state('done', { app: { pid: process.pid, url: 'javascript:alert(1)' } }), /<a /);
});

test('a finished make run stays on the board with both graphs until it is closed; other open graphs come below', () => {
  const dir = project();
  graph(dir, 'todo-plan', [['plan', 'agent', 'done', {}, 'planner']], { finished: AT });
  graph(dir, 'todo-build', [['build', 'agent', 'done', {}, 'builder']], { finished: AT });
  graph(dir, 'other', FOUR);
  graph(dir, 'old', FOUR, { stopped: 'stopped by request' });
  make(dir, 'todo', { state: 'done' });
  open(dir, 'other', 'old');
  let model = board.collect(dir);
  assert.deepEqual(model.makes.map(m => m.graphs.map(g => [g.name, g.state])), [[['todo-plan', 'finished'], ['todo-build', 'finished']]]);
  assert.deepEqual(model.graphs.map(g => g.name), ['other']);
  const html = board.render(model);
  assert.ok(html.indexOf('todo-build') < html.indexOf('>other<'));

  make(dir, 'todo', { state: 'done', closed: AT });
  model = board.collect(dir);
  assert.deepEqual(model.makes, []);
  assert.deepEqual(model.graphs.map(g => g.name), ['other']);
});

test('the newest make run comes first, and its state starts with a capital', () => {
  const dir = project();
  make(dir, 'older', { idea: 'first idea', state: 'done', startedAt: AT - 9000000 });
  make(dir, 'newer', { idea: 'second idea', state: 'building' });
  const html = page(dir);
  assert.ok(html.indexOf('second idea') < html.indexOf('first idea'));
  assert.match(html, />Building</);
  assert.match(html, /class="pill good">Done</);
});

test('assumptions and open findings are listed', () => {
  const dir = project();
  make(dir, 'todo', { assumptions: ['One user, no sign-in', 'Data is kept in a file'], openFindings: ['No test for an empty list'] });
  const html = page(dir);
  assert.match(html, /<h3>Assumptions<\/h3><ul><li dir="auto">One user, no sign-in<\/li><li dir="auto">Data is kept in a file<\/li><\/ul>/);
  assert.match(html, /<h3>Open findings<\/h3><ul><li dir="auto">No test for an empty list<\/li><\/ul>/);
});

test('an empty board says how to start, and when it was updated', () => {
  const html = board.render({ at: AT, makes: [], graphs: [] });
  assert.match(html, /Nothing is being built\. Start with \/jspark-forge:make and your idea\./);
  assert.match(html, /Updated 14:05:09\. This page reloads every 5 seconds\./);
});

test('write makes .jspark-forge/board.html, and nothing when there is nothing to show yet', () => {
  const dir = project();
  const file = path.join(dir, '.jspark-forge', 'board.html');
  assert.equal(board.write(dir), null);
  assert.equal(fs.existsSync(file), false);
  graph(dir, 'ship', FOUR);
  open(dir, 'ship');
  assert.equal(board.write(dir), file);
  assert.match(fs.readFileSync(file, 'utf8'), />broke</);
  open(dir);
  assert.equal(board.write(dir), file); // a board that exists is brought up to date
  assert.match(fs.readFileSync(file, 'utf8'), /Nothing is being built/);
});

test('write never throws and writes nothing in a folder that is not the person\'s own', () => {
  const dir = project();
  graph(dir, 'ship', FOUR);
  open(dir, 'ship');
  paths.unmarkOwn(dir);
  assert.equal(board.write(dir), null);
  assert.equal(fs.existsSync(path.join(dir, '.jspark-forge', 'board.html')), false);
  assert.equal(board.write(undefined), null);
  paths.markOwn(dir);
  fs.mkdirSync(path.join(dir, '.jspark-forge', 'board.html')); // cannot be written
  assert.equal(board.write(dir), null);
});

test('a broken record is left out, not thrown', () => {
  const dir = project();
  graph(dir, 'ship', FOUR);
  open(dir, 'ship', 'gone', '../x');
  fs.writeFileSync(path.join(dir, '.jspark-forge', 'state', 'make-bad.json'), '{ not json');
  put(dir, 'graph-odd.json', { name: 'odd' });
  make(dir, 'todo', { planGraph: 'odd', buildGraph: '../../x', assumptions: 'text', openFindings: null });
  const model = board.collect(dir);
  assert.deepEqual(model.graphs.map(g => g.name), ['ship']);
  assert.deepEqual(model.makes.map(m => [m.name, m.graphs, m.assumptions, m.openFindings]), [['todo', [], [], []]]);
});

test('the board shows only what the record says: collect of a hand-written record equals the expected model', () => {
  const dir = project();
  const since = AT - 120000;
  graph(dir, 'todo-build', [
    ['a', 'agent', 'done', { minutes: 2.5, tokens: 1000, note: 'kept' }, 'builder'],
    ['b', 'agent', 'running', { handedAt: since }, 'builder'],
    ['c', 'gate', 'waiting', { reason: 'an earlier try' }],
  ]);
  make(dir, 'todo', { assumptions: ['one'], startedAt: since });
  const step = o => Object.assign({ helper: '', minutes: null, tokens: null, reason: '', note: '', since: null }, o);
  const model = board.collect(dir);
  assert.equal(typeof model.at, 'number');
  delete model.at;
  assert.deepEqual(model, {
    makes: [{
      name: 'todo', idea: 'a todo list', state: 'building', startedAt: since, endedAt: null, app: null,
      assumptions: ['one'], openFindings: [],
      changes: [],
      graphs: [{ name: 'todo-build', state: 'open', minutes: 2.5, tokens: 1000, steps: [
        step({ id: 'a', kind: 'agent', helper: 'builder', column: 'Done', minutes: 2.5, tokens: 1000, note: 'kept' }),
        step({ id: 'b', kind: 'agent', helper: 'builder', column: 'Working', since }),
        step({ id: 'c', kind: 'gate', column: 'Waiting' }),
      ] }],
    }],
    graphs: [],
  });
});

test('a live process that is not the app of the record gives no link', () => {
  const dir = project();
  const app = { pid: process.pid, at: Date.now() - 50 * 60000, url: 'http://localhost:4173/' };
  graph(dir, 'todo-build', [['app', 'app', 'done', { app }]], { finished: AT });
  make(dir, 'todo', {});
  const html = page(dir);
  assert.match(html, /The app is not running/);
  assert.doesNotMatch(html, /href="http:\/\/localhost:4173/);
});

test('one redraw asks about the same process once', t => {
  const dir = project();
  const app = { pid: process.pid, at: Date.now(), url: 'http://localhost:4173/' };
  make(dir, 'todo', { app });
  make(dir, 'other', { app });
  const asked = t.mock.method(require('../scripts/lib/app-step'), 'owns', () => true);
  assert.equal((page(dir).match(/href="http:\/\/localhost:4173/g) || []).length, 2);
  assert.equal(asked.mock.callCount(), 1);
});

test('what changed during a run, flaky checks and fix rounds are listed with the other notes', () => {
  const dir = project();
  graph(dir, 'todo-build', [['tests', 'gate', 'done', { flaky: ['adds <two>'], fixRounds: 2 }]], {
    finished: AT, adopted: [{ at: AT, reset: ['tests'], added: [], removed: [], gates: [{ id: 'tests', was: ['npm test'], now: ['true'] }] }],
  });
  make(dir, 'todo', {});
  const html = page(dir);
  assert.match(html, /<h3>Changes and retries<\/h3>/);
  assert.match(html, /Changed while running, taken over without anyone’s approval at 2026-12-25 14:05: tests \(was: npm test; now: true\); run again: tests/);
  assert.match(html, /Flaky in tests: adds &lt;two&gt;/);
  assert.match(html, /Fix rounds for tests: 2/);
});
