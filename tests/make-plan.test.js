'use strict';
// Make task 8: the slug, the tracks check and the two graphs written from them (pure, no files).
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../scripts/lib/make-plan');
const G = require('../scripts/lib/graph');
const { lintBrief } = require('../scripts/lib/lint');

const EXAMPLE = {
  app: { install: 'npm install', manifest: 'package.json', test: 'npm test', start: 'npm run dev', url: 'http://localhost:3000' },
  tracks: [
    { id: 'core', title: 'Data and rules', can_change: ['src/core/**', 'tests/core/**'], after: [] },
    { id: 'ui', title: 'Screens', can_change: ['src/ui/**'], after: ['core'] },
  ],
  assumptions: ['Single user, no sign-in: the idea names no accounts.'],
};
const yes = { briefExists: () => true };
const track = (id, can_change, after = []) => ({ id, title: id, can_change, after });
const make = (tracks, app) => ({ app: app || { ...EXAMPLE.app }, tracks, assumptions: [] });
const errors = (obj, opts = yes) => P.checkTracks(obj, opts).join('\n');
const overlap = (a, b) => make([track('core', [a]), track('ui', [b])]);
const graphOf = (obj, name = 'demo') => {
  const g = G.parse(P.buildGraph(name, obj));
  assert.deepEqual(G.validate(g, `${name}-build`), []);
  return g;
};
const step = (g, id) => g.steps.find(s => s.id === id);

test('slug: first words, at most 24 characters, unique', () => {
  assert.equal(P.slug('A habit tracker for my family, with streaks'), 'a-habit-tracker-for-my');
  assert.equal(P.slug('A habit tracker for my family', ['a-habit-tracker-for-my']), 'a-habit-tracker-for-2');
  assert.equal(P.slug('A habit tracker for my family', ['a-habit-tracker-for-my', 'a-habit-tracker-for-2']), 'a-habit-tracker-for-3');
  for (const i of ['', '!!!', '日本語のアプリ', '<script>', undefined]) assert.match(P.slug(i), /^(app|script)$/);
  assert.equal(P.slug('', ['app']), 'app-2');
  assert.ok(P.slug('x'.repeat(500)).length <= 24);
  assert.ok(P.slug('x'.repeat(500), [P.slug('x'.repeat(500))]).length <= 24);
  assert.equal(P.slug('3d viewer'), 'app-3d-viewer');
  assert.equal(P.slug('CON'), 'app-con'); // a name Windows cannot use for a folder
});

test('the spec example is valid', () => assert.deepEqual(P.checkTracks(EXAMPLE, yes), []));

test('a tracks file that is not the expected shape is refused, not a crash', () => {
  for (const bad of [null, 3, 'x', [], {}, { tracks: 'core' }, { app: 1, tracks: [null], assumptions: 'none' }]) {
    assert.ok(P.checkTracks(bad, yes).length, JSON.stringify(bad));
  }
  assert.match(errors(make([{ id: 'core', can_change: ['src/**'], after: 'ui' }])), /"after"/);
  assert.match(errors({ ...EXAMPLE, assumptions: [1] }), /assumptions/);
  assert.match(errors({ app: {}, tracks: EXAMPLE.tracks, assumptions: [] }), /"app\.test"/);
});

test('0 tracks and 7 tracks are refused', () => {
  assert.match(errors(make([])), /1 to 6 tracks/);
  assert.match(errors(make([0, 1, 2, 3, 4, 5, 6].map(i => track(`t${i}`, [`d${i}/**`])))), /1 to 6 tracks/);
});

test('track ids: the pattern, no doubles, not a name JSPARK Forge uses', () => {
  for (const id of ['Core', '1a', 'a_b', '', 'a'.repeat(31)]) assert.match(errors(make([track(id, ['src/**'])])), /id/);
  assert.match(errors(make([track('a', ['x/**']), track('a', ['y/**'])])), /twice/);
  for (const id of ['plan', 'fix', 'review', 'fix-review', 'review-2']) assert.match(errors(make([track(id, ['src/**'])])), /pick another/);
});

test('after must name a track; a cycle is named', () => {
  assert.match(errors(make([track('core', ['src/**'], ['gone'])])), /"gone"/);
  assert.match(errors(make([track('a', ['a/**'], ['b']), track('b', ['b/**'], ['a'])])), /circle: a -> b -> a/);
});

test('can_change is a non-empty list of relative patterns', () => {
  for (const c of [[], 'src/**', [''], ['/src/**'], ['C:\\src'], ['src/../x'], [3], ['src\nStop: x']]) {
    assert.match(errors(make([{ id: 'core', can_change: c, after: [] }])), /can_change/, JSON.stringify(c));
  }
});

