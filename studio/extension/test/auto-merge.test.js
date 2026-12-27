'use strict';
require('./lang-it');
// Avanzamento in autonomia (l'utente: «deve correggere automaticamente da solo i test non funzionati e portare avanti la
// task in assoluta autonomia… per me automaticamente mergia e manda su dev»): una task fatta con i test a posto si
// unisce da sola nel suo ramo di partenza e poi parte DEV, salvo che la task si fermi prima («Quando è fatta»). I test
// rossi sono «non della task» solo se il confronto con il ramo di unione lo prova (gli stessi test, e non peggio): si
// prosegue, con la nota; che Claude non cambi il codice non lo prova (stop motivato). Ogni ostacolo è un avviso con il
// pulsante per farlo a mano, mai una finestra che blocca; la produzione non parte mai da sola.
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

test('fatta e verde: si unisce da sola nel ramo di partenza e DEV parte da solo; la produzione no', { timeout: 120000 }, async t => {
  const E = setup(t);
  await start(E);
  const A = await newTask(E, 'Coupon');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'unita da sola');
  assert.match(sh(E.repo, 'log', '-1', '--format=%s'), /Coupon|maat/i);
  assert.ok(fs.existsSync(path.join(E.repo, 'coupon.txt')), 'il codice della task è in main');
  await E.wait(() => E.pubs().length === 1, 'DEV partito da solo');
  assert.deepStrictEqual(E.pubs(), ['dev'], 'solo DEV, mai la produzione');
  assert.ok(E.f.posted.some(m => m.type === 'toast' && /«Coupon» unita da sola in main/.test(m.text)));
  assert.ok(!E.f.shown.some(s => /Unire «Coupon»/.test(String(s))), 'nessuna conferma da dare');
  const ev = (await S.readEvents(E.repo)).filter(e => e.type === 'automerge');
  assert.strictEqual(ev.length, 1); assert.match(ev[0].text, /Unita da sola in main/);
});

test('«Quando è fatta»: prima dell\'unione si ferma; «unisci» unisce senza DEV; impostazione spenta: niente', { timeout: 120000 }, async t => {
  const E = setup(t);
  await start(E);
  const A = await newTask(E, 'Ferma', 'done');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).testState === 'fresh', 'test eseguiti');
  await sleep(400); await E.refresh();
  assert.strictEqual(E.task(A.id).st, 'done', 'ferma prima dell\'unione');
  // cambiata in «unisci»: prosegue subito, ma DEV no
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: A.id, arg: 'merge' });
  await E.wait(() => E.task(A.id).st === 'merged', 'unita dopo la scelta');
  await sleep(400);
  assert.deepStrictEqual(E.pubs(), [], '«unisci»: DEV non parte');
  // impostazione spenta: resta fatta
  E.f.vscode._config.autoMerge = false;
  const B = await newTask(E, 'Spenta');
  E.status(B.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(B.id).testState === 'fresh', 'test eseguiti');
  await sleep(400); await E.refresh();
  assert.strictEqual(E.task(B.id).st, 'done');
});

test('senza comando dei test: fatta ⇒ unita da sola; ostacolo ⇒ avviso con «Unisci…», mai una finestra', { timeout: 120000 }, async t => {
  const E = setup(t);
  await start(E, { tests: null, dev: false });
  const A = await newTask(E, 'Senza test');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'unita senza test');
  // area di stage sporca nella cartella principale: non unisce, lo dice con il pulsante per farlo a mano
  const B = await newTask(E, 'Ostacolo');
  fs.writeFileSync(path.join(E.repo, 'mio.txt'), 'x\n'); sh(E.repo, 'add', 'mio.txt');
  E.status(B.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.f.shown.some(s => /«Ostacolo» non unita da sola: .*area di stage/.test(String(s))), 'avviso con il motivo');
  assert.strictEqual(E.task(B.id).st, 'done');
  assert.ok(E.f.buttons.some(b => /Ostacolo/.test(b.msg) && b.items.includes('Unisci…')), 'il pulsante per unire a mano');
});

test('test rossi anche sul ramo di unione (stessi test, stesse suite): nessun giro, nessun avviso, si unisce con la nota', { timeout: 180000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  // (MAAT-01) con il suo errore, uguale con e senza la task
  fs.writeFileSync(path.join(E.repo, 't.js'), "console.log('\\u2716 ambiente'); console.log('  Error: servizio non raggiungibile'); process.exit(1);\n");
  sh(E.repo, 'commit', '-q', '-am', 'rossi');
  await start(E, { dev: false });
  const A = await newTask(E, 'Ambiente');
  const said = () => E.f.terminals.flatMap(x => x.sent).filter(x => /I test di questa task sono rossi/.test(x));
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'unita: lo stesso test fallisce anche su main senza la task');
  assert.strictEqual(said().length, 0, 'nessun giro di correzione: il guasto non è suo');
  assert.ok(!E.f.shown.some(s => /guarda tu|^Test rossi per «Ambiente»/.test(String(s))), 'nessun avviso da guardare');
  const ev = (await S.readEvents(E.repo)).filter(e => e.type === 'automerge');
  assert.match(ev[0].text, /test rossi, già presenti in main/);
});

