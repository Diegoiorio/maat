'use strict';
require('./lang-it');
// Sicurezza dell'avanzamento in autonomia (0.19.3, STUDIO-01..05), con git vero e comandi di test veri; Claude è
// simulato (i terminali finti ricevono le richieste). Copia dell'impianto di auto-merge.test.js.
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

test('due task verdi da sole ma incompatibili insieme: la seconda non entra in main, l\'incompatibilità va a Claude, DEV non pubblica', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: true });
  base(E);
  await start(E);
  const A = await newTask(E, 'Due');
  const B = await newTask(E, 'Uno');
  // A: v vale 2 (e il suo controllo lo sa). B: un controllo nuovo che vuole v = 1. Nessun conflitto di testo.
  fs.writeFileSync(path.join(A.worktree, 'v.js'), 'module.exports = () => 2;\n');
  fs.writeFileSync(path.join(A.worktree, 'checks', 'base.js'), "if (require('../v.js')() !== 2) throw new Error('v');\n");
  fs.writeFileSync(path.join(B.worktree, 'checks', 'b.js'), "if (require('../v.js')() !== 1) throw new Error('b');\n");
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'A verde, unita');
  await E.wait(() => E.pubs().length === 1, 'DEV per A');
  const headA = sh(E.repo, 'rev-parse', 'main');
  E.status(B.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => said(E, /Unendo questa task a main così com'è adesso i test falliscono/).length === 1, 'l\'incompatibilità va a Claude nella task');
  assert.match(said(E, /Unendo questa task/)[0], /b\.js/, 'con il test che fallisce solo unendo');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), headA, 'main non si tocca');
  assert.ok(!fs.existsSync(path.join(E.repo, 'checks', 'b.js')));
  assert.strictEqual(E.pubs().length, 1, 'DEV non pubblica il codice incompatibile');
  // i test di B da soli erano verdi: la prova che lo dice è d'integrazione, non della task
  assert.ok(E.task(B.id).lastTest && E.task(B.id).lastTest.ok, 'B da sola è verde');
});

test('ramo andato avanti, task compatibile: prova d\'integrazione verde, poi unione e DEV sul commit provato', { timeout: 240000 }, async t => {
  const E = setup(t);
  base(E);
  await start(E);
  const A = await newTask(E, 'Prima');
  const B = await newTask(E, 'Seconda');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'A unita');
  E.status(B.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(B.id).st === 'merged', 'B unita dopo la prova d\'integrazione');
  await E.wait(() => E.pubs().length === 2, 'DEV anche per B');
  const ev = (await S.readEvents(E.repo)).filter(e => e.type === 'automerge').map(e => e.text);
  assert.ok(ev.some(x => /Seconda|provata insieme a main/.test(x) && /provata insieme a main/.test(x)), 'B: provata insieme a main');
  assert.ok(ev.some(x => !/provata insieme/.test(x)), 'A: ramo fermo, nessuna prova in più');
});

// Revisione A: il codice confrontato sotto i lucchetti è quello letto PRIMA della prova. Se durante la prova la task
// cambia e i test rifatti tornano verdi sul codice nuovo, la prova si rifà su quel codice prima di unire.
test('task cambiata durante la prova d\'integrazione (e test rifatti verdi): si riprova sul codice nuovo, mai unito senza prova', { timeout: 240000 }, async t => {
  process.env.MAAT_STUDIO_AUTO_RETRY_MS = '200';
  const ATR = require('../lib/attribution');
  const orig = ATR.integrate;
  t.after(() => { ATR.integrate = orig; delete process.env.MAAT_STUDIO_AUTO_RETRY_MS; });
  const E = setup(t);
  base(E);
  await start(E, { dev: false });
  const A = await newTask(E, 'Prima');
  const B = await newTask(E, 'Seconda');
  const trees = [];
  let once = false;
  ATR.integrate = async (repo, into, task, ...rest) => {
    const res = await orig(repo, into, task, ...rest);
    trees.push(res.tasks && res.tasks[0] && res.tasks[0].tree);
    if (!once && task.id === B.id) {
      once = true;
      fs.writeFileSync(path.join(B.worktree, 'tardi.txt'), 'durante la prova\n');
      await E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: B.id });
    }
    return res;
  };
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'A unita');
  E.status(B.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(B.id).st === 'merged', 'B unita');
  assert.ok(trees.length >= 2, 'la prova si è rifatta dopo il cambiamento');
  assert.notStrictEqual(trees[trees.length - 1], trees[0], 'l\'ultima prova è sul codice con tardi.txt');
  assert.ok(sh(E.repo, 'ls-files').split('\n').includes('tardi.txt'), 'il codice nuovo entra, ma solo dopo la sua prova');
});

