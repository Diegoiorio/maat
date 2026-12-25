'use strict';
// «Chi ha toccato questa riga»: nei file aperti nell'editor, le righe che le task attive cambiano nei loro rami.
// Una barretta nel colore della task (media/taskcolor.js) accanto alle righe e nel righello, un riquadro al passaggio del
// mouse (task, stato, fase, richiesta, «Apri la task», «Differenze») e un CodeLens sopra le funzioni toccate da più task.
// Funziona sul file della cartella principale e su quello del worktree di una task: lì contano le ALTRE task.
//
// Come si calcola (solo git, nessuna lettura di sessioni):
//  1. le righe che la task cambia, nelle coordinate del suo punto di partenza (merge-base con il ramo base):
//     git diff -U0 <partenza> -- <file> nel worktree della task (commit + modifiche non salvate in git);
//  2. le stesse righe portate nel file che stai guardando, che può essere andato avanti dal punto di partenza:
//     git diff -U0 <partenza> -- <file> nella cartella che guardi (gli oggetti git sono comuni a tutti i worktree).
// Nessun lavoro per i file che nessuna task tocca (t.files del modello); i risultati restano in memoria finché file,
// punto di partenza e file della task non cambiano (dimensione e ora di modifica).
const fs = require('fs');
const path = require('path');
const G = require('./git');
const TC = require('../media/taskcolor');
const { L } = require('../media/i18n');
// La percentuale come la mostra il pannello (progressOf in model.js): «≈» se stimata, niente per una nativa senza piano.
const pctOf = t => { const g = t.progress || { pct: t.percent }; return typeof g.pct === 'number' ? `${g.estimated ? '≈' : ''}${g.pct}%` : ''; };

// ---------- parti pure ----------
// Le intestazioni @@ di un diff -U0: [{ os, oc, ns, nc }] (inizio e numero di righe prima e dopo, contate da 1).
function parseHunks(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    out.push({ os: +m[1], oc: m[2] === undefined ? 1 : +m[2], ns: +m[3], nc: m[4] === undefined ? 1 : +m[4] });
  }
  return out.sort((a, b) => a.os - b.os);
}

// Una riga del punto di partenza (da 1) portata nel file guardato, attraverso i blocchi del diff partenza → file guardato.
// Una riga cambiata anche nel file guardato va alla riga corrispondente del blocco nuovo (o a quella dopo, se tolta).
function mapLine(map, x) {
  let delta = 0;
  for (const h of map || []) {
    if (h.oc === 0) { if (h.os < x) { delta += h.nc; continue; } break; }
    const end = h.os + h.oc - 1;
    if (end < x) { delta += h.nc - h.oc; continue; }
    if (h.os <= x) return h.nc ? h.ns + Math.min(x - h.os, h.nc - 1) : Math.max(1, h.ns + 1);
    break;
  }
  return Math.max(1, x + delta);
}

// Le righe di una task nel file guardato: [{ start, end, kind, added, removed }] (righe da 1, estremi compresi).
// kind: 'change' (righe cambiate), 'del' (righe che la task toglie), 'add' (righe che la task aggiunge sotto `start`).
function taskRanges(taskHunks, map) {
  const out = [];
  for (const h of taskHunks || []) {
    if (h.oc === 0) { const at = h.os === 0 ? 1 : mapLine(map, h.os); out.push({ start: at, end: at, kind: 'add', added: h.nc, removed: 0 }); continue; }
    const s = mapLine(map, h.os), e = Math.max(s, mapLine(map, h.os + h.oc - 1));
    out.push({ start: s, end: e, kind: h.nc === 0 ? 'del' : 'change', added: h.nc, removed: h.oc });
  }
  return out;
}

const overlaps = (a, s, e) => a.start <= e && a.end >= s;

