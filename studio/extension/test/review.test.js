'use strict';
require('./lang-it');
// Revisione di una task: file cambiati e confronto con la base, commenti sulle righe che si accumulano per task (aggiunti,
// tolti, salvati), inviati all'agente in un messaggio solo e una volta sola; descrizione della PR pronta da copiare.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const RV = require('../lib/review');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
function repoWith(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-rv-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), c); }
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return { root, repo };
}
function boot(repo) {
  const answers = [];
  const f = fakeVscode(repo, answers);
  f.vscode._config.autoTests = false;
  const providers = {};
  f.vscode.workspace.registerTextDocumentContentProvider = (scheme, p) => { providers[scheme] = p; return { dispose() {} }; };
  const opened = [];
  const openDoc = f.vscode.workspace.openTextDocument;
  f.vscode.workspace.openTextDocument = async o => { opened.push(o); return openDoc(o); };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const close = () => { for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; };
  return { f, answers, refresh, close, providers, opened };
}
// Un editor attivo sul file, con le righe selezionate (da 0, come in VS Code).
function editorOn(f, uri, text, a, b, ch = 1) {
  f.vscode.window.activeTextEditor = { document: { uri, getText: () => text }, selection: { start: { line: a, character: 0 }, end: { line: b, character: ch } } };
}
const ctxValues = f => f.executed.filter(x => x[0] === 'setContext' && x[1] === 'maatStudio.taskFile').map(x => x[2]);

// ---------- lib pura ----------
test('commenti: aggiunti, tolti (solo se non inviati), salvati per task; presi e segnati inviati una volta sola', async () => {
  const { repo } = repoWith({ 'a.txt': 'a\n' });
  assert.strictEqual(await RV.addComment(repo, 't1', { file: 'a.js', line: 2, text: '   ' }), null, 'testo vuoto: niente');
  const c1 = await RV.addComment(repo, 't1', { file: 'src\\a.js', line: 3, endLine: 1, text: ' Rinomina ', code: 'let x = 1;\n\n' });
  const c2 = await RV.addComment(repo, 't1', { file: 'b.js', line: 7, endLine: 9, text: 'Manca il caso vuoto', code: 'if (a) {\n  go();\n}', side: 'base' });
  await RV.addComment(repo, 't2', { file: 'c.js', line: 1, text: 'Altra task' });
  assert.deepStrictEqual([c1.file, c1.line, c1.endLine, c1.text, c1.code, c1.side], ['src/a.js', 3, 3, 'Rinomina', 'let x = 1;', 'work']);
  assert.strictEqual(c2.side, 'base');
  const disk = JSON.parse(fs.readFileSync(await RV.reviewFile(repo, 't1'), 'utf8'));
  assert.deepStrictEqual(disk.comments.map(c => c.id), [c1.id, c2.id], 'salvati nel file della task');
  assert.ok((await RV.reviewFile(repo, 't1')).includes(path.join('.git', 'maat-studio', 'reviews')), 'nella cartella di Maat Studio, fuori dal worktree');
  assert.strictEqual((await RV.comments(repo, 't2')).length, 1, 'ogni task ha i suoi');

  assert.strictEqual(await RV.removeComment(repo, 't1', c1.id), true);
  assert.strictEqual(await RV.removeComment(repo, 't1', c1.id), false, 'già tolto');
  await RV.addComment(repo, 't1', { file: 'd.js', line: 4, text: 'Terzo' });
  const taken = await RV.takePending(repo, 't1');
  assert.deepStrictEqual(taken.map(c => c.file), ['b.js', 'd.js']);
  assert.deepStrictEqual(await RV.takePending(repo, 't1'), [], 'una seconda volta non c\'è niente da prendere');
  assert.ok((await RV.comments(repo, 't1')).every(c => c.sent), 'segnati inviati');
  assert.strictEqual(await RV.removeComment(repo, 't1', c2.id), false, 'un commento inviato non si toglie');
  await RV.unmark(repo, 't1', [c2.id]);
  assert.deepStrictEqual((await RV.takePending(repo, 't1')).map(c => c.id), [c2.id], 'invio fallito: torna da inviare');
  assert.ok(!fs.existsSync((await RV.reviewFile(repo, 't1')) + '.lock'), 'il lucchetto si toglie');
});

test('frammento citato: al massimo 40 righe, segnalato il taglio', () => {
  const long = Array.from({ length: 60 }, (_, i) => `riga ${i}`).join('\n');
  const c = RV.clipCode(long);
  assert.strictEqual(c.split('\n').length, 41);
  assert.ok(c.endsWith('\n…'));
  assert.strictEqual(RV.clipCode('a\r\nb\r\n'), 'a\nb');
});

