'use strict';
// Conflitti visti in anticipo: per ogni coppia di task aperte che toccano gli stessi file, l'unione vera dei loro due rami
// (con le modifiche non ancora in un commit), provata in sottofondo prima che una delle due sia unita. Niente rami né
// cartelle toccati: solo oggetti git senza riferimenti (commit-tree, merge-tree) e indici temporanei. Non prende mai il
// lucchetto delle unioni.
//
// Con git >= 2.38: git merge-tree --write-tree. Con un git più vecchio: read-tree a tre vie in un indice temporaneo e
// git merge-file sui file in conflitto. Il risultato si tiene in memoria per la coppia di punte (commit + contenuto di
// ognuna): si rifà solo quando una delle due cambia. Al massimo CONCURRENCY unioni alla volta.
const fs = require('fs');
const os = require('os');
const path = require('path');
const G = require('./git');
const { L } = require('../media/i18n');

const CONCURRENCY = 2;       // unioni di prova insieme, in tutto
const MIN_INTERVAL_MS = 4000; // fra due giri sullo stesso progetto
const MAX_PAIRS = 30;        // coppie per giro
const MAX_FILES = 20;        // file in conflitto letti per coppia
const MAX_HUNKS = 8;         // blocchi in conflitto conservati per file
const PREVIEW_LINES = 4;     // righe per parte nell'anteprima di un blocco
const PREVIEW_CHARS = 160;   // caratteri per riga nell'anteprima

// ---------- versione di git ----------
let versionCache = null;
function parseVersion(s) { const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(s || '')); return m ? [+m[1], +m[2], +(m[3] || 0)] : null; }
function hasWriteTree(v) { return !!v && (v[0] > 2 || (v[0] === 2 && v[1] >= 38)); }
async function gitVersion(repo) {
  if (!versionCache) versionCache = G.out(repo, ['--version']).then(parseVersion).catch(() => null);
  return versionCache;
}

// ---------- i blocchi in conflitto di un file con i segni di git ----------
// Le righe sono contate dalla parte di A (ours) e di B (theirs): fuori dai blocchi valgono per entrambe.
function parseHunks(text) {
  const lines = String(text || '').split(/\r?\n/);
  const hunks = [];
  let a = 0, b = 0, cur = null, part = null;
  for (const ln of lines) {
    if (/^<{7}( |$)/.test(ln)) { cur = { a: [a + 1, a], b: [b + 1, b], ours: [], theirs: [] }; part = 'ours'; continue; }
    if (cur && /^\|{7}( |$)/.test(ln)) { part = 'base'; continue; }
    if (cur && /^={7}$/.test(ln)) { part = 'theirs'; continue; }
    if (cur && /^>{7}( |$)/.test(ln)) { cur.a[1] = a; cur.b[1] = b; hunks.push(cur); cur = null; part = null; continue; }
    if (!cur) { a++; b++; continue; }
    if (part === 'ours') { a++; cur.ours.push(ln); } else if (part === 'theirs') { b++; cur.theirs.push(ln); }
  }
  return hunks;
}
const clip = arr => arr.slice(0, PREVIEW_LINES).map(s => (s.length > PREVIEW_CHARS ? s.slice(0, PREVIEW_CHARS - 1) + '…' : s));
// Righe contese di un blocco: la parte più lunga delle due (almeno 1: anche togliere è una modifica).
const hunkLines = h => Math.max(1, h.ours.length, h.theirs.length);
function fileReport(file, kind, text) {
  const all = text == null ? [] : parseHunks(text);
  const hunks = all.slice(0, MAX_HUNKS).map(h => ({ a: h.a, b: h.b, ours: clip(h.ours), theirs: clip(h.theirs), oursMore: Math.max(0, h.ours.length - PREVIEW_LINES), theirsMore: Math.max(0, h.theirs.length - PREVIEW_LINES) }));
  return { file, kind, hunks, more: Math.max(0, all.length - MAX_HUNKS), lines: all.length ? all.reduce((n, h) => n + hunkLines(h), 0) : 1 };
}