// Dove mettere i CodeLens: sopra ogni funzione (o blocco) toccata da almeno due task diverse.
// marks: [{ id, title, ranges }]; symbols: [{ name, start, end }] (righe da 1) delle funzioni del file, anche annidate.
// Una modifica conta per la funzione più interna che la contiene; quelle fuori da ogni funzione si raggruppano per
// vicinanza (fino a 3 righe di distanza). Restituisce [{ line, name, ids }].
function lensGroups(marks, symbols = [], gap = 3) {
  const groups = new Map(), loose = [];
  for (const m of marks || []) for (const r of m.ranges || []) {
    const inner = (symbols || []).filter(s => s.start <= r.start && s.end >= r.start).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
    if (inner) { const k = `${inner.start}:${inner.end}:${inner.name}`; if (!groups.has(k)) groups.set(k, { line: inner.start, name: inner.name, ids: new Set() }); groups.get(k).ids.add(m.id); }
    else loose.push({ ...r, id: m.id });
  }
  loose.sort((a, b) => a.start - b.start);
  let cur = null; const blocks = [];
  for (const r of loose) {
    if (cur && r.start <= cur.end + gap) { cur.end = Math.max(cur.end, r.end); cur.ids.add(r.id); continue; }
    cur = { line: r.start, end: r.end, name: null, ids: new Set([r.id]) }; blocks.push(cur);
  }
  const order = (marks || []).map(m => m.id); // le task nell'ordine in cui arrivano, non in quello delle righe
  return [...groups.values(), ...blocks].filter(g => g.ids.size >= 2).map(g => ({ line: g.line, name: g.name, ids: order.filter(id => g.ids.has(id)) })).sort((a, b) => a.line - b.line);
}

// I simboli di VS Code (DocumentSymbol o SymbolInformation) → [{ name, start, end }] con righe da 1: solo funzioni,
// metodi, costruttori e classi.
const FN_KINDS = new Set([4, 5, 8, 11]); // Class, Method, Constructor, Function (vscode.SymbolKind)
function flatSymbols(list, out = []) {
  for (const s of list || []) {
    if (!s) continue;
    const r = s.range || (s.location && s.location.range);
    if (r && FN_KINDS.has(s.kind)) out.push({ name: s.name, start: r.start.line + 1, end: r.end.line + 1 });
    if (s.children) flatSymbols(s.children, out);
  }
  return out;
}

// ---------- il modello: chi guarda quale file ----------
const norm = p => path.normalize(String(p || '')).replace(/[\\/]+$/, '');
const inside = (root, f) => { const r = path.relative(root, f); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r.split(path.sep).join('/') : null; };
const activeTasks = p => (p.tasks || []).filter(t => t.worktree && t.st !== 'merged');

// Il file `fsPath` è nella cartella principale di un progetto o nel worktree di una task? { p, root, viewer, file } o null.
// viewer: la task del worktree (le sue modifiche non si segnano: sono le sue), null nella cartella principale.
function locate(model, fsPath) {
  let best = null;
  for (const p of (model && model.projects) || []) {
    const cands = [{ root: p.repo, viewer: null }, ...activeTasks(p).map(t => ({ root: t.worktree, viewer: t }))];
    for (const c of cands) {
      const file = inside(norm(c.root), norm(fsPath));
      if (!file || file.startsWith('.maat/') || file.startsWith('.git/')) continue;
      if (!best || norm(c.root).length > norm(best.root).length) best = { p, root: c.root, viewer: c.viewer, file };
    }
  }
  return best;
}

// Le task che toccano `file` (fuori da quella che guarda): quelle che lo hanno fra i file cambiati, non solo previsti.
function touching(p, file, viewer) {
  return activeTasks(p).filter(t => (!viewer || t.id !== viewer.id) && (t.files || []).some(f => !f.planned && f.file === file));
}

function statKey(p) { try { const s = fs.statSync(p); return `${s.size}:${s.mtimeMs}`; } catch { return 'x'; } }

