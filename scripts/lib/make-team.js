'use strict';
// The expert team in a make run (design and plan 2026-12-25): the check command on a findings file, and what the end
// of a run says of the team and its findings. The rules are in team.js and findings.js; this reads the run's files.
const fs = require('node:fs');
const path = require('node:path');
const paths = require('./paths');
const team = require('./team');
const findings = require('./findings');

const STAGE_NAMES = Object.keys(team.STAGES);
// The words for a stage beside an expert's name; verify is the last check.
const SCOPE_WORD = { ...team.WORD, verify: 'last check' };
const FILED_WORD = { ...team.WORD, live: 'running app' };

const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const findingsIn = list => (list && Array.isArray(list.findings) ? list.findings.filter(isObj) : []);
const oneLine = v => String(v ?? '').replace(/\s+/g, ' ').trim();
// Free text of a findings file as it is printed: one line, never longer than a title may be.
const cut = v => oneLine(v).slice(0, findings.MAX_LINE);
// The stages that had experts on the run and have no merged list: as bad as a list that cannot be read.
const missingLists = (dir, name, who) => STAGE_NAMES.filter(s => (who.stages[s] || []).length && !fs.existsSync(findings.file(dir, name, s)));
const bySeverity = (list, sep = ', ') => findings.SEVERITIES.map(s => `${list.filter(f => f.severity === s).length} ${s}`).join(sep);

