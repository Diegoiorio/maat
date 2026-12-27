'use strict';
require('./lang-it');
// MAAT-01, MAAT-02, MAAT-05 (0.19.4), con git vero e comandi di test veri; Claude è simulato (i terminali finti ricevono
// le richieste). Impianto copiato da auto-safety.test.js. Che cosa si controlla: la storia e i file di main, le righe del
// registro delle pubblicazioni su DEV, gli avvisi mostrati; mai solo che una funzione sia stata chiamata.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// again: un secondo avvio dell'estensione sullo stesso repository (come dopo «Reload Window»)
function setup(t, config = {}, again = null) {
  const root = again ? again.root : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-automerge-')));
  const repo = path.join(root, 'negozio');
  if (!again) {
    fs.mkdirSync(repo);
    sh(root, 'init', '-q', '-b', 'main', repo);
    sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
    fs.writeFileSync(path.join(repo, 't.js'), "console.log('3 passed');\n");
    sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  }
  const answers = [];
  const f = fakeVscode(repo, answers);
  Object.assign(f.vscode._config, { autoTests: true, autoMerge: true }, config);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  let closed = false;
  const close = () => { if (closed) return; closed = true; try { ext.deactivate(); } catch { /* finto */ } for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; for (const x of f.terminals) try { x.dispose(); } catch { /* chiuso */ } };
  t.after(close);
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const status = (wt, s) => fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify(s));
  // il comando di DEV scrive che cosa ha pubblicato
  const log = path.join(root, 'pubblicati.txt');
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + '\\n')" "${log.replace(/\\/g, '/')}"`;
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const task = id => last(f).projects[0].tasks.find(x => x.id === id);
  const wait = async (ok, what) => { for (let i = 0; i < 600 && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  return { root, repo, f, answers, refresh, status, cmd, pubs, task, wait, close };
}
async function start(E, { tests = 'node t.js', dev = true } = {}) {
  await S.saveSettings(E.repo, { ...(tests ? { testCommand: tests } : {}) });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  if (dev) await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: E.cmd, url: '' } });
  await E.refresh();
}
// stop: la scelta «Quando è fatta» data alla creazione (come lo Studio e la bozza)
async function newTask(E, title, stop) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go', ...(stop ? { stopAt: stop } : {}) } });
  const t = last(E.f).projects[0].tasks.find(x => x.title === title);
  if (stop) assert.strictEqual(t.stopAt, stop, 'la scelta arriva alla task creata');
  E.status(t.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  fs.writeFileSync(path.join(t.worktree, title.toLowerCase().replace(/\W+/g, '-') + '.txt'), title + '\n');
  return t;
}


// il comando dei test esegue ogni file di checks/: ognuno esce con 1 se il suo controllo non torna
const RUNNER = "const fs=require('fs');let bad=0;for(const f of fs.readdirSync('checks').sort()){try{require('./checks/'+f);console.log('ok '+f)}catch(e){bad++;console.log('\\u2716 '+f)}}if(bad)process.exit(1);console.log(fs.readdirSync('checks').length+' passed');\n";
function base(E) {
  fs.writeFileSync(path.join(E.repo, 't.js'), RUNNER);
  fs.writeFileSync(path.join(E.repo, 'v.js'), 'module.exports = () => 1;\n');
  fs.mkdirSync(path.join(E.repo, 'checks'));
  fs.writeFileSync(path.join(E.repo, 'checks', 'base.js'), "if (require('../v.js')() !== 1) throw new Error('v');\n");
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'controlli');
}
const said = (E, re) => E.f.terminals.flatMap(x => x.sent).filter(x => re.test(x));

const G = require('../lib/git');
const A = require('../lib/actions');
const C = require('../lib/combine');
const fixReq = E => said(E, /I test di questa task sono rossi/);

// ---------- MAAT-01 ----------

