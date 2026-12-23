'use strict';
require('./lang-it');
// L'esito dei test vale per il codice provato: l'impronta della cartella della task si salva con la corsa; se poi un
// file cambia, l'esito decade e prima di unire si propone di rifare i test.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const G = require('../lib/git');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));
function repoWith(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-tf-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(repo, f), c);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return repo;
}

test('contentTree: stessa cartella stessa impronta; cambia con un file modificato o nuovo; .maat e .gitignore non contano; l\'indice non si tocca', async () => {
  const repo = repoWith({ 'a.js': 'uno\n', '.gitignore': 'out/\n' });
  const t0 = await G.contentTree(repo);
  assert.strictEqual(await G.contentTree(repo), t0, 'stabile');
  assert.strictEqual(t0, sh(repo, 'rev-parse', 'HEAD^{tree}'), 'cartella pulita = albero del commit');
  fs.mkdirSync(path.join(repo, '.maat')); fs.writeFileSync(path.join(repo, '.maat', 'status.json'), '{"step":"code"}');
  fs.mkdirSync(path.join(repo, 'out')); fs.writeFileSync(path.join(repo, 'out', 'cov.txt'), 'x');
  assert.strictEqual(await G.contentTree(repo), t0, 'lo stato di Maat e i file ignorati non cambiano l\'impronta');
  fs.writeFileSync(path.join(repo, 'a.js'), 'due\n');
  const t1 = await G.contentTree(repo);
  assert.notStrictEqual(t1, t0, 'file modificato, anche senza commit');
  fs.writeFileSync(path.join(repo, 'b.js'), 'nuovo\n');
  const t2 = await G.contentTree(repo);
  assert.notStrictEqual(t2, t1, 'file nuovo non ancora in git');
  assert.deepStrictEqual(await G.treeChanges(repo, t1, t2), [{ status: 'A', file: 'b.js' }]);
  assert.match(sh(repo, 'status', '--porcelain'), /\?\? b\.js/, 'l\'indice vero non cambia: b.js resta non tracciato');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'due');
  assert.strictEqual(await G.contentTree(repo), t2, 'un commit non cambia il contenuto: l\'esito resta valido');
});

test('testState: fresco solo se il contenuto è quello provato (o quello lasciato dai test, se hanno solo aggiunto file)', () => {
  assert.strictEqual(S.testState(null, 'x'), 'none');
  assert.strictEqual(S.testState({ ok: true }, 'x'), 'stale', 'corse vecchie senza impronta: non valgono più');
  assert.strictEqual(S.testState({ tree: 'a' }, 'a'), 'fresh');
  assert.strictEqual(S.testState({ tree: 'a', treeAfter: 'b' }, 'b'), 'fresh');
  assert.strictEqual(S.testState({ tree: 'a' }, 'b'), 'stale');
  assert.strictEqual(S.testState({ tree: 'a' }, null), 'stale', 'impronta illeggibile: meglio rifarli');
});

test('Unisci con test scaduti: prima li rifà, poi unisce; i test che creano file non fanno decadere l\'esito', async () => {
  // test che crea un report (file nuovo) e fallisce se c'è il file «rosso»
  const repo = repoWith({ 't.js': "const fs = require('fs'); fs.writeFileSync('report.txt', String(Date.now())); const r = fs.existsSync('rosso'); console.log(r ? '1 failed' : '1 passed'); process.exit(r ? 1 : 0);\n" });
  await S.saveSettings(repo, { testCommand: 'node t.js' });
  const answers = [];
  const f = fakeVscode(repo, answers);
  f.vscode._config.autoTests = false;
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'change', start: 'go' } });
    const task = () => last(f).projects[0].tasks.find(t => t.title === 'Coupon');
    const wt = task().worktree;
    fs.writeFileSync(path.join(wt, 'coupon.js'), '// coupon\n');
    S.writeJson(path.join(wt, '.maat', 'status.json'), { step: 'done', state: 'done' });
    await refresh();
    assert.strictEqual(task().testState, 'none');

    await f.send({ type: 'action', action: 'runTests', project: repo, id: task().id });
    const run = (await S.testRuns(repo, task().id)).pop();
    assert.ok(run.ok && run.tree, 'la corsa porta l\'impronta del codice provato');
    assert.ok(run.treeAfter && run.artifacts.includes('report.txt'), 'il report creato dai test è riconosciuto come file aggiunto');
    await refresh();
    assert.strictEqual(task().testState, 'fresh', 'verdi su questo codice, anche con il report in più');
    S.writeJson(path.join(wt, '.maat', 'status.json'), { step: 'done', state: 'done', now: 'altro' });
    await refresh();
    assert.strictEqual(task().testState, 'fresh', 'lo stato di Maat non conta');

    // il codice cambia dopo i test: l'esito decade
    fs.writeFileSync(path.join(wt, 'coupon.js'), '// coupon, versione 2\n');
    await refresh();
    assert.strictEqual(task().testState, 'stale');

    // Unisci: propone di rifare i test; li rifà (verdi) e prosegue con l'unione
    answers.push({ match: /^Prima di unire «Coupon»: il codice è cambiato dopo gli ultimi test/, reply: 'Esegui i test' }, { match: /^Unire «Coupon»/, reply: 'Unisci' }, { match: /è unita in main/, reply: 'Più tardi' });
    await f.send({ type: 'action', action: 'merge', project: repo, id: task().id });
    assert.ok(f.shown.some(m => /^Unire «Coupon» in main/.test(m)), f.shown.join('\n'));
    assert.match(sh(repo, 'log', '--format=%s', 'main'), /Maat: Coupon/, 'unita dopo i test verdi');
    assert.strictEqual((await S.testRuns(repo, task().id)).length, 2, 'i test sono stati rifatti');
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});

