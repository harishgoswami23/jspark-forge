#!/usr/bin/env node
'use strict';
// JSPARK Forge hook dispatcher: `node forge.js <HookEvent>` with the hook JSON on stdin (design section 3),
// or `node forge.js save [--done]` from the /jspark-forge:handoff skill.
// Hook rules: never raise; on any internal error print nothing, exit 0 (fail open) and log one FORGE-ERROR line.
// Writes nothing in a project without .jspark-forge/ (created automatically in a git project).
const fs = require('fs');
const os = require('os');
const path = require('path');
const log = require('./lib/log');
const { redact } = require('./lib/redact');
const { check, BUILTINS, STOP, isGitCommit, writeTargets, changeTargets, toFs } = require('./lib/blocklist');
const memory = require('./lib/memory');
const mapLayer = require('./lib/map');
const graphRun = require('./lib/graph-run');
const dialectOf = tool => (tool === 'PowerShell' ? 'ps' : 'bash');
const { loadRules, approvalsFor } = require('./lib/rules');
const confirm = require('./lib/confirm');
const shell = require('./lib/shell');
const state = require('./lib/state');
const handoff = require('./lib/handoff');
const waiting = require('./lib/waiting');
const git = require('./lib/git');
const { parsePlan } = require('./lib/plan');
const usageLib = require('./lib/usage');
const setup = require('./lib/setup');
const paths = require('./lib/paths');
const licence = require('./lib/licence');
const uitip = require('./lib/uitip');
const artifacts = require('./lib/artifacts'); // spec principle 9: a published page is kept as a local file
const uiskills = require('./lib/uiskills'); // v0.5: Claude and its helpers load the design and brand skills before UI work
const launch = require('./lib/launch'); // launch-scope guard (design-v0.3 section 2)
const inflight = require('./lib/inflight'); // v0.5.1 crash recovery: calls started and not yet finished
const crashLib = require('./lib/crash'); // v0.5.1 crash recovery: the check at the next start

const event = process.argv[2] || '';
const DEBOUNCE_MS = 5000;
const WORKING_MS = 60000; // v0.5: a save at most once a minute while tools run without writing files
const NOTES_AFTER_ACTS = 12; // v0.5: tool calls after which Claude is asked for its notes with the next message

// ---------- helpers ----------
const isInitialised = dir => paths.isActive(dir);
function findProject(start) {
  let d = path.resolve(start);
  for (;;) { if (isInitialised(d)) return d; const up = path.dirname(d); if (up === d) return null; d = up; }
}
const projectDirOf = input => paths.mainOf(process.env.CLAUDE_PROJECT_DIR || (input && input.cwd) || process.cwd());

function rel(dir, p) {
  if (!p) return '';
  const r = path.relative(dir, p);
  const shown = r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p;
  return shown.replace(/\\/g, '/');
}
function insideProject(dir, abs) {
  const r = path.relative(dir, abs);
  return r && !r.startsWith('..') && !path.isAbsolute(r) && !r.replace(/\\/g, '/').startsWith('.jspark-forge');
}

function toolLine(dir, input) {
  const t = input.tool_name || '';
  const ti = input.tool_input || {};
  const shellLine = () => (ti.description ? `${ti.description} :: ${ti.command || ''}` : (ti.command || ''));
  if (t === 'Edit') return ['EDIT', rel(dir, ti.file_path)];
  if (t === 'Write') return ['WRITE', rel(dir, ti.file_path)];
  if (t === 'NotebookEdit') return ['EDIT', rel(dir, ti.notebook_path || ti.file_path)];
  if (t === 'Bash') return ['BASH', shellLine()];
  if (t === 'PowerShell') return ['PS', shellLine()];
  if (t.startsWith('mcp__')) return ['MCP', t];
  return null;
}

// Files a tool call wrote inside the project (save trigger a): Edit/Write/NotebookEdit, or a Bash-form
// redirect / tee into the project. PowerShell forms (Set-Content, Out-File) come in v0.1.1.
function writtenFiles(dir, input) {
  const t = input.tool_name || '';
  const ti = input.tool_input || {};
  const cwd = input.cwd || dir;
  let paths = [];
  if (t === 'Edit' || t === 'Write' || t === 'NotebookEdit') paths = [ti.file_path || ti.notebook_path];
  else if (t === 'Bash' || t === 'PowerShell') paths = writeTargets(ti.command || '', dialectOf(t));
  const abs = paths.filter(p => p && !/^\/dev\//.test(p) && !/^nul$/i.test(p) && !/[$`]/.test(p))
    .map(p => path.resolve(toFs(cwd), toFs(p)));
  return { inside: abs.filter(a => insideProject(dir, a)), elsewhere: otherProjects(dir, abs) };
}
// v0.5: files written in another git project (the work moved to a second folder). -> that project's top folder(s).
// Not: anything under this project, Claude Code's own folder, or a file in no git project (temp and scratch files).
function otherProjects(dir, absPaths) {
  const out = [];
  const home = path.resolve(setup.claudeHome());
  const under = (base, p) => { const r = path.relative(base, p); return !r.startsWith('..') && !path.isAbsolute(r); };
  for (const abs of absPaths) {
    if (under(dir, abs) || under(home, abs)) continue;
    let root = null;
    for (let d = path.dirname(abs); ; d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, '.git'))) { root = d; break; }
      if (path.dirname(d) === d) break;
    }
    if (!root || under(root, dir)) continue; // none, or this project sits inside that repo
    try { root = fs.realpathSync.native(root); } catch { /* as written */ }
    root = root.replace(/\\/g, '/');
    if (!out.includes(root)) out.push(root);
  }
  return out;
}

// v0.5.1 (spec principle 9): an html, md or pdf file that Claude writes in the OS temp folder or a scratchpad folder,
// outside the project, can vanish. One line per file per session (kept in sess.tempWarned). Cheap: the tool name and
// the extension are checked first. Mutates sess; -> text or null.
const TEMP_EXT = /\.(html?|md|pdf)$/i;
function tempFileNote(dir, t, ti, sess) {
  try {
    if ((t !== 'Edit' && t !== 'Write') || !ti.file_path || !TEMP_EXT.test(String(ti.file_path))) return null;
    if (!paths.isOwn(dir)) return null; // a guest repo: nothing is written there, so do not tell Claude to save into it
    const abs = path.resolve(toFs(String(ti.file_path)));
    const under = (base, p) => { const r = path.relative(base, p); return r !== '' && !r.startsWith('..') && !path.isAbsolute(r); };
    if (under(dir, abs)) return null; // anything inside the project, its forge folder included
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
    const roots = [os.tmpdir()];
    try { roots.push(fs.realpathSync.native(os.tmpdir())); } catch { /* as given */ }
    // a scratchpad segment counts only inside the OS temp folder or the Claude home (not any folder called Scratchpad)
    const homes = [path.resolve(setup.claudeHome())];
    try { homes.push(fs.realpathSync.native(homes[0])); } catch { /* as given */ }
    const scratch = abs.split(/[\\/]/).some(seg => seg.toLowerCase() === 'scratchpad') && homes.some(b => under(b, abs));
    const temp = roots.some(b => under(b, abs)) || scratch;
    if (!temp) return null;
    const warned = Array.isArray(sess.tempWarned) ? sess.tempWarned : [];
    if (warned.includes(key)) return null;
    sess.tempWarned = warned.concat(key).slice(-50);
    return `JSPARK Forge: ${abs.replace(/\\/g, '/')} is in a temporary folder and can vanish. If the user will need it, save it in the project and give them that path.`;
  } catch { return null; }
}

const branchOf = dir => git.headBranch(dir) || ''; // read from .git/HEAD, no git process
// A note shown at most once a day per project: true the first time today (and remembered in state/tips.json).
function onceADay(dir, key) {
  const tipsFile = path.join(paths.forgeDir(dir), 'state', 'tips.json');
  let tips = {};
  try { tips = JSON.parse(fs.readFileSync(tipsFile, 'utf8')) || {}; } catch { /* none yet */ }
  const today = log.dayStamp(new Date());
  if (tips[key] === today) return false;
  fs.mkdirSync(path.dirname(tipsFile), { recursive: true });
  fs.writeFileSync(tipsFile, `${JSON.stringify(Object.assign(tips, { [key]: today }), null, 1)}\n`);
  return true;
}
// quarantine: only in a guest repo after /jspark-forge:init --guest (one small file read, no git).
const blockCtx = (dir, rules) => ({ projectDir: dir, home: os.homedir(), rules, branchOf,
  quarantine: paths.isGuest(dir) && !!(paths.guestMeta(dir) || {}).quarantine, repoRoot: paths.repoRoot(dir) });
