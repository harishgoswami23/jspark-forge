'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('../scripts/lib/findings');
const X = require('./helpers/findings-fixtures');

const CODE_SEC = { stage: 'code', expert: 'security', exists: p => p === 'src/api/notes.js' };
const ok = (o, opt = CODE_SEC) => assert.deepEqual(F.checkExpert(JSON.stringify(o), opt), []);
const bad = (o, re, opt = CODE_SEC) => assert.match(F.checkExpert(typeof o === 'string' ? o : JSON.stringify(o), opt).join('\n'), re);
const f1 = over => X.finding('security', 'code', 1, over);
const one = over => X.expertFile('security', 'code', [f1(over)]);
const HIGH_UNPROVEN = 'finding SEC-C1 is high but not proven: a high finding needs "verified": true and a "proof" (a command and its output, a failing test, a request and its answer, or a screenshot). Prove it, or file it as medium with "verified": false.';

test('the shared names', () => {
  assert.deepEqual(F.LETTERS, { architect: 'ARC', security: 'SEC', product: 'PRO', database: 'DB', qa: 'QA', devops: 'OPS',
    performance: 'PERF', ux: 'UX', writer: 'DOC', reviewer: 'REV' });
  assert.deepEqual(F.STAGE_LETTER, { plan: 'P', code: 'C', live: 'L' });
  assert.deepEqual(F.SEVERITIES, ['high', 'medium', 'low']);
  assert.deepEqual(F.STATES, ['open', 'fixed', 'not verified']);
});

test('the fixtures are valid: an expert file with a high finding, and one with none but three things checked', () => {
  ok(one());
  ok(X.expertFile('security', 'code', [], { checked: ['a', 'b', 'c'] }));
});

test('a byte order mark and CRLF are accepted; a fence or words around the object are not', () => {
  const pretty = JSON.stringify(X.expertFile('security', 'code'), null, 2).replace(/\n/g, '\r\n');
  assert.deepEqual(F.checkExpert(`\uFEFF${pretty}`, CODE_SEC), []);
  for (const t of ['```json\n{}\n```', 'Here it is: {}', '']) {
    bad(t, /^it is not valid JSON \(.+\)\. Save only the JSON object, without the fence lines or any words around it\.$/);
  }
});

test('a file for another expert or stage is refused', () => bad(X.expertFile('qa', 'live'),
  /"expert" is "qa" and "stage" is "live", but this file is for security at the code stage\./));

test('the object, the verdict and the lists have their own line', () => {
  assert.deepEqual(F.checkExpert('[]', CODE_SEC),
    ['it must be one object with "expert", "stage", "verdict", "findings", "checked" and "not_checked".']);
  for (const verdict of ['', 'two\nlines', 3]) bad({ ...one(), verdict }, /"verdict" must be one line of words\./);
  bad({ ...one(), checked: 'all of it' }, /"findings", "checked" and "not_checked" must each be a list\./);
});

test('a finding without where, failure, fix or title is named, one line each', () => {
  assert.deepEqual(F.checkExpert(JSON.stringify(one({ title: '', where: undefined, failure: '  ', fix: 3 })), CODE_SEC),
    ['title', 'where', 'failure', 'fix'].map(k => `finding SEC-C1 has no "${k}".`));
  bad(one({ severity: 'critical' }), /finding SEC-C1: "severity" must be high, medium or low\./);
  bad(one({ severity: 'medium', verified: 'yes' }), /finding SEC-C1: "verified" must be true or false\./);
});

test('a high finding with verified false, or with an empty proof, is refused with what to do', () => {
  for (const over of [{ verified: false }, { proof: '' }, { proof: '   ' }]) {
    assert.deepEqual(F.checkExpert(JSON.stringify(one(over)), CODE_SEC), [HIGH_UNPROVEN]);
  }
});

test('medium with verified false and no proof is valid; verified true with no proof is not', () => {
  ok(one({ severity: 'medium', verified: false, proof: undefined }));
  assert.deepEqual(F.checkExpert(JSON.stringify(one({ severity: 'low', proof: '' })), CODE_SEC),
    ['finding SEC-C1 says "verified": true but has no "proof".']);
});