test('MAAT-01: stessi test rossi anche su main, ma con la task la suite si ferma prima: niente unione né DEV, giro di correzione', { timeout: 180000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  // su main: un test rosso (ambiente) e 40 verdi
  fs.writeFileSync(path.join(E.repo, 't.js'), "console.log('not ok 1 - ambiente'); console.log('# pass 40'); console.log('# fail 1'); process.exit(1);\n");
  sh(E.repo, 'commit', '-q', '-am', 'rossi');
  await start(E);
  const T = await newTask(E, 'Ferma prima');
  // con la task lo stesso test rosso, ma la suite si interrompe dopo 3 test
  fs.writeFileSync(path.join(T.worktree, 't.js'), "console.log('not ok 1 - ambiente'); console.log('# pass 3'); console.log('# fail 1'); process.exit(1);\n");
  const head = sh(E.repo, 'rev-parse', 'main');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => fixReq(E).length === 1, 'la correzione va a Claude: la suite con la task sta peggio');
  assert.match(fixReq(E)[0], /3 passati invece di 40/, 'Claude sa perché');
  await sleep(500); await E.refresh();
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main non si tocca');
  assert.notStrictEqual(E.task(T.id).st, 'merged');
  assert.deepStrictEqual(E.pubs(), [], 'DEV non parte');
  assert.strictEqual(E.task(T.id).testVerdict && E.task(T.id).testVerdict.kind, 'new');
});

test('MAAT-01: dopo il confronto, una corsa di una sola suite con un test rosso nuovo toglie il «non per la task»: niente unione', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: false });
  const names = path.join(E.root, 'nomi.txt');
  fs.writeFileSync(names, 'ambiente\n');
  process.env.MAAT_T_NOMI = names;
  t.after(() => { delete process.env.MAAT_T_NOMI; });
  // i nomi dei falliti vengono da fuori dal repository: lo stesso codice può dare un esito diverso (un test instabile)
  fs.writeFileSync(path.join(E.repo, 't.js'), "const n = require('fs').readFileSync(process.env.MAAT_T_NOMI, 'utf8').trim().split('\\n'); for (const x of n) { console.log('\\u2716 ' + x); console.log('  Error: ' + x); } console.log('# fail ' + n.length); process.exit(1);\n");
  sh(E.repo, 'commit', '-q', '-am', 'rossi da fuori');
  await start(E, { dev: false });
  const T = await newTask(E, 'Instabile', 'done');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).testVerdict && E.task(T.id).testVerdict.kind === 'preexisting', 'confronto: rossi anche su main');
  // ora un test in più fallisce, e lo si vede con «Esegui questa suite» (corsa parziale: nessun nuovo confronto)
  fs.writeFileSync(names, 'ambiente\nnuovo\n');
  const head = sh(E.repo, 'rev-parse', 'main');
  await E.f.send({ type: 'action', action: 'runSuite', project: E.repo, id: T.id, arg: S.DEFAULT_SUITE });
  await E.refresh();
  assert.strictEqual(E.task(T.id).testState, 'fresh');
  assert.ok(!E.task(T.id).testVerdict, 'il verdetto di prima non copre la corsa nuova');
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'merge' });
  for (let i = 0; i < 8; i++) { await sleep(150); await E.refresh(); }
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main non si tocca');
  assert.strictEqual(E.task(T.id).st, 'done');
  // conservazione: tornato com'era, una corsa completa rifà il confronto e la task prosegue da sola
  fs.writeFileSync(names, 'ambiente\n');
  await E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: T.id });
  await E.wait(() => E.task(T.id).st === 'merged', 'rossi di nuovo solo quelli di main: unita da sola');
});