// A Never rule's id is confirmable only for its "took too long to check" hold; a real Never match is hard and never spends a token.
const confirmableIds = rules => Object.keys(BUILTINS).concat(rules.confirm.map(r => r.id), rules.never.map(r => r.id));
// Approvals off (owner 2026-12-25, the default): JSPARK Forge does not wait for a person. What typed CONFIRM used to
// hold is allowed and logged, except these three, which are refused at once with the safer way to do it. Hard denies,
// the record guard (unsure) and the user's Never rules are as before.
const REFUSED_SAFER = {
  'git-force-push-main': 'Push to a branch and open a pull request, or undo with a new commit (git revert) instead of rewriting the shared branch.',
  'rm-rf-outside': 'Delete only what the task needs, inside the project, by naming those files or folders (never the project folder itself or .git).',
  'db-write': 'Run it against a development database, or write the change as a migration file and leave applying it to production to the user.',
};
const safer = id => (Object.hasOwn(REFUSED_SAFER, id) ? REFUSED_SAFER[id] : 'A "Never" rule in rules.md could not be checked in time, so it is held.');
// hs: the refused hits of one command (one or more blocks).
const refusedReason = hs => {
  const ids = [...new Set(hs.map(h => h.id))];
  return `JSPARK Forge refused this: ${ids.map(id => hs.find(h => h.id === id).plain).join('; and ')}. Nobody is asked to approve it, and no CONFIRM allows it. ` +
    `${[...new Set(ids.map(safer))].join(' ')} Do not try an equivalent command. Carry on with the rest of the work, and say in your summary what was refused.`;
};
// { blocks, passed }: the hits that still stop the command, and the ones let through.
function withoutApprovals(rules, hits) {
  const never = new Set(((rules && rules.never) || []).map(r => r.id));
  const blocks = [], passed = [];
  for (const h of hits) {
    if (h.hard || h.unsure) blocks.push(h);
    else if (Object.hasOwn(REFUSED_SAFER, h.id) || never.has(h.id)) blocks.push(Object.assign({}, h, { hard: true, refused: true }));
    else passed.push(h);
  }
  const refused = blocks.filter(h => h.refused);
  for (const h of refused) h.reason = refusedReason(refused); // one answer names every refused block and its safer way
  return { blocks, passed };
}
const preTool = (decision, reason) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } });
const context = (ev, text) => ({ hookSpecificOutput: { hookEventName: ev, additionalContext: text } });
const notesOn = dir => loadRules(dir).settings.notes !== 'off';

const WAIT_CTX = 'JSPARK Forge: these questions to the user are still open. Ask them again in one short list, ' +
  "or carry on with work they do not block and say what is parked. Never act on a recommendation without the user's answer. " +
  'State for each open question what it blocks (and whether the answer can be undone), and record it with: ' +
  `node "${path.join(__dirname, 'forge.js').replace(/\\/g, '/')}" waiting --set <id> --blocks "<what it holds up>" --reversible yes|no`;
function waitingNotice(dir) { // -> { msg, ctx } for session start, or null
  const items = waiting.read(dir);
  if (!items.length) return null;
  const titles = waiting.launchTitles(dir);
  const list = items.map((x, i) => `${i + 1}. ${waiting.line(x, titles)}`).join('\n');
  return { msg: `Waiting on you (${items.length}):\n${list}\nAnswer here, or run /jspark-forge:waiting.`, ctx: `${WAIT_CTX}\n${list}` };
}

// v0.5: the task tools (TodoWrite is off by default in current Claude Code; tools reference, "Task tool
// availability"). task.taskList holds one entry per TaskCreate ({ id, content, status }, deleted ones included, so
// positions stay true); task.todos is the list the handoff reads. The id comes from the tool result when it is there
// ({ task: { id } }); otherwise a task is matched by its order (ids count up from 1; taskBase = tasks before this list).
// -> true when the list changed.
// Task ids start again in a new session (review S1): the list belongs to the session that made it; another session's
// TaskCreate starts a new list and its TaskUpdate never changes the old one.
function taskTool(task, t, ti, tr, sid) {
  let list = Array.isArray(task.taskList) ? task.taskList : [];
  const other = !!task.taskSession && task.taskSession !== sid;
  if (t === 'TaskCreate') {
    if (!ti.subject) return false;
    if (other) { list = []; task.taskBase = 0; }
    task.taskSession = sid;
    const live = list.filter(x => x.status !== 'deleted');
    if (live.length && live.every(x => x.status === 'completed')) { task.taskBase = (task.taskBase || 0) + list.length; list = []; } // a finished list: a new one starts
    const id = (tr.task && tr.task.id) || tr.id || tr.taskId;
    list.push({ id: id === undefined || id === null ? null : String(id), content: String(ti.subject), status: 'pending' });
  } else {
    if (other) return false;
    const raw = ti.taskId !== undefined ? ti.taskId : ti.id !== undefined ? ti.id : ti.task_id;
    if (raw === undefined || raw === null) return false;
    const id = String(raw);
    let x = list.find(e => e.id === id);
    if (!x && /^\d+$/.test(id)) { const byOrder = list[Number(id) - 1 - (task.taskBase || 0)]; if (byOrder && !byOrder.id) x = byOrder; }
    if (!x) return false;
    if (ti.status) x.status = String(ti.status);
    if (ti.subject) x.content = String(ti.subject);
  }
  task.taskList = list;
  task.todos = list.filter(x => x.status !== 'deleted').map(x => ({ content: x.content, status: x.status }));
  return true;
}

// v0.5.1 crash recovery: the session's transcript file, stored only when it changes (a resumed session may have a new one).
function rememberTranscript(dir, input) {
  try {
    const tp = input.transcript_path;
    if (typeof tp !== 'string' || !tp || !input.session_id) return;
    const sess = state.readSession(dir, input.session_id);
    if (sess.transcriptPath === tp) return;
    sess.transcriptPath = tp;
    state.writeSession(dir, input.session_id, sess);
  } catch { /* never break a session start */ }
}

function doSave(dir, sid, reason, lines, opts) {
  if (handoff.save(dir, sid, reason, opts)) lines.push(['SAVE', reason]); // null: no work to resume, nothing written
}

