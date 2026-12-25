'use strict';
// Plan 2026-12-25-make, Task 11: the README, spec 5.11, changelog Rev 26 and the next release notes say what make does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');
const HEADING = '## Make: from an idea to a running app';

function section(text, heading) {
  const i = text.indexOf(`\n${heading}\n`);
  assert.ok(i >= 0, `heading "${heading}"`);
  const j = text.indexOf('\n## ', i + heading.length);
  return text.slice(i, j < 0 ? text.length : j);
}

test('the README has the make section after Build graphs, with what is enforced and what is asked for', () => {
  const readme = read('README.md');
  assert.ok(readme.indexOf(`\n${HEADING}\n`) > readme.indexOf('\n## Build graphs'));
  const s = section(readme, HEADING);
  for (const w of ['Enforced', 'Asked for', 'tracks.json', 'manifest', 'worktree', 'install', 'if_file', 'on_fail',
    'fix_rounds', 'make stop', 'docs/make/board-sample.png']) assert.ok(s.includes(w), w);
  assert.ok(fs.existsSync(path.join(ROOT, 'docs', 'make', 'board-sample.png')));
});

test('the README commands table has the make row', () => {
  assert.match(section(read('README.md'), '## Commands'), /^\| `\/jspark-forge:make` \|/m);
});

// 5.10a, not 5.11: the spec already has a section 5.11 (skill and brief templates).
test('the spec has 5.10a for make and the changelog has Rev 26', () => {
  assert.match(read('docs', 'spec.md'), /^### 5\.10a Make/m);
  assert.match(read('docs', 'changelog.md'), /^### Rev 26: make, from an idea to a running app built by a team \(2026-12-25\)$/m);
});

test('the next release notes say they are not released and name what is new', () => {
  const s = read('docs', 'release-notes', 'next.md');
  assert.ok(s.startsWith('# Next release (not released yet)\n'));
  for (const w of [/\bmake\b/, /worktree/, /on_fail/, /`app`/, /board/]) assert.match(s, w);
});

test('the docs say what a second run needs, how far the record guard goes and that there is a make check', () => {
  const flat = s => s.replace(/\s+/g, ' ');
  const readme = flat(section(read('README.md'), HEADING));
  assert.match(readme, /second run.*make stop <name>/);
  const spec = read('docs', 'spec.md');
  const make = flat(spec.slice(spec.indexOf('\n### 5.10a Make')));
  for (const s of [readme, make]) assert.match(s, /text check.*cannot read clearly is refused/);
  assert.ok(read('docs', 'superpowers', 'specs', '2026-12-25-make-design.md').includes('forge.js make start|check|graph|status|finish|stop <name>'));
  const notes = read('docs', 'release-notes', 'next.md').split('\n').find(l => l.includes('older graph file'));
  assert.ok(notes, 'the line about older graph files');
  for (const w of ['on_fail', 'if_file', 'install', 'manifest', 'fix_rounds', 'worktree']) assert.ok(notes.includes(w), w);
});
