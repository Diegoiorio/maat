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
  const answers = [];
  const f = fakeVscode(repo, answers);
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
  return { root, repo, f, answers, boxes, providers, file, diag, doc, api, done, tasks };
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
    const nTasks = E.tasks().length;
    await E.f.send({ type: 'action', action: 'fixTests', project: E.repo, id: a.id, arg: '' });
    // la correzione fa parte della stessa task: la richiesta va alla sua sessione, nessuna task nuova
    assert.strictEqual(E.tasks().length, nTasks, 'nessuna task nuova');
    const said = E.f.terminals.flatMap(x => x.sent).join('\n');
    assert.match(said, /I test di questa task sono rossi \(1 falliti su 4\), comando «node --test»\. Falliti: applica lo sconto del 10%/);
    assert.ok(!/\n/.test(said.split('\n').find(x => /sono rossi/.test(x)).trim()), 'una riga sola');
    assert.ok(E.f.posted.some(m => m.type === 'toast' && /nella stessa task «Sconti sul carrello»/.test(m.text)));
    // la prova insieme rossa
    fs.writeFileSync(path.join(await S.home(E.repo), 'tests', 'insieme.json'), JSON.stringify({ ok: false, at: Date.now(), command: 'npm test', tasks: [{ id: 'x', title: 'Uno' }, { id: 'y', title: 'Due' }], failed: 2, tail: 'FAILED tests/test_a.py::test_b - boom' }));
    await E.f.send({ type: 'action', action: 'fixCombined', project: E.repo });
    const g = E.tasks().find(x => /^Fai tornare verdi i test che falliscono unendo/.test(x.request));
    assert.ok(g, 'task creata dalla prova insieme');
    assert.match(g.request, /Uno → Due/);
    assert.match(g.request, /- tests\/test_a\.py::test_b/);
    assert.ok(!g.startedFrom, 'dal ramo principale');
    // le task della prova non ci sono più: parte dal ramo principale, e il brief lo dice
    assert.match(g.request, /Le task della prova insieme sono già unite o non ci sono più: questa cartella parte da main\.\nNon ci sono più, e non sono in questa cartella: «Uno», «Due»\./);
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
  assert.match(vm.runInContext("fixTestsBtn(T, { ok: false, suite: 'Unit' })", ctx), /data-act="fixTests" data-id="t1" data-arg="Unit"[^>]*>✚ Fai correggere a Claude/);
  assert.match(vm.runInContext("fixTestsBtn({ id: 't1', st: 'done', worktree: '/w' }, { ok: false })", ctx), /nella stessa task[^>]*>↻ Fai correggere a Claude/, 'con la cartella: nella stessa task');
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

// ---------- il contesto delle correzioni: il codice da correggere c'è davvero ----------
const A = require('../lib/actions');
const C = require('../lib/combine');
const show = (cwd, rev, file) => sh(cwd, 'show', `${rev}:${file}`);
const reg = async repo => require('../lib/model').loadRegistry(repo);
const changed = (cwd, a, b) => sh(cwd, 'diff', '--name-only', a, b).split('\n').filter(Boolean);
async function newTask(E, request) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request, start: 'go' } });
  return E.tasks().find(x => x.request === request);
}
// L'editor su un file del worktree di una task, con le righe a..b selezionate (da 0).
function editOn(E, file, code, a, b) {
  const doc = { uri: E.f.vscode.Uri.file(file), languageId: 'javascript', getText(r) { if (!r) return code; return code.split('\n').slice(r.start.line, r.end.line + 1).join('\n'); } };
  E.f.vscode.window.activeTextEditor = { document: doc, selection: { isEmpty: false, start: { line: a, character: 0 }, end: { line: b, character: 20 }, active: { line: b, character: 20 } } };
}

