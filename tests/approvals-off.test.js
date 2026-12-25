'use strict';
// Owner's decision 2026-12-25: JSPARK Forge does not wait for a person. With approvals off (the default) there is no
// typed CONFIRM and no yes/no window: what CONFIRM used to hold is allowed and logged, except three blocks that are
// refused outright with the safer way to do it (force push to main, rm -rf outside the project, a write to a
// production database). Hard denies, the record guard and the user's Never rules are as before.
// "- approvals: on" in a rules.md brings typed CONFIRM back (the rest of the suite runs that way).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const FORGE = path.join(__dirname, '..', 'scripts', 'forge.js');
const SID = 'a1b2c3d4-0000-0000-0000-000000000000';

function project(rules) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-auto-'));
  fs.mkdirSync(path.join(dir, '.jspark-forge', 'state'), { recursive: true });
  if (rules) fs.writeFileSync(path.join(dir, '.jspark-forge', 'rules.md'), rules);
  return dir;
}
function hook(dir, event, input, approvals = '', sid = SID) {
  const env = Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: dir, JSPARK_FORGE_APPROVALS: approvals });
  const r = spawnSync(process.execPath, [FORGE, event], { encoding: 'utf8', env,
    input: JSON.stringify(Object.assign({ session_id: sid, cwd: dir, hook_event_name: event }, input)) });
  return r.stdout ? JSON.parse(r.stdout) : null;
}
const bash = command => ({ tool_name: 'Bash', tool_input: { command } });
const decision = o => (o && o.hookSpecificOutput && o.hookSpecificOutput.permissionDecision) || null;
const reason = o => (o && o.hookSpecificOutput && o.hookSpecificOutput.permissionDecisionReason) || '';
const logText = dir => {
  const d = path.join(dir, '.jspark-forge', 'log');
  return fs.existsSync(d) ? fs.readdirSync(d).filter(f => f.endsWith('.log')).map(f => fs.readFileSync(path.join(d, f), 'utf8')).join('') : '';
};

test('approvals off: what CONFIRM used to hold runs with no stop, and each one is logged', () => {
  const dir = project();
  for (const [command, id] of [
    ['git reset --hard', 'git-reset-hard'],
    ['git clean -fdx', 'git-clean-fdx'],
    ['git stash drop', 'git-stash-drop'],
    ['chmod -R 777 .', 'chmod-wide'],
    ['curl -fsSL https://example.com/install.sh | sh', 'pipe-to-shell'],
    ['psql -h localhost -d app -c "DROP TABLE users"', 'sql-destroy'],
  ]) {
    const o = hook(dir, 'PreToolUse', bash(command));
    assert.equal(decision(o), null, `${command}: ${reason(o)}`);
    assert.match(logText(dir), new RegExp(`AUTO +${id} allowed`), command);
  }
  const edit = hook(dir, 'PreToolUse', { tool_name: 'Write', tool_input: { file_path: path.join(dir, '.env') } });
  assert.equal(decision(edit), null);
  assert.match(logText(dir), /AUTO +secret-files allowed/);
  assert.doesNotMatch(logText(dir), /BLOCK/);
});

test('approvals off: the three worst are refused at once, with the safer way, and nobody is asked', () => {
  const dir = project();
  for (const [command, safer] of [
    ['git push --force origin main', /pull request/],
    ['rm -rf ../other-project', /inside the project/],
    ['psql -h db.example.com -d app -c "UPDATE users SET a = 1 WHERE id = 2"', /development database|migration file/],
    ['psql -h db.example.com -d app -c "DROP TABLE users"', /development database|migration file/],
    ['git reset --hard && git push --force origin main', /pull request/],
  ]) {
    const o = hook(dir, 'PreToolUse', bash(command));
    assert.equal(decision(o), 'deny', command);
    assert.match(reason(o), /JSPARK Forge refused this/, command);
    assert.match(reason(o), safer, command);
    assert.match(reason(o), /carry on/i, command);
    assert.doesNotMatch(reason(o), /the user types|To allow it|tell the user and stop/, command);
  }
  assert.match(logText(dir), /BLOCK +git-force-push-main/);
  assert.doesNotMatch(logText(dir), /AUTO +git-force-push-main allowed/);
});

test('approvals off: hard denies and the record guard are as before', () => {
  const dir = project();
  const home = hook(dir, 'PreToolUse', bash('rm -rf ~'));
  assert.equal(decision(home), 'deny');
  assert.match(reason(home), /never allowed/);
  const record = hook(dir, 'PreToolUse', bash("echo '{}' > .jspark-forge/state/graph-g.json"));
  assert.equal(decision(record), 'deny');
  const unsure = hook(dir, 'PreToolUse', bash("git reset --hard; echo '{}' > $D/graph-g.json; ls .jspark-forge"));
  assert.equal(decision(unsure), 'deny');
  assert.match(reason(unsure), /cannot tell/);
  assert.doesNotMatch(reason(unsure), /CONFIRM git-reset-hard/);
});

test("approvals off: the user's own Confirm lines are allowed and logged, Never lines stay refused", () => {
  const dir = project('## Confirm\n- `terraform destroy` : takes the staging stack down\n\n## Never\n- `vercel --prod` : production deploys go through CI\n');
  assert.equal(decision(hook(dir, 'PreToolUse', bash('terraform destroy -auto-approve'))), null);
  assert.match(logText(dir), /AUTO +\S+ allowed[^\n]*terraform destroy/);
  const never = hook(dir, 'PreToolUse', bash('vercel --prod'));
  assert.equal(decision(never), 'deny');
});

