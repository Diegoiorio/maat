'use strict';
require('./lang-it');
// Validità dei risultati dei test: un esito vale solo per il codice E la configurazione della suite provati; gli
// artefatti creati dai test non lo fanno decadere, una modifica del sorgente durante la corsa sì; prima di unire
// (singola e multipla) la validità si riverifica. Prova insieme: decade con task, contenuto, ordine, ramo o suite
// diversi; senza prova insieme verde l'unione multipla procede solo con una deroga esplicita, registrata.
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
const M = require('../lib/model');
const C = require('../lib/combine');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));
function repoWith(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-va-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(repo, f), c);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return { root, repo };
}
function boot(repo) {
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
  const close = () => { for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; };
  return { f, answers, refresh, close };
}
// Una risposta che, quando la sua domanda compare, fa anche qualcosa (il codice cambia mentre la conferma è aperta).
class When extends RegExp {
  constructor(re, fn) { super(re.source, re.flags); this.fn = fn; }
  test(s) { const ok = super.test(s); if (ok && this.fn) { const fn = this.fn; this.fn = null; fn(); } return ok; }
}
async function newTask(f, refresh, repo, title, files) {
  await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: title, mode: 'change', start: 'go' } });
  const t = last(f).projects[0].tasks.find(x => x.title === title);
  for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(t.worktree, n), c);
  S.writeJson(path.join(t.worktree, '.maat', 'status.json'), { step: 'done', state: 'done' });
  await refresh();
  return t;
}

test('configurazione della suite nell\'impronta: comando cambiato ⇒ da rifare; corse vecchie confrontate col comando', () => {
  const su = [{ name: 'Unit', command: 'node u.js', enabled: true, onDemand: false }];
  const run = { suite: 'Unit', ok: true, tree: 'a', config: S.suiteKey(su[0]), command: 'node u.js' };
  assert.strictEqual(S.suitesState(su, [run], 'a').state, 'fresh');
  const changed = [{ ...su[0], command: 'node u.js --tutti' }];
  const v = S.suitesState(changed, [run], 'a');
  assert.strictEqual(v.state, 'stale', 'stesso codice, comando diverso: l\'esito non vale');
  assert.strictEqual(v.suites[0].why, 'config');
  assert.strictEqual(S.suitesState([{ ...su[0], name: 'Altra' }], [{ ...run, suite: 'Altra' }], 'a').state, 'stale', 'anche il nome fa parte della configurazione');
  // corse salvate prima dell'impronta di configurazione: valgono se il comando registrato è lo stesso
  const old = { suite: 'Unit', ok: true, tree: 'a', command: 'node u.js' };
  assert.strictEqual(S.suitesState(su, [old], 'a').state, 'fresh', 'retrocompatibile');
  assert.strictEqual(S.suitesState(changed, [old], 'a').state, 'stale');
  assert.notStrictEqual(S.suitesKey(su), S.suitesKey(changed));
  assert.notStrictEqual(S.suitesKey([su[0], { name: 'B', command: 'b' }]), S.suitesKey([{ name: 'B', command: 'b' }, su[0]]), 'l\'ordine delle suite conta');
  // il sorgente cambiato durante la corsa: mai fresco, nemmeno con la stessa impronta
  assert.strictEqual(S.testState({ tree: 'a', sourceChanged: ['x.js'] }, 'a'), 'stale');
  const sv = S.suitesState(su, [{ ...run, sourceChanged: ['x.js'] }], 'a');
  assert.strictEqual(sv.suites[0].why, 'source');
  // la prova insieme distingue il ramo di destinazione
  assert.notStrictEqual(S.combinedKey('sha', [{ id: 'a', tree: 't' }], 'main'), S.combinedKey('sha', [{ id: 'a', tree: 't' }], 'release'));
  assert.strictEqual(S.combinedKey('sha', [{ id: 'a', tree: 't' }]), S.combinedKey('sha', [{ id: 'a', tree: 't' }]), 'senza nome: come prima');
});

