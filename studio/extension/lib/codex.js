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
// il giorno locale, come lib/usage.js
const dayKey = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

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
  let id = null, cwd = null, sub = false;
  const nl = text.indexOf('\n');
  try {
    const j = JSON.parse(nl >= 0 ? text.slice(0, nl) : text);
    const p = (j && j.type === 'session_meta' && j.payload) || j || {};
    id = typeof p.id === 'string' ? p.id : null;
    cwd = typeof p.cwd === 'string' ? p.cwd : null;
    sub = !!(p.source && typeof p.source === 'object' && p.source.subagent);
  } catch { /* riga troppo lunga o diversa: si cerca nel testo */ }
  if (!sub && /"source"\s*:\s*\{\s*"subagent"/.test(nl >= 0 ? text.slice(0, nl) : text)) sub = true;
  if (!cwd) { const m = /"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(text); if (m) try { cwd = JSON.parse(m[1]); } catch { /* niente */ } }
  if (!id) id = uuidOf(f);
  // l'ora di avvio: quella della prima riga, altrimenti quella nel nome del file (ora locale), altrimenti nessuna
  let start = null;
  const ts = /"timestamp"\s*:\s*"([^"]+)"/.exec(nl >= 0 ? text.slice(0, nl) : text);
  if (ts) start = Date.parse(ts[1]) || null;
  if (!start) { const m = /rollout-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(path.basename(f)); if (m) start = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime(); }
  const r = { id, cwd, start, sub };
  if (text.length && (nl >= 0 || cwd)) metas.set(f, r); // un file appena creato si rilegge al prossimo giro
  return r;
}

// Il file dove è annotata la sessione di una task o di una bozza: { id, file } quando è nota (da allora non cambia
// più), { since } dall'avvio di una sessione nuova finché Codex non ha scritto il suo file.
function readStore(file) { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j === 'object' && (typeof j.id === 'string' || typeof j.since === 'number') ? j : null; } catch { return null; } }
function writeStore(file, j) { try { require('./studio').writeMeta(file, JSON.stringify(j) + '\n'); return true; } catch { return false; } }
// All'avvio di una sessione nuova (non ripresa): da qui la sessione della task è la prima che Codex apre in quella
// cartella dopo quest'ora. Toglie l'annotazione precedente: la sessione di prima non è più quella della task.
function markStart(store, at = Date.now()) { return writeStore(store, { since: at }); }
// La scelta esplicita dell'utente (o un'associazione certa): si annota e non si sostituisce più.
function annotate(store, s, since = null) { return writeStore(store, { id: s.id, file: s.file || null, ...(since ? { since } : {}) }); }

const SLACK = 60000;          // l'ora di avvio annotata e quella scritta da Codex possono differire di poco
const WINDOW = 15 * 60000;    // la sessione deve nascere entro un quarto d'ora dall'avvio
const TIE = 5000;             // due sessioni nate a meno di così l'una dall'altra: non si sa quale sia

// Tutte le sessioni di una cartella fra quelle dei giorni scanditi, dalla più vecchia. contains: un testo che deve
// comparire all'inizio del file (per le bozze, che girano tutte nella cartella principale).
function candidates(cwd, { contains = null } = {}) {
  try {
    const scan = files => files.map(({ f, t }) => ({ f, t, m: meta(f) }))
      .filter(x => x.m.id && !x.m.sub && samePath(x.m.cwd, cwd) && (!contains || head(x.f).includes(contains)))
      .map(x => ({ id: x.m.id, file: x.f, start: x.m.start || x.t, t: x.t }));
    // l'elenco si tiene 10 secondi; se lì non c'è, si rilegge (una sessione appena nata)
    let list = scan(recentFiles());
    if (!list.length && Date.now() - listing.at > 500) list = scan(recentFiles(true));
    return list.sort((a, b) => a.start - b.start);
  } catch { return []; }
}

