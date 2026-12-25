'use strict';
// A make run played by a test (plan 2026-12-25-expert-team, Task 11): the real commands as child processes and no real
// helper. The test is the planner and the builders; play() answers for the experts, the leads and the last check.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const team = require('../../scripts/lib/team');
const { expertFile, leadFile, openFile } = require('./findings-fixtures');

const IDENTITY = { GIT_AUTHOR_NAME: 'me', GIT_AUTHOR_EMAIL: 'me@example.com', GIT_COMMITTER_NAME: 'me', GIT_COMMITTER_EMAIL: 'me@example.com' };
const MAX_TURNS = 200;

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const at = (dir, ...p) => path.join(dir, '.jspark-forge', ...p);

module.exports = (FORGE, SID) => {
  const env = (dir, approvals = '') => Object.assign({}, process.env, IDENTITY, { CLAUDE_PROJECT_DIR: dir, CLAUDE_CODE_SESSION_ID: SID,
    CLAUDE_CODE_SESSION_ATTENDED: '1', JSPARK_FORGE_APPROVALS: approvals, JSPARK_FORGE_NO_BROWSER: '1' });
  const forge = (dir, args, approvals) => spawnSync(process.execPath, [FORGE, ...args], { cwd: dir, encoding: 'utf8', env: env(dir, approvals) });
  const make = (dir, ...args) => forge(dir, ['make', ...args]).stdout;
  const graph = (dir, ...args) => forge(dir, ['graph', ...args]).stdout;
  const state = (dir, graphName) => readJson(at(dir, 'state', `graph-${graphName}.json`));
  const record = (dir, name) => readJson(at(dir, 'state', `make-${name}.json`));

  // A helper starts: the hook is the proof a report is checked against.
  let helpers = 0;
  function helper(dir, type) {
    const r = spawnSync(process.execPath, [FORGE, 'SubagentStart'], { encoding: 'utf8', env: env(dir),
      input: JSON.stringify({ session_id: SID, cwd: dir, agent_type: `jspark-forge:${type}`, agent_id: `${type}-${++helpers}` }) });
    assert.equal(r.status, 0, r.stderr);
  }

  function report(dir, graphName, id, outputs = {}) {
    write(at(dir, 'state', `report-${id}.json`), JSON.stringify(outputs));
    return graph(dir, 'done', graphName, id, '--from', `.jspark-forge/state/report-${id}.json`);
  }

  // The file a judging step owes, and the field it reports; null for a step the caller has to play.
  function judged(dir, graphName, step, findings) {
    const name = graphName.replace(/-(plan|build)$/, '');
    const folder = `.jspark-forge/make/${name}/findings`;
    const load = base => { try { return readJson(path.join(dir, folder, `${base}.json`)); } catch { return null; } };
    const save = (base, stage, expert, usual, field) => {
      const made = findings ? findings(stage, expert, usual) : undefined;
      const file = made === undefined ? usual : Array.isArray(made) ? { ...usual, findings: made } : made;
      write(path.join(dir, folder, `${base}.json`), typeof file === 'string' ? file : JSON.stringify(file));
      return step.gives.length ? { [field]: `${folder}/${base}.json` } : {}; // a redo step reports nothing
    };
    if (step.id === 'plan-revise') {
      const to = `.jspark-forge/make/${name}/plan-revise.md`;
      write(path.join(dir, to), 'nothing to take\n');
      return { plan_revise_path: to };
    }
    if (step.id === 'verify' || step.id === 'redo-verify') {
      const lists = Object.fromEntries(Object.keys(team.STAGES).map(s => [s, load(s)]));
      return save('open', 'verify', 'lead', openFile(lists), 'open_findings_path');
    }
    const [, stage, expert] = /^(?:redo-)?(plan|code|live)-([a-z]+)$/.exec(step.id) || [];
    if (!stage || expert !== step.helper) return null;
    if (expert === 'lead') {
      const files = team.STAGES[stage].map(e => load(team.stepId(stage, e)));
      return save(stage, stage, 'lead', leadFile(stage, files), team.leadField(stage));
    }
    return save(team.stepId(stage, expert), stage, expert, expertFile(expert, stage), team.field(stage, expert));
  }

  // Runs graph next, and plays what it hands out, until the graph is finished or stopped. A step for which until(id) is
  // true is left running for the caller; the others of that turn are still played.
  function play(dir, graphName, { agent, findings, until } = {}) {
    const out = [];
    const handed = [];
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const text = graph(dir, 'next', graphName);
      out.push(text);
      if (/^Stopped: /m.test(text)) return { out, handed }; // a failed step: nothing more will be handed out
      handed.push(...[...text.matchAll(/^Step (\S+?)(?: \((?:agent|gate|app|human)\))?: (?:use|Run|run|Show)/mg)].map(m => m[1]));
      const running = () => { const s = state(dir, graphName); return { s, ids: s.graph.steps.map(x => x.id).filter(id => s.steps[id].state === 'running') }; };
      let held = false;
      for (const id of running().ids) {
        const { s, ids } = running(); // playing one step can end another
        if (!ids.includes(id)) continue;
        const by = s.steps[id].fixing; // a step that waits for its fix step is not played again
        if (by && s.steps[by].state !== 'done') continue;
        if (until && until(id)) { held = true; continue; }
        const x = s.graph.steps.find(k => k.id === id);
        if (x.kind === 'gate' || x.kind === 'app') { out.push(graph(dir, x.kind, graphName, id)); continue; }
        if (x.kind !== 'agent') continue;
        helper(dir, x.helper);
        const step = { ...x, worktree: s.steps[id].worktree, record: s.steps[id] };
        const outputs = (agent && agent(step)) || judged(dir, graphName, step, findings);
        assert.ok(outputs, `${id} (${x.helper}): the test has to play this step\n${text}`);
        const said = report(dir, graphName, id, outputs);
        assert.doesNotMatch(said, /^(Refused|Could not)/, `${id}: ${said}`);
        out.push(said);
      }
      const s = state(dir, graphName);
      if (held || s.finished || s.stopped) return { out, handed };
    }
    return assert.fail(`${graphName} did not end in ${MAX_TURNS} turns:\n${out.slice(-3).join('\n')}`);
  }

  return { env, forge, make, graph, helper, report, state, record, play };
};
