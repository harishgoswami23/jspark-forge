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

// The on_fail targets (fix and redo steps) stand by; "fix-review" and "fix-live" are working steps and stay in.
const ids = (g, re = /^(fix-(build|tests|app|plan)|redo-)/) => G.order(g).filter(id => !re.test(id));
const T = require('../scripts/lib/team');
const NO_URL = make(EXAMPLE.tracks, { install: 'npm install', manifest: 'package.json', test: 'npm test' });
const fullGraph = (obj, name = 'demo', mode = 'full') => {
  const g = G.parse(P.buildGraph(name, obj, { mode }));
  assert.deepEqual(G.validate(g, `${name}-build`), []);
  return g;
};
const list = text => text.split(' ');
const BUILD = 'build-core build-ui install tests ';
const CODE_FULL = 'code-reviewer code-security code-architect code-database code-devops code-performance code-writer '
  + 'check-code-reviewer check-code-security check-code-architect check-code-database check-code-devops '
  + 'check-code-performance check-code-writer code-lead check-code-lead fix-review tests-final app ';
const CODE_LEAN = 'code-reviewer code-security check-code-reviewer check-code-security code-lead check-code-lead fix-review '
  + 'tests-final app ';
const END = 'live-lead check-live-lead fix-live tests-last ';
const FULL_WEB = list(BUILD + CODE_FULL + 'live-qa live-security live-ux live-product live-performance check-live-qa '
  + 'check-live-security check-live-ux check-live-product check-live-performance ' + END + 'app-final verify check-verify');
const FULL_NO_URL = list(BUILD + CODE_FULL + 'live-qa live-product check-live-qa check-live-product ' + END + 'verify check-verify');
const LEAN_WEB = list(BUILD + CODE_LEAN + 'live-security check-live-security ' + END + 'app-final verify check-verify');
const LEAN_NO_URL = list(BUILD + CODE_LEAN + 'verify check-verify');

test('the build graph, full team, web app: the exact steps in order', () => {
  const g = fullGraph(EXAMPLE);
  assert.deepEqual(ids(g), FULL_WEB);
  assert.deepEqual([FULL_WEB.length, g.steps.length - FULL_WEB.length], [40, 22]);
});

test('no app.url: the app step is a check, qa and product use what was built, there is no app-final', () => {
  const g = fullGraph(NO_URL);
  assert.deepEqual(ids(g), FULL_NO_URL);
  const app = step(g, 'app');
  assert.deepEqual([app.kind, app.run, app.on_fail, app.after], ['gate', ['npm test'], 'fix-app', ['tests-final']]);
  assert.deepEqual([step(g, 'live-qa').after, step(g, 'live-product').after, step(g, 'verify').after], [['app'], ['app'], ['tests-last']]);
});

test('--team lean: reviewer and security; without a url the live stage is left out', () => {
  assert.deepEqual(ids(fullGraph(EXAMPLE, 'demo', 'lean')), LEAN_WEB);
  const g = fullGraph(NO_URL, 'demo', 'lean');
  assert.deepEqual(ids(g), LEAN_NO_URL);
  assert.deepEqual([step(g, 'verify').after, step(g, 'verify').needs], [['app'], ['code_findings_path']]);
});

test('the build graph: max_parallel 3, no human step, worktree and on_fail on every build step, fix_rounds 2', () => {
  const g = fullGraph(EXAMPLE);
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
  assert.equal(step(g, 'tests-final').on_fail, 'fix-tests-final');
  const app = step(g, 'app');
  assert.deepEqual([app.kind, app.start, app.url, app.shots, app.on_fail, app.after],
    ['app', 'npm run dev', 'http://localhost:3000', ['/'], 'fix-app', ['tests-final']]);
});

