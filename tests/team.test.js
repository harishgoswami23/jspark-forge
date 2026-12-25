'use strict';
// The expert team (plan 2026-12-25, Task 1): who works on a run, and the team's briefs.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../scripts/lib/team');
const { lintBrief } = require('../scripts/lib/lint');

const TRACKS = [{ id: 'core', title: 'Core', can_change: ['src/**'], after: [] }];
const WEB = { app: { install: 'npm install', manifest: 'package.json', test: 'npm test', start: 'npm start', url: 'http://localhost:3000' }, tracks: TRACKS };
const NO_URL = { app: { test: 'npm test' }, tracks: TRACKS };
const at = '.jspark-forge/make/demo';
const file = base => `${at}/findings/${base}.json`;
const flat = text => text.replace(/\s+/g, ' ');
const build = (tracks, mode = 'full') => T.buildBriefs('demo', T.resolve(tracks, mode), { url: tracks.app.url });

test('the shared names', () => {
  assert.deepEqual(T.EXPERTS, ['architect', 'database', 'qa', 'devops', 'performance', 'ux', 'writer']);
  assert.deepEqual(T.ALWAYS, ['security', 'product', 'lead']);
  assert.deepEqual(T.MODES, ['full', 'lean']);
  assert.deepEqual(T.WORD, { plan: 'plan', code: 'code', live: 'in use' });
  assert.deepEqual(T.STAGES, {
    plan: ['architect', 'security', 'product', 'database'],
    code: ['reviewer', 'security', 'architect', 'database', 'devops', 'performance', 'writer'],
    live: ['qa', 'security', 'ux', 'product', 'performance'],
  });
});

test('full team, web app: every stage in order, nothing off', () => {
  const t = T.resolve(WEB, 'full');
  assert.equal(t.mode, 'full');
  assert.deepEqual(t.stages, T.STAGES); assert.deepEqual(t.off, []); assert.deepEqual(t.notes, []);
});

test('no app.url: security, ux and performance leave the live stage, each with its reason; qa gets a note', () => {
  const t = T.resolve(NO_URL, 'full');
  assert.deepEqual(t.stages.live, ['qa', 'product']);
  assert.deepEqual(t.off.map(o => `${o.expert}/${o.stage}`), ['security/live', 'ux/live', 'performance/live']);
  assert.deepEqual(t.off.map(o => o.why), ['no app.url: there is nothing running to probe',
    'no app.url: there is no page to look at', 'no app.url: there is no address to time']);
  assert.deepEqual(t.notes, ['qa: no browser cases, there is no app.url']);
});

test('lean: reviewer and security; no live stage without a url', () => {
  assert.deepEqual(T.resolve(WEB, 'lean').stages, { plan: ['security'], code: ['reviewer', 'security'], live: ['security'] });
  assert.deepEqual(T.resolve(NO_URL, 'lean').stages.live, []);
  assert.ok(T.resolve(WEB, 'lean').off.every(o => o.why === 'switched off by --team lean'));
  assert.ok(T.resolve(WEB, 'lean').off.some(o => o.expert === 'product' && o.stage === 'live'));
  assert.equal(T.resolve(NO_URL, 'lean').off.find(o => o.expert === 'security').why, 'no app.url: there is nothing running to probe');
  assert.deepEqual(T.resolve(NO_URL, 'lean').notes, []);
});

test('the planner switches an expert off: left out of code and live, still on the plan, the reason kept', () => {
  const t = T.resolve({ ...WEB, experts: { database: { on: false, why: 'nothing is stored' }, writer: { on: false, why: 'README only' } } }, 'full');
  assert.ok(t.stages.plan.includes('database')); assert.ok(!t.stages.code.includes('database')); assert.ok(!t.stages.code.includes('writer'));
  assert.deepEqual(t.off.find(o => o.expert === 'writer'), { expert: 'writer', stage: 'code', why: 'README only' });
});

test('before planning only the plan stage is known', () => {
  assert.deepEqual(T.resolve(null, 'full').stages, { plan: T.STAGES.plan, code: [], live: [] });
  assert.deepEqual([T.resolve(null, 'full').off, T.resolve(null, 'full').notes], [[], []]);
});

test('resolve hands out its own lists', () => {
  T.resolve(WEB, 'full').stages.plan.push('x');
  T.resolve(WEB, 'lean').stages.code.push('x');
  assert.equal(T.STAGES.plan.length, 4);
  assert.deepEqual(T.resolve(WEB, 'lean').stages.code, ['reviewer', 'security']);
});

test('checkExperts: the four messages', () => {
  assert.deepEqual(T.checkExperts(undefined), []); assert.deepEqual(T.checkExperts({ ux: true, qa: { on: false, why: 'a library' } }), []);
  for (const k of ['security', 'product', 'lead']) {
    assert.equal(T.checkExperts({ [k]: { on: false, why: 'x' } })[0], `expert "${k}" cannot be switched off: security, product and lead work on every run.`);
  }
  assert.equal(T.checkExperts({ wizard: true })[0], '"experts" names "wizard", which is not an expert (architect, security, product, database, qa, devops, performance, ux, writer).');
  assert.match(T.checkExperts({ reviewer: true })[0], /which is not an expert/);
  for (const v of [false, { on: false }, { on: false, why: '' }, { on: false, why: 'a\nb' }, { on: false, why: 'x'.repeat(201) }, 'no']) {
    assert.deepEqual(T.checkExperts({ ux: v }), ['expert "ux": to switch it off write {"on": false, "why": "one line"}; the reason is shown in the summary.']);
  }
  for (const v of [[], null, 'ux']) assert.deepEqual(T.checkExperts(v), ['"experts" must be an object: for each expert true, or {"on": false, "why": "one line"}.']);
});

