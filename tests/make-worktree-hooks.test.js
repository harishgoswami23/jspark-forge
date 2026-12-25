'use strict';
// Make, settled point 10: a hook inside a working copy (.jspark-forge/worktrees/<x>/) behaves as in the main copy.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const paths = require('../scripts/lib/paths');

const FORGE = path.join(__dirname, '..', 'scripts', 'forge.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-wt-'));
const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
const put = (rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
git('init', '-q', '-b', 'main'); git('config', 'user.email', 'me@example.com'); git('config', 'user.name', 'me');
put('.gitignore', '.env\n.jspark-forge/\n'); put('src/a.js', 'a\n'); put('legacy/a.js', 'old\n');
git('add', '-A'); git('commit', '-qm', 'start');
fs.mkdirSync(path.join(dir, '.jspark-forge', 'state'), { recursive: true });
paths.markOwn(dir);
put('.jspark-forge/rules.md', '## Sources\n- readonly: legacy : migrating from\n');
put('.jspark-forge/decisions.md', '## D-001 Keep a small\n- Kind: decision\n- Touches: src/a.js\n- Status: active\n');
const wt = path.join(dir, '.jspark-forge', 'worktrees', 'g-build-core');
git('worktree', 'add', '-q', '-b', 'forge/g/build-core', wt);
fs.writeFileSync(path.join(wt, '.env'), 'X=1\n');

const env = Object.assign({}, process.env, { CLAUDE_CODE_SESSION_ATTENDED: '1' });
delete env.CLAUDE_PROJECT_DIR;
// Every case that goes through a hook runs twice: approvals on and approvals off (the default).
const both = (name, fn) => {
  for (const [mode, value] of [['on', 'on'], ['off', '']])
    test(`${name} [approvals ${mode}]`, () => { env.JSPARK_FORGE_APPROVALS = value; fn(mode === 'on'); });
};
let n = 0;
const hook = (cwd, event, input = {}) => {
  const r = spawnSync(process.execPath, [FORGE, event], { cwd, env, encoding: 'utf8',
    input: JSON.stringify(Object.assign({ session_id: `wt-${++n}`, cwd, source: 'startup' }, input)) });
  return r.stdout ? JSON.parse(r.stdout) : null;
};
const out = o => (o && o.hookSpecificOutput) || {};
const edit = (cwd, file, tool = 'Edit') => out(hook(cwd, 'PreToolUse', { tool_name: tool, tool_input: { file_path: file } }));
const shellRun = (cwd, command, tool = 'Bash') => out(hook(cwd, 'PreToolUse', { tool_name: tool, tool_input: { command } }));
const decision = (cwd, command, tool) => shellRun(cwd, command, tool).permissionDecision || 'allow';

test('mainOf maps a working copy and anything below it to the project', () => {
  assert.equal(paths.mainOf(wt), dir);
  assert.equal(paths.mainOf(path.join(wt, 'src')), dir);
  assert.equal(paths.mainOf(dir), dir);
  assert.equal(paths.mainOf(path.join(dir, '.jspark-forge', 'state')), path.join(dir, '.jspark-forge', 'state'));
  assert.equal(paths.worktreesDir(dir), path.join(dir, '.jspark-forge', 'worktrees'));
});

test('mainPath maps a file in a working copy to the same file of the project', () => {
  assert.equal(paths.mainPath(dir, path.join(wt, 'src', 'a.js')), path.join(dir, 'src', 'a.js'));
  for (const p of [wt, path.join(dir, 'src', 'a.js'), path.join(dir, '.jspark-forge', 'state', 'x')]) assert.equal(paths.mainPath(dir, p), p);
});

both('a secret file in a working copy gets the same answer as in the main copy', on => {
  assert.equal(edit(wt, path.join(wt, '.env')).permissionDecision, on ? 'deny' : undefined);
  assert.equal(edit(dir, path.join(dir, '.env')).permissionDecision, on ? 'deny' : undefined);
});

both('a read-only folder is read-only in a working copy too', () => {
  const r = edit(wt, path.join(wt, 'legacy', 'a.js'));
  assert.equal(r.permissionDecision, 'deny');
  assert.match(r.permissionDecisionReason, /read-only/);
  assert.equal(decision(wt, 'rm legacy/a.js'), 'deny');
});

both('the decision about src/a.js is shown before an edit of the same file in a working copy', () => {
  assert.match(edit(wt, path.join(wt, 'src', 'a.js')).additionalContext || '', /D-001/);
});

both('an ordinary command in a working copy gets the same answer as in the main copy', () => {
  for (const c of ['npm test', 'find . -name "*.tmp" -delete']) assert.equal(decision(wt, c), decision(dir, c), c);
});

// From a shell folder inside a working copy, a line that is unclear counts as run in the record folder: the path it
// writes can climb out in ways no text check sees. The control runs the same line in an ordinary project subfolder.
const ordinary = path.join(dir, 'src');
both('from inside a working copy, a code string that writes is refused', () => {
  for (const c of [
    'node -e "require(\'fs\').rmSync(\'../../state\',{recursive:true})"',
    'python -c "import shutil;shutil.rmtree(\'../../state\')"',
  ]) {
    assert.equal(decision(wt, c), 'deny', c);
    assert.equal(decision(ordinary, c), 'allow', `control: ${c}`);
  }
});

both('from inside a working copy, a builder\'s clear commands and edits stay allowed', () => {
  for (const c of ['npm test', 'npm install', 'node --test', 'git status', 'git add -A', 'git commit -m x', 'cat src/a.js',
    'rm src/a.tmp', 'sed -i s/a/b/ src/a.js', 'echo x > out.txt']) {
    assert.equal(decision(wt, c), 'allow', c);
    assert.equal(decision(ordinary, c), 'allow', `control: ${c}`);
  }
  for (const tool of ['Edit', 'Write']) assert.equal(edit(wt, path.join(wt, 'src', 'a.js'), tool).permissionDecision, undefined, tool);
});

both('a plain path argument into a working copy is not treated as touching the record', () => {
  const w = '.jspark-forge/worktrees/g-build-core';
  const abs = wt.replace(/\\/g, '/');
  for (const c of [`cd ${w} && npm test`, `cd "${abs}" && npm test`, `git -C ${w} status`, `cat ${w}/src/a.js`, `find ${w}/src -name "*.tmp"`, `rm -rf ${w}/dist`])
    assert.equal(decision(dir, c), 'allow', c);
  assert.equal(decision(dir, `npm --prefix ${w.replace(/\//g, '\\')} test`, 'PowerShell'), 'allow');
  assert.equal(edit(wt, path.join(wt, 'src', 'a.js'), 'Write').permissionDecision, undefined);
});

both('when it cannot be told what a line changes, a working-copy path names the record folder', () => {
  const w = '.jspark-forge/worktrees/g-build-core';
  for (const c of [
    `node -e "require('fs').writeFileSync('${w}/out.txt','x')"`,
    `find ${w}/src -name "*.tmp" -delete`,
    `cd ${w} && node -e "require('fs').writeFileSync('out.txt','x')"`,
  ]) assert.equal(decision(dir, c), 'deny', c);
  assert.equal(decision(dir, `Get-ChildItem x | Remove-Item; npm --prefix ${w} test`, 'PowerShell'), 'deny');
});

// Review H1: the record path computed from the working-copy path. The control names another subfolder.
const COMPUTED = [
  ['Bash', String.raw`node -e "require('fs').rmSync('.jspark-forge/worktrees/g-build-core'.split('/')[0]+'/state',{recursive:true})"`],
  ['Bash', String.raw`node -e "const p=require('path');require('fs').rmSync(p.resolve('.jspark-forge/worktrees/g-build-core','\x2e\x2e','\x2e\x2e','state'),{recursive:true})"`],
  ['Bash', String.raw`python -c "import shutil;shutil.rmtree('.jspark-forge/worktrees/g-build-core'.split('/')[0]+'/state')"`],
  ['Bash', String.raw`echo x > .jspark-forge/worktrees/g-build-core/x; f=$(echo .jspark-forge/worktrees/g-build-core | sed s,worktrees.*,state/confirm.json,); echo '{}' > $f`],
  ['PowerShell', String.raw`Remove-Item -Recurse -Force (Join-Path ([IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName('.jspark-forge\worktrees\g-build-core'))) 'state')`],
  ['PowerShell', String.raw`Remove-Item -Recurse -Force (('.jspark-forge\worktrees\g-build-core' -split 'worktrees')[0] + 'state')`],
  ['PowerShell', String.raw`Set-Content -Path (('.jspark-forge\worktrees\g-build-core' -replace 'worktrees.*','state\confirm.json')) -Value '{}'`],
];
COMPUTED.forEach(([tool, c], i) => both(`computed record path ${i + 1} is refused, as with any other subfolder`, () => {
  assert.equal(decision(dir, c, tool), 'deny', c);
  assert.equal(decision(dir, c.replace(/worktrees/g, 'wxrktrees'), tool), 'deny', 'control');
}));

both('a path that climbs out of a working copy still counts as the record folder', () => {
  const w = '.jspark-forge/worktrees/g-build-core';
  for (const c of [
    `rm ${w}/../../state/graph-g.json`,
    `node -e "require('fs').rmSync('${w}/../../state',{recursive:true})"`,
    `node -e "require('fs').rmSync(require('path').join('${w}','..','..','state'),{recursive:true})"`,
    `rm -rf "$(dirname $(dirname ${w}))/state"`,
    'node -e "require(\'fs\').rmSync(\'.jspark-forge/worktrees\',{recursive:true})"',
  ]) assert.equal(decision(dir, c), 'deny', c);
});

both('the record is still protected from inside a working copy', () => {
  assert.equal(decision(wt, 'rm -rf ../../state'), 'deny');
  assert.equal(edit(wt, path.join(dir, '.jspark-forge', 'state', 'graph-g.json'), 'Write').permissionDecision, 'deny');
});

both('a session start in a working copy does not set up a second project there', () => {
  hook(wt, 'SessionStart');
  assert.ok(!fs.existsSync(path.join(wt, '.jspark-forge', 'state')));
  assert.ok(!fs.existsSync(path.join(wt, '.jspark-forge', 'log')));
});

test('mainOf leaves a folder whose outer folder is not a JSPARK Forge project', () => {
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-wt-none-'));
  const inner = path.join(other, '.jspark-forge', 'worktrees', 'x');
  fs.mkdirSync(inner, { recursive: true });
  assert.equal(paths.mainOf(inner), inner);
  assert.equal(paths.mainOf(path.join(inner, 'src')), path.join(inner, 'src'));
});

// Review M2: the project is a subfolder of its repository.
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-wt-sub-'));
const app = path.join(repo, 'app');
const gitIn = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
const putIn = (rel, text) => { const f = path.join(repo, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
gitIn('init', '-q', '-b', 'main'); gitIn('config', 'user.email', 'me@example.com'); gitIn('config', 'user.name', 'me');
putIn('.gitignore', '.jspark-forge/\n'); putIn('app/src/a.js', 'a\n'); putIn('app/legacy/a.js', 'old\n'); putIn('shared/s.js', 's\n');
gitIn('add', '-A'); gitIn('commit', '-qm', 'start');
fs.mkdirSync(path.join(app, '.jspark-forge', 'state'), { recursive: true });
paths.markOwn(app);
putIn('app/.jspark-forge/rules.md', '## Sources\n- readonly: legacy : migrating from\n');
putIn('app/.jspark-forge/decisions.md', '## D-001 Keep a small\n- Kind: decision\n- Touches: src/a.js\n- Status: active\n');
const subWt = path.join(app, '.jspark-forge', 'worktrees', 'g-s');
gitIn('worktree', 'add', '-q', '-b', 'forge/g/s', subWt);
const subApp = path.join(subWt, 'app');

test('mainPath strips the prefix of a project that is in a subfolder of its repository', () => {
  assert.equal(paths.mainPath(app, path.join(subApp, 'legacy', 'a.js')), path.join(app, 'legacy', 'a.js'));
  assert.equal(paths.mainPath(app, path.join(subWt, 'shared', 's.js')), path.join(repo, 'shared', 's.js'));
  assert.equal(paths.mainPath(app, path.join(app, 'src', 'a.js')), path.join(app, 'src', 'a.js'));
});

both('subfolder project: a read-only folder is read-only in both places', () => {
  assert.equal(edit(app, path.join(app, 'legacy', 'a.js')).permissionDecision, 'deny');
  for (const cwd of [subApp, subWt, app]) assert.equal(edit(cwd, path.join(subApp, 'legacy', 'a.js')).permissionDecision, 'deny', cwd);
  assert.equal(decision(subApp, 'rm legacy/a.js'), 'deny');
});

both('subfolder project: the decision is shown before an edit in a working copy', () => {
  assert.match(edit(subApp, path.join(subApp, 'src', 'a.js')).additionalContext || '', /D-001/);
});
