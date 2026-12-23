'use strict';
// Le sessioni di Claude Code viste dai loro trascritti locali (~/.claude/projects/<cartella>/<sessione>.jsonl).
// Solo lettura, a pezzi: di ogni file si leggono solo i byte nuovi dall'ultima volta.
// Ne esce: il diario dal vivo (file toccati, comandi, ricerche, frasi di Claude), i token, il riempimento del
// contesto, il piano di Claude (TodoWrite) e l'ora dell'ultima attività.
const fs = require('fs');
const os = require('os');
const path = require('path');

const FEED_MAX = 60;
const READ_CHUNK = 4 * 1024 * 1024; // al primo giro di un trascritto lungo si legge solo la coda

function projectsRoot() {
  if (process.env.MAAT_STUDIO_CLAUDE_PROJECTS) return process.env.MAAT_STUDIO_CLAUDE_PROJECTS;
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(base, 'projects');
}

// Claude Code chiama la cartella del progetto come il percorso, con ogni carattere non alfanumerico sostituito da «-».
// La lettera del disco può essere maiuscola o minuscola: si confronta senza badarci.
function encodeCwd(cwd) { return String(cwd).replace(/[^a-zA-Z0-9]/g, '-'); }

let listing = { at: 0, root: null, names: [] };
function sessionDir(cwd) {
  const root = projectsRoot();
  if (listing.root !== root || Date.now() - listing.at > 10000) {
    let names = [];
    try { names = fs.readdirSync(root); } catch { /* nessuna sessione ancora */ }
    listing = { at: Date.now(), root, names };
  }
  const want = encodeCwd(cwd).toLowerCase();
  const hit = listing.names.find(n => n.toLowerCase() === want);
  return hit ? path.join(root, hit) : null;
}

function latestFile(dir, sessionId) {
  if (!dir) return null;
  if (sessionId) {
    const f = path.join(dir, `${sessionId}.jsonl`);
    return fs.existsSync(f) ? f : null;
  }
  let best = null;
  try {
    for (const n of fs.readdirSync(dir)) {
      if (!n.endsWith('.jsonl')) continue;
      const f = path.join(dir, n);
      const t = fs.statSync(f).mtimeMs;
      if (!best || t > best.t) best = { f, t };
    }
  } catch { return null; }
  return best && best.f;
}

function emptyState(file) {
  return {
    file, offset: 0, rest: '', seenMsg: new Set(),
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    context: 0, model: null, started: null, lastAt: null, tools: 0, turns: 0,
    edited: new Set(), feed: [], todos: null, lastSay: null, errors: 0, waitingUser: false,
  };
}

const rel = (cwd, f) => {
  if (!f) return '';
  const r = path.isAbsolute(f) ? path.relative(cwd, f) : f;
  return (r.startsWith('..') ? f : r).split(path.sep).join('/');
};
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// Una voce del diario da un blocco tool_use.
function toolItem(cwd, c) {
  const i = c.input || {};
  switch (c.name) {
    case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit':
      return { kind: 'edit', text: rel(cwd, i.file_path || i.notebook_path), file: rel(cwd, i.file_path || i.notebook_path), verb: c.name === 'Write' ? 'Scrive' : 'Modifica' };
    case 'Read': return { kind: 'read', text: rel(cwd, i.file_path), file: rel(cwd, i.file_path), verb: 'Legge' };
    case 'Bash': case 'PowerShell': return { kind: 'run', text: clip(i.description || i.command, 140), cmd: clip(i.command, 300), verb: 'Esegue' };
    case 'Grep': case 'Glob': return { kind: 'search', text: clip(i.pattern, 100), verb: 'Cerca' };
    case 'TodoWrite': return { kind: 'plan', text: '', verb: 'Aggiorna il piano' };
    case 'Task': case 'Agent': return { kind: 'agent', text: clip(i.description || i.prompt, 120), verb: 'Delega a un agente' };
    case 'WebFetch': case 'WebSearch': return { kind: 'web', text: clip(i.url || i.query, 120), verb: 'Cerca sul web' };
    case 'Skill': return { kind: 'skill', text: clip(i.skill || i.name, 80), verb: 'Usa la skill' };
    default: return { kind: 'tool', text: clip(c.name, 80), verb: 'Usa' };
  }
}

function push(st, item) {
  st.feed.push(item);
  if (st.feed.length > FEED_MAX) st.feed.splice(0, st.feed.length - FEED_MAX);
}