test('taskTestState: gli artefatti dei test non fanno decadere l\'esito (anche con più suite e se tolti); il sorgente sì', async () => {
  const { repo } = repoWith({ 'a.js': 'uno\n' });
  fs.writeFileSync(path.join(repo, 'nuovo.js'), 'sorgente nuovo non ancora in git\n');
  const su = [{ name: 'A', command: 'a', enabled: true, onDemand: false }, { name: 'B', command: 'b', enabled: true, onDemand: false }];
  const t0 = await G.contentTree(repo);
  fs.writeFileSync(path.join(repo, 'report-a.txt'), '1'); // creato dalla suite A
  const t1 = await G.contentTree(repo);
  fs.writeFileSync(path.join(repo, 'report-b.txt'), '2'); // creato dalla suite B
  const t2 = await G.contentTree(repo);
  const runs = [
    { suite: 'A', ok: true, tree: t0, treeAfter: t1, artifacts: ['report-a.txt'], config: S.suiteKey(su[0]) },
    { suite: 'B', ok: true, tree: t1, treeAfter: t2, artifacts: ['report-a.txt', 'report-b.txt'], config: S.suiteKey(su[1]) },
  ];
  let v = await M.taskTestState(repo, su, runs);
  assert.deepStrictEqual(v.suites.map(x => x.state), ['fresh', 'fresh'], 'l\'artefatto di B non fa scadere A');
  assert.strictEqual(v.state, 'fresh');
  fs.unlinkSync(path.join(repo, 'report-a.txt'));
  v = await M.taskTestState(repo, su, runs);
  assert.strictEqual(v.state, 'fresh', 'tolto un artefatto: il codice è lo stesso');
  fs.writeFileSync(path.join(repo, 'report-b.txt'), 'riscritto');
  assert.strictEqual((await M.taskTestState(repo, su, runs)).state, 'fresh', 'artefatto riscritto');
  fs.writeFileSync(path.join(repo, 'altro.txt'), 'file nuovo che nessun test ha creato');
  assert.strictEqual((await M.taskTestState(repo, su, runs)).state, 'stale', 'un file nuovo non registrato come artefatto è sorgente');
  fs.unlinkSync(path.join(repo, 'altro.txt'));
  fs.writeFileSync(path.join(repo, 'nuovo.js'), 'sorgente cambiato\n');
  assert.strictEqual((await M.taskTestState(repo, su, runs)).state, 'stale', 'il sorgente cambiato fa decadere');
});