// La sessione di Codex di una task o di una bozza, solo se certa. Ritorna { id, file } o null.
// - annotata in store: quella, sempre (una sessione nata dopo nella stessa cartella non la sostituisce);
// - avvio annotato (since): la prima sessione della cartella nata dopo l'avvio, entro WINDOW; poi la si annota;
// - nessun avvio annotato (task di versioni precedenti): solo se nella cartella ce n'è una sola.
// Due candidate nate quasi insieme, o più sessioni senza avvio annotato: null, e chi riprende chiede all'utente.
function findSession(cwd, { contains = null, store = null } = {}) {
  try {
    const kept = store && readStore(store);
    if (kept && kept.id) {
      if (kept.file && fs.existsSync(kept.file)) return { id: kept.id, file: kept.file };
      // il file si è spostato o non era annotato: lo si ritrova per id; se manca, l'id resta comunque quello
      const again = recentFiles().find(({ f }) => meta(f).id === kept.id);
      if (again && store) annotate(store, { id: kept.id, file: again.f }, kept.since);
      return { id: kept.id, file: again ? again.f : null };
    }
    const list = candidates(cwd, { contains });
    let pick = null;
    if (kept && kept.since) {
      const win = list.filter(c => c.start >= kept.since - SLACK && c.start <= kept.since + WINDOW);
      if (win.length && !(win[1] && win[1].start - win[0].start < TIE)) pick = win[0];
    } else if (list.length === 1) pick = list[0];
    if (!pick) return null;
    if (store) annotate(store, pick, kept && kept.since);
    return { id: pick.id, file: pick.file };
  } catch { return null; }
}

// La sessione annotata per una task non c'è più (file annotato sparito, e non si ritrova per id): riprenderla
// fallirebbe nel terminale, dopo. Solo quando lo si può dire: senza la cartella delle sessioni non si giudica.
function sessionGone(store) {
  try {
    const kept = store && readStore(store);
    if (!kept || !kept.id || !kept.file || fs.existsSync(kept.file)) return false;
    fs.readdirSync(sessionsRoot());
    return !recentFiles(true).some(({ f }) => meta(f).id === kept.id);
  } catch { return false; }
}

