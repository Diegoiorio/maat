'use strict';
require('./lang-it');
// Test mirati (lib/targeted.js): quali test sono collegati ai file cambiati (le tre regole, una per una), il comando
// per ogni runner, il ripiego quando il comando non sa scegliere i file; e nell'estensione le due fasi: mirati poi tutti,
// rossi mirati ⇒ ci si ferma, un verde mirato non vale mai per unire, l'impostazione spenta.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const TG = require('../lib/targeted');
const S = require('../lib/studio');
const G = require('../lib/git');

// i test della task usano node --test: dentro questo runner il figlio parlerebbe il suo protocollo invece di stampare
delete process.env.NODE_TEST_CONTEXT;
const files = obj => f => (f in obj ? obj[f] : null);

test('che cosa è un test, e di cosa parla dal nome', () => {
  for (const f of ['test/a.test.js', 'src/a.spec.ts', 'src/__tests__/a.jsx', 'tests/test_a.py', 'a_test.py', 'pkg/a_test.go', 'src/test/java/ATest.java', 'ATests.kt', 'spec/a_spec.rb']) assert.ok(TG.isTestFile(f), f);
  for (const f of ['src/a.js', 'test/helpers.js', 'testing.py', 'latest.go', 'Test.java']) assert.ok(!TG.isTestFile(f), f);
  assert.deepStrictEqual(['test/carrello.test.js', 'tests/test_carrello.py', 'carrello_test.go', 'CarrelloTest.java', 'carrello.spec.tsx', 'src/__tests__/carrello.js'].map(TG.subjectOf), Array(6).fill('carrello'));
  assert.strictEqual(TG.moduleOf('lib/carrello.js'), 'carrello');
  assert.strictEqual(TG.moduleOf('lib/carrello/index.ts'), 'carrello');
  assert.strictEqual(TG.moduleOf('app/carrello/__init__.py'), 'carrello');
});

test('regola 1: i test cambiati dalla task (non quelli tolti)', () => {
  const tests = ['test/a.test.js', 'test/b.test.js'];
  const r = TG.relatedTests([{ file: 'test/a.test.js', status: 'M' }, { file: 'test/vecchio.test.js', status: 'D' }], tests, () => '');
  assert.deepStrictEqual(r.tests, [{ file: 'test/a.test.js', why: 'changed', from: 'test/a.test.js' }]);
});

test('regola 2: i test con il nome del file cambiato, per ogni linguaggio; non i nomi solo simili', () => {
  const tests = ['test/carrello.test.js', 'spec/carrello.spec.ts', 'tests/test_carrello.py', 'pkg/x/carrello_test.go', 'src/test/java/CarrelloTest.java', 'test/carrellone.test.js', 'test/altro.test.js'];
  const r = TG.relatedTests(['src/carrello.js'], tests, () => '');
  assert.deepStrictEqual(r.tests.map(x => [x.file, x.why]), [['pkg/x/carrello_test.go', 'name'], ['spec/carrello.spec.ts', 'name'], ['src/test/java/CarrelloTest.java', 'name'], ['test/carrello.test.js', 'name'], ['tests/test_carrello.py', 'name']]);
  // un file che non è codice (un README, un json) non porta test per nome
  assert.deepStrictEqual(TG.relatedTests(['docs/carrello.md'], tests, () => '').tests, []);
});

test('regola 3: i test che importano il modulo cambiato (JS/TS, Python, Java); una stringa qualsiasi non basta', () => {
  const tests = ['test/uno.test.js', 'test/due.test.ts', 'tests/test_tre.py', 'tests/test_quattro.py', 'test/cinque.test.js', 'test/sei.test.js', 'src/test/java/SetteTest.java'];
  const read = files({
    'test/uno.test.js': "const C = require('../lib/carrello');\n",
    'test/due.test.ts': "import { totale } from '@/lib/carrello.ts';\n",
    'tests/test_tre.py': 'from app.services.carrello import Carrello\n',
    'tests/test_quattro.py': 'from app.services import carrello\n',
    'test/cinque.test.js': "describe('carrello', () => {});\n// lib/carrello è citato solo qui\n",
    'test/sei.test.js': "const x = require('../lib/carrello/index.js');\n",
    'src/test/java/SetteTest.java': 'import it.negozio.Carrello;\n',
  });
  const r = TG.relatedTests(['lib/carrello.js'], tests, read);
  assert.deepStrictEqual(r.tests.map(x => x.file), ['src/test/java/SetteTest.java', 'test/due.test.ts', 'test/sei.test.js', 'test/uno.test.js', 'tests/test_quattro.py', 'tests/test_tre.py']);
  assert.ok(r.tests.every(x => x.why === 'import' && x.from === 'lib/carrello.js'));
  assert.strictEqual(r.scanned, tests.length);
  // limiti: si legge al più quel numero di file, e lo si dice
  const lim = TG.relatedTests(['lib/carrello.js'], tests, read, { files: 2, fileBytes: 1000, totalBytes: 1e6 });
  assert.strictEqual(lim.scanned, 2);
  assert.strictEqual(lim.truncated, true);
  // si legge solo l'inizio dei file grandi (fileBytes passato al lettore)
  const seen = [];
  TG.relatedTests(['lib/carrello.js'], ['test/uno.test.js'], (f, n) => { seen.push(n); return ''; }, { files: 9, fileBytes: 123, totalBytes: 1e6 });
  assert.deepStrictEqual(seen, [123]);
});