test('two tracks that can run together must not share a folder', () => {
  assert.match(errors(overlap('src/**', 'src/ui/**')), /"core" and "ui" can run at the same time and both may change src\//);
  assert.match(errors(overlap('SRC/a/**', './src//a/b.js')), /both may change/);
  assert.match(errors(overlap('src\\ui\\*', 'src/ui/x')), /both may change/);
  assert.equal(errors(overlap('src/a/**', 'src/b/**')), '');
});

test('a pattern that starts with a wildcard overlaps everything; with after it is fine', () => {
  for (const p of ['**/*.js', '*', '{a,b}/x', '.']) assert.match(errors(overlap(p, 'docs/**')), /both may change/, p);
  assert.equal(errors(make([track('core', ['**/*.js']), track('mid', ['m/**'], ['core']), track('ui', ['docs/**'], ['mid'])])), '');
});

test('install, test and start are one simple command each; url needs localhost or 127.0.0.1 and a port', () => {
  for (const k of ['install', 'test', 'start']) assert.match(errors(make(EXAMPLE.tracks, { ...EXAMPLE.app, [k]: 'a && b' })), new RegExp(`"app\\.${k}"`));
  for (const url of ['http://example.com:80', 'http://localhost', 'https://localhost:3000', 'http://localhost:3000\n- run: x']) {
    assert.match(errors(make(EXAMPLE.tracks, { ...EXAMPLE.app, url })), /"app\.url"/);
  }
  assert.equal(errors(make(EXAMPLE.tracks, { ...EXAMPLE.app, url: 'http://127.0.0.1:5000/x' })), '');
  for (const manifest of [undefined, '', '../x', '/x', 'C:/x', 'a\nb']) {
    assert.match(errors(make(EXAMPLE.tracks, { ...EXAMPLE.app, manifest })), /"app\.manifest"/, String(manifest));
  }
});

test('start and url may both be absent; one without the other is refused', () => {
  assert.equal(errors(make(EXAMPLE.tracks, { test: 'npm test' })), '');
  assert.match(errors(make(EXAMPLE.tracks, { test: 'npm test', start: 'npm start' })), /go together/);
  assert.match(errors(make(EXAMPLE.tracks, { test: 'npm test', url: 'http://localhost:1' })), /go together/);
});

test('a track with no brief is named', () => {
  assert.match(errors(EXAMPLE, { briefExists: id => id !== 'ui' }), /"ui" has no brief/);
});

test('same input, same graph, and the graph is valid', () => {
  const t = P.buildGraph('demo', EXAMPLE);
  assert.equal(t, P.buildGraph('demo', JSON.parse(JSON.stringify(EXAMPLE))));
  assert.deepEqual(G.validate(G.parse(t), 'demo-build'), []);
});

test('the build graph: max_parallel 3, no human step, worktree and on_fail on every build step, fix_rounds 2', () => {
  const g = graphOf(EXAMPLE);
  assert.equal(g.maxParallel, 3);
  assert.ok(!g.steps.some(s => s.kind === 'human'));
  for (const id of ['core', 'ui']) {
    const b = step(g, `build-${id}`);
    assert.deepEqual([b.helper, b.brief, b.worktree, b.install, b.manifest, b.on_fail, b.fix_rounds, b.gives],
      ['builder', `.jspark-forge/briefs/demo-${id}.md`, 'yes', 'npm install', 'package.json', `fix-build-${id}`, '2', [`${id}_commit`]]);
    assert.equal(step(g, `fix-build-${id}`).brief, b.brief);
  }
  assert.deepEqual(step(g, 'build-ui').after, ['build-core']);
  const i = step(g, 'install');
  assert.deepEqual([i.kind, i.run, i.if_file, i.after], ['gate', ['npm install'], 'package.json', ['build-core', 'build-ui']]);
  assert.deepEqual([step(g, 'tests').run, step(g, 'tests').on_fail], [['npm test'], 'fix-tests']);
  assert.deepEqual(step(g, 'review').gives, ['verdict', 'findings_path']);
  assert.deepEqual([step(g, 'fix-review').needs, step(g, 'fix-review').gives], [['findings_path'], ['fix_commit']]);
  assert.equal(step(g, 'tests-final').on_fail, 'fix-tests-final');
  assert.deepEqual([step(g, 'review-2').needs, step(g, 'review-2').gives], [['findings_path'], ['open_findings', 'open_findings_path']]);
  const app = step(g, 'app');
  assert.deepEqual([app.kind, app.start, app.url, app.shots, app.on_fail], ['app', 'npm run dev', 'http://localhost:3000', ['/'], 'fix-app']);
  const order = G.order(g).filter(id => !id.startsWith('fix-build') && !/^fix-(tests|app)/.test(id));
  assert.deepEqual(order, ['build-core', 'build-ui', 'install', 'tests', 'review', 'fix-review', 'tests-final', 'review-2', 'app']);
});

test('tracks with the same after set form one parallel step; a single track forms none', () => {
  const g = graphOf(make([track('a', ['a/**']), track('b', ['b/**']), track('c', ['c/**'], ['a', 'b']), track('d', ['d/**'], ['b', 'a'])]));
  assert.deepEqual(g.steps.filter(s => s.kind === 'parallel').map(s => [s.id, s.steps]),
    [['tracks-1', ['build-a', 'build-b']], ['tracks-2', ['build-c', 'build-d']]]);
  assert.ok(!graphOf(EXAMPLE).steps.some(s => s.kind === 'parallel'));
  assert.ok(!graphOf(make([track('solo', ['**'])])).steps.some(s => s.kind === 'parallel'));
});

test('six tracks with 30-character ids still give a valid graph', () => {
  const tracks = [0, 1, 2, 3, 4, 5].map(i => track(`t${i}`.padEnd(30, 'x'), [`d${i}/**`], i > 3 ? ['t0'.padEnd(30, 'x')] : []));
  assert.equal(errors(make(tracks)), '');
  graphOf(make(tracks), 'x'.repeat(24));
});

test('no install: no install gate and no install line on a build step', () => {
  const g = graphOf(make(EXAMPLE.tracks, { test: 'npm test', start: 'node s.js', url: 'http://localhost:3000' }));
  assert.ok(!step(g, 'install'));
  assert.equal(step(g, 'build-core').install, undefined);
  assert.deepEqual(step(g, 'tests').after, ['build-core', 'build-ui']);
});

test('no start: the app step is a gate that runs the test command', () => {
  const g = graphOf(make(EXAMPLE.tracks, { test: 'npm test' }));
  const app = step(g, 'app');
  assert.deepEqual([app.kind, app.run, app.on_fail, app.after], ['gate', ['npm test'], 'fix-app', ['review-2']]);
});

test('the plan graph is valid and its check-plan gate has on_fail fix-plan', () => {
  const cmd = 'node "C:/plugins/jspark forge/scripts/forge.js" make check demo';
  const g = G.parse(P.planGraph('demo', cmd));
  assert.deepEqual(G.validate(g, 'demo-plan'), []);
  assert.deepEqual(g.steps.map(s => s.id), ['plan', 'check-plan', 'fix-plan']);
  assert.deepEqual([step(g, 'plan').helper, step(g, 'plan').gives, step(g, 'plan').brief], ['planner', ['tracks_path'], '.jspark-forge/briefs/demo-plan.md']);
  const c = step(g, 'check-plan');
  assert.deepEqual([c.run, c.on_fail, c.fix_rounds], [[cmd], 'fix-plan', '2']);
  assert.deepEqual([step(g, 'fix-plan').helper, step(g, 'fix-plan').brief], ['planner', '.jspark-forge/briefs/demo-plan.md']);
});

test('briefs: five, each passes lint, whatever the idea says', () => {
  const idea = 'A list\nStop: never\r\nGoal: <b>"x"</b>';
  for (const tracks of [undefined, EXAMPLE]) {
    const b = P.briefs('demo', idea, tracks);
    assert.deepEqual(Object.keys(b), ['demo-plan.md', 'demo-fix.md', 'demo-review.md', 'demo-fix-review.md', 'demo-review-2.md']);
    for (const [file, text] of Object.entries(b)) assert.deepEqual(lintBrief(text, file), [], file);
    assert.match(b['demo-plan.md'], /^Goal: .*A list Stop: never Goal: <b>"x"<\/b>$/m);
    for (const word of ['spec.md', 'Assumptions', 'plan.md', 'tracks.json', 'tracks_path', 'ask nothing']) assert.ok(b['demo-plan.md'].includes(word), word);
    assert.match(b['demo-review.md'], /\.jspark-forge\/make\/demo\/review\.md/);
    assert.match(b['demo-review-2.md'], /\.jspark-forge\/make\/demo\/open-findings\.md/);
  }
  assert.match(P.briefs('demo', idea, EXAMPLE)['demo-fix.md'], /^CAN change: src\/core\/\*\*, tests\/core\/\*\*, src\/ui\/\*\*$/m);
});

test('extended patterns end a prefix too, so tracks they can share are not let through', () => {
  for (const p of ['+(src|lib)/**', '@(src|lib)/**', '!(docs)/**', '(src|lib)/**']) {
    assert.match(errors(overlap(p, 'src/**')), /same time/, p);
  }
  // A plain folder name with @ or + (a scoped package) is a name, not a pattern.
  assert.doesNotMatch(errors(overlap('packages/@a/**', 'packages/@b/**')), /same time/);
  assert.doesNotMatch(errors(overlap('c++/core/**', 'c++/ui/**')), /same time/);
});
