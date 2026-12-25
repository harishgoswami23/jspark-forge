'use strict';
// The build board (design "make" section 6): .jspark-forge/board.html, one static page written from the record.
// It reads the record files itself (not through graph-run.js, which calls write). No script, no network: the page
// reloads itself. Every value from a record goes through esc.
const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const fsx = require('./fsx');
const app = require('./app-step');

const RELOAD_S = 5;
const NAME = /^[a-z][a-z0-9-]{0,39}$/;
const COLUMNS = ['Waiting', 'Working', 'Done', 'Failed'];
const COLUMN_OF = { running: 'Working', interrupted: 'Working', done: 'Done', failed: 'Failed' };
const GRAPH_STATE = { open: 'In progress', finished: 'Finished', stopped: 'Stopped' };

const stateDir = dir => path.join(paths.forgeDir(dir), 'state');
const boardFile = dir => path.join(paths.forgeDir(dir), 'board.html');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const list = v => (Array.isArray(v) ? v : []);
const num = v => (Number.isFinite(v) ? v : null);
const text = v => (v ? String(v) : '');

// ---------- the record -> the model ----------
function record(dir, name) {
  if (!NAME.test(String(name || ''))) return null;
  const r = readJson(path.join(stateDir(dir), `graph-${name}.json`));
  return r && r.graph && Array.isArray(r.graph.steps) && r.steps ? r : null;
}

function stepModel(x, st, stopped) {
  const column = COLUMN_OF[st.state] || 'Waiting';
  let note = text(st.note || (st.app && st.app.note));
  if (!note && column === 'Working') {
    if (stopped) note = 'Not finished: the build was stopped';
    else if (st.state === 'interrupted') note = 'Interrupted in an earlier session';
    else if (x.kind === 'human') note = 'Waiting for you';
  }
  return {
    id: String(x.id), kind: text(x.kind), helper: text(x.helper), column, minutes: num(st.minutes), tokens: num(st.tokens),
    reason: column === 'Failed' ? text(st.reason) : '', note,
    // The start time, not the time passed: the page is only rewritten when the record changes.
    since: column === 'Working' && !stopped ? num(st.handedAt) : null,
  };
}

function graphModel(name, r) {
  const state = r.stopped ? 'stopped' : (r.finished ? 'finished' : 'open');
  const steps = r.graph.steps
    .filter(x => x.kind !== 'parallel' && r.steps[x.id] && r.steps[x.id].state !== 'standby')
    .map(x => stepModel(x, r.steps[x.id], state === 'stopped'));
  const sum = key => Math.round(steps.reduce((a, s) => a + (s[key] || 0), 0) * 10) / 10;
  return { name, state, minutes: sum('minutes'), tokens: sum('tokens'), steps };
}

const two = v => String(v).padStart(2, '0');
const stamp = at => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };

// One graph change taken over during a run, in a sentence.
function adopted(a) {
  const cmds = c => list(c).join(', ') || 'no command';
  const parts = list(a.gates).map(g => `${g.id} (was: ${cmds(g.was)}; now: ${cmds(g.now)})`);
  if (list(a.added).length) parts.push(`added: ${a.added.join(', ')}`);
  if (list(a.removed).length) parts.push(`removed: ${a.removed.map(x => x.id).join(', ')}`);
  if (list(a.reset).length) parts.push(`run again: ${a.reset.join(', ')}`);
  return `Changed while running, taken over without anyone’s approval at ${stamp(a.at)}: ${parts.join('; ') || 'steps changed'}`;
}

// What happened in graph records that a plain "done" would hide: graph files taken over while running, flaky checks and
// fix rounds. One line each; make's summary lists the same lines.
function changes(records) {
  const out = [];
  for (const r of records) {
    out.push(...list(r.adopted).map(adopted));
    for (const [id, st] of Object.entries(r.steps)) {
      const names = list(st.flaky);
      if (names.length) out.push(`Flaky in ${id}: ${names.slice(0, 10).join('; ')}${names.length > 10 ? ` (+${names.length - 10} more)` : ''}`);
      else if (st.flakyUnnamed) out.push(`Flaky in ${id}: the command failed and then passed unchanged (the test names could not be read)`);
      if (st.fixRounds > 0) out.push(`Fix rounds for ${id}: ${st.fixRounds}`);
    }
  }
  return out;
}

