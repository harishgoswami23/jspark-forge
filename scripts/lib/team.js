'use strict';
// The expert team (design and plan 2026-12-25): who works on a make run, and the briefs of its experts, its leads,
// the planner's revision and the last check. Pure functions: no files, no processes, no clock.

const EXPERTS = ['architect', 'database', 'qa', 'devops', 'performance', 'ux', 'writer']; // the planner may switch these off
const ALWAYS = ['security', 'product', 'lead'];
const STAGES = {
  plan: ['architect', 'security', 'product', 'database'],
  code: ['reviewer', 'security', 'architect', 'database', 'devops', 'performance', 'writer'],
  live: ['qa', 'security', 'ux', 'product', 'performance'],
};
const MODES = ['full', 'lean'];
const WORD = { plan: 'plan', code: 'code', live: 'in use' };
const LETTERS = { plan: 'P', code: 'C', live: 'L' };
const NAMED = ['architect', 'security', 'product', 'database', 'qa', 'devops', 'performance', 'ux', 'writer'];
const LEAN = { plan: ['security'], code: ['reviewer', 'security'], live: ['security'] };
// Who is left out of the live stage when there is no app.url (qa and product work on what was built).
const NEEDS_URL = {
  security: 'no app.url: there is nothing running to probe',
  ux: 'no app.url: there is no page to look at',
  performance: 'no app.url: there is no address to time',
};

const stepId = (stage, expert) => `${stage}-${expert}`;
const checkId = (stage, expert) => `check-${stepId(stage, expert)}`;
const redoId = (stage, expert) => `redo-${stepId(stage, expert)}`;
const field = (stage, expert) => `${stage}_${expert}_path`;
const leadField = stage => `${stage}_findings_path`;
const findingsPath = (name, base) => `.jspark-forge/make/${name}/findings/${base}.json`;

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const oneLine = v => typeof v === 'string' && !!v.trim() && !/[\x00-\x1f\u2028\u2029]/.test(v);
const isOff = v => isObject(v) && v.on === false && oneLine(v.why) && v.why.length <= 200;

// What is wrong with the "experts" object of tracks.json; nothing when it is not there.
function checkExperts(experts) {
  if (experts === undefined) return [];
  if (!isObject(experts)) return ['"experts" must be an object: for each expert true, or {"on": false, "why": "one line"}.'];
  const errs = [];
  for (const [k, v] of Object.entries(experts)) {
    if (!NAMED.includes(k) && k !== 'lead') errs.push(`"experts" names "${k}", which is not an expert (${NAMED.join(', ')}).`);
    else if (v === true) continue;
    else if (ALWAYS.includes(k)) errs.push(`expert "${k}" cannot be switched off: security, product and lead work on every run.`);
    else if (!isOff(v)) errs.push(`expert "${k}": to switch it off write {"on": false, "why": "one line"}; the reason is shown in the summary.`);
  }
  return errs;
}

// The record's team. tracks: the checked tracks.json, or null before planning (then only the plan stage is known).
function resolve(tracks, mode = 'full') {
  const url = !!(tracks && tracks.app && tracks.app.url);
  const asked = (tracks && tracks.experts) || {};
  const stages = { plan: [], code: [], live: [] };
  const off = [];
  for (const [stage, experts] of Object.entries(STAGES)) {
    if (!tracks && stage !== 'plan') continue;
    for (const expert of experts) {
      // The planner writes its switches after the plan graph is fixed: they count for code and live only.
      const switched = stage !== 'plan' && !ALWAYS.includes(expert) && isObject(asked[expert]) && asked[expert].on === false;
      let why = null;
      if (mode === 'lean' && !LEAN[stage].includes(expert)) why = 'switched off by --team lean';
      else if (switched) why = asked[expert].why;
      else if (stage === 'live' && !url && NEEDS_URL[expert]) why = NEEDS_URL[expert];
      if (why === null) stages[stage].push(expert);
      else off.push({ expert, stage, why });
    }
  }
  const notes = !url && stages.live.includes('qa') ? ['qa: no browser cases, there is no app.url'] : [];
  return { mode, stages, off, notes };
}

// The track ids the team's briefs and fields use.
function takenIds(mode = 'full') {
  const stages = mode === 'lean' ? LEAN : STAGES;
  return [...Object.entries(stages).flatMap(([s, experts]) => [...experts, 'lead'].map(e => stepId(s, e))),
    'plan-revise', 'fix-live', 'live-fix', 'verify'];
}

// A brief in the shape of templates/brief.md; a list value becomes indented lines under its field.
const brief = fields => fields.map(([k, v]) => `${k}: ${[].concat(v).join('\n  ')}`).concat('').join('\n');
const dirOf = name => `.jspark-forge/make/${name}`;
const listed = (name, stage, experts) => experts.map(e => findingsPath(name, stepId(stage, e)));

