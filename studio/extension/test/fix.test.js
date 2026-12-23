'use strict';
require('./lang-it');
// «Correggi con una task»: la richiesta generata (lib/fix.js) da selezione, diagnostiche e test rossi, con i suoi
// limiti; il comando, la lampadina (Code Action) e i pulsanti del pannello creano davvero la task, col VS Code finto.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

process.env.MAAT_STUDIO_CLAUDE_PROJECTS = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-fix-')); // mai i trascritti veri
const FX = require('../lib/fix');
const S = require('../lib/studio');
const { fakeVscode } = require('./helpers');
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

test('fix: dalla selezione — dove, il codice in un blocco, i problemi di quelle righe; prima riga cambiabile', () => {
  const f = FX.fromSelection({ file: 'src/calc.js', start: 2, end: 3, code: 'const x = 1;\nreturn x * prezzo;', language: 'javascript', diagnostics: [{ message: "'prezzo' is not defined.", source: 'eslint', code: 'no-undef', line: 3, severity: 0 }] });
  assert.strictEqual(f.instruction, 'Correggi il codice in src/calc.js:2-3');
  const r = FX.request(f);
  assert.match(r, /^Correggi il codice in src\/calc\.js:2-3\n\n/);
  assert.match(r, /```javascript\nconst x = 1;\nreturn x \* prezzo;\n```/);
  assert.match(r, /- src\/calc\.js:3 \[errore · eslint no-undef\] 'prezzo' is not defined\./);
  assert.match(r, /Trova la causa/);
  assert.match(FX.request(f, '  Sistema lo sconto\n  per favore '), /^Sistema lo sconto per favore\n\n/, 'la riga confermata, su una riga sola');
  // un blocco che contiene ``` non si chiude prima del tempo
  assert.match(FX.request(FX.fromSelection({ file: 'a.md', start: 1, end: 1, code: '```js\nx\n```' })), /~~~~\n```js\nx\n```\n~~~~/);
});

test('fix: limiti — codice enorme, troppe diagnostiche, messaggi lunghi: la richiesta resta corta', () => {
  const big = Array.from({ length: 5000 }, (_, i) => `riga ${i} ${'x'.repeat(40)}`).join('\n');
  const f = FX.fromSelection({ file: 'big.js', start: 1, end: 5000, code: big });
  const r = FX.request(f);
  assert.ok(r.length <= FX.MAX, `richiesta di ${r.length} caratteri`);
  assert.match(r, /… \(tagliato: 5000 righe in tutto\)/);
  assert.ok(!r.includes('riga 4999 '), 'la coda del codice enorme non entra');
  const diags = Array.from({ length: 30 }, (_, i) => ({ message: 'm'.repeat(1000) + i, source: 'ts', code: { value: 2304 }, line: i + 1, severity: i % 2 }));
  const d = FX.fromDiagnostics({ file: 'b.ts', diagnostics: diags });
  const rd = FX.request(d);
  assert.strictEqual(d.instruction, 'Correggi i 30 problemi segnalati in b.ts');
  assert.strictEqual((rd.match(/^- b\.ts:/gm) || []).length, FX.DIAG_MAX);
  assert.match(rd, /… e altri 18/);
  assert.ok(rd.length <= FX.MAX);
  // l'ultimo argine: qualunque contesto, la richiesta intera non supera MAX e finisce con cosa ci si aspetta
  const huge = FX.request({ instruction: 'Correggi', context: 'y'.repeat(50000) });
  assert.ok(huge.length <= FX.MAX, `richiesta di ${huge.length} caratteri`);
  assert.match(huge, /…\n\nTrova la causa/);
  assert.match(rd, /\[errore · ts 2304\]/, 'il codice di una diagnostica anche come oggetto { value }');
  assert.ok(!rd.includes('[avviso'), 'prima gli errori: i 12 elencati sono tutti errori');
});

test('fix: da una diagnostica sola — il messaggio nella prima riga e il codice intorno', () => {
  const d = FX.fromDiagnostics({ file: 'src/a.py', diagnostics: [{ message: 'Undefined name `foo`\n  dettagli', source: 'Pylance', line: 7, severity: 0 }], snippet: { start: 4, code: 'a\nb\nc\nfoo()\nd' }, language: 'python' });
  assert.strictEqual(d.instruction, 'Correggi il problema in src/a.py:7: Undefined name `foo` dettagli');
  const r = FX.request(d);
  assert.match(r, /Il codice intorno \(src\/a\.py:4-8\):\n```python\na\nb\nc\nfoo\(\)\nd\n```/);
});

