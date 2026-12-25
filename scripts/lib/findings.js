'use strict';
// The expert team's findings files: the checks on an expert's file, a lead's merged list and the open list, and the
// count for the board. Every check returns lines saying what is wrong; text from a file never makes one throw.
const fs = require('node:fs');
const path = require('node:path');
const paths = require('./paths');

const LETTERS = { architect: 'ARC', security: 'SEC', product: 'PRO', database: 'DB', qa: 'QA', devops: 'OPS',
  performance: 'PERF', ux: 'UX', writer: 'DOC', reviewer: 'REV' };
const STAGE_LETTER = { plan: 'P', code: 'C', live: 'L' };
const SEVERITIES = ['high', 'medium', 'low'];
const STATES = ['open', 'fixed', 'not verified'];
const MAX_BYTES = 200 * 1024;
const MAX_FINDINGS = 60;
const MAX_SCOPE_LINES = 30;
const MAX_SCOPE_LINE = 300;
const MIN_WHY = 10; // shorter than this, "why_lower" is not a reason
// A path from a drive or from the root that ends in a file and a line. A page address or a route does not.
const ABSOLUTE = /^(?:[A-Za-z]:[\\/][^:`'"<>|*?]*|[\\/][^\s:`'"<]*)\.[A-Za-z0-9]+(?=:\d+(?![\d/]))/;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = v => typeof v === 'string' && v.trim() !== '';
const show = v => (typeof v === 'string' ? v : String(JSON.stringify(v)));
const rank = s => SEVERITIES.length - SEVERITIES.indexOf(s); // high 3, medium 2, low 1
const idOf = (f, i) => (isText(f.id) ? f.id : `number ${i + 1}`);
const isOneLine = v => isText(v) && !/[\x00-\x1f\u2028\u2029]/.test(v);
const isLine = v => isOneLine(v) && v.length <= MAX_SCOPE_LINE;
const badLine = (name, k) => `${name}: "${k}" must be one line of at most ${MAX_SCOPE_LINE} characters.`;
// The two caps of every findings file: its bytes, and how many findings it may hold.
const tooLarge = (text, findings, most = MAX_FINDINGS) => (findings.length > most || Buffer.byteLength(String(text)) > MAX_BYTES
  ? [`it is too large (over 200 KB or over ${most} findings): keep each proof to the lines that matter.`] : []);
// What the idea did not ask for: listed beside the findings, never counted as one.
const scopeOf = o => (o && Array.isArray(o.out_of_scope) ? o.out_of_scope.filter(isLine) : []);

// text -> { o } when it is an object with every key, the named ones lists; else { problem }.
function open(text, keys, lists) {
  let o;
  try { o = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (e) {
    return { problem: `it is not valid JSON (${e.message.replace(/\s+/g, ' ')}). Save only the JSON object, without the fence lines or any words around it.` };
  }
  const named = keys.map(k => `"${k}"`);
  if (!isObj(o) || !keys.every(k => Object.hasOwn(o, k)) || !lists.every(k => Array.isArray(o[k]))) {
    return { problem: `it must be one object with ${named.slice(0, -1).join(', ')} and ${named.at(-1)}.` };
  }
  return { o };
}

function header(o, expert, stage) {
  const out = [];
  if (o.expert !== expert || o.stage !== stage) {
    out.push(`"expert" is "${show(o.expert)}" and "stage" is "${show(o.stage)}", but this file is for ${expert} at the ${stage} stage.`);
  }
  if (!isText(o.verdict) || /[\r\n]/.test(o.verdict)) out.push('"verdict" must be one line of words.');
  const scope = o.out_of_scope;
  if (scope !== undefined && !(Array.isArray(scope) && scope.length <= MAX_SCOPE_LINES && scope.every(isLine))) {
    out.push(`"out_of_scope" must be a list of at most ${MAX_SCOPE_LINES} lines, each one line of at most ${MAX_SCOPE_LINE} characters.`);
  }
  return out;
}

// The checks each finding gets, in an expert's file and in a merged list.
function checkFinding(f, id, name) {
  const out = [];
  if (!SEVERITIES.includes(f.severity)) out.push(`${name}: "severity" must be high, medium or low.`);
  for (const k of ['title', 'where', 'failure', 'fix']) if (!isText(f[k])) out.push(`${name} has no "${k}".`);
  for (const k of ['title', 'where']) if (isText(f[k]) && !isLine(f[k])) out.push(badLine(name, k));
  if (typeof f.verified !== 'boolean') out.push(`${name}: "verified" must be true or false.`);
  if (f.severity === 'high' && !(f.verified === true && isText(f.proof))) {
    out.push(`${name} is high but not proven: a high finding needs "verified": true and a "proof" (a command and its output, `
      + 'a failing test, a request and its answer, or a screenshot). Prove it, or file it as medium with "verified": false.');
  } else if (f.verified === true && !isText(f.proof)) out.push(`${name} says "verified": true but has no "proof".`);
  return out;
}

// "src/a.js:41 ..." -> "src/a.js". An address, a place without a line or a path from the root -> null.
function fileIn(where) {
  const m = String(where).match(/^([^\s:`'"(<\\/][^\s:`'"(<]*):\d+(?![\d/])/);
  return m && !/^(localhost|\d{1,3}(\.\d{1,3}){3})$/i.test(m[1]) ? m[1] : null;
}

function checkExpert(text, { stage, expert, exists }) {
  const { o, problem } = open(text, ['expert', 'stage', 'verdict', 'findings', 'checked', 'not_checked'], []);
  if (problem) return [problem];
  const out = header(o, expert, stage);
  if (![o.findings, o.checked, o.not_checked].every(Array.isArray)) out.push('"findings", "checked" and "not_checked" must each be a list.');
  const findings = Array.isArray(o.findings) ? o.findings : [];
  const wanted = `${LETTERS[expert]}-${STAGE_LETTER[stage]}`;
  const form = new RegExp(`^${wanted}\\d+$`);
  const seen = new Set();
  findings.forEach((raw, i) => {
    const f = isObj(raw) ? raw : {};
    const id = idOf(f, i);
    if (!form.test(id)) out.push(`finding ${id} needs an id like ${wanted}1.`);
    if (seen.has(id)) out.push(`finding ${id} is listed twice.`);
    seen.add(id);
    out.push(...checkFinding(f, id, `finding ${id}`));
    const absolute = isText(f.where) && f.where.match(ABSOLUTE);
    if (absolute) out.push(`finding ${id}: "where" names an absolute path, ${absolute[0]}: name the file from the project folder.`);
    const file = isText(f.where) ? fileIn(f.where) : null;
    if (file && !exists(file)) out.push(`finding ${id}: "where" names ${file}, which is not in the project.`);
  });
  if ([o.checked, o.not_checked].some(list => Array.isArray(list) && !list.every(isOneLine))) {
    out.push('every entry of "checked" and "not_checked" must be one line of words.');
  }
  if (Array.isArray(o.findings) && Array.isArray(o.checked) && !o.findings.length && !o.checked.some(isText)) {
    out.push('nothing was looked at: "findings" and "checked" are both empty. List what you checked, one line each.');
  }
  return out.concat(tooLarge(text, findings));
}

function checkLead(text, { stage, experts, codeIds = [] }) {
  const { o, problem } = open(text, ['expert', 'stage', 'verdict', 'findings', 'contradictions', 'order'],
    ['findings', 'contradictions', 'order']);
  if (problem) return [problem];
  const out = header(o, 'lead', stage);

  const filed = new Map(); // an expert's finding id -> { expert, severity, proven }
  for (const [expert, file] of Object.entries(experts)) {
    if (!isObj(file) || !Array.isArray(file.findings)) {
      out.push(`the findings of ${expert} are missing or not valid, so the list cannot be merged.`);
      continue;
    }
    for (const f of file.findings) if (isObj(f) && isText(f.id)) filed.set(f.id, { expert, severity: f.severity, proven: f.severity === 'high' && isText(f.proof) });
  }

  const wanted = `${STAGE_LETTER[stage]}-`;
  const form = new RegExp(`^${wanted}\\d+$`);
  const ids = new Set();
  const traced = new Set();
  o.findings.forEach((raw, i) => {
    const f = isObj(raw) ? raw : {};
    const id = idOf(f, i);
    const name = `merged finding ${id}`;
    if (!form.test(id)) out.push(`${name} needs an id like ${wanted}1.`);
    if (ids.has(id)) out.push(`${name} is listed twice.`);
    ids.add(id);
    out.push(...checkFinding(f, id, name));
    const sources = Array.isArray(f.sources) ? f.sources : [];
    let top = null; // the most severe source
    for (const s of sources) {
      const src = filed.get(s);
      if (!src) { out.push(`${name} names source "${show(s)}", which no expert filed at this stage.`); continue; }
      traced.add(s);
      if (SEVERITIES.includes(src.severity) && (!top || rank(src.severity) > rank(top.severity))) top = { id: s, severity: src.severity };
    }
    if (!sources.length && !(f.verified === true && isText(f.proof))) {
      out.push(`${name} has no source and no proof: the lead adds a finding of its own only with "verified": true and a "proof".`);
    }
    // Builders work from this list, so here a finding without proof is low, whatever its expert called it.
    if (f.severity === 'medium' && !(f.verified === true && isText(f.proof))) {
      out.push(`${name} is medium without proof: a finding that is not verified, or has no proof, is low (say so in "why_lower", as in "no proof was given").`);
    }
    const reason = isText(f.why_lower) && f.why_lower.trim().length >= MIN_WHY;
    if (top && SEVERITIES.includes(f.severity) && rank(f.severity) < rank(top.severity) && !reason) {
      out.push(`${name} is ${f.severity} but its source ${top.id} is ${top.severity}: keep the higher one, or say why in "why_lower" (at least ${MIN_WHY} characters).`);
    }
  });
  // A finding moved out of scope is a line that starts with its id and a colon. A high proven one is never moved.
  const moved = new Set(scopeOf(o).map(line => (line.match(/^([A-Za-z0-9-]+):/) || [])[1]).filter(Boolean));
  for (const id of moved) {
    if (traced.has(id) || ids.has(id)) out.push(`${id} is in a merged finding and in "out_of_scope": keep it in one of the two.`);
  }
  for (const [id, { expert, proven }] of filed) {
    if (traced.has(id)) continue;
    if (!moved.has(id)) out.push(`finding ${id} of ${expert} is in no merged finding: name it in "sources", so every finding can be traced.`);
    else if (proven) {
      out.push(`finding ${id} of ${expert} is high and proven, so it cannot be out of scope: put it in a merged finding and name it in "sources".`);
    }
  }

  o.contradictions.forEach((c, i) => {
    const between = isObj(c) && Array.isArray(c.between) ? c.between : [];
    if (new Set(between).size < 2 || !between.every(id => ids.has(id) || filed.has(id)) || !isText(c.about) || !isText(c.settled)) {
      out.push(`contradiction ${i + 1} needs "between" (two or more finding ids of this stage), "about" and "settled" (which side won and why).`);
    }
  });

  const order = o.order.map(show);
  const parts = Object.entries({
    missing: [...ids].filter(id => !order.includes(id)),
    unknown: [...new Set(order.filter(id => !ids.has(id)))],
    twice: [...new Set(order.filter((id, i) => ids.has(id) && order.indexOf(id) !== i))],
  }).filter(([, list]) => list.length).map(([k, list]) => `${k}: ${list.join(', ')}`);
  if (parts.length) out.push(`"order" must name every merged finding once (${parts.join('; ')}).`);

  if (o.still_open !== undefined) {
    for (const id of [o.still_open].flat()) {
      if (!codeIds.includes(id)) out.push(`"still_open" names "${show(id)}", which is not in the code list.`);
    }
  }
  // A merged list may hold as many findings as its experts filed together.
  return out.concat(tooLarge(text, o.findings, Math.max(MAX_FINDINGS, filed.size)));
}

function checkOpen(text, { merged }) {
  const { o, problem } = open(text, ['expert', 'stage', 'verdict', 'findings'], ['findings']);
  if (problem) return [problem];
  const out = header(o, 'lead', 'verify');
  const known = new Map(merged.map(m => [m.id, m]));
  const seen = new Set();
  o.findings.forEach((raw, i) => {
    const f = isObj(raw) ? raw : {};
    const id = idOf(f, i);
    const m = known.get(id);
    if (!m) {
      out.push(`${id} is not on a merged list: the last check adds no new finding; put it under "out_of_scope" as one line `
        + 'starting "seen late:".');
      return;
    }
    if (seen.has(id)) out.push(`finding ${id} is listed twice.`);
    seen.add(id);
    for (const k of ['title', 'where']) if (f[k] !== undefined && !isLine(f[k])) out.push(badLine(`finding ${id}`, k));
    if (!STATES.includes(f.state)) out.push(`finding ${id}: "state" must be open, fixed or not verified.`);
    if (f.state === 'fixed' && !isText(f.proof)) {
      out.push(`finding ${id} is marked fixed without "proof": say how it was checked now (the command or request, and what it showed).`);
    }
    if (f.severity !== m.severity) out.push(`finding ${id} is ${m.severity} in the merged list; its severity cannot change here.`);
    if (f.state === 'not verified' && m.verified !== false) {
      out.push(`finding ${id} is marked not verified, but it was proven when it was filed: say open or fixed.`);
    }
  });
  for (const m of merged) {
    if (!seen.has(m.id)) out.push(`finding ${m.id} of the ${m.stage} list is missing: every merged finding gets a state.`);
  }
  return out.concat(tooLarge(text, o.findings, Math.max(MAX_FINDINGS, merged.length)));
}

const folder = (dir, name) => path.resolve(paths.repoForgeDir(dir), 'make', name, 'findings');
const file = (dir, name, base) => path.join(folder(dir, name), `${base}.json`);

// The object in a findings file; null when it is missing, not JSON or not an object.
function load(dir, name, base) {
  try {
    const o = JSON.parse(fs.readFileSync(file(dir, name, base), 'utf8').replace(/^\uFEFF/, ''));
    return isObj(o) ? o : null;
  } catch { return null; }
}

// Every finding of the merged lists there are, each with the stage of its list.
const mergedOf = lists => Object.entries(lists).flatMap(([stage, list]) => findingsIn(list).map(f => ({ ...f, stage })));

const textOf = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

// The team on record, once the build graph is made from it; before that, and without a record, none.
function recorded(dir, name) {
  try {
    const rec = JSON.parse(fs.readFileSync(path.join(paths.forgeDir(dir), 'state', `make-${name}.json`), 'utf8'));
    return rec.buildGraph && isObj(rec.team) && isObj(rec.team.stages) ? rec.team : null;
  } catch { return null; }
}

// broken: the stages whose merged list is there but cannot be read or does not pass its check. With a team (given, or
// on record) a list is checked against the experts of its stage, and the files of others are only named, in ignored.
function read(dir, name, team = recorded(dir, name)) {
  let bases = [];
  try { bases = fs.readdirSync(folder(dir, name)); } catch { /* no findings yet */ }
  const experts = {};
  const ignored = [];
  const onRun = stage => (team.stages[stage] || []);
  const form = new RegExp(`^((?:${Object.keys(STAGE_LETTER).join('|')})-(?:${Object.keys(LETTERS).join('|')}))\\.json$`);
  for (const b of bases.sort()) {
    const m = b.match(form);
    if (!m) continue;
    const [stage, expert] = m[1].split('-');
    if (team && !onRun(stage).includes(expert)) ignored.push({ base: m[1], expert });
    else experts[m[1]] = load(dir, name, m[1]);
  }
  const stages = Object.keys(STAGE_LETTER);
  const lists = Object.fromEntries(stages.map(s => [s, load(dir, name, s)]));
  const codeIds = findingsIn(lists.code).map(f => f.id);
  const broken = stages.filter(stage => {
    const text = textOf(file(dir, name, stage));
    if (text === null) return false;
    const filed = team ? Object.fromEntries(onRun(stage).map(e => [e, experts[`${stage}-${e}`]]))
      : Object.fromEntries(Object.entries(experts).filter(([base]) => base.startsWith(`${stage}-`))
        .map(([base, o]) => [base.slice(stage.length + 1), o]));
    return checkLead(text, { stage, experts: filed, codeIds }).length > 0;
  });
  const last = load(dir, name, 'open');
  // Each out_of_scope line with who wrote it and when: the experts, then the lead, stage by stage.
  const from = (expert, stage, o) => scopeOf(o).map(line => ({ expert, stage, line }));
  const out_of_scope = stages.flatMap(stage => [
    ...Object.keys(LETTERS).flatMap(e => from(e, stage, experts[`${stage}-${e}`])),
    ...from('lead', stage, lists[stage]),
  ]).concat(from('lead', 'verify', last));
  return { experts, lists, open: last, broken, out_of_scope, ignored };
}

const findingsIn = list => (list && Array.isArray(list.findings) ? list.findings.filter(isObj) : []);

// The open list is counted from only when it passes its check; else everything on the merged lists is still open.
function tally(dir, name, team) {
  const { lists, open: last, out_of_scope } = read(dir, name, team);
  if (!Object.values(lists).some(Boolean)) return null;
  const merged = mergedOf(lists);
  const text = textOf(file(dir, name, 'open'));
  const counted = text !== null && !checkOpen(text, { merged }).length
    ? findingsIn(last)
    : merged.map(f => ({ severity: f.severity, state: f.verified === false ? 'not verified' : 'open' }));
  const out = Object.fromEntries(SEVERITIES.map(s => [s, { open: 0, fixed: 0, notVerified: 0 }]));
  out.total = 0;
  for (const f of counted) {
    if (!SEVERITIES.includes(f.severity) || !STATES.includes(f.state)) continue;
    out[f.severity][f.state === 'not verified' ? 'notVerified' : f.state]++;
    out.total++;
  }
  out.out_of_scope = out_of_scope;
  return out;
}

module.exports = { LETTERS, STAGE_LETTER, SEVERITIES, STATES, MAX_LINE: MAX_SCOPE_LINE, checkExpert, checkLead, checkOpen, file, mergedOf, read, tally };