// An expert, a lead or the last check: it edits nothing and ends its report with the JSON block of one file.
function judged({ name, goal, expert, stage, base, output, more = [], setup }) {
  const to = findingsPath(name, base);
  return brief([
    ['Goal', goal],
    ['CAN change', 'nothing: you have no edit tools. Your findings are saved for you.'],
    ['CANNOT change', 'every file'],
    ['Done', [
      'your report ends with exactly one JSON block, and nothing after it, for',
      to,
      'The session that sent you saves it there word for word.',
      `The block's "expert" is "${expert}" and its "stage" is "${stage}".`,
      `${output} is that path.`,
      ...more,
    ]],
    ['Setup', setup],
    ['Stop', 'after one full pass'],
    ['Outputs', output],
  ]);
}

// The reviewer's agent file says nothing of the team's format, so its brief holds it.
const REVIEWER_FORMAT = [
  'The block has this shape:',
  '{ "expert": "reviewer", "stage": "code", "verdict": "one line",',
  '  "findings": [ { "id": "REV-C1", "severity": "high", "title": "A user reads another user\'s note",',
  '    "where": "src/api/notes.js:41", "failure": "GET /notes/2 as user 1 returns user 2\'s note",',
  '    "proof": "curl -s -b user1.txt http://127.0.0.1:3000/notes/2 -> 200 {\\"owner\\":2}",',
  '    "fix": "check the owner in the query", "verified": true } ],',
  '  "checked": ["what was looked at and found fine, one line each"],',
  '  "not_checked": ["what could not be checked, and why"] }',
  'Ids: your letters are REV, then a dash, the stage letter (P plan, C code, L in use), a number.',
  'An empty findings list is a fine answer when checked says what you looked at.',
  'Evidence or it is not a finding. Every finding has:',
  '- where: the file and line (src/api/notes.js:41), or the page address for something seen in the running app;',
  '- failure: the input, then the wrong result;',
  '- proof: a command and its output, a failing test, a request and its answer, or the path of a screenshot;',
  '- fix: one specific change.',
  'A claim you could not prove is filed with "verified": false and is never high. Do not guess: what you did not run or',
  'read goes under not_checked, with the reason.',
  'Severity. high: data is lost or exposed, a requirement of the idea is not met, the app does not start, or a main flow',
  'fails. medium: wrong in an edge case, or costly to change later. low: polish.',
];

// The scope rule (the owner's): a run judges what it was asked to build, in one pass, so that it ends.
const SCOPE = [
  'Scope: this run\'s idea, spec.md and plan.md, and what was built from them. A finding is a defect, a risk or a gap in',
  'that. Something the idea did not ask for is not a finding: it goes to "out_of_scope", a list in the same JSON block,',
  'one line each (at most 30, each at most 300 characters). A real bug or security weakness in what was built is in scope',
  'also when no requirement names it. Report everything in this one pass: there is no later round.',
];

// Where the running app is, and the one rule about it.
const running = url => `The app is running at ${url}, started by JSPARK Forge. Work only against that address: never send a request to another host or port.`;

function expertSetup(name, stage, expert, stages, url) {
  const at = dirOf(name);
  const out = {
    plan: [`read ${at}/idea.md, ${at}/spec.md, ${at}/plan.md, ${at}/tracks.json`,
      `and the track briefs .jspark-forge/briefs/${name}-<track id>.md (the track ids are in tracks.json).`],
    code: [`read ${at}/spec.md and ${at}/plan.md, then the code on this branch and its history.`],
    live: [`read ${at}/spec.md and ${at}/plan.md.`].concat(url
      ? [running(url), `Screenshots of the app are in ${at}/shots/.`]
      : ['There is no app to start: use what was built as its README says.']),
  }[stage];
  const all = Object.keys(STAGES);
  const earlier = all.slice(0, all.indexOf(stage)).filter(s => (stages[s] || []).includes(expert));
  if (earlier.length) {
    out.push('Your own findings from earlier in this run:', ...earlier.map(s => findingsPath(name, stepId(s, expert))),
      'Say under "checked" which of those are fixed now.');
  }
  out.push(`Do not read the other files in ${at}/findings/.`);
  return out;
}

const GOALS = {
  plan: expert => `as ${expert}, find what is wrong or missing in the plan before anything is built.`,
  code: expert => `as ${expert}, judge the code that was built, and file what you find with its proof.`,
  live: expert => `as ${expert}, judge what was built while it is used, and file what you find with its proof.`,
};