test('Claude non cambia il codice ma il test passa su main: nessuna unione, stop motivato (non «non per la task»)', { timeout: 180000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  await start(E);
  const A = await newTask(E, 'Sua');
  fs.writeFileSync(path.join(A.worktree, 't.js'), "console.log('\\u2716 caso'); process.exit(1);\n");
  const said = () => E.f.terminals.flatMap(x => x.sent).filter(x => /I test di questa task sono rossi/.test(x));
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => said().length === 1, 'giro 1 a Claude');
  assert.match(said()[0], /passano: il guasto nasce dalle sue modifiche/, 'Claude sa che su main passano');
  // Claude non cambia niente e chiude: stop motivato, la task non si unisce e DEV non parte
  E.status(A.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.f.shown.some(s => /«Sua»: Claude non ha cambiato il codice, ma questi test falliscono solo con la task/.test(String(s))), 'avviso con il motivo');
  await sleep(500); await E.refresh();
  assert.strictEqual(E.task(A.id).st, 'done', 'non unita');
  assert.deepStrictEqual(E.pubs(), [], 'DEV non parte');
  assert.ok(!E.task(A.id).testVerdict || E.task(A.id).testVerdict.kind === 'new');
});

test('task nativa: verdi dopo il giro di correzione ⇒ segnata fatta e unita da sola', { timeout: 180000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  await start(E, { dev: false });
  const A = await newTask(E, 'Nativa');
  fs.writeFileSync(path.join(A.worktree, 't.js'), "console.log('\\u2716 caso'); process.exit(1);\n"); // rossi solo nella task
  const native = s => fs.writeFileSync(path.join(A.worktree, '.maat', 'status.json'), JSON.stringify({ step: s === 'done' ? 'done' : 'code', state: s, native: true }));
  const said = () => E.f.terminals.flatMap(x => x.sent).filter(x => /I test di questa task sono rossi/.test(x));
  native('done'); await E.refresh();
  await E.wait(() => said().length === 1, 'giro 1');
  // Claude corregge (verde) e chiude il turno
  fs.writeFileSync(path.join(A.worktree, 't.js'), "console.log('3 passed');\n");
  native('running'); await E.refresh();
  native('waiting'); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'segnata fatta e unita');
});

test('dopo un riavvio di VS Code: riprende da sola la sessione che era aperta (e continua); quella chiusa da te no', { timeout: 120000 }, async t => {
  process.env.MAAT_STUDIO_RESUME_DELAY_MS = '50';
  t.after(() => { delete process.env.MAAT_STUDIO_RESUME_DELAY_MS; });
  const E = setup(t);
  await start(E, { dev: false });
  const A = await newTask(E, 'Ripresa');
  const B = await newTask(E, 'Chiusa');
  for (const x of [A, B]) E.status(x.worktree, { step: 'code', state: 'running' });
  await E.refresh();
  const sid = E.task(A.id).sessionId;
  assert.ok(sid, 'la sessione della task è nota');
  // «Chiusa»: il suo terminale lo chiudi tu prima del riavvio (come «Ferma», /exit o il cestino)
  const tb = E.f.terminals.find(x => x.creationOptions.env && x.creationOptions.env.MAAT_STUDIO_TASK === B.id);
  tb.dispose(); await E.refresh();
  // «Reload Window»: l'estensione si chiude (deactivate) con il terminale di «Ripresa» ancora aperto, poi riparte
  E.close();
  const R = setup(t, { autoResume: true }, E);
  await R.f.vscode._cmds['maatStudio.open']();
  await R.f.send({ type: 'ready' });
  await R.wait(() => R.f.terminals.length >= 1, 'una sessione ripresa');
  await sleep(300);
  assert.strictEqual(R.f.terminals.length, 1, 'solo quella aperta, non quella chiusa da te');
  const args = R.f.terminals[0].creationOptions.shellArgs;
  assert.deepStrictEqual(args.slice(2, 4), ['--resume', sid]);
  assert.match(args[4] || '', /continua da dove eri rimasto/, 'stava lavorando: continua');
  assert.ok(R.f.posted.some(m => m.type === 'toast' && /«Ripresa»: sessione ripresa da sola dopo il riavvio/.test(m.text)));
  assert.ok(!R.f.shown.length, 'nessuna finestra all\'avvio: ' + R.f.shown.join(' | '));
  // il segno vale una volta: un altro riavvio senza sessione aperta non riapre niente
  for (const x of R.f.terminals) x.dispose();
  R.close();
  const Q = setup(t, { autoResume: true }, E);
  await Q.f.vscode._cmds['maatStudio.open']();
  await Q.f.send({ type: 'ready' });
  await sleep(500);
  assert.strictEqual(Q.f.terminals.length, 0);
});