test('MAAT-01: rossi solo con la task, Claude li corregge: unione e DEV da soli, senza conferme', { timeout: 180000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  await start(E);
  const T = await newTask(E, 'Corretta');
  fs.writeFileSync(path.join(T.worktree, 't.js'), "console.log('\\u2716 sconto'); process.exit(1);\n");
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => fixReq(E).length === 1, 'giro di correzione');
  fs.writeFileSync(path.join(T.worktree, 't.js'), "console.log('3 passed');\n");
  E.status(T.worktree, { step: 'code', state: 'running' }); await E.refresh();
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length === 1, 'DEV da solo');
  assert.ok(!E.f.shown.some(s => /Unire «Corretta»|Pubblicare su DEV/.test(String(s))), 'nessuna conferma');
});

// ---------- MAAT-02 ----------

// Due task verdi da sole e incompatibili insieme; la seconda la unisci tu con «Unisci» dopo che la prima è entrata
async function twoIncompatible(E, compatible = false) {
  base(E);
  await start(E);
  const P = await newTask(E, 'Prima');
  const Q = await newTask(E, 'Seconda'); // «unisci e DEV», ma la unisci tu (unione automatica spenta dopo la prima)
  fs.writeFileSync(path.join(P.worktree, 'v.js'), 'module.exports = () => 2;\n');
  fs.writeFileSync(path.join(P.worktree, 'checks', 'base.js'), "if (require('../v.js')() !== 2) throw new Error('v');\n");
  fs.writeFileSync(path.join(Q.worktree, 'checks', 'q.js'), compatible ? "if (typeof require('../v.js') !== 'function') throw new Error('q');\n" : "if (require('../v.js')() !== 1) throw new Error('q');\n");
  E.status(P.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(P.id).st === 'merged', 'la prima entra da sola');
  await E.wait(() => E.pubs().length === 1, 'DEV per la prima');
  E.f.vscode._config.autoMerge = false;
  E.status(Q.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(Q.id).testState === 'fresh' && E.task(Q.id).lastTest.ok, 'la seconda da sola è verde');
  // ora «Unisci», confermato da te: main si è mosso dopo i suoi test
  E.answers.push({ match: /^Unire «Seconda»/, reply: 'Unisci' });
  await E.f.send({ type: 'action', action: 'merge', project: E.repo, id: Q.id });
  await E.wait(() => E.task(Q.id).st === 'merged', 'unita da te');
  return { P, Q };
}

test('MAAT-02: «Unisci» su main andato avanti, combinazione rossa: DEV non parte da solo, avviso con il pulsante', { timeout: 240000 }, async t => {
  const E = setup(t);
  await twoIncompatible(E);
  const warned = () => E.f.shown.some(s => /il commit unito \(\w+\) non ha superato i test: DEV non parte da solo/.test(String(s)));
  // o l'avviso, o (difetto) la pubblicazione su DEV della combinazione rossa
  await E.wait(() => warned() || E.pubs().length > 1, 'un esito dopo l\'unione');
  await sleep(500);
  assert.strictEqual(E.pubs().length, 1, 'DEV non pubblica la combinazione rossa');
  assert.ok(warned(), 'avviso con il motivo');
  assert.ok(E.f.buttons.some(b => /non ha superato i test/.test(b.msg) && b.items.includes('Pubblica su DEV…')), 'il pulsante per pubblicare a mano');
  assert.throws(() => execFileSync('node', ['t.js'], { cwd: E.repo }), 'main è davvero rosso: la prova non mentiva');
});

test('MAAT-02: «Unisci» su main andato avanti, combinazione verde: DEV parte da solo dopo la prova del commit unito', { timeout: 240000 }, async t => {
  const E = setup(t);
  await twoIncompatible(E, true);
  await E.wait(() => E.pubs().length === 2, 'DEV per la seconda, senza conferme');
  assert.ok(!E.f.shown.some(s => /Pubblicare su DEV/.test(String(s))), 'nessuna conferma');
  const ev = (await S.readEvents(E.repo)).map(e => e.text || '');
  assert.ok(ev.some(x => /Prova del commit unito \w+ prima di DEV: verde/.test(x)), ev.join('\n'));
});

