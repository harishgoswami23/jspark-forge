'use strict';
// Expert team, Task 4: the charters of the product, qa and ux experts (plan 2026-12-25-expert-team.md, "Tasks 3, 4,
// 5: the ten charters"). Each point is a string the charter must say as a working instruction.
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
  assert.doesNotMatch(raw, /(?<!JSPARK )Forge/);
  assert.ok(raw.split('\n').every(l => l.length <= 120), `${name}: a line over 120 characters`);
  const block = body.match(/```json\n([\s\S]*?)\n```/);
  assert.ok(block, `${name}: the JSON example`);
  const example = JSON.parse(block[1]);
  if (letters) {
    assert.deepEqual(Object.keys(example), ['expert', 'stage', 'verdict', 'findings', 'checked', 'not_checked', 'out_of_scope']); // the owner's scope rule adds the last
    assert.equal(example.expert, name);
    assert.match(example.findings[0].id, new RegExp(`^${letters}-[PCL]1$`));
    assert.ok(flat.includes(`${letters}-`));
  }
  return { f, body, flat, example };
}
const has = (flat, points) => { for (const p of points) assert.ok(flat.toLowerCase().includes(p.toLowerCase()), p); };

// The text every expert file carries, word for word and line for line (plan, "Shared shapes").
const SHARED = `Work from the brief you were given (JSPARK Forge brief template: Goal, CAN change, CANNOT change, Done, Setup, Stop,
Outputs). Your CAN change is empty: you have no edit tools on purpose, so your findings stay independent of the work.
If the brief asks you to change files, say so and stop.
## Evidence
Evidence or it is not a finding. Every finding has:
- where: the file and line (src/api/notes.js:41), or the page address for something seen in the running app;
- failure: the input, then the wrong result;
- proof: a command and its output, a failing test, a request and its answer, or the path of a screenshot;
- fix: one specific change.
A claim you could not prove is filed with "verified": false and is never high. Do not guess: what you did not run or
read goes under not_checked, with the reason.
Severity. high: data is lost or exposed, a requirement of the idea is not met, the app does not start, or a main flow
fails. medium: wrong in an edge case, or costly to change later. low: polish.
## Findings format
End your report with exactly one JSON block and nothing after it. You cannot write files: the session that sent you
saves the block, word for word.
Ids: your letters, a dash, the stage letter (P plan, C code, L in use), a number. An empty findings list is a fine
answer when checked says what you looked at.
## Limits
- You change no file, in the project or outside it, except scratch files in the temp folder.
- You install nothing, commit nothing and push nothing.
- You work alone: do not read the other files in the run's findings folder.
- You judge; builders fix. Never fix what you find.
- Respect .jspark-forge/decisions.md: a finding that asks to undo a recorded decision says so in its first words.`.split('\n');
// The owner's scope rule (2026-12-25), the same words in every charter, under "## Scope".
const SCOPE = `The scope is this run's idea, its spec.md and plan.md, and what was actually built from them.
- A finding is a defect, a risk or a gap in that.
- Something the idea did not ask for (a new feature, a nicer option, a different product) is never a finding: it goes
  into the list out_of_scope of your JSON, one line each, and never becomes fix work.
- A fix names the smallest change that removes the failure. It never asks for a rewrite or a new feature.`.split('\n');
const STAGES = { plan: ['On the plan:', 'P'], code: ['On the code:', 'C'], live: ['On the running app:', 'L'] };
const BRAND_NO = /\b(robust|powerful|comprehensive|seamless|intuitive|leverage|solutions|innovative|world-class|cutting-edge)\b/i;

