'use strict';
// Make design, section 7: the make skill, and the notes for the build loop and the builder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { lintSkill } = require('../scripts/lib/lint');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8').replace(/\r/g, '');
const flat = (...p) => read(...p).replace(/\s+/g, ' ');
const FORGE = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/forge.js"';

test('the make skill exists, is named make and passes the lint', () => {
  const t = read('skills', 'make', 'SKILL.md');
  assert.deepEqual(lintSkill(t, 'skills/make/SKILL.md'), []);
  assert.match(t, /^name: make$/m);
  assert.match(t, /^description: Use when the user runs \/jspark-forge:make or asks to build an app or a feature from an idea without being asked questions\.$/m);
});

test('the make skill names every command of the run, with the plugin path', () => {
  const t = read('skills', 'make', 'SKILL.md');
  for (const c of ['make start', 'make graph <name>', 'make finish <name>', 'make stop <name>', 'make status <name>',
    'graph next <name>-plan', 'graph next <name>-build', 'graph app <name>-build app']) {
    assert.ok(t.includes(`${FORGE} ${c}`), c);
  }
  for (const s of ['at most 2 times', '10-minute', 'in one message', 'git push', 'gh pr create', 'TRUST GRAPH',
    '/jspark-forge:init --mine']) assert.ok(t.replace(/\s+/g, ' ').includes(s), s);
});

test('the make skill: commit first without asking, no questions, and what is enforced or only asked for', () => {
  const t = flat('skills', 'make', 'SKILL.md');
  assert.match(t, /commit them with a plain message and start again, without asking/);
  assert.match(t, /never ask the user anything/i);
  assert.match(t, /working copy its hand-out names/);
  assert.match(t, /never in the main copy/);
  assert.match(t, /Enforced/);
  assert.match(t, /Asked for/);
  assert.match(t, /not one that also edited the main copy/);
  for (const s of [/the app's link/, /the board's path/, /screenshots/, /every assumption/, /verdict/, /open findings/, /time and tokens/]) assert.match(t, s);
});

test('the make skill: the team, who reads what, and --team lean', () => {
  const t = flat('skills', 'make', 'SKILL.md');
  for (const s of ['`/jspark-forge:make --team lean <idea>`', `${FORGE} make start --team lean`, 'the whole team', 'the plan',
    'the code', 'the running app']) assert.ok(t.includes(s), s);
});

test('the make skill: an expert\'s JSON is saved word for word, and a refused file goes back to the same expert', () => {
  const t = flat('skills', 'make', 'SKILL.md');
  for (const s of ['cannot write files', 'Write tool', 'word for word', 'findings/<stage>-<expert>.json', 'findings/<stage>.json',
    'open.json', 'Never correct, shorten or complete the JSON yourself', 'Refused:', 'redo-', 'the same expert',
    'At most 2 times', "Never paste one expert's findings into another expert's prompt", 'Never fix a finding yourself',
    'never skip an expert']) assert.ok(t.includes(s), s);
  // The redo step is handed out first: its report needs a helper that started after that.
  assert.ok(t.indexOf('run `graph next`') < t.indexOf('dispatch the same expert again'));
});

test('the make skill names every step of both graphs, and how app-final is started', () => {
  const t = flat('skills', 'make', 'SKILL.md');
  for (const s of ['plan-<expert>', 'check-plan-<expert>', 'plan-lead', 'plan-revise', 'check-plan-2', 'build-<track>',
    'fix-build-<track>', 'install', 'tests', 'fix-tests', 'code-<expert>', 'code-lead', 'fix-review', 'tests-final',
    'fix-tests-final', 'app', 'fix-app', 'live-<expert>', 'live-lead', 'fix-live', 'tests-last', 'app-final', 'verify',
    'check-verify']) assert.ok(t.includes(`\`${s}\``), s);
  assert.ok(t.includes(`${FORGE} graph app <name>-build app-final`));
  assert.ok(t.includes('idea.md') && t.includes('fix_commit'));
  assert.doesNotMatch(t, /review-2|open-findings\.md/);
});

test('the make skill: the two rules of the owner, the scope and an end', () => {
  const t = flat('skills', 'make', 'SKILL.md');
  for (const s of ['The scope of a run is its idea', 'out_of_scope', 'never worked on', 'also when no requirement names it',
    'two passes', 'A run ends', 'no expert asks for another round', 'seen late:', 'never rises above low',
    'at most 2 fix rounds', 'done with open findings']) assert.ok(t.includes(s), s);
});

test('the make skill: the report of a run, and what the team costs and guarantees', () => {
  const t = flat('skills', 'make', 'SKILL.md');
  for (const s of ['who worked and who did not', 'by severity', 'each open finding', 'never called clean', 'Enforced',
    'Asked for', 'about 20', 'about 8', 'nothing is certified', 'not committed']) assert.ok(t.includes(s), s);
  assert.doesNotMatch(read('skills', 'make', 'SKILL.md'), /[\u2013\u2014]|(?<!JSPARK )Forge\b/);
});

test('the build skill says what to do for a working copy, a fix round and an app step', () => {
  const t = flat('skills', 'build', 'SKILL.md');
  assert.match(t, /working copy/);
  assert.match(t, /10-minute limit/);
  assert.match(t, /fix round/);
  assert.match(t, /Not stopped: fix round/);
  assert.match(t, /graph app <name> <step>/);
  assert.ok(t.includes('`{forge}`'), '{forge}');
});

test('the builder file: a named working copy is the only place to work, and D-002 stands', () => {
  const t = flat('agents', 'builder.md');
  assert.match(t, /When the hand-out names a working copy, work and commit only in that folder; do not push or merge\./);
  assert.match(t, /While working, run only the tests of what you changed\. Before you finish, run the whole suite once/);
});

test('the make skill: the parallel steps are named, and an earlier app is stopped before a second run', () => {
  const t = flat('skills', 'make', 'SKILL.md');
  assert.ok(t.includes('`tracks-<n>`'));
  assert.match(t, /app of an earlier run is still running, run the `make stop <name>` it names, then start again/);
});

test('the make skill: lowered findings, ignored files and a missing merged list are told', () => {
  const t = flat('skills', 'make', 'SKILL.md');
  for (const s of ['The summary also lists each finding the lead lowered in severity.',
    'It names each findings file that was ignored because its expert was not on this run.',
    'A run whose merged list of findings is missing ends "done with open findings".']) assert.ok(t.includes(s), s);
});