test('ids: the letters and the stage letter; a double is named', () => {
  for (const id of ['SEC-1', 'QA-C1', 'SEC-P1']) bad(one({ id }), new RegExp(`finding ${id} needs an id like SEC-C1\\.`));
  bad(one({ id: undefined }), /finding number 1 needs an id like SEC-C1\./);
  bad(X.expertFile('security', 'code', [f1(), f1()]), /finding SEC-C1 is listed twice\./);
});

test('where: a file with a line that is not in the project is refused; an address or a place without a line is not', () => {
  ok(one({ where: 'src/api/notes.js:41' }));
  bad(one({ where: 'src/gone.js:7 (the query)' }), /finding SEC-C1: "where" names src\/gone\.js, which is not in the project\./);
  const none = { ...CODE_SEC, exists: p => assert.fail(`looked up ${p}`) };
  for (const where of ['http://127.0.0.1:3000/notes/2', '127.0.0.1:3000', 'localhost:3000/notes', 'example.test:8080/x',
    '/notes:2', '/notes/2', '/api/data.json', 'the sign-in page', 'src/gone.js']) ok(one({ where }), none);
});

test('nothing looked at: empty findings and empty checked', () => bad(X.expertFile('security', 'code', [], { checked: [] }),
  /nothing was looked at: "findings" and "checked" are both empty\. List what you checked, one line each\./));

test('not the expected shape is a refusal, never a throw', () => {
  for (const t of ['null', '3', '[]', '{"findings":3}',
    '{"expert":"security","stage":"code","verdict":"x","findings":[null],"checked":[],"not_checked":[]}',
    '{"expert":{"toString":1},"stage":[],"verdict":{},"findings":[{"id":{"toString":1}}],"checked":[],"not_checked":[]}']) {
    assert.ok(F.checkExpert(t, CODE_SEC).length, t);
  }
});

test('61 findings or 201 KB is too large', () => {
  const large = /it is too large \(over 200 KB or over 60 findings\): keep each proof to the lines that matter\./;
  const many = n => X.expertFile('security', 'code', Array.from({ length: n }, (_, i) => X.finding('security', 'code', i + 1)));
  ok(many(60));
  bad(many(61), large);
  bad(one({ proof: 'x'.repeat(201 * 1024) }), large);
});

// --- the lead ---
const sec = () => X.expertFile('security', 'code', [f1()]);
const perf = () => X.expertFile('performance', 'code', [X.finding('performance', 'code', 1, { severity: 'medium' })]);
const experts = () => ({ security: sec(), performance: perf() });
const lead = (list, opt = {}) => F.checkLead(JSON.stringify(list), { stage: 'code', experts: experts(), codeIds: [], ...opt });
const merged = () => X.leadFile('code', experts());
const has = (problems, re) => assert.match(problems.join('\n'), re);

test('lead: the merged fixture is valid; a lost finding, an unknown source, a lowered severity without why_lower, a bad order', () => {
  assert.deepEqual(lead(merged()), []);
  const lost = merged(); lost.findings.shift(); lost.order.shift();
  has(lead(lost), /finding SEC-C1 of security is in no merged finding: name it in "sources", so every finding can be traced\./);
  const unknown = merged(); unknown.findings[0].sources.push('X-1');
  has(lead(unknown), /merged finding C-1 names source "X-1", which no expert filed at this stage\./);
  const lower = merged(); lower.findings[0].severity = 'medium';
  assert.deepEqual(lead(lower), ['merged finding C-1 is medium but its source SEC-C1 is high: keep the higher one, or say why in "why_lower" (at least 10 characters).']);
  lower.findings[0].why_lower = 'only reachable by the owner';
  assert.deepEqual(lead(lower), []);
  assert.deepEqual(lead({ ...merged(), order: ['C-2'] }), ['"order" must name every merged finding once (missing: C-1).']);
  assert.deepEqual(lead({ ...merged(), order: ['C-2', 'C-2', 'C-9'] }),
    ['"order" must name every merged finding once (missing: C-1; unknown: C-9; twice: C-2).']);
});

