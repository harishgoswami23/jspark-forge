'use strict';
// Make (design 2026-12-25, sections 1 to 3): the run's short name, the checks on the planner's tracks.json, and the
// two build graphs and fixed briefs written from it. Pure functions: no files, no processes, no clock.
// The expert team (plan 2026-12-25) is written into both graphs; who works on a run comes from team.js.
const G = require('./graph');
const T = require('./team');

const MAX_SLUG = 24;
const TRACK_ID = /^[a-z][a-z0-9-]{0,29}$/; // so "fix-build-<id>" still fits a step id
// Track ids whose brief (<name>-<id>.md) or commit field JSPARK Forge uses itself.
const TAKEN_IDS = new Set(['plan', 'fix', 'review', 'fix-review', 'review-2', ...T.takenIds('full')]);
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
  errs.push(...T.checkExperts(obj.experts));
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

const gate = (id, after, fields) => heading(id, 'gate', [['after', after], ...fields]);
// A check of a findings file, and the step that goes back to whoever wrote it.
const checkStep = (name, stage, expert, after) => gate(`check-${after}`, after,
  [['run', `{forge} make check-findings ${name} ${stage} ${expert}`], ['on_fail', `redo-${after}`], ['fix_rounds', '2']]);

// One stage: every expert, then every check, then the redo steps, then the lead with its check and redo step. The order
// in the file is the run order where steps are free.
function stageSteps(out, name, stage, experts, after, leadNeeds) {
  const ids = experts.map(e => T.stepId(stage, e));
  const lead = T.stepId(stage, 'lead');
  experts.forEach((e, i) => out.push(agent(ids[i], e, briefPath(name, ids[i]), [['after', after], ['gives', T.field(stage, e)]])));
  experts.forEach((e, i) => out.push(checkStep(name, stage, e, ids[i])));
  experts.forEach((e, i) => out.push(agent(T.redoId(stage, e), e, briefPath(name, ids[i]))));
  out.push(agent(lead, 'lead', briefPath(name, lead), [['after', experts.map(e => T.checkId(stage, e)).join(', ')],
    ['needs', leadNeeds], ['gives', T.leadField(stage)]]));
  out.push(checkStep(name, stage, 'lead', lead));
  out.push(agent(T.redoId(stage, 'lead'), 'lead', briefPath(name, lead)));
}

// The text of <name>-build, from a tracks file that checkTracks passed.
function buildGraph(name, checked, { mode = 'full' } = {}) {
  const { app, tracks } = checked;
  const { stages } = T.resolve(checked, mode);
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
  if (app.install) out.push(gate('install', all, [['run', app.install], ['if_file', app.manifest]]));
  const fix = id => agent(id, 'builder', briefPath(name, 'fix'));
  const tests = (id, after) => out.push(gate(id, after, [['run', app.test], ['on_fail', `fix-${id}`]]), fix(`fix-${id}`));
  // The app is started when there is an address; else the step is the test command once more.
  const start = (id, after, replaces) => out.push(app.start
    ? heading(id, 'app', [['after', after], ['start', app.start], ['url', app.url], ['shots', '/'], ['replaces', replaces], ['on_fail', `fix-${id}`]])
    : gate(id, after, [['run', app.test], ['on_fail', `fix-${id}`]]), fix(`fix-${id}`));
  const fixList = (id, after, needs, gives) => out.push(agent(id, 'builder', briefPath(name, id), [['after', after], ['needs', needs], ['gives', gives]]));

  tests('tests', app.install ? 'install' : all);
  const code = T.leadField('code');
  stageSteps(out, name, 'code', stages.code, 'tests');
  fixList('fix-review', T.checkId('code', 'lead'), code, 'fix_commit');
  tests('tests-final', 'fix-review');
  start('app', 'tests-final');
  let last = 'app';
  const lists = [code];
  if (stages.live.length) {
    const live = T.leadField('live');
    lists.push(live);
    stageSteps(out, name, 'live', stages.live, 'app', code);
    fixList('fix-live', T.checkId('live', 'lead'), lists.join(', '), 'live_fix_commit');
    tests('tests-last', 'fix-live');
    last = 'tests-last';
    if (app.url) { start('app-final', last, 'app'); last = 'app-final'; }
  }
  out.push(agent('verify', 'lead', briefPath(name, 'verify'), [['after', last], ['needs', lists.join(', ')], ['gives', 'open_findings_path']]));
  out.push(checkStep(name, 'verify', 'lead', 'verify'), agent('redo-verify', 'lead', briefPath(name, 'verify')));
  return out.join('\n');
}