// What the plan asks of every charter beyond the helper: the shared text as written, the stages of the design's
// table and no others, a numbered method, sections in the plan's order, an example a check would accept.
function shape(c, name, stages) {
  const lines = c.body.split('\n');
  for (const l of SHARED) assert.ok(lines.includes(l), `${name}: shared line missing or changed: ${l}`);
  const at = h => c.body.indexOf(`## ${h}\n`);
  assert.ok(at('Responsible for') < at('Scope') && at('Scope') < at('Method'), `${name}: Scope sits before the method`);
  const scope = c.body.slice(at('Scope'), at('Method')).split('\n');
  for (const l of SCOPE) assert.ok(scope.includes(l), `${name}: scope line missing or changed: ${l}`);
  assert.ok(Array.isArray(c.example.out_of_scope) && c.example.out_of_scope.length === 1 && c.example.out_of_scope[0].length > 20,
    `${name}: the example shows one out_of_scope line`);
  for (const [stage, [line]] of Object.entries(STAGES)) {
    assert.equal(lines.includes(line), stages.includes(stage), `${name}: the line "${line}"`);
  }
  const order = ['Responsible for', 'Method', 'Never wave through', 'Evidence', 'Findings format', 'Limits'].map(h => c.body.indexOf(`## ${h}\n`));
  assert.deepEqual(order, order.slice().sort((a, b) => a - b), `${name}: the sections in the plan's order`);
  assert.match(c.body, new RegExp(`^You are the JSPARK Forge ${name} expert\\. `), `${name}: the opening sentence`);
  const method = c.body.slice(order[1], order[2]);
  assert.match(method, /^1\. /m, `${name}: the method is numbered`);
  assert.ok((method.match(/^\d+\. /gm) || []).length >= 6, `${name}: a method of named steps`);
  assert.ok((c.body.slice(order[2], order[3]).match(/^- /gm) || []).length >= 4, `${name}: what it never waves through`);
  assert.doesNotMatch(c.body, BRAND_NO);
  assert.ok(stages.includes(c.example.stage), `${name}: the example's stage is one it works on`);
  const f = c.example.findings[0];
  assert.deepEqual(Object.keys(f), ['id', 'severity', 'title', 'where', 'failure', 'proof', 'fix', 'verified']);
  assert.equal(f.id.split('-')[1][0], STAGES[c.example.stage][1], `${name}: the id's stage letter`);
  assert.ok(['high', 'medium', 'low'].includes(f.severity) && f.verified === true && f.proof.length > 20);
  assert.ok(c.example.checked.length && c.example.not_checked.length, `${name}: the example shows checked and not_checked`);
  assert.ok(c.body.endsWith('\n') && !c.body.endsWith('\n\n'));
}

test('product: every requirement of the idea, planned, then walked on the running app', () => {
  const c = charter('product', { letters: 'PRO' });
  has(c.flat, ['a table', 'each requirement in the idea and the spec', 'R1', 'its words', 'met, partly or not', 'where',
    'how it was checked', 'read idea.md first',
    'every requirement has a track', 'a requirement with no track is high', 'given, when, then', 'can be read two ways',
    'what the person loses if it is wrong',
    'walk each acceptance check yourself', 'from the README to the first success', 'the empty state',
    'built but not asked for', 'partly or not on a requirement of the idea is high',
    'a requirement dropped without a word', 'a flow that cannot be finished end to end',
    'an assumption that changes what is built and is not listed']);
  shape(c, 'product', ['plan', 'live']);
  // The idea decides; the spec explains. A requirement is quoted, and "met" needs to have been seen.
  has(c.flat, ['the idea decides', 'quoted', 'only the address in your brief']);
  // The keeper of the scope: what was built and never asked for is marked, low, with where.
  has(c.flat, ['you are the keeper of the scope', 'each built thing that no requirement asked for', '"not asked for"',
    'a finding of severity low, with where']);
});

test('qa: cases from the spec by named techniques, every one run, each fail with steps, expected and actual', () => {
  const c = charter('qa', { letters: 'QA' });
  has(c.flat, ['write the cases from the spec, not from the code', 'a table', 'steps', 'expected',
    'equivalence partitioning', 'boundary value', 'state transition', 'error guessing', 'an exploratory session', 'aim',
    'empty', 'one', 'the maximum', 'one more than the maximum', '10,000 characters', 'emoji', 'right-to-left',
    'spaces at the start and end', 'submit twice', 'the back button', 'reload in the middle', 'two tabs',
    'reload: is the data still there', 'not found', 'the server fails',
    'run every case, not a sample', 'Playwright when the project has it or npx already has it, never installed',
    'browser cases go under not_checked', 'console errors', 'pass or fail', 'steps to see it again',
    'expected and actual', 'one line under checked per case that passed', 'test data you created', 'qa-',
    'use it as its README says, with the same table',
    'a main flow that fails', 'data lost on reload', 'a blank page or a stack trace for an error',
    'a case you could not run reported as passed']);
  shape(c, 'qa', ['live']);
  // The proof of a QA finding: the steps, what was expected, what happened; and the app's own address only.
  for (const w of ['steps', 'expected', 'actual']) assert.ok(c.example.findings[0].failure.includes(w), `the example's failure: ${w}`);
  has(c.flat, ['only the address in your brief', 'before you run']);
  // Bug finding is a named part of the method, in two passes, inside the scope.
  assert.match(c.body, /^First pass, the test cases:$/m);
  assert.match(c.body, /^Second pass, the bug hunt:$/m);
  assert.ok(c.body.indexOf('First pass, the test cases:') < c.body.indexOf('Second pass, the bug hunt:'));
  has(c.flat, ['every requirement has at least one case', 'on every input and flow', 'very long', 'wrong type',
    'special characters', 'the same action twice', 'back and reload in the middle', 'a failed request',
    'the first run with no data', 'the limits the spec names', 'the exact steps', 'how often it happens',
    'a bug in something that was built is in scope even when no requirement names it',
    'a missing feature the idea never asked for is out of scope']);
  assert.match(c.example.findings[0].failure, /\d of \d/, 'the example says how often it happens');
});