test('Go: un file del pacchetto vale per i test dello stesso pacchetto', () => {
  const r = TG.relatedTests(['pkg/carrello/totale.go'], ['pkg/carrello/sconti_test.go', 'pkg/altro/x_test.go'], () => '');
  assert.deepStrictEqual(r.tests.map(x => [x.file, x.why]), [['pkg/carrello/sconti_test.go', 'package']]);
});

test('il comando mirato per ogni runner', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-tg-')));
  const pkg = (dir, scripts) => { fs.mkdirSync(path.join(root, dir), { recursive: true }); fs.writeFileSync(path.join(root, dir, 'package.json'), JSON.stringify({ scripts })); };
  pkg('', { test: 'vitest run', unit: 'node --test', j: 'jest --ci', multi: 'npm run lint && vitest run', e2e: 'playwright test' });
  pkg('web', { test: 'vitest run --reporter dot' });
  const T = (cmd, list) => TG.targetedCommand(cmd, list, root);
  assert.deepStrictEqual(T('python -m pytest -q', ['tests/test_a.py', 'src/a.test.js']), { runner: 'pytest', command: 'python -m pytest -q tests/test_a.py', files: ['tests/test_a.py'] });
  assert.deepStrictEqual(T('cd api && python -m pytest -q', ['api/tests/test_a.py', 'web/a.test.js']), { runner: 'pytest', command: 'cd api && python -m pytest -q tests/test_a.py', files: ['api/tests/test_a.py'] });
  assert.deepStrictEqual(T('pytest -x', ['t/test_a b.py']), { runner: 'pytest', command: `pytest -x ${process.platform === 'win32' ? '"t/test_a b.py"' : "'t/test_a b.py'"}`, files: ['t/test_a b.py'] }, 'nomi con spazi protetti per la shell (lib/shq.js)');
  assert.deepStrictEqual(T('go test ./...', ['pkg/a/a_test.go', 'pkg/a/b_test.go', 'c_test.go']), { runner: 'go', command: 'go test ./pkg/a .', files: ['pkg/a/a_test.go', 'pkg/a/b_test.go', 'c_test.go'] });
  assert.strictEqual(T('go test -race ./...', ['pkg/a/a_test.go']).command, 'go test -race ./pkg/a');
  assert.strictEqual(T('npx vitest run', ['src/a.test.ts']).command, 'npx vitest run src/a.test.ts');
  assert.strictEqual(T('npx jest', ['src/a.test.js']).command, 'npx jest src/a.test.js');
  assert.strictEqual(T('node --test', ['test/a.test.js']).command, 'node --test test/a.test.js');
  assert.strictEqual(T('node --test --test-reporter spec test/', ['test/a.test.js']).command, 'node --test --test-reporter spec test/a.test.js', 'le opzioni restano, la cartella del comando no');
  // script di package.json che sono uno di quei comandi
  assert.deepStrictEqual(T('npm test', ['src/a.test.ts']), { runner: 'vitest', command: 'npx vitest run src/a.test.ts', files: ['src/a.test.ts'] });
  assert.strictEqual(T('npm run unit', ['test/a.test.js']).command, 'node --test test/a.test.js');
  assert.strictEqual(T('pnpm j', ['a.test.js']).command, 'npx jest --ci a.test.js');
  assert.deepStrictEqual(T('npm --prefix web test', ['web/src/a.test.ts', 'b.test.ts']), { runner: 'vitest', command: 'cd web && npx vitest run --reporter dot src/a.test.ts', files: ['web/src/a.test.ts'] });
  // nessun test scelto per questo runner: niente di mirato da eseguire
  assert.deepStrictEqual(T('python -m pytest -q', ['src/a.test.js']), { none: true });
  assert.deepStrictEqual(T('cd api && python -m pytest', ['web/test_a.py']), { none: true });
});