test('ids, fields and paths', () => {
  assert.deepEqual([T.stepId('code', 'security'), T.checkId('live', 'qa'), T.redoId('plan', 'lead'), T.field('code', 'security'), T.leadField('live')],
    ['code-security', 'check-live-qa', 'redo-plan-lead', 'code_security_path', 'live_findings_path']);
  assert.equal(T.findingsPath('demo', 'open'), file('open'));
});

test('takenIds: every step id of the team, by mode', () => {
  const full = T.takenIds('full'), lean = T.takenIds('lean');
  for (const id of ['plan-architect', 'code-reviewer', 'code-security', 'live-performance', 'plan-lead', 'code-lead', 'live-lead', 'plan-revise', 'fix-live', 'live-fix', 'verify']) {
    assert.ok(full.includes(id), id);
  }
  assert.ok(lean.includes('code-security') && lean.includes('live-lead'));
  assert.ok(!lean.includes('code-writer'));
});

test('which briefs are written', () => {
  const names = o => Object.keys(o).map(k => k.replace(/^demo-|\.md$/g, ''));
  assert.deepEqual(names(T.planBriefs('demo', 'full')), ['plan-architect', 'plan-security', 'plan-product', 'plan-database', 'plan-lead', 'plan-revise']);
  assert.deepEqual(names(T.planBriefs('demo', 'lean')), ['plan-security', 'plan-lead', 'plan-revise']);
  assert.deepEqual(names(build(WEB)), [...T.STAGES.code.map(e => `code-${e}`), 'code-lead', ...T.STAGES.live.map(e => `live-${e}`), 'live-lead', 'verify']);
  assert.deepEqual(names(build(NO_URL, 'lean')), ['code-reviewer', 'code-security', 'code-lead', 'verify']);
});

test('every brief passes the lint, names its file and field, and has no dash character', () => {
  for (const mode of T.MODES) {
    for (const tracks of [WEB, NO_URL]) {
      const all = { ...T.planBriefs('demo', mode), ...build(tracks, mode) };
      for (const [n, text] of Object.entries(all)) {
        const id = n.slice('demo-'.length, -3);
        assert.deepEqual(lintBrief(text, n), [], n);
        assert.doesNotMatch(text, /[\u2013\u2014]/, n);
        assert.doesNotMatch(text, /(?<!JSPARK )Forge/, n);
        assert.doesNotMatch(text, /\b(robust|powerful|comprehensive|seamless|intuitive|leverage|solutions|innovative|world-class|cutting-edge)\b/i, n);
        if (id === 'plan-revise') continue;
        const [stage, expert] = id === 'verify' ? ['verify', 'lead'] : id.split('-');
        const base = id === 'verify' ? 'open' : expert === 'lead' ? stage : id;
        const field = id === 'verify' ? 'open_findings_path' : expert === 'lead' ? T.leadField(stage) : T.field(stage, expert);
        assert.ok(text.includes(file(base)), `${n}: ${file(base)}`);
        assert.ok(text.split('\n').includes(`Outputs: ${field}`), `${n}: Outputs`);
        assert.ok(text.includes('CAN change: nothing: you have no edit tools. Your findings are saved for you.\n'), n);
        assert.ok(flat(text).includes('one JSON block') && flat(text).includes('word for word'), n);
        assert.ok(flat(text).includes(`"expert" is "${expert}" and its "stage" is "${stage}"`), n);
        if (expert !== 'lead') {
          assert.ok(flat(text).includes(`Do not read the other files in ${at}/findings/. Stop:`), `${n}: Setup ends with it`);
        }
      }
    }
  }
});

test('the plan stage: what to read; plan-revise changes the plan and answers every finding', () => {
  const b = T.planBriefs('demo', 'full');
  for (const f of ['idea.md', 'spec.md', 'plan.md', 'tracks.json']) assert.ok(b['demo-plan-security.md'].includes(`${at}/${f}`), f);
  assert.ok(b['demo-plan-security.md'].includes('.jspark-forge/briefs/demo-<track id>.md'));
  const lead = b['demo-plan-lead.md'];
  for (const e of T.STAGES.plan) assert.ok(lead.includes(file(`plan-${e}`)), e);
  const r = b['demo-plan-revise.md'];
  assert.ok(r.includes(`CAN change: ${at}/**, .jspark-forge/briefs/demo-*.md\n`));
  assert.ok(r.includes(file('plan')) && r.includes(`${at}/plan-revise.md`));
  assert.ok(flat(r).includes('one line per finding of the list (its id, taken or not taken, what changed or why not)'));
  assert.match(flat(r), /a high finding is taken unless it is wrong/i);
  assert.ok(r.split('\n').includes('Outputs: plan_revise_path'));
});