test('runTests: due suite con i loro report restano fresche; il comando cambiato le fa rifare; i test che toccano il sorgente vanno rifatti', async () => {
  const mk = n => `require('fs').writeFileSync('report-${n}.txt', String(Date.now())); console.log('1 passed');\n`;
  // tocca il sorgente: un file tracciato o il file nuovo della task, se c'è il segnale
  const toc = "const fs = require('fs'); if (fs.existsSync('tocca-dati')) fs.appendFileSync('dati.txt', 'x\\n'); if (fs.existsSync('tocca-nuovo')) fs.appendFileSync('nuovo.js', '//x\\n'); console.log('1 passed');\n";
  const { repo } = repoWith({ 'u.js': mk('u'), 'l.js': mk('l'), 't.js': toc, 'dati.txt': 'dati\n' });
  await S.saveSettings(repo, { testSuites: [{ name: 'Unit', command: 'node u.js' }, { name: 'Lint', command: 'node l.js' }] });
  const { f, answers, refresh, close } = boot(repo);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    const t = await newTask(f, refresh, repo, 'Coupon', { 'coupon.js': '// coupon\n' });
    const task = () => last(f).projects[0].tasks.find(x => x.title === 'Coupon');
    await f.send({ type: 'action', action: 'runTests', project: repo, id: t.id });
    await refresh();
    assert.deepStrictEqual(task().suites.map(s => [s.name, s.state]), [['Unit', 'fresh'], ['Lint', 'fresh']], 'il report di Lint non fa scadere Unit');
    assert.strictEqual(task().testState, 'fresh');
    const runs = await S.testRuns(repo, t.id);
    assert.ok(runs.every(r => r.config && !r.sourceChanged.length), 'ogni esito con l\'impronta della suite');
    await f.send({ type: 'action', action: 'runTests', project: repo, id: t.id });
    await refresh();
    assert.strictEqual(task().testState, 'fresh', 'i report riscritti alla seconda corsa sono artefatti');

    // il comando di Lint cambia: stesso codice, ma quell'esito non vale più
    await S.saveSettings(repo, { testSuites: [{ name: 'Unit', command: 'node u.js' }, { name: 'Lint', command: 'node l.js --severo' }] });
    await refresh();
    assert.deepStrictEqual(task().suites.map(s => [s.state, s.why]), [['fresh', null], ['stale', 'config']]);
    assert.strictEqual(task().testState, 'stale');
    answers.push({ match: /^Prima di unire «Coupon»: suite da eseguire o da rifare su questo codice: Lint\. \(il comando di una suite è cambiato/, reply: undefined });
    await f.send({ type: 'action', action: 'merge', project: repo, id: t.id });
    assert.ok(f.shown.some(m => /il comando di una suite è cambiato dopo gli ultimi test/.test(m)), f.shown.join('\n'));
    assert.doesNotMatch(sh(repo, 'log', '--format=%s', 'main'), /Maat:/);

    // un test che modifica un file tracciato, o il file nuovo della task: il sorgente è cambiato, si rifà
    await S.saveSettings(repo, { testCommand: 'node t.js' });
    await refresh();
    const d = await newTask(f, refresh, repo, 'Dati', { 'tocca-dati': '1\n' });
    const n = await newTask(f, refresh, repo, 'Nuovo', { 'tocca-nuovo': '1\n', 'nuovo.js': '// nuovo\n' });
    for (const x of [d, n]) await f.send({ type: 'action', action: 'runTests', project: repo, id: x.id });
    await refresh();
    const by = s => last(f).projects[0].tasks.find(x => x.title === s);
    assert.deepStrictEqual((await S.testRuns(repo, d.id)).pop().sourceChanged, ['dati.txt']);
    assert.deepStrictEqual((await S.testRuns(repo, n.id)).pop().sourceChanged, ['nuovo.js'], 'il file nuovo della task non è un artefatto');
    assert.strictEqual(by('Dati').testState, 'stale'); assert.strictEqual(by('Dati').suites[0].why, 'source');
    assert.strictEqual(by('Nuovo').testState, 'stale');
    // anche rimettendo il file com'era l'esito resta da rifare: la corsa ha provato un codice che cambiava
    fs.writeFileSync(path.join(by('Dati').worktree, 'dati.txt'), 'dati\n');
    await refresh();
    assert.strictEqual(by('Dati').testState, 'stale');
    answers.push({ match: /^Prima di unire «Dati»: durante gli ultimi test sono cambiati dei file del sorgente/, reply: undefined });
    await f.send({ type: 'action', action: 'merge', project: repo, id: d.id });
    assert.ok(f.shown.some(m => /^Prima di unire «Dati»: durante gli ultimi test/.test(m)), f.shown.join('\n'));
    assert.doesNotMatch(sh(repo, 'log', '--format=%s', 'main'), /Maat:/);
  } finally { close(); }
});

