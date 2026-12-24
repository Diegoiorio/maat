'use strict';
require('./lang-it');
// «Chi ha toccato questa riga» (lib/marks.js) e il colore di ogni task (media/taskcolor.js): righe per task calcolate
// con git su repository veri, riquadro e CodeLens, i segni nell'editor con un VS Code finto, l'impostazione spenta.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const MK = require('../lib/marks');
const TC = require('../media/taskcolor');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const lines = n => Array.from({ length: n }, (_, i) => `riga ${i + 1}`);
const write = (f, arr) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, arr.join('\n') + '\n'); };
const read = f => fs.readFileSync(f, 'utf8').replace(/\n$/, '').split('\n');

// ---------- parti pure ----------
test('parseHunks e mapLine: righe del punto di partenza portate nel file andato avanti', () => {
  const h = MK.parseHunks('diff --git a/x b/x\n@@ -3 +3 @@\n-a\n+b\n@@ -0,0 +1,2 @@\n+x\n+y\n@@ -10,2 +11,0 @@\n-p\n-q\n');
  assert.deepStrictEqual(h, [{ os: 0, oc: 0, ns: 1, nc: 2 }, { os: 3, oc: 1, ns: 3, nc: 1 }, { os: 10, oc: 2, ns: 11, nc: 0 }]);
  // nel file guardato: 2 righe in più in cima, la riga 3 cambiata, 10-11 tolte
  assert.strictEqual(MK.mapLine(h, 1), 3);
  assert.strictEqual(MK.mapLine(h, 3), 3, 'riga cambiata anche lì: la riga corrispondente del blocco nuovo');
  assert.strictEqual(MK.mapLine(h, 5), 7);
  assert.strictEqual(MK.mapLine(h, 10), 12, 'riga tolta lì: quella che ne ha preso il posto');
  assert.strictEqual(MK.mapLine(h, 13), 13, 'dopo il blocco tolto: +2 -2');
  assert.strictEqual(MK.mapLine([], 7), 7);
});

test('taskRanges: righe cambiate, tolte e aggiunte', () => {
  const task = MK.parseHunks('@@ -2,2 +2,3 @@\n@@ -6,0 +8,4 @@\n@@ -9,3 +12,0 @@\n@@ -0,0 +1 @@\n');
  const map = MK.parseHunks('@@ -0,0 +1,5 @@\n'); // il file guardato ha 5 righe in più in cima
  assert.deepStrictEqual(MK.taskRanges(task, map), [
    { start: 1, end: 1, kind: 'add', added: 1, removed: 0 },
    { start: 7, end: 8, kind: 'change', added: 3, removed: 2 },
    { start: 11, end: 11, kind: 'add', added: 4, removed: 0 },
    { start: 14, end: 16, kind: 'del', added: 0, removed: 3 },
  ]);
});

test('lensGroups: una funzione toccata da due task ha il CodeLens, una toccata da una sola no; fuori dalle funzioni conta la vicinanza', () => {
  const marks = [
    { id: 'a', ranges: [{ start: 3, end: 4 }, { start: 30, end: 30 }, { start: 50, end: 50 }] },
    { id: 'b', ranges: [{ start: 8, end: 8 }, { start: 20, end: 21 }, { start: 52, end: 52 }] },
  ];
  const syms = [{ name: 'total', start: 1, end: 10 }, { name: 'inner', start: 7, end: 9 }, { name: 'other', start: 18, end: 32 }];
  const g = MK.lensGroups(marks, syms);
  assert.deepStrictEqual(g, [{ line: 18, name: 'other', ids: ['a', 'b'] }, { line: 50, name: null, ids: ['a', 'b'] }], 'total: a fuori da inner, b dentro inner → nessuna funzione con due task; other sì; il blocco 50-52 sì');
  assert.deepStrictEqual(MK.lensGroups([{ id: 'a', ranges: [{ start: 1, end: 1 }] }, { id: 'b', ranges: [{ start: 9, end: 9 }] }], []), [], 'troppo lontane: due blocchi');
  assert.deepStrictEqual(MK.flatSymbols([{ name: 'C', kind: 4, range: { start: { line: 0 }, end: { line: 9 } }, children: [{ name: 'm', kind: 5, range: { start: { line: 2 }, end: { line: 4 } } }, { name: 'v', kind: 12, range: { start: { line: 5 }, end: { line: 5 } } }] }]),
    [{ name: 'C', start: 1, end: 10 }, { name: 'm', start: 3, end: 5 }], 'solo classi, metodi, funzioni; le variabili no');
});