// Il primo messaggio dell'utente in una sessione (per riconoscerla in un elenco), dall'inizio del file.
function firstAsk(f) {
  for (const l of head(f).split('\n').slice(0, 400)) {
    if (!l.includes('user_message') && !l.includes('UserMessage')) continue;
    try { const j = JSON.parse(l); const p = j.payload || {}; if (p.type === 'user_message' && p.message) return clip(p.message, 120); const u = userText(p); if (u) return clip(u, 120); } catch { /* riga tagliata */ }
  }
  return '';
}
// Il testo di un messaggio dell'utente nel formato nuovo: event_msg item_completed con item.type UserMessage.
function userText(p) {
  const it = p && p.type === 'item_completed' && p.item && typeof p.item === 'object' ? p.item : null;
  if (!it || !/^user_?message$/i.test(String(it.type || ''))) return '';
  if (typeof it.message === 'string') return it.message;
  if (typeof it.text === 'string') return it.text;
  const parts = Array.isArray(it.content) ? it.content : [];
  return parts.map(x => (x && (x.text || x.input_text)) || '').filter(Boolean).join(' ');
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
    edited: new Set(), feed: [], todos: null, lastSay: null, waitingUser: false, split: {}, counted: 0,
    open: new Map(), approval: null, // chiamate senza esito (call_id → voce); approval_policy del turno
  };
}
// come lib/sessions.js: un tuo messaggio dopo un piano tutto spuntato lo fa scadere
function push(st, item) { if (item.kind === 'you' && st.todos && st.todos.length && st.todos.every(x => x.done)) st.todos = null; st.feed.push(item); if (st.feed.length > FEED_MAX) st.feed.splice(0, st.feed.length - FEED_MAX); return item; }
// Una richiesta di permesso elevato (fuori dalla sandbox) è scritta dentro la chiamata stessa: Codex aspetta la tua
// approvazione nel terminale. Negli argomenti di shell_command o nel codice di exec (custom_tool_call).
function escalation(args) {
  const raw = typeof args === 'string' ? args : args && typeof args.input === 'string' ? args.input : '';
  const obj = args && typeof args === 'object' ? args : {};
  const esc = obj.sandbox_permissions === 'require_escalated' || obj.with_escalated_permissions === true || /require_escalated/.test(raw);
  if (!esc) return null;
  let j = typeof obj.justification === 'string' ? obj.justification : '';
  if (!j) { const m = /justification["']?\s*:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/.exec(raw); if (m) { try { j = JSON.parse(m[1].replace(/^'|'$/g, '"')); } catch { j = m[1].slice(1, -1); } } }
  return { escalated: true, justification: clip(j, 300) };
}
// il comando dentro il codice di exec: tools.exec_command({command: "…"}) o cmd
function execCommand(code) {
  const m = /\b(?:command|cmd)["']?\s*:\s*(\[[^\]]*\]|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`)/.exec(String(code || ''));
  if (!m) return '';
  let v = m[1];
  if (v[0] === '[') { try { return cmdText(JSON.parse(v)); } catch { return v; } }
  v = v.slice(1, -1);
  try { return JSON.parse(`"${v.replace(/"/g, '\\"')}"`); } catch { return v; }
}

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
    let last = null;
    for (const x of files) { const f = rel(cwd, x.file); st.edited.add(f); last = push(st, { at, kind: 'edit', text: f, file: f, verb: x.add ? L('Scrive') : L('verbo\u0004Modifica') }); }
    return last;
  }
  if (name === 'update_plan' && Array.isArray(args.plan)) {
    st.todos = args.plan.map(x => ({ text: clip(x.step, 160), done: x.status === 'completed', now: x.status === 'in_progress' }));
    return push(st, { at, kind: 'plan', text: `${st.todos.filter(x => x.done).length}/${st.todos.length}`, verb: L('Aggiorna il piano') });
  }
  if (/^(wait|write_stdin)$/.test(name)) return push(st, { at, kind: 'run', text: '', verb: L('Aspetta l\'esito del comando in corso') });
  if (name === 'wait_agent' || name === 'list_agents') return push(st, { at, kind: 'agent', text: '', verb: L('Aspetta i sotto-agenti') });
  if (name === 'spawn_agent') return push(st, { at, kind: 'agent', text: clip(args.task_name || args.name || args.message || args.prompt, 120), verb: L('Avvia un sotto-agente') });
  const cmd = cmdText(args.command !== undefined ? args.command : args.cmd) || (typeof args.input === 'string' ? execCommand(args.input) : '');
  if (cmd || /shell|exec/.test(name)) return push(st, { at, kind: 'run', text: clip(cmd, 140), cmd: clip(cmd, 300), verb: L('Esegue') });
  if (/web_search|search/.test(name)) return push(st, { at, kind: 'web', text: clip(args.query || (args.action && args.action.query), 120), verb: L('Cerca sul web') });
  push(st, { at, kind: 'tool', text: clip(name, 80), verb: L('Usa') });
}

function absorb(st, cwd, j) {
  const at = j.timestamp ? Date.parse(j.timestamp) || null : null;
  if (at) { if (!st.started) st.started = at; st.lastAt = at; }
  const type = j.type, p = j.payload && typeof j.payload === 'object' ? j.payload : j;
  if (type === 'session_meta') { if (typeof p.id === 'string') st.id = p.id; return; }
  if (type === 'turn_context') { if (typeof p.model === 'string') st.model = p.model; if (typeof p.approval_policy === 'string') st.approval = p.approval_policy; return; }
  if (type === 'event_msg') {
    if (p.type === 'token_count' && p.info) {
      const u = p.info.total_token_usage, last = p.info.last_token_usage;
      if (u && typeof u === 'object') {
        st.usage = u; // cumulativo: vale l'ultimo
        // la crescita fra un conteggio e il successivo va nel giorno e nel modello di quel momento
        const tot = (u.input_tokens || 0) + (u.output_tokens || 0);
        if (tot > st.counted) { const k = `${at ? dayKey(at) : '?'}|${st.model || ''}`; st.split[k] = (st.split[k] || 0) + tot - st.counted; st.counted = tot; }
      }
      if (last && typeof last === 'object') st.context = last.input_tokens || 0;
      if (p.info.model_context_window) st.window = p.info.model_context_window;
    } else if (p.type === 'user_message') {
      if (p.message && String(p.message).trim()) push(st, { at, kind: 'you', verb: L('Tu'), text: clip(p.message, 200) });
      st.turns++; st.waitingUser = false; st.halt = null;
    } else if (p.type === 'item_completed' && userText(p)) {
      push(st, { at, kind: 'you', verb: L('Tu'), text: clip(userText(p), 200) });
      st.turns++; st.waitingUser = false; st.halt = null;
    } else if (p.type === 'task_complete' || p.type === 'turn_complete') { st.waitingUser = true; st.halt = null; st.open.clear(); }
    else if (p.type === 'task_started') { st.waitingUser = false; st.halt = null; }
    // errore (anche il limite d'uso) o turno interrotto (Esc): Codex si ferma e aspetta te
    else if (p.type === 'error') { const txt = String(p.message || p.error || 'error'); st.halt = { kind: /limit|quota|rate/i.test(txt) ? 'limit' : 'error', at, text: clip(txt, 300) }; st.open.clear(); }
    else if (p.type === 'turn_aborted') { st.halt = { kind: 'interrupted', at, text: '' }; st.open.clear(); }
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
    case 'function_call': case 'custom_tool_call': case 'local_shell_call': case 'web_search_call': {
      const args = p.type === 'function_call' ? parse(p.arguments) : p.type === 'custom_tool_call' ? { input: p.input } : p.type === 'local_shell_call' ? { command: (p.action || {}).command } : { action: p.action || {} };
      const name = p.type === 'local_shell_call' ? 'shell' : p.type === 'web_search_call' ? 'web_search' : String(p.name || '');
      const it = toolCall(st, cwd, at, name, args);
      // in corso finché non arriva l'esito con lo stesso call_id (un comando lungo, i test, un sotto-agente)
      const id = p.call_id || p.id;
      if (id && it && p.type !== 'web_search_call') { st.open.set(id, { id, at, kind: it.kind, verb: it.verb, text: it.text || '', cmd: it.cmd || '', tool: name, ...(escalation(args) || {}) }); if (st.open.size > 30) st.open.delete(st.open.keys().next().value); }
      return;
    }
    case 'function_call_output': case 'custom_tool_call_output': case 'local_shell_call_output': {
      if (p.call_id) st.open.delete(p.call_id);
      const o = parse(p.output);
      const code = o && o.metadata && o.metadata.exit_code;
      const txt = typeof p.output === 'string' ? p.output : o && typeof o.output === 'string' ? o.output : '';
      const m = /^Exit code:\s*(-?\d+)/m.exec(txt);
      if ((typeof code === 'number' && code !== 0) || (m && Number(m[1]) !== 0)) st.errors++;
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
    if (!s || !s.file) return null;
    let st = cache.get(s.file);
    if (!st) { st = emptyState(s.file); if (cache.size >= 200) cache.delete(cache.keys().next().value); } else cache.delete(s.file);
    cache.set(s.file, st); // al più 200 sessioni in memoria, le meno usate di recente escono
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
      endTurn: st.waitingUser, halt: st.halt || null, partial: !!st.partial,
      // la chiamata aperta più recente (comando, sotto-agente), con l'eventuale richiesta di permesso elevato
      running: st.open.size ? (({ at, kind, verb, text, cmd, tool, escalated, justification }) => ({ at, kind, verb, text, cmd, tool, escalated: !!escalated, justification: justification || '' }))([...st.open.values()].pop()) : null,
      openTools: st.open.size, openAgents: [...st.open.values()].filter(x => x.kind === 'agent').length,
      approval: st.approval,
      // token per «giorno|modello» (giorno locale AAAA-MM-GG; «?» senza ora): completi solo se il file è letto tutto
      split: { ...st.split },
      format: (st.recent || []).length >= 20 && st.recent.filter(x => !x).length * 2 > st.recent.length ? 'unknown' : 'ok',
    };
  } catch { return null; }
}

function _reset() { cache.clear(); metas.clear(); listing = { at: 0, root: null, files: [] }; }

module.exports = { read, findSession, sessionGone, candidates, firstAsk, markStart, annotate, readStore, taskStore, sessionsRoot, samePath, _reset };