// Il calcolatore, con le sue memorie. ttl: quanto vale il punto di partenza di una task prima di rileggerlo.
function createEngine({ ttl = 60000, git = G.git } = {}) {
  const base = new Map(); // id task → { key, at, mb, renames }
  const results = new Map(); // root|file|task → { key, value }
  let calls = 0; // quante chiamate a git: i test controllano che i file non toccati non costino nulla

  const run = async (cwd, args) => { calls++; return git(cwd, ['-c', 'core.quotePath=false', ...args], { allowFail: true }); };

  async function startOf(t) {
    const key = `${t.worktree}|${t.base}|${((t.commits || [])[0] || {}).hash || ''}`;
    const c = base.get(t.id);
    if (c && c.key === key && Date.now() - c.at < ttl) return c;
    const r = await run(t.worktree, ['merge-base', 'HEAD', t.base]);
    const v = { key, at: Date.now(), mb: r.code === 0 ? r.stdout.trim() : null, renames: null };
    base.set(t.id, v);
    return v;
  }
  // I file che la task ha spostato: Map vecchio nome → nuovo nome (solo se serve, cioè se la task «cancella» il file).
  async function renamesOf(t, st) {
    if (st.renames) return st.renames;
    const m = new Map();
    if (st.mb) {
      const r = await run(t.worktree, ['diff', '--name-status', '-M', '--no-color', st.mb]);
      for (const line of r.stdout.split(/\r?\n/)) { const x = line.split('\t'); if (/^R/.test(x[0] || '') && x[2]) m.set(x[1], x[2]); }
    }
    st.renames = m;
    return m;
  }

  // Una task su un file guardato: { renamedTo, deleted, ranges }.
  async function forTask(loc, t) {
    const st = await startOf(t);
    const entry = (t.files || []).find(f => !f.planned && f.file === loc.file);
    let q = loc.file, renamedTo = null;
    if (entry && entry.status === 'D') { const rn = await renamesOf(t, st); if (rn.has(loc.file)) { renamedTo = rn.get(loc.file); q = renamedTo; } }
    const key = `${st.mb}|${statKey(path.join(loc.root, loc.file))}|${statKey(path.join(t.worktree, q))}|${t.filesKey || ''}|${q}`;
    const ck = `${loc.root}|${loc.file}|${t.id}`;
    const hit = results.get(ck);
    if (hit && hit.key === key) return hit.value;
    let value;
    if (!st.mb) value = { renamedTo, deleted: false, ranges: [] };
    else {
      let taskHunks;
      if (entry && entry.uncommitted && entry.status === 'A') {
        // file nuovo non ancora in git nella task: tutte le sue righe sono aggiunte in cima
        let n = 0; try { n = fs.readFileSync(path.join(t.worktree, q), 'utf8').split('\n').filter((l, i, a) => i < a.length - 1 || l).length; } catch { /* sparito */ }
        taskHunks = n ? [{ os: 0, oc: 0, ns: 1, nc: n }] : [];
      } else {
        const r = await run(t.worktree, ['diff', '-U0', '--no-color', '--no-ext-diff', '-M', st.mb, '--', ...(q === loc.file ? [q] : [loc.file, q])]);
        taskHunks = parseHunks(r.stdout);
      }
      const mapR = taskHunks.some(h => h.os > 0) ? await run(loc.root, ['diff', '-U0', '--no-color', '--no-ext-diff', st.mb, '--', loc.file]) : { stdout: '' };
      value = { renamedTo, deleted: !!(entry && entry.status === 'D' && !renamedTo), ranges: taskRanges(taskHunks, parseHunks(mapR.stdout)) };
    }
    results.set(ck, { key, value });
    return value;
  }

  // Tutto quello che serve per un file aperto: { p, root, viewer, file, marks: [{ t, color, initials, ranges, renamedTo, deleted }] }
  // o null se il file non è di un progetto o nessuna task lo tocca.
  async function compute(model, fsPath) {
    const loc = locate(model, fsPath);
    if (!loc) return null;
    const ts = touching(loc.p, loc.file, loc.viewer);
    if (!ts.length) return null;
    const marks = [];
    const ini = TC.uniqueInitials(loc.p.tasks || ts); // sigle senza doppioni nel progetto, come nel pannello
    for (const t of ts) {
      let v; try { v = await forTask(loc, t); } catch { continue; }
      if (!v.ranges.length && !v.renamedTo) continue;
      marks.push({ t, color: TC.taskColor(t.id), initials: ini.get(t.id) || TC.taskInitials(t.title), ...v });
    }
    return marks.length ? { ...loc, marks } : null;
  }
  // Dimentica le memorie delle task che non ci sono più (unite o tolte).
  function prune(model) {
    const ids = new Set(((model && model.projects) || []).flatMap(p => activeTasks(p).map(t => t.id)));
    for (const k of base.keys()) if (!ids.has(k)) base.delete(k);
    for (const k of results.keys()) if (!ids.has(k.slice(k.lastIndexOf('|') + 1))) results.delete(k);
  }
  return { compute, prune, calls: () => calls, _results: results };
}