test('lead: the per-finding checks say "merged finding"', () => {
  const m = merged(); m.findings[0].id = 'SEC-C1'; m.order[0] = 'SEC-C1';
  has(lead(m), /merged finding SEC-C1 needs an id like C-1\./);
  const two = merged(); two.findings[1].id = 'C-1'; two.order = ['C-1'];
  has(lead(two), /merged finding C-1 is listed twice\./);
  const n = merged(); Object.assign(n.findings[0], { fix: '', proof: '' });
  has(lead(n), /merged finding C-1 has no "fix"\./);
  has(lead(n), /merged finding C-1 is high but not proven/);
});

test('lead: the shape, the name and the verdict', () => {
  has(F.checkLead('```', { stage: 'code', experts: {} }), /it is not valid JSON/);
  assert.deepEqual(lead({ expert: 'lead' }),
    ['it must be one object with "expert", "stage", "verdict", "findings", "contradictions" and "order".']);
  has(lead({ ...merged(), stage: 'live' }), /"expert" is "lead" and "stage" is "live", but this file is for lead at the code stage\./);
  has(lead({ ...merged(), verdict: '' }), /"verdict" must be one line of words\./);
  for (const t of ['null', '[]', '{"expert":"lead","stage":"code","verdict":"x","findings":[null],"contradictions":[null],"order":[null]}']) {
    assert.ok(F.checkLead(t, { stage: 'code', experts: { qa: null } }).length, t);
  }
});

test('lead: an expert file missing; a finding of its own without proof; a contradiction without settled; still_open outside the code list', () => {
  has(lead(merged(), { experts: { ...experts(), database: null } }),
    /the findings of database are missing or not valid, so the list cannot be merged\./);
  const own = merged();
  own.findings.push(X.finding('security', 'code', 3, { id: 'C-3', severity: 'low' })); own.order.push('C-3');
  assert.deepEqual(lead(own), []);
  Object.assign(own.findings[2], { verified: false, proof: '' });
  has(lead(own), /merged finding C-3 has no source and no proof: the lead adds a finding of its own only with "verified": true and a "proof"\./);
  const line = /contradiction 1 needs "between" \(two or more finding ids of this stage\), "about" and "settled" \(which side won and why\)\./;
  const good = { between: ['SEC-C1', 'PERF-C1'], about: 'caching', settled: 'security: no shared cache' };
  assert.deepEqual(lead({ ...merged(), contradictions: [good] }), []);
  for (const c of [{ ...good, settled: '' }, { ...good, about: '' }, { ...good, between: ['SEC-C1'] },
    { ...good, between: ['SEC-C1', 'SEC-C1'] }, { ...good, between: ['SEC-C1', 'QA-C7'] }, null]) {
    has(lead({ ...merged(), contradictions: [c] }), line);
  }
  const live = X.leadFile('live', [], { still_open: ['C-1', 'C-9'] });
  assert.deepEqual(F.checkLead(JSON.stringify(live), { stage: 'live', experts: {}, codeIds: ['C-1'] }),
    ['"still_open" names "C-9", which is not in the code list.']);
});

// --- the open list ---
const lists = () => ({ plan: null, code: merged(), live: null });
const ids = [{ id: 'C-1', stage: 'code', severity: 'high', verified: true }, { id: 'C-2', stage: 'code', severity: 'medium', verified: false }];
const open = o => F.checkOpen(JSON.stringify(o), { merged: ids });
const openList = () => X.openFile(lists());