// ---------- su repository veri ----------
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-marks-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  write(path.join(repo, 'src', 'cart.js'), lines(20));
  write(path.join(repo, 'src', 'old.js'), lines(6));
  write(path.join(repo, 'src', 'gone.js'), lines(4));
  write(path.join(repo, 'src', 'quiet.js'), lines(3));
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const mk = (id, title) => { const wt = path.join(root, `negozio-${id}`); sh(repo, 'worktree', 'add', '-q', '-b', `maat/${id}`, wt); sh(wt, 'config', 'user.email', 't@example.com'); sh(wt, 'config', 'user.name', 'T'); return { id, title, request: `Richiesta di ${title}`, st: 'run', at: 1, percent: 40, worktree: wt, base: 'main', branch: `maat/${id}`, files: [], filesKey: '', commits: [] }; };
  return { root, repo, mk };
}
const setFiles = (t, files) => { t.files = files; t.filesKey = files.map(f => f.status + f.file).join('|'); };

test('righe per task nella cartella principale: cambiate, aggiunte, tolte, con main andato avanti; due task sullo stesso file', async () => {
  const { repo, mk } = fixture();
  const a = mk('a', 'Esporta gli ordini'), b = mk('b', 'Coupon nel carrello');
  // a: cambia la riga 3 (committata) e aggiunge 2 righe dopo la 10 (non committate)
  let x = read(path.join(a.worktree, 'src/cart.js')); x[2] = 'riga 3 di a'; write(path.join(a.worktree, 'src/cart.js'), x);
  sh(a.worktree, 'commit', '-q', '-am', 'a1');
  x = read(path.join(a.worktree, 'src/cart.js')); x.splice(10, 0, 'nuova a1', 'nuova a2'); write(path.join(a.worktree, 'src/cart.js'), x);
  // b: cambia le righe 3-4 e toglie le righe 15-16
  x = read(path.join(b.worktree, 'src/cart.js')); x[2] = 'riga 3 di b'; x[3] = 'riga 4 di b'; x.splice(14, 2); write(path.join(b.worktree, 'src/cart.js'), x);
  sh(b.worktree, 'commit', '-q', '-am', 'b1');
  // main va avanti: 2 righe in cima (le righe delle task scendono di 2)
  x = read(path.join(repo, 'src/cart.js')); x.unshift('intestazione 1', 'intestazione 2'); write(path.join(repo, 'src/cart.js'), x);
  sh(repo, 'commit', '-q', '-am', 'main avanti');
  setFiles(a, [{ status: 'M', file: 'src/cart.js', uncommitted: true }]); setFiles(b, [{ status: 'M', file: 'src/cart.js', uncommitted: false }]);
  const model = { projects: [{ repo, name: 'negozio', tasks: [a, b, { ...a, id: 'm', title: 'Unita', st: 'merged' }] }] };
  const eng = MK.createEngine();
  // prima di tutto un file che nessuna task tocca: nessuna chiamata a git, nemmeno per il punto di partenza
  assert.strictEqual(await eng.compute(model, path.join(repo, 'src', 'quiet.js')), null);
  assert.strictEqual(eng.calls(), 0, 'i file che nessuna task tocca non costano nulla');
  const info = await eng.compute(model, path.join(repo, 'src', 'cart.js'));
  assert.strictEqual(info.viewer, null);
  assert.strictEqual(info.file, 'src/cart.js');
  const by = Object.fromEntries(info.marks.map(m => [m.t.id, m.ranges]));
  assert.deepStrictEqual(Object.keys(by).sort(), ['a', 'b'], 'le task unite non contano');
  assert.deepStrictEqual(by.a, [{ start: 5, end: 5, kind: 'change', added: 1, removed: 1 }, { start: 12, end: 12, kind: 'add', added: 2, removed: 0 }]);
  assert.deepStrictEqual(by.b, [{ start: 5, end: 6, kind: 'change', added: 2, removed: 2 }, { start: 17, end: 18, kind: 'del', added: 0, removed: 2 }]);
  assert.strictEqual(read(path.join(repo, 'src/cart.js'))[4], 'riga 3', 'la riga 5 del file guardato è la riga 3 di partenza');
  const ma = info.marks.find(m => m.t.id === 'a');
  assert.deepStrictEqual(ma.color, TC.taskColor('a'));
  assert.strictEqual(ma.initials, 'EO');

  // il riquadro sulla riga 5: tutte e due, con stato, fase, richiesta e i comandi
  const md = MK.hoverMarkdown(info, 5);
  assert.match(md, /2 task cambiano questa riga/);
  assert.match(md, /\*\*EO · Esporta gli ordini\*\*/);
  assert.match(md, /\*\*CC · Coupon nel carrello\*\*/);
  assert.match(md, /Claude sta lavorando · Codice e test · 40%/);
  assert.match(md, /Richiesta:\* Richiesta di Coupon nel carrello/);
  assert.match(md, /sostituisce 2 righe con 2/);
  const links = [...md.matchAll(/\]\(command:([\w.]+)\?([^)]+)\)/g)].map(m => [m[1], JSON.parse(decodeURIComponent(m[2]))[0]]);
  assert.deepStrictEqual(links.slice(0, 2), [['maatStudio.open', { project: repo, task: 'a', view: 'flow' }], ['maatStudio.marksDiff', { project: repo, task: 'a', file: 'src/cart.js' }]]);
  assert.match(MK.hoverMarkdown(info, 12), /Una task cambia questa riga[\s\S]*aggiunge 2 righe qui sotto/);
  assert.match(MK.hoverMarkdown(info, 17), /toglie 2 righe/);
  assert.strictEqual(MK.hoverMarkdown(info, 9), null, 'riga non toccata: niente riquadro');
  // il CodeLens: righe 5-6 toccate da tutte e due
  const g = MK.lensGroups(info.marks.map(m => ({ id: m.t.id, ranges: m.ranges })), []);
  assert.deepStrictEqual(g.map(x => [x.line, x.ids.sort()]), [[5, ['a', 'b']]]);
  assert.strictEqual(MK.lensTitle(info, g[0]), '⚠ modificata da 2 task: EO Esporta gli ordini, CC Coupon nel carrello');

  // nel worktree di a: contano le altre task (b), non a; le righe di b portate nel file di a (+2 righe di a dopo la 10)
  const inA = await eng.compute(model, path.join(a.worktree, 'src', 'cart.js'));
  assert.strictEqual(inA.viewer.id, 'a');
  assert.deepStrictEqual(inA.marks.map(m => m.t.id), ['b']);
  assert.deepStrictEqual(inA.marks[0].ranges, [{ start: 3, end: 4, kind: 'change', added: 2, removed: 2 }, { start: 17, end: 18, kind: 'del', added: 0, removed: 2 }]);
  assert.match(MK.hoverMarkdown(inA, 3), /Altre task che cambiano questa riga/);

  // in memoria: di nuovo, nessuna chiamata a git; un file nessuno tocca: nessuna chiamata
  const n = eng.calls();
  await eng.compute(model, path.join(repo, 'src', 'cart.js'));
  assert.strictEqual(eng.calls(), n, 'risultato in memoria');
  assert.strictEqual(await eng.compute(model, path.join(repo, 'src', 'quiet.js')), null);
  assert.strictEqual(await eng.compute(model, path.join(path.dirname(repo), 'altrove.js')), null, 'fuori dai progetti');
  assert.strictEqual(eng.calls(), n, 'i file che nessuna task tocca non costano nulla');
  // a cambia ancora il file: si ricalcola
  x = read(path.join(a.worktree, 'src/cart.js')); x[0] = 'riga 1 di a'; write(path.join(a.worktree, 'src/cart.js'), x);
  const fresh = await eng.compute(model, path.join(repo, 'src', 'cart.js'));
  assert.ok(eng.calls() > n);
  assert.deepStrictEqual(fresh.marks.find(m => m.t.id === 'a').ranges[0], { start: 3, end: 3, kind: 'change', added: 1, removed: 1 });
});