test('MAAT-02: un\'unione automatica unisce solo il codice provato (la task cambia fra la riverifica e l\'unione)', { timeout: 60000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-mp-')));
  const repo = path.join(root, 'r');
  fs.mkdirSync(repo); sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const M = require('../lib/model');
  const wt = path.join(root, 'wt');
  sh(repo, 'worktree', 'add', '-q', '-b', 'maat/x', wt, 'main');
  const reg = await M.loadRegistry(repo);
  reg.tasks.push({ id: 'x', title: 'X', request: 'x', branch: 'maat/x', worktree: wt, base: 'main', createdAt: Date.now() });
  await M.saveRegistry(repo, reg);
  fs.writeFileSync(path.join(wt, 'provato.txt'), 'provato\n');
  const tested = await G.contentTree(wt);
  const head = sh(repo, 'rev-parse', 'main');
  // la riverifica passa; subito dopo qualcosa scrive nella cartella della task (un agente ancora attivo)
  const check = async () => { fs.writeFileSync(path.join(wt, 'non-provato.txt'), 'no\n'); return null; };
  await assert.rejects(A.mergeTask(repo, 'x', check, { into: 'main', expectTree: tested, expectBase: head }), e => e.stale && e.moving);
  assert.strictEqual(sh(repo, 'rev-parse', 'main'), head, 'main non si tocca');
  assert.ok(!sh(repo, 'ls-tree', '-r', '--name-only', 'main').includes('non-provato.txt'));
  // ramo spostato dopo la prova: niente, e lo si sa (baseMoved)
  fs.rmSync(path.join(wt, 'non-provato.txt'));
  sh(wt, 'reset', '-q', '--soft', 'HEAD~1'); sh(wt, 'reset', '-q');
  const tested2 = await G.contentTree(wt);
  fs.writeFileSync(path.join(repo, 'b.txt'), 'b\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'altro');
  await assert.rejects(A.mergeTask(repo, 'x', null, { into: 'main', expectTree: tested2, expectBase: head }), e => e.stale && e.baseMoved);
  // conservazione: codice e ramo quelli provati ⇒ unita, con esattamente quel contenuto
  const head2 = sh(repo, 'rev-parse', 'main');
  const r = await A.mergeTask(repo, 'x', null, { into: 'main', expectTree: tested2, expectBase: head2 });
  assert.ok(r.commit);
  assert.ok(sh(repo, 'ls-tree', '-r', '--name-only', 'main').includes('provato.txt'));
  assert.strictEqual(r.before, head2);
});

test('MAAT-02: cartelle temporanee rimaste da una finestra chiusa a metà: tolte all\'avvio, dipendenze vere intatte; quelle vive no', { timeout: 60000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-mp-')));
  const repo = path.join(root, 'r');
  fs.mkdirSync(repo); sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  fs.mkdirSync(path.join(repo, 'node_modules', 'dep'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'node_modules', 'dep', 'ok.txt'), 'vera\n');
  // un pid che non esiste (il processo della finestra chiusa) e uno vivo (un'altra finestra: questo processo di prova)
  let dead = 999999; while ((() => { try { process.kill(dead, 0); return true; } catch (e) { return e.code === 'EPERM'; } })()) dead--;
  const child = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)']);
  try {
    const orphan = path.join(os.tmpdir(), `maat-studio-insieme-${dead}-abc123`);
    const orphan2 = path.join(os.tmpdir(), `maat-unione-${dead}-Xyz9`);
    const alive = path.join(os.tmpdir(), `maat-studio-insieme-${child.pid}-def456`);
    for (const d of [orphan, orphan2, alive]) {
      fs.rmSync(d, { recursive: true, force: true });
      sh(repo, 'worktree', 'add', '-q', '--detach', d, 'main');
      fs.symlinkSync(path.join(repo, 'node_modules'), path.join(d, 'node_modules'), 'dir');
    }
    const n0 = sh(repo, 'worktree', 'list').split('\n').length;
    const gone = await C.cleanStale(repo);
    assert.strictEqual(gone.length, 2, gone.join(', '));
    assert.ok(!fs.existsSync(orphan) && !fs.existsSync(orphan2), 'le cartelle rimaste sono tolte');
    assert.strictEqual(sh(repo, 'worktree', 'list').split('\n').length, n0 - 2, 'e le loro voci in .git/worktrees');
    assert.ok(fs.existsSync(alive), 'quella di una finestra viva resta');
    assert.ok(fs.existsSync(path.join(repo, 'node_modules', 'dep', 'ok.txt')), 'il node_modules vero non si tocca');
    fs.unlinkSync(path.join(alive, 'node_modules'));
    sh(repo, 'worktree', 'remove', '--force', alive);
  } finally { child.kill(); }
});

