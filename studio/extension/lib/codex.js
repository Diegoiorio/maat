'use strict';
// Le sessioni di Codex viste dai loro file locali (~/.codex/sessions/AAAA/MM/GG/rollout-*.jsonl), alla pari di
// lib/sessions.js per Claude Code: quale sessione è della task (per cartella di lavoro), il diario, i token, il modello.
// Il formato è interno a Codex e non documentato: tutto tollerante, una riga che non si capisce si salta, mai eccezioni.
// La prima riga è «session_meta» con payload.id e payload.cwd; poi response_item (messaggi, function_call,
// custom_tool_call…), event_msg (token_count, user_message, task_complete…) e turn_context (con il modello).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { L } = require('../media/i18n');

const FEED_MAX = 60;
const READ_CHUNK = 4 * 1024 * 1024;
const HEAD = 256 * 1024;   // di ogni file si guarda solo l'inizio per sapere di chi è
const DAYS = 14;           // cartelle di giorno più recenti da scandire (le sessioni già trovate restano annotate)
const STORE = 'codex-session.json';

function sessionsRoot() {
  if (process.env.MAAT_STUDIO_CODEX_SESSIONS) return process.env.MAAT_STUDIO_CODEX_SESSIONS;
  return path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
}

// Due percorsi della stessa cartella scritti in modo diverso (barre, «\\?\», maiuscole su Windows, barra finale).
function samePath(a, b) {
  const n = p => {
    let s = String(p || '').replace(/^\\\\\?\\/, '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (process.platform === 'win32' || /^[a-zA-Z]:\//.test(s)) s = s.toLowerCase();
    return s;
  };
  return !!a && !!b && n(a) === n(b);
}

const ls = dir => { try { return fs.readdirSync(dir); } catch { return []; } };
const num = re => n => re.test(n);

// I file delle cartelle di giorno più recenti, dal più nuovo. Elenco tenuto 10 secondi.
let listing = { at: 0, root: null, files: [] };
function recentFiles(force = false) {
  const root = sessionsRoot();
  if (!force && listing.root === root && Date.now() - listing.at < 10000) return listing.files;
  const days = [];
  for (const y of ls(root).filter(num(/^\d{4}$/)).sort().reverse()) {
    for (const m of ls(path.join(root, y)).filter(num(/^\d{2}$/)).sort().reverse()) {
      for (const d of ls(path.join(root, y, m)).filter(num(/^\d{2}$/)).sort().reverse()) {
        days.push(path.join(root, y, m, d));
        if (days.length >= DAYS) break;
      }
      if (days.length >= DAYS) break;
    }
    if (days.length >= DAYS) break;
  }
  const files = [];
  for (const d of days) for (const n of ls(d)) if (/^rollout-.*\.jsonl$/.test(n)) {
    const f = path.join(d, n);
    try { files.push({ f, t: fs.statSync(f).mtimeMs }); } catch { /* sparito */ }
  }
  files.sort((a, b) => b.t - a.t);
  listing = { at: Date.now(), root, files };
  return files;
}

function head(f) {
  let fd;
  try {
    fd = fs.openSync(f, 'r');
    const buf = Buffer.alloc(HEAD);
    const n = fs.readSync(fd, buf, 0, HEAD, 0);
    return buf.toString('utf8', 0, n);
  } catch { return ''; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* già chiuso */ } }
}

// id e cartella della sessione dalla prima riga (o, se è troppo lunga, cercandoli nel testo). Si tiene in memoria:
// la prima riga di un file non cambia.
const metas = new Map();
const uuidOf = f => (/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(f) || [])[1] || null;
function meta(f) {
  if (metas.has(f)) return metas.get(f);
  const text = head(f);
  let id = null, cwd = null;
  const nl = text.indexOf('\n');
  try {
    const j = JSON.parse(nl >= 0 ? text.slice(0, nl) : text);
    const p = (j && j.type === 'session_meta' && j.payload) || j || {};
    id = typeof p.id === 'string' ? p.id : null;
    cwd = typeof p.cwd === 'string' ? p.cwd : null;
  } catch { /* riga troppo lunga o diversa: si cerca nel testo */ }
  if (!cwd) { const m = /"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(text); if (m) try { cwd = JSON.parse(m[1]); } catch { /* niente */ } }
  if (!id) id = uuidOf(f);
  const r = { id, cwd };
  if (text.length && (nl >= 0 || cwd)) metas.set(f, r); // un file appena creato si rilegge al prossimo giro
  return r;
}

function readStore(file) { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && j.id && j.file ? j : null; } catch { return null; } }

