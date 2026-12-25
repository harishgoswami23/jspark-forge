'use strict';
// Make (design 2026-12-25): the graph file fields for app steps, working copies and fix rounds.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../scripts/lib/graph');

const ok = t => assert.deepEqual(G.validate(G.parse(t), 'g'), []);
const bad = (t, re) => assert.match(G.validate(G.parse(t), 'g').map(e => e.message).join('\n'), re);
// The one error message matching re sits on the line that holds `text`.
const at = (t, re, text) => {
  const hit = G.validate(G.parse(t), 'g').find(e => re.test(e.message));
  assert.ok(hit, `no error matches ${re}`);
  assert.equal(hit.line, t.split('\n').findIndex(l => l.includes(text)) + 1, hit.message);
};

const APP = `# Graph: g

## app (app)
- start: npm run dev
- url: http://localhost:3000
`;

const TREE = `# Graph: g

## build (agent)
- helper: builder
- worktree: yes
- install: npm ci
- manifest: package.json
`;

const FIX = `# Graph: g

## test (gate)
- run: npm test
- on_fail: fix
- fix_rounds: 2

## fix (agent)
- helper: builder
`;

const GATE = `# Graph: g

## install (gate)
- run: npm ci
- if_file: package.json
`;

test('app is a kind, and the unknown-kind message lists it', () => {
  assert.ok(G.KINDS.has('app'));
  bad(APP.replace('(app)', '(server)'), /unknown kind "server" \(agent, parallel, gate, human or app\)/);
});

test('an app step with start and url is valid; shots default to none in the file', () => {
  ok(APP);
  assert.deepEqual(G.parse(APP).steps[0].shots, []);
  ok(APP.replace('localhost:3000', '127.0.0.1:8080/health'));
});

test('shots is a list of paths: each starts with /, at most 8', () => {
  const t = `${APP}- shots: /, /about\n`;
  ok(t);
  assert.deepEqual(G.parse(t).steps[0].shots, ['/', '/about']);
  at(`${APP}- shots: /, about\n`, /shots/, '- shots:');
  bad(`${APP}- shots: ${Array.from({ length: 9 }, (_, i) => `/p${i}`).join(', ')}\n`, /at most 8/);
});

test('an app step needs start and url', () => {
  bad(APP.replace(/- url:.*\n/, ''), /app step "app" needs "url:"/);
  bad(APP.replace(/- start:.*\n/, ''), /app step "app" needs "start:"/);
});

test('url must be http://localhost or http://127.0.0.1 with a port', () => {
  for (const u of ['http://localhost', 'https://localhost:3000', 'http://example.com:80']) bad(APP.replace('http://localhost:3000', u), /url/);
  at(APP.replace('http://localhost:3000', 'http://localhost'), /url/, '- url:');
});

test('start is one simple command', () => {
  bad(APP.replace('npm run dev', 'npm run dev && echo x'), /one simple command/);
  at(APP.replace('npm run dev', 'npm run dev | tee x'), /one simple command/, '- start:');
});

test('isSimple is the gate command rule', () => {
  assert.equal(G.isSimple('npm test'), true);
  for (const c of ['', 'a; b', 'a & b', 'a | b', 'a > f', 'a < f', 'a `b`', 'a $(b)', 'a  b', 'a\tb', 'x'.repeat(201)]) assert.equal(G.isSimple(c), false, JSON.stringify(c));
});

test('worktree, install and manifest belong to an agent step, install and manifest together', () => {
  ok(TREE);
  assert.equal(G.parse(TREE.replace('worktree: yes', 'worktree: YES')).steps[0].worktree, 'yes');
  ok(TREE.replace(/- install:.*\n- manifest:.*\n/, ''));
  bad(`${APP}- worktree: yes\n`, /"worktree:" belongs to an agent step/);
  bad(TREE.replace('worktree: yes', 'worktree: maybe'), /"worktree:" must be yes or no/);
  bad(TREE.replace('worktree: yes', 'worktree: no'), /need "worktree: yes"/);
  bad(TREE.replace(/- manifest:.*\n/, ''), /"install:" and "manifest:" go together/);
  bad(TREE.replace(/- install:.*\n/, ''), /"install:" and "manifest:" go together/);
  at(TREE.replace('npm ci', 'npm ci && echo x'), /one simple command/, '- install:');
  for (const p of ['../package.json', 'a/../../x', '/etc/x', 'C:\\x', '']) at(TREE.replace('manifest: package.json', `manifest: ${p}`), /"manifest:" must be/, '- manifest:');
});

test('on_fail belongs to a gate, an app step or an agent step with a working copy', () => {
  ok(FIX);
  ok(`${APP}- on_fail: fix\n\n## fix (agent)\n- helper: builder\n`);
  ok(`${TREE}- on_fail: fix\n\n## fix (agent)\n- helper: builder\n`);
  bad(`${TREE.replace(/- worktree:.*\n- install:.*\n- manifest:.*\n/, '')}- on_fail: fix\n\n## fix (agent)\n- helper: builder\n`, /"on_fail:" belongs to/);
});

test('on_fail names an agent step that nothing else uses', () => {
  bad(FIX.replace('on_fail: fix', 'on_fail: nope'), /on_fail.*missing step "nope"/);
  bad(FIX.replace('on_fail: fix', 'on_fail:'), /on_fail.*missing step ""/);
  bad(`${FIX.replace('on_fail: fix', 'on_fail: other')}\n## other (gate)\n- run: npm test\n`, /"other" is not an agent step/);
  for (const line of ['- needs: x', '- gives: y', '- after: test', '- worktree: yes', '- on_fail: fix']) bad(`${FIX}${line}\n`, /fix step "fix" cannot have/);
  bad(`${FIX}\n## both (parallel)\n- steps: fix\n`, /"fix" is in a parallel/);
  bad(`${FIX}\n## last (human)\n- say: check it\n- after: fix\n`, /"fix" is named in "after:"/);
  bad(`${FIX}\n## test-2 (gate)\n- run: npm run lint\n- on_fail: fix\n`, /named by more than one "on_fail:"/);
});

test('fix_rounds is 1 to 3 and needs on_fail', () => {
  for (const v of ['1', '3']) ok(FIX.replace('fix_rounds: 2', `fix_rounds: ${v}`));
  for (const v of ['0', '4', 'x', '']) bad(FIX.replace('fix_rounds: 2', `fix_rounds: ${v}`), /fix_rounds must be a whole number from 1 to 3/);
  bad(FIX.replace('- on_fail: fix\n', ''), /"fix_rounds:" needs "on_fail:"/);
});

test('fixSteps is the set of steps named by on_fail', () => {
  assert.deepEqual([...G.fixSteps(G.parse(FIX))], ['fix']);
  assert.equal(G.fixSteps(G.parse(APP)).size, 0);
  assert.deepEqual(G.deps(G.parse(FIX)).get('fix'), []);
});

test('if_file belongs to a gate and stays inside the project', () => {
  ok(GATE);
  bad(GATE.replace('package.json', '../x'), /if_file/);
  at(GATE.replace('package.json', '/x'), /if_file/, '- if_file:');
  bad(`${APP}- if_file: package.json\n`, /"if_file:" belongs to a gate step/);
});

test('the five templates still validate and parse to the same steps', () => {
  const dir = path.join(__dirname, '..', 'templates', 'graphs');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.md'));
  assert.equal(files.length, 5);
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const g = G.parse(text);
    assert.deepEqual(G.validate(g, g.name), [], f);
    assert.deepEqual(g.steps.map(s => s.id), [...text.matchAll(/^## (\S+) \(/gm)].map(m => m[1]), f);
  }
});