test('open list: the fixture is valid; a missing id, an unknown id, fixed without proof, a changed severity, not verified for a proven one', () => {
  assert.deepEqual(open(openList()), []);
  assert.deepEqual(open(X.openFile(lists(), f => (f.id === 'C-1' ? 'open' : 'not verified'))), []);
  const change = fn => { const o = openList(); fn(o.findings); return open(o); };
  assert.deepEqual(change(f => f.pop()), ['finding C-2 of the code list is missing: every merged finding gets a state.']);
  assert.deepEqual(change(f => f.push({ id: 'C-9', severity: 'low', state: 'open' })), ['C-9 is not on a merged list: the last check adds no new finding; put it under "out_of_scope" as one line starting "seen late:".']);
  assert.deepEqual(change(f => f.push({ ...f[0] })), ['finding C-1 is listed twice.']);
  assert.deepEqual(change(f => { f[0].state = 'done'; }), ['finding C-1: "state" must be open, fixed or not verified.']);
  assert.deepEqual(change(f => { f[0].proof = ' '; }),
    ['finding C-1 is marked fixed without "proof": say how it was checked now (the command or request, and what it showed).']);
  assert.deepEqual(change(f => { f[0].severity = 'low'; }), ['finding C-1 is high in the merged list; its severity cannot change here.']);
  assert.deepEqual(change(f => { f[0].state = 'not verified'; }),
    ['finding C-1 is marked not verified, but it was proven when it was filed: say open or fixed.']);
});

test('open list: the shape, the name and the verdict', () => {
  has(open('x'), /it must be one object with "expert", "stage", "verdict" and "findings"\./);
  has(F.checkOpen('{', { merged: [] }), /it is not valid JSON/);
  has(open({ ...openList(), stage: 'code' }), /"expert" is "lead" and "stage" is "code", but this file is for lead at the verify stage\./);
  has(open({ ...openList(), verdict: 'a\nb' }), /"verdict" must be one line of words\./);
  assert.ok(open({ ...openList(), findings: [null] }).length);
});