// La sessione di Codex di una cartella: la più recente con quella cartella di lavoro. contains: un testo che deve
// comparire all'inizio del file (per le bozze, che girano tutte nella cartella principale). store: il file dove
// annotarla, così si ritrova anche quando esce dai giorni scanditi. Ritorna { id, file } o null.
function findSession(cwd, { contains = null, store = null } = {}) {
  try {
    let hit = null;
    const scan = files => { for (const { f, t } of files) {
      const m = meta(f);
      if (!samePath(m.cwd, cwd) || !m.id) continue;
      if (contains && !head(f).includes(contains)) continue;
      return { id: m.id, file: f, t };
    } return null; };
    // l'elenco si tiene 10 secondi; se lì non c'è, si rilegge (una sessione appena nata)
    hit = scan(recentFiles()) || (Date.now() - listing.at > 500 ? scan(recentFiles(true)) : null);
    const kept = store && readStore(store);
    if (kept && fs.existsSync(kept.file)) {
      let kt = 0; try { kt = fs.statSync(kept.file).mtimeMs; } catch { /* niente */ }
      if (!hit || kt > hit.t) return { id: kept.id, file: kept.file };
    }
    if (hit && store && (!kept || kept.id !== hit.id || kept.file !== hit.file)) {
      try { fs.mkdirSync(path.dirname(store), { recursive: true }); fs.writeFileSync(store, JSON.stringify({ id: hit.id, file: hit.file }) + '\n'); } catch { /* sola lettura: si ricerca la prossima volta */ }
    }
    return hit ? { id: hit.id, file: hit.file } : null;
  } catch { return null; }
}
// Dove annotarla per una task: nella sua cartella, accanto a quello che scrivono gli agganci di Claude Code.
const taskStore = wt => path.join(wt, '.maat', 'studio', STORE);

// ---------- lettura del file della sessione ----------
const rel = (cwd, f) => {
  if (!f) return '';
  const r = path.isAbsolute(f) ? path.relative(cwd, f) : f;
  return (r.startsWith('..') ? f : r).split(path.sep).join('/');
};
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const parse = s => { if (s && typeof s === 'object') return s; try { return JSON.parse(s); } catch { return {}; } };

function emptyState(file) {
  return {
    file, offset: 0, rest: '', id: null, usage: null, context: 0, window: 0,
    model: null, started: null, lastAt: null, tools: 0, turns: 0, errors: 0,
    edited: new Set(), feed: [], todos: null, lastSay: null, waitingUser: false,
  };
}
function push(st, item) { st.feed.push(item); if (st.feed.length > FEED_MAX) st.feed.splice(0, st.feed.length - FEED_MAX); }

// Il comando di una chiamata alla shell: ["bash","-lc","…"] o ["powershell","-Command","…"] → l'ultimo pezzo.
function cmdText(c) {
  if (Array.isArray(c)) return c.length >= 3 && /^-(l?c|command)$/i.test(String(c[c.length - 2])) ? String(c[c.length - 1]) : c.join(' ');
  return typeof c === 'string' ? c : '';
}
function patchFiles(text) { const out = []; const re = /^\*\*\* (Add|Update|Delete) File: (.+)$/gm; let m; while ((m = re.exec(String(text || '')))) out.push({ add: m[1] === 'Add', file: m[2].trim() }); return out; }

function toolCall(st, cwd, at, name, args) {
  st.tools++;
  if (name === 'apply_patch' || (args && typeof args.input === 'string' && /\*\*\* Begin Patch/.test(args.input))) {
    const files = patchFiles(typeof args === 'string' ? args : args.input || args.patch);
    if (!files.length) return push(st, { at, kind: 'edit', text: '', verb: L('verbo\u0004Modifica') });
    for (const x of files) { const f = rel(cwd, x.file); st.edited.add(f); push(st, { at, kind: 'edit', text: f, file: f, verb: x.add ? L('Scrive') : L('verbo\u0004Modifica') }); }
    return;
  }
  if (name === 'update_plan' && Array.isArray(args.plan)) {
    st.todos = args.plan.map(x => ({ text: clip(x.step, 160), done: x.status === 'completed', now: x.status === 'in_progress' }));
    return push(st, { at, kind: 'plan', text: `${st.todos.filter(x => x.done).length}/${st.todos.length}`, verb: L('Aggiorna il piano') });
  }
  const cmd = cmdText(args.command !== undefined ? args.command : args.cmd);
  if (cmd || /shell|exec/.test(name)) return push(st, { at, kind: 'run', text: clip(cmd, 140), cmd: clip(cmd, 300), verb: L('Esegue') });
  if (/web_search|search/.test(name)) return push(st, { at, kind: 'web', text: clip(args.query || (args.action && args.action.query), 120), verb: L('Cerca sul web') });
  push(st, { at, kind: 'tool', text: clip(name, 80), verb: L('Usa') });
}