test('file spostato, file tolto, file nuovo non ancora in git', async () => {
  const { repo, mk } = fixture();
  const c = mk('c', 'Rinomina il modulo'), d = mk('d', 'Togli il vecchio');
  sh(c.worktree, 'mv', 'src/old.js', 'src/new.js');
  const x = read(path.join(c.worktree, 'src/new.js')); x[1] = 'riga 2 di c'; write(path.join(c.worktree, 'src/new.js'), x);
  sh(c.worktree, 'commit', '-q', '-am', 'sposta');
  write(path.join(c.worktree, 'src/fresh.js'), ['a', 'b', 'c']);
  setFiles(c, [{ status: 'A', file: 'src/fresh.js', uncommitted: true }, { status: 'A', file: 'src/new.js', uncommitted: false }, { status: 'D', file: 'src/old.js', uncommitted: false }]);
  fs.unlinkSync(path.join(d.worktree, 'src/gone.js'));
  setFiles(d, [{ status: 'D', file: 'src/gone.js', uncommitted: true }]);
  const model = { projects: [{ repo, name: 'negozio', tasks: [c, d] }] };
  const eng = MK.createEngine();
  const old = await eng.compute(model, path.join(repo, 'src', 'old.js'));
  assert.strictEqual(old.marks[0].renamedTo, 'src/new.js');
  assert.deepStrictEqual(old.marks[0].ranges, [{ start: 2, end: 2, kind: 'change', added: 1, removed: 1 }], 'le righe cambiate nel file spostato');
  assert.match(MK.hoverMarkdown(old, 1), /sposta il file in src\/new\.js/);
  assert.match(MK.hoverMarkdown(old, 2), /\]\(command:maatStudio\.marksDiff\?[^)]*new\.js/, 'le differenze sul file col nome nuovo');
  const gone = await eng.compute(model, path.join(repo, 'src', 'gone.js'));
  assert.deepStrictEqual(gone.marks[0].ranges, [{ start: 1, end: 4, kind: 'del', added: 0, removed: 4 }]);
  assert.strictEqual(gone.marks[0].deleted, true);
  // un'altra task crea lo stesso file nuovo: nel worktree di d, il file nuovo di c è tutto aggiunto in cima
  write(path.join(d.worktree, 'src/fresh.js'), ['z']);
  const fresh = await eng.compute(model, path.join(d.worktree, 'src', 'fresh.js'));
  assert.deepStrictEqual(fresh.marks.map(m => [m.t.id, m.ranges]), [['c', [{ start: 1, end: 1, kind: 'add', added: 3, removed: 0 }]]]);
});

