'use strict';
require('./lang-it');
// MAAT-04: «Salta i test» su una task fatta con i test rossi. Con l'avanzamento automatico acceso la task arriva da
// sola al punto scelto («Quando è fatta»), una volta; il salto resta scritto e non passa mai per una corsa riuscita;
// gli altri controlli di git restano. Git vero in cartelle temporanee, Claude e DEV finti (DEV scrive in un file).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode, waitWatch, panelState } = require('./helpers');
const S = require('../lib/studio');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function setup(t, config = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-skip-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 't.js'), "console.log('3 passed');\n");
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  Object.assign(f.vscode._config, { autoTests: true, autoMerge: true, autoFixTests: false }, config);
  const modals = [];
  const warn = f.vscode.window.showWarningMessage;
  f.vscode.window.showWarningMessage = (msg, o, ...rest) => { if (o && typeof o === 'object' && o.modal) modals.push(msg); return warn(msg, o, ...rest); };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  t.after(() => { try { ext.deactivate(); } catch { /* finto */ } for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; for (const x of f.terminals) try { x.dispose(); } catch { /* chiuso */ } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const status = (wt, s) => fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify(s));
  const log = path.join(root, 'pubblicati.txt');
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + '\\n')" "${log.replace(/\\/g, '/')}"`;
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const task = id => last(f).projects[0].tasks.find(x => x.id === id);
  const wait = async (ok, what) => {
    const stop = waitWatch(what, () => ({ ...panelState(f), pubs: pubs().length }));
    try { for (let i = 0; i < 600 && !ok(); i++) { await sleep(50); await refresh(); } } finally { stop(); }
    assert.ok(ok(), what);
  };
  return { root, repo, f, answers, modals, refresh, status, cmd, pubs, task, wait };
}
async function start(E) {
  await S.saveSettings(E.repo, { testCommand: 'node t.js' });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: E.cmd, url: '' } });
  await E.refresh();
}
// una task fatta con i test rossi solo per lei, ferma (nessuna unione) finché non si saltano i test
async function redDone(E, title, stop) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go', ...(stop ? { stopAt: stop } : {}) } });
  const t = last(E.f).projects[0].tasks.find(x => x.title === title);
  E.status(t.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  fs.writeFileSync(path.join(t.worktree, title.toLowerCase() + '.txt'), title + '\n');
  fs.writeFileSync(path.join(t.worktree, 't.js'), "console.log('\\u2716 caso'); process.exit(1);\n");
  E.status(t.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(t.id).testState === 'fresh' && E.task(t.id).lastTest && !E.task(t.id).lastTest.ok, 'test rossi');
  await sleep(300); await E.refresh();
  assert.strictEqual(E.task(t.id).st, 'done', 'rossa: ferma');
  return t;
}
const skip = (E, t) => E.f.send({ type: 'action', action: 'skipTests', project: E.repo, id: t.id });

test('MAAT-04 «Salta i test» con avanzamento automatico fino a DEV: unita e DEV una volta sola; il salto è scritto, mai una corsa riuscita', { timeout: 180000 }, async t => {
  const E = setup(t);
  await start(E);
  const A = await redDone(E, 'Rossa');
  assert.deepStrictEqual(E.pubs(), []);
  await skip(E, A);
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola dopo il salto');
  await E.wait(() => E.pubs().length === 1, 'DEV partito da solo');
  assert.ok(fs.existsSync(path.join(E.repo, 'rossa.txt')), 'il codice è in main');
  // nessun doppione: altri giri di aggiornamento non uniscono né pubblicano di nuovo
  for (let i = 0; i < 8; i++) { await sleep(150); await E.refresh(); }
  assert.deepStrictEqual(E.pubs(), ['dev'], 'DEV una volta, mai la produzione');
  const ev = await S.readEvents(E.repo);
  assert.strictEqual(ev.filter(e => e.type === 'automerge').length, 1, 'un\'unione');
  assert.ok(ev.some(e => e.type === 'tests' && /Test finali saltati per scelta/.test(e.text)), 'il salto è nel registro');
  // mai una corsa riuscita: l'ultima resta rossa, nessun «verde» detto
  const tk = E.task(A.id);
  assert.ok(!tk.lastTest || !tk.lastTest.ok, 'nessuna corsa verde inventata');
  assert.ok(!ev.some(e => e.type === 'tests' && e.task === A.id && /verde|passati|passed/i.test(e.text || '')), 'nessun esito verde nel registro: ' + ev.filter(e => e.task === A.id).map(e => e.text).join(' | '));
  assert.ok(!E.f.posted.some(m => m.type === 'toast' && /test verdi/i.test(m.text || '')));
  assert.deepStrictEqual(E.modals, [], 'nessuna finestra');
});

test('MAAT-04 «Salta i test» con «Quando è fatta» = fermati prima dell\'unione: resta ferma; con «unisci»: unita, DEV no', { timeout: 180000 }, async t => {
  const E = setup(t);
  await start(E);
  const A = await redDone(E, 'Ferma', 'done');
  await skip(E, A);
  for (let i = 0; i < 8; i++) { await sleep(150); await E.refresh(); }
  assert.strictEqual(E.task(A.id).st, 'done', 'ferma prima dell\'unione');
  assert.ok(E.task(A.id).testSkip, 'il salto è registrato');
  const B = await redDone(E, 'Unisci', 'merge');
  await skip(E, B);
  await E.wait(() => E.task(B.id).st === 'merged', 'unita');
  for (let i = 0; i < 6; i++) { await sleep(150); await E.refresh(); }
  assert.deepStrictEqual(E.pubs(), [], '«unisci»: DEV non parte');
  assert.strictEqual(E.task(A.id).st, 'done', 'A sempre ferma');
});

test('MAAT-04 «Salta i test» con l\'unione automatica spenta: nessuna unione; i controlli di git restano', { timeout: 180000 }, async t => {
  const E = setup(t, { autoMerge: false });
  await start(E);
  const A = await redDone(E, 'Spenta');
  await skip(E, A);
  for (let i = 0; i < 8; i++) { await sleep(150); await E.refresh(); }
  assert.strictEqual(E.task(A.id).st, 'done', 'impostazione spenta: resta tua');
  assert.deepStrictEqual(E.pubs(), []);
  // riaccesa, ma con l'area di stage della cartella principale sporca: il controllo di git ferma l'unione, con il motivo
  fs.writeFileSync(path.join(E.repo, 'mio.txt'), 'x\n'); sh(E.repo, 'add', 'mio.txt');
  E.f.vscode._config.autoMerge = true;
  const B = await redDone(E, 'Sporca');
  await skip(E, B);
  await E.wait(() => E.f.shown.some(s => /«Sporca» non unita da sola: .*area di stage/.test(String(s))), 'fermata dal controllo di git');
  assert.strictEqual(E.task(B.id).st, 'done');
  assert.deepStrictEqual(E.pubs(), []);
  assert.deepStrictEqual(E.modals, [], 'un avviso, non una finestra');
});