// ---------- l'unione di prova di due commit ----------
// { clean, files: [{ file, kind, hunks, lines }], lines, legacy }. Niente riferimenti scritti.
async function pairMerge(repo, a, b, { legacy = null } = {}) {
  const useLegacy = legacy !== null ? legacy : !hasWriteTree(await gitVersion(repo));
  return useLegacy ? legacyMerge(repo, a, b) : writeTreeMerge(repo, a, b);
}

async function writeTreeMerge(repo, a, b) {
  // -z: i nomi dei file così come sono (senza, git cita fra virgolette e con sequenze ottali quelli con accenti o virgolette)
  const r = await G.git(repo, ['merge-tree', '--write-tree', '-z', a, b], { allowFail: true });
  if (r.code !== 0 && r.code !== 1) throw new Error(`git merge-tree: ${(r.stderr || '').trim()}`);
  if (r.code === 0) return { clean: true, files: [], lines: 0, legacy: false };
  // <albero> NUL, poi «modo oid stadio TAB nome» NUL per ogni file in conflitto, un NUL vuoto, poi i messaggi:
  // <quanti nomi> NUL <nomi> NUL… <tipo> NUL <testo> NUL
  const parts = r.stdout.split('\0');
  const end = parts.indexOf('', 1);
  const tree = parts[0];
  const paths = [...new Set(parts.slice(1, end < 0 ? parts.length : end).map(l => l.split('\t').slice(1).join('\t')).filter(Boolean))];
  const info = [];
  for (let i = end < 0 ? parts.length : end + 1; i < parts.length;) {
    const n = Number(parts[i]);
    if (!Number.isInteger(n) || n < 0) break;
    info.push({ paths: parts.slice(i + 1, i + 1 + n), text: String(parts[i + 2 + n] || '').trim() });
    i += 3 + n;
  }
  const conflictInfo = info.filter(x => /^CONFLICT \(/.test(x.text));
  const msgs = conflictInfo.map(x => x.text);
  const kindOf = f => { const m = conflictInfo.find(x => x.paths.includes(f)); const k = m && /^CONFLICT \(([^)]+)\)/.exec(m.text); return k ? k[1] : 'content'; };
  // conflitti senza file in conflitto (rari: per esempio nomi): resta il messaggio
  if (!paths.length) return { clean: false, files: msgs.slice(0, MAX_FILES).map(m => ({ file: m.replace(/^CONFLICT \([^)]+\):\s*/, ''), kind: (/^CONFLICT \(([^)]+)\)/.exec(m) || [])[1] || 'other', hunks: [], more: 0, lines: 1 })), lines: Math.max(1, msgs.length), legacy: false };
  const files = [];
  for (const f of paths.slice(0, MAX_FILES)) {
    const kind = kindOf(f);
    const blob = await G.git(repo, ['cat-file', '-p', `${tree}:${f}`], { allowFail: true });
    const text = blob.code === 0 && !blob.stdout.includes('\0') ? blob.stdout : null;
    files.push(fileReport(f, kind, text));
  }
  return { clean: false, files, more: Math.max(0, paths.length - MAX_FILES), lines: files.reduce((n, f) => n + f.lines, 0), legacy: false };
}