test('correzione dall\'editor su una task non unita: parte dal suo ramo con il codice da correggere, si unisce dopo di lei, senza doppioni', { timeout: 90000 }, async () => {
  const E = setup();
  try {
    await E.f.vscode._cmds['maatStudio.open']();
    await E.f.send({ type: 'ready' });
    const a = await newTask(E, 'Prezzo finale');
    // il codice nuovo c'è solo nella cartella della task, e non è ancora in un commit
    const code = 'function finale(p) {\n  return p * sconto;\n}\n';
    const nf = path.join(a.worktree, 'src', 'finale.js');
    fs.writeFileSync(nf, code);
    await E.api._test.refresh({ simulate: true });
    editOn(E, nf, code, 1, 1);
    E.f.reply = undefined;
    const n = E.tasks().length;
    // la scelta sulle modifiche non in un commit: chiusa → nessuna task, la cartella della task com'era
    E.answers.push(undefined);
    await E.f.vscode._cmds['maatStudio.fixWithTask']();
    assert.ok(E.f.shown.some(x => /«Prezzo finale»: ci sono modifiche non ancora in un commit\. La correzione parte dal ramo della task/.test(x)), E.f.shown.join('\n'));
    assert.strictEqual(E.tasks().length, n, 'annullato: nessuna task');
    assert.match(sh(a.worktree, 'status', '--porcelain'), /\?\? src\/finale\.js/, 'e nessun commit');
    // «Salva in un commit»: il codice va nel ramo della task e la correzione parte da lì
    E.answers.push('Salva in un commit');
    await E.f.vscode._cmds['maatStudio.fixWithTask']();
    assert.match(E.boxes.pop().prompt, /Parte dal ramo di «Prezzo finale» e si unisce dopo di lei\./);
    const fx = E.tasks().find(x => /^Correggi il codice in src\/finale\.js:2/.test(x.request));
    assert.ok(fx, 'task correttiva creata');
    assert.strictEqual(fx.startedFrom, a.id);
    assert.strictEqual(fs.readFileSync(path.join(fx.worktree, 'src', 'finale.js'), 'utf8'), code, 'la correzione vede il codice da correggere');
    assert.match(fx.request, /Il codice da correggere è quello della task «Prezzo finale» \(ramo maat\/[\w-]+\): questa cartella parte dal suo ultimo commit\. Le modifiche di quella task ci sono già/);
    assert.strictEqual(fs.readFileSync(nf, 'utf8'), code, 'i file della task non cambiano');
    assert.strictEqual(sh(a.worktree, 'status', '--porcelain'), '', 'salvati nel suo ramo');
    assert.strictEqual(show(a.worktree, 'HEAD', 'src/finale.js'), code.trimEnd());
    assert.deepStrictEqual((await reg(E.repo)).tasks.find(x => x.id === fx.id).mergeAfter, [{ id: a.id, title: 'Prezzo finale' }]);
    // la correzione, poi l'unione: prima di «Prezzo finale» no, porterebbe in main anche il suo codice
    const fixed = 'function finale(p, sconto = 0) {\n  return p * (1 - sconto);\n}\n';
    fs.writeFileSync(path.join(fx.worktree, 'src', 'finale.js'), fixed);
    const c0 = await A.mergeCheck(E.repo, fx.id);
    assert.ok(c0.problems.includes('Prima va unita «Prezzo finale»: questa correzione parte dal suo codice.'), c0.problems.join(' '));
    await assert.rejects(A.mergeTask(E.repo, fx.id), /Prima va unita «Prezzo finale»/);
    assert.strictEqual(sh(E.repo, 'ls-tree', '--name-only', 'main', 'src/'), 'src/calc.js', 'main non ha preso niente');
    // la task d'origine continua a lavorare dopo la correzione: anche questo si unisce senza conflitti
    fs.writeFileSync(path.join(a.worktree, 'src', 'altro.js'), 'altro\n');
    await A.mergeTask(E.repo, a.id);
    assert.deepStrictEqual((await A.mergeCheck(E.repo, fx.id)).problems, []);
    await A.mergeTask(E.repo, fx.id);
    assert.strictEqual(show(E.repo, 'main', 'src/finale.js'), fixed.trimEnd(), 'in main la versione corretta');
    assert.strictEqual(show(E.repo, 'main', 'src/altro.js'), 'altro');
    // l'unione della correzione porta solo la correzione: nessuna modifica di «Prezzo finale» due volte
    assert.deepStrictEqual(changed(E.repo, 'HEAD^1', 'HEAD'), ['src/finale.js']);
    assert.strictEqual(sh(E.repo, 'diff', 'HEAD^1', 'HEAD').split('\n').filter(l => /^[+-](?![+-]{2})/.test(l)).length, 4, 'solo le due righe corrette');
  } finally { E.done(); }
});

test('correzione dai test rossi con modifiche non in un commit: va alla stessa task, la cartella resta com\'è, nessuna domanda', { timeout: 60000 }, async () => {
  const E = setup();
  try {
    await E.f.vscode._cmds['maatStudio.open']();
    await E.f.send({ type: 'ready' });
    const a = await newTask(E, 'Arrotonda');
    fs.writeFileSync(path.join(a.worktree, 'bozza.js'), 'x\n');
    await S.saveTestRun(E.repo, a.id, { ok: false, code: 1, at: Date.now(), ms: 10, command: 'node --test', suite: 'Test', passed: 0, failed: 1, tail: 'not ok 1 - arrotonda' });
    await E.api._test.refresh();
    const n = E.tasks().length, asked = E.answers.length;
    await E.f.send({ type: 'action', action: 'fixTests', project: E.repo, id: a.id, arg: '' });
    assert.strictEqual(E.tasks().length, n, 'nessuna task nuova');
    assert.strictEqual(E.answers.length, asked, 'nessuna domanda: la correzione lavora sulle stesse modifiche');
    assert.match(E.f.terminals.flatMap(x => x.sent).join('\n'), /Falliti: arrotonda/);
    assert.match(sh(a.worktree, 'status', '--porcelain'), /\?\? bozza\.js/, 'restano dove sono');
  } finally { E.done(); }
});

