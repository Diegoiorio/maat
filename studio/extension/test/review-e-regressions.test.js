'use strict';
require('./lang-it');
// Revisore E (0.19.4): controprove eseguibili di regressioni di funzionalità. Impianto di merge-proof.test.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const ATR = require('../lib/attribution');
const DD = require('../lib/deploy-detect');
const FX = require('../lib/fix');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function setup(t, config = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-review-e-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 't.js'), "console.log('3 passed');\n");
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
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
  const task = id => last(f).projects[0].tasks.find(x => x.id === id);
  const wait = async (ok, what, n = 600) => { for (let i = 0; i < n && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  return { root, repo, f, answers, refresh, status, task, wait, close };
}
async function start(E, tests = 'node t.js') {
  await S.saveSettings(E.repo, { testCommand: tests });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  await E.refresh();
}
async function newTask(E, title, stop) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go', ...(stop ? { stopAt: stop } : {}) } });
  const t = last(E.f).projects[0].tasks.find(x => x.title === title);
  E.status(t.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  fs.writeFileSync(path.join(t.worktree, title.toLowerCase().replace(/\W+/g, '-') + '.txt'), title + '\n');
  return t;
}
const said = (E, re) => E.f.terminals.flatMap(x => x.sent).filter(x => re.test(x));
const fixReq = E => said(E, /I test di questa task sono rossi/);

// Un runner TAP «alla mocha»: esce con il numero dei falliti (mocha: process.exitCode = min(failures, 255)).
const MOCHA_TAP = fails => `const f = ${JSON.stringify(fails)}; let i = 0; for (const n of ['x','y','z']) console.log('ok ' + (++i) + ' ' + n); for (const n of f) { console.log('not ok ' + (++i) + ' ' + n); console.log('  ---'); console.log('  error: rotto ' + n); console.log('  ...'); } console.log('# tests ' + i); console.log('# pass ' + (i - f.length)); console.log('# fail ' + f.length); process.exitCode = f.length;\n`;

// (MAAT-01) ogni rosso con il suo errore, come lo stampano i runner: lo stesso nome senza errore confrontabile è incerto
const AMB = "console.log('not ok 1 - ambiente'); console.log('  ---'); console.log('  error: ambiente'); console.log('  ...'); ";

// ---------- R1: uscita diversa a parità di rossi già presenti (runner che codifica il numero dei falliti) ----------

test('R1 (unità): runner che esce con il numero dei falliti; la task ne ripara uno di due già rossi → deve restare «preexisting»', () => {
  const out = fails => { let i = 0; const l = []; for (const n of ['x', 'y', 'z']) l.push(`ok ${++i} ${n}`); for (const n of fails) l.push(`not ok ${++i} ${n}`, '  ---', `  error: rotto ${n}`, '  ...'); l.push(`# pass ${i - fails.length}`, `# fail ${fails.length}`); return l.join('\n'); };
  const mk = fails => { const tail = out(fails); return { name: 'Test', ok: false, tail, ...S.summarizeTests(tail), code: fails.length, names: FX.failedTestNames(tail, Infinity), timedOut: false, truncated: false }; };
  const task = [mk(['vecchio-a'])], base = [mk(['vecchio-a', 'vecchio-b'])];
  const cl = ATR.classify(task, base);
  assert.strictEqual(cl.kind, 'preexisting', `la task migliora la suite (1 rosso invece di 2, lo stesso già presente): esito ${JSON.stringify(cl)}`);
});

test('R1 (e2e): runner TAP che esce con il numero dei falliti; la task ripara uno dei due test già rossi su main → unita da sola, nessun giro di correzione', { timeout: 180000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  fs.writeFileSync(path.join(E.repo, 't.js'), MOCHA_TAP(['vecchio-a', 'vecchio-b']));
  sh(E.repo, 'commit', '-q', '-am', 'due rossi su main');
  await start(E);
  const T = await newTask(E, 'Ripara uno', 'merge');
  fs.writeFileSync(path.join(T.worktree, 't.js'), MOCHA_TAP(['vecchio-a']));
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged' || fixReq(E).length > 0 || (E.task(T.id).testVerdict && E.task(T.id).testVerdict.kind !== 'preexisting'), 'un esito');
  await sleep(300); await E.refresh();
  const v = E.task(T.id).testVerdict;
  assert.strictEqual(fixReq(E).length, 0, `nessuna chiamata a Claude per rossi già presenti; inviato: ${fixReq(E)[0] || ''}; verdetto ${JSON.stringify(v)}`);
  await E.wait(() => E.task(T.id).st === 'merged', `unita da sola (verdetto ${JSON.stringify(v)})`, 200);
});

// ---------- R2: verdetti scritti dalla 0.19.3 (senza «runs») non valgono più dopo l'aggiornamento ----------

test('R2 (e2e): verdetto «preexisting» scritto dalla 0.19.3 (senza runs): dopo l\'aggiornamento, scegliendo «unisci» la task prosegue da sola', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: false });
  fs.writeFileSync(path.join(E.repo, 't.js'), AMB + "console.log('# pass 3'); console.log('# fail 1'); process.exitCode = 1;\n");
  sh(E.repo, 'commit', '-q', '-am', 'rosso su main');
  await start(E);
  const T = await newTask(E, 'Vecchia', 'done');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).testVerdict && E.task(T.id).testVerdict.kind === 'preexisting', 'confronto: rosso anche su main');
  // come l'avrebbe scritto la 0.19.3: stesso contenuto, senza l'elenco delle corse confrontate
  const vf = path.join(T.worktree, '.maat', 'studio', 'test-verdict.json');
  const v = JSON.parse(fs.readFileSync(vf, 'utf8')); delete v.runs; fs.writeFileSync(vf, JSON.stringify(v));
  await E.refresh();
  const after = E.task(T.id).testVerdict;
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'merge' });
  for (let i = 0; i < 60 && E.task(T.id).st !== 'merged'; i++) { await sleep(150); await E.refresh(); }
  assert.strictEqual(E.task(T.id).st, 'merged', `verdetto dopo l'aggiornamento: ${JSON.stringify(after)}; la task resta «${E.task(T.id).st}» e nessuno rifà il confronto da solo`);
});