// --- files ---
function project(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jf-findings-'));
  for (const [base, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(F.file(dir, 'demo', base)), { recursive: true });
    fs.writeFileSync(F.file(dir, 'demo', base), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return dir;
}

test('file: the absolute path in the findings folder of the run', () => {
  const dir = project();
  assert.equal(F.file(dir, 'demo', 'code-security'), path.join(dir, '.jspark-forge', 'make', 'demo', 'findings', 'code-security.json'));
});

test('tally: null without lists; all open before the open list; by state after it', () => {
  assert.equal(F.tally(project(), 'demo'), null);
  assert.equal(F.tally(project({ 'code-security': sec() }), 'demo'), null);
  const code = merged();
  Object.assign(code.findings[1], { verified: false, proof: '' });
  const zero = { open: 0, fixed: 0, notVerified: 0 };
  const dir = project({ code });
  assert.deepEqual(F.tally(dir, 'demo'), { high: { ...zero, open: 1 }, medium: { ...zero, notVerified: 1 }, low: zero, total: 2, out_of_scope: [] });
  fs.writeFileSync(F.file(dir, 'demo', 'open'), '{ half');
  assert.equal(F.tally(dir, 'demo').high.open, 1);
  fs.writeFileSync(F.file(dir, 'demo', 'open'), JSON.stringify(X.openFile({ code }, f => (f.id === 'C-1' ? 'fixed' : 'open'))));
  assert.deepEqual(F.tally(dir, 'demo'), { high: { ...zero, fixed: 1 }, medium: { ...zero, open: 1 }, low: zero, total: 2, out_of_scope: [] });
});

test('read never throws on a missing folder or a broken file', () => {
  const none = { experts: {}, lists: { plan: null, code: null, live: null }, open: null, broken: [], out_of_scope: [], ignored: [] };
  assert.deepEqual(F.read(project(), 'demo'), none);
  assert.deepEqual(F.read(path.join(os.tmpdir(), 'jf-no-such-folder'), 'demo'), none);
  const got = F.read(project({ 'code-security': sec(), 'live-qa': '{ half', code: merged(), plan: '3', open: 'x', notes: '{}' }), 'demo');
  assert.deepEqual(got.experts, { 'code-security': sec(), 'live-qa': null });
  assert.deepEqual(got.lists, { plan: null, code: merged(), live: null });
  assert.equal(got.open, null);
  const odd = project({ code: '{"findings":[null,{"severity":"nope"}]}' });
  assert.equal(F.tally(odd, 'demo').total, 0);
});

test('no dash characters and never "Forge" alone in what is written here', () => {
  for (const f of ['../scripts/lib/findings.js', 'helpers/findings-fixtures.js']) {
    const t = fs.readFileSync(path.join(__dirname, f), 'utf8');
    assert.doesNotMatch(t, /[\u2013\u2014]/);
    assert.doesNotMatch(t, /(?<!JSPARK )Forge\b(?!Dir)/);
  }
});

// --- out of scope, and lists that cannot be read ---
const BAD_SCOPE = '"out_of_scope" must be a list of at most 30 lines, each one line of at most 300 characters.';

test('out_of_scope: optional in all three files; anything but up to 30 short lines is a problem', () => {
  const full = Array.from({ length: 30 }, () => 'x'.repeat(300));
  const bad3 = ['a line', [1], [''], ['two\nlines'], ['a\u2028b'], ['x'.repeat(301)], [...full, 'one more'], null];
  const checks = [
    o => F.checkExpert(JSON.stringify({ ...one(), ...o }), CODE_SEC),
    o => lead({ ...merged(), ...o }),
    o => open({ ...openList(), ...o }),
  ];
  for (const check of checks) {
    assert.deepEqual(check({ out_of_scope: full }), []);
    assert.deepEqual(check({ out_of_scope: [] }), []);
    for (const out_of_scope of bad3) assert.deepEqual(check({ out_of_scope }), [BAD_SCOPE], JSON.stringify(out_of_scope));
  }
});

test('lead: an expert finding moved out of scope is accounted for by a line that starts with its id and a colon', () => {
  const moved = merged(); moved.findings.pop(); moved.order.pop();
  assert.deepEqual(lead({ ...moved, out_of_scope: ['PERF-C1: nobody asked for a cache', 'DOC-C9: not filed, only listed'] }), []);
  for (const line of ['PERF-C11: another one', 'PERF-C1 has no colon', 'a cache, see PERF-C1: not first']) {
    has(lead({ ...moved, out_of_scope: [line] }), /finding PERF-C1 of performance is in no merged finding/);
  }
});

test('lead: an id in a merged finding and in out_of_scope is refused; a high proven finding is never out of scope', () => {
  for (const id of ['PERF-C1', 'C-2']) {
    assert.deepEqual(lead({ ...merged(), out_of_scope: [`${id}: nobody asked`] }),
      [`${id} is in a merged finding and in "out_of_scope": keep it in one of the two.`]);
  }
  const high = merged(); high.findings.shift(); high.order.shift();
  assert.deepEqual(lead({ ...high, out_of_scope: ['SEC-C1: not asked for'] }),
    ['finding SEC-C1 of security is high and proven, so it cannot be out of scope: put it in a merged finding and name it in "sources".']);
});

test('out_of_scope is an accepted key of all three shapes', () => {
  const out_of_scope = ['a suggestion'];
  ok({ ...one(), out_of_scope });
  assert.deepEqual(lead({ ...merged(), out_of_scope }), []);
  assert.deepEqual(open({ ...openList(), out_of_scope }), []);
});

test('read and tally give the out_of_scope lines of every stage, each with its expert; they are not findings', () => {
  const code = { ...merged(), out_of_scope: ['dark mode'] };
  const dir = project({
    'code-security': { ...sec(), out_of_scope: ['rate limits'] }, 'code-performance': perf(),
    'plan-product': X.expertFile('product', 'plan', [], { out_of_scope: ['an export'] }),
    code, open: { ...X.openFile({ code }), out_of_scope: ['seen late: a typo'] },
  });
  const lines = [
    { expert: 'product', stage: 'plan', line: 'an export' }, { expert: 'security', stage: 'code', line: 'rate limits' },
    { expert: 'lead', stage: 'code', line: 'dark mode' }, { expert: 'lead', stage: 'verify', line: 'seen late: a typo' },
  ];
  assert.deepEqual(F.read(dir, 'demo').out_of_scope, lines);
  assert.deepEqual(F.tally(dir, 'demo').out_of_scope, lines);
  assert.equal(F.tally(dir, 'demo').total, 2);
});

test('read marks a merged list that is there but cannot be read; a missing one is not marked', () => {
  const good = { 'code-security': sec(), 'code-performance': perf(), code: merged() };
  assert.deepEqual(F.read(project(good), 'demo').broken, []);
  assert.deepEqual(F.read(project({ ...good, code: '{ half' }), 'demo').broken, ['code']);
  assert.deepEqual(F.read(project({ ...good, code: { ...merged(), order: [] } }), 'demo').broken, ['code']);
  assert.deepEqual(F.read(project({ ...good, plan: '3' }), 'demo').broken, ['plan']);
});

test('tally: an open list that does not pass its check is not counted from', () => {
  const code = merged();
  const bad4 = X.openFile({ code });
  delete bad4.findings[0].proof;
  const t = F.tally(project({ 'code-security': sec(), 'code-performance': perf(), code, open: bad4 }), 'demo');
  assert.deepEqual([t.high.open, t.high.fixed, t.medium.fixed], [1, 0, 0]);
});

// Owner 2026-12-25 ("AI models keep finding bugs in one another"): on the list builders work from, a finding without
// proof is low, whatever the expert called it.
test('lead: a merged finding above low needs proof; lowered to low with why_lower it passes', () => {
  const noProof = merged();
  Object.assign(noProof.findings[1], { verified: false, proof: '' });
  assert.deepEqual(lead(noProof), ['merged finding C-2 is medium without proof: a finding that is not verified, or has no proof, is low (say so in "why_lower", as in "no proof was given").']);
  Object.assign(noProof.findings[1], { severity: 'low', why_lower: 'no proof was given' });
  assert.deepEqual(lead(noProof), []);
  const unverified = merged();
  unverified.findings[1].verified = false;
  has(lead(unverified), /merged finding C-2 is medium without proof/);
});

// --- the review of the expert team, 2026-12-25 ---
test('nothing looked at: every line under checked and not_checked is one line of words', () => {
  const LINE = 'every entry of "checked" and "not_checked" must be one line of words.';
  const NOTHING = /nothing was looked at/;
  const file = over => JSON.stringify(X.expertFile('security', 'code', [], over));
  for (const checked of [[''], [null, 5], ['   '], []]) {
    assert.match(F.checkExpert(file({ checked }), CODE_SEC).join('\n'), NOTHING, JSON.stringify(checked));
  }
  for (const over of [{ checked: [''] }, { checked: ['a', 5] }, { checked: ['two\nlines'] }, { not_checked: [{}] }]) {
    assert.ok(F.checkExpert(file(over), CODE_SEC).includes(LINE), JSON.stringify(over));
  }
  ok(X.expertFile('security', 'code', [], { checked: ['a'], not_checked: ['b'] }));
  assert.doesNotMatch(F.checkExpert(JSON.stringify({ ...one(), checked: [] }), CODE_SEC).join('\n'), NOTHING);
});

test('title and where: at most 300 characters and one line, in an expert file, a merged list and the open list', () => {
  for (const k of ['title', 'where']) {
    for (const v of ['x'.repeat(301), 'two\nlines']) {
      const line = `"${k}" must be one line of at most 300 characters.`;
      assert.deepEqual(F.checkExpert(JSON.stringify(one({ [k]: v })), CODE_SEC), [`finding SEC-C1: ${line}`]);
      const m = merged(); m.findings[0][k] = v;
      assert.deepEqual(lead(m), [`merged finding C-1: ${line}`]);
      const o = openList(); o.findings[0][k] = v;
      assert.deepEqual(open(o), [`finding C-1: ${line}`]);
    }
    ok(one({ [k]: 'x'.repeat(300) }));
  }
});

test('lead and open list: over 200 KB, or more findings than the experts filed, is too large', () => {
  const large = n => `it is too large (over 200 KB or over ${n} findings): keep each proof to the lines that matter.`;
  const filed = n => {
    const half = e => X.expertFile(e, 'code', Array.from({ length: n / 2 }, (_, i) => X.finding(e, 'code', i + 1)));
    return { security: half('security'), performance: half('performance') };
  };
  const both = filed(100);
  assert.deepEqual(F.checkLead(JSON.stringify(X.leadFile('code', both)), { stage: 'code', experts: both }), []);
  const list = X.leadFile('code', both);
  list.findings.push(X.finding('security', 'code', 101, { id: 'C-101' })); list.order.push('C-101');
  assert.deepEqual(F.checkLead(JSON.stringify(list), { stage: 'code', experts: both }), [large(100)]);
  const big = merged(); big.findings[0].proof = 'x'.repeat(201 * 1024);
  assert.deepEqual(lead(big), [large(60)]);
  const o = openList(); o.findings[0].proof = 'x'.repeat(201 * 1024);
  assert.deepEqual(open(o), [large(60)]);
});

test('lead: why_lower shorter than 10 characters is not a reason', () => {
  const m = merged(); m.findings[0].severity = 'low';
  for (const why_lower of ['x', '         x         ']) {
    m.findings[0].why_lower = why_lower;
    has(lead(m), /merged finding C-1 is low but its source SEC-C1 is high/);
  }
  m.findings[0].why_lower = 'owner only';
  assert.deepEqual(lead(m), []);
});

test('where: an absolute path with a line is refused in an expert file', () => {
  for (const at of ['C:/nope/none.js:1', 'C:\\app\\a.js:1', 'D:/Source Code/app/a.js:41 (the query)', '/home/me/app/a.js:7']) {
    const path_ = at.replace(/ \(.*$/, '').replace(/:\d+$/, '');
    assert.deepEqual(F.checkExpert(JSON.stringify(one({ where: at })), CODE_SEC),
      [`finding SEC-C1: "where" names an absolute path, ${path_}: name the file from the project folder.`]);
  }
});

test('read by a team: files of experts that are not on it are ignored and named; the lists are merged against it', () => {
  const who = { stages: { plan: [], code: ['security', 'performance'], live: [] } };
  const writer = X.expertFile('writer', 'code', [X.finding('writer', 'code', 1)], { out_of_scope: ['a guide'] });
  const good = { 'code-security': sec(), 'code-performance': perf(), 'code-writer': writer, code: merged() };
  const got = F.read(project(good), 'demo', who);
  assert.deepEqual(got.broken, []);
  assert.deepEqual(got.ignored, [{ base: 'code-writer', expert: 'writer' }]);
  assert.deepEqual(Object.keys(got.experts).sort(), ['code-performance', 'code-security']);
  assert.deepEqual(got.out_of_scope, []);
  const lost = { ...good };
  delete lost['code-performance'];
  lost.code = X.leadFile('code', [sec()]);
  assert.deepEqual(F.read(project(lost), 'demo', who).broken, ['code']);
});

test('read and tally without a team take the one on record, once the build graph is made', () => {
  const who = { stages: { plan: [], code: ['security', 'performance'], live: [] } };
  const dir = project({ 'code-security': sec(), 'code-performance': perf(), 'code-writer': '{ half', code: merged() });
  const record = path.join(dir, '.jspark-forge', 'state', 'make-demo.json');
  fs.mkdirSync(path.dirname(record), { recursive: true });
  fs.writeFileSync(record, JSON.stringify({ buildGraph: null, team: who }));
  assert.deepEqual(F.read(dir, 'demo').broken, ['code']);
  fs.writeFileSync(record, JSON.stringify({ buildGraph: 'demo-build', team: who }));
  assert.deepEqual(F.read(dir, 'demo').broken, []);
});
