'use strict';
require('./lang-it');
// MAAT-10 (0.19.4): l'unione automatica e le tue scelte fatte mentre la prova d'integrazione gira (può durare minuti).
// Prima: le condizioni (punto di arrivo, unione automatica accesa, test saltati, stato della task) si guardavano solo
// all'inizio; un «fermati a: fatta» scelto durante la prova non fermava l'unione. Ora si rileggono dalla fonte vera
// (registro sul disco, configurazione, file della task) sotto i lucchetti, subito prima di unire, e il deploy su DEV
// rilegge il punto di arrivo e il comando di adesso. Git vero in cartelle temporanee; la prova d'integrazione è il
// comando dei test vero, trattenuto da un «cancello» finché il test non lo apre; DEV finto che scrive in un file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const M = require('../lib/model');
const CP = require('../lib/checkpoints');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// il comando dei test: nella cartella della prova d'integrazione (maat-studio-insieme-…) aspetta che il test apra il
// cancello (file .go), segnando quando parte e quando finisce; altrove (i test della task) passa subito
const RUNNER = [
  "const fs = require('fs'), g = process.env.MAAT_T_GATE;",
  "if (g && process.cwd().includes('maat-studio-insieme')) {",
  "  fs.writeFileSync(g + '.started', String(Date.now()));",
  "  const t0 = Date.now(), z = new Int32Array(new SharedArrayBuffer(4));",
  "  while (!fs.existsSync(g + '.go') && Date.now() - t0 < 90000) Atomics.wait(z, 0, 0, 40);",
  "  fs.writeFileSync(g + '.ended', String(Date.now()));",
  "}",
  "console.log('3 passed');",
  '',
].join('\n');

function setup(t, config = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bb-automerge-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 't.js'), RUNNER);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const gate = path.join(root, 'cancello');
  process.env.MAAT_T_GATE = gate;
  t.after(() => { delete process.env.MAAT_T_GATE; try { fs.writeFileSync(gate + '.go', '1'); } catch { /* finito */ } });
  const answers = [];
  const f = fakeVscode(repo, answers);
  Object.assign(f.vscode._config, { autoTests: true, autoMerge: true }, config);
  // i cambi di configurazione arrivano come in VS Code (onDidChangeConfiguration)
  const cfg = [];
  f.vscode.workspace.onDidChangeConfiguration = fn => { cfg.push(fn); return { dispose() {} }; };
  const setConfig = (k, v) => { f.vscode._config[k] = v; for (const fn of cfg) fn({ affectsConfiguration: x => x === `maatStudio.${k}` }); };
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
  const wait = async (ok, what, n = 600) => { for (let i = 0; i < n && !(await ok()); i++) { await sleep(50); await refresh(); } assert.ok(await ok(), what); };
  // senza aggiornare il pannello (come se il cambio venisse da un'altra finestra e questa non l'avesse ancora visto)
  const waitQuiet = async (ok, what, n = 1200) => { for (let i = 0; i < n && !(await ok()); i++) await sleep(50); assert.ok(await ok(), what); };
  const events = async type => (await S.readEvents(repo)).filter(e => e.type === type);
  const action = (action, id, arg) => f.send({ type: 'action', action, project: repo, id, ...(arg !== undefined ? { arg } : {}) });
  const started = () => fs.existsSync(gate + '.started'), ended = () => fs.existsSync(gate + '.ended');
  const open = () => fs.writeFileSync(gate + '.go', '1');
  const warned = () => f.shown.filter(s => /non unita da sola|ERRORE/.test(String(s)));
  return { root, repo, f, answers, refresh, status, cmd, pubs, task, wait, waitQuiet, events, action, started, ended, open, warned, setConfig };
}
async function start(E) {
  await S.saveSettings(E.repo, { testCommand: 'node t.js' });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: E.cmd, url: '' } });
  await E.refresh();
}
// una task fatta su un main che nel frattempo è andato avanti: l'unione automatica fa la prova d'integrazione (trattenuta)
async function doneAhead(E, title, stop) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go', ...(stop ? { stopAt: stop } : {}) } });
  const t = last(E.f).projects[0].tasks.find(x => x.title === title);
  E.status(t.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  fs.writeFileSync(path.join(t.worktree, title.toLowerCase().replace(/\W+/g, '-') + '.txt'), title + '\n');
  fs.writeFileSync(path.join(E.repo, 'altro-' + title.toLowerCase().replace(/\W+/g, '-') + '.txt'), 'main avanti\n');
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'main va avanti');
  const head = sh(E.repo, 'rev-parse', 'main');
  E.status(t.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.started(), 'la prova d\'integrazione è partita (e aspetta)');
  return { t, head };
}
const mergesOf = (E, t) => sh(E.repo, 'log', '--format=%H', `--grep=Maat-Task: ${t.id}`, 'main').split('\n').filter(Boolean).length;