test('riverifica prima di unire: codice o suite cambiati mentre la conferma è aperta ⇒ non unisce (singola e «Unisci tutte»)', async () => {
  const { repo } = repoWith({ 't.js': "console.log('1 passed');\n" });
  await S.saveSettings(repo, { testCommand: 'node t.js' });
  const { f, answers, refresh, close } = boot(repo);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    const t = await newTask(f, refresh, repo, 'Coupon', { 'coupon.js': '// coupon\n' });
    await f.send({ type: 'action', action: 'runTests', project: repo, id: t.id });
    await refresh();
    const task = () => last(f).projects[0].tasks.find(x => x.title === 'Coupon');
    assert.strictEqual(task().testState, 'fresh');
    const noMerge = () => assert.doesNotMatch(sh(repo, 'log', '--format=%s', 'main'), /Maat:/, f.shown.join('\n'));

    // il codice cambia mentre la conferma è aperta
    answers.push({ match: new When(/^Unire «Coupon»/, () => fs.writeFileSync(path.join(t.worktree, 'coupon.js'), '// cambiato\n')), reply: 'Unisci' });
    await f.send({ type: 'action', action: 'merge', project: repo, id: t.id });
    assert.ok(f.shown.some(m => /^Non unisco «Coupon»: dopo gli ultimi test il codice o le suite sono cambiati/.test(m)), f.shown.join('\n'));
    noMerge();

    // di nuovo verdi; ora cambia il comando dei test mentre la conferma è aperta
    await f.send({ type: 'action', action: 'runTests', project: repo, id: t.id });
    await refresh();
    assert.strictEqual(task().testState, 'fresh');
    f.shown.length = 0;
    let settingsChanged = false;
    answers.push({ match: new When(/^Unire «Coupon»/, () => { settingsChanged = true; }), reply: 'Unisci' });
    const origShow = f.vscode.window.showWarningMessage;
    f.vscode.window.showWarningMessage = async (...a) => { const r = await origShow(...a); if (settingsChanged) { settingsChanged = false; await S.saveSettings(repo, { testCommand: 'node t.js --altro' }); } return r; };
    await f.send({ type: 'action', action: 'merge', project: repo, id: t.id });
    f.vscode.window.showWarningMessage = origShow;
    assert.ok(f.shown.some(m => /^Non unisco «Coupon»/.test(m)), 'suite cambiata: ' + f.shown.join('\n'));
    noMerge();

    // «Unisci tutte» (una task): stessa riverifica per ogni task
    await S.saveSettings(repo, { testCommand: 'node t.js' });
    await refresh();
    await f.send({ type: 'action', action: 'runTests', project: repo, id: t.id });
    await refresh();
    assert.strictEqual(task().testState, 'fresh');
    f.shown.length = 0;
    answers.push({ match: new When(/^Unire 1 task/, () => fs.writeFileSync(path.join(t.worktree, 'coupon.js'), '// cambiato ancora\n')), reply: 'Unisci tutte' });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    await sleep(50);
    assert.ok(f.shown.some(m => /^Mi sono fermato a «Coupon»: dopo gli ultimi test il codice o le suite sono cambiati/.test(m)), f.shown.join('\n'));
    noMerge();
  } finally { close(); }
});