test('verifica dei commit estranei non riuscita (git non risponde): niente unione, avviso col motivo; mai «nessuno»', { timeout: 120000 }, async t => {
  process.env.MAAT_STUDIO_VERIFY_RETRY_MS = '30';
  const G = require('../lib/git');
  const orig = G.foreignCommits;
  let calls = 0;
  G.foreignCommits = async () => { calls++; return null; };
  t.after(() => { G.foreignCommits = orig; delete process.env.MAAT_STUDIO_VERIFY_RETRY_MS; });
  const E = setup(t);
  await start(E, { dev: false });
  const A = await newTask(E, 'Guasto');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.f.shown.some(s => /«Guasto» non unita da sola: non sono riuscito a verificare/.test(String(s))), 'stop motivato');
  assert.ok(calls >= 4, 'riprovato prima di fermarsi');
  assert.strictEqual(E.task(A.id).st, 'done');
});

test('test saltati per scelta su una task rossa: riprende da sola e si unisce (STUDIO-03); senza richiesta, una task vecchia no', { timeout: 180000 }, async t => {
  const E = setup(t, { autoFixTests: false });
  await start(E, { dev: false });
  const A = await newTask(E, 'Rossa');
  fs.writeFileSync(path.join(A.worktree, 't.js'), "console.log('\\u2716 caso'); process.exit(1);\n");
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).testState === 'fresh', 'test rossi');
  await sleep(300); await E.refresh();
  assert.strictEqual(E.task(A.id).st, 'done', 'rossi solo con la task: non si unisce');
  await E.f.send({ type: 'action', action: 'skipTests', project: E.repo, id: A.id });
  await E.wait(() => E.task(A.id).st === 'merged', 'test saltati: si unisce senza altro');
  // una task fatta e verde senza richiesta di avanzare (per esempio di prima della 0.19.3): la rivalutazione non la tocca
  E.f.vscode._config.autoMerge = false;
  const B = await newTask(E, 'Vecchia');
  E.status(B.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(B.id).testState === 'fresh', 'test eseguiti');
  await sleep(500); await E.refresh(); // l'unione chiesta a fine test (impostazione spenta) è già passata
  fs.rmSync(path.join(B.worktree, '.maat', 'studio', 'auto-pending.json'), { force: true });
  E.f.vscode._config.autoMerge = true;
  for (let i = 0; i < 6; i++) { await sleep(150); await E.refresh(); }
  assert.strictEqual(E.task(B.id).st, 'done', 'senza richiesta: resta tua');
});

test('comando di pubblicazione dal nome generico: «ambiente non determinabile» nel dialogo e avviso al salvataggio, una volta', { timeout: 120000 }, async t => {
  const DD = require('../lib/deploy-detect');
  const E = setup(t);
  fs.writeFileSync(path.join(E.repo, 'package.json'), JSON.stringify({ name: 'x', scripts: { deploy: 'echo d', 'deploy:staging': 'echo s' } }));
  const g = DD.detect(E.repo);
  assert.ok(g.dev.find(x => x.cmd === 'npm run deploy').ambiguous, 'deploy: ambiente non determinabile');
  assert.ok(!g.dev.find(x => x.cmd === 'npm run deploy:staging').ambiguous, 'deploy:staging: DEV');
  await start(E, { dev: false });
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: 'npm run deploy', url: '' } });
  assert.ok(E.f.shown.some(s => /ambiente non determinabile/.test(String(s))), 'avviso al salvataggio');
  const n = E.f.shown.length;
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: 'npm run deploy:staging', url: '' } });
  assert.ok(!E.f.shown.slice(n).some(s => /ambiente non determinabile/.test(String(s))), 'comando con l\'ambiente nel nome: niente avviso');
});