test('MAAT-10 «fermati a: fatta» scelto durante la prova: la prova finisce verde ma la task NON si unisce; nessun avviso; poi «fino a DEV» la unisce (nessun blocco)', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const { t: T, head } = await doneAhead(E, 'Stop durante');
  await E.action('setStop', T.id, 'done');
  E.open();
  await E.wait(async () => (await E.events('autostop')).length === 1, 'decisione registrata');
  assert.ok(E.ended(), 'la prova è finita');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main non si tocca');
  assert.notStrictEqual(E.task(T.id).st, 'merged');
  assert.match((await E.events('autostop'))[0].text, /punto di arrivo adesso è «fatta»/);
  assert.deepStrictEqual(E.warned(), [], 'una tua scelta: nessun avviso d\'errore');
  assert.deepStrictEqual(E.pubs(), [], 'DEV non parte');
  // l'utente rimette l'avanzamento: si unisce e DEV parte, da soli
  await E.action('setStop', T.id, 'dev');
  await E.wait(() => E.task(T.id).st === 'merged', 'unita dopo aver rimesso l\'avanzamento');
  await E.wait(() => E.pubs().length === 1, 'DEV partito');
  assert.strictEqual(mergesOf(E, T), 1, 'una sola unione');
  await sleep(400); await E.refresh();
  assert.deepStrictEqual(E.pubs(), ['dev'], 'una sola pubblicazione');
});

test('MAAT-10 unione automatica spenta durante la prova: niente unione; riaccesa, riparte da sola', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const { t: T, head } = await doneAhead(E, 'Spenta durante');
  E.setConfig('autoMerge', false);
  E.open();
  await E.wait(async () => (await E.events('autostop')).length === 1, 'decisione registrata');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main non si tocca');
  assert.match((await E.events('autostop'))[0].text, /spenta/);
  assert.deepStrictEqual(E.warned(), []);
  E.setConfig('autoMerge', true);
  await E.wait(() => E.task(T.id).st === 'merged', 'riaccesa: unita da sola');
  await E.wait(() => E.pubs().length === 1, 'DEV partito');
});

test('MAAT-10 task tornata al lavoro durante la prova (stato riscritto, o un turno dell\'agente che parte): niente unione', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const { t: T, head } = await doneAhead(E, 'Ripresa durante');
  E.status(T.worktree, { step: 'code', state: 'running', note: 'Al lavoro sul tuo messaggio' });
  E.open();
  await E.wait(async () => (await E.events('autostop')).length === 1, 'decisione registrata');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main non si tocca');
  assert.match((await E.events('autostop'))[0].text, /tornata al lavoro/);
  assert.deepStrictEqual(E.pubs(), []);
  // un turno che parte da un'altra finestra (il segno dell'agente con turn): stato ancora «fatta», ma niente unione
  const F = setup(t);
  await start(F);
  const { t: U, head: h2 } = await doneAhead(F, 'Turno durante');
  await CP.markAgent(U.worktree, U.id, true, { turn: true });
  t.after(() => CP.markAgent(U.worktree, U.id, false));
  F.open();
  await F.wait(async () => (await F.events('autostop')).length === 1, 'decisione registrata');
  assert.strictEqual(sh(F.repo, 'rev-parse', 'main'), h2, 'main non si tocca');
  assert.match((await F.events('autostop'))[0].text, /agente della task è al lavoro/);
});

test('MAAT-10 test saltati tolti durante la prova («Fai i test» di nuovo): l\'unione senza test non vale più', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: 'Salto', mode: 'change', start: 'go' } });
  const T = last(E.f).projects[0].tasks.find(x => x.title === 'Salto');
  E.status(T.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  fs.writeFileSync(path.join(T.worktree, 'salto.txt'), 'x\n');
  // con i test saltati non c'è prova d'integrazione: la si trattiene così, sotto i lucchetti, al primo controllo
  const A = require('../lib/actions');
  const orig = A.mergeTask; let held = null;
  A.mergeTask = async (...a) => { await new Promise(r => { held = r; }); return orig(...a); };
  t.after(() => { A.mergeTask = orig; });
  const head = sh(E.repo, 'rev-parse', 'main');
  await E.action('skipTests', T.id);
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => !!held, 'unione in corso');
  fs.unlinkSync(path.join(T.worktree, '.maat', 'studio', 'skip-tests.json')); // tolto (da un'altra finestra)
  held();
  await E.wait(async () => (await E.events('autostop')).length === 1, 'decisione registrata');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main non si tocca');
  assert.match((await E.events('autostop'))[0].text, /non sono più saltati/);
});

test('MAAT-10 un cambio che consente di più prosegue da solo: «fermati all\'unione» → «fino a DEV» durante la prova ⇒ unita E pubblicata su DEV', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const { t: T } = await doneAhead(E, 'Di più', 'merge');
  await E.action('setStop', T.id, 'dev'); // l'unione è già in corso: nessuna seconda
  E.open();
  await E.wait(() => E.task(T.id).st === 'merged', 'unita');
  await E.wait(() => E.pubs().length === 1, 'DEV partito con il punto di arrivo di adesso');
  await sleep(400); await E.refresh();
  assert.strictEqual(mergesOf(E, T), 1, 'nessuna unione doppia');
  assert.deepStrictEqual(E.pubs(), ['dev'], 'nessuna pubblicazione doppia');
});

