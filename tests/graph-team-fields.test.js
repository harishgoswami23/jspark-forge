'use strict';
// Expert team (design 2026-12-25): the ten expert helper names, and "- replaces:" on an app step.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../scripts/lib/graph');

const EXPERTS = ['architect', 'security', 'product', 'database', 'qa', 'devops', 'performance', 'ux', 'writer', 'lead'];
const ALL = ['planner', 'reviewer', 'builder', 'checker', ...EXPERTS];
const errs = t => G.validate(G.parse(t), 'g').map(e => e.message);
const ok = t => assert.deepEqual(G.validate(G.parse(t), 'g'), []);
const bad = (t, re) => assert.match(errs(t).join('\n'), re);

const app = (id, extra = '') => `\n## ${id} (app)\n- start: npm start\n- url: http://localhost:3000\n${extra}`;
const gate = (id, extra = '') => `\n## ${id} (gate)\n- run: npm test\n${extra}`;
const TWO_APPS = `# Graph: g\n${app('app')}${gate('test', '- after: app\n')}${app('app-final', '- after: test\n- replaces: app\n')}`;

test('each of the ten new helpers is a valid helper', () => {
  for (const h of EXPERTS) ok(`# Graph: g\n## a (agent)\n- helper: ${h}\n`);
});

test('an unknown helper is still refused, and the message lists the fourteen', () => {
  bad('# Graph: g\n## a (agent)\n- helper: wizard\n', /unknown helper "wizard" \(one of: planner, reviewer, builder, checker, architect,.* lead\)/);
});

test('the three helper messages end with the same list of names, after the words they had before', () => {
  const list = `(one of: ${ALL.join(', ')})`;
  assert.deepEqual(errs('# Graph: g\n## a (agent)\n'), [`step "a" needs "helper:" ${list}`]);
  assert.deepEqual(errs('# Graph: g\n## a (agent)\n- helper: x:y\n'), [`helper "x:y" is not supported in v0.4 ${list}`]);
  assert.deepEqual(errs('# Graph: g\n## a (agent)\n- helper: wizard\n'), [`unknown helper "wizard" ${list}`]);
});

test('the model map knows the fourteen', () => {
  assert.deepEqual([...require('../scripts/lib/tiers').HELPERS].sort(), [...G.HELPERS].sort());
  assert.deepEqual([...G.HELPERS].sort(), [...ALL].sort());
});

test('replaces: valid on an app step that comes after the app it names, directly or through other steps', () => {
  ok(TWO_APPS);
  ok(`# Graph: g\n${app('app')}${app('app-final', '- after: app\n- replaces: app\n')}`);
  // Through a need: the step that gives the field runs after the first app.
  ok(`# Graph: g\n${app('app')}\n## a (agent)\n- helper: qa\n- after: app\n- gives: found\n${app('app-final', '- needs: found\n- replaces: app\n')}`);
});

test('replaces: not on a gate', () => {
  assert.deepEqual(errs(`# Graph: g\n${app('app')}${gate('test', '- after: app\n- replaces: app\n')}`),
    ['"replaces:" belongs to an app step ("test" is gate)']);
});

test('replaces: not a missing step', () => {
  assert.deepEqual(errs(`# Graph: g\n${app('app-final', '- replaces: nothing\n')}`),
    ['app step "app-final": "replaces:" names a missing step "nothing"']);
});

test('replaces: not a gate', () => {
  assert.deepEqual(errs(`# Graph: g\n${gate('test')}${app('app-final', '- after: test\n- replaces: test\n')}`),
    ['app step "app-final": "replaces:" must name another app step ("test" is gate)']);
});

test('replaces: not itself', () => {
  assert.deepEqual(errs(`# Graph: g\n${app('app', '- replaces: app\n')}`), ['app step "app": "replaces:" cannot name itself']);
});

test('replaces: not without an after chain to the app it names; the error sits on the replaces line', () => {
  const t = `# Graph: g\n${app('app')}${app('app-final', '- replaces: app\n')}`;
  assert.deepEqual(G.validate(G.parse(t), 'g'), [{ line: t.split('\n').indexOf('- replaces: app') + 1,
    message: 'app step "app-final": "replaces: app" needs "app" to run first (add it to "after:", directly or through other steps)' }]);
});

test('the five templates still validate', () => {
  const dir = path.join(__dirname, '..', 'templates', 'graphs');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.md'));
  assert.equal(files.length, 5);
  for (const f of files) assert.deepEqual(G.validate(G.parse(fs.readFileSync(path.join(dir, f), 'utf8')), f.slice(0, -3)), [], f);
});

test('nothing added here holds a long dash', () => assert.doesNotMatch(fs.readFileSync(__filename, 'utf8'), /[\u2013\u2014]/));