test('prova insieme: decade con ordine, ramo di destinazione o suite diversi', async () => {
  const { root, repo } = repoWith({ 't.js': "console.log('1 passed');\n" });
  const task = (id, files) => {
    const wt = path.join(root, `wt-${id}`);
    sh(repo, 'worktree', 'add', '-q', '-b', `maat/${id}`, wt, 'main');
    for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(wt, n), c);
    return { id, title: id.toUpperCase(), worktree: wt };
  };
  const a = task('a', { 'a.txt': 'a\n' }), b = task('b', { 'b.txt': 'b\n' });
  const suites = [{ name: 'Unit', command: 'node t.js' }];
  const r = await C.combineAndTest(repo, 'main', [a, b], suites);
  assert.ok(r.ok && r.config, r.tail);
  assert.strictEqual((await C.combinedState(repo, 'main', [a, b], suites)).state, 'fresh');
  assert.strictEqual((await C.combinedState(repo, 'main', [b, a], suites)).state, 'stale', 'ordine diverso');
  sh(repo, 'branch', 'rilascio', 'main');
  assert.strictEqual(sh(repo, 'rev-parse', 'rilascio'), sh(repo, 'rev-parse', 'main'));
  assert.strictEqual((await C.combinedState(repo, 'rilascio', [a, b], suites)).state, 'stale', 'altro ramo, anche sullo stesso commit');
  const st = await C.combinedState(repo, 'main', [a, b], [{ name: 'Unit', command: 'node t.js --altro' }]);
  assert.strictEqual(st.state, 'stale', 'suite cambiata'); assert.strictEqual(st.why, 'config');
  assert.strictEqual((await C.combinedState(repo, 'main', [a, b], [...suites, { name: 'Lint', command: 'node t.js' }])).state, 'stale', 'suite aggiunta');
  assert.strictEqual((await C.combinedState(repo, 'main', [a], suites)).state, 'none', 'task diverse');
  const c = task('c', { 'c.txt': 'c\n' });
  assert.strictEqual((await C.combinedState(repo, 'main', [a, b, c], suites)).state, 'stale', 'una task in più');
  // prova salvata prima che si registrasse la configurazione: non vale più
  const f = path.join(await S.home(repo), 'tests', 'insieme.json');
  const saved = S.readJson(f, null); delete saved.config; S.writeJson(f, saved);
  assert.strictEqual((await C.combinedState(repo, 'main', [a, b], suites)).state, 'stale');
});

test('Unisci tutte: senza prova insieme verde non unisce senza deroga; suite cambiate dopo la prova ⇒ non unisce', async () => {
  const { repo } = repoWith({ 't.js': "console.log('1 passed');\n" });
  await S.saveSettings(repo, { testCommand: 'node t.js' });
  const { f, answers, refresh, close } = boot(repo);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    for (const ti of ['Uno', 'Due']) {
      const t = await newTask(f, refresh, repo, ti, { [`${ti}.js`]: `// ${ti}\n` });
      await f.send({ type: 'action', action: 'runTests', project: repo, id: t.id });
    }
    await refresh();
    const noMerge = () => assert.doesNotMatch(sh(repo, 'log', '--format=%s', 'main'), /Maat:/, f.shown.join('\n'));
    // la risposta «Unisci tutte» non è fra i pulsanti offerti: anche se arrivasse, non si unisce
    answers.push({ match: /^Unire 2 task/, reply: 'Unisci tutte' });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    await sleep(50);
    assert.deepStrictEqual(f.buttons.filter(b => /^Unire 2 task/.test(b.msg)).map(b => b.items), [['Prova insieme, poi unisci', 'Unisci senza prova insieme…']]);
    assert.ok(f.shown.some(m => /Prima di unire più task serve la prova insieme verde/.test(m)), f.shown.join('\n'));
    noMerge();
    // la deroga chiesta e poi annullata: nessuna unione, nessuna deroga registrata
    answers.push({ match: /^Unire 2 task/, reply: 'Unisci senza prova insieme…' }, { match: /^Unire 2 task/, reply: undefined });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    await sleep(50);
    noMerge();
    assert.ok(!(await S.readEvents(repo)).some(e => e.waiver), 'deroga non usata: non si registra');

    // prova insieme verde, poi si annulla la conferma
    answers.push({ match: /^Unire 2 task/, reply: 'Prova insieme, poi unisci' }, { match: /^Unire 2 task/, reply: undefined });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    await sleep(50);
    await refresh();
    assert.strictEqual(last(f).projects[0].combined.state, 'fresh');
    noMerge();
    // la suite cambia mentre la conferma è aperta: la prova insieme non vale più, non si unisce
    f.shown.length = 0; f.buttons.length = 0;
    let change = false;
    answers.push({ match: new When(/^Unire 2 task/, () => { change = true; }), reply: 'Unisci tutte' });
    const origShow = f.vscode.window.showWarningMessage;
    f.vscode.window.showWarningMessage = async (...a) => { const r = await origShow(...a); if (change) { change = false; await S.saveSettings(repo, { testCommand: 'node t.js --altro' }); } return r; };
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    f.vscode.window.showWarningMessage = origShow;
    await sleep(50);
    assert.deepStrictEqual(f.buttons.filter(b => /^Unire 2 task/.test(b.msg)).map(b => b.items), [['Unisci tutte']], 'prima del cambio la prova valeva');
    assert.ok(f.shown.some(m => /^Non unisco: dopo la prova insieme sono cambiati il codice, il ramo o le suite/.test(m)), f.shown.join('\n'));
    noMerge();
    await refresh();
    assert.strictEqual(last(f).projects[0].combined.state, 'stale', 'suite cambiate: la prova insieme è da rifare');
    f.shown.length = 0;
    answers.push({ match: /^Unire 2 task/, reply: undefined });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    await sleep(50);
    assert.ok(f.shown.some(m => /Le suite di verifica sono cambiate dopo la prova insieme: va rifatta/.test(m)), f.shown.join('\n'));
  } finally { close(); }
});

