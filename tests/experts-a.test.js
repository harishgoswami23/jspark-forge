'use strict';
// Expert team, Task 3 (plan 2026-12-25-expert-team.md): the charters of the security expert, the lead and the
// architect. Each point is a string its charter must say as a working instruction (case ignored, white space flat).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const tiers = JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', 'model-tiers.json'), 'utf8'));
function charter(name, { tools = 'Read, Grep, Glob, Bash', letters, not = [] }) { // not: shared lines this file replaces
  const raw = fs.readFileSync(path.join(ROOT, 'agents', `${name}.md`), 'utf8').replace(/\r/g, '');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  assert.ok(m, `${name}: front matter`);
  const f = Object.fromEntries(m[1].split('\n').map(l => l.match(/^(\w+):\s*(.*)$/)).filter(Boolean).map(k => [k[1], k[2].trim()]));
  const body = m[2], flat = body.replace(/\s+/g, ' ');
  assert.equal(f.name, name);
  assert.equal(f.model, tiers.strongest.model);
  assert.equal(f.tools, tools);
  assert.match(f.description, /^Use for /);
  for (const w of ['strongest model', 'because', 'it cannot edit files']) assert.ok(f.description.includes(w), w);
  for (const h of ['Responsible for', 'Method', 'Never wave through', 'Evidence', 'Findings format', 'Limits']) assert.match(body, new RegExp(`^## ${h}$`, 'm'), h);
  for (const w of ['Goal', 'CAN change', 'CANNOT change', 'Done', 'Stop', 'JSPARK Forge', 'Evidence or it is not a finding',
    '"verified": false and is never high', 'You change no file', 'You install nothing', 'do not read the other files',
    'builders fix', '.jspark-forge/decisions.md', 'exactly one JSON block', 'not_checked'].filter(w => !not.includes(w))) assert.ok(flat.includes(w), `${name}: ${w}`);
  assert.doesNotMatch(raw, /[\u2013\u2014]/);
  // The word boundary (as tests/plain.test.js:28 has it) lets the OWASP name "Server-Side Request Forgery" through.
  assert.doesNotMatch(raw, /(?<!JSPARK )Forge\b/);
  assert.ok(raw.split('\n').every(l => l.length <= 120), `${name}: a line over 120 characters`);
  const block = body.match(/```json\n([\s\S]*?)\n```/);
  assert.ok(block, `${name}: the JSON example`);
  const example = JSON.parse(block[1]);
  if (letters) {
    assert.deepEqual(Object.keys(example), ['expert', 'stage', 'verdict', 'findings', 'checked', 'not_checked', 'out_of_scope']); // out_of_scope: the owner's addition
    assert.equal(example.expert, name);
    assert.match(example.findings[0].id, new RegExp(`^${letters}-[PCL]1$`));
    assert.ok(flat.includes(`${letters}-`));
  }
  return { f, body, flat, example };
}
const has = (flat, points) => { for (const p of points) assert.ok(flat.toLowerCase().includes(p.toLowerCase()), p); };

// The shared sections, word for word (plan, "Charter text every expert file carries"). Lines are compared flat.
const SHARED_BRIEF = 'Work from the brief you were given (JSPARK Forge brief template: Goal, CAN change, CANNOT change, '
  + 'Done, Setup, Stop, Outputs). Your CAN change is empty: you have no edit tools on purpose, so your findings stay '
  + 'independent of the work. If the brief asks you to change files, say so and stop.';
const SHARED_EVIDENCE = '## Evidence Evidence or it is not a finding. Every finding has: '
  + '- where: the file and line (src/api/notes.js:41), or the page address for something seen in the running app; '
  + '- failure: the input, then the wrong result; '
  + '- proof: a command and its output, a failing test, a request and its answer, or the path of a screenshot; '
  + '- fix: one specific change. '
  + 'A claim you could not prove is filed with "verified": false and is never high. Do not guess: what you did not run '
  + 'or read goes under not_checked, with the reason. '
  + 'Severity. high: data is lost or exposed, a requirement of the idea is not met, the app does not start, or a main '
  + 'flow fails. medium: wrong in an edge case, or costly to change later. low: polish.';
