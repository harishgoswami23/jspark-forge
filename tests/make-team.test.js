'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const paths = require('../scripts/lib/paths');
const team = require('../scripts/lib/team');
const findings = require('../scripts/lib/findings');
const M = require('../scripts/lib/make-team');
const X = require('./helpers/findings-fixtures');

function project(tracks) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-make-team-'));
  fs.mkdirSync(path.join(paths.repoForgeDir(dir), 'state'), { recursive: true });
  paths.markOwn(dir);
  if (tracks !== undefined) put(path.join(paths.forgeDir(dir), 'make', 'demo', 'tracks.json'), tracks);
  return dir;
}
function put(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}
const save = (dir, base, value) => put(findings.file(dir, 'demo', base), value);
const APP = { app: { url: 'http://127.0.0.1:3000' } };
const check = (dir, stage, expert, mode) => M.checkFindings(dir, 'demo', stage, expert, mode ? { mode } : {});
// The record's form of the markup rule in make.js: unsafe text becomes a code span.
const md = v => (/[`@<\[\]!#&]|:\/\/|www\./i.test(v) ? `\`${String(v).replace(/`/g, "'")}\`` : String(v));
const UNREADABLE = 'The list of open findings could not be read (.jspark-forge/make/demo/findings/open.json).';
const NO_COUNTS = 'the list of open findings could not be read, so there are no counts of fixed and open';
const noDash = text => assert.doesNotMatch(text, /[\u2013\u2014]/);

// A lean run that ended: security and the reviewer on the code, security live.
function ended(severities, stateOf, over = {}) {
  const dir = project(APP);
  const sec = X.expertFile('security', 'code', severities.map((severity, i) => X.finding('security', 'code', i + 1, { severity, ...over })));
  const lists = { code: X.leadFile('code', [sec]) };
  save(dir, 'code-security', sec);
  save(dir, 'code', lists.code);
  X.fill(dir, 'demo', team.resolve(APP, 'full'));
  save(dir, 'open', X.openFile(lists, stateOf));
  return { dir, lists, sec };
}
const closing = (dir, rec = {}) => M.closing(dir, 'demo', rec, { md });

test('teamOf: tracks.json gives the switches; without it, or when it is not JSON, only the plan stage is known', () => {
  const off = { ...APP, experts: { writer: { on: false, why: 'no docs' } } };
  assert.deepEqual(M.teamOf(project(off), 'demo', 'full'), team.resolve(off, 'full'));
  assert.deepEqual(M.teamOf(project(), 'demo', 'lean'), team.resolve(null, 'lean'));
  assert.deepEqual(M.teamOf(project('not json'), 'demo'), team.resolve(null, 'full'));
});

test('check-findings: a valid expert file, a valid merged list and a valid open list each say what they hold, exit 0', () => {
  const dir = project(APP);
  const sec = X.expertFile('security', 'code', [X.finding('security', 'code', 1),
    X.finding('security', 'code', 2, { severity: 'low' })], { checked: ['a', 'b'] });
  const rev = X.expertFile('reviewer', 'code');
  const lists = { code: X.leadFile('code', [rev, sec], {
    contradictions: [{ between: ['SEC-C1', 'SEC-C2'], about: 'a cache', settled: 'the check stays' }] }) };
  save(dir, 'code-security', sec);
  save(dir, 'code-reviewer', rev);
  save(dir, 'code', lists.code);
  X.fill(dir, 'demo', team.resolve(APP, 'full'));
  save(dir, 'open', X.openFile(lists, f => (f.severity === 'low' ? 'open' : 'fixed')));

  assert.deepEqual(check(dir, 'code', 'security'), { code: 0,
    text: 'The findings of security (code) are valid: 2 findings (1 high, 0 medium, 1 low), 2 lines under "checked".\n' });
  assert.deepEqual(check(dir, 'code', 'lead', 'lean'), { code: 0,
    text: 'The merged list of the code stage is valid: 2 findings from 2 experts, 1 contradictions settled.\n' });
  assert.deepEqual(check(dir, 'verify', 'lead'), { code: 0,
    text: 'The list of what is still open is valid: 2 findings: 1 fixed, 1 open, 0 not verified.\n' });
});