// The app's address: from the app step once it passed (and only then); from the make record when no graph has one.
function appOf(m, records, asked) {
  let found = null;
  let hasStep = false;
  for (const r of records) {
    for (const x of r.graph.steps.filter(k => k.kind === 'app')) {
      hasStep = true;
      const st = r.steps[x.id];
      if (st && st.state === 'done') found = st.app || m.app;
    }
  }
  if (!hasStep) found = m.app;
  if (!found || !found.url) return null;
  // Asking starts a program: once per process in one redraw.
  const key = `${found.pid}:${found.at}`;
  if (!asked.has(key)) asked.set(key, app.ownsRecent(found, asked.file));
  return { url: String(found.url), running: asked.get(key) };
}

function collect(dir) {
  let files = [];
  try { files = fs.readdirSync(stateDir(dir)); } catch { /* no record yet */ }
  const used = new Set();
  const asked = new Map();
  asked.file = path.join(stateDir(dir), 'app-owns.json'); // the answer is kept for a minute: asking is slow
  const makes = files.filter(f => /^make-.+\.json$/.test(f))
    .map(f => readJson(path.join(stateDir(dir), f)))
    .filter(m => m && m.name && !m.closed)
    .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)) // newest first
    .map(m => {
      const found = [m.planGraph, m.buildGraph].map(n => [n, record(dir, n)]).filter(([, r]) => r);
      found.forEach(([n]) => used.add(n));
      return {
        name: String(m.name), idea: text(m.idea), state: text(m.state), startedAt: num(m.startedAt), endedAt: num(m.endedAt),
        app: appOf(m, found.map(([, r]) => r), asked),
        changes: changes(found.map(([, r]) => r)),
        assumptions: list(m.assumptions).map(String), openFindings: list(m.openFindings).map(String),
        graphs: found.map(([n, r]) => graphModel(n, r)),
      };
    });
  const active = readJson(path.join(stateDir(dir), 'graph-active.json')) || {};
  const graphs = [...new Set(list(active.names).concat(active.name || []))]
    .filter(n => !used.has(n))
    .map(n => [n, record(dir, n)])
    .filter(([, r]) => r && !r.stopped && !r.finished)
    .map(([n, r]) => graphModel(n, r));
  return { at: Date.now(), makes, graphs };
}

