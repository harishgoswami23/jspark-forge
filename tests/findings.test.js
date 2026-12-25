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
    '/notes:2', 'the sign-in page', 'src/gone.js', 'C:\\app\\a.js:1']) ok(one({ where }), none);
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
  assert.deepEqual(lead(lower), ['merged finding C-1 is medium but its source SEC-C1 is high: keep the higher one, or say why in "why_lower".']);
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
  assert.deepEqual(change(f => f.push({ id: 'C-9', severity: 'low', state: 'open' })), ['"C-9" is in no merged list.']);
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
  assert.deepEqual(F.tally(dir, 'demo'), { high: { ...zero, open: 1 }, medium: { ...zero, notVerified: 1 }, low: zero, total: 2 });
  fs.writeFileSync(F.file(dir, 'demo', 'open'), '{ half');
  assert.equal(F.tally(dir, 'demo').high.open, 1);
  fs.writeFileSync(F.file(dir, 'demo', 'open'), JSON.stringify(X.openFile({ code }, f => (f.id === 'C-1' ? 'fixed' : 'open'))));
  assert.deepEqual(F.tally(dir, 'demo'), { high: { ...zero, fixed: 1 }, medium: { ...zero, open: 1 }, low: zero, total: 2 });
});

test('read never throws on a missing folder or a broken file', () => {
  const none = { experts: {}, lists: { plan: null, code: null, live: null }, open: null };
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