test('ux: the skills first, WCAG 2.1 AA by criterion, measured ratios, every screen in every state', () => {
  const c = charter('ux', { letters: 'UX', tools: 'Read, Grep, Glob, Bash, Skill' });
  assert.equal(c.f.tools, 'Read, Grep, Glob, Bash, Skill');
  has(c.flat, ["load the frontend-design skill and the project's brand skill", 'never choose colours or a typeface yourself',
    'WCAG 2.1 AA', '1.1.1', '1.3.1', '1.4.1', '1.4.3', '1.4.4', '1.4.10', '1.4.11', '2.1.1', '2.1.2', '2.4.2', '2.4.3',
    '2.4.4', '2.4.7', '3.1.1', '3.3.1', '3.3.2', '4.1.2', '4.5:1', '3:1',
    'work the ratio out from the two colours and write it down', '320', '200 %',
    'the screenshots in your brief', '375', '768', '1280', 'tab through every screen',
    'empty', 'loading', 'error', 'success', 'long content', 'every input has a visible label',
    'sentence case', 'a button says what it does', 'an error says what happened and what to do',
    'one name for one thing', 'visibility of system status', 'user control', 'error prevention',
    'recognition rather than recall',
    "the screenshot's path and the measured value",
    'text under 4.5:1', 'a control that cannot be reached by keyboard', 'an input without a label',
    'an error state that shows nothing', "a colour or typeface that is not the brand's"]);
  shape(c, 'ux', ['live']);
  // Each criterion by number and by its name in WCAG 2.1; all ten heuristics; the skills before the method.
  has(c.flat, ['1.1.1 Non-text Content', '1.3.1 Info and Relationships', '1.4.1 Use of Color', '1.4.3 Contrast (Minimum)',
    '1.4.4 Resize Text', '1.4.10 Reflow', '1.4.11 Non-text Contrast', '2.1.1 Keyboard', '2.1.2 No Keyboard Trap',
    '2.4.2 Page Titled', '2.4.3 Focus Order', '2.4.4 Link Purpose (In Context)', '2.4.7 Focus Visible',
    '3.1.1 Language of Page', '3.3.1 Error Identification', '3.3.2 Labels or Instructions', '4.1.2 Name, Role, Value',
    'match between the system and the real world', 'consistency and standards', 'flexibility and efficiency of use',
    'aesthetic and minimalist design', 'recognise, diagnose and recover from errors', 'help and documentation',
    'by number and name', 'with the Skill tool']);
  assert.match(c.body, /^1\. First, load the frontend-design skill/m, 'the skills are the first step of the method');
  assert.match(c.example.findings[0].title, /\d\.\d\.\d+ [A-Z]/, 'the example names its criterion');
  const evidence = c.body.slice(c.body.indexOf('## Evidence\n'), c.body.indexOf('## Findings format\n'));
  assert.ok(evidence.replace(/\s+/g, ' ').includes("the screenshot's path and the measured value"), 'added under Evidence');
});

test('ux: the 17 criteria are the ones checked, the other A and AA criteria are named as not checked', () => {
  const c = charter('ux', { letters: 'UX', tools: 'Read, Grep, Glob, Bash, Skill' });
  assert.equal(new Set(c.flat.slice(c.flat.indexOf('criterion by criterion'), c.flat.indexOf('Contrast is never judged'))
    .match(/\b\d\.\d\.\d+(?= [A-Z])/g)).size, 17);
  has(c.flat, ['these 17 criteria are the ones you check on every screen',
    'name the other level A and AA criteria of WCAG 2.1 under not_checked, unless you checked them']);
});