// git più vecchio di 2.38: unione a tre vie nell'indice temporaneo, poi merge-file sui file rimasti in conflitto.
async function legacyMerge(repo, a, b) {
  const mb = await G.git(repo, ['merge-base', a, b], { allowFail: true });
  if (mb.code !== 0) throw new Error(L('Le due task non hanno una storia in comune.'));
  const base = mb.stdout.trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-coppia-'));
  const idx = path.join(dir, 'index');
  const made = [idx];
  const env = { GIT_INDEX_FILE: idx };
  try {
    await G.git(repo, ['read-tree', '-i', '-m', '--aggressive', base, a, b], { env });
    const u = await G.git(repo, ['ls-files', '-u', '-z'], { env });
    const by = new Map();
    for (const rec of u.stdout.split('\0').filter(Boolean)) {
      const m = /^(\d+) ([0-9a-f]+) (\d)\t([\s\S]+)$/.exec(rec);
      if (!m) continue;
      if (!by.has(m[4])) by.set(m[4], {});
      by.get(m[4])[m[3]] = m[2];
    }
    const files = [];
    let n = 0;
    for (const [f, st] of by) {
      if (!st['2'] || !st['3']) { files.push(fileReport(f, st['2'] || st['3'] ? 'modify/delete' : 'other', null)); continue; }
      const write = async (oid, name) => { const p = path.join(dir, `${n}-${name}`); made.push(p); fs.writeFileSync(p, oid ? (await G.git(repo, ['cat-file', 'blob', oid])).stdout : ''); return p; };
      n++;
      const ours = await write(st['2'], 'a'), baseF = await write(st['1'], 'base'), theirs = await write(st['3'], 'b');
      if ([ours, theirs].some(p => fs.readFileSync(p).includes(0))) { files.push(fileReport(f, 'binary', null)); continue; }
      const r = await G.git(repo, ['merge-file', '-p', '-L', 'A', '-L', 'base', '-L', 'B', ours, baseF, theirs], { allowFail: true });
      if (r.code === 0) continue; // si unisce da sola: nessun conflitto
      if (r.code < 0 || r.code > 127) throw new Error(`git merge-file: ${(r.stderr || '').trim()}`);
      files.push(fileReport(f, st['1'] ? 'content' : 'add/add', r.stdout));
      if (files.length >= MAX_FILES) break;
    }
    files.sort((x, y) => x.file.localeCompare(y.file));
    return { clean: !files.length, files, lines: files.reduce((s, f) => s + f.lines, 0), legacy: true };
  } finally {
    for (const p of made) { try { fs.unlinkSync(p); } catch { /* non creato */ } }
    try { fs.rmdirSync(dir); } catch { /* non vuota: resta nel temporaneo */ }
  }
}

// ---------- la punta di una task: commit + modifiche non committate ----------
// Una chiave economica (HEAD, file cambiati con dimensione e ora) evita di rifare l'istantanea se nulla è cambiato.
async function cheapKey(t) {
  const head = await G.out(t.worktree, ['rev-parse', 'HEAD']);
  const parts = (t.files || []).filter(f => !f.planned).map(f => {
    let s = '-';
    try { const st = fs.statSync(path.join(t.worktree, f.file)); s = `${st.size}:${Math.round(st.mtimeMs)}`; } catch { /* tolto */ }
    return `${f.status}${f.file}@${s}`;
  });
  return `${head}|${parts.join('|')}`;
}

// ---------- l'ordine che riduce i conflitti ----------
// Le coppie in conflitto formano un grafo: chi viene unita dopo un'altra con cui litiga deve sistemare i conflitti. Si
// sceglie un gruppo piccolo di task che copra tutte le coppie (la più litigiosa per prima; a parità quella ancora al
// lavoro, che può adattarsi mentre finisce) e lo si mette in fondo, nell'ordine di prima. Le dipendenze restano prima di chi
// le aspetta. Parte dall'ordine di unione consigliato (model.mergeOrder) e lo cambia il meno possibile.
function suggestOrder(order, tasks, pairs) {
  const byId = new Map((tasks || []).map(t => [t.id, t]));
  const ids = (order || []).filter(id => byId.has(id));
  const pos = new Map(ids.map((id, i) => [id, i]));
  let edges = (pairs || []).filter(x => x.state === 'conflict' && pos.has(x.a) && pos.has(x.b)).map(x => [x.a, x.b]);
  const involved = [...new Set(edges.flat())];
  if (!edges.length) return { order: ids, changed: false, resolvers: [], involved: [], reason: null };
  const cover = new Set();
  while (edges.length) {
    const deg = new Map();
    for (const [a, b] of edges) { deg.set(a, (deg.get(a) || 0) + 1); deg.set(b, (deg.get(b) || 0) + 1); }
    const working = id => ((byId.get(id) || {}).st === 'done' ? 0 : 1);
    const pick = [...deg.keys()].sort((x, y) => deg.get(y) - deg.get(x) || working(y) - working(x) || pos.get(y) - pos.get(x))[0];
    cover.add(pick);
    edges = edges.filter(([a, b]) => a !== pick && b !== pick);
  }
  const first = [...ids.filter(id => !cover.has(id)), ...ids.filter(id => cover.has(id))];
  // le dipendenze prima di chi le aspetta
  const out = [], seen = new Set();
  const visit = id => { if (seen.has(id)) return; seen.add(id); const d = (byId.get(id) || {}).waitingFor; if (d && pos.has(d)) visit(d); out.push(id); };
  first.forEach(visit);
  const at = new Map(out.map((id, i) => [id, i]));
  const resolvers = [...new Set((pairs || []).filter(x => x.state === 'conflict' && at.has(x.a) && at.has(x.b)).map(x => (at.get(x.a) > at.get(x.b) ? x.a : x.b)))].sort((x, y) => at.get(x) - at.get(y));
  const title = id => `«${(byId.get(id) || {}).title || id}»`;
  let reason;
  if (resolvers.length === 1) {
    const r = resolvers[0];
    const before = [...new Set((pairs || []).filter(x => x.state === 'conflict' && (x.a === r || x.b === r)).map(x => (x.a === r ? x.b : x.a)))].sort((x, y) => at.get(x) - at.get(y));
    reason = L('Prima {0}, poi {1}: i conflitti li sistema solo {1}, una volta sola.', before.map(title).join(', '), title(r));
  } else {
    reason = L('Per ultime {0}: così i conflitti si sistemano in {1} task su {2} coinvolte.', resolvers.map(title).join(', '), resolvers.length, involved.length);
  }
  return { order: out, changed: out.join('|') !== ids.join('|'), resolvers, involved, reason };
}