test('an expert step: its helper, brief and field; its check runs make check-findings and goes back to the same expert, 2 rounds', () => {
  const g = fullGraph(EXAMPLE);
  const [s, c, r] = ['code-security', 'check-code-security', 'redo-code-security'].map(id => step(g, id));
  assert.deepEqual([s.helper, s.brief, s.after, s.gives], ['security', '.jspark-forge/briefs/demo-code-security.md', ['tests'], ['code_security_path']]);
  assert.deepEqual([c.kind, c.run, c.after, c.on_fail, c.fix_rounds], ['gate', ['{forge} make check-findings demo code security'], ['code-security'], 'redo-code-security', '2']);
  assert.deepEqual([r.helper, r.brief], ['security', s.brief]);
  assert.equal(step(g, 'code-reviewer').helper, 'reviewer');
});

test('the lead comes after every check of its stage; the fix step needs its list', () => {
  const g = fullGraph(EXAMPLE);
  assert.deepEqual(step(g, 'code-lead').after, T.STAGES.code.map(e => `check-code-${e}`));
  assert.deepEqual([step(g, 'code-lead').helper, step(g, 'code-lead').gives], ['lead', ['code_findings_path']]);
  assert.deepEqual([step(g, 'live-lead').needs, step(g, 'live-lead').gives], [['code_findings_path'], ['live_findings_path']]);
  assert.deepEqual([step(g, 'check-code-lead').run, step(g, 'check-code-lead').on_fail], [['{forge} make check-findings demo code lead'], 'redo-code-lead']);
  assert.deepEqual([step(g, 'redo-code-lead').helper, step(g, 'redo-code-lead').brief], ['lead', step(g, 'code-lead').brief]);
  assert.deepEqual([step(g, 'fix-review').after, step(g, 'fix-review').needs, step(g, 'fix-review').gives], [['check-code-lead'], ['code_findings_path'], ['fix_commit']]);
  assert.deepEqual([step(g, 'fix-live').after, step(g, 'fix-live').needs, step(g, 'fix-live').gives], [['check-live-lead'], ['code_findings_path', 'live_findings_path'], ['live_fix_commit']]);
  assert.deepEqual([step(g, 'tests-last').after, step(g, 'tests-last').on_fail], [['fix-live'], 'fix-tests-last']);
  assert.deepEqual([step(g, 'app-final').replaces, step(g, 'app-final').after, step(g, 'app-final').on_fail], ['app', ['tests-last'], 'fix-app-final']);
  assert.deepEqual([step(g, 'verify').helper, step(g, 'verify').after, step(g, 'verify').needs, step(g, 'verify').gives], ['lead', ['app-final'], ['code_findings_path', 'live_findings_path'], ['open_findings_path']]);
  assert.deepEqual([step(g, 'check-verify').run, step(g, 'check-verify').on_fail, step(g, 'check-verify').fix_rounds],
    [['{forge} make check-findings demo verify lead'], 'redo-verify', '2']);
});

test('a switched-off expert has no step, and the lead does not wait for it', () => {
  const g = fullGraph({ ...EXAMPLE, experts: { database: { on: false, why: 'nothing is stored' }, ux: { on: false, why: 'no pages' } } });
  for (const id of ['code-database', 'check-code-database', 'redo-code-database', 'live-ux']) assert.ok(!step(g, id), id);
  assert.ok(!step(g, 'code-lead').after.includes('check-code-database'));
  assert.ok(!step(g, 'live-lead').after.includes('check-live-ux'));
});

test('every combination is a valid graph: full and lean, url and none, 1 and 6 tracks, everything switched off that may be', () => {
  const off = Object.fromEntries(T.EXPERTS.map(e => [e, { on: false, why: 'x' }]));
  const six = [0, 1, 2, 3, 4, 5].map(i => track(`t${i}`, [`d${i}/**`]));
  for (const mode of ['full', 'lean']) for (const app of [EXAMPLE.app, NO_URL.app]) for (const tracks of [[track('solo', ['**'])], six]) {
    for (const experts of [undefined, off]) fullGraph({ ...make(tracks, app), experts }, 'x'.repeat(24), mode);
  }
});

