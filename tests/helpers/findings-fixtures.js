'use strict';
// Valid findings files for the expert team's tests; `over` breaks one thing at a time.
const fs = require('node:fs');
const path = require('node:path');
const { LETTERS, STAGE_LETTER, file } = require('../../scripts/lib/findings');

// `where` has no line number, so no project has to hold the file.
const finding = (expert, stage, n, over) => ({
  id: `${LETTERS[expert]}-${STAGE_LETTER[stage]}${n}`,
  severity: 'high',
  title: 'A user reads another user\'s note',
  where: 'src/api/notes.js',
  failure: 'GET /notes/2 as user 1 returns user 2\'s note',
  proof: 'curl -s -b user1.txt http://127.0.0.1:3000/notes/2 -> 200 {"owner":2}',
  fix: 'check the owner in the query',
  verified: true,
  ...over,
});

const expertFile = (expert, stage, findings = [], over) => ({
  expert, stage, verdict: 'read and tried', findings, checked: ['read the whole change'], not_checked: [], ...over,
});

// One merged finding per source. expertFiles: a list, or an object of files by expert.
function leadFile(stage, expertFiles, over) {
  const findings = Object.values(expertFiles).filter(Boolean).flatMap(f => f.findings)
    .map((f, i) => ({ ...f, id: `${STAGE_LETTER[stage]}-${i + 1}`, sources: [f.id] }));
  return { expert: 'lead', stage, verdict: 'one list', findings, contradictions: [], order: findings.map(f => f.id), ...over };
}

// lists: merged lists, as a list or as { plan, code, live }.
function openFile(lists, stateOf = () => 'fixed') {
  const findings = Object.values(lists).filter(Boolean).flatMap(l => l.findings).map(f => {
    const state = stateOf(f);
    const o = { id: f.id, severity: f.severity, title: f.title, where: f.where, state };
    if (state === 'fixed') o.proof = 'ran the request again: 403';
    return o;
  });
  return { expert: 'lead', stage: 'verify', verdict: 'checked again', findings };
}

// Writes the expert files and merged lists of the team that the run does not have yet: empty ones, and a list merged from
// the expert files that are there. A run in which a list is missing is not done.
function fill(dir, name, team) {
  const put = (base, value) => {
    const to = file(dir, name, base);
    if (!fs.existsSync(to)) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, JSON.stringify(value)); }
    return JSON.parse(fs.readFileSync(to, 'utf8'));
  };
  for (const [stage, experts] of Object.entries(team.stages)) {
    if (experts.length) put(stage, leadFile(stage, experts.map(e => put(`${stage}-${e}`, expertFile(e, stage)))));
  }
}

module.exports = { finding, expertFile, leadFile, openFile, fill };