test('fix: dai test rossi — comando, esito, nomi dei test falliti, solo le ultime righe utili', () => {
  const noise = Array.from({ length: 200 }, (_, i) => `ok ${i} - passa ${i}`).join('\n');
  const tail = `${noise}\n\n\x1b[31m✖ calcola lo sconto (3.2ms)\x1b[0m\n.....\nnot ok 201 - arrotonda i centesimi\nFAILED tests/test_cart.py::test_total - AssertionError\n--- FAIL: TestSum (0.00s)\n  ● Carrello › svuota\n# fail 4\n`;
  const f = FX.fromTests({ taskTitle: 'Sconti', suite: 'Unit', command: 'node --test', tail, passed: 200, failed: 4 });
  assert.strictEqual(f.instruction, 'Fai tornare verdi i test di «Sconti»');
  assert.deepStrictEqual(f.names, ['calcola lo sconto', 'arrotonda i centesimi', 'tests/test_cart.py::test_total', 'TestSum', 'Carrello › svuota']);
  const r = FX.request(f);
  assert.match(r, /Suite: Unit\nComando: node --test\nEsito: 4 falliti, 200 passati\nTest falliti:\n- calcola lo sconto\n/);
  assert.ok(!r.includes('\x1b'), 'senza colori');
  assert.ok(!/\n\.\.\.\.\.\n/.test(r), 'senza righe di soli simboli');
  assert.ok(!r.includes('passa 100'), 'solo le ultime righe');
  assert.ok(r.length <= FX.MAX);
  assert.strictEqual(FX.usefulTail('a\n\n   \n====\nb'), 'a\nb');
  // la prova insieme: l'ordine delle task
  const g = FX.fromTests({ together: ['Uno', 'Due'], command: 'npm test', tail: 'Tests: 1 failed' });
  assert.strictEqual(g.instruction, 'Fai tornare verdi i test che falliscono unendo le task pronte');
  assert.match(FX.request(g), /in quest'ordine: Uno → Due\./);
  assert.deepStrictEqual(FX.failedTestNames('✖ failing tests:\n✖ vero (1ms)'), ['vero']);
});

// ---------- con il VS Code finto ----------
function setup() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-fix-')));
  const repo = path.join(root, 'negozio');
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.mkdirSync(path.join(repo, 'src'));
  const code = 'function sconto(p) {\n  const x = 1;\n  return x * prezzo;\n}\n';
  fs.writeFileSync(path.join(repo, 'src', 'calc.js'), code); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const f = fakeVscode(repo, []);
  const boxes = [], providers = [];
  f.vscode.window.showInputBox = async o => { boxes.push(o); return f.reply === undefined ? o.value : f.reply; };
  f.vscode.CodeActionKind = { QuickFix: 'quickfix' };
  f.vscode.CodeAction = class { constructor(title, kind) { this.title = title; this.kind = kind; } };
  const file = path.join(repo, 'src', 'calc.js');
  const diag = { message: "'prezzo' is not defined.", source: 'eslint', code: 'no-undef', severity: 0, range: { start: { line: 2, character: 13 }, end: { line: 2, character: 19 } } };
  const diags = { [file]: [diag, { message: 'solo un suggerimento', severity: 3, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } }] };
  f.vscode.languages = { getDiagnostics: u => diags[u.fsPath] || [], registerCodeActionsProvider: (sel, prov, meta) => { providers.push({ sel, prov, meta }); return { dispose() {} }; } };
  const doc = { uri: f.vscode.Uri.file(file), languageId: 'javascript', getText(r) { if (!r) return code; const ls = code.split('\n'); return ls.slice(r.start.line, r.end.line + 1).join('\n'); } };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  const api = ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const done = () => { for (const s of subs) try { s.dispose(); } catch {} Module._load = orig; };
  const tasks = () => api._test.model().projects[0].tasks;
  return { root, repo, f, boxes, providers, file, diag, doc, api, done, tasks };
}