test('ripiego: i comandi che non sanno scegliere i file eseguono subito tutti i test, con il motivo', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-tg-')));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { multi: 'npm run lint && vitest run', e2e: 'playwright test' } }));
  for (const [cmd, re] of [['make test', /il comando «make test» non permette di scegliere i file di test/], ['cargo test', /non permette/], ['bash run_tests.sh', /non permette/], ['node t.js', /non permette/],
    ['npm run multi', /lo script «multi» esegue più comandi/], ['npm run e2e', /lo script «e2e» \(playwright test\) non permette/], ['npm run manca', /non trovo lo script «manca»/], ['npm test && npm run lint', /esegue più comandi/]]) {
    const r = TG.targetedCommand(cmd, ['test/a.test.js', 'tests/test_a.py'], root);
    assert.ok(r.fallback && re.test(r.fallback), `${cmd}: ${JSON.stringify(r)}`);
  }
  const su = [{ name: 'Unit', command: 'node --test' }, { name: 'Py', command: 'python -m pytest' }, { name: 'Build', command: 'make build' }];
  const p = TG.planSuites(su, ['lib/carrello.js'], ['test/carrello.test.js', 'test/altro.test.js', 'tests/test_x.py'], () => '', root);
  assert.deepStrictEqual(p.suites.map(x => [x.suite.name, x.targeted && x.targeted.command, x.why]), [
    ['Unit', 'node --test test/carrello.test.js', null],
    ['Py', null, 'none'],
    ['Build', null, 'il comando «make build» non permette di scegliere i file di test'],
  ]);
  // i test collegati sono tutti quelli della suite: nessuna fase mirata, tanto vale tutti
  const all = TG.planSuites([su[0]], ['lib/carrello.js'], ['test/carrello.test.js'], () => '', root);
  assert.strictEqual(all.suites[0].why, 'all');
  // nessun test collegato
  assert.strictEqual(TG.planSuites([su[0]], ['README.md'], ['test/carrello.test.js'], () => '', root).suites[0].why, 'none');
});

test('un verde mirato non vale mai come esito della suite; un rosso mirato sì; dopo, tutti i test decidono', () => {
  const su = [{ name: 'Test', command: 'node --test', enabled: true, onDemand: false }];
  const cfg = S.suiteKey(su[0]);
  const run = x => ({ ok: true, at: 1, ms: 1, suite: 'Test', command: 'node --test', config: cfg, tree: 'T1', artifacts: [], sourceChanged: [], ...x });
  assert.strictEqual(S.suitesState(su, [run({ targeted: true })], 'T1').state, 'none', 'solo mirati verdi: come mai eseguiti');
  assert.strictEqual(S.suitesState(su, [run({ targeted: true })], 'T1').last, null);
  const red = S.suitesState(su, [run({ targeted: true, ok: false })], 'T1');
  assert.strictEqual(red.state, 'fresh'); assert.strictEqual(red.last.ok, false, 'rosso mirato: rosso');
  assert.strictEqual(S.suitesState(su, [run({ targeted: true }), run({})], 'T1').last.targeted, undefined);
  assert.strictEqual(S.suitesState(su, [run({ tree: 'T0' }), run({ targeted: true })], 'T1').state, 'stale', 'un vecchio verde su altro codice resta da rifare');
  assert.strictEqual(TG.countsForValidity(run({ targeted: true })), false);
  assert.strictEqual(TG.countsForValidity(run({ targeted: true, ok: false })), true);
  assert.strictEqual(TG.countsForValidity(run({})), true);
});