function teamOf(dir, name, mode) {
  let tracks = null;
  try {
    tracks = JSON.parse(fs.readFileSync(path.join(paths.forgeDir(dir), 'make', name, 'tracks.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch { /* before planning, or not JSON: only the plan stage is known */ }
  return team.resolve(tracks, mode);
}

// The problems of one findings file, and the line to say when there are none.
function judge(dir, name, stage, expert, text, who) {
  const { experts, lists, broken } = findings.read(dir, name, who);
  const onRun = who.stages[stage] || [];
  const valid = () => JSON.parse(text.replace(/^\uFEFF/, ''));
  if (stage === 'verify') {
    const problems = [
      ...[...broken.map(s => [s, 'there but cannot be read']), ...missingLists(dir, name, who).map(s => [s, 'missing'])]
        .map(([s, how]) => `${team.findingsPath(name, s)} is ${how}, so its findings cannot be checked: it has to be a valid merged list.`),
      ...findings.checkOpen(text, { merged: findings.mergedOf(lists) }),
    ];
    return { problems, ok: () => {
      const all = valid().findings;
      const n = state => all.filter(f => f.state === state).length;
      return `The list of what is still open is valid: ${all.length} findings: ${n('fixed')} fixed, ${n('open')} open, `
        + `${n('not verified')} not verified.`;
    } };
  }
  if (expert === 'lead') {
    const files = Object.fromEntries(onRun.map(e => [e, experts[team.stepId(stage, e)]]));
    const problems = findings.checkLead(text, { stage, experts: files, codeIds: findingsIn(lists.code).map(f => f.id) });
    return { problems, ok: () => {
      const o = valid();
      return `The merged list of the ${team.WORD[stage]} stage is valid: ${o.findings.length} findings from `
        + `${onRun.length} experts, ${o.contradictions.length} contradictions settled.`;
    } };
  }
  const problems = findings.checkExpert(text, { stage, expert, exists: p => fs.existsSync(path.resolve(dir, p)) });
  return { problems, ok: () => {
    const o = valid();
    return `The findings of ${expert} (${team.WORD[stage]}) are valid: ${o.findings.length} findings `
      + `(${bySeverity(o.findings)}), ${o.checked.length} lines under "checked".`;
  } };
}

// onRecord: the run's team as make.js has it; without it, the team of the tracks file and the mode.
function checkFindings(dir, name, stage, expert, { mode, team: onRecord } = {}) {
  const say = (code, line) => ({ text: `${line}\n`, code });
  const verify = stage === 'verify';
  const known = verify ? expert === 'lead'
    : Object.hasOwn(team.STAGES, stage) && (expert === 'lead' || team.STAGES[stage].includes(expert));
  if (!known) return say(1, `There is no "${expert}" at the "${stage}" stage. Stages: ${STAGE_NAMES.join(', ')}, verify.`);

  const who = onRecord || teamOf(dir, name, mode);
  const onRun = verify ? [] : who.stages[stage];
  if (!verify && !(expert === 'lead' ? onRun.length : onRun.includes(expert))) {
    return say(1, `${expert} is not on this run at the ${team.WORD[stage]} stage, so there is nothing to check.`);
  }

  const base = verify ? 'open' : expert === 'lead' ? stage : team.stepId(stage, expert);
  const text = readText(findings.file(dir, name, base));
  const r = text === null ? { problems: ['the file is missing: save the expert\'s JSON block there, word for word.'] }
    : judge(dir, name, stage, expert, text, who);
  if (!r.problems.length) return say(0, r.ok());
  return say(1, [`Refused: ${team.findingsPath(name, base)}`, ...r.problems.map(p => `- ${p}`),
    `Run graph next: it hands the redo step out. Send these lines to the same expert (jspark-forge:${expert}), save its corrected JSON to that file, then report the redo step.`,
  ].join('\n'));
}

// One line for each merged finding the lead ranked below its most severe source.
function lowered(who, experts, lists, md) {
  const rank = s => findings.SEVERITIES.indexOf(s); // the lower, the more severe
  return STAGE_NAMES.flatMap(stage => {
    const filed = new Map((who.stages[stage] || []).flatMap(e => findingsIn(experts[team.stepId(stage, e)])).map(f => [f.id, f.severity]));
    return findingsIn(lists[stage]).flatMap(f => {
      const [top] = (Array.isArray(f.sources) ? f.sources : []).map(id => ({ id, severity: filed.get(id) }))
        .filter(s => rank(s.severity) >= 0).sort((a, b) => rank(a.severity) - rank(b.severity));
      if (!top || rank(f.severity) <= rank(top.severity)) return [];
      return [`${md(cut(f.id))} (was ${top.severity} in ${md(cut(top.id))}, now ${f.severity}): ${md(cut(f.why_lower))}`];
    });
  });
}

const block = (title, lines, none) => (lines.length ? `${title}:\n${lines.map(x => `- ${x}`).join('\n')}` : `${title}: ${none}`);

function closing(dir, name, rec, { md }) {
  const who = rec.team || teamOf(dir, name, 'full');
  const { experts, lists, open, broken, out_of_scope, ignored } = findings.read(dir, name, who);
  const missing = missingLists(dir, name, who);
  const unreadable = STAGE_NAMES.filter(s => broken.includes(s) || missing.includes(s));
  const merged = findings.mergedOf(lists);
  const text = readText(findings.file(dir, name, 'open'));
  const readable = text !== null && !findings.checkOpen(text, { merged }).length;
  const all = readable ? findingsIn(open) : [];
  const state = !readable || unreadable.length || all.some(f => f.severity === 'high' && f.state === 'open') ? 'done with open findings' : 'done';

  // One finding in one line, without its proof. wrap: md for the summary.
  const line = (f, wrap) => {
    const m = merged.find(x => x.id === f.id) || {};
    const kind = f.state === 'not verified' ? `${f.severity}, not verified` : f.severity;
    // The merged list's title and place: the last check says what is still open, not what it was.
    return `[${kind}] ${wrap(cut(f.id))} ${wrap(cut(m.title || f.title))} (${wrap(cut(m.where || f.where))})`;
  };
  const unread = `The list of open findings could not be read (${team.findingsPath(name, 'open')}).`;
  const left = all.filter(f => f.state !== 'fixed');
  const unreadLists = unreadable.map(s => `The merged list of the ${team.WORD[s]} stage could not be read (${team.findingsPath(name, s)}).`);

  const worked = new Map();
  for (const stage of STAGE_NAMES) {
    for (const e of who.stages[stage] || []) worked.set(e, [...(worked.get(e) || []), team.WORD[stage]]);
  }
  const didNot = [...(who.off || []).map(o => `${o.expert} (${team.WORD[o.stage]}): ${md(oneLine(o.why))}`),
    ...(who.notes || []).map(n => md(oneLine(n)))];

  // One line per expert, over the stages it filed at.
  const byExpert = new Map();
  for (const stage of STAGE_NAMES) {
    for (const e of team.STAGES[stage]) {
      const file = experts[team.stepId(stage, e)];
      if (!file) continue;
      const x = byExpert.get(e) || { stages: [], list: [] };
      byExpert.set(e, { stages: [...x.stages, FILED_WORD[stage]], list: [...x.list, ...findingsIn(file)] });
    }
  }
  const filed = [...byExpert].map(([e, x]) => `${e} (${x.stages.join(', ')}): ${bySeverity(x.list)}`);

  const count = findings.tally(dir, name, who);
  const sum = key => findings.SEVERITIES.reduce((a, s) => a + count[s][key], 0);
  const total = count ? count.total : 0;
  const noCounts = 'the list of open findings could not be read, so there are no counts of fixed and open';
  const counted = !readable ? (total ? `${total} in all; ${noCounts}` : noCounts)
    : total ? `${total} in all: ${sum('fixed')} fixed, ${sum('open')} open, ${sum('notVerified')} not verified` : 'none';
  const contradictions = Object.values(lists).flatMap(l => (l && Array.isArray(l.contradictions) ? l.contradictions.filter(isObj) : []))
    .map(c => `${[c.between].flat().map(id => md(oneLine(id))).join(' and ')}: ${md(oneLine(c.settled))}`);

  const sections = [
    `${block(`Team (${who.mode || 'full'})`, [...worked].map(([e, stages]) => `${e}: ${stages.join(', ')}`), 'nobody')}\n`
      + block('Did not work', didNot, 'nobody was left out'),
    block('Findings by expert', filed, 'none filed'),
    ...ignored.map(x => `Ignored: ${team.findingsPath(name, x.base)} (${x.expert} was not on this run)`),
    `Findings: ${counted}`,
    block('Open findings', [...unreadLists, ...(readable ? all.filter(f => f.state === 'open').map(f => line(f, md)) : [unread])], 'none'),
  ];
  const unproven = all.filter(f => f.state === 'not verified').map(f => line(f, md));
  if (unproven.length) sections.push(block('Not verified', unproven));
  const down = lowered(who, experts, lists, md);
  if (down.length) sections.push(block('Lowered by the lead', down));
  if (contradictions.length) sections.push(block('Contradictions the lead settled', contradictions));
  if (out_of_scope.length) {
    sections.push(block('Suggestions outside the scope (not worked on)',
      out_of_scope.map(x => `${x.expert} (${SCOPE_WORD[x.stage]}): ${md(oneLine(x.line))}`)));
  }

  return {
    state,
    verdict: readable ? oneLine(open.verdict) : '',
    openFindings: [...unreadLists, ...(readable ? left.map(f => line(f, v => v)) : [unread])],
    findings: count,
    sections,
  };
}

module.exports = { teamOf, checkFindings, closing };
