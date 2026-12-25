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

test('the make skill: the reviewer returns text, which is saved before the step is reported', () => {
  const t = flat('skills', 'make', 'SKILL.md');
  assert.match(t, /The reviewer cannot write files/);
  assert.match(t, /Before you run `graph done`, save that text yourself with the Write tool/);
  for (const s of ['review.md', 'open-findings.md', 'idea.md', 'fix_commit', '`build-<track>`', '`fix-build-<track>`', '`install`',
    '`tests`', '`fix-tests`', '`review`', '`fix-review`', '`tests-final`', '`fix-tests-final`', '`review-2`', '`app`', '`fix-app`']) assert.ok(t.includes(s), s);
});

test('the build skill says what to do for a working copy, a fix round and an app step', () => {
  const t = flat('skills', 'build', 'SKILL.md');
  assert.match(t, /working copy/);
  assert.match(t, /10-minute limit/);
  assert.match(t, /fix round/);
  assert.match(t, /Not stopped: fix round/);
  assert.match(t, /graph app <name> <step>/);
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
