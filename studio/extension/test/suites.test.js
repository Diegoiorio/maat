'use strict';
require('./lang-it');
// Più suite di verifica per progetto (frontend, backend, integrazione, end-to-end, build…): esito per suite legato
// all'impronta del codice; la task è verde solo se tutte le suite che decidono sono verdi e fresche; le suite «solo a
// richiesta» non bloccano ma si vedono; la prova insieme esegue le stesse suite. Senza suite vale il solo testCommand.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const C = require('../lib/combine');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));
function repoWith(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-su-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(repo, f), c);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return { root, repo };
}
// verde, a meno che nella cartella ci sia il file indicato
const failIf = flag => `const r = require('fs').existsSync('${flag}'); console.log(r ? '1 failed' : '2 passed'); process.exit(r ? 1 : 0);\n`;
const FILES = { 'u.js': failIf('unit.rosso'), 'l.js': failIf('lint.rosso'), 'e.js': failIf('e2e.rosso') };
const SUITES = [{ name: 'Unit', command: 'node u.js', kind: 'backend' }, { name: 'Lint', command: 'node l.js', kind: 'build' }, { name: 'E2E', command: 'node e.js', kind: 'e2e', onDemand: true }];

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

test('testSuites: senza suite vale il solo testCommand (o quello riconosciuto) come suite «Test»; le suite si normalizzano', () => {
  assert.deepStrictEqual(S.testSuites({ testCommand: 'make test' }, 'npm test'), [{ name: 'Test', command: 'make test', kind: null, onDemand: false, enabled: true }]);
  assert.deepStrictEqual(S.testSuites({}, 'npm test').map(s => s.command), ['npm test'], 'riconosciuto');
  assert.deepStrictEqual(S.testSuites({}, null), [], 'nessun comando');
  const s = S.testSuites({ testCommand: 'ignorato', testSuites: [{ name: 'Unit', command: ' node u.js ', kind: 'strano' }, { name: 'Unit', command: 'doppio' }, { name: 'Vuota' }, { command: 'npm run build', kind: 'build', enabled: false }, { name: 'E2E', command: 'npx playwright test', onDemand: true }] }, 'npm test');
  assert.deepStrictEqual(s.map(x => [x.name, x.command, x.kind, x.onDemand, x.enabled]), [['Unit', 'node u.js', null, false, true], ['Suite 4', 'npm run build', 'build', false, false], ['E2E', 'npx playwright test', null, true, true]]);
  assert.deepStrictEqual(S.requiredSuites(s).map(x => x.name), ['Unit'], 'decidono solo le attive non a richiesta');
});

test('suitesState: esito per suite e complessivo; una rossa ⇒ non verde; «a richiesta» non blocca; le corse di prima sono della suite «Test»', () => {
  const su = S.testSuites({ testSuites: SUITES });
  const run = (suite, ok, tree = 'a', at = 1) => ({ suite, ok, tree, at, ms: 1000, passed: 2, failed: ok ? 0 : 1, tail: suite });
  let v = S.suitesState(su, [], 'a');
  assert.strictEqual(v.state, 'none'); assert.strictEqual(v.last, null);
  v = S.suitesState(su, [run('Unit', true)], 'a');
  assert.strictEqual(v.state, 'none', 'una suite che decide non è stata eseguita');
  assert.strictEqual(v.last.ok, true);
  v = S.suitesState(su, [run('Unit', true), run('Lint', false, 'a', 5)], 'a');
  assert.strictEqual(v.state, 'fresh');
  assert.strictEqual(v.last.ok, false, 'una rossa: la task non è verde');
  assert.strictEqual(v.last.at, 5); assert.strictEqual(v.last.passed, 4); assert.strictEqual(v.last.failed, 1);
  assert.deepStrictEqual(v.suites.map(x => [x.name, x.state]), [['Unit', 'fresh'], ['Lint', 'fresh'], ['E2E', 'none']], 'la suite a richiesta si vede: non eseguita');
  v = S.suitesState(su, [run('Unit', true), run('Lint', true)], 'a');
  assert.ok(v.state === 'fresh' && v.last.ok, 'verdi le due che decidono: la E2E a richiesta non blocca');
  v = S.suitesState(su, [run('Unit', true, 'vecchio'), run('Lint', true)], 'a');
  assert.strictEqual(v.state, 'stale', 'impronta per suite: una scaduta ⇒ da rifare');
  assert.deepStrictEqual(v.suites.map(x => x.state), ['stale', 'fresh', 'none']);
  // una rossa su questo codice e un'altra mai eseguita (o scaduta): rossa adesso, non «mai eseguiti»
  v = S.suitesState(su, [run('Lint', false, 'a', 7)], 'a');
  assert.strictEqual(v.state, 'fresh', 'una suite rossa aggiornata decide anche se Unit non è stata eseguita');
  assert.strictEqual(v.last.ok, false);
  assert.deepStrictEqual(v.suites.map(x => x.state), ['none', 'fresh', 'none']);
  v = S.suitesState(su, [run('Unit', true, 'vecchio'), run('Lint', false)], 'a');
  assert.ok(v.state === 'fresh' && v.last.ok === false, 'rossa aggiornata più una scaduta: rossa');
  v = S.suitesState(su, [run('Unit', true, 'vecchio'), run('Lint', true)], null, true);
  assert.strictEqual(v.state, 'fresh', 'task unita: vale l\'esito salvato');
  // compatibilità: corse senza suite, una suite sola dal testCommand
  const one = S.testSuites({ testCommand: 'node t.js' });
  const old = { ok: true, tree: 'a', at: 3 };
  v = S.suitesState(one, [old], 'a');
  assert.strictEqual(v.state, 'fresh'); assert.strictEqual(v.last, old, 'con una suite l\'ultimo esito è la corsa stessa');
  assert.strictEqual(S.suitesState(one, [old], 'b').state, 'stale');
  assert.strictEqual(S.suitesState([], [old], 'a').state, 'fresh', 'senza comando: l\'esito che c\'era');
});