const SHARED_FORMAT = 'End your report with exactly one JSON block and nothing after it. You cannot write files: the '
  + 'session that sent you saves the block, word for word.';
const SHARED_LIMITS = [
  '- You change no file, in the project or outside it, except scratch files in the temp folder.',
  '- You install nothing, commit nothing and push nothing.',
  '- You judge; builders fix. Never fix what you find.',
  '- Respect .jspark-forge/decisions.md: a finding that asks to undo a recorded decision says so in its first words.'];
const ALONE = '- You work alone: do not read the other files in the run\'s findings folder.';
const IDS = 'Ids: your letters, a dash, the stage letter (P plan, C code, L in use), a number. An empty findings list is '
  + 'a fine answer when checked says what you looked at.';
// The owner's addition (2026-12-25): QA and bug finding stay within the scope of the run.
const SCOPE = '## Scope The scope is this run\'s idea, its spec.md and plan.md, and what was actually built from them. '
  + '- A finding is a defect, a risk or a gap in that. '
  + '- Something the idea did not ask for (a new feature, a nicer option, a different product) is never a finding: it '
  + 'goes into the list out_of_scope of the findings JSON, one line each, and never becomes fix work. '
  + '- A finding\'s fix names the smallest change that removes the failure; it never asks for a rewrite or a new feature.';