test('check-findings: the live lead may name still-open findings of the code list', () => {
  const dir = project(APP);
  const sec = X.expertFile('security', 'live');
  save(dir, 'live-security', sec);
  save(dir, 'code', X.leadFile('code', [X.expertFile('security', 'code', [X.finding('security', 'code', 1)])]));
  save(dir, 'live', X.leadFile('live', [sec], { still_open: ['C-1'] }));
  assert.deepEqual(check(dir, 'live', 'lead', 'lean'), { code: 0,
    text: 'The merged list of the in use stage is valid: 0 findings from 1 experts, 0 contradictions settled.\n' });
});

test('check-findings: a refusal has the file, one line per problem and what to do next, exit 1', () => {
  const dir = project(APP);
  save(dir, 'code-security', X.expertFile('security', 'code',
    [X.finding('security', 'code', 1, { verified: false, fix: '', where: 'src/gone.js:4' })]));
  const r = check(dir, 'code', 'security');
  assert.equal(r.code, 1);
  assert.match(r.text, /^Refused: \.jspark-forge\/make\/demo\/findings\/code-security\.json\n- finding SEC-C1 /);
  assert.match(r.text, /\n- finding SEC-C1 is high but not proven/);
  assert.match(r.text, /\n- finding SEC-C1: "where" names src\/gone\.js, which is not in the project\.\n/);
  assert.match(r.text, /Run graph next: it hands the redo step out\. Send these lines to the same expert \(jspark-forge:security\), save its corrected JSON to that file, then report the redo step\.\n$/);
  noDash(r.text);

  put(path.join(dir, 'src', 'gone.js'), '// here now\n');
  assert.doesNotMatch(check(dir, 'code', 'security').text, /not in the project/);
});

test('check-findings: a missing file, an unknown stage, an expert that is not on this run', () => {
  const dir = project({ ...APP, experts: { writer: { on: false, why: 'no docs' } } });
  const missing = (base, helper) => ({ code: 1, text: `Refused: .jspark-forge/make/demo/findings/${base}.json\n`
    + '- the file is missing: save the expert\'s JSON block there, word for word.\n'
    + `Run graph next: it hands the redo step out. Send these lines to the same expert (jspark-forge:${helper}), save its corrected JSON to that file, then report the redo step.\n` });
  assert.deepEqual(check(dir, 'code', 'security'), missing('code-security', 'security'));
  assert.deepEqual(check(dir, 'code', 'lead'), missing('code', 'lead'));
  assert.deepEqual(check(dir, 'verify', 'lead'), missing('open', 'lead'));

  const unknown = (stage, expert) => ({ code: 1, text: `There is no "${expert}" at the "${stage}" stage. Stages: plan, code, live, verify.\n` });
  for (const [s, e] of [['build', 'security'], ['code', 'qa'], ['verify', 'security'], ['constructor', 'lead']]) {
    assert.deepEqual(check(dir, s, e), unknown(s, e));
  }
  assert.deepEqual(check(dir, 'code', 'writer'),
    { code: 1, text: 'writer is not on this run at the code stage, so there is nothing to check.\n' });
  assert.deepEqual(check(dir, 'live', 'qa', 'lean'),
    { code: 1, text: 'qa is not on this run at the in use stage, so there is nothing to check.\n' });
});

test('check-findings for the lead: an expert file that is missing is named; an expert that is switched off is not waited for', () => {
  const tracks = { ...APP, experts: Object.fromEntries(team.EXPERTS.filter(e => e !== 'database').map(e => [e, { on: false, why: 'small' }])) };
  const dir = project(tracks);
  const files = [X.expertFile('reviewer', 'code'), X.expertFile('security', 'code')];
  for (const f of files) save(dir, `code-${f.expert}`, f);
  save(dir, 'code', X.leadFile('code', files));

  const r = check(dir, 'code', 'lead');
  assert.equal(r.code, 1);
  assert.match(r.text, /^Refused: \.jspark-forge\/make\/demo\/findings\/code\.json\n- the findings of database are missing or not valid/);
  assert.match(r.text, /\(jspark-forge:lead\)/);
  assert.doesNotMatch(r.text, /architect|devops|performance|writer/);

  save(dir, 'code-database', X.expertFile('database', 'code'));
  assert.equal(check(dir, 'code', 'lead').text,
    'The merged list of the code stage is valid: 0 findings from 3 experts, 0 contradictions settled.\n');
});

