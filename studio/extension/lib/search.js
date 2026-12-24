'use strict';
// Ricerca nelle conversazioni: le parole dette (tu e l'agente) nelle sessioni di tutte le task di un progetto, anche
// quelle già unite finché il loro trascritto c'è, e nelle specifiche. «Dove abbiamo deciso il formato delle date?»
// Gira nell'estensione, mai nel pannello, e niente esce dal computer: si leggono solo i trascritti locali.
// - Solo testo: le richieste dell'utente e le risposte dell'agente; mai l'uscita degli strumenti né i comandi.
// - Indice in memoria per file di sessione, valido finché dimensione e data non cambiano; un file cresciuto si legge
//   solo dal punto dove si era arrivati (i trascritti si allungano in coda). Memoria e risultati hanno un tetto.
// - Parole senza maiuscole né accenti (NFD, segni diacritici tolti); una parola trova anche le sue varianti più comuni
//   («formato» → «formati», «data» → «date»). In testa i turni con più parole trovate, poi i più recenti.
const fs = require('fs');
const path = require('path');
const SS = require('./sessions');
const CX = require('./codex');
const TL = require('./timeline');

const MAX_DOC = 3000;              // caratteri tenuti di ogni messaggio
const MAX_DOCS_FILE = 2000;        // messaggi tenuti per file (gli ultimi)
const MAX_FILES_TURN = 40;         // file toccati tenuti per turno
const FIRST_READ = 24 * 1024 * 1024; // di un trascritto più grande, al primo giro, si legge la coda
const BUDGET = 40 * 1000 * 1000;   // caratteri in memoria per tutto l'indice (testo e forma normalizzata)
const MAX_FILES = 300;             // file tenuti in memoria
const LIMIT = 30, MAX_LIMIT = 100; // risultati
const MAX_TERMS = 8;
const SPEC_REL = '.maat/studio/spec.md';

const STOP = new Set(('il lo la i gli le un uno una di da del dello della dei degli delle al allo alla ai agli alle dal dalla dai dalle nel nello nella nei negli nelle sul sulla sui sulle con per tra fra e ed o od ma se che chi cui non si ci ne mi ti vi a in è e\' come dove quando perche perché cosa quale quali questo questa questi queste quello quella abbiamo avete hanno ho hai ha sono sei siamo siete era'
  + ' the a an of to in on at for and or but is are was were be been it this that these those with from by as we you i how where when why what which did do does have has').split(/\s+/));

const fold = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const isWord = c => !!c && /[\p{L}\p{N}]/u.test(c);
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const rel = (cwd, f) => {
  if (!f) return '';
  const r = path.isAbsolute(String(f)) && cwd ? path.relative(cwd, f) : String(f);
  return (r.startsWith('..') ? String(f) : r).split(path.sep).join('/');
};

// Le parole della ricerca, normalizzate; le parole vuote («il», «dove», «the»…) contano solo se non c'è altro.
function queryTerms(q) {
  const all = [...new Set(fold(q).split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 2))];
  const real = all.filter(w => !STOP.has(w));
  return (real.length ? real : all).slice(0, MAX_TERMS);
}
// La radice con cui si cerca: senza l'ultima vocale, per le parole di almeno 4 lettere (singolare/plurale, maschile/femminile).
const stem = w => (w.length >= 4 && /[aeiou]$/.test(w) ? w.slice(0, -1) : w);

// Dove compare una parola in un testo normalizzato, solo a inizio di parola: [indice…].
function findAll(norm, term, max = 50) {
  const s = stem(term), out = [];
  for (let i = norm.indexOf(s); i >= 0 && out.length < max; i = norm.indexOf(s, i + 1)) if (i === 0 || !isWord(norm[i - 1])) out.push(i);
  return out;
}
const matches = (norm, terms) => terms.filter(t => findAll(norm, t, 1).length);

// ---------- indice dei file di sessione ----------
const cache = new Map(); // file → voce (l'ordine fa da «usato di recente»)
const total = () => { let n = 0; for (const e of cache.values()) n += e.chars; return n; };
const counters = { reads: 0, bytes: 0 };

function fresh(file, engine, cwd) { return { file, engine, cwd, size: 0, mtime: 0, offset: 0, partial: false, turns: [], cur: -1, docs: [], chars: 0 }; }