test('artefatti: si riconoscono dalla forma (report, coverage, log); un sorgente nuovo non è un artefatto', () => {
  for (const f of ['coverage/lcov.info', 'coverage/index.html', 'htmlcov/a.html', 'test-results/x.xml', 'junit.xml', 'reports/junit-1.xml',
    'report.html', 'report-u.txt', 'results.json', 'TEST-com.Foo.xml', 'app.log', '.coverage', 'src/__pycache__/m.cpython-312.pyc', 'playwright-report/index.html'])
    assert.strictEqual(S.isTestArtifact(f), true, f);
  for (const f of ['src/nuovo.ts', 'helper.js', 'nuovo.py', 'test/nuovo.test.js', 'report.js', 'src/report.ts', 'README.md', 'dati.txt', '__snapshots__/a.snap'])
    assert.strictEqual(S.isTestArtifact(f), false, f);
});

test('taskTestState: un registro vecchio che aveva preso un sorgente per artefatto non lo fa più passare', async () => {
  const { repo } = repoWith({ 'a.js': 'uno\n' });
  const su = [{ name: 'A', command: 'a', enabled: true, onDemand: false }];
  const t0 = await G.contentTree(repo);
  fs.writeFileSync(path.join(repo, 'helper.js'), 'export const h = 1;\n'); // sorgente comparso durante i test
  const t1 = await G.contentTree(repo);
  const runs = [{ suite: 'A', ok: true, tree: t0, treeAfter: t1, artifacts: ['helper.js'], config: S.suiteKey(su[0]) }];
  fs.writeFileSync(path.join(repo, 'helper.js'), 'export const h = 2;\n');
  assert.strictEqual((await M.taskTestState(repo, su, runs)).state, 'stale', 'il sorgente cambiato fa decadere anche se registrato come artefatto');
});

test('runTests: un sorgente nuovo creato durante i test invalida l\'esito; il report creato insieme resta un artefatto', async () => {
  const cmd = "const fs = require('fs'); fs.mkdirSync('coverage', { recursive: true }); fs.writeFileSync('coverage/lcov.info', String(Date.now())); if (fs.existsSync('crea-sorgente')) fs.writeFileSync('helper.js', 'module.exports = 1;\\n'); console.log('1 passed');\n";
  const { repo } = repoWith({ 't.js': cmd });
  await S.saveSettings(repo, { testCommand: 'node t.js' });
  const { f, refresh, close } = boot(repo);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    const ok = await newTask(f, refresh, repo, 'Pulita', { 'pulita.js': '// p\n' });
    const ko = await newTask(f, refresh, repo, 'Sporca', { 'crea-sorgente': '1\n' });
    for (const x of [ok, ko]) await f.send({ type: 'action', action: 'runTests', project: repo, id: x.id });
    await refresh();
    const by = s => last(f).projects[0].tasks.find(x => x.title === s);
    const rOk = (await S.testRuns(repo, ok.id)).pop(), rKo = (await S.testRuns(repo, ko.id)).pop();
    assert.deepStrictEqual(rOk.sourceChanged, []); assert.ok(rOk.artifacts.includes('coverage/lcov.info'));
    assert.strictEqual(by('Pulita').testState, 'fresh', 'solo il report: l\'esito vale');
    assert.deepStrictEqual(rKo.sourceChanged, ['helper.js'], 'il sorgente nuovo non è un artefatto');
    assert.ok(!rKo.artifacts.includes('helper.js'));
    assert.strictEqual(by('Sporca').testState, 'stale');
    assert.strictEqual(by('Sporca').suites[0].why, 'source');
  } finally { close(); }
});