const expertBrief = (name, stage, expert, stages, url) => judged({
  name, expert, stage, base: stepId(stage, expert), output: field(stage, expert),
  goal: GOALS[stage](expert),
  more: SCOPE.concat(expert === 'reviewer' ? REVIEWER_FORMAT : []),
  setup: expertSetup(name, stage, expert, stages, url),
});

function leadBrief(name, stage, experts) {
  const live = stage === 'live';
  return judged({
    name, expert: 'lead', stage, base: stage, output: leadField(stage),
    goal: `merge the findings of the ${WORD[stage]} stage into one ranked list that the builders can work through.`,
    more: [
      `Merged ids are ${LETTERS[stage]}-1, ${LETTERS[stage]}-2 and so on. Every expert finding is named in a finding's "sources";`,
      'contradictions are settled and written down; "order" says what to fix first.',
      'Scope: this run\'s idea, spec.md and plan.md, and what was built from them. Move a finding outside that scope to',
      '"out_of_scope", a list of one line each that begins with its id and a colon, as in "DOC-C2: why" (at most 30, each',
      'at most 300 characters); a high finding stays in the list. A finding without proof never rises above low (say why',
      'in "why_lower", at least 10 characters). Two findings about the same place and failure become one, with both ids in',
      'its "sources".',
    ].concat(live ? ['"still_open" names the ids of the code findings that you found not fixed.'] : []),
    setup: [`read ${dirOf(name)}/spec.md and ${dirOf(name)}/plan.md, which set the scope.`,
      'read the expert files of this stage:', ...listed(name, stage, experts)]
      .concat(live ? ['and the merged list of the code stage, to see which of its findings are still not fixed:', findingsPath(name, 'code')] : []),
  });
}

function leadStage(out, name, stage, stages, url) {
  const experts = stages[stage] || [];
  if (!experts.length) return;
  for (const e of experts) out[`${name}-${stepId(stage, e)}.md`] = expertBrief(name, stage, e, stages, url);
  out[`${name}-${stage}-lead.md`] = leadBrief(name, stage, experts);
}

// The briefs written before planning: the plan stage, its lead, and the planner's work on the list.
function planBriefs(name, mode = 'full') {
  const at = dirOf(name);
  const out = {};
  leadStage(out, name, 'plan', resolve(null, mode).stages);
  out[`${name}-plan-revise.md`] = brief([
    ['Goal', 'work the findings of the plan stage into the spec, the plan, the tracks file and the track briefs.'],
    ['CAN change', `${at}/**, .jspark-forge/briefs/${name}-*.md`],
    ['CANNOT change', `every other file; .jspark-forge/briefs/${name}-plan.md`],
    ['Done', [
      `${at}/plan-revise.md holds one line per finding of the list (its id, taken or not taken, what changed or why not).`,
      'A high finding is taken unless it is wrong. The spec, the plan, tracks.json and the track briefs agree with each',
      `other. plan_revise_path is ${at}/plan-revise.md.`,
    ]],
    ['Setup', ['read the merged list:', findingsPath(name, 'plan'), `then ${at}/spec.md, ${at}/plan.md and ${at}/tracks.json.`]],
    ['Stop', 'after one pass over the findings'],
    ['Outputs', 'plan_revise_path'],
  ]);
  return out;
}

// The briefs written after planning: the code and live stages with their leads, and the last check.
function buildBriefs(name, team, { url } = {}) {
  const at = dirOf(name);
  const out = {};
  leadStage(out, name, 'code', team.stages, url);
  leadStage(out, name, 'live', team.stages, url);
  const merged = Object.keys(STAGES).filter(s => (team.stages[s] || []).length);
  out[`${name}-verify.md`] = judged({
    name, expert: 'lead', stage: 'verify', base: 'open', output: 'open_findings_path',
    goal: 'say of every finding of the merged lists whether it is fixed, still open or not verified.',
    more: [
      'It holds one entry per finding of every merged list, with its id and severity unchanged, "state" (fixed, open or',
      'not verified) and "proof" (how you checked it now; run its proof again). A finding is fixed only with proof.',
      'Decide only on findings already on the merged lists; add none. Something new is one line under "out_of_scope" (a list',
      'in the same JSON block) that starts "seen late:".',
    ],
    setup: ['read the merged lists:', ...merged.map(s => findingsPath(name, s)),
      `and ${at}/plan-revise.md, then the code.`].concat(url ? [running(url)] : []),
  });
  return out;
}

module.exports = {
  EXPERTS, ALWAYS, STAGES, MODES, WORD,
  stepId, checkId, redoId, field, leadField, findingsPath,
  checkExperts, resolve, takenIds, planBriefs, buildBriefs,
};