test('saveTestRun: le ultime 8 corse di ogni suite', async () => {
  const { repo } = repoWith({ 'a.txt': 'a\n' });
  for (let i = 0; i < 10; i++) await S.saveTestRun(repo, 'tx', { suite: 'Unit', ok: true, at: i });
  await S.saveTestRun(repo, 'tx', { suite: 'E2E', ok: true, at: 99 });
  for (let i = 0; i < 3; i++) await S.saveTestRun(repo, 'tx', { ok: true, at: 100 + i });
  const runs = await S.testRuns(repo, 'tx');
  assert.strictEqual(runs.filter(r => r.suite === 'Unit').length, 8);
  assert.deepStrictEqual(runs.filter(r => r.suite === 'Unit').map(r => r.at), [2, 3, 4, 5, 6, 7, 8, 9]);
  assert.strictEqual(runs.filter(r => r.suite === 'E2E').length, 1, 'le corse di una suite non scacciano quelle delle altre');
  assert.strictEqual(runs.filter(r => !r.suite).length, 3);
});

test('suiteCandidates: test, test:e2e e build di package.json, pytest in una sottocartella, con nome, tipo e motivo', () => {
  const { repo } = repoWith({ 'package.json': JSON.stringify({ scripts: { test: 'vitest run', 'test:e2e': 'playwright test', build: 'vite build' } }) });
  fs.mkdirSync(path.join(repo, 'api'));
  fs.writeFileSync(path.join(repo, 'api', 'pytest.ini'), '[pytest]\n');
  const cs = S.suiteCandidates(repo);
  const by = cmd => cs.find(c => c.command === cmd);
  assert.deepStrictEqual([by('npm test').name, by('npm test').kind, by('npm test').onDemand], ['Test', null, false]);
  assert.deepStrictEqual([by('npm run test:e2e').name, by('npm run test:e2e').kind, by('npm run test:e2e').onDemand], ['E2e', 'e2e', true], 'end-to-end: a richiesta');
  assert.deepStrictEqual([by('npm run build').name, by('npm run build').kind], ['Build', 'build']);
  assert.deepStrictEqual([by('cd api && python -m pytest -q').name, by('cd api && python -m pytest -q').kind], ['Backend (api)', 'backend']);
  assert.ok(cs.every(c => c.why), 'ognuna con il motivo');
  assert.ok(!S.testCandidates(repo).some(c => c.cmd === 'npm run build'), 'la build non diventa il comando dei test riconosciuto');
  assert.strictEqual(S.detectTestCommand(repo), 'npm test');
});