test('a live brief names the one address and forbids any other; without a url it says there is no app', () => {
  const web = flat(build(WEB)['demo-live-security.md']);
  assert.ok(web.includes('The app is running at http://localhost:3000, started by JSPARK Forge. Work only against that address: never send a request to another host or port.'));
  assert.ok(web.includes(`${at}/shots/`));
  const none = flat(build(NO_URL)['demo-live-qa.md']);
  assert.ok(none.includes('There is no app to start: use what was built as its README says.'));
  assert.doesNotMatch(none, /The app is running/);
});

test('the reviewer brief carries the format; the security brief at the code stage names its own plan file', () => {
  const b = build(WEB);
  const r = b['demo-code-reviewer.md'];
  const example = JSON.parse(r.slice(r.indexOf('{'), r.lastIndexOf('}') + 1));
  assert.deepEqual(Object.keys(example), ['expert', 'stage', 'verdict', 'findings', 'checked', 'not_checked']);
  assert.equal(example.expert, 'reviewer');
  assert.equal(example.findings[0].id, 'REV-C1');
  assert.deepEqual(Object.keys(example.findings[0]), ['id', 'severity', 'title', 'where', 'failure', 'proof', 'fix', 'verified']);
  assert.ok(flat(r).includes('Ids: your letters are REV, then a dash, the stage letter (P plan, C code, L in use), a number.'));
  assert.ok(flat(r).includes('"verified": false and is never high'));
  const s = flat(b['demo-code-security.md']);
  assert.ok(s.includes(file('plan-security')) && s.includes('under "checked" which of those are fixed now'));
  const live = flat(b['demo-live-security.md']);
  assert.ok(live.includes(file('plan-security')) && live.includes(file('code-security')));
  assert.doesNotMatch(b['demo-code-devops.md'], /plan-devops/);
});

test('an earlier file is only named when the expert worked then', () => {
  const t = { ...T.resolve({ ...WEB, experts: { performance: { on: false, why: 'x' } } }, 'full') };
  assert.ok(!T.buildBriefs('demo', t, WEB.app)['demo-live-security.md'].includes(file('code-performance')));
  assert.ok(!build(WEB)['demo-live-qa.md'].includes('fixed now'));
});

test('the leads and the last check: the files they work from', () => {
  const b = build(WEB);
  for (const e of T.STAGES.code) assert.ok(b['demo-code-lead.md'].includes(file(`code-${e}`)), e);
  const live = b['demo-live-lead.md'];
  for (const e of T.STAGES.live) assert.ok(live.includes(file(`live-${e}`)), e);
  assert.ok(live.includes(file('code')) && live.includes('still_open'));
  assert.doesNotMatch(b['demo-code-lead.md'], /still_open/);
  const v = b['demo-verify.md'];
  for (const s of ['plan', 'code', 'live']) assert.ok(v.includes(file(s)), s);
  assert.ok(v.includes(`${at}/plan-revise.md`) && v.includes('http://localhost:3000'));
  const bare = build(NO_URL, 'lean')['demo-verify.md'];
  assert.ok(bare.includes(file('code')) && !bare.includes(file('live')) && !bare.includes('http://'));
});

test('every expert brief carries the scope rule in Done; the leads, and the last check, what to do with the rest', () => {
  const all = { ...T.planBriefs('demo', 'full'), ...build(WEB) };
  const part = (text, from, to) => flat(text.slice(text.indexOf(`\n${from}:`), text.indexOf(`\n${to}:`)));
  for (const [n, text] of Object.entries(all)) {
    const id = n.slice('demo-'.length, -3);
    if (id === 'plan-revise' || id === 'verify' || id.endsWith('-lead')) continue;
    const done = part(text, 'Done', 'Setup');
    for (const p of ['Scope: this run\'s idea, spec.md and plan.md, and what was built from them.',
      'A finding is a defect, a risk or a gap in that.', 'Something the idea did not ask for is not a finding',
      '"out_of_scope"', 'one line each', 'A real bug or security weakness in what was built is in scope also when no requirement names it.',
      'Report everything in this one pass: there is no later round.']) assert.ok(done.includes(p), `${n}: ${p}`);
  }
  for (const stage of ['plan', 'code', 'live']) {
    const done = part(all[`demo-${stage}-lead.md`], 'Done', 'Setup');
    for (const p of ['Move a finding outside that scope to "out_of_scope"', 'begins with its id and a colon', 'a high finding stays in the list',
      'A finding without proof never rises above low', 'Two findings about the same place and failure become one']) {
      assert.ok(done.includes(p), `${stage}: ${p}`);
    }
    assert.ok(all[`demo-${stage}-lead.md`].includes(`${at}/spec.md`), stage);
  }
  const v = part(all['demo-verify.md'], 'Done', 'Setup');
  for (const p of ['Decide only on findings already on the merged lists; add none.', '"out_of_scope"', 'starts "seen late:"']) {
    assert.ok(v.includes(p), p);
  }
});