// ---------- MAAT-05 ----------

test('MAAT-05: «Unisci tutte» non porta in main commit che la task non ha fatto (e si ferma a lei)', { timeout: 180000 }, async t => {
  const E = setup(t, { autoMerge: false });
  await start(E, { dev: false });
  // un altro ramo con un commit suo, che l'agente porta dentro la cartella della task
  sh(E.repo, 'branch', 'develop');
  const T = await newTask(E, 'Estranea');
  const dev = path.join(E.root, 'dev');
  sh(E.repo, 'worktree', 'add', '-q', dev, 'develop');
  fs.writeFileSync(path.join(dev, 'segreto.txt'), 'di develop\n'); sh(dev, 'add', '-A'); sh(dev, 'commit', '-q', '-m', 'develop');
  sh(T.worktree, 'add', '-A'); sh(T.worktree, 'commit', '-q', '-m', 'task');
  sh(T.worktree, 'merge', '-q', '--no-edit', 'develop');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest.ok, 'verde');
  const head = sh(E.repo, 'rev-parse', 'main');
  E.answers.push({ match: /^Unire 1 task in main/, reply: 'Unisci tutte' });
  await E.f.send({ type: 'action', action: 'mergeAll', project: E.repo });
  const stopped = () => E.f.shown.some(s => /Mi sono fermato a «Estranea»: porterebbe in «main» anche 1 commit che non ha fatto lei/.test(String(s)));
  await E.wait(() => stopped() || E.task(T.id).st === 'merged', 'un esito');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main non si tocca');
  assert.ok(stopped(), 'si ferma col motivo');
  assert.ok(!fs.existsSync(path.join(E.repo, 'segreto.txt')));
});

test('MAAT-05: «Unisci tutte» con la verifica dei commit estranei che non riesce: si ferma, mai «nessuno»', { timeout: 180000 }, async t => {
  const orig = G.foreignCommits;
  t.after(() => { G.foreignCommits = orig; });
  const E = setup(t, { autoMerge: false });
  await start(E, { dev: false });
  const T = await newTask(E, 'Muta');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest.ok, 'verde');
  const head = sh(E.repo, 'rev-parse', 'main');
  G.foreignCommits = async () => null;
  E.answers.push({ match: /^Unire 1 task in main/, reply: 'Unisci tutte' });
  await E.f.send({ type: 'action', action: 'mergeAll', project: E.repo });
  const stopped = () => E.f.shown.some(s => /Mi sono fermato a «Muta»: non sono riuscito a verificare/.test(String(s)));
  await E.wait(() => stopped() || E.task(T.id).st === 'merged', 'un esito');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main non si tocca');
  assert.ok(stopped(), 'si ferma col motivo');
  // conservazione: git torna a rispondere ⇒ «Unisci tutte» unisce
  G.foreignCommits = orig;
  E.answers.push({ match: /^Unire 1 task in main/, reply: 'Unisci tutte' });
  await E.f.send({ type: 'action', action: 'mergeAll', project: E.repo });
  await E.wait(() => E.task(T.id).st === 'merged', 'unita');
});