test('più suite su una task: tutte le suite che decidono; una rossa ⇒ non si unisce; «a richiesta» si esegue da sola e non blocca; impronta per suite', async () => {
  const { repo } = repoWith(FILES);
  await S.saveSettings(repo, { testSuites: SUITES });
  const { f, answers, refresh, close } = boot(repo);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    const proj = () => last(f).projects[0];
    assert.deepStrictEqual(proj().testSuites.map(s => s.name), ['Unit', 'Lint', 'E2E']);
    assert.strictEqual(proj().testCommand, 'node u.js', 'il primo comando che decide, per chi controlla solo se ci sono test');
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'change', start: 'go' } });
    const task = () => proj().tasks.find(t => t.title === 'Coupon');
    const wt = task().worktree;
    fs.writeFileSync(path.join(wt, 'coupon.js'), '// coupon\n');
    fs.writeFileSync(path.join(wt, 'lint.rosso'), 'x\n');
    S.writeJson(path.join(wt, '.maat', 'status.json'), { step: 'done', state: 'done' });
    await refresh();

    answers.push({ match: /^Test rossi per «Coupon»: Lint\.$/, reply: undefined });
    await f.send({ type: 'action', action: 'runTests', project: repo, id: task().id });
    let runs = await S.testRuns(repo, task().id);
    assert.deepStrictEqual(runs.map(r => [r.suite, r.ok]), [['Unit', true], ['Lint', false]], 'le suite che decidono, non la E2E a richiesta');
    assert.ok(runs.every(r => r.tree), 'ogni esito con l\'impronta del codice provato');
    assert.ok(f.shown.some(m => /^Test rossi per «Coupon»: Lint\.$/.test(m)), f.shown.join('\n'));
    await refresh();
    assert.strictEqual(task().testState, 'fresh');
    assert.strictEqual(task().lastTest.ok, false, 'una suite rossa: la task non è verde');
    assert.deepStrictEqual(task().suites.map(s => [s.name, s.state, s.last ? s.last.ok : null]), [['Unit', 'fresh', true], ['Lint', 'fresh', false], ['E2E', 'none', null]]);

    // rossa su questo codice: «Unisci tutte» la salta
    answers.push({ match: /./, reply: undefined });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    assert.ok(f.shown.some(m => /hanno i test rossi: nessuna da unire/.test(m)), f.shown.join('\n'));
    answers.length = 0;

    // corretta: cambia il codice ⇒ tutte le suite da rifare
    fs.unlinkSync(path.join(wt, 'lint.rosso'));
    await refresh();
    assert.strictEqual(task().testState, 'stale');
    assert.deepStrictEqual(task().suites.map(s => s.state), ['stale', 'stale', 'none']);
    // una suite sola: le altre restano da rifare
    await f.send({ type: 'action', action: 'runSuite', project: repo, id: task().id, arg: 'Lint' });
    await refresh();
    assert.deepStrictEqual(task().suites.map(s => s.state), ['stale', 'fresh', 'none']);
    assert.strictEqual(task().testState, 'stale', 'Unit è ancora da rifare');
    // la suite a richiesta si esegue da sola
    await f.send({ type: 'action', action: 'runSuite', project: repo, id: task().id, arg: 'E2E' });
    runs = await S.testRuns(repo, task().id);
    assert.deepStrictEqual(runs.slice(-1).map(r => [r.suite, r.ok]), [['E2E', true]]);

    // Unisci: propone di rifare le suite scadute, le rifà verdi e unisce
    answers.push({ match: /^Prima di unire «Coupon»: suite da eseguire o da rifare su questo codice: Unit\./, reply: 'Esegui i test' }, { match: /^Unire «Coupon»/, reply: 'Unisci' }, { match: /è unita in main/, reply: 'Più tardi' });
    await f.send({ type: 'action', action: 'merge', project: repo, id: task().id });
    assert.match(sh(repo, 'log', '--format=%s', 'main'), /Maat: Coupon/, f.shown.join('\n'));
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
  } finally { close(); }
});

test('suite «a richiesta» mai eseguita: non blocca l\'unione di «Unisci tutte», ma si vede che manca', async () => {
  const { repo } = repoWith({ ...FILES, 'e.js': 'process.exit(1);\n' });
  await S.saveSettings(repo, { testSuites: SUITES });
  const { f, answers, refresh, close } = boot(repo);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Uno', mode: 'change', start: 'go' } });
    const task = () => last(f).projects[0].tasks.find(t => t.title === 'Uno');
    fs.writeFileSync(path.join(task().worktree, 'uno.js'), '// uno\n');
    S.writeJson(path.join(task().worktree, '.maat', 'status.json'), { step: 'done', state: 'done' });
    await refresh();
    await f.send({ type: 'action', action: 'runTests', project: repo, id: task().id });
    await refresh();
    assert.strictEqual(task().testState, 'fresh');
    assert.strictEqual(task().lastTest.ok, true);
    assert.deepStrictEqual(task().suites.find(s => s.name === 'E2E').state, 'none', 'la E2E (rossa se eseguita) non è stata eseguita: si vede');
    answers.push({ match: /^Unire 1 task/, reply: 'Unisci tutte' }, { match: /^Unite in /, reply: 'Più tardi' });
    await f.send({ type: 'action', action: 'mergeAll', project: repo });
    await sleep(50);
    assert.match(sh(repo, 'log', '--format=%s', 'main'), /Maat: Uno/, f.shown.join('\n'));
    assert.ok(f.shown.some(m => /Uno · \+\d+ −\d+ · test verdi/.test(m)), f.shown.join('\n'));
  } finally { close(); }
});