function addDoc(e, role, text, at) {
  const t = clip(text, MAX_DOC);
  if (!t) return;
  if (e.cur < 0) { e.turns.push({ at, files: [] }); e.cur = e.turns.length - 1; }
  const d = { t: e.cur, role, at, text: t, norm: fold(t) };
  e.docs.push(d);
  e.chars += d.text.length + d.norm.length;
}
function addFile(e, at, f) {
  if (!f) return;
  if (e.cur < 0) { e.turns.push({ at, files: [] }); e.cur = e.turns.length - 1; }
  const tr = e.turns[e.cur];
  if (!tr.files.includes(f) && tr.files.length < MAX_FILES_TURN) tr.files.push(f);
}
const newTurn = (e, at) => { e.turns.push({ at, files: [] }); e.cur = e.turns.length - 1; };

function claudeLine(e, j) {
  const at = j.timestamp ? Date.parse(j.timestamp) || null : null;
  // i turni cominciano dove li fa cominciare la cronologia: lo stesso riconoscimento del messaggio dell'utente
  const p = TL.claudePrompt(j);
  if (p !== null) {
    newTurn(e, at);
    const c = j.message.content;
    const full = typeof c === 'string' ? c : c.filter(x => x && x.type === 'text').map(x => x.text).join(' ');
    addDoc(e, 'user', /<command-name>/.test(full) ? p : full, at);
    return;
  }
  if (j.type !== 'assistant' || !j.message || j.isSidechain) return; // i risultati degli strumenti e gli agenti delegati no
  for (const c of Array.isArray(j.message.content) ? j.message.content : []) {
    if (!c) continue;
    if (c.type === 'text' && c.text && c.text.trim()) addDoc(e, 'assistant', c.text, at);
    else if (c.type === 'tool_use' && ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(c.name)) { const i = c.input || {}; addFile(e, at, rel(e.cwd, i.file_path || i.notebook_path)); }
  }
}

function codexLine(e, j) {
  const at = j.timestamp ? Date.parse(j.timestamp) || null : null;
  const p = j.payload && typeof j.payload === 'object' ? j.payload : null;
  if (!p) return;
  if (j.type === 'event_msg' && p.type === 'user_message') { newTurn(e, at); addDoc(e, 'user', p.message, at); return; }
  if (j.type !== 'response_item') return;
  if (p.type === 'message' && p.role === 'assistant') {
    const txt = (Array.isArray(p.content) ? p.content : []).filter(c => c && typeof c.text === 'string').map(c => c.text).join(' ');
    if (txt.trim()) addDoc(e, 'assistant', txt, at);
  } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
    let input = p.input;
    if (input === undefined) { try { const a = JSON.parse(p.arguments); input = a && (a.input || a.patch); } catch { input = ''; } }
    const re = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm; let m;
    while ((m = re.exec(String(input || '')))) addFile(e, at, rel(e.cwd, m[1].trim()));
  }
}

function trim(e) {
  if (e.docs.length <= MAX_DOCS_FILE) return;
  const drop = e.docs.splice(0, e.docs.length - MAX_DOCS_FILE);
  for (const d of drop) e.chars -= d.text.length + d.norm.length;
  e.partial = true;
}
function forget(file) { cache.delete(file); }
function enforce() {
  let n = total(); // i più vecchi (meno usati di recente) per primi
  for (const [f, e] of cache) { if (n <= BUDGET && cache.size <= MAX_FILES) break; n -= e.chars; forget(f); }
}

// L'indice di un file di sessione: dalla memoria se il file non è cambiato; se è cresciuto, solo la parte nuova.
function indexFile(file, engine, cwd) {
  let st;
  try { st = fs.statSync(file); } catch { forget(file); return null; }
  let e = cache.get(file);
  if (e && e.size === st.size && e.mtime === st.mtimeMs && e.engine === engine) { cache.delete(file); cache.set(file, e); return e; }
  if (e && (st.size < e.offset || e.engine !== engine)) { forget(file); e = null; } // riscritto da capo: si rifà
  if (!e) e = fresh(file, engine, cwd);
  let start = e.offset;
  if (start === 0 && st.size > FIRST_READ) { start = st.size - FIRST_READ; e.partial = true; }
  const len = st.size - start;
  if (len > 0) {
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, len, start); } finally { fs.closeSync(fd); }
    counters.reads++; counters.bytes += len;
    const last = buf.lastIndexOf(0x0a);
    // solo righe intere: una riga a metà si legge la prossima volta, dall'inizio
    const body = last >= 0 ? buf.subarray(0, last + 1).toString('utf8') : '';
    const lines = body.split('\n');
    if (start > 0 && e.offset === 0) lines.shift(); // la prima riga della coda è tagliata
    const line = engine === 'codex' ? codexLine : claudeLine;
    for (const l of lines) {
      if (!l.trim()) continue;
      let j; try { j = JSON.parse(l); } catch { continue; }
      if (!j || typeof j !== 'object') continue;
      try { line(e, j); } catch { /* formato interno al programma: la riga si salta */ }
    }
    e.offset = start + (last >= 0 ? last + 1 : 0);
  }
  e.size = st.size; e.mtime = st.mtimeMs;
  trim(e);
  cache.delete(file); cache.set(file, e);
  enforce();
  return e;
}