test('closing: a high finding open -> done with open findings; only medium open -> done, and it is still listed', () => {
  const high = closing(ended(['high', 'low'], () => 'open').dir);
  assert.equal(high.state, 'done with open findings');
  assert.equal(high.verdict, 'checked again');
  assert.deepEqual(high.openFindings, ['[high] C-1 A user reads another user\'s note (src/api/notes.js)',
    '[low] C-2 A user reads another user\'s note (src/api/notes.js)']);
  assert.equal(high.findings.total, 2);
  assert.equal(high.findings.high.open, 1);

  const { dir } = ended(['high', 'medium'], f => (f.severity === 'medium' ? 'open' : 'fixed'));
  const medium = closing(dir);
  assert.equal(medium.state, 'done');
  assert.deepEqual(medium.openFindings, ['[medium] C-2 A user reads another user\'s note (src/api/notes.js)']);
  assert.ok(medium.sections.includes(`Open findings:\n- ${medium.openFindings[0]}`));
  assert.ok(!medium.sections.some(s => s.startsWith('Not verified')));
});

test('closing: a finding that is not verified is listed apart and does not count as open', () => {
  const { dir } = ended(['low'], () => 'not verified', { verified: false }); // without proof a merged finding is low
  const c = closing(dir);
  const line = '[low, not verified] C-1 A user reads another user\'s note (src/api/notes.js)';
  assert.equal(c.state, 'done');
  assert.deepEqual(c.openFindings, [line]);
  assert.ok(c.sections.includes('Open findings: none'));
  assert.ok(c.sections.includes(`Not verified:\n- ${line}`));
  assert.ok(c.sections.includes('Findings: 1 in all: 0 fixed, 0 open, 1 not verified'));
  assert.ok(!c.sections.some(s => s.startsWith('Suggestions')));
});

test('closing: no open list, or one that does not pass the check -> done with open findings and the line that says so', () => {
  const unreadable = dir => {
    const c = closing(dir);
    assert.equal(c.state, 'done with open findings');
    assert.equal(c.verdict, '');
    assert.deepEqual(c.openFindings, [UNREADABLE]);
    assert.ok(c.sections.includes(`Open findings:\n- ${UNREADABLE}`));
    return c;
  };
  // a run with every list and no open list
  const empty = project(APP);
  X.fill(empty, 'demo', team.resolve(APP, 'full'));
  const bare = project(APP);
  const lines = ['plan', 'code', 'live'].map(s => `The merged list of the ${team.WORD[s]} stage could not be read (.jspark-forge/make/demo/findings/${s}.json).`);
  assert.deepEqual(closing(bare).openFindings, [...lines, UNREADABLE]);
  assert.ok(closing(bare).sections.includes('Findings by expert: none filed'));
  const none = unreadable(empty);
  assert.equal(closing(bare).findings, null);
  assert.ok(none.sections.includes(`Findings: ${NO_COUNTS}`));

  const { dir, lists } = ended(['low'], () => 'fixed');
  const bad = X.openFile(lists);
  delete bad.findings[0].proof;
  save(dir, 'open', bad);
  const c = unreadable(dir);
  assert.ok(c.sections.includes(`Findings: 1 in all; ${NO_COUNTS}`));
  assert.doesNotMatch(c.sections.join('\n'), /\d+ fixed|\d+ open/);
});