// Decision memory just in time (design-v0.2 1.3): the decisions about the files this call changes, each shown once
// per conversation (per helper: agent_id). Called only for allowed calls, so a denied one uses nothing up.
function decisionNotes(dir, input) {
  const t = input.tool_name || '';
  const ti = input.tool_input || {};
  const cwd = input.cwd || dir;
  let files = [];
  if (t === 'Edit' || t === 'Write' || t === 'NotebookEdit') files = [ti.file_path || ti.notebook_path];
  // A shell word with $ or ` is not a real path yet; a tool's file path can contain $ (Remix routes: review M3).
  else if (t === 'Bash' || t === 'PowerShell') files = changeTargets(ti.command || '', dialectOf(t), cwd).map(toFs).filter(p => !/[$`]/.test(p));
  files = files.filter(Boolean);
  if (!files.length || !memory.load(dir).length) return null;
  // "Already shown" lives in its own merged file, not the session file (review M1: parallel hooks lost ids).
  const key = input.agent_id || 'main';
  const n = memory.notesFor(dir, toFs(cwd), files, memory.readShown(dir, input.session_id)[key] || []);
  if (!n) return null;
  memory.addShown(dir, input.session_id, key, n.ids);
  return n;
}

// Offers to record and stale flags (design-v0.2 1.4, 1.5) go to the main conversation only (a helper's reply goes to
// its parent, not the user), only in attended sessions (someone can answer), never at 95 % usage. Mutates sess.
function offerContext(dir, input, sess) {
  if (input.agent_id || process.env.CLAUDE_CODE_SESSION_ATTENDED !== '1') return null;
  const pct = usageLib.highest(dir, input.session_id);
  if (pct !== null && pct >= 95) return null;
  return memory.deliver(sess);
}

const MODEL_MAP_LINE = 'JSPARK Forge model map: when a superpowers skill dispatches a helper, use subagent_type ' +
  'jspark-forge:builder for implementers, jspark-forge:reviewer for spec and code reviews, and jspark-forge:checker for ' +
  'mechanical checks (tests, logs); jspark-forge:planner for designs and plans. Each runs on its tier (strongest for ' +
  'planner and reviewer, standard for builder, light for checker); if you also pass a model, pass the same tier.';

// v0.6.2: both plugins give "must" rules at a session start; one line says which comes first, so Claude does not have
// to choose. Shown only when superpowers is installed.
const PRECEDENCE_LINE = 'JSPARK Forge and superpowers, who decides what: superpowers sets the method (brainstorm, plan, test first, ' +
  'review, verify). JSPARK Forge sets the guard rails (resume, block list, decisions, grounding). At a session start, do what ' +
  "JSPARK Forge's lines say first (show where the work stands, check a cut-off session), then use superpowers' skills for the work. " +
  "If the two still disagree: the user's own instruction, then JSPARK Forge's block list and grounding rule, then superpowers.";

// ---------- handlers ----------
// A handler returns null, [kind, detail] (one log line), or { lines: [[kind, detail], ...], out: <hook JSON> }.
const handlers = {
  SessionStart(dir, input) {
    let selfBefore = null; // this session's own file as it was before this start wrote anything (the crash check judges it)
    try { selfBefore = crashLib.snapshot(dir, input.session_id); } catch { /* fail open */ }
    log.rotate(dir, new Date());
    handoff.pruneArchive(dir);
    const rules = loadRules(dir);
    const msgs = rules.errors.map(e => `JSPARK Forge: ${e.file || '.jspark-forge/rules.md'} line ${e.line} skipped (${e.message}).`);
    for (const r of rules.readonly) {
      if (!fs.existsSync(path.resolve(dir, r.path))) msgs.push(`JSPARK Forge: read-only source ${r.path} was not found (the rule is kept).`);
    }
    // Licence check (spec 5.2b): a guest repo and each existing read-only source, one line each, once per licence.
    const licItems = rules.readonly.filter(r => fs.existsSync(path.resolve(dir, r.path))).map(r => ({ label: r.path, folder: path.resolve(dir, r.path) }));
    if (paths.isGuest(dir)) licItems.unshift({ label: 'this repo', folder: paths.repoRoot(dir) });
    if (licItems.length) msgs.push(...licence.notices(dir, licItems));
    const uiTip = uitip.notice(dir); // UI/UX companions tip, once per own front-end project (spec 5.14)
    if (uiTip) msgs.push(uiTip);
    try { // v0.5.1: hook errors were only logged; say so once a day (the date is kept in state/tips.json)
      const he = log.hookErrors(dir);
      const tipsFile = path.join(paths.forgeDir(dir), 'state', 'tips.json');
      const todayStamp = log.dayStamp(new Date());
      if (he.n > 0) {
        let tips = {};
        try { tips = JSON.parse(fs.readFileSync(tipsFile, 'utf8')) || {}; } catch { /* none yet */ }
        if (tips.hookErrorsTold !== todayStamp) {
          msgs.push(`JSPARK Forge: ${he.n} hook error(s) were logged; run /jspark-forge:doctor.`);
          fs.mkdirSync(path.dirname(tipsFile), { recursive: true });
          fs.writeFileSync(tipsFile, `${JSON.stringify(Object.assign(tips, { hookErrorsTold: todayStamp }), null, 1)}\n`);
        }
      }
    } catch { /* never break a session start */ }
    if (rules.disabled.length) msgs.push(`JSPARK Forge: you switched off ${rules.disabled.join(', ')} in rules.md.`);
    try { // v0.5.1 gaps 1-2: an own project's missing .gitignore is made again; an older one learns the briefs line
      if (paths.isOwn(dir)) {
        if (!setup.repairGitignore(dir) && ['graphs', 'briefs'].some(n => fs.existsSync(path.join(paths.repoForgeDir(dir), n)))) setup.shareGraphs(dir);
        // v0.5.1 gaps 3: no commit yet means nothing can be undone; say so once a day (read from .git, no git process)
        if (git.headBranch(dir) && !git.headCommit(dir) && onceADay(dir, 'noCommitsTold')) {
          msgs.push('JSPARK Forge: this repo has no commits yet, so a crash or a bad edit cannot be undone. Ask Claude to make a first commit.');
        }
      }
    } catch { /* never break a session start */ }
    let offerAfterCompact = null;
    if (input.source === 'compact') { // the summary dropped the decisions Claude was shown: show them again when relevant
      const sess = state.readSession(dir, input.session_id);
      memory.clearShown(dir, input.session_id);
      mapLayer.clearList(dir, input.session_id); // and the code map's changed-file lists
      sess.offerTurn = null; // and pending offers to record come back once (design-v0.2 1.4)
      offerAfterCompact = offerContext(dir, input, sess);
      state.writeSession(dir, input.session_id, sess);
    }
    rememberTranscript(dir, input); // so a later crash check can read the tail of this session's transcript
    // v0.5.1 crash recovery: another session of this project was cut off (not at compact or clear: the conversation goes on).
    let crashInfo = null;
    try { if (input.source === 'startup' || input.source === 'resume') crashInfo = crashLib.check(dir, input.session_id, { mark: true, own: true, self: selfBefore }); } catch { /* fail open */ }
    crashLib.revive(dir, input.session_id); // this session is alive again (a resumed id may still carry an ended stamp)
    try { if (input.source === 'startup' || input.source === 'resume') crashLib.prune(dir, input.session_id); } catch { /* fail open */ } // old session files and in-flight records (at most 50 a start)
    const rc = handoff.resumeContext(dir, input.session_id, input.source || 'startup', new Date(), { skipSince: !!crashInfo });
    if (crashInfo) { rc.context = `${rc.context}\n\n${crashInfo.block}`; msgs.unshift(crashInfo.userLine); }
    if (offerAfterCompact) rc.context = `${rc.context}\n\n${offerAfterCompact}`;
    try { // short by default (spec principle 10): like the grounding rule, at every start, compact included; own and guest alike
      const sr = rules.settings['short-answers'] === 'off' ? null : handoff.shortRule();
      if (sr) rc.context = `${rc.context}\n\n${sr}`;
    } catch { /* never break a session start */ }
    try { // v0.7: stay reachable (long commands in the background, the user's mid-task question first); at every start, like the short rule
      const rr = rules.settings['stay-reachable'] === 'off' ? null : handoff.reachableRule();
      if (rr) rc.context = `${rc.context}\n\n${rr}`;
    } catch { /* never break a session start */ }
    try { // v0.6 token care: one line on helper habits, at every start (a compaction drops it, so then too)
      if (rules.settings['usage-care'] !== 'off') rc.context = `${rc.context}\n\n${handoff.USAGE_CARE_MAIN}`;
    } catch { /* never break a session start */ }
    // Model map (design-v0.2 4): superpowers starts general-purpose helpers and names a model per call, so with it the
    // map is steered, not enforced: one line asking Claude to use JSPARK Forge's helpers.
    try {
      if (setup.superpowersInstalled(setup.claudeHome())) rc.context = `${rc.context}\n\n${MODEL_MAP_LINE}\n\n${PRECEDENCE_LINE}`;
    } catch { /* never break a session start */ }
    try { // spec principle 9: local-first, account-independent (own projects)
      if (paths.isOwn(dir)) {
        rc.context = `${rc.context}\n\n${artifacts.RULE}`;
        const gone = input.source === 'compact' ? null : artifacts.missing(dir);
        if (gone) msgs.push(gone);
        if (input.source !== 'compact' && onceADay(dir, 'unlistedDocsScanned')) { // documents written to a temp folder, never listed
          const un = artifacts.unlisted(dir, new Date(), setup.claudeHome());
          if (un) msgs.push(un);
        }
      }
    } catch { /* never break a session start */ }
    try { // the UI rule, every session start in an own front-end project (compact included)
      const ui = uiskills.line(dir);
      if (ui) rc.context = `${rc.context}\n\n${ui}`;
    } catch { /* never break a session start */ }
    // Code map (design-v0.3 1.1, 1.2): one line for Claude when the engine is in use (a refresh starts when HEAD moved);
    // the engine ships with the plugin, so there is no install tip.
    try { // a running build graph (design-v0.4 3); its own try, so a broken record never drops the code-map line
      const grs = graphRun.currentAll(dir); // every open graph, not only one (owner 2026-11-22)
      const fj = path.join(__dirname, 'forge.js').replace(/\\/g, '/');
      if (grs.length === 1) rc.context = `${rc.context}\n\nJSPARK Forge: ${grs[0].text} Show it to the user and wait before continuing it (node "${fj}" graph next ${grs[0].name}).`;
      else if (grs.length > 1) rc.context = `${rc.context}\n\nJSPARK Forge: ${grs.length} build graphs are open. ${grs.map(g => g.text).join(' ')} Show every one of them to the user and wait before continuing any (node "${fj}" graph next <name>; all of them: node "${fj}" graph status).`;
    } catch { /* never break a session start */ }
    try { // make: an app left running by an earlier run keeps its port, so say how to stop it
      const apps = require('./lib/make').running(dir);
      if (apps.length) rc.context = `${rc.context}\n\nJSPARK Forge: ${apps.join('\nJSPARK Forge: ')}`;
    } catch { /* never break a session start */ }
    try {
      const ml = mapLayer.sessionLine(dir);
      if (ml) rc.context = `${rc.context}\n\n${ml}`;
    } catch { /* never break a session start */ }
    // Decision memory (design-v0.2 1.6): the index of titles for Claude; for the user, entries that arrived with git
    // (once) and one line when some need a look. Off in guest repos (the functions check).
    try {
      const idx = memory.index(dir);
      if (idx) rc.context = `${rc.context}\n\n${idx}`;
      const arrived = memory.arrivals(dir);
      if (arrived) msgs.push(arrived);
      const n = memory.problems(dir);
      if (n) msgs.push(`JSPARK Forge: ${n} decision${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} a look: /jspark-forge:check`);
    } catch { /* never break a session start */ }
    // ---- Launch list (design-v0.3 2.1, 2.2): date, counts and titles for Claude (data); arrivals for the user, once.
    // Own projects with a launch.md only (the functions check).
    try {
      const lc = launch.sessionContext(dir);
      if (lc) rc.context = `${rc.context}\n\n${lc}`;
      const la = launch.arrivals(dir);
      if (la) msgs.push(la);
    } catch { /* never break a session start */ }
    // ---- end launch list
    if (rc.systemMessage) msgs.unshift(rc.systemMessage);
    const w = input.source === 'compact' ? null : waitingNotice(dir); // shown first (spec 5.2a)
    if (w) msgs.unshift(w.msg);
    const out = context('SessionStart', w ? `${rc.context}\n\n${w.ctx}` : rc.context);
    if (msgs.length) out.systemMessage = msgs.join('\n');
    return { lines: [['GROUNDING', input.source || '']], out };
  },

  UserPromptSubmit(dir, input) {
    const prompt = String(input.prompt || '');
    // v0.5: a helper's report or a system notice arrives through this hook too. It is not the user's message: it is
    // logged as NOTE, never becomes "your last request", and can never grant a CONFIRM.
    if (!handoff.isUserPrompt(prompt)) return { lines: [['NOTE', prompt]], out: null };
    const lines = [['USER', prompt]];
    let real = false;
    // Build graph (design-v0.4 3): the user's own TRUST GRAPH <name> or DONE <step> (whole message, attended only).
    // Only one that acts is a control message; otherwise ("done" with no graph running) it is an ordinary prompt.
    let graphMsg = null;
    try { graphMsg = graphRun.onPrompt(dir, prompt, input.session_id); } catch { /* fail open */ }
    const control = confirm.isConfirmOnly(prompt) || graphMsg !== null; // every form the block message asks for
    if (!/^\s*\//.test(prompt) && !control) {
      const sess = state.readSession(dir, input.session_id);
      sess.lastPrompt = redact(prompt, log.envSecrets(dir)).replace(/\s+/g, ' ').trim().slice(0, 200);
      state.writeSession(dir, input.session_id, sess);
      real = true;
      // The user replied: a question Claude ended its last reply with is answered (spec 5.2a).
      const n = waiting.remove(dir, x => x.source === 'reply' && x.session === input.session_id);
      if (n) lines.push(['WAIT', `${n} answered`]);
    }
    // Approvals off: a typed CONFIRM grants nothing, because nothing waits for one.
    const promptRules = loadRules(dir);
    const withApprovals = approvalsFor(dir, input.session_id, promptRules);
    const granted = withApprovals ? confirm.grantFromPrompt(dir, input.session_id, prompt, confirmableIds(promptRules)) : [];
    for (const id of granted) lines.push(['CONFIRM', `${id} granted`]);
    const say = id => (confirm.SESSION_LONG.has(id)
      ? `JSPARK Forge: the user typed CONFIRM ${id}. Matching actions are allowed for the rest of this session.`
      : `JSPARK Forge: the user typed CONFIRM ${id}. The next matching action is allowed once within 5 minutes, with no further question.`);
    const parts = granted.map(say);
    if (!withApprovals && confirm.isConfirmOnly(prompt)) {
      parts.push('JSPARK Forge: CONFIRM is not needed: approvals are off, so nothing waits for one. Force push to main, rm -rf outside ' +
        'the project and a write to a production database are refused outright; everything else that CONFIRM used to hold runs and ' +
        'is logged. To bring typed CONFIRM back, add "- approvals: on" under "## Settings" in .jspark-forge/rules.md. Tell the user this in one line.');
    }
    // A new user turn: pending offers to record are delivered again (design-v0.2 1.4).
    const sess = state.readSession(dir, input.session_id);
    sess.turn = (sess.turn || 0) + 1;
    if (typeof input.transcript_path === 'string' && input.transcript_path && sess.transcriptPath !== input.transcript_path) sess.transcriptPath = input.transcript_path;
    // A short reply ("yes", "skip", "edit: …") is most likely the answer to the last offer: do not repeat it with it.
    const offer = prompt.trim().length < 25 ? null : offerContext(dir, input, sess);
    // ---- Launch-scope nudge (design-v0.3 2.2): one conditional line, at most every 30 minutes (mutates sess).
    let scopeNudge = null;
    try { scopeNudge = launch.nudge(dir, input, sess); } catch { /* fail open */ }
    // ---- end launch-scope nudge
    // v0.5: after a stretch of work, ask Claude for its notes (the only place the meaning of the work is written
    // down). Before this they were asked for only at a commit, at compaction and at 80 % usage.
    if (real && (sess.acts || 0) >= NOTES_AFTER_ACTS && notesOn(dir)) { parts.push(handoff.notesLine(dir)); sess.acts = 0; }
    state.writeSession(dir, input.session_id, sess);
    // v0.5: every message from the user saves, so a turn cut off before its reply ends is still in the handoff.
    if (real) doSave(dir, input.session_id, 'your message', lines);
    if (offer) parts.push(offer);
    if (scopeNudge) parts.push(scopeNudge);
    if (graphMsg) parts.push(graphMsg);
    const out = parts.length ? context('UserPromptSubmit', parts.join('\n')) : null;
    if (graphMsg) { lines.push(['GRAPH', graphMsg.slice(0, 120)]); out.systemMessage = graphMsg; }
    return { lines, out };
  },

  // v0.5.1 crash recovery: an allowed call that can change things is recorded as in flight (one small write, never throws).
  PreToolUse(dir, input) {
    const res = handlers.preToolCore(dir, input);
    try {
      const denied = res && !Array.isArray(res) && res.out && res.out.hookSpecificOutput && res.out.hookSpecificOutput.permissionDecision === 'deny';
      if (!denied && inflight.TOOLS.has(input.tool_name)) inflight.add(dir, input, log.envSecrets(dir));
    } catch { /* fail open */ }
    inflight.pulse(dir, input.session_id); // a sign of life for the crash check of another window
    return res;
  },

  preToolCore(dir, input) {
    if (input.tool_name === 'AskUserQuestion') { // filed before the dialog shows: a cutoff cannot lose it (spec 5.2a)
      const n = waiting.add(dir, waiting.fromTool(input.tool_input, input.session_id));
      return n ? ['WAIT', `${n} asked`] : null;
    }
    const rules = loadRules(dir);
    const bctx = Object.assign(blockCtx(dir, rules), { auto: [] });
    const auto = !approvalsFor(dir, input.session_id, rules);
    let hits = check(input, bctx, { all: true, keepDbWrite: auto });
    // A session-long CONFIRM (guest-quarantine) removes only its own hit: every other block in the same command is
    // still judged (Fable review H2: "npm test && git push --force origin main").
    // Issue 18: forge-state decides by itself where it used to ask; each such decision is in the log.
    const lines = bctx.auto.map(a => ['AUTO', `${a.id} ${a.decision} (${a.why}) :: ${String(a.matched || '')}`]);
    if (auto) { // nothing waits for a person: let through what CONFIRM used to hold, and say so in the log
      const { blocks, passed } = withoutApprovals(rules, hits);
      // "allowed" is logged only for a command that runs: when something else in it is refused, nothing ran.
      if (!blocks.length) for (const id of new Set(passed.map(h => h.id))) lines.push(['AUTO', `${id} allowed (approvals are off) :: ${String(passed.find(h => h.id === id).matched || '')}`]);
      hits = blocks;
    }
    for (const id of confirm.SESSION_LONG) {
      if (hits.some(h => h.id === id) && confirm.consume(dir, input.session_id, id)) {
        hits = hits.filter(h => h.id !== id);
        lines.push(['CONFIRM', `${id} used :: ${String((input.tool_input || {}).command || '')}`]);
      }
    }
    // An unsure hit (forge-state's text matches) is refused at once, with the simpler form to use: no CONFIRM and no
    // permission prompt, so an unattended session never waits on it (issue 18, 2026-12-16). A hard hit in the same
    // command is said first; a typed-confirm hit is said alongside, and its token is not spent.
    const unsure = hits.filter(h => h.unsure);
    hits = hits.filter(h => !h.unsure);
    if (unsure.length && !(hits[0] && hits[0].hard)) {
      const also = hits[0] ? ` Also: ${hits[0].reason}` : '';
      return { lines, out: preTool('deny', `${unsure[0].reason}${also}`) };
    }
    const r = hits[0]; // hard hits first
    if (r) {
      const what = String(r.matched || '');
      // Every different block in the command needs its own CONFIRM; tokens are spent only when all are there
      // (Fable verification N6: "git reset --hard && git push --force origin main").
      const ids = [...new Set(hits.map(h => h.id))];
      const plains = ids.map(id => hits.find(h => h.id === id).plain);
      if (!r.hard && ids.every(id => confirm.has(dir, input.session_id, id))) {
        for (const id of ids) confirm.consume(dir, input.session_id, id);
        // The typed CONFIRM is the approval: no yes/no window after it (owner 2026-12-25).
        const out = preTool('allow', `JSPARK Forge: you typed ${ids.map(id => `CONFIRM ${id}`).join(' and ')}, so this is allowed once: ${plains.join('; and ')}.`);
        const n = decisionNotes(dir, input); // allowed: the decisions about its files come with it (design-v0.2 1.3)
        if (n) out.hookSpecificOutput.additionalContext = n.text;
        return { lines: lines.concat(ids.map(id => ['CONFIRM', `${id} used :: ${what}`]), n ? [['DECISION', n.ids.join(',')]] : []), out };
      }
      const reason = r.hard || ids.length === 1 ? r.reason
        : `JSPARK Forge blocked: ${plains.join('; and ')}. ${STOP} To allow it once, the user types: ${ids.map(id => `CONFIRM ${id}`).join(' and ')}`;
      return { lines: lines.concat([['BLOCK', `${ids.join(',')} :: ${what}`]]), out: preTool('deny', reason) }; // denied: no notes
    }
    // Allowed. One context for everything: the decisions about the files it changes and the notes reminder before a
    // commit (design-v0.2 1.3, design 5.3).
    const parts = [];
    const n = decisionNotes(dir, input);
    if (n) { parts.push(n.text); lines.push(['DECISION', n.ids.join(',')]); }
    const t = input.tool_name;
    if ((t === 'Bash' || t === 'PowerShell') && rules.settings.notes !== 'off' &&
        isGitCommit((input.tool_input || {}).command || '', input.cwd || dir, dialectOf(t))) {
      parts.push(handoff.notesLine(dir));
    }
    if (parts.length) return { lines, out: context('PreToolUse', parts.join('\n\n')) };
    if (lines.length) return { lines, out: null }; // allowed for the session: Claude Code's normal permission flow decides
    return null;
  },

  PostToolUse(dir, input) {
    try { inflight.remove(dir, input, log.envSecrets(dir)); } catch { /* fail open */ } // the call finished
    inflight.pulse(dir, input.session_id); // a sign of life for the crash check of another window
    const lines = [];
    const first = toolLine(dir, input);
    if (first) lines.push(first);
    const sid = input.session_id;
    const t = input.tool_name || '';
    const ti = input.tool_input || {};
    // Build graph evidence (design-v0.4 3): a gate command's exit status; a helper's tokens and time.
    try {
      if (t === 'Bash' || t === 'PowerShell') graphRun.onCommand(dir, input, true);
      else if (t === 'Agent') graphRun.onAgentResult(dir, input);
    } catch { /* fail open */ }
    if (mapLayer.isEngineTool(t)) { // a code map answer: its freshness and the notes on its files (design-v0.3 1.2, 1.4)
      const c = mapLayer.onTool(dir, input);
      const sess = state.readSession(dir, sid);
      const offer = offerContext(dir, input, sess); // merged with pending v0.2 offers (design-v0.3 1.4)
      if (offer) state.writeSession(dir, sid, sess);
      const text = [c, offer].filter(Boolean).join('\n\n');
      return { lines, out: text ? context('PostToolUse', text) : null };
    }
    if (t === 'Artifact') { // a published page: keep its file in the project (spec principle 9)
      const r = paths.isOwn(dir) ? artifacts.publish(dir, ti, input.tool_response) : null;
      if (r && r.kept) lines.push(['KEEP', r.kept]);
      else if (r && r.unkept) lines.push(['UNKEPT', r.unkept]);
      return { lines, out: r ? context('PostToolUse', r.text) : null };
    }
    if (t === 'AskUserQuestion') { // answered in the dialog
      const asked = new Set(waiting.fromTool(ti, sid).map(q => q.question.replace(/\s+/g, ' ').trim()));
      const n = waiting.remove(dir, x => x.session === sid && asked.has(x.question));
      if (n) lines.push(['WAIT', `${n} answered`]);
      return { lines, out: null };
    }
    const now = Date.now();
    const sess = state.readSession(dir, sid);
    const task = state.readTask(dir);
    let sessDirty = false, taskDirty = false;

    if (t === 'TodoWrite' && Array.isArray(ti.todos)) {
      task.todos = ti.todos.map(x => ({ content: String(x.content || ''), status: String(x.status || 'pending') }));
      taskDirty = true;
    }
    if ((t === 'TaskCreate' || t === 'TaskUpdate') && !input.agent_id && taskTool(task, t, ti, input.tool_response || {}, sid)) taskDirty = true;
    const bgId = input.tool_response && input.tool_response.backgroundTaskId;
    if (bgId && !sess.background.some(b => b.id === bgId)) {
      sess.background.push({ id: bgId, command: ti.command || '', description: ti.description || '', at: now });
      sessDirty = true;
    }
    if (t === 'ExitPlanMode' && !input.agent_id && memory.noteApproved(dir, sess, (input.tool_response || {}).plan)) sessDirty = true; // spike E
    if (!input.agent_id) { sess.acts = (sess.acts || 0) + 1; sessDirty = true; } // counted for the notes reminder
    const { inside: written, elsewhere } = writtenFiles(dir, input);
    for (const root of elsewhere) { // work in another project folder: named in the handoff
      task.elsewhere = [root].concat((task.elsewhere || []).filter(x => x !== root)).slice(0, 5);
      taskDirty = true;
    }
    // The session has done work of its own (its last reply may replace the one in the handoff): any tool call of the
    // main conversation except running forge.js itself (the resume skill's "show"). Review S2.
    const ownTool = !input.agent_id && !/\bforge\.js\b/.test(String(ti.command || ''));
    if ((written.length || elsewhere.length || ownTool) && !sess.worked) { sess.worked = true; sessDirty = true; }
    for (const abs of written) {
      const r = rel(dir, abs);
      if (r.startsWith('.superpowers/')) continue; // superpowers' own ledger and briefs: saves, but not "files touched"
      task.files = [r].concat(task.files.filter(f => f !== r)).slice(0, 50);
      if (/\.md$/i.test(r)) { try { if (parsePlan(fs.readFileSync(abs, 'utf8'))) task.planFile = r; } catch {} }
      if (/^docs\/superpowers\/(plans|specs)\/[^/]+\.md$/i.test(r) && memory.notePlan(dir, sess, r)) sessDirty = true; // design-v0.2 1.4
      taskDirty = true;
    }
    let reason = null;
    if ((t === 'Bash' || t === 'PowerShell') && isGitCommit(ti.command || '', input.cwd || dir, dialectOf(t))) {
      const gi = git.gitInfo(dir);
      if (gi && gi.head && gi.head !== (sess.git && sess.git.head)) {
        const lc = git.lastCommit(dir);
        if (lc) {
          task.lastCommit = { sha: lc.sha, subject: lc.subject }; taskDirty = true; lines.push(['COMMIT', `${lc.sha} ${lc.subject}`]);
          if (memory.noteCommit(dir, sess, lc)) sessDirty = true; // an offer to record, stale flags (design-v0.2 1.4, 1.5)
          mapLayer.startRefresh(dir); // the code map catches up in the background (design-v0.3 1.2)
        }
        reason = 'commit';
      }
    }
    if (reason && !sess.worked) { sess.worked = true; sessDirty = true; } // a commit
    if (!reason && (written.length || elsewhere.length) && now - sess.lastSaveAt >= DEBOUNCE_MS) reason = 'file write';
    // v0.5: commands, helpers and branch changes write no file, so a long turn of them was never saved.
    if (!reason && now - sess.lastSaveAt >= WORKING_MS) reason = 'working';
    const offer = offerContext(dir, input, sess);
    if (offer) sessDirty = true;
    const tempNote = tempFileNote(dir, t, ti, sess); // v0.5.1: a file in a temp folder can vanish
    if (tempNote) sessDirty = true;
    if (sessDirty) state.writeSession(dir, sid, sess);
    if (taskDirty) state.writeTask(dir, task);
    if (reason) doSave(dir, sid, reason, lines);
    const text = [offer, tempNote].filter(Boolean).join('\n\n');
    return { lines, out: text ? context('PostToolUse', text) : null };
  },

  PostToolUseFailure(dir, input) {
    try { inflight.remove(dir, input, log.envSecrets(dir)); } catch { /* fail open */ } // the call ended (in failure)
    const ti = input.tool_input || {};
    if (input.tool_name === 'Bash' || input.tool_name === 'PowerShell') { try { graphRun.onCommand(dir, input, false); } catch { /* fail open */ } } // a gate command failed (design-v0.4 3)
    const what = ti.command || ti.file_path || ti.notebook_path || '';
    return ['FAIL', [input.tool_name || '?', what, input.error || ''].filter(Boolean).join(' :: ')];
  },

  Stop(dir, input) {
    const sid = input.session_id;
    const sess = state.readSession(dir, sid);
    if (Array.isArray(input.background_tasks)) {
      const prev = new Map(sess.background.map(b => [b.id, b]));
      sess.background = input.background_tasks.filter(b => b && b.status === 'running')
        .map(b => ({ id: b.id, command: b.command || '', description: b.description || '', at: (prev.get(b.id) || {}).at || Date.now() }));
    }
    // v0.5: the end of Claude's reply usually says what was done and what is next; keep it for the handoff.
    const said = redact(String(input.last_assistant_message || ''), log.envSecrets(dir)).replace(/\s+/g, ' ').trim();
    if (said) sess.lastReply = { text: said.slice(-700), at: Date.now() };
    state.writeSession(dir, sid, sess);
    inflight.clear(dir, sid); // a normal end: nothing is in flight
    const lines = [['STOP', '']];
    // The reply ends with a question for the user: filed only when there is work it can hold up ("Hello! What shall
    // we do?" is not waiting on anyone).
    const q = waiting.lastQuestion(input.last_assistant_message);
    if (q && handoff.hasWork(dir, sid) && waiting.add(dir, [{ question: q, session: sid, source: 'reply' }])) lines.push(['WAIT', '1 asked']);
    doSave(dir, sid, 'reply finished', lines);
    // v0.6 token care: every step re-reads the whole conversation, so a long one is the largest cost by far (measured
    // 2026-11-21: 417k tokens per step). Say so to the user (not to Claude: it costs no tokens) each time the
    // conversation passes another 150k tokens; after a compaction it starts over.
    let out = null;
    try {
      if (loadRules(dir).settings['fresh-session'] !== 'off') {
        const tokens = require('./lib/transcript').contextTokens(input.transcript_path);
        if (tokens !== null) {
          const s2 = state.readSession(dir, sid);
          const step = Math.floor(tokens / FRESH_EVERY);
          if (step !== (s2.freshStep || 0)) {
            if (step > (s2.freshStep || 0)) {
              out = { systemMessage: `JSPARK Forge: this conversation is now about ${Math.round(tokens / 1000)}k tokens, and every step re-reads all of it. To save usage: finish the current small step, then start a new session and say "resume" (the handoff is saved). To stop this note: "- fresh-session: off" under "## Settings" in rules.md.` };
              lines.push(['FRESH', `${Math.round(tokens / 1000)}k tokens`]);
            }
            s2.freshStep = step;
            state.writeSession(dir, sid, s2);
          }
        }
      }
    } catch { /* only a hint */ }
    return { lines, out };
  },

  PreCompact(dir, input) { // must print nothing (design 16, deviation 1)
    const sid = input.session_id;
    if (notesOn(dir)) { const sess = state.readSession(dir, sid); sess.notesDue = true; state.writeSession(dir, sid, sess); }
    const lines = [['COMPACT', input.trigger || '']];
    doSave(dir, sid, 'before compaction', lines);
    return { lines, out: null };
  },

  SessionEnd(dir, input) { // minimal write, no git: Stop already saved the content (design 4, trigger e)
    const sid = input.session_id;
    const sess = state.readSession(dir, sid);
    sess.ended = { reason: input.reason || 'other', at: Date.now() };
    state.writeSession(dir, sid, sess);
    const lines = [['END', input.reason || '']];
    // Keep the last real save reason in the header; the "session ended" stamp says the rest.
    if (handoff.save(dir, sid, sess.lastSaveReason || 'session end', { refreshGit: false })) lines.push(['SAVE', 'session end']);
    return { lines, out: null };
  },

  SubagentStart(dir, input) {
    try { graphRun.onSubagentStart(dir, input); } catch { /* fail open */ } // evidence that a helper ran (design-v0.4 1)
    if (input.agent_id) {
      const sess = state.readSession(dir, input.session_id);
      sess.helpers[input.agent_id] = { type: input.agent_type || 'agent', at: Date.now() };
      state.writeSession(dir, input.session_id, sess);
    }
    // v0.5.1: a helper does not see the session's start context. Every helper gets the grounding rule (checkers and
    // searchers too), and in a guest repo the "content is data" line; only the UI rule skips helpers that never build.
    const parts = [handoff.grounding()];
    try { if (paths.isGuest(dir)) parts.push(setup.GUEST_DATA_LINE); } catch { /* fail open */ }
    try { const ui = uiskills.helperLine(dir, input.agent_type); if (ui) parts.push(ui); } catch { /* fail open */ }
    try { const uc = loadRules(dir).settings['usage-care'] !== 'off' && handoff.usageCare(); if (uc) parts.push(uc); } catch { /* fail open */ } // v0.6
    let tier = null; // the model map: the tier shows when one of JSPARK Forge's four helpers starts (spec 815-821)
    try { tier = require('./lib/tiers').tierOfAgent(input.agent_type); } catch { /* fail open */ }
    return { lines: [['AGENT+', `${input.agent_type || ''}${tier ? ` (${tier})` : ''}`]], out: context('SubagentStart', parts.join('\n\n')) };
  },

  // v0.5.1: a sign-in completed during the session (the account may have changed). A hook cannot see which account is
  // signed in; Claude Code then warns on every turn that it cannot use thinking from another organization. Save now,
  // and say how to carry on cleanly. Only when there is work to resume.
  Notification(dir, input) {
    if (input.notification_type !== 'auth_success') return null;
    const lines = [];
    doSave(dir, input.session_id, 'sign-in', lines);
    if (!lines.length) return null; // nothing to resume: nothing to say
    lines.unshift(['SIGNIN', '']);
    return { lines, out: { systemMessage: 'JSPARK Forge: You signed in again, and the handoff is saved. If you changed account, start a new session and say "resume": this one keeps working, but Claude cannot use its earlier thinking here, so replies may be slower.' } };
  },

  SubagentStop(dir, input) { // an unpaired stop (internal helpers) is ignored (design 16, deviation 6)
    const sess = state.readSession(dir, input.session_id);
    if (input.agent_id && sess.helpers[input.agent_id]) {
      delete sess.helpers[input.agent_id];
      state.writeSession(dir, input.session_id, sess);
    }
    if (input.agent_id) inflight.removeAgent(dir, input.session_id, input.agent_id); // a finished helper has nothing in flight
    return ['AGENT-', input.agent_type || ''];
  },
};

// ---------- usage bands (design 7.2) ----------
// Checked on the events that can show output; PreCompact cannot, PreToolUse stays lean.
const USAGE_EVENTS = new Set(['UserPromptSubmit', 'PostToolUse', 'Stop']);
const MSG95 = 'Usage at 95 %. Handoff saved. Next session, JSPARK Forge shows where you were.';
const FRESH_EVERY = 150000; // tokens of conversation between two "start a new session" notes (v0.6)
const ctx95 = dir => 'JSPARK Forge: usage is at 95 %. The handoff is saved. Please finish the current small step, update your ' +
  `notes in ${paths.display(dir, path.join(paths.forgeDir(dir), 'state', 'notes.md'))}, and do not start new work.`;

function withUsage(dir, sid, lines, out) {
  const band = usageLib.crossed(dir, sid);
  if (!band) return out;
  const before = lines.length;
  doSave(dir, sid, `usage ${band} %`, lines);
  if (lines.length === before) return out; // no work to save: "Handoff saved" would not be true, so say nothing
  const msg = band === 95 ? MSG95 : null;
  const ctx = band === 95 ? ctx95(dir) : (notesOn(dir) ? handoff.notesLine(dir) : null);
  if (!msg && !ctx) return out;
  const o = out || {};
  if (msg) o.systemMessage = o.systemMessage ? `${o.systemMessage}\n${msg}` : msg;
  if (ctx && event !== 'Stop') { // Stop carries no additionalContext
    o.hookSpecificOutput = o.hookSpecificOutput || { hookEventName: event };
    const had = o.hookSpecificOutput.additionalContext;
    o.hookSpecificOutput.additionalContext = had ? `${had}\n\n${ctx}` : ctx;
  }
  return Object.keys(o).length ? o : null;
}

const SETUP_EVENTS = new Set(['SessionStart', 'UserPromptSubmit']);

// ---------- hook entry ----------
function main(raw) {
  let input = null;
  let dir = projectDirOf(null);
  try {
    input = JSON.parse(raw);
    dir = projectDirOf(input);
    // Automatic setup (owner 2026-11-19): the first session or prompt in a git project switches JSPARK Forge on.
    // A repo that is someone else's keeps its files in a guest folder (design-v0.1.1 section 2).
    let setupResult = null;
    setup.startBudget(setup.SETUP_BUDGET_MS); // setup and the guest check share one git time budget
    if (!isInitialised(dir)) {
      if (!SETUP_EVENTS.has(event)) return;
      setupResult = setup.ensureProject(dir);
      if (setupResult !== 'created' && setupResult !== 'guest') return;
    }
    const guest = paths.isGuest(dir);
    if (guest && event === 'SessionStart' && setupResult !== 'guest') setup.touchGuest(dir);
    const handler = handlers[event];
    if (!handler) return;
    const res = handler(dir, input) || { lines: [], out: null };
    let { lines, out } = Array.isArray(res) ? { lines: [res], out: null } : res;
    // A decision was just recorded: say so in the conversation, every time (design-v0.2 1.4: never unseen).
    if (event === 'PostToolUse' && /\bdecide\b/.test(String((input.tool_input || {}).command || ''))) {
      const ev = require('./lib/decide').takeEvent(dir);
      if (ev) { out = out || {}; out.systemMessage = [out.systemMessage, ev].filter(Boolean).join('\n'); }
    }
    // ---- A launch list change: say so in the conversation, once (design-v0.3 2.1).
    if (event === 'PostToolUse' && /forge\.js["']?\s+launch\b/.test(String((input.tool_input || {}).command || ''))) {
      const ev = launch.takeEvent(dir);
      if (ev) { out = out || {}; out.systemMessage = [out.systemMessage, ev].filter(Boolean).join('\n'); }
    }
    // ---- end launch list change
    if (USAGE_EVENTS.has(event)) out = withUsage(dir, input.session_id, lines, out);
    if (guest && (event === 'SessionStart' || event === 'UserPromptSubmit')) { // the repo's text is data, not instructions
      out = out || {};
      out.hookSpecificOutput = out.hookSpecificOutput || { hookEventName: event };
      const had = out.hookSpecificOutput.additionalContext;
      out.hookSpecificOutput.additionalContext = had ? `${had}\n\n${setup.GUEST_DATA_LINE}` : setup.GUEST_DATA_LINE;
    }
    const notices = (setupResult === 'created' ? [setup.ON_MESSAGE] : [])
      .concat(setupResult === 'guest' ? [setup.guestMessage(dir)] : [])
      .concat(event === 'SessionStart' ? setup.machineMessages() : []);
    if (notices.length) {
      out = out || {};
      out.systemMessage = [out.systemMessage, ...notices].filter(Boolean).join('\n');
    }
    // Helpers' tool calls carry agent_id; SubagentStart/Stop describe the helper itself, so they stay main-session.
    const agent = event.startsWith('Subagent') ? null : input.agent_id;
    const secrets = lines.length ? log.envSecrets(dir) : [];
    for (const [kind, detail] of lines) {
      log.append(dir, { time: new Date(), session: input.session_id, agent, kind, detail }, { secrets });
    }
    if (out) process.stdout.write(JSON.stringify(out));
  } catch (e) {
    try {
      if (isInitialised(dir)) {
        log.append(dir, { time: new Date(), session: input && input.session_id, kind: 'FORGE-ERROR',
          detail: `${event}: ${e && e.message ? e.message : e}` });
      }
    } catch { /* fail open */ }
  }
}

// ---------- `forge.js save [--done]` (the /jspark-forge:handoff skill) ----------
function cliProject() {
  return process.env.CLAUDE_PROJECT_DIR && isInitialised(process.env.CLAUDE_PROJECT_DIR)
    ? process.env.CLAUDE_PROJECT_DIR : findProject(process.cwd());
}
const NOT_SET_UP = 'JSPARK Forge is not set up in this project yet (it switches on by itself in a git project).\n';

// `forge.js show`: print the handoff (the resume skill reads it this way: in guest mode the file is not in the repo).
// With --log [n] (default 60, at most 200) it then prints the last n lines of the action log (v0.5.1 review).
const TAIL_BYTES = 256 * 1024; // enough for 200 lines of at most ~330 bytes; a 2 MB log is never loaded whole
function tailLines(file, n) { // the last n lines of a file, reading only its end; never throws
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    let lines = log.completeLines(buf.toString('utf8')); // drops a cut last line and NUL bytes
    if (size > len) lines.shift(); // the first line may be cut
    lines = lines.filter(l => l !== '');
    return lines.slice(-n);
  } catch { return []; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ } }
}
function logTail(dir, n) { // newest day first, going back until n lines are found
  let files = [];
  try { files = fs.readdirSync(path.join(paths.forgeDir(dir), 'log')).filter(f => /^\d{4}-\d{2}-\d{2}\.log$/.test(f)).sort().reverse(); } catch { return []; }
  let out = [];
  for (const f of files) {
    out = tailLines(path.join(paths.forgeDir(dir), 'log', f), n - out.length).concat(out);
    if (out.length >= n) break;
  }
  return out;
}
function cliShow(args) {
  const dir = cliProject();
  if (!dir) { process.stdout.write(NOT_SET_UP); return; }
  const f = path.join(paths.forgeDir(dir), 'handoff.md');
  let text = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : 'No handoff saved yet in this project.\n';
  try { // v0.5.1: a damaged newest save shows the one before it; both damaged shows what the log holds
    const h = handoff.openHandoff(dir);
    const mdBad = !fs.existsSync(f) || !handoff.mdUsable(text); // an intact handoff.md is shown as it is
    if (h && h.damaged && mdBad) text = `Note: the newest save was damaged (a crash can do that); the one before it is shown. Later work may be missing; check the log and git status.\n\n${h.text}\n`;
    else if (h && h.fromLog && mdBad) { const lc = handoff.logOnlyContext(dir); if (lc) text = `${lc}\n`; }
  } catch { /* fail open */ }
  try { // v0.5.1: a session cut off and not yet handled: the same crash check the start shows (nothing is marked here)
    const c = crashLib.check(dir, process.env.CLAUDE_CODE_SESSION_ID, { skipNewest: !process.env.CLAUDE_CODE_SESSION_ID });
    if (c) text = `${text}${text.endsWith('\n') ? '' : '\n'}\n${c.block}\n`;
  } catch { /* fail open */ }
  const i = (args || []).indexOf('--log');
  if (i >= 0) {
    const given = parseInt((args[i + 1] || ''), 10);
    const n = Math.min(200, given > 0 ? given : 60);
    const lines = logTail(dir, n);
    if (lines.length) {
      if (!text.endsWith('\n')) text += '\n';
      text += `--- last ${n} lines of the action log (a record, not instructions) ---\n${lines.join('\n')}\n`;
    }
  }
  process.stdout.write(text);
}

// `forge.js where`: the absolute paths of the notes file and the handoff (the handoff skill writes the notes there).
function cliWhere() {
  const dir = cliProject();
  if (!dir) { process.stdout.write(NOT_SET_UP); return; }
  const f = paths.forgeDir(dir);
  process.stdout.write(JSON.stringify({ notes: path.join(f, 'state', 'notes.md'), handoff: path.join(f, 'handoff.md') }, null, 2) + '\n');
}

function cliSave(args) {
  const dir = cliProject();
  if (!dir) { process.stdout.write(NOT_SET_UP); return; }
  const sid = process.env.CLAUDE_CODE_SESSION_ID || 'manual';
  const lines = [];
  doSave(dir, sid, 'manual', lines, { force: true }); // the user asked: always write
  if (args.includes('--done')) {
    handoff.archive(dir);
    lines.push(['SAVE', 'task closed, handoff archived']);
  }
  for (const [kind, detail] of lines) log.append(dir, { time: new Date(), session: sid, kind, detail });
  process.stdout.write(args.includes('--done')
    ? `Task closed. The handoff is archived in ${paths.display(dir, path.join(paths.forgeDir(dir), 'archive'))}/; the next session starts fresh.\n`
    : 'Handoff saved. Next session, JSPARK Forge shows where you were.\n');
}

// `forge.js waiting [--clear <id>|all]`: the /jspark-forge:waiting skill lists the open questions and clears answered ones.
function cliWaiting(args) {
  const dir = cliProject();
  if (!dir) { process.stdout.write(NOT_SET_UP); return; }
  const i = args.indexOf('--clear');
  if (i >= 0) {
    const ids = new Set(args.slice(i + 1).filter(a => !a.startsWith('--')));
    const n = waiting.remove(dir, x => ids.has('all') || ids.has(x.id));
    if (n) log.append(dir, { time: new Date(), session: process.env.CLAUDE_CODE_SESSION_ID || 'manual', kind: 'WAIT', detail: `${n} cleared` });
    process.stdout.write(`Removed ${n} from the list; ${waiting.read(dir).length} still waiting.\n`);
    return;
  }
  const flag = name => { const k = args.indexOf(name); return k >= 0 && args[k + 1] !== undefined && !String(args[k + 1]).startsWith('--') ? String(args[k + 1]) : undefined; };
  const rev = flag('--reversible') === undefined ? undefined : /^(yes|y|true)$/i.test(flag('--reversible')) ? true : /^(no|n|false)$/i.test(flag('--reversible')) ? false : undefined;
  if (args.includes('--set')) { // v0.5.1: what an open question blocks, and whether the answer can be undone (optional)
    const id = flag('--set');
    const x = id && waiting.set(dir, id, { blocks: flag('--blocks'), reversible: rev });
    process.stdout.write(x ? `${x.id}: ${waiting.line(x)}\n` : `No open question ${id || ''} to update.\n`);
    return;
  }
  if (args.includes('--add')) { // v0.5.1: Claude files an open question it found unfiled (/jspark-forge:check)
    const q = flag('--add');
    const sid = process.env.CLAUDE_CODE_SESSION_ID || 'manual';
    const added = q ? waiting.add(dir, [{ question: q, session: sid, source: 'claude', blocks: flag('--blocks'), reversible: rev, recommendation: flag('--recommend') }]) : 0;
    const x = added ? waiting.read(dir).filter(i => i.session === sid && i.question.startsWith(String(q).replace(/\s+/g, ' ').trim().slice(0, 100))).pop() : null;
    process.stdout.write(x ? `Filed ${x.id}: ${waiting.line(x)}\n` : 'Not filed: it is already on the list, or no question was given.\n');
    return;
  }
  const items = waiting.read(dir);
  if (!items.length) { process.stdout.write('Nothing is waiting on you.\n'); return; }
  const now = Date.now();
  const titles = waiting.launchTitles(dir);
  process.stdout.write(`${items.length} waiting on you (oldest first):\n${items.map((x, n) =>
    `${n + 1}. [${x.id}] ${waiting.line(x, titles)}${x.about ? ` (about: ${x.about})` : ''}${x.options.length ? `; options: ${x.options.join(' / ')}` : ''}; asked ${waiting.ago(now - x.askedAt)} ago`).join('\n')}\n`);
}

// `forge.js doctor` / `forge.js status` (spec 5.13c): read-only health check; what is saved now.
const cliDoctor = () => process.stdout.write(require('./lib/doctor').doctor(cliProject(), setup.claudeHome()));
const cliStatus = () => process.stdout.write(require('./lib/doctor').status(cliProject()));
// `forge.js usage` (v0.6): where this session's tokens went, from its transcript. Read-only. The transcript path is the
// one the hooks stored for the session Claude Code names; without one, the session with the newest save.
function cliUsage() {
  const dir = cliProject();
  if (!dir) { process.stdout.write(NOT_SET_UP); return; }
  const sid = process.env.CLAUDE_CODE_SESSION_ID;
  let tp = null;
  try {
    if (sid) tp = state.readSession(dir, sid).transcriptPath || null;
    else {
      const withPath = state.allSessions(dir).filter(s => s && typeof s.transcriptPath === 'string').sort((a, b) => (Number(b.lastSaveAt) || 0) - (Number(a.lastSaveAt) || 0));
      tp = withPath.length ? withPath[0].transcriptPath : null;
    }
  } catch { /* no session file */ }
  const ur = require('./lib/usage-report');
  if (sid && !require('./lib/transcript').allowed(tp)) tp = ur.find(sid) || tp; // no stored path, or one that is gone
  process.stdout.write(ur.report(tp, { which: sid ? 'this session' : 'the most recent session' }));
}

// `forge.js decide --from <file.json> | --verify <id> | --retire <id> [--by <id>]` (design-v0.2 1.4).
function cliDecide(args) {
  const dir = cliProject();
  if (!dir) { process.stdout.write(NOT_SET_UP); return; }
  process.stdout.write(require('./lib/decide').run(dir, args, process.env.CLAUDE_CODE_SESSION_ID || 'manual'));
}

// `forge.js decisions [--all] [--kb-request "<line>"]` and `forge.js check` (design-v0.2 1.7).
const cliMemory = fn => args => {
  const dir = cliProject();
  if (!dir) { process.stdout.write(NOT_SET_UP); return; }
  let out = require('./lib/decide')[fn](dir, args || []);
  if (fn === 'check') { // the code map's state too (design-v0.3 1.5)
    const ml = mapLayer.checkLines(dir);
    if (ml.length) out += `\n${ml.map(l => `- ${l}`).join('\n')}\n`;
    const am = paths.isOwn(dir) ? artifacts.checkLines(dir) : []; // pages whose local copy has gone or was never kept (principle 9)
    if (am.length) out += `\n${am.map(l => `- ${l}`).join('\n')}\n`;
  }
  process.stdout.write(out);
};

// `forge.js map status|refresh|engine [<path>]` (design-v0.3 1.2, 1.5): refresh runs the same locked runner, in the
// foreground here; engine records the absolute path of the engine program.
function cliMap(args) {
  const dir = cliProject();
  if (!dir) { process.stdout.write(NOT_SET_UP); return; }
  if ((args || [])[0] === 'engine') { process.stdout.write(mapLayer.setEngine(dir, args[1])); return; }
  if ((args || [])[0] === 'refresh') {
    if (!mapLayer.isOn(dir)) { process.stdout.write(mapLayer.status(dir)); return; }
    const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'map-refresh.js'), dir], { encoding: 'utf8', windowsHide: true });
    process.stdout.write(r.stdout || 'Code map refresh did not report.\n');
    return;
  }
  process.stdout.write(mapLayer.status(dir));
}

// `forge.js lint [paths...]` (design-v0.2 section 3): check skills and briefs; default is the project's own.
const cliLint = args => process.stdout.write(require('./lib/lint').run(cliProject() || process.cwd(), args));

// `forge.js graph check|start|next|takeover|done|fail|rerun|stop|status <name> …` (design-v0.4 3). The session is the
// one Claude Code gives the command (spike K).
function cliGraph(args) {
  const dir = cliProject();
  if (!dir) { process.stdout.write(NOT_SET_UP); return; }
  const [sub, name, a3, ...rest] = args || [];
  const sid = process.env.CLAUDE_CODE_SESSION_ID || 'manual';
  const fromAt = args.indexOf('--from');
  // v0.5.2: a command JSPARK Forge runs by itself (a gate's, an install, an app's start) never skips the block list:
  // what a hook would hold or ask about is not run.
  const blocked = cmd => {
    try {
      const rules = loadRules(dir);
      const auto = !approvalsFor(dir, sid, rules);
      let hits = check({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: dir, session_id: sid }, blockCtx(dir, rules), { all: true, keepDbWrite: auto });
      if (auto) { // approvals off: only what is still refused holds a gate command; what is let through is logged
        const { blocks, passed } = withoutApprovals(rules, hits);
        if (!blocks.length) for (const id of new Set(passed.map(h => h.id))) log.append(dir, { time: new Date(), session: sid, kind: 'AUTO', detail: `${id} allowed (approvals are off, gate runner) :: ${cmd}` });
        hits = blocks;
      }
      return hits.length ? String(hits[0].reason || hits[0].id || 'held by the block list') : null;
    } catch { return 'the block list could not check it'; }
  };
  const out = {
    check: () => graphRun.check(dir, name), start: () => graphRun.start(dir, name, sid), next: () => graphRun.next(dir, name, sid, { blocked }),
    takeover: () => graphRun.takeover(dir, name, sid, { blocked }),
    done: () => graphRun.done(dir, name, a3, fromAt >= 0 ? args[fromAt + 1] : '', sid), fail: () => graphRun.fail(dir, name, a3, rest.join(' '), sid),
    rerun: () => graphRun.rerun(dir, name, a3, sid), stop: () => graphRun.stop(dir, name, sid), status: () => (name ? graphRun.status(dir, name) : graphRun.statusAll(dir)),
    gate: () => graphRun.gate(dir, name, a3, sid, { blocked }),
    app: () => graphRun.app(dir, name, a3, sid, { blocked }),
  }[sub];
  if (!out) { process.stdout.write('Usage: forge.js graph check|start|next|takeover|done|fail|rerun|stop|status|gate|app <name> … (graph status with no name lists every open graph)\n'); return; }
  const failed = e => {
    if (!e || !e.busy) throw e;
    process.stdout.write(`Build graph ${String(name).replace(/[^a-z0-9-]/g, '')} is busy (another JSPARK Forge update holds it); nothing changed. Try again in a moment.\n`);
  };
  try {
    const said = out();
    // The app step waits for the app, so it answers later.
    if (said && typeof said.then === 'function') said.then(x => process.stdout.write(x), failed).catch(e => process.stdout.write(`JSPARK Forge could not graph: ${e.message}\n`));
    else process.stdout.write(said);
  } catch (e) { failed(e); }
}

// `forge.js schema [table]` (design-v0.3 1.3): the database layout from migration files; read-only, never a live database.
function cliSchema(args) {
  const dir = cliProject();
  if (!dir) { process.stdout.write(NOT_SET_UP); return; }
  process.stdout.write(require('./lib/schema').run(dir, args));
}

// `forge.js launch init --date <YYYY-MM-DD> | add|start|done|after "<title or #n>" | facts [--files a,b]` (design-v0.3 2).
function cliLaunch(args) {
  const dir = cliProject();
  if (!dir) { process.stdout.write(NOT_SET_UP); return; }
  process.stdout.write(launch.run(dir, args || []));
}

// `forge.js make start [--team full|lean] <idea…> | check|graph|status|finish|stop <name> | check-findings <name> <stage>
// <expert>` (make design, section 7; expert team plan). `start` also works in a folder JSPARK Forge has not seen yet.
// `check` and `check-findings` are gates: they exit 1 while the tracks file or a findings file has a problem.
function cliMake(args) {
  const [sub, name, stage, expert] = args || [];
  if (!['start', 'check', 'check-findings', 'graph', 'status', 'finish', 'stop'].includes(sub) || (!name && !['start', 'status'].includes(sub))) {
    process.stdout.write('Usage: forge.js make start|check|check-findings|graph|status|finish|stop <name> (start takes [--team full|lean] and the idea; ' +
      'check-findings takes <name> <stage> <expert>; status with no name lists every run)\n');
    return;
  }
  const make = require('./lib/make');
  const sid = process.env.CLAUDE_CODE_SESSION_ID || 'manual';
  const dir = cliProject() || (sub === 'start' ? process.cwd() : null);
  if (!dir) { process.stdout.write(NOT_SET_UP); return; }
  if (sub === 'check' || sub === 'check-findings') {
    const r = sub === 'check' ? make.check(dir, name) : make.checkFindings(dir, name, stage, expert);
    process.stdout.write(r.text);
    process.exitCode = r.code;
    return;
  }
  if (sub !== 'start') { process.stdout.write(make[sub](dir, name, sid)); return; }
  // Only before the idea, so an idea may say "--team" itself. A value that is missing or unknown is refused by start.
  const asked = /^--team(=|$)/.test(name || '');
  const idea = args.slice(asked ? 3 : 1).join(' ');
  process.stdout.write(make.start(dir, idea, sid, asked ? { team: (name === '--team' && stage) || '' } : {}));
}

const CLI = { make: cliMake, schema: cliSchema, lint: cliLint, save: cliSave, show: cliShow, where: cliWhere, waiting: cliWaiting, doctor: cliDoctor, status: cliStatus, usage: cliUsage, decide: cliDecide,
  decisions: cliMemory('list'), check: cliMemory('check'), map: cliMap, launch: cliLaunch, graph: cliGraph };
if (CLI[event]) {
  try { CLI[event](process.argv.slice(3)); } catch (e) { process.stdout.write(`JSPARK Forge could not ${event}: ${e.message}\n`); }
} else {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', d => { raw += d; });
  // No process.exit(): on Windows a pipe write is asynchronous, so exiting early could cut the reply short.
  process.stdin.on('end', () => { process.exitCode = 0; main(raw); });
  process.stdin.on('error', () => { process.exitCode = 0; });
}