// E9: dalla 0.19.3 con un'uscita lunga (corsa salvata tagliata a 6000 caratteri): il confronto rifatto è incerto, e con i
// test automatici i test si rifanno da soli; poi la task, davvero «già presente», si unisce.
test('R2c (e2e, E9): verdetto della 0.19.3 con la corsa salvata tagliata: i test si rifanno da soli e la task si unisce', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: false });
  fs.writeFileSync(path.join(E.repo, 't.js'), "for (let i = 0; i < 200; i++) console.log('log ' + 'x'.repeat(40) + ' ' + i); " + AMB + " console.log('# pass 3'); console.log('# fail 1'); process.exitCode = 1;\n");
  sh(E.repo, 'commit', '-q', '-am', 'rosso su main, uscita lunga');
  await start(E);
  const T = await newTask(E, 'Vecchia lunga', 'done');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).testVerdict && E.task(T.id).testVerdict.kind === 'preexisting', 'confronto: rosso anche su main');
  // come li avrebbe salvati la 0.19.3: verdetto senza runs, corse senza counts e con la coda di 6000 caratteri
  const vf = path.join(T.worktree, '.maat', 'studio', 'test-verdict.json');
  const v = JSON.parse(fs.readFileSync(vf, 'utf8')); delete v.runs; fs.writeFileSync(vf, JSON.stringify(v));
  const rf = path.join(await S.home(E.repo), 'tests', `${T.id}.json`);
  const runs = JSON.parse(fs.readFileSync(rf, 'utf8'));
  const n0 = runs.length;
  fs.writeFileSync(rf, JSON.stringify(runs.map(r => { const x = { ...r, tail: String(r.tail || '').padStart(6000, '.').slice(-6000) }; delete x.counts; delete x.truncated; return x; })));
  await E.refresh();
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'merge' });
  for (let i = 0; i < 150 && E.task(T.id).st !== 'merged'; i++) { await sleep(200); await E.refresh(); }
  assert.strictEqual(E.task(T.id).st, 'merged', `verdetto ${JSON.stringify(E.task(T.id).testVerdict)}`);
  assert.ok(JSON.parse(fs.readFileSync(rf, 'utf8')).length > n0, 'i test non sono stati rifatti');
});