// ---------- the model -> the page ----------
// JSPARK design system: Inter (named, never fetched), these colours only, squared cards with one orange edge.
const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{background:#FFFFFF;color:#1E293B;font-family:'Inter',system-ui,-apple-system,'Segoe UI',Arial,sans-serif;font-size:16px;line-height:1.4;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
main{max-width:1200px;margin:0 auto;padding:48px}
h1{font-size:32px;line-height:1.2}
h2{font-size:24px;line-height:1.2}
h3{font-size:18px;line-height:1.2}
h4{font-size:16px;line-height:1.2;padding-bottom:8px;border-bottom:1px solid #E2E8F0;margin-bottom:12px}
h4 span{color:#64748B;font-weight:400;margin-left:8px}
.build{margin-top:32px;padding-top:32px;border-top:1px solid #E2E8F0}
.facts{display:flex;flex-wrap:wrap;gap:8px 24px;align-items:center;margin-top:12px;color:#64748B}
.pill{display:inline-block;border:1px solid #E2E8F0;border-radius:4px;background:#F8FAFC;color:#64748B;padding:0 8px;font-size:12px;font-weight:700;line-height:24px}
.pill.good{background:#FFFFFF;border-color:#10B981;color:#10B981}
.pill.bad{background:#FFFFFF;border-color:#EF4444;color:#EF4444}
.pill.warn{background:#FFFFFF;border-color:#F59E0B;color:#F59E0B}
.open{display:inline-block;margin-top:16px;padding:12px 24px;background:#FF7A00;color:#FFFFFF;font-size:14px;font-weight:700;text-decoration:none;border-radius:2px}
.open:focus-visible{outline:2px solid #1E293B;outline-offset:2px}
.off{margin-top:16px;color:#64748B}
.graph{margin-top:32px}
.graph:first-child{margin-top:0}
.graph .facts{margin:0 0 16px}
.graph .facts h3{color:#1E293B}
.board{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;align-items:start}
.card{background:#F8FAFC;border:1px solid #E2E8F0;border-left:6px solid #FF7A00;padding:12px 16px;margin-bottom:12px}
.card b{display:block}
.card p{font-size:12px;color:#64748B;margin-top:4px}
.card .who{font-size:14px;color:#1E293B}
.card .reason{font-size:14px;color:#1E293B;border-top:2px solid #EF4444;padding-top:8px;margin-top:8px}
.card .fig{display:flex;flex-wrap:wrap;gap:4px 16px}
.none{font-size:12px;color:#64748B}
.notes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:32px}
.notes ul{margin:12px 0 0 16px}
.notes li{margin-bottom:8px}
.empty{margin-top:32px}
footer{margin-top:48px;color:#64748B;font-size:12px}
@media (max-width:900px){.board{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:560px){main{padding:24px 16px}.board,.notes{grid-template-columns:minmax(0,1fr)}.none{display:none}h1{font-size:24px}}
`;

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = v => String(v).replace(/[&<>"']/g, c => ESC[c]);
const clock = at => new Date(at).toTimeString().slice(0, 8);
const figures = (minutes, tokens) => [
  minutes ? `${minutes} min` : '',
  tokens ? `${tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : tokens} tokens` : '',
].filter(Boolean).map(f => `<span>${esc(f)}</span>`).join('');
const pill = (label, tone) => `<span class="pill${tone ? ` ${tone}` : ''}">${esc(label)}</span>`;

function card(s) {
  const fig = figures(s.minutes, s.tokens) + (s.since ? `<span>since ${esc(clock(s.since).slice(0, 5))}</span>` : '');
  return `<article class="card"><b>${esc(s.id)}</b><p class="who">${esc(s.helper || s.kind)}</p>` +
    `${fig ? `<p class="fig">${fig}</p>` : ''}${s.note ? `<p>${esc(s.note)}</p>` : ''}` +
    `${s.reason ? `<p class="reason" dir="auto">${esc(s.reason)}</p>` : ''}</article>`;
}

function graphHtml(g) {
  const columns = COLUMNS.map(title => {
    const cards = g.steps.filter(s => s.column === title);
    return `<section class="col" aria-label="${title}"><h4>${title}<span>${cards.length}</span></h4>` +
      `${cards.map(card).join('') || '<p class="none">No steps</p>'}</section>`;
  });
  const tone = { finished: 'good', stopped: 'bad' }[g.state];
  return `<div class="graph"><div class="facts"><h3>${esc(g.name)}</h3>${pill(GRAPH_STATE[g.state], tone)}${figures(g.minutes, g.tokens)}</div>` +
    `<div class="board">${columns.join('')}</div></div>`;
}

const noteList = (title, items) => (items.length
  ? `<section><h3>${title}</h3><ul>${items.map(i => `<li dir="auto">${esc(i)}</li>`).join('')}</ul></section>` : '');

function appHtml(app) {
  // Only a web address becomes a link: a record can hold any text.
  if (!app || !app.running || !/^https?:\/\//i.test(app.url)) return '<p class="off">The app is not running</p>';
  return `<a class="open" href="${esc(app.url)}">Open the app: ${esc(app.url)}</a>`;
}

function makeHtml(m) {
  const sum = key => Math.round(m.graphs.reduce((a, g) => a + g[key], 0) * 10) / 10;
  const tone = { done: 'good', 'done with open findings': 'warn', stopped: 'bad' }[m.state];
  const notes = noteList('Assumptions', m.assumptions) + noteList('Open findings', m.openFindings) +
    noteList('Changes and retries', m.changes);
  return `<section class="build"><h2 dir="auto">${esc(m.idea || m.name)}</h2>` +
    `<div class="facts">${pill(m.state.charAt(0).toUpperCase() + m.state.slice(1), tone)}${figures(sum('minutes'), sum('tokens'))}</div>${appHtml(m.app)}` +
    `${m.graphs.map(graphHtml).join('')}${notes ? `<div class="notes">${notes}</div>` : ''}</section>`;
}

function render(model) {
  const body = model.makes.map(makeHtml).join('') +
    (model.graphs.length ? `<section class="build">${model.graphs.map(graphHtml).join('')}</section>` : '');
  return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    `<meta http-equiv="refresh" content="${RELOAD_S}">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<title>Build board</title>\n<style>${CSS}</style>\n</head>\n<body>\n<main>\n<h1>Build board</h1>\n` +
    `${body || '<p class="empty">Nothing is being built. Start with /jspark-forge:make and your idea.</p>'}\n` +
    `<footer>Updated ${clock(model.at)}. This page reloads every ${RELOAD_S} seconds.</footer>\n</main>\n</body>\n</html>\n`;
}

// Never throws: a board that cannot be written must not stop the run that writes it.
function write(dir) {
  try {
    if (!paths.isOwn(dir)) return null;
    const model = collect(dir);
    const file = boardFile(dir);
    if (!model.makes.length && !model.graphs.length && !fs.existsSync(file)) return null;
    fsx.writeAtomic(file, render(model), { sync: false });
    return file;
  } catch { return null; }
}

module.exports = { collect, render, write, changes };