// ---------- il colore ----------
test('colore e sigla: stabili, dalla tavolozza, uguali nell\'estensione e nel pannello', () => {
  // valori fissi: se cambiano, cambiano i colori di tutte le task già create
  assert.deepStrictEqual(['a', 'b', 't-1', 'esporta-ordini'].map(id => TC.taskColor(id).name), ['blue', 'green', 'green', 'magenta']);
  assert.strictEqual(TC.hash('a'), 0xe40c292c >>> 0);
  for (let i = 0; i < 50; i++) assert.deepStrictEqual(TC.taskColor('t-' + i), TC.taskColor('t-' + i));
  const used = new Set(Array.from({ length: 200 }, (_, i) => TC.taskColor(`task-${i}`).index));
  assert.strictEqual(used.size, TC.PALETTE.length, 'tutti i colori della tavolozza vengono usati');
  assert.ok(TC.PALETTE.every(c => /^terminal\.ansi(Blue|Magenta|Green|Yellow|Cyan)$/.test(c.ansi)), 'solo colori ANSI del tema, niente rosso');
  assert.strictEqual(TC.taskColor('a').css, 'var(--vscode-terminal-ansiBlue, #4c9aff)');
  assert.strictEqual(TC.taskInitials('Esporta gli ordini in CSV'), 'EO');
  assert.strictEqual(TC.taskInitials('Coupon · proposta 2'), 'C');
  assert.strictEqual(TC.taskInitials('Il tè'), 'IT', 'parole corte se non ce ne sono di lunghe');
  assert.strictEqual(TC.taskInitials('Export in CSV degli ordini'), 'EC', 'le sigle contano');
  assert.strictEqual(TC.taskInitials(''), '#');

  // il pannello carica lo stesso file (tag <script> in extension.js) e lo usa per righe, intestazione e mappa
  const ROOT = path.join(__dirname, '..');
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const ctx = vm.createContext({ document: any(), addEventListener() {}, requestAnimationFrame: () => 0, setTimeout, clearTimeout, console });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("window.MaatI18n.setLang('it')", ctx);
  const run = (e, d) => { ctx.D = d; return vm.runInContext(e, ctx); };
  const t = { id: 'esporta-ordini', title: 'Esporta gli ordini', st: 'run', at: 1, percent: 10 };
  assert.strictEqual(run('tchip(D)', t), `<span class="tchip" style="--tc:${TC.taskColor(t.id).css}" aria-hidden="true">EO</span>`);
  assert.match(run("tchip(D, 'lg')", t), /class="tchip lg"/);
  const svg = run('taskMapSvg(D)', { repo: '/r/negozio', order: [], links: [], tasks: [t, { id: 'b', title: 'Coupon', st: 'done', at: 4 }] });
  assert.ok(svg.includes(`<circle class="mring" cx="70" cy="${/cy="(\d+)"/.exec(svg)[1]}" r="18" style="--tc:${TC.taskColor(t.id).css}"/>`), 'anello nel colore della task');
  assert.match(svg, /<text class="ml"[^>]*>Coupon<\/text><text class="mlini"[^>]*style="--tc:var\(--vscode-terminal-ansiGreen, #3fb950\)">C<\/text>/, 'la sigla sotto il titolo, nel colore della task');
  // i file del pannello che mostrano le task usano la sigla
  for (const f of ['chrome.js', 'home.js', 'project.js', 'flow.js', 'task.js']) assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', f), 'utf8'), /\$\{tchip\(t/, `${f} senza sigla`);
});