// ---------- il motore in sottofondo ----------
// schedule(p, onChange): avvia (se non c'è già) un giro per il progetto e ritorna subito una promessa che non serve
// aspettare; onChange() quando un risultato è cambiato. view(p): quello che si sa adesso, da mettere in p.conflicts.
// clock: { now, setTimeout } (per i test: un orologio finto al posto del tempo vero).
function createForesight({ concurrency = CONCURRENCY, minIntervalMs = MIN_INTERVAL_MS, legacy = null, log = () => {}, clock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms) } } = {}) {
  const tips = new Map();   // worktree → { cheap, commit, head, tree }
  const pairs = new Map();  // repo|a|b → { key, result }
  const runs = new Map();   // repo → { promise, again, last }
  const stats = { merges: 0, snapshots: 0, hits: 0 };
  let active = 0; const waiting = [];
  const slot = async fn => {
    if (active >= concurrency) await new Promise(r => waiting.push(r));
    active++;
    try { return await fn(); } finally { active--; const n = waiting.shift(); if (n) n(); }
  };

  // le coppie da provare: sovrapposizioni vere (non solo previste) fra task aperte con una cartella
  function candidates(p) {
    const byId = new Map((p.tasks || []).map(t => [t.id, t]));
    const ok = t => t && t.worktree && t.st !== 'merged' && t.st !== 'block' && (t.files || []).some(f => !f.planned);
    return (p.links || []).filter(l => l.kind === 'overlap' && !l.planned && (l.real || l.files || []).length)
      .map(l => ({ a: byId.get(l.a), b: byId.get(l.b), files: l.real && l.real.length ? l.real : l.files }))
      .filter(x => ok(x.a) && ok(x.b)).slice(0, MAX_PAIRS);
  }
  const pairId = (repo, a, b) => `${repo}|${a}|${b}`;

  async function tipOf(t) {
    const cheap = await cheapKey(t);
    const old = tips.get(t.worktree);
    if (old && old.cheap === cheap) return old;
    const M = require('./model');
    const sha = await slot(() => M.snapshotCommit(t));
    stats.snapshots++;
    const tree = await G.out(t.worktree, ['rev-parse', `${sha}^{tree}`]);
    // la chiave della punta: HEAD e contenuto (l'istantanea cambia sha a ogni secondo, l'albero no)
    const tip = { cheap, sha, head: cheap.split('|')[0], tree };
    tips.set(t.worktree, tip);
    return tip;
  }

  async function round(p, onChange) {
    let changed = false;
    const want = new Set();
    for (const c of candidates(p)) {
      const id = pairId(p.repo, c.a.id, c.b.id);
      want.add(id);
      try {
        const [ta, tb] = [await tipOf(c.a), await tipOf(c.b)];
        const key = `${ta.head}:${ta.tree}|${tb.head}:${tb.tree}`;
        const old = pairs.get(id);
        if (old && old.key === key && old.result.state !== 'error') { stats.hits++; continue; }
        const r = await slot(() => pairMerge(p.repo, ta.sha, tb.sha, { legacy }));
        stats.merges++;
        pairs.set(id, { key, result: { a: c.a.id, b: c.b.id, state: r.clean ? 'clean' : 'conflict', files: r.files, more: r.more || 0, lines: r.lines, legacy: r.legacy, shared: c.files, at: Date.now() } });
        changed = true;
      } catch (e) {
        const old = pairs.get(id);
        if (!old || old.result.state !== 'error') changed = true;
        pairs.set(id, { key: null, result: { a: c.a.id, b: c.b.id, state: 'error', error: String(e.message || e).split('\n')[0], files: [], lines: 0, shared: c.files, at: Date.now() } });
        log(L('Conflitti previsti: {0}', String(e.message || e).split('\n')[0]));
      }
    }
    for (const id of [...pairs.keys()]) if (id.startsWith(p.repo + '|') && !want.has(id)) { pairs.delete(id); changed = true; }
    // le punte delle task di questo progetto che non sono più in nessuna coppia (unite, tolte): via dalla memoria
    const live = new Set(candidates(p).flatMap(c => [c.a.worktree, c.b.worktree]));
    for (const t of p.tasks || []) if (t.worktree && !live.has(t.worktree)) tips.delete(t.worktree);
    if (changed && onChange) { try { onChange(); } catch { /* chi ascolta non ferma il giro */ } }
    return changed;
  }

  function schedule(p, onChange) {
    let r = runs.get(p.repo);
    if (!r) { r = { promise: null, again: null, last: 0 }; runs.set(p.repo, r); }
    if (r.promise) { r.again = { p, onChange }; return r.promise; }
    // troppo presto: un solo giro rimandato alla fine dell'intervallo, con il progetto più recente
    const wait = minIntervalMs - (clock.now() - r.last);
    if (wait > 0) {
      r.again = { p, onChange };
      if (!r.timer) { r.timer = clock.setTimeout(() => { r.timer = null; const n = r.again; r.again = null; if (n) schedule(n.p, n.onChange); }, wait); if (r.timer.unref) r.timer.unref(); }
      return Promise.resolve(false);
    }
    // il giro usa il progetto di adesso: una richiesta rimandata prima è superata (il suo timer, se scatta, non fa nulla)
    r.again = null;
    r.last = clock.now();
    r.promise = round(p, onChange).catch(e => { log(String(e.message || e)); return false; }).finally(() => {
      r.promise = null;
      // una richiesta arrivata durante il giro: subito se l'intervallo dall'inizio di questo è passato, se no rimandata
      const next = r.again; r.again = null;
      if (next) schedule(next.p, next.onChange);
    });
    return r.promise;
  }

  // Quello che si sa adesso. Le coppie ancora da provare (o con una punta cambiata) risultano «pending».
  function view(p) {
    const list = [];
    for (const c of candidates(p)) {
      const x = pairs.get(pairId(p.repo, c.a.id, c.b.id));
      list.push(x ? x.result : { a: c.a.id, b: c.b.id, state: 'pending', files: [], lines: 0, shared: c.files });
    }
    const sug = suggestOrder(p.order || [], p.tasks || [], list);
    return { pairs: list, order: sug.order, changed: sug.changed, reason: sug.reason, resolvers: sug.resolvers, conflicts: list.filter(x => x.state === 'conflict').length };
  }

  return { schedule, view, stats, _pairs: pairs, _tips: tips, _runs: runs };
}

module.exports = { createForesight, pairMerge, parseHunks, parseVersion, hasWriteTree, suggestOrder, CONCURRENCY, MIN_INTERVAL_MS, MAX_PAIRS, PREVIEW_LINES, _resetVersion: () => { versionCache = null; } };
