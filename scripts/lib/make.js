'use strict';
// The `make` command (design 2026-12-25, sections 1, 7, 8 and settled points 1, 5, 7, 8, 9): it owns the run branch,
// the make record (state/make-<name>.json) and the summary. The two graphs are run by graph-run.js; the graph texts
// and briefs come from make-plan.js. Every function returns the text to print. Git is run without a shell.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const paths = require('./paths');
const fsx = require('./fsx');
const G = require('./graph');
const graphRun = require('./graph-run');
const plan = require('./make-plan');
const team = require('./team');
const makeTeam = require('./make-team');
const worktree = require('./worktree');
const app = require('./app-step');
const board = require('./board');
const setup = require('./setup');

const FORGE_JS = path.join(__dirname, '..', 'forge.js').replace(/\\/g, '/');
const OPEN = new Set(['planning', 'building']);
const MAX_LISTED = 20;
const MAX_TITLE = 60;

const cmd = (rest, forgeJs = FORGE_JS) => `node "${forgeJs}" ${rest}`;
const slashed = p => p.replace(/\\/g, '/');
const stateDir = dir => path.join(paths.forgeDir(dir), 'state');
const recordFile = (dir, name) => path.join(stateDir(dir), `make-${name}.json`);
const forgeFile = (dir, ...p) => path.join(paths.repoForgeDir(dir), ...p);
const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const graphState = (dir, n) => (n ? readJson(path.join(stateDir(dir), `graph-${n}.json`)) : null);
const oneLine = v => String(v).replace(/\s+/g, ' ').trim();
const save = (dir, rec) => fsx.writeAtomic(recordFile(dir, rec.name), `${JSON.stringify(rec, null, 1)}\n`);
const load = (dir, name) => (graphRun.NAME.test(String(name || '')) ? readJson(recordFile(dir, name)) : null);
const noRun = name => `No make run "${oneLine(name || '').slice(0, 40)}" in this project. See them: ${cmd('make status')}\n`;

function runs(dir) {
  let files = [];
  try { files = fs.readdirSync(stateDir(dir)); } catch { /* none yet */ }
  return files.filter(f => /^make-.+\.json$/.test(f)).map(f => readJson(path.join(stateDir(dir), f)))
    .filter(r => r && r.name).sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
}