function absorb(st, cwd, j) {
  const at = j.timestamp ? Date.parse(j.timestamp) : null;
  if (at) { if (!st.started) st.started = at; st.lastAt = at; }
  if (j.type === 'assistant' && j.message) {
    const m = j.message;
    const id = m.id || j.requestId || j.uuid;
    if (m.usage && id && !st.seenMsg.has(id)) {
      st.seenMsg.add(id);
      const u = m.usage;
      st.tokens.input += u.input_tokens || 0;
      st.tokens.output += u.output_tokens || 0;
      st.tokens.cacheRead += u.cache_read_input_tokens || 0;
      st.tokens.cacheWrite += u.cache_creation_input_tokens || 0;
      if (!j.isSidechain) {
        st.context = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        st.turns++;
      }
      if (m.model && !j.isSidechain) st.model = m.model;
    }
    if (j.isSidechain) return; // gli agenti delegati contano nei token, non nel diario
    for (const c of m.content || []) {
      if (c.type === 'tool_use') {
        st.tools++;
        const it = toolItem(cwd, c);
        if (c.name === 'TodoWrite' && Array.isArray((c.input || {}).todos)) {
          st.todos = c.input.todos.map(x => ({ text: clip(x.content || x.activeForm, 160), done: x.status === 'completed', now: x.status === 'in_progress' }));
          const d = st.todos.filter(x => x.done).length;
          it.text = `${d}/${st.todos.length} fatti`;
        }
        if (it.kind === 'edit' && it.file) st.edited.add(it.file);
        push(st, { at, ...it });
      } else if (c.type === 'text' && c.text && c.text.trim()) {
        st.lastSay = clip(c.text, 400);
        push(st, { at, kind: 'say', verb: 'Claude', text: clip(c.text, 220) });
      }
    }
    st.waitingUser = m.stop_reason === 'end_turn';
  } else if (j.type === 'user' && j.message && !j.isSidechain) {
    const content = j.message.content;
    if (typeof content === 'string' || (Array.isArray(content) && content.some(c => c.type === 'text'))) {
      const txt = typeof content === 'string' ? content : content.filter(c => c.type === 'text').map(c => c.text).join(' ');
      if (txt && !/^<(command|local-command|system)/.test(txt.trim())) push(st, { at, kind: 'you', verb: 'Tu', text: clip(txt, 200) });
      st.waitingUser = false;
    }
    if (Array.isArray(content)) for (const c of content) if (c.type === 'tool_result' && c.is_error) st.errors++;
  }
}

const cache = new Map(); // file → stato

function update(st, cwd) {
  let size;
  try { size = fs.statSync(st.file).size; } catch { return st; }
  if (size < st.offset) { const fresh = emptyState(st.file); Object.assign(st, fresh); }
  if (size === st.offset) return st;
  let start = st.offset;
  if (start === 0 && size > READ_CHUNK) { start = size - READ_CHUNK; st.partial = true; }
  const fd = fs.openSync(st.file, 'r');
  try {
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    let text = st.rest + buf.toString('utf8');
    const lines = text.split('\n');
    st.rest = lines.pop(); // riga a metà: si finisce al prossimo giro
    if (start > 0 && st.offset === 0) lines.shift(); // la prima riga della coda è tagliata
    for (const l of lines) {
      if (!l.trim()) continue;
      let j; try { j = JSON.parse(l); } catch { continue; }
      absorb(st, cwd, j);
    }
  } finally { fs.closeSync(fd); }
  st.offset = size;
  return st;
}

// Il riassunto della sessione più recente nella cartella (o di quella indicata), per il pannello.
function read(cwd, { sessionId = null } = {}) {
  const file = latestFile(sessionDir(cwd), sessionId);
  if (!file) return null;
  let st = cache.get(file);
  if (!st) { st = emptyState(file); cache.set(file, st); }
  update(st, cwd);
  if (!st.lastAt) return null;
  const window = /\[1m\]|-1m\b/.test(st.model || '') ? 1000000 : 200000;
  return {
    id: path.basename(file, '.jsonl'),
    model: st.model,
    started: st.started, lastAt: st.lastAt,
    tokens: { ...st.tokens, total: st.tokens.input + st.tokens.output + st.tokens.cacheRead + st.tokens.cacheWrite },
    context: st.context, contextPct: Math.min(100, Math.round(st.context * 100 / window)),
    tools: st.tools, turns: st.turns, errors: st.errors,
    edited: [...st.edited].slice(-40),
    feed: st.feed.slice(-40),
    todos: st.todos,
    lastSay: st.lastSay,
    endTurn: st.waitingUser,
    partial: !!st.partial,
  };
}

function _reset() { cache.clear(); listing = { at: 0, root: null, names: [] }; }

module.exports = { read, encodeCwd, sessionDir, projectsRoot, _reset };