test('Unisci con test scaduti che ora sono rossi: non unisce; «Unisci tutte» li rifà e salta le rosse', async () => {
  const repo = repoWith({ 't.js': "const r = require('fs').existsSync('rosso'); console.log(r ? '1 failed' : '1 passed'); process.exit(r ? 1 : 0);\n" });
  await S.saveSettings(repo, { testCommand: 'node t.js' });
  const answers = [];
  const f = fakeVscode(repo, answers);
  f.vscode._config.autoTests = false;
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    for (const r of ['Uno', 'Due']) await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: r, mode: 'change', start: 'go' } });
    const byTitle = s => last(f).projects[0].tasks.find(t => t.title === s);
    for (const ti of ['Uno', 'Due']) {
      fs.writeFileSync(path.join(byTitle(ti).worktree, `${ti}.js`), `// ${ti}\n`);
      S.writeJson(path.join(byTitle(ti).worktree, '.maat', 'status.json'), { step: 'done', state: 'done' });
    }
    await refresh();
    for (const ti of ['Uno', 'Due']) await f.send({ type: 'action', action: 'runTests', project: repo, id: byTitle(ti).id });
    // dopo i test verdi, «Due» si rompe: l'esito verde non vale più
    fs.writeFileSync(path.join(byTitle('Due').worktree, 'rosso'), 'x\n');
    await refresh();
    assert.strictEqual(byTitle('Uno').testState, 'fresh');
    assert.strictEqual(byTitle('Due').testState, 'stale');

    // unione singola: rifà i test, sono rossi ⇒ non unisce
    answers.push({ match: /^Prima di unire «Due»/, reply: 'Esegui i test' }, { match: /Test rossi per «Due»/, reply: undefined });
    await f.send({ type: 'action', action: 'merge', project: repo, id: byTitle('Due').id });
    assert.ok(!/Maat: Due/.test(sh(repo, 'log', '--format=%s', 'main')), 'rossa: non unita');
    assert.ok(!f.shown.some(m => /^Unire «Due»/.test(m)), 'nessuna conferma di unione dopo test rossi');

    // «Due» cambia ancora (scaduta di nuovo); Unisci tutte offre di rifare i test e poi salta la rossa
    fs.writeFileSync(path.join(byTitle('Due').worktree, 'Due.js'), '// due bis\n');
    await refresh();
    assert.strictEqual(byTitle('Due').testState, 'stale');
    answers.push({ match: /^Unire 2 task/, reply: 'Unisci senza prova insieme…' }, { match: /^Unire 2 task/, reply: 'Esegui i test e unisci' }, { match: /Test rossi per «Due»/, reply: undefined }, { match: /^Unire 1 task/, reply: 'Unisci tutte' }, { match: /^Unite in /, reply: 'Più tardi' });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    await sleep(50);
    const log = sh(repo, 'log', '--format=%s', 'main');
    assert.match(log, /Maat: Uno/, f.shown.join('\n'));
    assert.ok(!/Maat: Due/.test(log), 'la rossa (di questo codice) si salta');
    assert.deepStrictEqual(f.buttons.filter(b => /^Unire \d task/.test(b.msg)).map(b => b.items), [['Prova insieme, poi unisci', 'Unisci senza prova insieme…'], ['Esegui i test e unisci', 'Unisci senza rifare i test'], ['Unisci tutte']], 'i pulsanti offerti a ogni passo');
    assert.ok(f.shown.some(m => /test da rifare \(il codice è cambiato\)/.test(m)), 'l\'elenco dice quale è da rifare:\n' + f.shown.join('\n'));
    assert.ok(f.shown.some(m => /Saltate perché con i test rossi: Due/.test(m)), f.shown.join('\n'));
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});

test('contentTree: un file cambiato subito dopo il commit, con la stessa dimensione, cambia l\'impronta («racy git»)', async () => {
  // Caso reso deterministico: il file cambia con la stessa dimensione e lo stesso orario registrato nell'indice, e
  // l'indice risulta scritto in quello stesso istante. Solo il ricontrollo «racy» di git può accorgersene.
  const repo = repoWith({ 'a.js': 'uno\n' });
  sh(repo, 'config', 'core.trustctime', 'false');
  const t0 = await G.contentTree(repo);
  const f = path.join(repo, 'a.js'), st = fs.statSync(f);
  fs.writeFileSync(f, 'due\n');
  fs.utimesSync(f, st.atime, st.mtime);
  const idx = path.join(repo, '.git', 'index');
  fs.utimesSync(idx, st.atime, st.mtime);
  await new Promise(r => setTimeout(r, 1100)); // la copia dell'indice nascerebbe in un secondo successivo
  assert.notStrictEqual(await G.contentTree(repo), t0, 'la modifica deve cambiare l\'impronta');
});
