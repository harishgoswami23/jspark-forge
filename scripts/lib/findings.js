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

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = v => typeof v === 'string' && v.trim() !== '';
const show = v => (typeof v === 'string' ? v : String(JSON.stringify(v)));
const rank = s => SEVERITIES.length - SEVERITIES.indexOf(s); // high 3, medium 2, low 1
const idOf = (f, i) => (isText(f.id) ? f.id : `number ${i + 1}`);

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
  return out;
}

// The checks each finding gets, in an expert's file and in a merged list.
function checkFinding(f, id, name) {
  const out = [];
  if (!SEVERITIES.includes(f.severity)) out.push(`${name}: "severity" must be high, medium or low.`);
  for (const k of ['title', 'where', 'failure', 'fix']) if (!isText(f[k])) out.push(`${name} has no "${k}".`);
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
    const file = isText(f.where) ? fileIn(f.where) : null;
    if (file && !exists(file)) out.push(`finding ${id}: "where" names ${file}, which is not in the project.`);
  });
  if (Array.isArray(o.findings) && Array.isArray(o.checked) && !o.findings.length && !o.checked.length) {
    out.push('nothing was looked at: "findings" and "checked" are both empty. List what you checked, one line each.');
  }
  if (findings.length > MAX_FINDINGS || Buffer.byteLength(String(text)) > MAX_BYTES) {
    out.push('it is too large (over 200 KB or over 60 findings): keep each proof to the lines that matter.');
  }
  return out;
}

function checkLead(text, { stage, experts, codeIds = [] }) {
  const { o, problem } = open(text, ['expert', 'stage', 'verdict', 'findings', 'contradictions', 'order'],
    ['findings', 'contradictions', 'order']);
  if (problem) return [problem];
  const out = header(o, 'lead', stage);

  const filed = new Map(); // an expert's finding id -> { expert, severity }
  for (const [expert, file] of Object.entries(experts)) {
    if (!isObj(file) || !Array.isArray(file.findings)) {
      out.push(`the findings of ${expert} are missing or not valid, so the list cannot be merged.`);
      continue;
    }
    for (const f of file.findings) if (isObj(f) && isText(f.id)) filed.set(f.id, { expert, severity: f.severity });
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
    if (top && SEVERITIES.includes(f.severity) && rank(f.severity) < rank(top.severity) && !isText(f.why_lower)) {
      out.push(`${name} is ${f.severity} but its source ${top.id} is ${top.severity}: keep the higher one, or say why in "why_lower".`);
    }
  });
  for (const [id, { expert }] of filed) {
    if (!traced.has(id)) out.push(`finding ${id} of ${expert} is in no merged finding: name it in "sources", so every finding can be traced.`);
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
  return out;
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
    if (!m) { out.push(`"${id}" is in no merged list.`); return; }
    if (seen.has(id)) out.push(`finding ${id} is listed twice.`);
    seen.add(id);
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
  return out;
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

function read(dir, name) {
  let bases = [];
  try { bases = fs.readdirSync(folder(dir, name)); } catch { /* no findings yet */ }
  const experts = {};
  const form = new RegExp(`^((?:${Object.keys(STAGE_LETTER).join('|')})-(?:${Object.keys(LETTERS).join('|')}))\\.json$`);
  for (const b of bases.sort()) {
    const m = b.match(form);
    if (m) experts[m[1]] = load(dir, name, m[1]);
  }
  const lists = Object.fromEntries(Object.keys(STAGE_LETTER).map(s => [s, load(dir, name, s)]));
  return { experts, lists, open: load(dir, name, 'open') };
}

const findingsIn = list => (list && Array.isArray(list.findings) ? list.findings.filter(isObj) : []);

function tally(dir, name) {
  const { lists, open: last } = read(dir, name);
  const found = Object.values(lists).filter(Boolean);
  if (!found.length) return null;
  const counted = last && Array.isArray(last.findings)
    ? findingsIn(last)
    : found.flatMap(findingsIn).map(f => ({ severity: f.severity, state: f.verified === false ? 'not verified' : 'open' }));
  const out = Object.fromEntries(SEVERITIES.map(s => [s, { open: 0, fixed: 0, notVerified: 0 }]));
  out.total = 0;
  for (const f of counted) {
    if (!SEVERITIES.includes(f.severity) || !STATES.includes(f.state)) continue;
    out[f.severity][f.state === 'not verified' ? 'notVerified' : f.state]++;
    out.total++;
  }
  return out;
}

module.exports = { LETTERS, STAGE_LETTER, SEVERITIES, STATES, checkExpert, checkLead, checkOpen, file, read, tally };