// The text of <name>-plan. checkCommand: the command that exits 1 while tracks.json has a problem. The plan stage is
// fixed before the planner writes anything, so only the mode decides who reads the plan.
function planGraph(name, checkCommand, { mode = 'full' } = {}) {
  const brief = briefPath(name, 'plan');
  const revise = briefPath(name, 'plan-revise');
  const out = [`# Graph: ${name}-plan`, '- max_parallel: 3', '',
    agent('plan', 'planner', brief, [['gives', 'tracks_path']]),
    gate('check-plan', 'plan', [['run', checkCommand], ['on_fail', 'fix-plan'], ['fix_rounds', '2']]),
    agent('fix-plan', 'planner', brief)];
  stageSteps(out, name, 'plan', T.resolve(null, mode).stages.plan, 'check-plan');
  out.push(agent('plan-revise', 'planner', revise, [['after', T.checkId('plan', 'lead')], ['needs', T.leadField('plan')], ['gives', 'plan_revise_path']]),
    gate('check-plan-2', 'plan-revise', [['run', `{forge} make check ${name}`], ['on_fail', 'fix-plan-2'], ['fix_rounds', '2']]),
    agent('fix-plan-2', 'planner', revise));
  return out.join('\n');
}

// A brief in the shape of templates/brief.md; a list value becomes indented lines under its field.
const brief = fields => fields.filter(([, v]) => v).map(([k, v]) => `${k}: ${[].concat(v).join('\n  ')}`).concat('').join('\n');

// The briefs JSPARK Forge writes itself. Without tracks (planning has not started): the plan brief and the plan stage's.
// With the checked tracks.json: the fix briefs and those of the code and live stages and the last check.
function briefs(name, idea, { tracks, mode = 'full' } = {}) {
  const at = `.jspark-forge/make/${name}`;
  // One line, so nothing in the idea can pass for a field of the brief.
  const said = String(idea || '').replace(/[\s\x00-\x1f]+/g, ' ').trim().slice(0, MAX_IDEA);
  const source = tracks ? [...new Set(tracks.tracks.flatMap(t => t.can_change))].join(', ') : '';
  const records = '.jspark-forge/** (the record of the run)';
  const read = `read ${at}/spec.md and ${at}/plan.md`;
  if (!tracks) return {
    [`${name}-plan.md`]: brief([
      ['Goal', `plan this idea so that builders can build it without asking anything: ${said}`],
      ['CAN change', `${at}/**, .jspark-forge/briefs/${name}-*.md`],
      ['CANNOT change', `every other file; .jspark-forge/briefs/${name}-plan.md`],
      ['Done', [
        `these are written. ${at}/spec.md: what is built and for whom, with a section Assumptions (one line each: what`,
        `was assumed and why). ${at}/plan.md: the tasks, grouped into tracks. ${at}/tracks.json:`,
        '{"app":{"install":"...","manifest":"package.json","test":"...","start":"...","url":"http://localhost:3000"},',
        ' "tracks":[{"id":"core","title":"...","can_change":["src/core/**"],"after":[]}],"assumptions":["..."],',
        ' "experts":{"database":{"on":false,"why":"nothing is stored"}}}',
        'Switch an expert off only with a reason; security and product cannot be switched off.',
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
    ...T.planBriefs(name, mode),
  };
  const team = T.resolve(tracks, mode);
  // A fix brief: every finding of one merged list.
  const fixes = (goal, setup, gives) => brief([
    ['Goal', goal],
    ['CAN change', source],
    ['CANNOT change', records],
    ['Done', `every finding is fixed, or your report says for which id why not; the tests pass; the fixes are committed; ${gives} is the last commit (the current one when there was nothing to fix). Fix only what the list names, with the smallest change that removes each failure; add no feature`],
    ['Setup', `${setup}. You may read .jspark-forge/make/${name}/spec.md and plan.md to understand a finding`],
    ['Stop', 'after one pass over the findings'],
    ['Outputs', gives],
  ]);
  const order = field => `read the list named in your inputs (${field}): fix its findings in the order its "order" gives, high first`;
  return {
    [`${name}-fix.md`]: brief([
      ['Goal', 'make the failing check pass (the tests, or the app starting and answering).'],
      ['CAN change', source],
      ['CANNOT change', records],
      ['Done', 'the failing command you were given passes, and the fix is committed. No test is removed or weakened.'],
      ['Setup', `${read}, then the failing output you were given.`],
      ['Stop', 'when it passes, or after 2 tries; then report what still fails'],
    ]),
    [`${name}-fix-review.md`]: fixes('fix the findings of the code stage.', order('code_findings_path'), 'fix_commit'),
    ...(team.stages.live.length && {
      [`${name}-fix-live.md`]: fixes('fix the findings made while what was built was used.',
        `${order('live_findings_path')}, and every code finding its "still_open" names (read them in code_findings_path)`, 'live_fix_commit'),
    }),
    ...T.buildBriefs(name, team, { url: tracks.app.url }),
  };
}

module.exports = { slug, checkTracks, buildGraph, planGraph, briefs, TRACK_ID };