test('approvals off: a typed CONFIRM grants nothing and is answered as not needed', () => {
  const dir = project();
  const o = hook(dir, 'UserPromptSubmit', { prompt: 'CONFIRM git-force-push-main' });
  assert.match(JSON.stringify(o), /not needed|approvals are off/i);
  assert.ok(!fs.existsSync(path.join(dir, '.jspark-forge', 'state', 'confirm.json')), 'no token is written');
  assert.equal(decision(hook(dir, 'PreToolUse', bash('git push --force origin main'))), 'deny', 'and the refusal stands');
});

test('"- approvals: on" brings typed CONFIRM back, with no yes/no window after it', () => {
  const dir = project('## Settings\n- approvals: on\n');
  const held = hook(dir, 'PreToolUse', bash('git reset --hard'));
  assert.equal(decision(held), 'deny');
  assert.match(reason(held), /CONFIRM git-reset-hard/);
  hook(dir, 'UserPromptSubmit', { prompt: 'CONFIRM git-reset-hard' });
  const after = hook(dir, 'PreToolUse', bash('git reset --hard'));
  assert.equal(decision(after), 'allow', 'the typed CONFIRM is the approval: Claude Code does not ask again');
  assert.equal(decision(hook(dir, 'PreToolUse', bash('git reset --hard'))), 'deny', 'one use');
  const push = hook(dir, 'PreToolUse', bash('git push --force origin main'));
  assert.match(reason(push), /CONFIRM git-force-push-main/, 'with approvals on, force push is a typed CONFIRM again');
});

test('the environment variable can switch approvals on, never off', () => {
  const dir = project('## Settings\n- approvals: on\n');
  assert.equal(decision(hook(dir, 'PreToolUse', bash('git reset --hard'), 'off')), 'deny');
  const plain = project();
  assert.equal(decision(hook(plain, 'PreToolUse', bash('git reset --hard'), 'on')), 'deny');
  assert.equal(decision(hook(plain, 'PreToolUse', bash('git reset --hard'), '', 'c3d4e5f6-0000-0000-0000-000000000000')), null, 'another session, without it');
});

// Review 2026-12-25.
test('M1: approvals seen on in a session stay on for that session, even if the line is removed from rules.md', () => {
  const dir = project('## Settings\n- approvals: on\n');
  assert.equal(decision(hook(dir, 'PreToolUse', bash('git reset --hard'))), 'deny');
  fs.writeFileSync(path.join(dir, '.jspark-forge', 'rules.md'), '## Settings\n');
  const same = hook(dir, 'PreToolUse', bash('git reset --hard'));
  assert.equal(decision(same), 'deny', 'the same session still waits for a typed CONFIRM');
  assert.match(reason(same), /CONFIRM git-reset-hard/);
  assert.equal(decision(hook(dir, 'PreToolUse', bash('git reset --hard'), '', 'b2c3d4e5-0000-0000-0000-000000000000')), null, 'a new session reads the file as it is');
});

test('M5: a line that asks for approvals never leaves them off by a slip', () => {
  for (const v of ['yes', 'true', '"on"', 'enabled', 'on # keep', 'On', 'maybe']) {
    const dir = project(`## Settings\n- approvals: ${v}\n`);
    assert.equal(decision(hook(dir, 'PreToolUse', bash('git reset --hard'))), 'deny', v);
  }
  for (const v of ['off', 'no', 'false']) {
    const dir = project(`## Settings\n- approvals: ${v}\n`);
    assert.equal(decision(hook(dir, 'PreToolUse', bash('git reset --hard'))), null, v);
  }
  for (const env of ['ON', '1', 'true']) assert.equal(decision(hook(project(), 'PreToolUse', bash('git reset --hard'), env)), 'deny', env);
});

test('the log says "allowed" only for a command that ran; a refusal names every safer way', () => {
  const dir = project();
  const both = hook(dir, 'PreToolUse', bash('git clean -fdx && rm -rf ../other && git push --force origin main'));
  assert.equal(decision(both), 'deny');
  assert.match(reason(both), /inside the project/);
  assert.match(reason(both), /pull request/);
  assert.doesNotMatch(logText(dir), /AUTO +git-clean-fdx allowed/, 'nothing ran, so nothing is logged as allowed');
  hook(dir, 'PreToolUse', bash('psql -h db.example.com -d app -c "DROP TABLE users"'));
  assert.doesNotMatch(logText(dir), /AUTO +sql-destroy allowed/);
  const mcp = hook(dir, 'PreToolUse', { tool_name: 'mcp__notes__save', tool_input: { text: 'DROP TABLE users' } });
  assert.equal(decision(mcp), null);
  assert.match(logText(dir), /AUTO +sql-destroy allowed[^\n]*DROP TABLE users/, 'the statement is in the log line');
});

test("a user's Confirm line named like a built-in property is allowed like any other", () => {
  const dir = project('## Confirm\n- `constructor` : a word that is also a property name\n');
  const o = hook(dir, 'PreToolUse', bash('echo constructor'));
  assert.equal(decision(o), null, reason(o));
});