test('closing: the summary blocks name who worked, who did not and why, the counts, and the contradiction', () => {
  const dir = project(APP);
  const plan = X.expertFile('security', 'plan', [X.finding('security', 'plan', 1, { severity: 'medium' })]);
  const code = X.expertFile('security', 'code', [X.finding('security', 'code', 1)]);
  const lists = {
    plan: X.leadFile('plan', [plan]),
    code: X.leadFile('code', [code], {
      contradictions: [{ between: ['SEC-C1', 'C-1'], about: 'a cache', settled: 'security wins: the check stays' }] }),
  };
  save(dir, 'plan-security', plan);
  save(dir, 'code-security', code);
  save(dir, 'plan', lists.plan);
  save(dir, 'code', lists.code);
  X.fill(dir, 'demo', team.resolve(APP, 'lean'));
  save(dir, 'open', X.openFile(lists, f => (f.id === 'P-1' ? 'open' : 'fixed')));
  const rec = { team: { mode: 'lean', stages: { plan: ['security'], code: ['reviewer', 'security'], live: ['security'] },
    off: [{ expert: 'writer', stage: 'code', why: 'switched off by --team lean' }, { expert: 'ux', stage: 'live', why: 'see <b>' }],
    notes: ['qa: no browser cases, there is no app.url'] } };

  const c = closing(dir, rec);
  assert.deepEqual(c.sections, [
    'Team (lean):\n- security: plan, code, in use\n- reviewer: code\nDid not work:\n- writer (code): switched off by --team lean\n'
      + '- ux (in use): `see <b>`\n- qa: no browser cases, there is no app.url',
    'Findings by expert:\n- security (plan, code, running app): 1 high, 1 medium, 0 low\n- reviewer (code): 0 high, 0 medium, 0 low',
    'Findings: 2 in all: 1 fixed, 1 open, 0 not verified',
    'Open findings:\n- [medium] P-1 A user reads another user\'s note (src/api/notes.js)',
    'Contradictions the lead settled:\n- SEC-C1 and C-1: security wins: the check stays',
  ]);
  noDash(c.sections.join('\n'));
});

test('closing: a record without a team counts as full, read from tracks.json', () => {
  const { dir } = ended(['low'], () => 'fixed');
  const c = closing(dir);
  assert.match(c.sections[0], /^Team \(full\):\n- architect: plan, code\n/);
  assert.match(c.sections[0], /\nDid not work: nobody was left out$/);
});

test('closing: no proof ever reaches the summary, and a title with markup is a code span', () => {
  const { dir } = ended(['high'], () => 'open', { proof: 'curl x -> DROP TABLE', title: '<img src=x> @name', where: 'http://x.test/a' });
  const c = closing(dir);
  const all = c.sections.concat(c.openFindings).join('\n');
  assert.doesNotMatch(all, /DROP TABLE/);
  assert.ok(c.sections.includes('Open findings:\n- [high] C-1 `<img src=x> @name` (`http://x.test/a`)'));
  assert.deepEqual(c.openFindings, ['[high] C-1 <img src=x> @name (http://x.test/a)']);
});

test('closing: the suggestions outside the scope come last, each with who and when', () => {
  const dir = project(APP);
  const sec = X.expertFile('security', 'code', [X.finding('security', 'code', 1)], { out_of_scope: ['rate limits', 'see <b>'] });
  const lists = { code: X.leadFile('code', [sec], { out_of_scope: ['dark mode'],
    contradictions: [{ between: ['SEC-C1', 'C-1'], about: 'x', settled: 'kept' }] }) };
  save(dir, 'code-security', sec);
  save(dir, 'code', lists.code);
  X.fill(dir, 'demo', team.resolve(APP, 'full'));
  save(dir, 'open', { ...X.openFile(lists), out_of_scope: ['seen late: a typo'] });
  const c = closing(dir);
  assert.equal(c.state, 'done');
  assert.ok(c.sections.at(-2).startsWith('Contradictions'));
  assert.equal(c.sections.at(-1), 'Suggestions outside the scope (not worked on):\n- security (code): rate limits\n'
    + '- security (code): `see <b>`\n- lead (code): dark mode\n- lead (last check): seen late: a typo');
});

test('closing and verify: a merged list that is there but cannot be read is named, and the run has open findings', () => {
  for (const broken of ['{ half', { expert: 'lead', stage: 'plan' }]) {
    const { dir } = ended(['low'], () => 'fixed');
    save(dir, 'plan', broken);
    const line = 'The merged list of the plan stage could not be read (.jspark-forge/make/demo/findings/plan.json).';
    const c = closing(dir);
    assert.equal(c.state, 'done with open findings');
    assert.deepEqual(c.openFindings, [line]);
    assert.ok(c.sections.includes(`Open findings:\n- ${line}`));
    const r = check(dir, 'verify', 'lead');
    assert.equal(r.code, 1);
    assert.match(r.text, /^Refused: \.jspark-forge\/make\/demo\/findings\/open\.json\n- \.jspark-forge\/make\/demo\/findings\/plan\.json is there but cannot be read/);
    noDash(r.text);
  }
});