// ---------- nell'editor, con un VS Code finto ----------
function fakeCode(config = {}) {
  const ev = () => { const fns = []; const f = fn => { fns.push(fn); return { dispose() {} }; }; f.fire = x => fns.forEach(g => g(x)); return f; };
  const editors = [], cmds = {}, executed = [];
  const vscode = {
    ThemeColor: class { constructor(id) { this.id = id; } },
    Range: class { constructor(a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c, character: d }; } },
    Hover: class { constructor(c) { this.contents = c; } }, CodeLens: class { constructor(r, c) { this.range = r; this.command = c; } },
    MarkdownString: class { constructor(s) { this.value = s; } },
    EventEmitter: class { constructor() { this.event = ev(); } fire(x) { this.event.fire(x); } },
    OverviewRulerLane: { Center: 2 },
    window: { visibleTextEditors: editors, createTextEditorDecorationType: o => ({ options: o, dispose() {} }), onDidChangeVisibleTextEditors: ev(), showQuickPick: async items => items[0] },
    workspace: { getConfiguration: () => ({ get: (k, d) => (k in config ? config[k] : d) }), onDidSaveTextDocument: ev(), onDidChangeConfiguration: ev() },
    languages: { registerHoverProvider: (s, p) => { vscode._hover = p; return { dispose() {} }; }, registerCodeLensProvider: (s, p) => { vscode._lenses = p; return { dispose() {} }; } },
    commands: { registerCommand: (id, fn) => { cmds[id] = fn; return { dispose() {} }; }, executeCommand: async (...a) => { executed.push(a); if (a[0] === 'vscode.executeDocumentSymbolProvider') return vscode._symbols || []; } },
  };
  const open = (fsPath, lineCount = 40) => { const e = { document: { uri: { scheme: 'file', fsPath }, lineCount }, decos: new Map(), setDecorations(t, r) { this.decos.set(t, r); } }; editors.push(e); return e; };
  return { vscode, open, cmds, executed, config };
}