function absorb(st, cwd, j) {
  const at = j.timestamp ? Date.parse(j.timestamp) || null : null;
  if (at) { if (!st.started) st.started = at; st.lastAt = at; }
  const type = j.type, p = j.payload && typeof j.payload === 'object' ? j.payload : j;
  if (type === 'session_meta') { if (typeof p.id === 'string') st.id = p.id; return; }
  if (type === 'turn_context') { if (typeof p.model === 'string') st.model = p.model; return; }
  if (type === 'event_msg') {
    if (p.type === 'token_count' && p.info) {
      const u = p.info.total_token_usage, last = p.info.last_token_usage;
      if (u && typeof u === 'object') st.usage = u; // cumulativo: vale l'ultimo
      if (last && typeof last === 'object') st.context = last.input_tokens || 0;
      if (p.info.model_context_window) st.window = p.info.model_context_window;
    } else if (p.type === 'user_message') {
      if (p.message && String(p.message).trim()) push(st, { at, kind: 'you', verb: L('Tu'), text: clip(p.message, 200) });
      st.turns++; st.waitingUser = false;
    } else if (p.type === 'task_complete' || p.type === 'turn_complete') st.waitingUser = true;
    else if (p.type === 'task_started') st.waitingUser = false;
    return;
  }
  // response_item (o, nei file più vecchi, la voce senza involucro)
  if (j.payload !== undefined && type !== 'response_item') return;
  switch (p.type) {
    case 'message':
      if (p.role === 'assistant') {
        const txt = (Array.isArray(p.content) ? p.content : []).filter(c => c && typeof c.text === 'string').map(c => c.text).join(' ');
        if (txt.trim()) { st.lastSay = clip(txt, 400); push(st, { at, kind: 'say', verb: 'Codex', text: clip(txt, 220) }); }
      }
      return;
    case 'function_call': return toolCall(st, cwd, at, String(p.name || ''), parse(p.arguments));
    case 'custom_tool_call': return toolCall(st, cwd, at, String(p.name || ''), { input: p.input });
    case 'local_shell_call': return toolCall(st, cwd, at, 'shell', { command: (p.action || {}).command });
    case 'web_search_call': return toolCall(st, cwd, at, 'web_search', { action: p.action || {} });
    case 'function_call_output': case 'custom_tool_call_output': {
      const o = parse(p.output);
      const code = o && o.metadata && o.metadata.exit_code;
      if (typeof code === 'number' && code !== 0) st.errors++;
      return;
    }
    default:
  }
}

const cache = new Map();
function update(st, cwd) {
  let size;
  try { size = fs.statSync(st.file).size; } catch { return st; }
  if (size < st.offset) Object.assign(st, emptyState(st.file));
  if (size === st.offset) return st;
  let start = st.offset;
  if (start === 0 && size > READ_CHUNK) { start = size - READ_CHUNK; st.partial = true; }
  let fd;
  try {
    fd = fs.openSync(st.file, 'r');
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = (st.rest + buf.toString('utf8')).split('\n');
    st.rest = lines.pop();
    if (start > 0 && st.offset === 0) lines.shift();
    for (const l of lines) {
      if (!l.trim()) continue;
      const seen = ok => { (st.recent = st.recent || []).push(ok); if (st.recent.length > 40) st.recent.shift(); };
      let j; try { j = JSON.parse(l); } catch { seen(false); continue; }
      try { absorb(st, cwd, j); seen(true); } catch { seen(false); }
    }
    st.offset = size;
  } catch { /* file sparito a metà: si riprova al prossimo giro */ } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* già chiuso */ } }
  return st;
}

// Il riassunto della sessione di Codex della cartella, nella stessa forma di lib/sessions.js read() (più engine).
function read(cwd, opts = {}) {
  try {
    const s = findSession(cwd, opts);
    if (!s) return null;
    let st = cache.get(s.file);
    if (!st) { st = emptyState(s.file); cache.set(s.file, st); }
    update(st, cwd);
    if (!st.lastAt) return null;
    const u = st.usage || {};
    const inAll = u.input_tokens || 0, cached = Math.min(u.cached_input_tokens || 0, inAll), outT = u.output_tokens || 0;
    const window = st.window || 272000;
    return {
      id: st.id || s.id, engine: 'codex', model: st.model,
      started: st.started, lastAt: st.lastAt,
      // l'ingresso di Codex comprende la parte letta dalla cache; il ragionamento è dentro i generati
      tokens: { input: inAll - cached, output: outT, cacheRead: cached, cacheWrite: 0, reasoning: u.reasoning_output_tokens || 0, total: inAll + outT },
      context: st.context, contextPct: Math.min(100, Math.round(st.context * 100 / window)),
      tools: st.tools, turns: st.turns, errors: st.errors,
      edited: [...st.edited].slice(-40), feed: st.feed.slice(-40), todos: st.todos, lastSay: st.lastSay,
      endTurn: st.waitingUser, partial: !!st.partial,
      format: (st.recent || []).length >= 20 && st.recent.filter(x => !x).length * 2 > st.recent.length ? 'unknown' : 'ok',
    };
  } catch { return null; }
}

function _reset() { cache.clear(); metas.clear(); listing = { at: 0, root: null, files: [] }; }

module.exports = { read, findSession, taskStore, sessionsRoot, samePath, _reset };