// I trascritti di una task: per Claude Code tutti quelli della sua cartella di sessioni (anche le sessioni precedenti),
// per Codex quello annotato e quelli dei giorni recenti nati nella sua cartella.
function sessionFiles(t) {
  if (!t || !t.worktree) return [];
  try {
    if (t.engine === 'codex') {
      const out = new Set();
      const s = CX.readStore(CX.taskStore(t.worktree));
      if (s && s.file && fs.existsSync(s.file)) out.add(s.file);
      for (const c of CX.candidates(t.worktree)) out.add(c.file);
      return [...out].map(file => ({ file, engine: 'codex' }));
    }
    const dir = SS.sessionDir(t.worktree);
    if (!dir) return [];
    return fs.readdirSync(dir).filter(n => n.endsWith('.jsonl')).map(n => ({ file: path.join(dir, n), engine: 'claude' }));
  } catch { return []; }
}

// ---------- specifiche ----------
const specCache = new Map(); // chiave → paragrafi
function specDocs(key, text) {
  const hit = specCache.get(key);
  if (hit) return hit;
  const docs = String(text || '').split(/\r?\n\s*\r?\n/).map(s => clip(s, MAX_DOC)).filter(Boolean).slice(0, 400).map(s => ({ text: s, norm: fold(s) }));
  specCache.set(key, docs);
  if (specCache.size > 200) specCache.delete(specCache.keys().next().value);
  return docs;
}
const draftTitle = d => { const m = d.spec && /^#\s+(.+)$/m.exec(d.spec); return clip((m && m[1]) || (d.fields && d.fields.title) || String(d.free || '').split('\n')[0].replace(/^#+\s*/, ''), 120); };
function specSources(p) {
  const out = [];
  for (const d of p.drafts || []) {
    if (d.st === 'task') continue; // la specifica è nella task
    const text = d.spec || d.free || '';
    if (text) out.push({ draft: d.id, title: draftTitle(d), at: d.updated || null, docs: specDocs(`d:${d.id}:${d.updated}:${text.length}`, text) });
  }
  for (const t of p.tasks || []) {
    if (!t.worktree || !t.hasSpec) continue;
    const f = path.join(t.worktree, ...SPEC_REL.split('/'));
    let st; try { st = fs.statSync(f); } catch { continue; }
    const key = `${f}:${st.mtimeMs}:${st.size}`;
    let docs = specCache.get(key);
    if (!docs) { try { docs = specDocs(key, fs.readFileSync(f, 'utf8')); } catch { continue; } }
    out.push({ task: t.id, title: t.title, merged: t.st === 'merged', at: st.mtimeMs, docs });
  }
  return out;
}

// ---------- estratto con le parole evidenziate ----------
// Il testo normalizzato con, per ogni suo carattere, la posizione nel testo originale.
function mapped(text) {
  let norm = ''; const idx = [];
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i));
    const f = fold(ch);
    for (let u = 0; u < f.length; u++) { norm += f[u]; idx.push(i); }
    i += ch.length;
  }
  idx.push(text.length);
  return { norm, idx };
}
// [{ t, hl }]: i pezzi dell'estratto (width caratteri intorno alla prima parola trovata), hl per le parole trovate.
function snippet(text, terms, width = 180) {
  const { norm, idx } = mapped(text);
  const ranges = [];
  for (const term of terms) for (const k of findAll(norm, term)) {
    let a = idx[k], b = idx[Math.min(idx.length - 1, k + stem(term).length)];
    while (b < text.length && isWord(text[b])) b++; // fino alla fine della parola
    ranges.push([a, b]);
  }
  ranges.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const r of ranges) { const l = merged[merged.length - 1]; if (l && r[0] <= l[1]) l[1] = Math.max(l[1], r[1]); else merged.push([...r]); }
  const first = merged[0] ? merged[0][0] : 0;
  let s = Math.max(0, first - Math.round(width / 3));
  let end = Math.min(text.length, s + width);
  s = Math.max(0, end - width);
  if (s > 0) { const sp = text.indexOf(' ', s); if (sp > 0 && sp < first) s = sp + 1; }
  if (end < text.length) { const sp = text.lastIndexOf(' ', end); if (sp > s && sp > (merged[0] ? merged[0][1] : 0)) end = sp; }
  const parts = [];
  if (s > 0) parts.push({ t: '…', hl: false });
  let at = s;
  for (const [a, b] of merged) {
    if (b <= s || a >= end) continue;
    const x = Math.max(a, s), y = Math.min(b, end);
    if (x > at) parts.push({ t: text.slice(at, x), hl: false });
    parts.push({ t: text.slice(x, y), hl: true });
    at = y;
  }
  if (at < end) parts.push({ t: text.slice(at, end), hl: false });
  if (end < text.length) parts.push({ t: '…', hl: false });
  return parts;
}