test('correzione dall\'editor nella cartella principale con il file non in un commit: avviso e scelta, mai in silenzio', { timeout: 60000 }, async () => {
  const E = setup();
  try {
    await E.api._test.refresh({ simulate: true });
    fs.appendFileSync(E.file, '// da finire\n');
    E.f.vscode.window.activeTextEditor = { document: E.doc, selection: { isEmpty: false, start: { line: 1, character: 0 }, end: { line: 2, character: 5 }, active: { line: 2, character: 5 } } };
    const n = E.tasks().length;
    E.answers.push(undefined); // l'avviso: chiuso
    await E.f.vscode._cmds['maatStudio.fixWithTask']();
    assert.ok(E.f.shown.some(x => /src\/calc\.js ha modifiche non ancora in un commit nella cartella principale: la correzione parte dall'ultimo commit di main/.test(x)), E.f.shown.join('\n'));
    assert.strictEqual(E.tasks().length, n, 'annullato: nessuna task');
    E.answers.push('Parti dall\'ultimo commit');
    await E.f.vscode._cmds['maatStudio.fixWithTask']();
    assert.strictEqual(E.tasks().length, n + 1, 'scelto: la task parte');
    // un file non salvato nell'editor: si chiede di salvarlo
    let saved = 0;
    const dirty = { ...E.doc, isDirty: true, save: async () => { saved++; return true; } };
    sh(E.repo, 'checkout', '--', 'src/calc.js');
    E.f.vscode.window.activeTextEditor = { document: dirty, selection: { isEmpty: false, start: { line: 1, character: 0 }, end: { line: 2, character: 5 }, active: { line: 2, character: 5 } } };
    E.answers.push('Salva e continua');
    await E.f.vscode._cmds['maatStudio.fixWithTask']();
    assert.ok(E.f.shown.some(x => /ha modifiche non salvate nell'editor/.test(x)));
    assert.strictEqual(saved, 1);
    assert.strictEqual(E.tasks().length, n + 2);
  } finally { E.done(); }
});

test('correzione dalla prova insieme rossa: parte dall\'unione delle task (lo stesso codice provato), si unisce dopo tutte, senza portarle in main prima', { timeout: 90000 }, async () => {
  const E = setup();
  try {
    await E.f.vscode._cmds['maatStudio.open']();
    await E.f.send({ type: 'ready' });
    const a = await newTask(E, 'Uno');
    const b = await newTask(E, 'Due');
    fs.writeFileSync(path.join(a.worktree, 'uno.txt'), 'uno\n');            // non in un commit
    fs.writeFileSync(path.join(b.worktree, 'due.txt'), 'due\n');
    sh(b.worktree, 'add', '-A'); sh(b.worktree, 'commit', '-q', '-m', 'due'); // in un commit
    await E.api._test.refresh();
    const res = await C.combineAndTest(E.repo, 'main', [a, b], 'node -e "process.exit(1)"');
    assert.strictEqual(res.ok, false);
    await E.api._test.refresh();
    const mainBefore = sh(E.repo, 'rev-parse', 'main');
    E.answers.push('Salva in un commit'); // «Uno» ha modifiche non in un commit
    await E.f.send({ type: 'action', action: 'fixCombined', project: E.repo });
    assert.match(E.boxes.pop().prompt, /Parte dall'unione delle task della prova insieme e si unisce dopo di loro\./);
    assert.ok(E.f.shown.some(x => /^«Uno»: ci sono modifiche non ancora in un commit/.test(x)), E.f.shown.join('\n'));
    const g = E.tasks().find(x => /^Fai tornare verdi i test che falliscono unendo/.test(x.request));
    assert.ok(g, 'task correttiva creata');
    assert.strictEqual(sh(g.worktree, 'rev-parse', 'HEAD^{tree}'), sh(E.repo, 'rev-parse', `${res.merged}^{tree}`), 'lo stesso codice della prova');
    assert.strictEqual(fs.readFileSync(path.join(g.worktree, 'uno.txt'), 'utf8'), 'uno\n', 'c\'è il codice di «Uno»');
    assert.strictEqual(fs.readFileSync(path.join(g.worktree, 'due.txt'), 'utf8'), 'due\n', 'e quello di «Due»');
    const short = sh(g.worktree, 'rev-parse', 'HEAD').slice(0, 10);
    assert.ok(g.request.includes(`Il codice da correggere è l'unione di «Uno», «Due» su main (commit ${short}), lo stesso codice della prova insieme`), g.request);
    assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), mainBefore, 'main non si tocca');
    // l'integrazione: prima delle due task la correzione non entra in main (porterebbe con sé il loro codice)
    fs.writeFileSync(path.join(g.worktree, 'uno.txt'), 'uno, sistemato\n'); // la correzione tocca anche il codice di una task
    fs.writeFileSync(path.join(g.worktree, 'insieme.txt'), 'sistemato\n');
    assert.deepStrictEqual((await A.mergeCheck(E.repo, g.id)).problems, ['Prima va unita «Uno»: questa correzione parte dal suo codice.', 'Prima va unita «Due»: questa correzione parte dal suo codice.']);
    await A.mergeTask(E.repo, a.id);
    assert.deepStrictEqual((await A.mergeCheck(E.repo, g.id)).problems, ['Prima va unita «Due»: questa correzione parte dal suo codice.']);
    await A.mergeTask(E.repo, b.id);
    assert.deepStrictEqual((await A.mergeCheck(E.repo, g.id)).problems, [], 'nessun conflitto');
    await A.mergeTask(E.repo, g.id);
    assert.deepStrictEqual(changed(E.repo, 'HEAD^1', 'HEAD'), ['insieme.txt', 'uno.txt'], 'l\'unione della correzione porta solo la correzione');
    assert.deepStrictEqual(['uno.txt', 'due.txt', 'insieme.txt'].map(f => show(E.repo, 'main', f)), ['uno, sistemato', 'due', 'sistemato']);
  } finally { E.done(); }
});

test('correzione dalla prova insieme: una task eliminata non entra nella base (e il brief lo dice); una correttiva della task poi eliminata non si unisce', { timeout: 90000 }, async () => {
  const E = setup();
  try {
    await E.f.vscode._cmds['maatStudio.open']();
    await E.f.send({ type: 'ready' });
    const a = await newTask(E, 'Uno');
    const b = await newTask(E, 'Due');
    for (const [t, f] of [[a, 'uno.txt'], [b, 'due.txt']]) { fs.writeFileSync(path.join(t.worktree, f), `${f}\n`); sh(t.worktree, 'add', '-A'); sh(t.worktree, 'commit', '-q', '-m', f); }
    await E.api._test.refresh();
    const res = await C.combineAndTest(E.repo, 'main', [a, b], 'node -e "process.exit(1)"');
    assert.strictEqual(res.ok, false);
    await A.removeTask(E.repo, b.id, { force: true });
    await E.api._test.refresh();
    await E.f.send({ type: 'action', action: 'fixCombined', project: E.repo });
    const g = E.tasks().find(x => /^Fai tornare verdi i test che falliscono unendo/.test(x.request));
    assert.ok(g, 'task correttiva creata');
    assert.ok(fs.existsSync(path.join(g.worktree, 'uno.txt')) && !fs.existsSync(path.join(g.worktree, 'due.txt')), 'solo il codice di «Uno»');
    assert.match(g.request, /l'unione di «Uno» su main \(commit [0-9a-f]{10}\), rifatta ora dagli ultimi commit delle task: può essere diverso da quello della prova insieme/);
    assert.match(g.request, /Non ci sono più, e non sono in questa cartella: «Due»\./);
    assert.deepStrictEqual((await reg(E.repo)).tasks.find(x => x.id === g.id).mergeAfter, [{ id: a.id, title: 'Uno' }]);
    // una correttiva dall'editor di «Uno», poi «Uno» eliminata senza unirla: la correttiva ha il suo codice, non si unisce
    editOn(E, path.join(a.worktree, 'uno.txt'), 'uno.txt\n', 0, 0);
    E.f.reply = 'Sistema uno';
    await E.f.vscode._cmds['maatStudio.fixWithTask']();
    const fx = E.tasks().find(x => /^Sistema uno/.test(x.request));
    assert.ok(fx);
    await A.removeTask(E.repo, a.id, { force: true });
    assert.deepStrictEqual((await A.mergeCheck(E.repo, fx.id)).problems, ['Questa correzione contiene il codice di «Uno», che è stata eliminata senza essere unita: unendola porterei anche quel codice. Scartala, o uniscila a mano con git.']);
  } finally { E.done(); }
});