test('messaggio per l\'agente: file:riga, codice citato con il recinto giusto, richiesta; una riga per il terminale', () => {
  const md = RV.compose([
    { file: 'src/a.js', line: 3, endLine: 5, text: 'Rinomina x in totale', code: 'let x = 1;', side: 'work' },
    { file: 'docs/b.md', line: 2, endLine: 2, text: 'Questo esempio va tenuto', code: 'usa ```js``` qui', side: 'base' },
  ], { title: 'Coupon', base: 'main' });
  assert.match(md, /^# Commenti di revisione su «Coupon»/);
  assert.match(md, /rispetto a main e ho lasciato 2 commenti/);
  assert.match(md, /## 1\. src\/a\.js:3-5\n\n```js\nlet x = 1;\n```\n\nRinomina x in totale/);
  assert.match(md, /## 2\. docs\/b\.md:2 \(versione di partenza, main\)\n\n````md\nusa ```js``` qui\n````/, 'il recinto è più lungo dei backtick citati');
  const line = RV.sendLine(2, '.maat/studio/reviews/x.md');
  assert.ok(!line.includes('\n'), 'una riga sola: nel terminale un a capo invierebbe il messaggio a metà');
  assert.strictEqual(line, 'Ho lasciato 2 commenti di revisione nel pannello di Maat Studio: leggi .maat/studio/reviews/x.md, applica le richieste (o spiega perché no) e rifai i test.');
  assert.match(RV.sendLine(1, 'r.md'), /^Ho lasciato un commento di revisione/);
});

test('descrizione PR: sezioni con test, prova insieme e Issue; senza test né Issue resta valida', () => {
  const t = {
    title: 'Coupon', branch: 'maat/coupon', request: 'Aggiungi i coupon\nal carrello', hasSpec: false, summary: 'Aggiunti i coupon.',
    todo: [{ text: 'Modello', done: true }, { text: 'UI', done: false }],
    files: [{ file: 'src/coupon.js', status: 'A', add: 10, del: 0 }, { file: 'src/cart.js', status: 'M', add: 3, del: 2 }, { file: 'piano.md', status: 'P', planned: true }],
    suites: [
      { name: 'Unit', command: 'npm test', enabled: true, state: 'fresh', last: { ok: true, passed: 12 } },
      { name: 'E2E', command: 'npm run e2e', enabled: true, state: 'stale', last: { ok: true } },
      { name: 'Lint', command: 'npm run lint', enabled: true, state: 'fresh', last: { ok: false, passed: 0, failed: 2 } },
    ],
    issue: { number: 42, url: 'https://github.com/o/r/issues/42' },
  };
  const md = RV.prDescription(t, { combined: { state: 'fresh', last: { ok: true, titles: ['Coupon', 'Sconti'] } } });
  assert.match(md, /^## Coupon\n\nAggiunti i coupon\./);
  assert.match(md, /### Richiesta\n\n> Aggiungi i coupon\n> al carrello/);
  assert.match(md, /### Piano\n\n- \[x\] Modello\n- \[ \] UI/);
  assert.match(md, /### File cambiati \(2 · \+13 −2\)/);
  assert.match(md, /\| `src\/coupon\.js` \| aggiunto \| 10 \| 0 \|/);
  assert.ok(!md.includes('piano.md'), 'i file solo previsti dal piano non sono cambiati');
  assert.match(md, /- ✅ \*\*Unit\*\*: verde su questo codice \(12 passati\) · `npm test`/);
  assert.match(md, /- ⚠️ \*\*E2E\*\*: da rifare/);
  assert.match(md, /- ❌ \*\*Lint\*\*: rossa su questo codice \(0 passati, 2 falliti\)/);
  assert.match(md, /### Prova insieme\n\n- ✅ Provata insieme a «Sconti»: test verdi\./);
  assert.match(md, /### Issue collegata\n\nRefs #42/);
  assert.match(md, /`maat\/coupon`/);

  const bare = RV.prDescription({ title: 'Solo', branch: 'b', request: 'r', files: [], suites: [{ name: 'Test', enabled: true, state: 'none', last: null }] }, {});
  assert.match(bare, /### File cambiati \(0 · \+0 −0\)\n\nNessun file cambiato\./);
  assert.match(bare, /### Test\n\nNessun test eseguito da Maat Studio su questa task\./);
  assert.ok(!/Refs #|Prova insieme|### Piano/.test(bare), 'niente Issue, prova insieme o piano se mancano');
  // con la specifica: la specifica al posto della richiesta; prova insieme di altre task: non compare
  const sp = RV.prDescription({ title: 'S', hasSpec: true, spec: '# Spec\nTesto', request: '# Spec\nTesto', files: [] }, { combined: { last: { ok: false, titles: ['Altra', 'Altra 2'] } } });
  assert.match(sp, /### Specifica\n\n<details><summary>Specifica della task<\/summary>\n\n# Spec\nTesto/);
  assert.ok(!sp.includes('### Richiesta') && !sp.includes('Prova insieme'));
});

// ---------- flusso dal pannello, con il VS Code finto ----------
test('pannello: file cambiati, confronto con la base, commenti dall\'editor, invio unico all\'agente, descrizione PR', async () => {
  const { repo } = repoWith({ 'src/a.js': 'uno\ndue\ntre\n', 'b.txt': 'b\n' });
  const { f, answers, refresh, close, providers, opened } = boot(repo);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'change', start: 'go' } });
    const t0 = last(f).projects[0].tasks.find(x => x.title === 'Coupon');
    const term = f.terminals.find(x => x.creationOptions.cwd === t0.worktree);
    assert.ok(term, 'il terminale dell\'agente della task');
    fs.writeFileSync(path.join(t0.worktree, 'src', 'a.js'), 'uno\nDUE\ntre\nquattro\n');
    fs.writeFileSync(path.join(t0.worktree, 'c.js'), 'nuovo\n');
    await refresh();
    const task = () => last(f).projects[0].tasks.find(x => x.id === t0.id);
    // elenco dei file con aggiunte e rimozioni
    assert.deepStrictEqual(task().files.map(x => [x.file, x.status, x.add, x.del]), [['c.js', 'A', 1, 0], ['src/a.js', 'M', 2, 1]]);
    assert.deepStrictEqual(task().review, [], 'nessun commento all\'inizio');
    // confronto: a sinistra la base (contenuto virtuale da git), a destra il file del worktree
    await f.send({ type: 'action', action: 'openFile', project: repo, id: t0.id, arg: 'src/a.js' });
    const d = f.executed.filter(x => x[0] === 'vscode.diff').pop();
    assert.strictEqual(d[1].scheme, 'maat-base');
    assert.strictEqual(d[1].path, '/src/a.js');
    assert.strictEqual(d[2].fsPath, path.join(t0.worktree, 'src', 'a.js'));
    assert.strictEqual(await providers['maat-base'].provideTextDocumentContent(d[1]), 'uno\ndue\ntre\n', 'la versione di partenza');

    // un file fuori dalle task: il menu non compare e il comando lo spiega
    editorOn(f, f.vscode.Uri.file(path.join(repo, 'b.txt')), 'b\n', 0, 0);
    await refresh();
    assert.strictEqual(ctxValues(f).pop(), false);
    await f.vscode._cmds['maatStudio.reviewComment']();
    assert.match(f.shown.pop(), /Apri un file di una task/);
    assert.deepStrictEqual(await RV.comments(repo, t0.id), []);

    // righe 2-3 del file della task (la selezione finisce all'inizio della 4: non conta)
    const text = 'uno\nDUE\ntre\nquattro\n';
    editorOn(f, f.vscode.Uri.file(path.join(t0.worktree, 'src', 'a.js')), text, 1, 3, 0);
    await refresh();
    assert.strictEqual(ctxValues(f).pop(), true, 'sul file di una task il menu «Commenta per l\'agente» compare');
    answers.push('Usa le minuscole come prima', undefined);
    await f.vscode._cmds['maatStudio.reviewComment']();
    // un secondo commento, sul lato «partenza» del confronto
    editorOn(f, d[1], 'uno\ndue\ntre\n', 0, 0);
    answers.push('Perché è stata tolta?', undefined);
    await f.vscode._cmds['maatStudio.reviewComment']();
    // e un terzo, poi tolto dal pannello
    editorOn(f, f.vscode.Uri.file(path.join(t0.worktree, 'c.js')), 'nuovo\n', 0, 0);
    answers.push('Da togliere', undefined);
    await f.vscode._cmds['maatStudio.reviewComment']();
    assert.deepStrictEqual(task().review.map(c => [c.file, c.line, c.endLine, c.side, c.code, c.text]), [
      ['src/a.js', 2, 3, 'work', 'DUE\ntre', 'Usa le minuscole come prima'],
      ['src/a.js', 1, 1, 'base', 'uno', 'Perché è stata tolta?'],
      ['c.js', 1, 1, 'work', 'nuovo', 'Da togliere'],
    ], 'i commenti si vedono nel modello del pannello');
    await f.send({ type: 'action', action: 'reviewRemove', project: repo, id: t0.id, arg: task().review[2].id });
    assert.deepStrictEqual(task().review.map(c => c.text), ['Usa le minuscole come prima', 'Perché è stata tolta?']);
    assert.strictEqual((await RV.comments(repo, t0.id)).length, 2, 'tolto anche dal file');

    // invio: un messaggio solo nel terminale dell'agente, con il file dei commenti; poi segnati inviati
    const before = term.sent.length;
    await f.send({ type: 'action', action: 'reviewSend', project: repo, id: t0.id });
    const sent = term.sent.slice(before);
    assert.strictEqual(sent.length, 1, 'una riga sola');
    const m = /^Ho lasciato 2 commenti di revisione nel pannello di Maat Studio: leggi (\.maat\/studio\/reviews\/[\w-]+\.md), applica/.exec(sent[0]);
    assert.ok(m, sent[0]);
    const md = fs.readFileSync(path.join(t0.worktree, m[1]), 'utf8');
    assert.match(md, /## 1\. src\/a\.js:2-3\n\n```js\nDUE\ntre\n```\n\nUsa le minuscole come prima/);
    assert.match(md, /## 2\. src\/a\.js:1 \(versione di partenza, main\)/);
    assert.ok(task().review.every(c => c.sent), 'segnati inviati');
    assert.ok(!sh(t0.worktree, 'status', '--porcelain').includes('.maat'), 'il file dei commenti resta fuori da git');
    // un secondo clic non rimanda niente
    await f.send({ type: 'action', action: 'reviewSend', project: repo, id: t0.id });
    assert.strictEqual(term.sent.length, before + 1, 'inviato una volta sola');
    assert.ok(f.posted.some(x => x.type === 'toast' && x.text === 'Nessun commento da inviare'));

    // terminale chiuso: la conversazione riprende con la riga dei commenti come primo messaggio
    term.dispose();
    editorOn(f, f.vscode.Uri.file(path.join(t0.worktree, 'src', 'a.js')), text, 3, 3);
    answers.push('Aggiungi un test', undefined);
    await f.vscode._cmds['maatStudio.reviewComment']();
    const nTerm = f.terminals.length;
    await f.send({ type: 'action', action: 'reviewSend', project: repo, id: t0.id });
    assert.strictEqual(f.terminals.length, nTerm + 1, 'riaperto il terminale della task');
    assert.match(JSON.stringify(f.terminals[nTerm].creationOptions), /Ho lasciato un commento di revisione nel pannello di Maat Studio/);

    // descrizione della PR: documento markdown e «Copia»
    answers.push('Copia');
    await f.send({ type: 'action', action: 'prDescription', project: repo, id: t0.id });
    const doc = opened.pop();
    assert.strictEqual(doc.language, 'markdown');
    assert.match(doc.content, /^## Coupon/);
    assert.match(doc.content, /### File cambiati \(2 · \+3 −1\)/);
    assert.match(doc.content, /### Test\n\nNessun test eseguito da Maat Studio su questa task\./);
    assert.ok(!doc.content.includes('Refs #'), 'senza Issue collegata');
    assert.deepStrictEqual(f.executed.filter(x => x[0] === 'clipboard').pop(), ['clipboard', doc.content], 'copiata negli appunti');
  } finally { close(); }
});

test('pannello: la sezione Revisione mostra i commenti da inviare (con «Togli» e «Invia»), il promemoria e «Descrizione PR»', () => {
  const vm = require('vm');
  const I = require('../media/i18n');
  const ctx = { L: I.L, esc: s => String(s == null ? '' : s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), tipAttr: () => '', ago: () => 'ora' };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'media', 'panel', 'review.js'), 'utf8') + '\n;this.out = { reviewBox, reviewHint, prButton };', ctx);
  const { reviewBox, reviewHint, prButton } = ctx.out;
  const t = { id: 't1', base: 'main', worktree: '/w', review: [
    { id: 'c1', file: 'src/a.js', line: 2, endLine: 3, side: 'work', code: '<b>x</b>', text: 'Rinomina', sent: null },
    { id: 'c2', file: 'b.js', line: 1, endLine: 1, side: 'base', code: '', text: 'Vecchio', sent: Date.now() },
  ] };
  const h = reviewBox({}, t);
  assert.match(h, /src\/a\.js:2-3/);
  assert.match(h, /data-act="reviewRemove" data-id="t1" data-arg="c1"/);
  assert.ok(!/data-arg="c2"[^>]*>Togli/.test(h), 'un commento inviato non si toglie');
  assert.match(h, /data-act="reviewSend" data-id="t1"[^>]*>Invia il commento all'agente</);
  assert.match(h, /&#60;b&#62;x&#60;\/b&#62;/, 'il codice citato è escapato');
  assert.match(h, /Inviati di recente · 1/);
  assert.match(reviewHint(t), /Un commento di revisione da inviare/);
  assert.strictEqual(reviewHint({ review: [] }), '');
  assert.strictEqual(reviewBox({}, { id: 'x', review: [] }), '', 'task senza worktree e senza commenti: niente sezione');
  assert.match(reviewBox({}, { id: 'x', worktree: '/w', review: [] }), /Nessun commento da inviare\./);
  assert.match(prButton(t), /data-act="prDescription" data-id="t1"/);
});