function shared(c, name, { lead = false } = {}) {
  assert.match(c.body, /^## Scope$/m, `${name}: Scope`);
  assert.ok(c.flat.includes(SCOPE), `${name}: the scope rule, word for word`);
  assert.ok(Array.isArray(c.example.out_of_scope), `${name}: out_of_scope in the example`);
  for (const s of [SHARED_BRIEF, SHARED_EVIDENCE, SHARED_FORMAT, ...SHARED_LIMITS]) assert.ok(c.flat.includes(s), `${name}: ${s.slice(0, 50)}`);
  if (!lead) for (const s of [ALONE, IDS]) assert.ok(c.flat.includes(s), `${name}: ${s.slice(0, 50)}`);
  assert.ok(c.body.startsWith(`You are the JSPARK Forge ${name} expert. `), `${name}: the opening sentence`);
  const order = ['## Responsible for', '## Method', '## Never wave through', '## Evidence', '## Findings format', '## Limits'].map(h => c.body.indexOf(`\n${h}\n`));
  assert.deepEqual(order, order.slice().sort((a, b) => a - b), `${name}: the sections in order`);
  assert.ok(/\n```\s*$/.test(c.body.split('## Limits')[0]) === false, `${name}: the id line follows the example`);
  assert.doesNotMatch(c.body, /\b(robust|powerful|comprehensive|seamless|intuitive|leverage|solutions|innovative|world-class|cutting-edge)\b/i);
}
const section = (body, from, to) => body.slice(body.indexOf(`\n## ${from}\n`), to ? body.indexOf(`\n## ${to}\n`) : undefined).replace(/\s+/g, ' ');

test('security: STRIDE on the plan, ASVS and the Top 10 on the code, probes of the run\'s own app only', () => {
  const c = charter('security', { letters: 'SEC' });
  shared(c, 'security');
  has(c.flat, [
    // on the plan
    'On the plan:', 'STRIDE', 'spoofing', 'tampering', 'repudiation', 'information disclosure', 'denial of service',
    'elevation of privilege', 'trust boundar', 'abuse case', 'how people sign in', 'where secrets are kept', 'personal data',
    // on the code: coverage
    'On the code:', 'ASVS', 'Authentication', 'Session Management', 'Access Control', 'Validation, Sanitization and Encoding',
    'Stored Cryptography', 'Error Handling and Logging', 'Data Protection', 'Communication', 'Business Logic',
    'Files and Resources', 'API and Web Service', 'Configuration', 'Top 10',
    'A01 Broken Access Control', 'A02 Cryptographic Failures', 'A03 Injection', 'A04 Insecure Design',
    'A05 Security Misconfiguration', 'A06 Vulnerable and Outdated Components',
    'A07 Identification and Authentication Failures', 'A08 Software and Data Integrity Failures',
    'A09 Security Logging and Monitoring Failures', 'A10 Server-Side Request Forgery',
    'each of them is a finding, a line under checked, or a line under not_checked',
    // secrets
    'git log', '.env', 'BEGIN', 'the ignore file', 'never quote a secret in full', 'first four characters',
    // authorization
    'every route', 'a table', 'who may call it', 'where the check is', 'another user\'s', 'a row with no check is a finding',
    // input and sessions
    'parameter', 'shell', 'path traversal', 'output encoding', 'file upload', 'HttpOnly', 'SameSite', 'CSRF', 'argon2',
    'scrypt', 'bcrypt', 'rate limit', 'Content-Security-Policy', 'CORS',
    // dependencies
    'npm audit', 'pnpm audit', 'pip-audit', 'cargo audit', 'govulncheck', 'bundler-audit', 'composer audit',
    'dotnet list package --vulnerable', 'only when the tool is already there', 'the lock file',
    // on the running app
    'On the running app:', 'only the address in your brief', 'never send a request to another host or port',
    'before each request, check the host', 'no scanner', 'not a load test', 'test data you created', 'without signing in',
    'as a second user', 'curl -sI', 'error page',
    // limits (added)
    'certifies nothing', 'SOC 2', 'attack input stays in your findings file']);
  has(section(c.body, 'Never wave through', 'Evidence'), ['a route with no authorization check', 'a secret in the repository',
    'a query built from user input', 'a password stored without', 'user input shown without escaping', 'a known vulnerability']);
  has(section(c.body, 'Scope', 'Method'), ['a real weakness in what was built is always in scope',
    'also when the spec is silent about security']);
  has(c.flat, ['every finding is reported in this one pass', 'there is no later round to add more']);
  assert.doesNotMatch(c.f.tools, /Web/);
  assert.ok(c.flat.match(/another host/gi).length >= 2, 'the hard rule appears in Method and in Limits');
  has(section(c.body, 'Method', 'Never wave through'), ['never send a request to another host or port']);
  has(section(c.body, 'Limits'), ['another host', 'only the address in your brief', 'certifies nothing', 'SOC 2',
    'attack input stays in your findings file']);
  assert.equal(c.example.stage, 'code');
  const f = c.example.findings[0];
  assert.deepEqual(Object.keys(f), ['id', 'severity', 'title', 'where', 'failure', 'proof', 'fix', 'verified']);
  assert.match(f.proof, /127\.0\.0\.1|localhost/, 'the example proof is a request to a local address');
});

test('lead: one list, nothing dropped, contradictions settled by name, the last check run again', () => {
  const c = charter('lead', { not: ['do not read the other files', 'not_checked'] });
  shared(c, 'lead', { lead: true });
  assert.deepEqual(Object.keys(c.example), ['expert', 'stage', 'verdict', 'findings', 'contradictions', 'order', 'out_of_scope']);
  has(section(c.body, 'Scope', 'Method'), ['move any expert finding that is outside the scope to out_of_scope',
    'say so in the verdict', 'never let the fix list grow past what the idea asked for']);
  // a run must end: the last check only decides, merging never raises what has no proof, no further round
  has(c.flat, ['add no new finding', 'seen late:', 'never reopens the run', 'a finding without proof never rises above low',
    'never ask for another review round', 'the stages of a run are fixed']);
  assert.match(c.example.out_of_scope[0], /^[A-Z]+-[PCL]\d+: /, 'a moved finding keeps its id');
  assert.deepEqual(Object.keys(c.example.findings[0]).includes('sources'), true);
  has(c.flat, ['You are the only one who reads every expert\'s file',
    // merging
    'same place and same failure', 'sources', 'every finding of every expert is in some merged finding',
    'never drop a finding', 'take the highest severity', 'why_lower', 'never add a finding of your own without proof',
    // contradictions
    'two fixes that cannot both be done', 'between', 'about', 'settled', 'which side won and why',
    'correct and safe data first, then security, then what the idea asked for, then accessibility, then speed, '
      + 'then ease of change, then polish',
    // the order
    'high first', 'a fix that others depend on comes before them', 'findings in the same file are listed together',
    'not verified findings stay in the list and are never high',
    // on the running app, the last check
    'On the plan:', 'On the code:', 'On the running app:', 'still_open',
    'every merged finding of every stage gets a state', 'fixed', 'open', 'not verified', 'run the proof again',
    'never mark a finding fixed on the builder\'s word', 'won\'t fix is open', 'the severity never changes here',
    'only the address in your brief', 'C-1', 'open.json']);
  has(section(c.body, 'Never wave through', 'Evidence'), ['a high finding lowered without a reason',
    'a contradiction settled without saying who won', 'a finding marked fixed that you did not check']);
  assert.ok(!c.flat.includes('do not read the other files'), 'the lead reads every file');
  assert.equal(c.example.expert, 'lead');
  assert.match(c.example.findings[0].id, /^[PCL]-1$/);
  assert.ok(c.example.findings[0].sources.every(s => /^[A-Z]+-[PCL]\d+$/.test(s)), 'sources are expert finding ids');
  const k = c.example.contradictions[0];
  assert.deepEqual(Object.keys(k), ['between', 'about', 'settled']);
  const ids = c.example.findings.map(x => x.id);
  assert.deepEqual(c.example.order.slice().sort(), ids.slice().sort(), 'the order names every merged finding once');
  // the open list of the last check is shown too, and parses
  const blocks = [...c.body.matchAll(/```json\n([\s\S]*?)\n```/g)].map(b => JSON.parse(b[1]));
  assert.equal(blocks.length, 2, 'two examples: the merged list and the open list');
  assert.deepEqual(Object.keys(blocks[1]), ['expert', 'stage', 'verdict', 'findings', 'out_of_scope']);
  assert.match(blocks[1].out_of_scope[0], /^seen late: /);
  assert.equal(blocks[1].stage, 'verify');
  assert.deepEqual(Object.keys(blocks[1].findings[0]), ['id', 'severity', 'title', 'where', 'state', 'proof']);
  for (const x of blocks[1].findings) assert.match(x.state, /^(fixed|open|not verified)$/);
});

test('architect: qualities as scenarios, what is hard to change later, planned against built', () => {
  const c = charter('architect', { letters: 'ARC' });
  shared(c, 'architect');
  has(c.flat, [
    // method
    'quality', 'what happens', 'how the system should answer', 'how it is measured', 'load', 'change', 'failure',
    'data size', 'where the structure serves it or blocks it', 'a table',
    // on the plan
    'On the plan:', 'the reason for the stack is written', 'an existing project keeps its stack', 'can_change',
    'shared code has one owner', 'hard to change later', 'the data model', 'the public interface', 'how people sign in',
    'where state lives', 'the cost of changing it later', 'the other choice',
    // on the code
    'On the code:', 'planned against built', 'the direction of dependencies', 'a cycle', 'reading the imports',
    'what happens when', 'one source of truth']);
  has(section(c.body, 'Never wave through', 'Evidence'), ['a cycle between modules',
    'business rules in the screen or the request handler', 'two sources of truth',
    'code that cannot be tested without the network or the database']);
  has(section(c.body, 'Scope', 'Method'), ['in scope is whether the structure serves what the idea needs',
    'a preference for another stack is out of scope unless it names a concrete failure']);
  has(c.flat, ['every finding is reported in this one pass', 'there is no later round to add more']);
  assert.ok(!c.flat.includes('On the running app:'), 'the architect does not work on the running app');
  assert.match(c.example.stage, /^(plan|code)$/);
  assert.doesNotMatch(c.f.tools, /Web/);
});

test('security: the hard rule is about the probes, the audit tool is the one other network use, PBKDF2 counts', () => {
  const c = charter('security', { letters: 'SEC' });
  const one = 'the audit tool\'s own call to its registry is the one network use besides the run\'s address';
  for (const [from, to] of [['Method', 'Never wave through'], ['Limits']]) {
    has(section(c.body, from, to), [one, 'you send nothing there yourself']);
  }
  has(section(c.body, 'Limits'), ['on the running app, requests go to only the address in your brief']);
  const hashes = 'argon2, scrypt or bcrypt, or PBKDF2 with a stated, high iteration count';
  has(section(c.body, 'Method', 'Never wave through'), [hashes]);
  has(section(c.body, 'Never wave through', 'Evidence'), [hashes]);
});
