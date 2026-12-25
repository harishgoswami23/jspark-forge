'use strict';
// Make (design 2026-12-25, sections 1 to 3): the run's short name, the checks on the planner's tracks.json, and the
// two build graphs and fixed briefs written from it. Pure functions: no files, no processes, no clock.
const G = require('./graph');

const MAX_SLUG = 24;
const TRACK_ID = /^[a-z][a-z0-9-]{0,29}$/; // so "fix-build-<id>" still fits a step id
// Track ids whose brief (<name>-<id>.md) or commit field JSPARK Forge uses itself.
const TAKEN_IDS = new Set(['plan', 'fix', 'review', 'fix-review', 'review-2']);
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)$/; // Windows cannot make a folder with these names
const MAX_IDEA = 1000;

// The first whole words of the idea that fit.
function cut(words, max) {
  let out = '';
  for (const w of words) {
    const next = out ? `${out}-${w}` : w;
    if (next.length > max) return out || w.slice(0, max);
    out = next;
  }
  return out;
}

function slug(idea, taken = []) {
  const words = String(idea || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]+/g) || ['app'];
  if (!/^[a-z]/.test(words[0]) || DEVICE.test(words[0])) words.unshift('app');
  let s = cut(words, MAX_SLUG);
  // A number is added after at most 21 characters, so "-2" to "-99" all leave the same stem.
  for (let n = 2; taken.includes(s); n++) s = `${cut(words, MAX_SLUG - Math.max(3, `-${n}`.length))}-${n}`;
  return s;
}

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const oneLine = v => typeof v === 'string' && !!v.trim() && !/[\x00-\x1f\u2028\u2029]/.test(v);
const relative = p => oneLine(p) && !/^([\\/]|[A-Za-z]:)/.test(p) && !p.split(/[\\/]/).includes('..');
// What a pattern can reach, as far as it can be told: its text before the first wildcard, without letter case.
const prefix = p => p.trim().replace(/\\/g, '/').split('/').filter(x => x && x !== '.').join('/')
  .concat(/[\\/]$/.test(p) ? '/' : '').toLowerCase().split(/[*?[{]|[+@!]?\(/)[0]; // "+(", "@(", "!(" and "(": extended patterns; a plain "@scope" folder is a name

// Every track a track comes after, directly or through others.
function before(byId, id) {
  const seen = new Set();
  const todo = [id];
  while (todo.length) for (const a of byId.get(todo.pop()).after) if (byId.has(a) && !seen.has(a)) { seen.add(a); todo.push(a); }
  return seen;
}

function circle(byId) {
  const done = new Set();
  const stack = [];
  const visit = id => {
    if (stack.includes(id)) return [...stack.slice(stack.indexOf(id)), id];
    if (done.has(id)) return null;
    stack.push(id);
    for (const a of byId.get(id).after) { const c = byId.has(a) && visit(a); if (c) return c; }
    stack.pop(); done.add(id);
    return null;
  };
  for (const id of byId.keys()) { const c = visit(id); if (c) return c; }
  return null;
}

function checkApp(app, err) {
  if (!isObject(app)) return err('"app" is missing: it holds "test" and, when there is something to start, "start" and "url".');
  const has = k => app[k] !== undefined && app[k] !== null && app[k] !== '';
  if (!has('test')) err('"app.test" is missing: name the command that runs the tests.');
  for (const k of ['install', 'test', 'start']) {
    if (has(k) && !(typeof app[k] === 'string' && G.isSimple(app[k]))) err(`"app.${k}" must be one simple command on one line (no ; && | > < \` or $( ), at most 200 characters).`);
  }
  if (has('install') && !(G.isSimple(app.manifest) && relative(app.manifest))) err('"app.manifest" must name the file "install" reads (for example package.json): a relative path with no "..".');
  if (has('start') !== has('url')) err('"app.start" and "app.url" go together: add the missing one, or remove both.');
  if (has('url') && !(oneLine(app.url) && G.URL.test(app.url))) err('"app.url" must be http://localhost or http://127.0.0.1 with a port (for example http://localhost:3000).');
}

// -> the problems of a parsed tracks.json, one sentence each; empty when it can be built.
function checkTracks(obj, { briefExists }) {
  const errs = [];
  const err = m => { errs.push(m); };
  if (!isObject(obj)) return ['The tracks file must hold one object with "app", "tracks" and "assumptions".'];
  checkApp(obj.app, err);
  if (!Array.isArray(obj.assumptions) || !obj.assumptions.every(a => typeof a === 'string')) err('"assumptions" must be a list of sentences (an empty list when nothing was assumed).');
  const tracks = Array.isArray(obj.tracks) ? obj.tracks : [];
  if (tracks.length < 1 || tracks.length > 6) { err(`"tracks" must be a list of 1 to 6 tracks (it has ${tracks.length}).`); return errs; }
  const byId = new Map();
  for (const t of tracks) {
    const id = isObject(t) ? t.id : undefined;
    if (typeof id !== 'string' || !TRACK_ID.test(id)) { err(`track id ${JSON.stringify(id) || '(none)'} must start with a letter, then lower-case letters, digits and dashes (at most 30).`); continue; }
    if (TAKEN_IDS.has(id)) err(`track id "${id}" is a name JSPARK Forge uses for its own files: pick another.`);
    if (byId.has(id)) { err(`track "${id}" is listed twice.`); continue; }
    const after = t.after === undefined ? [] : t.after;
    const listed = Array.isArray(after) && after.every(a => typeof a === 'string');
    if (!listed) err(`track "${id}": "after" must be a list of track ids.`);
    const can = Array.isArray(t.can_change) && t.can_change.length && t.can_change.every(relative) ? t.can_change : null;
    if (!can) err(`track "${id}": "can_change" must be a list of at least one relative path or pattern, with no "..".`);
    byId.set(id, { after: listed ? after : [], can: can || [] });
    if (!briefExists(id)) err(`track "${id}" has no brief: write it in .jspark-forge/briefs, named after the run and the track (<run>-${id}.md).`);
  }
  for (const [id, t] of byId) for (const a of t.after) if (!byId.has(a)) err(`track "${id}" comes after "${a}", which is not a track.`);
  const loop = circle(byId);
  if (loop) { err(`the "after" lists go in a circle: ${loop.join(' -> ')}; remove one of them.`); return errs; }
  const ids = [...byId.keys()];
  ids.forEach((a, i) => ids.slice(i + 1).forEach(b => {
    if (before(byId, a).has(b) || before(byId, b).has(a)) return;
    for (const x of byId.get(a).can.map(prefix)) for (const y of byId.get(b).can.map(prefix)) {
      if (!x.startsWith(y) && !y.startsWith(x)) continue;
      const shared = x.length < y.length ? x : y;
      err(`tracks "${a}" and "${b}" can run at the same time and both may change ${shared || 'any file'}: add "after" to one of them, or give them separate folders.`);
      return;
    }
  }));
  return errs;
}

const briefPath = (name, id) => `.jspark-forge/briefs/${name}-${id}.md`;
const heading = (id, kind, fields) => [`## ${id} (${kind})`, ...fields.filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`), ''].join('\n');
const agent = (id, helper, brief, fields = []) => heading(id, 'agent', [['helper', helper], ['brief', brief], ...fields]);

// The text of <name>-build, from a tracks file that checkTracks passed.
function buildGraph(name, { app, tracks }) {
  const b = id => `build-${id}`;
  const out = [`# Graph: ${name}-build`, '- max_parallel: 3', ''];
  const groups = new Map();
  for (const t of tracks) {
    const after = t.after || [];
    const key = [...new Set(after)].sort().join();
    groups.set(key, [...(groups.get(key) || []), b(t.id)]);
    out.push(agent(b(t.id), 'builder', briefPath(name, t.id), [['after', after.map(b).join(', ')], ['worktree', 'yes'],
      ['install', app.install], ['manifest', app.install && app.manifest], ['gives', `${t.id.replace(/-/g, '_')}_commit`],
      ['on_fail', `fix-${b(t.id)}`], ['fix_rounds', '2']]));
    out.push(agent(`fix-${b(t.id)}`, 'builder', briefPath(name, t.id)));
  }
  [...groups.values()].filter(g => g.length > 1).forEach((g, i) => out.push(heading(`tracks-${i + 1}`, 'parallel', [['steps', g.join(', ')]])));
  const all = tracks.map(t => b(t.id)).join(', ');
  if (app.install) out.push(heading('install', 'gate', [['after', all], ['run', app.install], ['if_file', app.manifest]]));
  const fix = id => agent(id, 'builder', briefPath(name, 'fix'));
  out.push(heading('tests', 'gate', [['after', app.install ? 'install' : all], ['run', app.test], ['on_fail', 'fix-tests']]), fix('fix-tests'));
  out.push(agent('review', 'reviewer', briefPath(name, 'review'), [['after', 'tests'], ['gives', 'verdict, findings_path']]));
  out.push(agent('fix-review', 'builder', briefPath(name, 'fix-review'), [['needs', 'findings_path'], ['gives', 'fix_commit']]));
  out.push(heading('tests-final', 'gate', [['after', 'fix-review'], ['run', app.test], ['on_fail', 'fix-tests-final']]), fix('fix-tests-final'));
  out.push(agent('review-2', 'reviewer', briefPath(name, 'review-2'), [['after', 'tests-final'], ['needs', 'findings_path'], ['gives', 'open_findings, open_findings_path']]));
  out.push(app.start
    ? heading('app', 'app', [['after', 'review-2'], ['start', app.start], ['url', app.url], ['shots', '/'], ['on_fail', 'fix-app']])
    : heading('app', 'gate', [['after', 'review-2'], ['run', app.test], ['on_fail', 'fix-app']]), fix('fix-app'));
  return out.join('\n');
}

// The text of <name>-plan. checkCommand: the command that exits 1 while tracks.json has a problem.
function planGraph(name, checkCommand) {
  const brief = briefPath(name, 'plan');
  return [`# Graph: ${name}-plan`, '',
    agent('plan', 'planner', brief, [['gives', 'tracks_path']]),
    heading('check-plan', 'gate', [['after', 'plan'], ['run', checkCommand], ['on_fail', 'fix-plan'], ['fix_rounds', '2']]),
    agent('fix-plan', 'planner', brief)].join('\n');
}

// A brief in the shape of templates/brief.md; a list value becomes indented lines under its field.
const brief = fields => fields.filter(([, v]) => v).map(([k, v]) => `${k}: ${[].concat(v).join('\n  ')}`).concat('').join('\n');

// The five briefs JSPARK Forge writes itself. tracks: the checked tracks.json, not there yet when planning starts.
function briefs(name, idea, tracks) {
  const at = `.jspark-forge/make/${name}`;
  // One line, so nothing in the idea can pass for a field of the brief.
  const said = String(idea || '').replace(/[\s\x00-\x1f]+/g, ' ').trim().slice(0, MAX_IDEA);
  const source = tracks ? [...new Set(tracks.tracks.flatMap(t => t.can_change))].join(', ') : "the project's source and test files";
  const records = '.jspark-forge/** (the record of the run)';
  const read = `read ${at}/spec.md and ${at}/plan.md`;
  return {
    [`${name}-plan.md`]: brief([
      ['Goal', `plan this idea so that builders can build it without asking anything: ${said}`],
      ['CAN change', `${at}/**, .jspark-forge/briefs/${name}-*.md`],
      ['CANNOT change', `every other file; .jspark-forge/briefs/${name}-plan.md`],
      ['Done', [
        `these are written. ${at}/spec.md: what is built and for whom, with a section Assumptions (one line each: what`,
        `was assumed and why). ${at}/plan.md: the tasks, grouped into tracks. ${at}/tracks.json:`,
        '{"app":{"install":"...","manifest":"package.json","test":"...","start":"...","url":"http://localhost:3000"},',
        ' "tracks":[{"id":"core","title":"...","can_change":["src/core/**"],"after":[]}],"assumptions":["..."]}',
        '1 to 6 tracks. Tracks that can run at the same time must not share a folder; otherwise give one an "after".',
        'install, test and start are one simple command each. Leave out start and url when there is nothing to start.',
        `One brief per track, .jspark-forge/briefs/${name}-<track id>.md, with the fields Goal, CAN change, CANNOT change,`,
        "Done, Stop and Outputs; its Outputs is <track id, dashes as underscores>_commit; it tells the builder to commit in",
        'its own working copy.',
      ]],
      ['Setup', [
        `read ${at}/idea.md and the project. When the folder is empty, the first track with no "after" sets the project`,
        'up (scaffold, dependencies, a first passing test). An existing project keeps its stack. Choose the stack and',
        'write the reason; ask nothing, write down what you assumed.',
      ]],
      ['Stop', 'when the files are written and agree with each other; if told what is wrong with them, fix that and stop'],
      ['Outputs', 'tracks_path'],
    ]),
    [`${name}-fix.md`]: brief([
      ['Goal', 'make the failing check pass (the tests, or the app starting and answering).'],
      ['CAN change', source],
      ['CANNOT change', records],
      ['Done', 'the failing command you were given passes, and the fix is committed. No test is removed or weakened.'],
      ['Setup', `${read}, then the failing output you were given.`],
      ['Stop', 'when it passes, or after 2 tries; then report what still fails'],
    ]),
    [`${name}-review.md`]: brief([
      ['Goal', 'review what was built against the spec: wrong or missing behaviour, security, and tests that prove nothing.'],
      ['CAN change', `${at}/review.md`],
      ['CANNOT change', 'every other file'],
      ['Done', [
        `${at}/review.md holds every finding, each with its file and line and what to do. verdict is one short line;`,
        `findings_path is ${at}/review.md. If you cannot write files, return the full text of review.md in your report:`,
        'the session that sent you saves it before it reports the step.',
      ]],
      ['Setup', `${read}, then the code and its history.`],
      ['Stop', 'after one full pass'],
      ['Outputs', 'verdict, findings_path'],
    ]),
    [`${name}-fix-review.md`]: brief([
      ['Goal', 'fix the findings of the review.'],
      ['CAN change', source],
      ['CANNOT change', records],
      ['Done', 'every finding is fixed, or your report says why not; the tests pass; the fixes are committed. fix_commit is the last commit (the current one when there was nothing to fix).'],
      ['Setup', `${read}, then the findings file named in your inputs.`],
      ['Stop', 'after one pass over the findings'],
      ['Outputs', 'fix_commit'],
    ]),
    [`${name}-review-2.md`]: brief([
      ['Goal', 'check only whether the findings of the review were fixed.'],
      ['CAN change', `${at}/open-findings.md`],
      ['CANNOT change', 'every other file'],
      ['Done', [
        `${at}/open-findings.md holds one line per finding still open, and is an empty file when none. open_findings is`,
        `the number of lines; open_findings_path is ${at}/open-findings.md. If you cannot write files, return the text of`,
        'the file in your report: the session that sent you saves it before it reports the step.',
      ]],
      ['Setup', 'read the findings file named in your inputs, then the code.'],
      ['Stop', 'after one pass over the findings'],
      ['Outputs', 'open_findings, open_findings_path'],
    ]),
  };
}

module.exports = { slug, checkTracks, buildGraph, planGraph, briefs, TRACK_ID };