test('prova insieme con più suite: le esegue tutte sul codice unito, esito per suite', async () => {
  const { root, repo } = repoWith({ 'u.js': failIf('unit.rosso'), 'l.js': "const fs = require('fs'); const both = fs.existsSync('a.flag') && fs.existsSync('b.flag'); console.log(both ? '1 failed' : '1 passed'); process.exit(both ? 1 : 0);\n" });
  const mk = (id, files) => { const wt = path.join(root, `wt-${id}`); sh(repo, 'worktree', 'add', '-q', '-b', `maat/${id}`, wt, 'main'); for (const [k, c] of Object.entries(files)) fs.writeFileSync(path.join(wt, k), c); return { id, title: id.toUpperCase(), worktree: wt }; };
  const a = mk('a', { 'a.flag': 'a\n' }), b = mk('b', { 'b.flag': 'b\n' });
  const suites = [{ name: 'Unit', command: 'node u.js' }, { name: 'Lint', command: 'node l.js' }];
  const r = await C.combineAndTest(repo, 'main', [a, b], suites);
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(r.suites.map(x => [x.name, x.ok]), [['Unit', true], ['Lint', false]], 'eseguite tutte, esito per suite');
  assert.strictEqual(r.suites[0].passed, 2); assert.strictEqual(r.suites[1].failed, 1);
  assert.match(r.tail, /── Unit[\s\S]*── Lint/);
  assert.strictEqual((await C.combinedState(repo, 'main', [a, b])).state, 'fresh');
  // un solo comando, come prima
  const one = await C.combineAndTest(repo, 'main', [a, b], 'node u.js');
  assert.strictEqual(one.ok, true);
  assert.deepStrictEqual(one.suites.map(x => x.name), ['Test']);
});

test('gestione delle suite: dal solo comando si aggiunge una seconda suite, si segna «a richiesta», si torna al riconoscimento', async () => {
  const { repo } = repoWith(FILES);
  await S.saveSettings(repo, { testCommand: 'node u.js' });
  const { f, answers, refresh, close } = boot(repo);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    // scrivi un altro comando ⇒ «aggiungilo come altra suite» ⇒ nome
    answers.push({ custom: true }, 'node l.js', { how: 'add' }, 'Lint');
    await f.send({ type: 'action', action: 'setTestCommand', project: repo });
    assert.deepStrictEqual(await S.loadSettings(repo), { testSuites: [{ name: 'Test', command: 'node u.js' }, { name: 'Lint', command: 'node l.js' }] }, 'il comando di prima diventa la suite «Test»');
    assert.deepStrictEqual(last(f).projects[0].testSuites.map(s => s.name), ['Test', 'Lint']);
    // clic sulla suite ⇒ solo a richiesta
    answers.push({ suite: 'Lint' }, { op: 'onDemand' });
    await f.send({ type: 'action', action: 'setTestCommand', project: repo });
    assert.strictEqual((await S.loadSettings(repo)).testSuites[1].onDemand, true);
    assert.deepStrictEqual(S.requiredSuites(last(f).projects[0].testSuites).map(s => s.name), ['Test']);
    // rinomina
    answers.push({ suite: 'Test' }, { op: 'rename' }, 'Unit');
    await f.send({ type: 'action', action: 'setTestCommand', project: repo });
    assert.deepStrictEqual((await S.loadSettings(repo)).testSuites.map(s => s.name), ['Unit', 'Lint']);
    // togli
    answers.push({ suite: 'Lint' }, { op: 'remove' });
    await f.send({ type: 'action', action: 'setTestCommand', project: repo });
    assert.deepStrictEqual((await S.loadSettings(repo)).testSuites, [{ name: 'Unit', command: 'node u.js' }]);
    // riconoscilo da solo: nessuna scelta
    answers.push({ clear: true });
    await f.send({ type: 'action', action: 'setTestCommand', project: repo });
    assert.deepStrictEqual(await S.loadSettings(repo), {});
    // senza suite scelte e con un comando: sostituirlo resta il comando dei test di prima
    await S.saveSettings(repo, { testCommand: 'node u.js' });
    await refresh();
    answers.push({ custom: true }, 'node l.js', { how: 'replace' });
    await f.send({ type: 'action', action: 'setTestCommand', project: repo });
    assert.deepStrictEqual(await S.loadSettings(repo), { testCommand: 'node l.js' });
    assert.strictEqual(answers.length, 0);
  } finally { close(); }
});
