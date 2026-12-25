'use strict';
// Plan 2026-12-25-expert-team, Task 13: the README, spec 5.10a, changelog Rev 27 and the next release notes say what the
// expert team is, what it costs, and what is enforced or only asked for.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');
const flat = s => s.replace(/\s+/g, ' ');
const HELPERS = ['architect', 'security', 'product', 'database', 'qa', 'devops', 'performance', 'ux', 'writer', 'lead'];

// From a heading (or a line that opens a part) to the next line that matches `end`.
function part(text, start, end) {
  const i = text.indexOf(`\n${start}`);
  assert.ok(i >= 0, `"${start}"`);
  const rest = text.slice(i + 1 + start.length);
  const j = rest.search(end);
  return start + (j < 0 ? rest : rest.slice(0, j));
}

const readme = () => read('README.md');
const helpers = () => part(readme(), '## Which model does what (helpers)', /\n## /);
const make = () => part(readme(), '## Make: from an idea to a running app', /\n## /);
const teamPart = () => part(make(), '**The team.**', /\n\*\*New in graph files\.\*\*/);
const specMake = () => part(read('docs', 'spec.md'), '### 5.10a Make', /\n### /);
const specTeam = () => part(specMake(), '**The expert team.**', /\n\*\*Before a run\.\*\*/);
const rev27 = () => part(read('docs', 'changelog.md'), '### Rev 27: the expert team, ten helpers that judge a make run (2026-12-25)', /\n### /);
const notes = () => part(read('docs', 'release-notes', 'v0.10.0.md'), '## The expert team', /\n## /);

const NEW_PARTS = { 'README helpers': helpers, 'README team': teamPart, 'spec team': specTeam, 'Rev 27': rev27, 'release notes': notes };

test('the new parts hold no dash character, no bare "Forge", and no line over 120 characters in the README', () => {
  for (const [name, cut] of Object.entries(NEW_PARTS)) {
    assert.doesNotMatch(cut(), /[\u2013\u2014]/, name);
    assert.doesNotMatch(cut(), /(?<!JSPARK )Forge\b/, name);
  }
  for (const l of teamPart().split('\n')) assert.ok(l.startsWith('|') || l.length <= 120, l);
});

test('the README lists fourteen helpers, with a row for each of the ten experts', () => {
  const s = helpers();
  assert.ok(s.includes('fourteen helpers'));
  for (const h of HELPERS) assert.match(s, new RegExp(`^\\| \`jspark-forge:${h}\` \\|`, 'm'), h);
  for (const h of HELPERS) assert.ok(fs.existsSync(path.join(ROOT, 'agents', `${h}.md`)), h);
});

test('the README make section says who works, how findings travel and what is new in graph files', () => {
  const s = flat(make());
  for (const w of ['**The team.**', '--team lean', 'check-findings', 'done with open findings', '{forge}', 'replaces',
    '**Enforced**', '**Asked for**', '40 working steps', '22', 'plan-revise', 'code-lead', 'live-lead', 'app-final',
    'check-verify', 'not committed', 'certifies nothing', 'SOC 2']) assert.ok(s.includes(w), w);
  assert.doesNotMatch(s, /review-2/);
  const cost = flat(part(make(), '**What it costs.**', /\n\n\*\*/));
  for (const w of [/\b20\b/, /\b8\b/, /several times the tokens and time/, /without the team/]) assert.match(cost, w);
});

test('spec 5.10a has the expert team: three stages, what is enforced, and that it certifies nothing', () => {
  const s = flat(specTeam());
  for (const w of ['plan', 'code', 'running app', 'certifies nothing', 'Enforced', 'Asked for', 'out_of_scope', 'seen late:',
    '--team lean', 'not committed']) assert.ok(s.includes(w), w);
  assert.doesNotMatch(flat(specMake()), /review-2/);
  const spec = read('docs', 'spec.md');
  assert.doesNotMatch(flat(spec), /[Oo]ne of the four helpers|ships four helper|\(the four helpers/);
  assert.match(spec, /fourteen helper/);
});

test('the changelog has Rev 27 and the release notes have the expert team', () => {
  assert.match(flat(rev27()), /\*\*What:\*\*.*\*\*Why \[owner, 2026-12-25\]:\*\*/);
  for (const w of ['--team lean', 'done with open findings', '{forge}', 'replaces', 'certifies nothing']) {
    assert.ok(flat(notes()).includes(w), w);
  }
});

test('the two rules the owner added are in the docs and in the design, in his words', () => {
  const design = read('docs', 'superpowers', 'specs', '2026-12-25-expert-team-design.md');
  const added = part(design, '## Added by the owner after the plan (2026-12-25)', /\n## /);
  assert.ok(design.endsWith(added), 'the last section');
  for (const q of ['"QA & bug finding should be done within the scope"', '"AI models keep finding bugs in one another"']) {
    assert.ok(flat(added).includes(q), q);
  }
  for (const [name, cut] of Object.entries({ design: () => added, readme: teamPart, spec: specTeam })) {
    for (const w of ['out_of_scope', 'seen late:', 'never rises above low', '2 fix rounds']) {
      assert.ok(flat(cut()).includes(w), `${name}: ${w}`);
    }
  }
  const d = flat(design);
  assert.ok(!d.includes('about 30 steps') && d.includes('40 working steps and 22 on standby'));
  assert.ok(!d.includes('the same experts check their own findings again') && d.includes('the lead checks again, once'));
});

test('the docs say what the review of the team found: WCAG, the planner and lean, findings files, file:line', () => {
  const design = flat(read('docs', 'superpowers', 'specs', '2026-12-25-expert-team-design.md'));
  assert.match(helpers(), /^\| `jspark-forge:ux` \|.*17 criteria of WCAG 2\.1 AA/m);
  assert.ok(design.includes('17 criteria of WCAG 2.1 AA'));
  assert.ok(!design.includes('committed by `make finish`'));
  assert.ok(design.includes('They are not committed, because they can hold working attack input'));
  assert.ok(!design.includes('`lead` can never be switched off'));
  assert.ok(!design.includes('that `security`, `product` and `lead` ran'));
  assert.equal(design.split('never off for the planner; lean leaves product out and the summary says so').length - 1, 2);
  assert.ok(flat(make()).includes('a file named with a line number must be a file of the project, named from the project folder'));
  assert.ok(flat(notes()).includes('A make run started before the team (on the unreleased make branch) is not carried over'));
});

test('the README says what else the summary holds: lowered findings, ignored files, a missing merged list', () => {
  const s = flat(make());
  for (const w of ['The summary also lists each finding the lead lowered in severity.',
    'It names each findings file that was ignored because its expert was not on this run.',
    'A run whose merged list of findings is missing ends "done with open findings".']) assert.ok(s.includes(w), w);
});