// ---------- i testi ----------
const STATE = () => ({ run: L('Claude sta lavorando'), you: L('Aspetta te'), done: L('Fatta'), block: L('In attesa'), stop: L('Ferma'), merged: L('Unita') });
const PHASE = () => [L('Piano'), L('Codice e test'), L('Revisione'), L('Prova reale'), L('Fatta')];
function stateLine(t) {
  const parts = [STATE()[t.st] || '', PHASE()[t.at] || '', pctOf(t)].filter(Boolean);
  return parts.join(' · ');
}
function rangeText(r) {
  if (r.kind === 'add') return r.added === 1 ? L('aggiunge 1 riga qui sotto') : L('aggiunge {0} righe qui sotto', r.added);
  if (r.kind === 'del') return r.removed === 1 ? L('toglie questa riga') : L('toglie {0} righe', r.removed);
  return r.removed === 1 && r.added === 1 ? L('cambia questa riga') : L('sostituisce {0} righe con {1}', r.removed, r.added);
}
const mdEsc = s => String(s == null ? '' : s).replace(/[\\`*_[\]<>|~]/g, c => '\\' + c);
const cmdUri = (cmd, arg) => `command:${cmd}?${encodeURIComponent(JSON.stringify([arg]))}`;
const short = (s, n) => { const x = String(s || '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };

// Il testo del riquadro per le task sulla riga `line` (da 1): markdown, con i comandi «Apri la task» e «Differenze».
function hoverMarkdown(info, line) {
  const here = info.marks.map(m => ({ m, rs: m.ranges.filter(r => overlaps(r, line, line)) })).filter(x => x.rs.length || (x.m.renamedTo && line === 1));
  if (!here.length) return null;
  const blocks = here.map(({ m, rs }) => {
    const t = m.t;
    const sel = { project: info.p.repo, task: t.id, view: 'flow' };
    const diff = { project: info.p.repo, task: t.id, file: m.renamedTo || info.file };
    const what = [...rs.map(rangeText), ...(m.renamedTo && line === 1 ? [L('sposta il file in {0}', m.renamedTo)] : [])].join(' · ');
    return [
      `<span style="color:${m.color.hex};">■</span> **${mdEsc(m.initials)} · ${mdEsc(t.title)}**`,
      `${mdEsc(stateLine(t))}${what ? ` — ${mdEsc(what)}` : ''}`,
      t.request && t.request !== t.title ? `*${mdEsc(L('Richiesta'))}:* ${mdEsc(short(t.request, 220))}` : '',
      `[${mdEsc(L('Apri la task'))}](${cmdUri('maatStudio.open', sel)}) · [${mdEsc(L('Differenze'))}](${cmdUri('maatStudio.marksDiff', diff)})`,
    ].filter(Boolean).join('  \n');
  });
  const head = info.viewer ? L('Altre task che cambiano questa riga') : here.length > 1 ? L('{0} task cambiano questa riga', here.length) : L('Una task cambia questa riga');
  return `**Maat Studio** · ${mdEsc(head)}\n\n` + blocks.join('\n\n---\n\n');
}

// Il titolo di un CodeLens: «modificata da 2 task: EO Esporta…, CS Coupon…».
function lensTitle(info, g) {
  const names = g.ids.map(id => { const m = info.marks.find(x => x.t.id === id); return m ? `${m.initials} ${short(m.t.title, 32)}` : id; });
  return L('⚠ modificata da {0} task: {1}', g.ids.length, names.join(', '));
}

// ---------- in VS Code ----------
// opts: { getModel, openDiff(t, file), log }. Restituisce { update(model), dispose(), engine, _state }.
function createMarks(vscode, opts) {
  const engine = createEngine(opts.engineOptions);
  const state = new Map(); // fsPath → info (l'ultimo calcolo)
  const types = new Map(); // indice del colore → tipo di decorazione
  const subs = [];
  const lensEv = vscode.EventEmitter ? new vscode.EventEmitter() : null;
  let timer = null, running = null, again = false;

  const enabled = () => vscode.workspace.getConfiguration('maatStudio').get('editorMarks', true) !== false;
  const typeOf = i => {
    if (!types.has(i)) {
      const c = new vscode.ThemeColor(TC.PALETTE[i].ansi);
      types.set(i, vscode.window.createTextEditorDecorationType({
        isWholeLine: true, borderStyle: 'solid', borderWidth: '0 0 0 3px', borderColor: c,
        overviewRulerColor: c, overviewRulerLane: vscode.OverviewRulerLane ? vscode.OverviewRulerLane.Center : 2,
      }));
    }
    return types.get(i);
  };
  const fileEditors = () => (vscode.window.visibleTextEditors || []).filter(e => e && e.document && e.document.uri && e.document.uri.scheme === 'file');
  const mkRange = (s, e, ed) => {
    const max = ed && ed.document && typeof ed.document.lineCount === 'number' ? ed.document.lineCount : Infinity;
    const a = Math.min(s, max) - 1, b = Math.min(e, max) - 1;
    return new vscode.Range(Math.max(0, a), 0, Math.max(0, b), 0);
  };

  const painted = new Map(); // fsPath → righe segnate all'ultimo disegno (per i test end-to-end)
  function paint(ed, info) {
    const by = new Map();
    for (const m of (info && info.marks) || []) {
      const list = by.get(m.color.index) || [];
      for (const r of m.ranges) list.push(mkRange(r.start, r.end, ed));
      by.set(m.color.index, list);
    }
    for (let i = 0; i < TC.PALETTE.length; i++) {
      if (!by.has(i) && !types.has(i)) continue;
      ed.setDecorations(typeOf(i), by.get(i) || []);
    }
    painted.set(ed.document.uri.fsPath, [...by.values()].reduce((n, l) => n + l.length, 0));
  }

  async function recompute() {
    const model = opts.getModel();
    engine.prune(model);
    const on = enabled();
    const seen = new Set();
    for (const ed of fileEditors()) {
      const f = ed.document.uri.fsPath;
      let info = null;
      if (on) { if (!seen.has(f)) { seen.add(f); try { state.set(f, await engine.compute(model, f)); } catch (e) { if (opts.log) opts.log(e.message); state.delete(f); } } info = state.get(f) || null; }
      paint(ed, info);
    }
    for (const k of [...state.keys()]) if (!on || !seen.has(k)) state.delete(k);
    if (lensEv) lensEv.fire();
  }
  // Più richieste ravvicinate (aggiornamento del modello, salvataggio, editor aperti) diventano un calcolo solo.
  function schedule(ms = 250) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (running) { again = true; return; }
      running = recompute().catch(e => opts.log && opts.log(e.message)).finally(() => { running = null; if (again) { again = false; schedule(0); } });
    }, ms);
    if (timer.unref) timer.unref();
  }

  const infoOf = doc => (enabled() && doc && doc.uri ? state.get(doc.uri.fsPath) || null : null);
  const hover = {
    provideHover(doc, pos) {
      const info = infoOf(doc);
      const md = info && hoverMarkdown(info, pos.line + 1);
      if (!md) return null;
      const s = new vscode.MarkdownString(md);
      s.isTrusted = { enabledCommands: ['maatStudio.open', 'maatStudio.marksDiff'] };
      s.supportHtml = true;
      return new vscode.Hover(s);
    },
  };
  const lenses = {
    ...(lensEv ? { onDidChangeCodeLenses: lensEv.event } : {}),
    async provideCodeLenses(doc) {
      const info = infoOf(doc);
      if (!info) return [];
      let syms = [];
      try { syms = flatSymbols(await vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', doc.uri)); } catch { syms = []; }
      const out = lensGroups(info.marks.map(m => ({ id: m.t.id, title: m.t.title, ranges: m.ranges })), syms).map(g => new vscode.CodeLens(new vscode.Range(g.line - 1, 0, g.line - 1, 0), {
        title: lensTitle(info, g), tooltip: L('Apri una di queste task nel pannello'), command: 'maatStudio.marksPick', arguments: [{ project: info.p.repo, tasks: g.ids, file: info.file }],
      }));
      for (const m of info.marks) if (m.renamedTo) out.unshift(new vscode.CodeLens(new vscode.Range(0, 0, 0, 0), { title: L('{0} «{1}» sposta questo file in {2}', m.initials, short(m.t.title, 40), m.renamedTo), command: 'maatStudio.open', arguments: [{ project: info.p.repo, task: m.t.id, view: 'flow' }] }));
      return out;
    },
  };

  const findTask = (repo, id) => { const p = (opts.getModel().projects || []).find(x => x.repo === repo); return p && (p.tasks || []).find(t => t.id === id); };
  subs.push(
    vscode.commands.registerCommand('maatStudio.marksDiff', a => { const t = a && findTask(a.project, a.task); if (t && t.worktree) return opts.openDiff(t, a.file); }),
    vscode.commands.registerCommand('maatStudio.marksPick', async a => {
      if (!a) return;
      const ts = (a.tasks || []).map(id => findTask(a.project, id)).filter(Boolean);
      const items = ts.flatMap(t => [
        { label: `${TC.taskInitials(t.title)} · ${t.title}`, description: stateLine(t), detail: L('Apri la task nel pannello'), go: () => vscode.commands.executeCommand('maatStudio.open', { project: a.project, task: t.id, view: 'flow' }) },
        { label: `$(diff) ${L('Differenze di «{0}»', t.title)}`, description: a.file, go: () => opts.openDiff(t, a.file) },
      ]);
      const pick = items.length > 2 || !items.length ? await vscode.window.showQuickPick(items, { title: L('Task che cambiano questo codice') }) : items[0];
      if (pick) return pick.go();
    }),
  );
  if (vscode.languages && vscode.languages.registerHoverProvider) subs.push(vscode.languages.registerHoverProvider({ scheme: 'file' }, hover));
  if (vscode.languages && vscode.languages.registerCodeLensProvider) subs.push(vscode.languages.registerCodeLensProvider({ scheme: 'file' }, lenses));
  if (vscode.window.onDidChangeVisibleTextEditors) subs.push(vscode.window.onDidChangeVisibleTextEditors(() => schedule()));
  if (vscode.workspace.onDidSaveTextDocument) subs.push(vscode.workspace.onDidSaveTextDocument(() => schedule()));
  if (vscode.workspace.onDidChangeConfiguration) subs.push(vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('maatStudio.editorMarks')) schedule(0); }));

  return {
    update: () => schedule(),
    now: () => recompute(), // per i test: subito, senza attesa
    // Per i test: si risolve quando non resta né un calcolo in attesa né uno in corso (niente pause a tempo fisso).
    async idle() { while (timer || running) { if (running) await running.catch(() => {}); else await new Promise(r => setTimeout(r, 20)); } },
    dispose() { if (timer) clearTimeout(timer); for (const s of subs) try { s.dispose(); } catch { /* già chiuso */ } for (const t of types.values()) try { t.dispose(); } catch { /* già chiuso */ } },
    engine, hover, lenses, _state: state, _painted: painted,
  };
}

module.exports = { parseHunks, mapLine, taskRanges, lensGroups, flatSymbols, locate, touching, createEngine, hoverMarkdown, lensTitle, stateLine, rangeText, createMarks };