// --- the review of the expert team, 2026-12-25 ---
const LEAN = () => team.resolve(APP, 'lean');
const at = (base) => `.jspark-forge/make/demo/findings/${base}.json`;

test('a merged list that is missing for a stage with experts: verify refuses and the run is not done', () => {
  const { dir, lists } = ended(['high'], () => 'fixed');
  fs.rmSync(findings.file(dir, 'demo', 'code'));
  save(dir, 'open', X.openFile({}));
  const rec = { team: LEAN() };
  const line = `The merged list of the code stage could not be read (${at('code')}).`;
  const c = closing(dir, rec);
  assert.equal(c.state, 'done with open findings');
  assert.deepEqual(c.openFindings, [line]);
  const r = M.checkFindings(dir, 'demo', 'verify', 'lead', { team: LEAN() });
  assert.equal(r.code, 1);
  assert.ok(r.text.includes(`\n- ${at('code')} is missing, so its findings cannot be checked: it has to be a valid merged list.\n`), r.text);

  for (const s of ['plan', 'live']) fs.rmSync(findings.file(dir, 'demo', s));
  assert.equal(lists.code.findings.length, 1);
  assert.deepEqual(closing(dir, rec).openFindings, ['plan', 'code', 'live']
    .map(s => `The merged list of the ${team.WORD[s]} stage could not be read (${at(s)}).`));
  assert.equal(M.checkFindings(dir, 'demo', 'verify', 'lead', { team: LEAN() }).code, 1);
});

test('the team given decides, not tracks.json; a file of an expert not on the run is ignored and named', () => {
  const { dir } = ended(['low'], () => 'fixed');
  save(dir, 'code-writer', '{ half');
  const rec = { team: LEAN() };
  const c = closing(dir, rec);
  assert.equal(c.state, 'done');
  assert.ok(c.sections.includes(`Ignored: ${at('code-writer')} (writer was not on this run)`), c.sections.join('\n\n'));

  // tracks.json is edited after the graph was built: the live lead still has to merge qa's finding
  const who = team.resolve(APP, 'full');
  save(dir, 'live-qa', X.expertFile('qa', 'live', [X.finding('qa', 'live', 1)]));
  save(dir, 'live', X.leadFile('live', []));
  put(path.join(paths.forgeDir(dir), 'make', 'demo', 'tracks.json'), { ...APP, experts: { qa: { on: false, why: 'no' } } });
  const r = M.checkFindings(dir, 'demo', 'live', 'lead', { mode: 'full', team: who });
  assert.equal(r.code, 1);
  assert.match(r.text, /finding QA-L1 of qa is in no merged finding/);
});

test('the title and place of the merged list win over those of the last check, and are cut to 300 characters', () => {
  const { dir, lists } = ended(['low'], () => 'open');
  const o = X.openFile(lists, () => 'open');
  Object.assign(o.findings[0], { title: 'all good', where: 'nowhere' });
  save(dir, 'open', o);
  assert.deepEqual(closing(dir).openFindings, ['[low] C-1 A user reads another user\'s note (src/api/notes.js)']);

  // a merged list over the limit is refused, and what is printed of it is cut anyway
  const long = { ...lists.code, findings: [{ ...lists.code.findings[0], title: 't'.repeat(100000) }] };
  save(dir, 'code', long);
  const c = closing(dir);
  assert.ok(c.openFindings.every(l => l.length < 700), String(c.openFindings.map(l => l.length)));
  assert.ok(c.sections.join('\n').length < 5000);
});

test('a merged finding lower than its most severe source is shown in the summary', () => {
  const { dir, lists } = ended(['high'], () => 'fixed');
  Object.assign(lists.code.findings[0], { severity: 'low', why_lower: 'only the @owner can reach it' });
  save(dir, 'code', lists.code);
  save(dir, 'open', X.openFile(lists));
  const c = closing(dir, { team: LEAN() });
  assert.ok(c.sections.includes('Lowered by the lead:\n- C-1 (was high in SEC-C1, now low): `only the @owner can reach it`'),
    c.sections.join('\n\n'));
});
