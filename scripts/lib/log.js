'use strict';
// Action log (design section 6): one line per event, one file per local day, 2 MB cap per day,
// files older than 7 days summarised mechanically into summary.md and deleted (latest 60 summaries kept).
const fs = require('fs');
const path = require('path');
const { redact } = require('./redact');
const { writeAtomic } = require('./fsx');
const paths = require('./paths');


const CAP_BYTES = 2 * 1024 * 1024;
const KEEP_AFTER_CAP = new Set(['SAVE', 'BLOCK', 'AUTO', 'CONFIRM', 'COMMIT', 'FORGE-ERROR']);
const ID_WIDTH = 19; // "[a1b2c3d4/9f8e7d6c]"
const LINE_RE = /^(\d\d:\d\d:\d\d) \[([^\]]*)\]\s+(\S+)\s*(.*)$/;

const pad2 = n => String(n).padStart(2, '0');
const dayStamp = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const clock = d => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
const logDir = projectDir => path.join(paths.forgeDir(projectDir), 'log');

function idField(session, agent) {
  const s = String(session || '').slice(0, 8);
  return `[${agent ? `${s}/${String(agent).slice(0, 8)}` : s}]`;
}

// v0.5.1 (crash recovery): the complete lines of a log file's text. Every line is written with its newline, so a last
// piece with no newline was cut off by a crash and is dropped; the NUL bytes a power cut leaves are removed.
function completeLines(text) {
  const parts = String(text || '').split('\n');
  parts.pop(); // after the last newline: nothing, or a cut line
  return parts.map(p => p.replace(/\0+/g, '').replace(/\r$/, ''));
}

function formatLine({ time, session, agent, kind, detail }, secrets = []) {
  const clean = require('./redact').redactHead(String(detail || ''), secrets).replace(/\s+/g, ' ').trim().slice(0, 300);
  return `${clock(time)} ${idField(session, agent).padEnd(ID_WIDTH)} ${String(kind).padEnd(5)} ${clean}`.trimEnd();
}

function append(projectDir, entry, opts = {}) {
  const cap = opts.capBytes || CAP_BYTES;
  const dir = logDir(projectDir);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = dayStamp(entry.time);
  const file = path.join(dir, `${stamp}.log`);
  const marker = path.join(dir, `.capped-${stamp}`);
  const line = formatLine(entry, opts.secrets) + '\n';
  let size = 0;
  try { size = fs.statSync(file).size; } catch {}
  if (size > 0) { // a line cut off by a crash must not swallow this one: start on a new line
    try {
      const fd = fs.openSync(file, 'r');
      try { const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, size - 1); if (b[0] !== 10) { fs.appendFileSync(file, '\n'); size += 1; } } finally { fs.closeSync(fd); }
    } catch { /* fail open */ }
  }
  if (size + Buffer.byteLength(line) > cap && !KEEP_AFTER_CAP.has(entry.kind)) {
    if (!fs.existsSync(marker)) {
      fs.appendFileSync(file, `${clock(entry.time)} ${idField(entry.session, entry.agent).padEnd(ID_WIDTH)} LOG CAPPED\n`);
      fs.writeFileSync(marker, '');
    }
    return;
  }
  fs.appendFileSync(file, line);
}

function summarise(stamp, text) {
  const counts = {}, files = {}, commits = [], blocks = [], sessions = new Set();
  for (const raw of text.split('\n')) {
    const m = raw.match(LINE_RE);
    if (!m) continue;
    const [, , id, kind, detail] = m;
    sessions.add(id.split('/')[0]);
    counts[kind] = (counts[kind] || 0) + 1;
    if (kind === 'EDIT' || kind === 'WRITE') files[detail] = (files[detail] || 0) + 1;
    if (kind === 'COMMIT') commits.push(detail);
    if (kind === 'BLOCK') blocks.push(detail);
  }
  const top = Object.entries(files).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([f, n]) => `${f} (${n})`);
  const lines = [`## ${stamp}`,
    `- Kinds: ${Object.keys(counts).sort().map(k => `${k} ${counts[k]}`).join(', ') || 'none'}`];
  if (top.length) lines.push(`- Top files: ${top.join(', ')}`);
  if (commits.length) lines.push(`- Commits: ${commits.join(' · ')}`);
  if (blocks.length) lines.push(`- Blocks: ${blocks.join(' · ')}`);
  lines.push(`- Sessions: ${sessions.size}`);
  return lines.join('\n');
}

function rotate(projectDir, now = new Date(), { keepDays = 7, keepSummaries = 60 } = {}) {
  const dir = logDir(projectDir);
  if (!fs.existsSync(dir)) return;
  const cutoff = dayStamp(new Date(now.getFullYear(), now.getMonth(), now.getDate() - keepDays));
  const old = fs.readdirSync(dir).filter(f => /^\d{4}-\d{2}-\d{2}\.log$/.test(f) && f.slice(0, 10) < cutoff).sort();
  if (!old.length) return;
  const summaryFile = path.join(dir, 'summary.md');
  const blocks = new Map();
  if (fs.existsSync(summaryFile)) {
    for (const b of fs.readFileSync(summaryFile, 'utf8').split(/^(?=## \d{4}-\d{2}-\d{2})/m)) {
      const m = b.match(/^## (\d{4}-\d{2}-\d{2})/);
      if (m) blocks.set(m[1], b.trim());
    }
  }
  for (const f of old) blocks.set(f.slice(0, 10), summarise(f.slice(0, 10), fs.readFileSync(path.join(dir, f), 'utf8')));
  const kept = [...blocks.keys()].sort().reverse().slice(0, keepSummaries).map(k => blocks.get(k));
  writeAtomic(summaryFile, `# JSPARK Forge log summary\n\nOne block per expired day, newest first.\n\n${kept.join('\n\n')}\n`);
  for (const f of old) {
    fs.unlinkSync(path.join(dir, f));
    try { fs.unlinkSync(path.join(dir, `.capped-${f.slice(0, 10)}`)); } catch {}
  }
}

// v0.5.1: FORGE-ERROR lines (a hook failed inside) in today's and yesterday's log files, oldest first.
// -> { n, latest: { detail, file, when: Date } | null } (when: the file's date plus the line's time). Reads two small files; never throws.
function hookErrors(projectDir, now = new Date()) {
  let n = 0, latest = null;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  for (const day of [yesterday, now]) {
    const file = path.join(logDir(projectDir), `${dayStamp(day)}.log`);
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const raw of completeLines(text)) {
      const m = raw.match(LINE_RE);
      if (m && m[3] === 'FORGE-ERROR') { n++; latest = { detail: m[4], file, when: new Date(`${dayStamp(day)}T${m[1]}`) }; }
    }
  }
  return { n, latest };
}

const TEMPLATE = /\.(example|sample|template|dist)$/i;

function envSecrets(projectDir) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(projectDir); } catch { return out; }
  for (const name of names) {
    if (!/^\.env(\..+)?$/.test(name) || TEMPLATE.test(name)) continue;
    let text = '';
    try { text = fs.readFileSync(path.join(projectDir, name), 'utf8'); } catch { continue; }
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.]*\s*=\s*(.*)$/);
      if (!m) continue;
      const v = m[1].trim().replace(/^(['"])(.*)\1$/, '$2');
      if (v) out.push(v);
    }
  }
  return out;
}

module.exports = { completeLines, formatLine, append, rotate, envSecrets, dayStamp, hookErrors, LINE_RE };