test('nell\'editor: barrette nel colore della task, riquadro, CodeLens, «Differenze»; spento con maatStudio.editorMarks', async () => {
  const { repo, mk } = fixture();
  const a = mk('a', 'Esporta gli ordini'), b = mk('b', 'Coupon nel carrello');
  for (const [t, txt] of [[a, 'di a'], [b, 'di b']]) { const x = read(path.join(t.worktree, 'src/cart.js')); x[2] = `riga 3 ${txt}`; write(path.join(t.worktree, 'src/cart.js'), x); setFiles(t, [{ status: 'M', file: 'src/cart.js', uncommitted: true }]); }
  const model = { projects: [{ repo, name: 'negozio', tasks: [a, b] }] };
  const f = fakeCode();
  const diffs = [];
  const marks = MK.createMarks(f.vscode, { getModel: () => model, openDiff: (t, file) => diffs.push([t.id, file]) });
  const ed = f.open(path.join(repo, 'src', 'cart.js'));
  const other = f.open(path.join(repo, 'src', 'quiet.js'));
  await marks.now();
  const painted = [...ed.decos].filter(([, r]) => r.length);
  const want = new Set([TC.taskColor('a').index, TC.taskColor('b').index]);
  assert.strictEqual(painted.length, want.size, 'un tipo di decorazione per colore');
  for (const [type, ranges] of painted) {
    assert.strictEqual(type.options.borderColor.id, type.options.overviewRulerColor.id);
    assert.ok([...want].some(i => TC.PALETTE[i].ansi === type.options.borderColor.id), 'nel colore della task');
    assert.deepStrictEqual(ranges.map(r => [r.start.line, r.end.line]), [[2, 2]]);
  }
  assert.strictEqual([...other.decos.values()].flat().length, 0, 'il file che nessuno tocca resta pulito');
  const h = f.vscode._hover.provideHover(ed.document, { line: 2 });
  assert.match(h.contents.value, /2 task cambiano questa riga/);
  assert.deepStrictEqual(h.contents.isTrusted, { enabledCommands: ['maatStudio.open', 'maatStudio.marksDiff'] });
  assert.strictEqual(f.vscode._hover.provideHover(ed.document, { line: 7 }), null);
  f.vscode._symbols = [{ name: 'total', kind: 11, range: { start: { line: 0 }, end: { line: 9 } } }];
  const lenses = await f.vscode._lenses.provideCodeLenses(ed.document);
  assert.strictEqual(lenses.length, 1);
  assert.strictEqual(lenses[0].range.start.line, 0, 'sopra la funzione');
  assert.match(lenses[0].command.title, /^⚠ modificata da 2 task: /);
  assert.strictEqual(lenses[0].command.command, 'maatStudio.marksPick');
  await f.cmds['maatStudio.marksPick'](lenses[0].command.arguments[0]);
  assert.deepStrictEqual(f.executed.find(x => x[0] === 'maatStudio.open'), ['maatStudio.open', { project: repo, task: lenses[0].command.arguments[0].tasks[0], view: 'flow' }], 'apre la task nel pannello');
  await f.cmds['maatStudio.marksDiff']({ project: repo, task: 'b', file: 'src/cart.js' });
  assert.deepStrictEqual(diffs, [['b', 'src/cart.js']]);

  // spento: barrette tolte, niente riquadro né CodeLens
  f.config.editorMarks = false;
  await marks.now();
  assert.strictEqual([...ed.decos.values()].flat().length, 0, 'decorazioni tolte');
  assert.strictEqual(f.vscode._hover.provideHover(ed.document, { line: 2 }), null);
  assert.deepStrictEqual(await f.vscode._lenses.provideCodeLenses(ed.document), []);
  // riacceso: tornano
  f.config.editorMarks = true;
  await marks.now();
  assert.strictEqual([...ed.decos.values()].flat().length, 2);
  marks.dispose();
});

test('package.json: l\'impostazione maatStudio.editorMarks, accesa, con i testi in inglese e in italiano', () => {
  const ROOT = path.join(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const s = pkg.contributes.configuration.properties['maatStudio.editorMarks'];
  assert.deepStrictEqual([s.type, s.default, s.description], ['boolean', true, '%config.editorMarks.description%']);
  for (const f of ['package.nls.json', 'package.nls.it.json']) assert.ok(JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'))['config.editorMarks.description'], f);
});