// ---------- ricerca ----------
const tick = () => new Promise(r => setImmediate(r));

// Cerca q nelle conversazioni e nelle specifiche dei progetti dati (dal modello del pannello).
// Ritorna { q, terms, hits, total, truncated, ms }; ogni risultato:
// { kind: 'turn' | 'spec', project, projectName, task, draft, title, merged, at, turn, role, snippet, files, matched, of }.
async function search(projects, q, { limit = LIMIT } = {}) {
  const t0 = Date.now();
  limit = Math.max(1, Math.min(MAX_LIMIT, Number(limit) || LIMIT));
  const terms = queryTerms(q);
  if (!terms.length || fold(q).replace(/[^\p{L}\p{N}]/gu, '').length < 3) return { q, terms, hits: [], total: 0, truncated: false, ms: 0 };
  const need = terms.length <= 2 ? 1 : Math.ceil(terms.length / 2);
  const units = [];
  for (const p of projects || []) {
    if (!p) continue;
    for (const t of p.tasks || []) {
      for (const sf of sessionFiles(t)) {
        let e = null;
        try { e = indexFile(sf.file, sf.engine, t.worktree); } catch { forget(sf.file); } // illeggibile: si salta
        await tick(); // il resto dell'estensione intanto risponde
        if (!e) continue;
        const byTurn = new Map();
        for (const d of e.docs) {
          const m = matches(d.norm, terms);
          if (!m.length) continue;
          let u = byTurn.get(d.t);
          if (!u) { u = { found: new Set(), best: null, bestN: 0 }; byTurn.set(d.t, u); }
          for (const x of m) u.found.add(x);
          if (m.length > u.bestN) { u.best = d; u.bestN = m.length; }
        }
        for (const [ti, u] of byTurn) {
          if (u.found.size < need) continue;
          const tr = e.turns[ti] || { at: null, files: [] };
          units.push({ kind: 'turn', p, t, at: tr.at || u.best.at || 0, n: u.found.size, doc: u.best, turn: ti + 1, files: tr.files.slice(0, 12) });
        }
      }
    }
    for (const s of specSources(p)) {
      const found = new Set(); let best = null, bestN = 0;
      for (const d of s.docs) { const m = matches(d.norm, terms); for (const x of m) found.add(x); if (m.length > bestN) { best = d; bestN = m.length; } }
      if (found.size >= need) units.push({ kind: 'spec', p, s, at: s.at || 0, n: found.size, doc: best });
    }
  }
  units.sort((a, b) => b.n - a.n || b.at - a.at);
  const hits = units.slice(0, limit).map(u => ({
    kind: u.kind, project: u.p.repo, projectName: u.p.name || path.basename(u.p.repo || ''),
    task: u.kind === 'turn' ? u.t.id : u.s.task || null, draft: u.kind === 'spec' ? u.s.draft || null : null,
    title: u.kind === 'turn' ? u.t.title : u.s.title, merged: u.kind === 'turn' ? u.t.st === 'merged' : !!u.s.merged,
    at: u.at || null, turn: u.turn || null, role: u.doc.role || null, files: u.files || [],
    snippet: snippet(u.doc.text, terms), matched: u.n, of: terms.length,
  }));
  return { q, terms, hits, total: units.length, truncated: units.length > limit, ms: Date.now() - t0 };
}

const stats = () => ({ ...counters, files: cache.size, chars: total() });
function _reset() { cache.clear(); specCache.clear(); counters.reads = 0; counters.bytes = 0; }

module.exports = { search, indexFile, sessionFiles, queryTerms, snippet, fold, stats, _reset, LIMIT, MAX_LIMIT, MAX_DOC };