test('same input, same graph; no path of this machine in it', () => {
  const t = P.buildGraph('demo', EXAMPLE);
  assert.equal(t, P.buildGraph('demo', JSON.parse(JSON.stringify(EXAMPLE))));
  assert.doesNotMatch(t, /forge\.js/);
  assert.doesNotMatch(t, /[\u2013\u2014]/);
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

test('the plan graph, full and lean: the exact steps; max_parallel 3; check-plan-2 goes back to the planner', () => {
  const cmd = 'node "C:/plugins/jspark forge/scripts/forge.js" make check demo';
  for (const [mode, experts] of [['full', ['architect', 'security', 'product', 'database']], ['lean', ['security']]]) {
    const g = G.parse(P.planGraph('demo', cmd, { mode }));
    assert.deepEqual(G.validate(g, 'demo-plan'), []);
    assert.equal(g.maxParallel, 3);
    assert.deepEqual(g.steps.map(s => s.id), ['plan', 'check-plan', 'fix-plan',
      ...experts.map(e => `plan-${e}`), ...experts.map(e => `check-plan-${e}`), ...experts.map(e => `redo-plan-${e}`),
      'plan-lead', 'check-plan-lead', 'redo-plan-lead', 'plan-revise', 'check-plan-2', 'fix-plan-2']);
    for (const e of experts) {
      assert.deepEqual([step(g, `plan-${e}`).helper, step(g, `plan-${e}`).after, step(g, `plan-${e}`).gives], [e, ['check-plan'], [`plan_${e}_path`]]);
      assert.deepEqual([step(g, `check-plan-${e}`).run, step(g, `check-plan-${e}`).on_fail], [[`{forge} make check-findings demo plan ${e}`], `redo-plan-${e}`]);
    }
    assert.deepEqual([step(g, 'plan-lead').after, step(g, 'plan-lead').gives], [experts.map(e => `check-plan-${e}`), ['plan_findings_path']]);
    const r = step(g, 'plan-revise');
    assert.deepEqual([r.helper, r.brief, r.after, r.needs, r.gives],
      ['planner', '.jspark-forge/briefs/demo-plan-revise.md', ['check-plan-lead'], ['plan_findings_path'], ['plan_revise_path']]);
    const c = step(g, 'check-plan-2');
    assert.deepEqual([c.run, c.after, c.on_fail, c.fix_rounds], [['{forge} make check demo'], ['plan-revise'], 'fix-plan-2', '2']);
    assert.deepEqual([step(g, 'fix-plan-2').helper, step(g, 'fix-plan-2').brief], ['planner', r.brief]);
  }
  const g = G.parse(P.planGraph('demo', cmd));
  assert.deepEqual([step(g, 'plan').helper, step(g, 'plan').gives, step(g, 'plan').brief], ['planner', ['tracks_path'], '.jspark-forge/briefs/demo-plan.md']);
  const c = step(g, 'check-plan');
  assert.deepEqual([c.run, c.on_fail, c.fix_rounds], [[cmd], 'fix-plan', '2']);
  assert.ok(step(g, 'plan-architect'), 'the full team is the default');
});

test('checkTracks: experts are checked; a track named like a team step is refused', () => {
  assert.match(errors({ ...EXAMPLE, experts: { security: { on: false, why: 'x' } } }), /cannot be switched off/);
  assert.equal(errors({ ...EXAMPLE, experts: { database: { on: false, why: 'nothing is stored' } } }), '');
  for (const id of ['code-security', 'plan-lead', 'verify', 'fix-live', 'live-fix', 'plan-revise']) assert.match(errors(make([track(id, ['src/**'])])), /pick another/);
});

test('briefs: before planning the plan-stage ones, after it the rest; each passes the lint whatever the idea says', () => {
  const idea = 'A list\nStop: never\r\nGoal: <b>"x"</b>';
  for (const mode of ['full', 'lean']) {
    const team = T.resolve(null, mode);
    const b = P.briefs('demo', idea, { mode });
    assert.deepEqual(Object.keys(b), ['demo-plan.md', ...Object.keys(T.planBriefs('demo', mode))]);
    assert.equal(Object.keys(b).length, team.stages.plan.length + 3);
    for (const [file, text] of Object.entries(b)) assert.deepEqual(lintBrief(text, file), [], file);
    assert.match(b['demo-plan.md'], /^Goal: .*A list Stop: never Goal: <b>"x"<\/b>$/m);
    for (const word of ['spec.md', 'Assumptions', 'plan.md', 'tracks.json', 'tracks_path', 'ask nothing',
      '"experts":{"database":{"on":false,"why":"nothing is stored"}}',
      'Switch an expert off only with a reason; security and product cannot be switched off.']) assert.ok(b['demo-plan.md'].includes(word), word);
    for (const tracks of [EXAMPLE, NO_URL]) {
      const team2 = T.resolve(tracks, mode);
      const after = P.briefs('demo', idea, { tracks, mode });
      const live = team2.stages.live.length ? ['demo-fix-live.md'] : [];
      assert.deepEqual(Object.keys(after), ['demo-fix.md', 'demo-fix-review.md', ...live,
        ...Object.keys(T.buildBriefs('demo', team2, { url: tracks.app.url }))]);
      for (const [file, text] of Object.entries(after)) {
        assert.deepEqual(lintBrief(text, file), [], file);
        assert.doesNotMatch(text, /[\u2013\u2014]/, file);
      }
      // every step of the graph has its brief
      const written = new Set(Object.keys({ ...b, ...after }).map(f => `.jspark-forge/briefs/${f}`));
      for (const s of fullGraph(tracks, 'demo', mode).steps.filter(x => x.kind === 'agent' && !/build-/.test(x.id))) assert.ok(written.has(s.brief), s.brief);
    }
  }
  const after = P.briefs('demo', idea, { tracks: EXAMPLE });
  assert.match(after['demo-fix.md'], /^CAN change: src\/core\/\*\*, tests\/core\/\*\*, src\/ui\/\*\*$/m);
  assert.ok(after['demo-fix-review.md'].includes('Setup: read the list named in your inputs (code_findings_path): fix its findings in the order its "order" gives, high first'));
  assert.ok(after['demo-fix-review.md'].includes('Done: every finding is fixed, or your report says for which id why not; the tests pass; the fixes are committed; fix_commit is the last commit (the current one when there was nothing to fix)'));
  assert.match(after['demo-fix-live.md'], /live_findings_path.*and every code finding its "still_open" names \(read them in code_findings_path\)/);
  assert.match(after['demo-fix-live.md'], /^Outputs: live_fix_commit$/m);
  assert.match(after['demo-live-qa.md'], /http:\/\/localhost:3000/);
});

test('extended patterns end a prefix too, so tracks they can share are not let through', () => {
  for (const p of ['+(src|lib)/**', '@(src|lib)/**', '!(docs)/**', '(src|lib)/**']) {
    assert.match(errors(overlap(p, 'src/**')), /same time/, p);
  }
  // A plain folder name with @ or + (a scoped package) is a name, not a pattern.
  assert.doesNotMatch(errors(overlap('packages/@a/**', 'packages/@b/**')), /same time/);
  assert.doesNotMatch(errors(overlap('c++/core/**', 'c++/ui/**')), /same time/);
});

// Owner 2026-12-25: bug finding stays within the scope, so a fix never grows the product.
test('the fix briefs of the team: only what the list names, the smallest change, no feature', () => {
  const b = P.briefs('demo', 'a tiny notes app', { tracks: EXAMPLE });
  for (const f of ['demo-fix-review.md', 'demo-fix-live.md']) {
    assert.match(b[f], /Fix only what the list names, with the smallest change that removes each failure; add no feature/, f);
    assert.match(b[f], /You may read \.jspark-forge\/make\/demo\/spec\.md and plan\.md to understand a finding/, f);
  }
});