// ---------- nell'estensione: le due fasi ----------
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));
function repoWith(fl) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-tg-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  for (const [f, c] of Object.entries(fl)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), c); }
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return repo;
}
function boot(repo, config = {}) {
  const answers = [];
  const f = fakeVscode(repo, answers);
  Object.assign(f.vscode._config, { autoTests: false }, config);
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
// un negozio con due test node --test: carrello (che importa ../carrello) e altro
const SHOP = {
  'carrello.js': 'module.exports = { totale: (a, b) => a + b };\n',
  'altro.js': 'module.exports = 1;\n',
  'test/carrello.test.js': "const test = require('node:test'); const assert = require('node:assert'); const C = require('../carrello');\ntest('totale', () => assert.strictEqual(C.totale(2, 3), 5));\n",
  'test/altro.test.js': "const test = require('node:test'); const assert = require('node:assert');\ntest('altro', () => assert.strictEqual(require('../altro'), 1));\n",
};
async function shop(config, change) {
  const repo = repoWith(SHOP);
  await S.saveSettings(repo, { testCommand: 'node --test' });
  const b = boot(repo, config);
  await b.f.vscode._cmds['maatStudio.open']();
  await b.f.send({ type: 'ready' });
  await b.refresh();
  await b.f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Totale', mode: 'free', start: 'go' } });
  const t = last(b.f).projects[0].tasks.find(x => x.title === 'Totale');
  for (const [n, c] of Object.entries(change)) fs.writeFileSync(path.join(t.worktree, n), c);
  S.writeJson(path.join(t.worktree, '.maat', 'status.json'), { step: 'done', state: 'done' });
  await b.refresh();
  return { ...b, repo, t, task: () => last(b.f).projects[0].tasks.find(x => x.id === t.id) };
}
const toasts = f => f.posted.filter(m => m.type === 'toast').map(m => m.text);

test('estensione: prima i test mirati, poi tutti; l\'esito che vale è quello di tutti', async () => {
  const E = await shop({}, { 'carrello.js': 'module.exports = { totale: (a, b) => b + a };\n' });
  try {
    await E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: E.t.id });
    const runs = await S.testRuns(E.repo, E.t.id);
    assert.deepStrictEqual(runs.map(r => [r.command, !!r.targeted, r.ok]), [['node --test test/carrello.test.js', true, true], ['node --test', false, true]], runs.map(r => r.tail).join('\n----\n') + E.f.shown.join('\n'));
    assert.deepStrictEqual(runs[0].targetedFiles, ['test/carrello.test.js']);
    assert.ok(toasts(E.f).some(x => /^Test mirati in corso: 1 file di test collegati alle modifiche, poi tutti$/.test(x)), toasts(E.f).join('\n'));
    assert.ok(toasts(E.f).some(x => /^Mirati: 1 file di test · verdi in \d+ s\. Ora tutti i test…$/.test(x)), toasts(E.f).join('\n'));
    assert.ok(toasts(E.f).some(x => /^Tutti: verdi in \d+ s$/.test(x)), toasts(E.f).join('\n'));
    await E.refresh();
    assert.strictEqual(E.task().testState, 'fresh');
    assert.strictEqual(E.task().lastTest.targeted, undefined, 'l\'esito mostrato è quello di tutti i test');
    assert.ok((await S.readEvents(E.repo)).some(e => e.type === 'tests' && /^Test mirati \(1 file\) verdi/.test(e.text)));
  } finally { E.close(); }
});

test('estensione: mirati rossi ⇒ mi fermo (gli altri non partono), la task è rossa; «Esegui tutti i test lo stesso» li esegue', async () => {
  const E = await shop({}, { 'carrello.js': 'module.exports = { totale: (a, b) => a - b };\n' });
  try {
    await E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: E.t.id });
    let runs = await S.testRuns(E.repo, E.t.id);
    assert.deepStrictEqual(runs.map(r => [r.command, !!r.targeted, r.ok]), [['node --test test/carrello.test.js', true, false]], 'tutti i test non sono partiti');
    assert.ok(E.f.shown.some(m => /^Test mirati rossi per «Totale» \(1 file di test collegati alle modifiche\): mi fermo/.test(m)), E.f.shown.join('\n'));
    assert.deepStrictEqual(E.f.buttons.find(b => /^Test mirati rossi/.test(b.msg)).items, ['Esegui tutti i test lo stesso', 'Mostra l\'uscita', 'Chiedi a Claude di correggere']);
    await E.refresh();
    assert.strictEqual(E.task().lastTest.ok, false);
    assert.strictEqual(E.task().testState, 'fresh', 'rosso su questo codice');
    // l'utente chiede di eseguirli tutti lo stesso: una corsa di tutti, senza la fase mirata
    E.answers.push('Esegui tutti i test lo stesso');
    await E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: E.t.id });
    for (let i = 0; i < 200 && (await S.testRuns(E.repo, E.t.id)).length < 3; i++) await sleep(50);
    runs = await S.testRuns(E.repo, E.t.id);
    assert.deepStrictEqual(runs.map(r => [r.command, !!r.targeted, r.ok]), [['node --test test/carrello.test.js', true, false], ['node --test test/carrello.test.js', true, false], ['node --test', false, false]]);
  } finally { E.close(); }
});