test('comando «Correggi con una task»: dalla selezione e dalla riga con un problema; Esc non crea nulla', { timeout: 60000 }, async () => {
  const E = setup();
  try {
    assert.strictEqual(typeof E.f.vscode._cmds['maatStudio.fixWithTask'], 'function', 'comando registrato');
    const pkg = require('../package.json');
    assert.ok(pkg.contributes.commands.some(c => c.command === 'maatStudio.fixWithTask' && c.title === '%command.fixWithTask%'));
    assert.ok(pkg.contributes.menus['editor/context'].some(m => m.command === 'maatStudio.fixWithTask'));
    for (const n of ['package.nls.json', 'package.nls.it.json']) assert.ok(require(`../${n}`)['command.fixWithTask'], n);
    await E.api._test.refresh({ simulate: true });
    // selezione delle righe 2-3 (la fine a inizio riga 4 non conta)
    E.f.vscode.window.activeTextEditor = { document: E.doc, selection: { isEmpty: false, start: { line: 1, character: 0 }, end: { line: 3, character: 0 }, active: { line: 3, character: 0 } } };
    E.f.reply = undefined; // conferma la riga proposta
    await E.f.vscode._cmds['maatStudio.fixWithTask']();
    assert.strictEqual(E.boxes[0].value, 'Correggi il codice in src/calc.js:2-3');
    assert.match(E.boxes[0].title, /negozio/);
    let t = E.tasks().find(x => /calc\.js:2-3/.test(x.request));
    assert.ok(t, 'task creata dalla selezione');
    assert.match(t.request, /```javascript\n {2}const x = 1;\n {2}return x \* prezzo;\n}\n```/);
    assert.match(t.request, /\[errore · eslint no-undef\] 'prezzo' is not defined\./, 'il problema di quelle righe');
    assert.ok(!/solo un suggerimento/.test(t.request), 'i suggerimenti non entrano');
    assert.ok(E.f.terminals.length >= 1, 'la task è partita');
    // nessuna selezione, cursore sulla riga 3: la diagnostica di quella riga; la prima riga cambiata dall'utente
    E.f.vscode.window.activeTextEditor = { document: E.doc, selection: { isEmpty: true, start: { line: 2, character: 3 }, end: { line: 2, character: 3 }, active: { line: 2, character: 3 } } };
    E.f.reply = 'Definisci prezzo nella funzione sconto';
    await E.f.vscode._cmds['maatStudio.fixWithTask']();
    t = E.tasks().find(x => /^Definisci prezzo/.test(x.request));
    assert.ok(t, 'task con la prima riga scelta');
    assert.match(t.request, /Il codice intorno \(src\/calc\.js:1-4\)/);
    // Esc: nessuna task in più
    const n = E.tasks().length;
    E.f.reply = null; E.f.vscode.window.showInputBox = async () => undefined;
    await E.f.vscode._cmds['maatStudio.fixWithTask']();
    assert.strictEqual(E.tasks().length, n);
  } finally { E.done(); }
});