test('MAAT-10 «fino a DEV» → «fermati all\'unione» durante la prova: unita, ma DEV non parte', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const { t: T } = await doneAhead(E, 'Di meno');
  await E.action('setStop', T.id, 'merge');
  E.open();
  await E.wait(() => E.task(T.id).st === 'merged', 'unita (fermarsi all\'unione la consente)');
  await sleep(1500); await E.refresh();
  assert.deepStrictEqual(E.pubs(), [], 'DEV non parte: il punto di arrivo di adesso è l\'unione');
});

test('MAAT-10 più finestre: il punto di arrivo cambiato sul disco da un\'altra finestra (questo pannello non l\'ha visto) ferma l\'unione', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const { t: T, head } = await doneAhead(E, 'Altra finestra');
  const reg = await M.loadRegistry(E.repo);
  reg.tasks.find(x => x.id === T.id).stopAt = 'done';
  await M.saveRegistry(E.repo, reg);
  assert.strictEqual(E.task(T.id).stopAt || 'dev', 'dev', 'il pannello di questa finestra ha ancora il valore di prima');
  E.open();
  await E.waitQuiet(async () => (await E.events('autostop')).length === 1 || mergesOf(E, T) > 0, 'decisione presa');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main non si tocca: decide il registro sul disco');
  assert.deepStrictEqual(E.pubs(), []);
});

test('MAAT-10 avanzamento normale invariato: nessun cambio durante la prova ⇒ unita e DEV, una volta, senza domande', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const { t: T } = await doneAhead(E, 'Normale');
  E.open();
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola');
  await E.wait(() => E.pubs().length === 1, 'DEV partito');
  await sleep(400); await E.refresh();
  assert.strictEqual(mergesOf(E, T), 1);
  assert.deepStrictEqual(E.pubs(), ['dev']);
  assert.deepStrictEqual(await E.events('autostop'), []);
  assert.deepStrictEqual(E.warned(), []);
});

// Revisione D, ciclo 1: in modalità Maat un messaggio scritto nel terminale di una task «fatta» non riscrive lo stato
// (resta «fatta» fino a fine turno); l'aggancio del messaggio scrive però prompt.json. Prima l'unione automatica non se ne
// accorgeva e univa la cartella mentre l'agente la stava cambiando.
test('BD-2: un messaggio scritto nel terminale durante la prova (prompt.json più recente dello stato): niente unione', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const { t: T, head } = await doneAhead(E, 'Messaggio durante');
  await CP.markAgent(T.worktree, T.id, true);
  t.after(() => CP.markAgent(T.worktree, T.id, false));
  await sleep(60);
  fs.writeFileSync(path.join(T.worktree, '.maat', 'studio', 'prompt.json'), JSON.stringify({ prompt: 'aggiungi anche il totale' }));
  E.open();
  await E.wait(async () => (await E.events('autostop')).length === 1 || mergesOf(E, T) > 0, 'decisione presa');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main non si tocca');
  assert.match((await E.events('autostop'))[0].text, /agente della task è al lavoro/);
  assert.deepStrictEqual(E.pubs(), []);
});

// Revisione E, ciclo 1: un rifiuto al primo controllo (l'agente al lavoro, la task in avvio, il registro illeggibile) è
// spesso temporaneo. Prima il giro successivo lo segnava come definitivo e la task non si univa più, mentre il pannello
// diceva «si unirà da sola fra poco».
test('BE-2: rifiutata al primo controllo perché l\'agente lavora; finito il turno, si unisce da sola', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: 'Rifiuto breve', mode: 'change', start: 'go' } });
  const T = last(E.f).projects[0].tasks.find(x => x.title === 'Rifiuto breve');
  E.status(T.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  fs.writeFileSync(path.join(T.worktree, 'rifiuto.txt'), 'rifiuto\n');
  E.status(T.worktree, { step: 'done', state: 'done' });
  await CP.markAgent(T.worktree, T.id, true);
  t.after(() => CP.markAgent(T.worktree, T.id, false));
  await sleep(60);
  const pf = path.join(T.worktree, '.maat', 'studio', 'prompt.json');
  fs.writeFileSync(pf, JSON.stringify({ prompt: 'un\'ultima cosa' }));
  // diversi giri con l'agente al lavoro: niente unione (e i test, verdi, nel frattempo finiscono)
  for (let i = 0; i < 60; i++) { await sleep(50); await E.refresh(); }
  assert.strictEqual(mergesOf(E, T), 0, 'unita mentre l\'agente lavorava');
  // fine del turno: lo stato si riscrive dopo il messaggio (come a fine turno)
  await sleep(60);
  E.status(T.worktree, { step: 'done', state: 'done', updated: new Date().toISOString() });
  await E.wait(() => mergesOf(E, T) === 1, 'unita da sola dopo il turno', 300);
});