test('estensione: un verde solo mirato non vale per unire (l\'unione chiede i test)', async () => {
  const E = await shop({}, { 'carrello.js': 'module.exports = { totale: (a, b) => b + a };\n' });
  try {
    // come se la corsa di tutti i test non fosse arrivata in fondo (finestra chiusa): c'è solo il verde mirato
    await S.saveTestRun(E.repo, E.t.id, { ok: true, code: 0, at: Date.now(), ms: 5, tail: '# pass 1', command: 'node --test test/carrello.test.js', tree: await G.contentTree(E.t.worktree), artifacts: [], sourceChanged: [], config: S.suiteKey({ name: 'Test', command: 'node --test' }), suite: 'Test', targeted: true, targetedFiles: ['test/carrello.test.js'] });
    await E.refresh();
    assert.notStrictEqual(E.task().testState, 'fresh');
    assert.strictEqual(E.task().lastTest, null);
    E.answers.push({ match: /^Prima di unire «Totale»: i test non sono mai stati eseguiti su questo codice/, reply: undefined });
    await E.f.send({ type: 'action', action: 'merge', project: E.repo, id: E.t.id });
    assert.ok(E.f.shown.some(m => /^Prima di unire «Totale»: i test non sono mai stati eseguiti su questo codice/.test(m)), E.f.shown.join('\n'));
    assert.doesNotMatch(sh(E.repo, 'log', '--format=%s', 'main'), /Maat:/);
  } finally { E.close(); }
});

test('estensione: con maatStudio.targetedTests spento, e con un comando che non sa scegliere i file, solo tutti i test', async () => {
  const E = await shop({ targetedTests: false }, { 'carrello.js': 'module.exports = { totale: (a, b) => b + a };\n' });
  try {
    await E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: E.t.id });
    assert.deepStrictEqual((await S.testRuns(E.repo, E.t.id)).map(r => [r.command, !!r.targeted]), [['node --test', false]]);
    assert.ok(!toasts(E.f).some(x => /Mirati/.test(x)));
    assert.ok(toasts(E.f).includes('Test verdi'));
  } finally { E.close(); }
  const F = await shop({}, { 'carrello.js': 'module.exports = { totale: (a, b) => b + a };\n' });
  try {
    await S.saveSettings(F.repo, { testCommand: 'node -e "process.exit(0)"' });
    await F.refresh();
    await F.f.send({ type: 'action', action: 'runTests', project: F.repo, id: F.t.id });
    assert.deepStrictEqual((await S.testRuns(F.repo, F.t.id)).map(r => [r.command, !!r.targeted]), [['node -e "process.exit(0)"', false]], 'ripiego: tutti i test subito');
  } finally { F.close(); }
});

// Revisione B: con la correzione automatica accesa, un rosso mirato non avvia i giri da solo: prima tutti i test, perché
// solo sulla corsa completa si confronta con il ramo di unione. Rosso già presente su main ⇒ non è della task, si unisce.
test('estensione: mirati rossi con correzione automatica ⇒ tutti i test e confronto con main; rosso già su main ⇒ unita', { timeout: 180000 }, async () => {
  const repo = repoWith({ ...SHOP, 'carrello.js': 'module.exports = { totale: (a, b) => a - b };\n' });
  await S.saveSettings(repo, { testCommand: 'node --test' });
  const b = boot(repo, { autoFixTests: true, autoMerge: true });
  try {
    await b.f.vscode._cmds['maatStudio.open']();
    await b.f.send({ type: 'ready' });
    await b.refresh();
    await b.f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Totale', mode: 'free', start: 'go' } });
    const t = last(b.f).projects[0].tasks.find(x => x.title === 'Totale');
    fs.writeFileSync(path.join(t.worktree, 'carrello.js'), 'module.exports = { totale: (a, b) => a - b }; // ritocco\n');
    S.writeJson(path.join(t.worktree, '.maat', 'status.json'), { step: 'done', state: 'done' });
    await b.refresh();
    await b.f.send({ type: 'action', action: 'runTests', project: repo, id: t.id });
    const runs = await S.testRuns(repo, t.id);
    assert.deepStrictEqual(runs.map(r => [!!r.targeted, r.ok]), [[true, false], [false, false]], 'dopo il rosso mirato, tutti i test');
    const task = () => last(b.f).projects[0].tasks.find(x => x.id === t.id);
    for (let i = 0; i < 200 && task().st !== 'merged'; i++) { await sleep(50); await b.refresh(); }
    assert.strictEqual(task().st, 'merged', 'rosso già presente su main: unita da sola ' + b.f.shown.join('\n'));
    assert.ok(!b.f.terminals.flatMap(x => x.sent).some(x => /I test di questa task sono rossi/.test(x)), 'nessun giro chiesto a Claude');
  } finally { b.close(); }
});