test('lampadina: Code Action sulle diagnostiche dei file del progetto, che crea la task', { timeout: 60000 }, async () => {
  const E = setup();
  try {
    await E.api._test.refresh({ simulate: true });
    assert.strictEqual(E.providers.length, 1, 'Code Action registrata');
    assert.deepStrictEqual(E.providers[0].meta.providedCodeActionKinds, ['quickfix']);
    const prov = E.providers[0].prov;
    assert.deepStrictEqual(prov.provideCodeActions(E.doc, E.diag.range, { diagnostics: [] }), [], 'senza diagnostiche niente');
    const out = { uri: E.f.vscode.Uri.file(path.join(E.root, 'altro', 'x.js')) };
    assert.deepStrictEqual(prov.provideCodeActions(out, E.diag.range, { diagnostics: [E.diag] }), [], 'fuori dai progetti niente');
    const [a] = prov.provideCodeActions(E.doc, E.diag.range, { diagnostics: [E.diag] });
    assert.strictEqual(a.title, 'Correggi con una task di Maat Studio');
    assert.strictEqual(a.kind, 'quickfix');
    assert.strictEqual(a.command.command, 'maatStudio.fixWithTask');
    E.f.vscode.window.activeTextEditor = undefined; // dalla lampadina l'editor attivo può non esserci
    E.f.vscode.workspace.textDocuments = [E.doc];
    await E.f.vscode._cmds[a.command.command](...a.command.arguments);
    assert.strictEqual(E.boxes[0].value, "Correggi il problema in src/calc.js:3: 'prezzo' is not defined.");
    const t = E.tasks().find(x => /calc\.js:3:/.test(x.request));
    assert.ok(t, 'task creata dalla lampadina');
    assert.match(t.request, /```javascript\nfunction sconto\(p\) \{/);
  } finally { E.done(); }
});

test('pannello: «Correggi questo» sui test rossi di una task (parte dal suo ramo) e della prova insieme', { timeout: 60000 }, async () => {
  const E = setup();
  try {
    await E.f.vscode._cmds['maatStudio.open']();
    await E.f.send({ type: 'ready' });
    await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: 'Sconti sul carrello', start: 'go' } });
    const a = E.tasks().find(x => x.request === 'Sconti sul carrello');
    // niente di rosso: solo un avviso
    await E.f.send({ type: 'action', action: 'fixTests', project: E.repo, id: a.id, arg: '' });
    assert.ok(E.f.posted.some(m => m.type === 'toast' && /Nessun test rosso/.test(m.text)));
    await S.saveTestRun(E.repo, a.id, { ok: false, code: 1, at: Date.now(), ms: 1200, command: 'node --test', suite: 'Test', passed: 3, failed: 1, tail: 'ok 1 - a\n✖ applica lo sconto del 10% (2ms)\n# fail 1' });
    await E.api._test.refresh();
    await E.f.send({ type: 'action', action: 'fixTests', project: E.repo, id: a.id, arg: '' });
    assert.match(E.boxes.pop().prompt, /Parte dal ramo di «Sconti sul carrello»/);
    const t = E.tasks().find(x => /^Fai tornare verdi i test di «Sconti sul carrello»/.test(x.request));
    assert.ok(t, 'task creata dai test rossi');
    assert.strictEqual(t.startedFrom, a.id, 'parte dal ramo della task con i test rossi');
    assert.match(t.request, /Comando: node --test\nEsito: 1 falliti, 3 passati\nTest falliti:\n- applica lo sconto del 10%/);
    // la prova insieme rossa
    fs.writeFileSync(path.join(await S.home(E.repo), 'tests', 'insieme.json'), JSON.stringify({ ok: false, at: Date.now(), command: 'npm test', tasks: [{ id: 'x', title: 'Uno' }, { id: 'y', title: 'Due' }], failed: 2, tail: 'FAILED tests/test_a.py::test_b - boom' }));
    await E.f.send({ type: 'action', action: 'fixCombined', project: E.repo });
    const g = E.tasks().find(x => /^Fai tornare verdi i test che falliscono unendo/.test(x.request));
    assert.ok(g, 'task creata dalla prova insieme');
    assert.match(g.request, /Uno → Due/);
    assert.match(g.request, /- tests\/test_a\.py::test_b/);
    assert.ok(!g.startedFrom, 'dal ramo principale');
  } finally { E.done(); }
});

test('pannello: il pulsante «Correggi questo» compare solo accanto a un esito rosso', () => {
  const vm = require('vm');
  const ROOT = path.join(__dirname, '..');
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const ctx = vm.createContext({ document: any(), addEventListener() {}, requestAnimationFrame: () => 0, setTimeout, clearTimeout, console });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("window.MaatI18n.setLang('it')", ctx);
  ctx.T = { id: 't1', st: 'done' };
  assert.match(vm.runInContext("fixTestsBtn(T, { ok: false, suite: 'Unit' })", ctx), /data-act="fixTests" data-id="t1" data-arg="Unit"/);
  assert.strictEqual(vm.runInContext('fixTestsBtn(T, { ok: true })', ctx), '');
  assert.strictEqual(vm.runInContext("fixTestsBtn({ id: 't1', st: 'merged' }, { ok: false })", ctx), '');
  assert.match(vm.runInContext('fixCombinedBtn({ ok: false })', ctx), /data-act="fixCombined"/);
  assert.strictEqual(vm.runInContext('fixCombinedBtn({ ok: false, stoppedAt: { title: "x" } })', ctx), '', 'conflitto: niente da correggere coi test');
  // nessun test ancora eseguito: una riga che dice cosa fare
  assert.match(vm.runInContext("noTestsHint({ worktree: '/w', st: 'run' }, { testCommand: 'npm test' })", ctx), /eseguili prima di unire/);
  assert.match(vm.runInContext("noTestsHint({ worktree: '/w', st: 'run' }, {})", ctx), /Nessun comando dei test/);
  // e i pulsanti sono agganciati dove si vedono gli esiti
  assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', 'task.js'), 'utf8'), /fixTestsBtn\(t, last\)/);
  assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', 'flow.js'), 'utf8'), /fixCombinedBtn\(l\)/);
});
