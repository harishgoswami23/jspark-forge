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

test('a secret file in a working copy is refused as in the main copy', () => {
  assert.equal(edit(wt, path.join(wt, '.env')).permissionDecision, 'deny');
});

test('a read-only folder is read-only in a working copy too', () => {
  const r = edit(wt, path.join(wt, 'legacy', 'a.js'));
  assert.equal(r.permissionDecision, 'deny');
  assert.match(r.permissionDecisionReason, /read-only/);
  assert.equal(decision(wt, 'rm legacy/a.js'), 'deny');
});

test('the decision about src/a.js is shown before an edit of the same file in a working copy', () => {
  assert.match(edit(wt, path.join(wt, 'src', 'a.js')).additionalContext || '', /D-001/);
});

test('an ordinary command in a working copy gets the same answer as in the main copy', () => {
  for (const c of ['npm test', 'node -e "require(\'fs\').writeFileSync(\'out.txt\',\'x\')"', 'find . -name "*.tmp" -delete'])
    assert.equal(decision(wt, c), decision(dir, c), c);
});

test('a command that names a working copy by its path is not treated as touching the record', () => {
  const w = '.jspark-forge/worktrees/g-build-core';
  const abs = wt.replace(/\\/g, '/');
  for (const [c, plain] of [
    [`node -e "require('fs').writeFileSync('${w}/out.txt','x')"`, 'node -e "require(\'fs\').writeFileSync(\'out.txt\',\'x\')"'],
    [`node -e "require('fs').writeFileSync('${abs}/out.txt','x')"`, 'node -e "require(\'fs\').writeFileSync(\'out.txt\',\'x\')"'],
    [`cd "${abs}" && node -e "require('fs').writeFileSync('out.txt','x')"`, 'node -e "require(\'fs\').writeFileSync(\'out.txt\',\'x\')"'],
    [`find ${w}/src -name "*.tmp" -delete`, 'find src -name "*.tmp" -delete'],
  ]) assert.equal(decision(dir, c), decision(dir, plain), c);
  assert.equal(decision(dir, `Get-ChildItem x | Remove-Item; npm --prefix ${w.replace(/\//g, '\\')} test`, 'PowerShell'),
    decision(dir, 'Get-ChildItem x | Remove-Item; npm --prefix src test', 'PowerShell'));
});

test('a path that climbs out of a working copy still counts as the record folder', () => {
  const w = '.jspark-forge/worktrees/g-build-core';
  for (const c of [
    `rm ${w}/../../state/graph-g.json`,
    `node -e "require('fs').rmSync('${w}/../../state',{recursive:true})"`,
    `node -e "require('fs').rmSync(require('path').join('${w}','..','..','state'),{recursive:true})"`,
    `rm -rf "$(dirname $(dirname ${w}))/state"`,
    'node -e "require(\'fs\').rmSync(\'.jspark-forge/worktrees\',{recursive:true})"',
  ]) assert.equal(decision(dir, c), 'deny', c);
});

test('the record is still protected from inside a working copy', () => {
  assert.equal(decision(wt, 'rm -rf ../../state'), 'deny');
  assert.equal(edit(wt, path.join(dir, '.jspark-forge', 'state', 'graph-g.json'), 'Write').permissionDecision, 'deny');
});

test('a session start in a working copy does not set up a second project there', () => {
  hook(wt, 'SessionStart');
  assert.ok(!fs.existsSync(path.join(wt, '.jspark-forge', 'state')));
  assert.ok(!fs.existsSync(path.join(wt, '.jspark-forge', 'log')));
});