test('artefatti: una cartella col nome di un report non basta, dentro il sorgente o per un file di codice', () => {
  for (const f of ['src/reports/report-service.js', 'reports/report-service.js', 'src/coverage/coverage.ts', 'lib/test-results/parser.py',
    'src/fixtures/results.json', 'src/report.json', 'junit/Helper.java', 'app/report/index.ts', 'src/reports/template.html', 'docs/coverage/notes.md'])
    assert.strictEqual(S.isTestArtifact(f), false, f);
  for (const f of ['coverage/lcov-report/prettify.js', 'playwright-report/trace/app.js', 'reports/junit-1.xml', 'reports/summary.html',
    'pkg/.pytest_cache/v/cache/nodeids', 'module/target/surefire-reports/TEST-a.xml', 'src/out/junit.xml', 'logs/test.log'])
    assert.strictEqual(S.isTestArtifact(f), true, f);
});

test('esiti vecchi con un sorgente registrato come artefatto: da rifare, anche se il codice è identico', () => {
  const su = [{ name: S.DEFAULT_SUITE || 'Test', command: 'node t.js', enabled: true, onDemand: false }];
  const run = { suite: su[0].name, ok: true, tree: 'T0', treeAfter: 'T1', artifacts: ['coverage/lcov.info', 'src/reports/report-service.js'], config: S.suiteKey(su[0]) };
  assert.strictEqual(S.testState(run, 'T1'), 'stale', 'la corsa aveva cambiato il sorgente');
  assert.strictEqual(S.testState(run, 'T0'), 'stale');
  const v = S.suitesState(su, [run], 'T1');
  assert.strictEqual(v.suites[0].state, 'stale');
  assert.strictEqual(v.suites[0].why, 'source');
  const buona = { ...run, artifacts: ['coverage/lcov.info'] };
  assert.strictEqual(S.testState(buona, 'T1'), 'fresh', 'con soli artefatti veri resta valida');
});

test('taskTestState: un sorgente preso per artefatto da un\'altra suite non tiene valido l\'esito di questa', async () => {
  const { repo } = repoWith({ 'a.js': 'uno\n' });
  const su = [{ name: 'A', command: 'a', enabled: true, onDemand: false }, { name: 'B', command: 'b', enabled: true, onDemand: false }];
  fs.writeFileSync(path.join(repo, 'helper.js'), 'export const h = 1;\n');
  const t0 = await G.contentTree(repo);
  const runs = [
    { suite: 'A', ok: true, tree: t0, treeAfter: null, artifacts: [], config: S.suiteKey(su[0]) },
    { suite: 'B', ok: true, tree: t0, treeAfter: null, artifacts: ['helper.js'], config: S.suiteKey(su[1]) },
  ];
  fs.writeFileSync(path.join(repo, 'helper.js'), 'export const h = 2;\n');
  const v = await M.taskTestState(repo, su, runs);
  assert.strictEqual(v.suites[0].state, 'stale', 'il sorgente cambiato fa decadere anche la suite A');
});