function git(dir, ...args) {
  const r = spawnSync('git', ['--no-optional-locks', '-c', 'core.quotePath=false', ...args],
    { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
  return { ok: r.status === 0, out: String(r.stdout || '').replace(/\s+$/, ''),
    err: oneLine(r.stderr || r.stdout || (r.error && r.error.message) || 'git gave no message').slice(0, 300) };
}

// The board in the default browser, once, best effort. Never from a test run.
function openInBrowser(file) {
  if (process.env.JSPARK_FORGE_NO_BROWSER === '1' || process.env.NODE_TEST_CONTEXT) return;
  const argv = process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', file]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', file];
  const child = spawn(argv[0], argv.slice(1), { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

// ---------- start ----------
function takenNames(dir) {
  let graphs = [];
  try { graphs = fs.readdirSync(forgeFile(dir, 'graphs')).map(f => f.replace(/\.md$/, '')); } catch { /* none */ }
  const branches = paths.gitDirOf(dir) ? git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/make/').out : '';
  return [...runs(dir).map(r => r.name), ...graphs, ...graphs.map(g => g.replace(/-(plan|build)$/, '')),
    ...branches.split('\n').map(b => b.replace(/^make\//, ''))];
}

// The changed and new files of the person. JSPARK Forge's own folder is not their work.
function uncommitted(dir) {
  const r = git(dir, '--no-optional-locks', 'status', '--porcelain', '--untracked-files=all');
  if (!r.ok) return { error: r.err };
  return { files: r.out.split('\n').filter(Boolean).map(l => l.slice(3).replace(/^"|"$/g, ''))
    .filter(f => !/(^|\/)\.jspark-forge\//.test(f)) };
}

const REVIEWED = 'This repository is set up as one you are reviewing, so make is off. If it is yours, run /jspark-forge:init --mine and start again.\n';

// A folder that is not in git gets a repository and a first commit of everything its ignore file allows.
function makeRepo(dir) {
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['commit', '-q', '--allow-empty', '-m', 'First commit']]) {
    const r = git(dir, ...args);
    if (!r.ok) return `git ${args[0]} failed: ${r.err}\nPut that right (git needs your name and email to commit), then start again.\n`;
  }
  return '';
}

function start(dir, idea, sid, { open = openInBrowser, forgeJs = FORGE_JS, team: mode = 'full' } = {}) {
  if (!team.MODES.includes(mode)) return 'The team is full or lean. Example: make start --team lean <idea>\n';
  const said = String(idea || '').trim();
  if (!said) return `Say what to make: ${cmd('make start <idea>', forgeJs)}\n`;
  const inGit = !!paths.gitDirOf(dir);
  if (inGit && !paths.isActive(dir)) setup.ensureProject(dir); // as a session start would
  if (paths.isGuest(dir)) return REVIEWED;
  const name = plan.slug(said, takenNames(dir));
  const planGraph = `${name}-plan`;
  // The longest command a graph of this run has; the graph files say {forge}, which is written out when they run.
  if (!G.isSimple(cmd(`make check-findings ${name} code performance`, forgeJs))) {
    return 'Make cannot start: the JSPARK Forge plugin folder path is too long for a check command, or holds a character one cannot have.\n' +
      'Install the plugin in a shorter, plain path, then start again.\n';
  }
  let madeRepo = false;
  if (!inGit) {
    const at = path.resolve(dir);
    if (at === path.resolve(os.homedir()) || path.dirname(at) === at) {
      return 'This is your home folder or the top of a drive, so make does not turn it into a project. Start it in a folder of its own.\n';
    }
    const failed = makeRepo(dir);
    if (failed) return failed;
    madeRepo = true;
    setup.ensureProject(dir);
  }
  if (!paths.isOwn(dir)) return 'JSPARK Forge could not set this folder up as your own project, so make did not start. Run /jspark-forge:doctor.\n';

  const busy = runs(dir).find(r => !r.closed && OPEN.has(r.state));
  if (busy) {
    return `Make run ${busy.name} is still open (one at a time). See it: ${cmd(`make status ${busy.name}`, forgeJs)}; ` +
      `end it: ${cmd(`make stop ${busy.name}`, forgeJs)}\n`;
  }
  for (const r of runs(dir)) { // an earlier run's app holds its port, so this run's app could not start
    const a = appOf(dir, r);
    if (live(a)) {
      return `The app of make run ${r.name} is still running at ${a.url} (process ${a.pid}), so make did not start. ` +
        `Stop it first: ${cmd(`make stop ${r.name}`, forgeJs)}\n`;
    }
  }
  const changes = uncommitted(dir);
  if (changes.error) return `git status failed: ${changes.error}\nPut that right, then start again.\n`;
  if (changes.files.length) {
    const more = changes.files.length - MAX_LISTED;
    return `There are uncommitted changes, so make did not start:\n${changes.files.slice(0, MAX_LISTED).map(f => `- ${f}`).join('\n')}\n` +
      `${more > 0 ? `and ${more} more\n` : ''}Commit them, then start again.\n`;
  }
  const startBranch = worktree.runBranchOf(dir);
  if (!startBranch) return 'No branch is checked out (a detached HEAD). Check out the branch the work should go to, then start again.\n';
  if (!git(dir, 'rev-parse', '--verify', '--quiet', 'HEAD').ok) { // a repository with no commit yet
    const first = git(dir, 'commit', '-q', '--allow-empty', '-m', 'First commit');
    if (!first.ok) return `git could not make the first commit: ${first.err}\nPut that right, then start again.\n`;
  }
  const runBranch = `make/${name}`;
  const branched = git(dir, 'checkout', '-q', '-b', runBranch);
  if (!branched.ok) return `git could not create branch ${runBranch}: ${branched.err}\nPut that right, then start again.\n`;

  fsx.writeAtomic(forgeFile(dir, 'make', name, 'idea.md'), `${said}\n`);
  for (const [file, text] of Object.entries(plan.briefs(name, said, { mode }))) fsx.writeAtomic(forgeFile(dir, 'briefs', file), text);
  fsx.writeAtomic(forgeFile(dir, 'graphs', `${planGraph}.md`), plan.planGraph(name, `{forge} make check ${name}`, { mode }));
  const who = team.resolve(null, mode);
  save(dir, { name, idea: said, runBranch, startBranch, planGraph, buildGraph: null, state: 'planning', startedAt: Date.now(),
    endedAt: null, app: null, shots: [], assumptions: [], openFindings: [], verdict: '', closed: false,
    team: who, findings: null });
  const begun = startGraph(dir, planGraph, sid, forgeJs);
  const file = board.write(dir);
  if (file) { try { open(file); } catch { /* the path is printed */ } }
  return `Make run ${name} started on branch ${runBranch} (from ${startBranch}). The idea is saved in .jspark-forge/make/${name}/idea.md.\n` +
    `${madeRepo ? 'Made a git repository and a first commit here.\n' : ''}` +
    `Team: ${mode === 'lean' ? 'lean (the reviewer and security only)' : `full (${who.stages.plan.length} experts read the plan before anything is built)`}.\n${begun.text}` +
    `${file ? `Board: ${slashed(file)}\n` : ''}${begun.next}`;
}

// Starts a graph; the line that says what comes next is given apart, so it can be printed last.
function startGraph(dir, n, sid, forgeJs = FORGE_JS) {
  const text = graphRun.start(dir, n, sid);
  const s = graphState(dir, n);
  if (s && !s.stopped && !s.finished) return { text: text.replace(/^Next: .*\n/m, ''), next: `Next: ${cmd(`graph next ${n}`, forgeJs)}\n` };
  const when = /TRUST GRAPH/.test(text) ? 'After TRUST GRAPH' : 'To go on';
  return { text, next: `${when}: ${cmd(`graph start ${n}`, forgeJs)}, then graph next ${n}\n` };
}

// ---------- check ----------
function readTracks(dir, name) {
  const shown = `.jspark-forge/make/${name}/tracks.json`;
  const text = readText(forgeFile(dir, 'make', name, 'tracks.json'));
  if (text === null) return { problems: [`${shown} is missing: write it there.`] };
  let tracks;
  try { tracks = JSON.parse(text); } catch (e) { return { problems: [`${shown} is not valid JSON (${oneLine(e.message)}): correct it.`] }; }
  const briefExists = id => fs.existsSync(forgeFile(dir, 'briefs', `${name}-${id}.md`));
  return { tracks, problems: plan.checkTracks(tracks, { briefExists }) };
}

function check(dir, name) {
  if (!graphRun.NAME.test(String(name || ''))) return { text: noRun(name), code: 1 };
  const { tracks, problems } = readTracks(dir, name);
  if (problems.length) return { text: `${problems.join('\n')}\n`, code: 1 };
  return { text: `The tracks file is valid: ${tracks.tracks.length} track${tracks.tracks.length === 1 ? '' : 's'}.\n`, code: 0 };
}

// The check step after an expert: is its findings file in order, by the team on record.
function checkFindings(dir, name, stage, expert) {
  const rec = load(dir, name);
  if (!rec) return { text: noRun(name), code: 1 };
  // Until make graph only the mode says who is on the run; from then on the record does, whatever tracks.json says now.
  const who = rec.buildGraph ? rec.team : team.resolve(null, modeOf(rec));
  return makeTeam.checkFindings(dir, name, stage, expert, { mode: modeOf(rec), team: who });
}

// ---------- graph ----------
// A record from before the team counts as the whole team.
const modeOf = rec => (rec.team && rec.team.mode) || 'full';
const members = (who, stages) => [...new Set(stages.flatMap(s => who.stages[s] || []))];

// Who works on the code and on what was built, and who of them does not, with the reason.
function teamLines(who) {
  const off = [...new Set(who.off.filter(o => o.stage !== 'plan').map(o => `${o.expert} (${oneLine(o.why)})`))];
  return `Team: ${members(who, ['code', 'live']).join(', ')}.\n${off.length ? `Not on this run: ${off.join('; ')}.\n` : ''}`;
}

const wasStopped = rec => `Make run ${rec.name} was stopped, so nothing changed. Start a new one: ${cmd('make start <idea>')}\n`;

function graph(dir, name, sid) {
  const rec = load(dir, name);
  if (!rec) return noRun(name);
  if (rec.closed || rec.state === 'stopped') return wasStopped(rec);
  const planName = rec.planGraph;
  const build = `${name}-build`;
  const running = graphState(dir, build);
  if (running && !running.stopped) {
    return running.finished ? `Build graph ${build} is already finished. Next: ${cmd(`make finish ${name}`)}\n`
      : `Build graph ${build} is already running. Next: ${cmd(`graph next ${build}`)}\n`;
  }
  const planned = graphState(dir, planName);
  if (!planned || !planned.finished) {
    return `The plan graph ${planName} is not finished, so nothing changed. Run ${cmd(`graph next ${planName}`)} until it says finished, then try again.\n`;
  }
  if (worktree.runBranchOf(dir) !== rec.runBranch) {
    return `The work of this run is on branch ${rec.runBranch}, which is not checked out, so nothing changed. Check out ${rec.runBranch}, then run make graph again.\n`;
  }
  const { tracks, problems } = readTracks(dir, name);
  const missing = ['spec.md', 'plan.md'].filter(f => !fs.existsSync(forgeFile(dir, 'make', name, f)))
    .map(f => `.jspark-forge/make/${name}/${f} is missing: the planner writes it.`);
  if (problems.length || missing.length) return `The plan cannot be built yet, so nothing changed:\n${problems.concat(missing).join('\n')}\n`;

  // The plan brief and those of the plan stage are already there, written at the start; they are committed with these.
  const mode = modeOf(rec);
  const briefs = Object.entries(plan.briefs(name, rec.idea, { tracks, mode }));
  for (const [file, text] of briefs) fsx.writeAtomic(forgeFile(dir, 'briefs', file), text);
  fsx.writeAtomic(forgeFile(dir, 'graphs', `${build}.md`), plan.buildGraph(name, tracks, { mode }));
  const files = ['spec.md', 'plan.md', 'tracks.json'].map(f => forgeFile(dir, 'make', name, f))
    .concat([...Object.keys(plan.briefs(name, rec.idea, { mode })), ...briefs.map(([f]) => f), ...tracks.tracks.map(t => `${name}-${t.id}.md`)].map(f => forgeFile(dir, 'briefs', f)))
    .concat(forgeFile(dir, 'graphs', `${build}.md`))
    .map(f => slashed(path.relative(dir, f)));
  const failed = r => `The plan files could not be committed: ${r.err}\nPut that right, then run make graph again.\n`;
  const added = git(dir, 'add', '-f', '--', ...files); // by path: .jspark-forge ignores most of them
  if (!added.ok) return failed(added);
  if (!git(dir, 'diff', '--cached', '--quiet', '--', ...files).ok) {
    const done = git(dir, 'commit', '-q', '-m', `Plan for ${name}: spec, plan, tracks, briefs and graphs`, '--', ...files);
    if (!done.ok) return failed(done);
  }
  Object.assign(rec, { buildGraph: build, assumptions: tracks.assumptions.map(oneLine).filter(Boolean), state: 'building',
    team: team.resolve(tracks, mode) });
  save(dir, rec);
  const begun = startGraph(dir, build, sid);
  board.write(dir);
  return `Wrote build graph ${build} from the tracks file and committed the plan files on ${rec.runBranch}.\n${teamLines(rec.team)}${begun.text}${begun.next}`;
}

// ---------- the app of a run ----------
// What the last app step with an address started: a later one replaces the app of an earlier one.
const lastApp = s => ((s && s.graph && s.graph.steps) || []).filter(x => x.kind === 'app')
  .map(x => s.steps[x.id] && s.steps[x.id].app).filter(a => a && a.url).pop() || null;
// Where its app step (or, after that, the record) says it is.
const appOf = (dir, rec) => lastApp(graphState(dir, rec.buildGraph)) || rec.app || null;
// A live process number is not enough: it is used again, so only the process the record means counts (app.owns).
const live = a => app.owns(a);
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// ---------- status ----------
function status(dir, name) {
  if (!name) {
    const all = runs(dir);
    if (!all.length) return 'No make run in this project.\n';
    return `${all.map(r => `- ${r.name}: ${r.state}; ${oneLine(r.idea).slice(0, MAX_TITLE)}`).join('\n')}\nOne run in detail: ${cmd('make status <name>')}\n`;
  }
  const rec = load(dir, name);
  if (!rec) return noRun(name);
  const a = appOf(dir, rec);
  const who = rec.team || makeTeam.teamOf(dir, name, 'full');
  const board_ = path.join(paths.forgeDir(dir), 'board.html');
  return `Make run ${name}: ${rec.state}. Idea: ${oneLine(rec.idea)}\nBranch ${rec.runBranch} (from ${rec.startBranch}).\n` +
    `Team: ${who.mode} (${members(who, Object.keys(team.STAGES)).join(', ')}).\n` +
    `${a ? `App: ${live(a) ? `running at ${a.url} (process ${a.pid})` : `not running now (it was started at ${a.url})`}.\n` : ''}` +
    `${fs.existsSync(board_) ? `Board: ${slashed(board_)}\n` : ''}` +
    `${[rec.planGraph, rec.buildGraph].filter(Boolean).map(n => graphRun.status(dir, n)).join('')}`;
}

// ---------- finish ----------

// Minutes and tokens of every step of both graphs, earlier fix rounds included.
function cost(graphs) {
  const all = graphs.flatMap(s => Object.values(s.steps)).flatMap(st => [st, ...(st.rounds || [])]);
  const sum = key => Math.round(all.reduce((a, st) => a + (Number(st[key]) || 0), 0) * 10) / 10;
  return { minutes: sum('minutes'), tokens: sum('tokens') };
}

// Free text from the record, for summary.md, which becomes a pull request's body: in a code span nobody is mentioned
// and no image, link, bare address or HTML works. A line with none of the characters for those stays as it is.
const md = v => { const s = oneLine(v); return /[`@<\[\]!#&]|:\/\/|www\./i.test(s) ? `\`${s.replace(/`/g, "'")}\`` : s; };
const items = (title, list, none) => (list.length ? `${title}:\n${list.map(x => `- ${x}`).join('\n')}` : `${title}: ${none}`);

function summaryText(rec, a, { noApp, shotNote, skipped, changes, total, sections }) {
  const elapsed = Math.round((rec.endedAt - rec.startedAt) / 6000) / 10;
  const tokens = total.tokens >= 1000 ? `${Math.round(total.tokens / 1000)}k` : total.tokens;
  const where = a ? `${live(a) ? `running at ${a.url} (process ${a.pid}); it holds its port until make stop ${rec.name}`
    : `not running now (it was started at ${a.url})`}` : noApp;
  const note = shotNote ? md(shotNote) : '';
  const shots = rec.shots.length ? `${items('Screenshots', rec.shots, '')}${note ? `\n${note}` : ''}`
    : `Screenshots: ${note || (a ? 'none' : 'none, there is no app to show')}`;
  return [
    `# Make run ${rec.name}: ${rec.state}`,
    `Idea: ${md(rec.idea)}`,
    ...(changes.length ? [items('Changes and retries', changes.map(md), '')] : []),
    `App: ${where}`,
    shots,
    items('Assumptions', rec.assumptions.map(md), 'none written down'),
    `Review verdict: ${md(rec.verdict) || 'none given'}`,
    ...sections,
    items('Steps skipped or passed without a person', skipped.map(md), 'none'),
    `Time and tokens: ${total.minutes} min in steps, ${elapsed} min from start to end; ${tokens} tokens counted`,
    'Board: .jspark-forge/board.html',
  ].join('\n\n').concat('\n');
}

// The push and pull request commands, or why there are none. Nothing in the title can end its quotes or be expanded.
function pullRequest(dir, rec) {
  const url = git(dir, 'remote', 'get-url', 'origin');
  if (!url.ok || !/github\.com[:/]/i.test(url.out)) return `No GitHub remote, so no pull request. The work is on branch ${rec.runBranch}.\n`;
  const title = oneLine(rec.idea.replace(/["'`$\\!]/g, '')).slice(0, MAX_TITLE).trim() || rec.name;
  const push = `git push -u origin ${rec.runBranch}\n`;
  // No quoting is right in both Bash and PowerShell, so a name that would need it is not put in a command.
  if (!/^[A-Za-z0-9._\/-]+$/.test(rec.startBranch)) {
    return `${push}No pull request command: the name of the start branch holds a character other than letters, digits and . _ / -, ` +
      `which is not safe to put in a command. Open the pull request from ${rec.runBranch} by hand.\n`;
  }
  return push +
    `gh pr create --base ${rec.startBranch} --head ${rec.runBranch} --title "${title}" --body-file .jspark-forge/make/${rec.name}/summary.md\n`;
}

function finish(dir, name) {
  const rec = load(dir, name);
  if (!rec) return noRun(name);
  if (rec.state === 'stopped') return wasStopped(rec);
  const build = graphState(dir, rec.buildGraph);
  if (!build) return `The build of make run ${name} has not started, so there is nothing to finish. ${cmd(`make status ${name}`)} says where it is.\n`;
  if (!build.finished) return `Make run ${name} is not finished, so nothing changed. Still open:\n${graphRun.status(dir, rec.buildGraph)}`;

  const graphs = [graphState(dir, rec.planGraph), build].filter(Boolean);
  const a = lastApp(build);
  const skipped = graphs.flatMap(s => Object.entries(s.steps).filter(([, st]) => st.note).map(([id, st]) => `${id}: ${oneLine(st.note)}`));
  const end = makeTeam.closing(dir, name, rec, { md });
  Object.assign(rec, { openFindings: end.openFindings, verdict: end.verdict, findings: end.findings });
  rec.app = a ? { url: a.url, pid: a.pid, port: a.port, at: a.at, log: a.log } : null;
  rec.shots = a && Array.isArray(a.shots) ? a.shots : [];
  rec.state = end.state;
  rec.endedAt = rec.endedAt || Date.now();
  const text = summaryText(rec, a, {
    noApp: 'no app to start: the plan names no start command; the tests passed',
    shotNote: a ? oneLine(a.note || '') : '',
    skipped,
    changes: board.changes(graphs),
    total: cost(graphs),
    sections: end.sections,
  });
  fsx.writeAtomic(forgeFile(dir, 'make', name, 'summary.md'), text);
  save(dir, rec);
  board.write(dir);
  return `${text}\n${pullRequest(dir, rec)}`;
}

// ---------- stop ----------
// The working copies and branches of the run's steps that are still there, with the command that removes each. They are
// not removed here: they may hold the work of a builder that failed.
function leftovers(dir, rec) {
  const graphs = [rec.planGraph, rec.buildGraph].filter(Boolean);
  const out = [];
  for (const block of git(dir, 'worktree', 'list', '--porcelain').out.split(/\n\n+/)) {
    const at = (/^worktree (.+)$/m.exec(block) || [])[1];
    if (at && graphs.some(n => at.includes(`/.jspark-forge/worktrees/${n}-`))) out.push(`git worktree remove "${at}"`);
  }
  for (const n of graphs) {
    const found = git(dir, 'for-each-ref', '--format=%(refname:short)', `refs/heads/forge/${n}/`).out;
    out.push(...found.split('\n').filter(Boolean).map(b => `git branch -D ${b}`));
  }
  return out.length ? `Left in place, since a builder's work may be in them. Remove each once you no longer need it:\n${out.map(l => `  ${l}\n`).join('')}` : '';
}

function stop(dir, name, sid) {
  const rec = load(dir, name);
  if (!rec) return noRun(name);
  const said = [];
  for (const n of [rec.planGraph, rec.buildGraph]) {
    const s = graphState(dir, n);
    if (!s || s.stopped || s.finished) continue;
    const out = graphRun.stop(dir, n, sid);
    if (!out.startsWith(`Build graph ${n} stopped`)) return `${out}Make run ${name} was not stopped.\n`;
    said.push(out);
  }
  const a = appOf(dir, rec);
  if (live(a)) {
    app.stop(a.pid);
    for (let i = 0; i < 50 && app.alive(a.pid); i++) sleep(100);
    said.push(app.alive(a.pid) ? `The app (process ${a.pid}) could not be stopped: end that process yourself.\n`
      : `The app (process ${a.pid}) was stopped.\n`);
  } else if (a && app.alive(a.pid)) {
    said.push(`Process ${a.pid} is recorded as this run's app but could not be confirmed as it, so it was not stopped. ` +
      `If ${a.url} still answers, end that process yourself.\n`);
  } else said.push('No app of this run is running.\n');
  if (!/^done/.test(rec.state)) { rec.state = 'stopped'; rec.endedAt = rec.endedAt || Date.now(); }
  rec.closed = true;
  save(dir, rec);
  board.write(dir);
  return `${said.join('')}${leftovers(dir, rec)}Make run ${name} stopped. Its work stays on branch ${rec.runBranch} and its record is kept.\n`;
}

// ---------- a new session ----------
function running(dir) {
  if (!paths.isOwn(dir)) return [];
  return runs(dir).filter(r => !r.closed).map(r => [r.name, appOf(dir, r)]).filter(([, a]) => app.ownsRecent(a, path.join(stateDir(dir), 'app-owns.json')))
    .map(([n, a]) => `The app of make run ${n} is still running at ${a.url} (process ${a.pid}). Stop it: ${cmd(`make stop ${n}`)}`);
}

module.exports = { start, check, checkFindings, graph, status, finish, stop, running, md };