// D8: il verdetto della 0.19.3 guardava solo i nomi. Con la task la suite si ferma dopo 5 test invece di 40: il confronto
// rifatto con le regole di adesso non la unisce, anche se il verdetto vecchio diceva «già presenti».
test('R2b (e2e, D8-1): verdetto «preexisting» della 0.19.3 su una suite peggiorata: il confronto si rifà e la task non si unisce', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: false });
  const prog = n => AMB + ` console.log('# pass ${n}'); console.log('# fail 1'); process.exitCode = 1;\n`;
  fs.writeFileSync(path.join(E.repo, 't.js'), prog(40));
  sh(E.repo, 'commit', '-q', '-am', 'rosso su main');
  await start(E);
  const T = await newTask(E, 'Vecchia peggiorata', 'done');
  fs.writeFileSync(path.join(T.worktree, 't.js'), prog(5));
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).testVerdict && E.task(T.id).testVerdict.kind === 'new', 'confronto di adesso: peggiorata');
  // come l'avrebbe scritto la 0.19.3 (solo i nomi): «già presenti», senza l'elenco delle corse confrontate
  const vf = path.join(T.worktree, '.maat', 'studio', 'test-verdict.json');
  const v = JSON.parse(fs.readFileSync(vf, 'utf8')); delete v.runs; delete v.worse; v.kind = 'preexisting'; v.fresh = []; fs.writeFileSync(vf, JSON.stringify(v));
  const rf = path.join(await S.home(E.repo), 'tests', `${T.id}.json`);
  const n0 = JSON.parse(fs.readFileSync(rf, 'utf8')).length;
  await E.refresh();
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'merge' });
  for (let i = 0; i < 40; i++) { await sleep(150); await E.refresh(); }
  assert.notStrictEqual(E.task(T.id).st, 'merged', 'unita da sola su un verdetto vecchio con la suite peggiorata');
  // E12: confronto rifatto «colpa della task»: i test si rifanno da soli, così la corsa nuova arriva ai giri di correzione
  for (let i = 0; i < 100 && JSON.parse(fs.readFileSync(rf, 'utf8')).length <= n0; i++) await sleep(150);
  assert.ok(JSON.parse(fs.readFileSync(rf, 'utf8')).length > n0, 'i test non sono stati rifatti: la task resta ferma in silenzio');
});

// ---------- R3: «worse» per un refactoring che toglie test obsoleti su una base già rossa ----------

// Decisione (rilievo R3 del revisore E, valutato e tenuto): dai soli numeri «2 passati in meno» non si distingue un
// refactoring che toglie due test da una suite che si ferma prima. Non è un rosso «dimostrabilmente equivalente»: la
// task non prosegue da sola, va ai giri di correzione e, se Claude non cambia niente, si ferma col motivo detto.
// Decisione rivista nel secondo ciclo (E2-F1): un calo piccolo può essere la task che toglie o salta test, quindi né
// «già presente» né «colpa della task»; un crollo (metà o meno) è la suite che si ferma prima.
test('R3 (unità, decisione): meno test passati su una base già rossa: calo piccolo incerto col motivo, crollo nuovo', () => {
  const row = passed => ({ name: 'Test', ok: false, tail: '', names: ['ambiente'], sigs: { ambiente: { v: FX.SIG_VERSION, h: 'a1b2c3d4e5f60718', l: 'a1b2c3d4e5f60718', s: 'ambiente' } }, sigsFull: true, failed: 1, passed, code: 1, timedOut: false, truncated: false });
  const base = [row(40)];
  let cl = ATR.classify([row(38)], base);
  assert.strictEqual(cl.kind, 'uncertain', `esito ${JSON.stringify(cl)}`);
  assert.match(cl.why.join(' '), /38 test passati invece di 40/);
  assert.strictEqual(cl.fresh.length, 0, 'nessun test dato come rotto dalla task');
  cl = ATR.classify([row(15)], base);
  assert.strictEqual(cl.kind, 'new', `esito ${JSON.stringify(cl)}`);
  assert.strictEqual(cl.worse, true);
  assert.match(cl.fresh.join(' '), /15 passati invece di 40/);
  assert.strictEqual(ATR.classify([row(45)], base).kind, 'preexisting', 'più test che passano: già presenti');
});

// ---------- R4: conferma modale al salvataggio per comandi DEV ordinari ----------

test('R4 (unità): comandi DEV ordinari non devono chiedere la conferma «sembra produzione»', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-review-e-dd-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { 'deploy:dev': 'ng build --prod && firebase deploy -P dev' } }));
  const cases = {
    'npm run build:prod && rsync -az dist/ deploy@test.example.com:/srv/app': DD.devRisk(dir, 'npm run build:prod && rsync -az dist/ deploy@test.example.com:/srv/app'),
    'npm ci --production && pm2 reload api': DD.devRisk(dir, 'npm ci --production && pm2 reload api'),
    'npm run deploy:dev (ng build --prod && firebase deploy -P dev)': DD.devRisk(dir, 'npm run deploy:dev'),
  };
  const modal = Object.entries(cases).filter(([, r]) => r === 'prod').map(([c]) => c);
  assert.deepStrictEqual(modal, [], `conferma modale chiesta per: ${modal.join(' | ')}`);
});
