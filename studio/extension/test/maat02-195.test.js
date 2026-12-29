'use strict';
require('./lang-it');
// MAAT-02 (0.19.5): una revoca dell'unione automatica registrata prima del punto di non ritorno (l'avvio di «git merge»)
// la ferma, in qualunque attesa cada. Flusso vero dell'estensione, git vero, VS Code finto. Le revoche si fanno dentro
// una funzione della catena (git, modello, prove) agganciata al momento giusto: l'aggancio esegue la revoca e solo dopo
// lascia proseguire la chiamata vera, quindi l'ordine è deterministico (nessuna attesa a tempo per la corsa).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

process.env.MAAT_STUDIO_AUTO_RETRY_MS = process.env.MAAT_STUDIO_AUTO_RETRY_MS || '200';
// (0.19.6) la pausa fra i ritentativi dopo uno stop temporaneo (5 minuti), accorciata per M02-48/49
process.env.MAAT_STUDIO_SWEEP_TRANSIENT_MS = process.env.MAAT_STUDIO_SWEEP_TRANSIENT_MS || '4000';
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-m02-195-')));
if (!process.env.MAAT_STUDIO_CLAUDE_PROJECTS) process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(ROOT, 'projects');
fs.mkdirSync(process.env.MAAT_STUDIO_CLAUDE_PROJECTS, { recursive: true });
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const G = require('../lib/git');
const M = require('../lib/model');
const A = require('../lib/actions');
const ATR = require('../lib/attribution');
const CP = require('../lib/checkpoints');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const lastModel = f => { const m = f.posted.filter(x => x.type === 'model').pop(); return m && m.data; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------------------------
// Agganci: obj[name] diventa una funzione che, alla chiamata scelta (dentro una certa funzione dell'estensione, l'n-esima),
// esegue la revoca e poi chiama la funzione vera. Riconosce «dentro check» dalla pila delle chiamate (anche asincrona).
// ---------------------------------------------------------------------------------------------------------------
const restores = [];
function hook(obj, name, { inside, nth = 1, when = () => true, act }) {
  const orig = obj[name];
  const h = { fired: false, calls: 0, done: false };
  obj[name] = function (...a) {
    if (!h.fired) {
      const lim = Error.stackTraceLimit; Error.stackTraceLimit = 80;
      const stack = String(new Error().stack); Error.stackTraceLimit = lim;
      if (inside.test(stack) && when(a)) {
        h.calls++;
        if (h.calls === nth) {
          h.fired = true;
          return Promise.resolve().then(() => act(a)).then(() => { h.done = true; return orig.apply(this, a); });
        }
      }
    }
    return orig.apply(this, a);
  };
  restores.push(() => { obj[name] = orig; });
  return h;
}
const IN_CHECK = /at (async )?check \(/;
const IN_MERGE_NOW = /at (async )?mergeTaskNow \(/;
const IN_MERGE_IN = /at (async )?mergeIn \(/;
const IN_AUTOMERGE = /at (async )?autoMerge \(/;

// ---------------------------------------------------------------------------------------------------------------
// Banco: un'istanza dell'estensione su un repository temporaneo (come test/independent-194.test.js)
// ---------------------------------------------------------------------------------------------------------------
let seq = 0;
function setup(t, config = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, 'r' + (++seq) + '-')));
  const repo = path.join(root, 'shop');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 't.js'), "console.log('3 passed');\n");
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'start');
  const f = fakeVscode(repo, []);
  // le notifiche di cambio dell'impostazione, come in VS Code
  const cfgEv = [];
  f.vscode.workspace.onDidChangeConfiguration = fn => { cfgEv.push(fn); return { dispose() {} }; };
  const setCfg = (k, v) => { f.vscode._config[k] = v; for (const fn of cfgEv) fn({ affectsConfiguration: s => s === 'maatStudio' || s === `maatStudio.${k}` }); };
  Object.assign(f.vscode._config, { autoTests: true, autoMerge: true, autoFixTests: false }, config);
  const origLoad = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : origLoad.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  let closed = false;
  const close = () => { if (closed) return; closed = true; while (restores.length) restores.pop()(); try { ext.deactivate(); } catch { /* finto */ } for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = origLoad; for (const x of f.terminals) try { x.dispose(); } catch { /* chiuso */ } };
  t.after(close);
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const status = (wt, s) => fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify(s));
  const log = path.join(root, 'published.txt');
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], (process.env.MAAT_DEPLOY_ENV || 'unknown') + '\\n')" "${log.replace(/\\/g, '/')}"`;
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const task = id => { const m = lastModel(f); return m && m.projects[0].tasks.find(x => x.id === id); };
  const wait = async (ok, what) => { for (let i = 0; i < 800 && !(await ok()); i++) { await sleep(50); await refresh(); } assert.ok(await ok(), what); };
  const stays = async (ok, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { assert.ok(await ok(), what); await sleep(100); await refresh(); } assert.ok(await ok(), what); };
  const common = path.resolve(repo, sh(repo, 'rev-parse', '--git-common-dir'));
  const regFile = path.join(common, 'maat-studio', 'tasks.json');
  // il registro scritto «da un'altra finestra»: direttamente sul disco, come fa saveRegistry (file nuovo, poi rinomina)
  const regEdit = fn => { const j = JSON.parse(fs.readFileSync(regFile, 'utf8')); fn(j); const tmp = regFile + '.other.tmp'; fs.writeFileSync(tmp, JSON.stringify(j, null, 2)); fs.renameSync(tmp, regFile); };
  const regTask = id => JSON.parse(fs.readFileSync(regFile, 'utf8')).tasks.find(x => x.id === id);
  const events = async () => S.readEvents(repo);
  const busyLeft = () => { try { return fs.readdirSync(path.join(common, 'maat-studio', 'busy')).filter(n => n.endsWith('.json')); } catch { return []; } };
  const mergesOf = id => sh(repo, 'log', '--merges', '--format=%B%x1e', 'main').split('\x1e').filter(b => new RegExp(`^Maat-Task: ${id}\\s*$`, 'm').test(b)).length;
  return { root, repo, f, setCfg, refresh, status, cmd, log, pubs, task, wait, stays, regFile, regEdit, regTask, events, busyLeft, mergesOf, common };
}
async function start(E, { tests = 'node t.js', dev = true } = {}) {
  await S.saveSettings(E.repo, tests ? { testCommand: tests } : {});
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  if (dev) await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: E.cmd, url: '' } });
  await E.refresh();
}
async function newTask(E, title, stop) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go', ...(stop ? { stopAt: stop } : {}) } });
  const t = lastModel(E.f).projects[0].tasks.find(x => x.title === title);
  assert.ok(t && t.worktree, 'task creata con il suo worktree');
  E.status(t.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  fs.writeFileSync(path.join(t.worktree, title.toLowerCase().replace(/\W+/g, '-') + '.txt'), title + '\n');
  return t;
}
const done = async (E, T) => { E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh(); };
const autostops = async (E, id) => (await E.events()).filter(e => e.type === 'autostop' && e.task === id);
const automerged = async (E, id) => (await E.events()).filter(e => e.type === 'automerge' && e.task === id);
const successToast = (E, title) => E.f.posted.some(m => m.type === 'toast' && m.text && m.text.includes(`«${title}» unita da sola`));

// Dopo la revoca: il tentativo finisce senza unire (una riga «non unita da sola» nel registro degli eventi), e per un po'
// niente cambia: nessuna unione, nessun DEV, nessun falso successo, nessun lucchetto rimasto, nessuna modifica persa.
async function assertRevoked(E, T, h, head0, { reason = null, file = true } = {}) {
  await E.wait(async () => h.done && ((await autostops(E, T.id)).length > 0 || (E.task(T.id) || {}).st === 'merged'), 'il tentativo di unione è finito');
  await E.stays(() => (E.task(T.id) || {}).st !== 'merged' && sh(E.repo, 'rev-parse', 'main') === head0 && E.pubs().length === 0, 1500, 'revocata: nessuna unione, nessun DEV');
  assert.strictEqual(E.mergesOf(T.id), 0, 'nessun commit d\'unione della task');
  assert.strictEqual((await automerged(E, T.id)).length, 0, 'nessun evento «unita da sola»');
  assert.ok(!successToast(E, T.title), 'nessun messaggio di successo');
  const r = E.regTask(T.id);
  if (r) assert.ok(!r.merged, 'il registro non la segna unita');
  if (reason) { const ev = await autostops(E, T.id); assert.ok(ev.some(e => reason.test(e.text || '')), 'motivo: ' + ev.map(e => e.text).join(' | ')); }
  assert.deepStrictEqual(E.busyLeft(), [], 'nessun lucchetto rimasto');
  if (file) assert.ok(fs.existsSync(path.join(T.worktree, T.title.toLowerCase().replace(/\W+/g, '-') + '.txt')), 'il lavoro della task è ancora lì');
}

// lo scenario base: una task verde con DEV; la revoca dentro la chiamata agganciata
async function revokeAt(t, { obj, name, inside = IN_CHECK, nth = 1, when, act, title = 'Feature', stop, reason, config }) {
  const E = setup(t, config);
  await start(E);
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, title, stop);
  const h = hook(obj, name, { inside, nth, when, act: a => act(E, T, a) });
  await done(E, T);
  await assertRevoked(E, T, h, head0, { reason });
  assert.ok(h.fired, 'la revoca è avvenuta nel punto previsto');
  return { E, T, h, head0 };
}
const OFF = /unione automatica è stata spenta/;
const off = E => E.setCfg('autoMerge', false);

// ---------------------------------------------------------------------------------------------------------------
// 1-11: revoca in ogni attesa prima del punto di non ritorno
// ---------------------------------------------------------------------------------------------------------------
test('M02-1 revoca durante la prova d\'integrazione: niente unione', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, 'Integ');
  // il ramo va avanti dopo la partenza della task: serve la prova d'integrazione
  fs.writeFileSync(path.join(E.repo, 'other.txt'), 'x\n'); sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'altro');
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const h = hook(ATR, 'integrate', { inside: IN_AUTOMERGE, act: () => off(E) });
  await done(E, T);
  await assertRevoked(E, T, h, head0, { reason: OFF });
});

test('M02-2 revoca durante la verifica iniziale dell\'autorizzazione (dentro check): niente unione', { timeout: 240000 }, async t => {
  // la prima lettura asincrona della verifica: il percorso del registro (0.19.5) o il registro (0.19.4)
  const E = setup(t);
  await start(E);
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, 'Initial');
  const shared = { fired: false };
  const act = () => { if (!shared.fired) { shared.fired = true; off(E); } };
  const h1 = hook(M, 'registryPath', { inside: IN_CHECK, act });
  const h2 = hook(M, 'loadRegistry', { inside: IN_CHECK, act });
  await done(E, T);
  const h = { get done() { return h1.done || h2.done; } };
  await assertRevoked(E, T, h, head0, { reason: OFF });
});

test('M02-3 revoca durante testsNow: niente unione', { timeout: 240000 }, async t => {
  await revokeAt(t, { obj: M, name: 'taskTestState', act: E => off(E), reason: OFF });
});

test('M02-4 revoca durante suitesNow (il controllo delle suite): niente unione', { timeout: 240000 }, async t => {
  await revokeAt(t, { obj: M, name: 'suitesNow', nth: 2, act: E => off(E), reason: OFF });
});

test('M02-5 revoca durante la lettura del commit di destinazione: niente unione', { timeout: 240000 }, async t => {
  await revokeAt(t, { obj: G, name: 'revParse', act: E => off(E), reason: OFF });
});

test('M02-6 revoca durante la verifica dell\'albero della task: niente unione', { timeout: 240000 }, async t => {
  await revokeAt(t, { obj: G, name: 'contentTree', act: E => off(E), reason: OFF });
});

test('M02-7 revoca durante verdictStillValid (rossi già presenti sul ramo): niente unione', { timeout: 240000 }, async t => {
  const E = setup(t);
  // il ramo è già rosso su X, la task ha solo lo stesso rosso: si unirebbe da sola
  fs.writeFileSync(path.join(E.repo, 't.js'), "const fs=require('fs');let bad=0;for(const f of fs.readdirSync('checks').sort()){try{require('./checks/'+f);console.log('ok '+f)}catch(e){bad++;console.log('\\u2716 '+f+'\\n  '+e.message)}}if(bad)process.exit(1);console.log(fs.readdirSync('checks').length+' passed');\n");
  // (integrazione 0.19.5) il messaggio d'errore sotto «✖», come i runner veri: senza dettagli un rosso non è più
  // dimostrabile «già presente» (MAAT-01) e il flusso non arriverebbe a verdictStillValid
  fs.mkdirSync(path.join(E.repo, 'checks'));
  fs.writeFileSync(path.join(E.repo, 'checks', 'base.js'), '\n');
  fs.writeFileSync(path.join(E.repo, 'checks', 'x.js'), "throw new Error('pre-existing');\n");
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'checks');
  await start(E);
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, 'Same red');
  // in check: testsNow legge le corse (1ª), verdictStillValid le rilegge (2ª)
  const h = hook(S, 'testRuns', { inside: IN_CHECK, nth: 2, act: () => off(E) });
  await done(E, T);
  await assertRevoked(E, T, h, head0, { reason: OFF });
});

test('M02-8 revoca durante foreignCommits finale (riproduzione dell\'audit): niente unione, nessun DEV, nessun lucchetto, poi riprende', { timeout: 240000 }, async t => {
  const { E, T } = await revokeAt(t, { obj: G, name: 'foreignCommits', act: E => off(E), reason: OFF });
  // 12, 21, 22, 23: riaccesa, l'avanzamento riprende da solo; una sola unione, un solo DEV, nessun blocco
  E.setCfg('autoMerge', true);
  await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged', 'riaccesa: si unisce da sola');
  await E.wait(() => E.pubs().length === 1, 'riaccesa: DEV parte');
  await E.stays(() => E.pubs().length === 1, 1500, 'un solo DEV');
  assert.strictEqual(E.mergesOf(T.id), 1, 'una sola unione');
  assert.ok(fs.existsSync(path.join(E.repo, 'feature.txt')), 'il codice della task è nel ramo');
});

test('M02-9 revoca mentre si aspetta il lucchetto del ramo: niente unione', { timeout: 240000 }, async t => {
  await revokeAt(t, { obj: M, name: 'claimBusy', inside: /at (async )?withMainLock \(/, when: a => a[1] === 'merge', act: E => off(E), reason: OFF });
});

test('M02-10 revoca nell\'ultima fase prima del punto di non ritorno (dopo check, nella simulazione di mergeTaskNow): niente unione', { timeout: 240000 }, async t => {
  await revokeAt(t, { obj: G, name: 'simulateMerge', inside: IN_MERGE_NOW, act: E => off(E), reason: OFF });
});

test('M02-10b revoca subito prima di «git merge» (dopo la lettura della cima della task): niente unione', { timeout: 240000 }, async t => {
  await revokeAt(t, { obj: G, name: 'contentOf', inside: IN_MERGE_IN, act: E => off(E), reason: OFF });
});

test('M02-11 un\'altra finestra scrive «fermati a: fatta» nel registro durante la verifica finale: niente unione', { timeout: 240000 }, async t => {
  await revokeAt(t, { obj: G, name: 'foreignCommits', act: (E, T) => E.regEdit(j => { j.tasks.find(x => x.id === T.id).stopAt = 'done'; }), reason: /punto di arrivo adesso è «fatta»/ });
});

// ---------------------------------------------------------------------------------------------------------------
// 13-19: i cambi del punto di arrivo, dei test saltati, dello stato
// ---------------------------------------------------------------------------------------------------------------
const setStop = async (E, T, k) => {
  const p = E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: k });
  // la scelta è registrata quando è sul disco (il resto, l'aggiornamento del pannello, prosegue da sé)
  for (let i = 0; i < 400 && (E.regTask(T.id) || {}).stopAt !== k; i++) await sleep(10);
  assert.strictEqual(E.regTask(T.id).stopAt, k, 'punto di arrivo scritto');
  p.catch(() => {});
};

test('M02-13 DEV → fatta durante la verifica finale (dal pannello): niente unione; DEV di nuovo: riprende', { timeout: 240000 }, async t => {
  const { E, T } = await revokeAt(t, { obj: G, name: 'foreignCommits', act: (E, T) => setStop(E, T, 'done'), reason: /punto di arrivo adesso è «fatta»/ });
  await setStop(E, T, 'dev');
  await E.wait(() => E.task(T.id).st === 'merged', 'di nuovo fino a DEV: si unisce');
  await E.wait(() => E.pubs().length === 1, 'e DEV parte');
});

test('M02-14 DEV → unione durante la verifica finale: si unisce (resta autorizzata) e DEV non parte', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, 'To merge');
  const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: () => setStop(E, T, 'merge') });
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita');
  assert.ok(h.fired);
  await E.stays(() => E.pubs().length === 0, 2000, 'nessun DEV: si ferma all\'unione');
  assert.strictEqual(E.mergesOf(T.id), 1);
});

test('M02-15 unione → DEV durante la verifica finale: l\'allargamento vale, si unisce e DEV parte una volta', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, 'Widen', 'merge');
  const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: () => setStop(E, T, 'dev') });
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita');
  assert.ok(h.fired);
  await E.wait(() => E.pubs().length === 1, 'DEV parte');
  await E.stays(() => E.pubs().length === 1, 1500, 'un solo DEV');
  assert.strictEqual(E.mergesOf(T.id), 1);
});

test('M02-16 test saltati e poi riattivati durante la verifica finale: niente unione', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, 'Skip');
  fs.writeFileSync(path.join(T.worktree, 't.js'), "console.log('\\u2716 broken'); process.exit(1);\n");
  await done(E, T);
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && !E.task(T.id).lastTest.ok, 'rossi registrati');
  const skip = path.join(T.worktree, '.maat', 'studio', 'skip-tests.json');
  const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: () => fs.rmSync(skip, { force: true }) });
  await E.f.send({ type: 'action', action: 'skipTests', project: E.repo, id: T.id });
  await assertRevoked(E, T, h, head0, { reason: /test non sono più saltati/ });
});

test('M02-17 task riaperta (l\'agente riscrive lo stato «al lavoro») durante la verifica finale: niente unione', { timeout: 240000 }, async t => {
  await revokeAt(t, { obj: G, name: 'foreignCommits', act: (E, T) => E.status(T.worktree, { step: 'code', state: 'running' }), reason: /tornata al lavoro/ });
});

test('M02-17b agente ripartito da un\'altra finestra (segno del terminale con un turno nuovo): niente unione', { timeout: 240000 }, async t => {
  await revokeAt(t, {
    obj: G, name: 'foreignCommits', reason: /agente della task è al lavoro/,
    act: async (E, T) => { const d = await CP.agentDir(T.worktree).catch(() => path.join(E.common, 'maat-studio', 'agents')); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `${T.id}.${process.ppid || process.pid}.json`), JSON.stringify({ pid: process.ppid || process.pid, at: Date.now() + 1000, turn: true })); },
  });
});

test('M02-18 registro illeggibile subito prima di «git merge»: niente unione; tornato leggibile: si unisce', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, 'Broken reg');
  let saved = null;
  // dopo mergeCheck (che rilegge il registro per conto suo), nell'ultima lettura prima dell'unione
  const h = hook(G, 'contentOf', { inside: IN_MERGE_IN, act: () => { saved = fs.readFileSync(E.regFile, 'utf8'); fs.writeFileSync(E.regFile, '{ rovinato'); } });
  // il registro torna leggibile appena il tentativo è finito
  const origMT = A.mergeTask;
  A.mergeTask = (...a) => origMT(...a).finally(() => { if (saved != null) { fs.writeFileSync(E.regFile, saved); saved = null; } });
  restores.push(() => { A.mergeTask = origMT; });
  await done(E, T);
  await E.wait(async () => h.done && saved == null && ((await autostops(E, T.id)).length > 0 || E.task(T.id).st === 'merged'), 'tentativo finito');
  assert.ok((await autostops(E, T.id)).some(e => /registro delle task non si legge/.test(e.text || '')), 'fermata perché il registro non si legge');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head0, 'niente unito mentre il registro non si leggeva');
  // il motivo passa da solo: si riprova e si unisce
  await E.wait(() => E.task(T.id).st === 'merged', 'registro di nuovo leggibile: si unisce');
  assert.strictEqual(E.mergesOf(T.id), 1);
});

test('M02-19 nessuna autorizzazione implicita con dati mancanti (stato della task sparito): niente unione', { timeout: 240000 }, async t => {
  await revokeAt(t, { obj: G, name: 'foreignCommits', act: (E, T) => fs.rmSync(path.join(T.worktree, '.maat', 'status.json'), { force: true }), reason: /tornata al lavoro/ });
});

test('M02-19b task tolta dal registro (da un\'altra finestra) durante la verifica finale: niente unione', { timeout: 240000 }, async t => {
  await revokeAt(t, { obj: G, name: 'foreignCommits', act: (E, T) => E.regEdit(j => { j.tasks = j.tasks.filter(x => x.id !== T.id); }), reason: /task è stata tolta/ });
});

test('M02-19c dipendenza da un\'altra task e proposta alternativa scritte durante la verifica finale: niente unione', { timeout: 300000 }, async t => {
  for (const [field, reason] of [['waitingFor', /aspetta che sia unita un'altra task/], ['altOf', /proposta alternativa/]]) {
    const E = setup(t);
    await start(E);
    const head0 = sh(E.repo, 'rev-parse', 'main');
    const O = await newTask(E, 'Other');
    const T = await newTask(E, 'Dependent');
    const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: () => E.regEdit(j => { j.tasks.find(x => x.id === T.id)[field] = O.id; }) });
    await done(E, T);
    await assertRevoked(E, T, h, head0, { reason });
    while (restores.length) restores.pop()();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// 20, 25 e i cambi che non sono revoche
// ---------------------------------------------------------------------------------------------------------------
test('M02-20 flusso normale invariato: unita da sola una volta, DEV una volta', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, 'Normal');
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita');
  await E.wait(() => E.pubs().length === 1, 'DEV');
  await E.stays(() => E.pubs().length === 1, 1500, 'un solo DEV');
  assert.strictEqual(E.mergesOf(T.id), 1);
  assert.strictEqual((await automerged(E, T.id)).length, 1);
  assert.ok(successToast(E, T.title));
  assert.deepStrictEqual(E.busyLeft(), []);
});

test('M02-25 revoca dopo il punto di non ritorno (git merge già avviato): resta unita e lo si dice; DEV non parte da solo', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, 'Late');
  const h = hook(G, 'git', { inside: IN_MERGE_IN, when: a => a[1] && a[1][0] === 'merge' && a[1][1] === '--no-ff', act: () => off(E) });
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita: la revoca è arrivata dopo l\'avvio di git');
  assert.ok(h.fired);
  assert.strictEqual(E.mergesOf(T.id), 1);
  assert.strictEqual((await automerged(E, T.id)).length, 1, 'l\'unione non è nascosta (evento)');
  assert.ok(successToast(E, T.title), 'l\'unione non è nascosta (messaggio)');
  await E.wait(() => E.f.shown.some(s => /era già in fase di unione quando hai spento l'unione automatica/.test(String(s))), 'detto che DEV non parte da solo');
  await E.stays(() => E.pubs().length === 0, 2000, 'DEV non parte da solo dopo la revoca');
  assert.ok((await E.events()).some(e => e.type === 'deploy' && /spenta mentre l'unione era già in corso/.test(e.text || '')));
});

test('M02-ramo di destinazione cambiato durante la verifica finale: niente unione di un codice non provato; poi riprova con la prova d\'integrazione', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, 'Moving base');
  let moved = null;
  const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: () => { fs.writeFileSync(path.join(E.repo, 'other.txt'), 'x\n'); sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'altro'); moved = sh(E.repo, 'rev-parse', 'main'); } });
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita dopo la nuova prova');
  assert.ok(h.fired);
  // l'unione è sopra il commit arrivato durante la verifica (provata insieme), non al posto suo
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main^1'), moved);
  assert.strictEqual(E.mergesOf(T.id), 1);
});

// ---------------------------------------------------------------------------------------------------------------
// Ciclo 1 della revisione (0.19.5): DEV dopo un'unione automatica segue l'impostazione fino all'avvio del comando; un
// progetto senza test non si unisce senza prove se nel frattempo i test vengono configurati
// ---------------------------------------------------------------------------------------------------------------
const devRevoked = async E => (await E.events()).some(e => e.type === 'deploy' && /DEV non partito da solo: l'unione automatica è stata spenta/.test(e.text || ''));
// unita da sola; la revoca arriva dopo l'unione, nel punto agganciato del cammino di DEV: DEV non parte, e lo si dice
async function devRevokedAt(t, title, install) {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, title);
  const h = install(E);
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola');
  await E.wait(async () => (await devRevoked(E)) || E.pubs().length > 0, 'DEV raggiunto');
  await E.stays(() => E.pubs().length === 0, 1500, 'DEV non parte dopo la revoca');
  assert.ok(E.f.shown.some(s => /DEV non pubblicato in automatico dopo l'unione: l'unione automatica è stata spenta/.test(String(s))), 'detto, con la pubblicazione a mano');
  assert.strictEqual(E.mergesOf(T.id), 1, 'l\'unione resta');
  if (h) assert.ok(h.fired);
  assert.deepStrictEqual(E.busyLeft(), [], 'nessun lucchetto rimasto');
  return E;
}

test('M02-26 spenta durante afterMergeDeploy (lettura delle impostazioni): DEV non parte', { timeout: 240000 }, async t => {
  await devRevokedAt(t, 'Dev late A', E => hook(S, 'loadSettings', { inside: /at (async )?afterMergeDeploy \(/, act: () => off(E) }));
});

test('M02-27 spenta mentre DEV prende il lucchetto del ramo: DEV non parte', { timeout: 240000 }, async t => {
  await devRevokedAt(t, 'Dev late B', E => hook(M, 'claimBusy', { inside: /at (async )?deployRun \(/, when: a => a[1] === 'merge', act: () => off(E) }));
});

test('M02-28 spenta nell\'ultima verifica di DEV (rilettura delle impostazioni sotto il lucchetto): DEV non parte', { timeout: 240000 }, async t => {
  await devRevokedAt(t, 'Dev late C', E => hook(S, 'loadSettings', { inside: /at (async )?deployRun \(/, nth: 2, act: () => off(E) }));
});

test('M02-29 ramo occupato al primo tentativo di DEV, spenta durante l\'attesa: il nuovo tentativo non parte', { timeout: 240000 }, async t => {
  let faked = 0;
  await devRevokedAt(t, 'Dev retry', E => {
    const orig = M.claimBusy;
    M.claimBusy = function (repo, key, what, ...rest) {
      if (!faked && key === 'merge' && /at (async )?deployRun \(/.test(String(new Error().stack))) {
        faked++;
        off(E); // spenta mentre il ramo è occupato: il nuovo tentativo arriva dopo
        return Promise.resolve({ ok: false, here: false, by: { what: 'merge altra-finestra', pid: 1 } });
      }
      return orig.call(this, repo, key, what, ...rest);
    };
    restores.push(() => { M.claimBusy = orig; });
    return null;
  });
  assert.strictEqual(faked, 1, 'il primo tentativo ha trovato il ramo occupato');
});

test('M02-30 DEV dopo un\'unione automatica con l\'impostazione sempre accesa: parte una volta (anche dopo il ramo occupato)', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, 'Dev retry on');
  let faked = 0;
  const orig = M.claimBusy;
  M.claimBusy = function (repo, key, what, ...rest) {
    if (!faked && key === 'merge' && /at (async )?deployRun \(/.test(String(new Error().stack))) { faked++; return Promise.resolve({ ok: false, here: false, by: { what: 'merge altra-finestra', pid: 1 } }); }
    return orig.call(this, repo, key, what, ...rest);
  };
  restores.push(() => { M.claimBusy = orig; });
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita');
  await E.wait(() => E.pubs().length === 1, 'DEV parte al nuovo tentativo');
  await E.stays(() => E.pubs().length === 1, 1500, 'un solo DEV');
  assert.strictEqual(faked, 1);
  assert.ok(!(await devRevoked(E)));
});

test('M02-31 progetto senza test, comando di test salvato da fuori durante la verifica finale: niente unione senza prove', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E, { tests: null });
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, 'No tests');
  const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: async () => { const s = await S.loadSettings(E.repo); s.testCommand = 'node -e "process.exit(1)"'; await S.saveSettings(E.repo, s); } });
  await done(E, T);
  await E.wait(async () => h.done && ((await autostops(E, T.id)).length > 0 || E.task(T.id).st === 'merged'), 'tentativo finito');
  assert.ok((await autostops(E, T.id)).some(e => /configurati dei test/.test(e.text || '')), 'fermata perché ora ci sono i test');
  // con i test automatici i test nuovi si fanno da soli; rossi: niente unione
  await E.wait(() => E.task(T.id).testState === 'fresh' && E.task(T.id).lastTest && !E.task(T.id).lastTest.ok, 'i test configurati sono stati fatti');
  await E.stays(() => E.task(T.id).st !== 'merged' && sh(E.repo, 'rev-parse', 'main') === head0 && E.pubs().length === 0, 1500, 'non unita senza prove, nessun DEV');
  assert.strictEqual(E.mergesOf(T.id), 0);
  assert.deepStrictEqual(E.busyLeft(), []);
});

test('M02-31b progetto senza test, test verdi configurati durante la verifica finale: fatti da soli, poi unita e DEV', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E, { tests: null });
  const T = await newTask(E, 'No tests green');
  const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: async () => { const s = await S.loadSettings(E.repo); s.testCommand = 'node t.js'; await S.saveSettings(E.repo, s); } });
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita dopo i test verdi');
  assert.ok(h.fired);
  assert.ok((await autostops(E, T.id)).some(e => /configurati dei test/.test(e.text || '')), 'prima fermata per fare i test');
  assert.ok(E.task(T.id).lastTest && E.task(T.id).lastTest.ok, 'unita con i test verdi');
  await E.wait(() => E.pubs().length === 1, 'DEV');
  assert.strictEqual(E.mergesOf(T.id), 1);
});

test('M02-32 progetto senza test e niente cambia: si unisce da sola e DEV parte (invariato)', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E, { tests: null });
  const T = await newTask(E, 'No tests ok');
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita');
  await E.wait(() => E.pubs().length === 1, 'DEV');
});

// ---------------------------------------------------------------------------------------------------------------
// Ciclo 2 della revisione (0.19.5): il punto di arrivo riletto subito prima del comando di DEV; suite tolte o aggiunte
// durante la verifica finale senza blocchi permanenti; una sola valutazione alla volta
// ---------------------------------------------------------------------------------------------------------------
const devStopChanged = async E => (await E.events()).some(e => e.type === 'deploy' && /il punto di arrivo delle task unite è cambiato, nessuna arriva più a DEV/.test(e.text || ''));
async function devStopAt(t, title, install) {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, title);
  const h = install(E, T);
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola');
  await E.wait(async () => (await devStopChanged(E)) || E.pubs().length > 0, 'DEV raggiunto');
  await E.stays(() => E.pubs().length === 0, 1500, 'DEV non parte: nessuna task arriva più a DEV');
  assert.ok(h.fired);
  assert.ok(E.f.shown.some(s => /DEV non pubblicato in automatico dopo l'unione: il punto di arrivo delle task unite è cambiato/.test(String(s))), 'detto, con la pubblicazione a mano');
  assert.deepStrictEqual(E.busyLeft(), [], 'nessun lucchetto rimasto');
}

test('M02-33 punto di arrivo «unione» scritto da un\'altra finestra mentre DEV prende il lucchetto (primo tentativo): DEV non parte', { timeout: 240000 }, async t => {
  await devStopAt(t, 'Dev stop merge', (E, T) => hook(M, 'claimBusy', { inside: /at (async )?deployRun \(/, when: a => a[1] === 'merge', act: () => E.regEdit(j => { j.tasks.find(x => x.id === T.id).stopAt = 'merge'; }) }));
});

test('M02-34 punto di arrivo «fatta» scelto nel pannello durante l\'ultima verifica di DEV: DEV non parte', { timeout: 240000 }, async t => {
  await devStopAt(t, 'Dev stop done', (E, T) => hook(S, 'loadSettings', { inside: /at (async )?deployRun \(/, nth: 2, act: () => setStop(E, T, 'done') }));
});

test('M02-34b punto di arrivo «produzione» scelto durante l\'ultima verifica di DEV: DEV parte (allargamento)', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, 'Dev to prod');
  const h = hook(S, 'loadSettings', { inside: /at (async )?deployRun \(/, nth: 2, act: () => setStop(E, T, 'prod') });
  await done(E, T);
  await E.wait(() => E.pubs().length === 1, 'DEV parte');
  assert.ok(h.fired);
  assert.ok(!(await devStopChanged(E)));
});

test('M02-35 test tolti da fuori durante la verifica finale: niente unione con la prova vecchia, poi rivalutata da capo e unita, DEV', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, 'Drop tests');
  const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: async () => { await S.saveSettings(E.repo, { ...(await S.loadSettings(E.repo)), testCommand: '' }); } });
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola dopo l\'allargamento');
  assert.ok(h.fired);
  assert.ok((await autostops(E, T.id)).some(e => /test sono stati tolti/.test(e.text || '')), 'prima fermata: la prova era per le suite di prima');
  await E.wait(() => E.pubs().length === 1, 'DEV');
  assert.strictEqual(E.mergesOf(T.id), 1);
  assert.ok(!E.f.shown.some(s => /non unita da sola/.test(String(s))), 'nessun avviso di blocco');
});

test('M02-36 suite aggiunta da fuori durante la verifica finale: niente unione con prove vecchie; la suite nuova si fa da sola, poi unita', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const head0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, 'Add suite');
  const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: async () => { await S.saveSettings(E.repo, { ...(await S.loadSettings(E.repo)), testSuites: [{ name: 'a', command: 'node t.js' }, { name: 'b', command: 'node -e "console.log(\'1 passed\')"' }] }); } });
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita da sola dopo la suite nuova');
  assert.ok(h.fired);
  assert.ok((await autostops(E, T.id)).some(e => /suite dei test sono cambiate dopo la prova/.test(e.text || '')), 'prima fermata');
  assert.ok((await S.testRuns(E.repo, T.id)).some(r => r.suite === 'b'), 'la suite nuova è stata eseguita prima dell\'unione');
  assert.notStrictEqual(sh(E.repo, 'rev-parse', 'main'), head0);
  assert.strictEqual(E.mergesOf(T.id), 1);
  assert.ok(!E.f.shown.some(s => /non unita da sola/.test(String(s))), 'nessun avviso di blocco');
});

test('M02-37 due richieste nello stesso momento: una sola valutazione alla volta (la seconda si rifà alla fine), una unione, un DEV', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E, { tests: null });
  const T = await newTask(E, 'Twice');
  let checks = 0;
  const origMC = A.mergeCheck;
  A.mergeCheck = function (...a) { if (/at (async )?autoMerge(Now)? \(/.test(String(new Error().stack))) checks++; return origMC.apply(this, a); };
  restores.push(() => { A.mergeCheck = origMC; });
  // la prima valutazione si ferma alla sua prima lettura; intanto arriva la seconda richiesta (punto di arrivo scelto):
  // il gestore del pannello chiama autoMerge senza attese, quindi a fine send la seconda è già partita o rimandata
  const h = hook(M, 'registryPath', { inside: /at (async )?autoMerge(Now)? \(/, act: () => E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'prod' }) });
  await done(E, T);
  await E.wait(() => E.task(T.id).st === 'merged', 'unita');
  assert.ok(h.fired);
  await E.wait(() => E.pubs().length === 1, 'DEV');
  await E.stays(() => E.pubs().length === 1, 1500, 'un solo DEV');
  assert.strictEqual(checks, 1, 'una sola valutazione è arrivata alla verifica dell\'unione');
  assert.strictEqual(E.mergesOf(T.id), 1);
  assert.ok(!(await autostops(E, T.id)).length, 'nessuna «non fatta» per la valutazione doppia');
  assert.deepStrictEqual(E.busyLeft(), []);
});

// ---------------------------------------------------------------------------------------------------------------
// Ciclo 3 della revisione (0.19.5): lo stesso avviso anche al nuovo tentativo di DEV; una sola catena di ritentativi
// ---------------------------------------------------------------------------------------------------------------
test('M02-38 DEV in attesa del ramo occupato, punto di arrivo «unione» scritto da un\'altra finestra: al nuovo tentativo DEV non parte, e lo si dice', { timeout: 240000 }, async t => {
  let faked = 0;
  await devStopAt(t, 'Dev wait merge', (E, T) => {
    const h = { fired: false };
    const orig = M.claimBusy;
    M.claimBusy = function (repo, key, what, ...rest) {
      if (!faked && key === 'merge' && /at (async )?deployRun \(/.test(String(new Error().stack))) {
        faked++; h.fired = true;
        E.regEdit(j => { j.tasks.find(x => x.id === T.id).stopAt = 'merge'; }); // durante l'attesa del nuovo tentativo
        return Promise.resolve({ ok: false, here: false, by: { what: 'merge altra-finestra', pid: 1 } });
      }
      return orig.call(this, repo, key, what, ...rest);
    };
    restores.push(() => { M.claimBusy = orig; });
    return h;
  });
  assert.strictEqual(faked, 1, 'il primo tentativo ha trovato il ramo occupato');
});

test('M02-39 verifica dei commit estranei che non riesce, con altre richieste durante la valutazione: il conto non si azzera, una sola catena, poi l\'avviso', { timeout: 240000 }, async t => {
  process.env.MAAT_STUDIO_VERIFY_RETRY_MS = '30';
  t.after(() => { delete process.env.MAAT_STUDIO_VERIFY_RETRY_MS; });
  const E = setup(t);
  await start(E, { dev: false });
  const T = await newTask(E, 'Verify busy');
  let calls = 0;
  const orig = G.foreignCommits;
  G.foreignCommits = async (...a) => {
    if (/at (async )?autoMerge(Now)? \(/.test(String(new Error().stack))) {
      calls++;
      // nelle prime due valutazioni arriva un'altra richiesta (punto di arrivo scelto di nuovo nel pannello)
      if (calls <= 2) await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
      return null;
    }
    return orig(...a);
  };
  restores.push(() => { G.foreignCommits = orig; });
  // quante verifiche erano state fatte quando arriva l'avviso
  let atWarn = null;
  const w = E.f.vscode.window, ow = w.showWarningMessage;
  w.showWarningMessage = (msg, ...rest) => { if (atWarn == null && /«Verify busy» non unita da sola: non sono riuscito a verificare/.test(String(msg))) atWarn = calls; return ow(msg, ...rest); };
  await done(E, T);
  await E.wait(() => atWarn != null, 'fermata con il motivo dopo i ritentativi');
  assert.strictEqual(atWarn, 4, 'esattamente 4 verifiche prima dell\'avviso (1 + 3 ritentativi): né azzerate né in due catene');
  assert.strictEqual(E.task(T.id).st, 'done');
  assert.deepStrictEqual(E.busyLeft(), []);
});

test('M02-39b una richiesta mentre è in programma un nuovo tentativo della verifica: nessuna seconda catena, l\'avviso dopo 4 verifiche', { timeout: 240000 }, async t => {
  process.env.MAAT_STUDIO_VERIFY_RETRY_MS = '1500';
  t.after(() => { delete process.env.MAAT_STUDIO_VERIFY_RETRY_MS; });
  const E = setup(t);
  await start(E, { dev: false });
  const T = await newTask(E, 'Verify wait');
  let calls = 0, atWarn = null;
  const orig = G.foreignCommits;
  G.foreignCommits = async (...a) => { if (/at (async )?autoMerge(Now)? \(/.test(String(new Error().stack))) { calls++; return null; } return orig(...a); };
  restores.push(() => { G.foreignCommits = orig; });
  const w = E.f.vscode.window, ow = w.showWarningMessage;
  w.showWarningMessage = (msg, ...rest) => { if (atWarn == null && /«Verify wait» non unita da sola: non sono riuscito a verificare/.test(String(msg))) atWarn = calls; return ow(msg, ...rest); };
  await done(E, T);
  // la prima verifica è finita e il nuovo tentativo è in programma (fra 1,5 s): arriva un'altra richiesta dal pannello
  await E.wait(() => calls === 1, 'prima verifica');
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  await E.wait(() => atWarn != null, 'fermata con il motivo');
  assert.strictEqual(atWarn, 4, 'esattamente 4 verifiche prima dell\'avviso: nessuna catena in più');
});

// C15R2-1: una task senza un ramo proprio (come una partita dopo l'attesa di un'altra) segue il ramo principale del
// progetto. Cambiato da main a develop durante la verifica finale (check) o nell'ultimo tratto prima di «git merge»
// (gate): niente unione in main; la valutazione riparte da capo e la task si unisce in develop, poi DEV una volta (la
// cartella principale passa a develop insieme al ramo principale: DEV pubblica solo il ramo che vi è estratto).
async function destChange(t, { obj, name, inside }) {
  const E = setup(t);
  await start(E);
  sh(E.repo, 'branch', 'develop');
  const main0 = sh(E.repo, 'rev-parse', 'main'), dev0 = sh(E.repo, 'rev-parse', 'develop');
  const T = await newTask(E, 'Feature');
  E.regEdit(j => { delete j.tasks.find(y => y.id === T.id).base; });
  await E.refresh();
  assert.strictEqual(E.task(T.id).base, 'main', 'segue il ramo principale');
  const h = hook(obj, name, { inside, act: async () => { sh(E.repo, 'checkout', '-q', 'develop'); const s = await S.loadSettings(E.repo); await S.saveSettings(E.repo, { ...s, baseBranch: 'develop' }); } });
  await done(E, T);
  await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita');
  assert.ok(h.fired, 'il cambio è avvenuto nel punto previsto');
  assert.strictEqual(E.regTask(T.id).mergedInto, 'develop', 'unita nel ramo di adesso');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'main fermo');
  assert.notStrictEqual(sh(E.repo, 'rev-parse', 'develop'), dev0, 'develop ha l\'unione');
  assert.ok((await autostops(E, T.id)).some(e => /ramo di destinazione è cambiato: adesso è «develop»/.test(e.text || '')), 'prima, niente unione col ramo di prima');
  await E.wait(() => E.pubs().length >= 1, 'DEV dopo l\'unione giusta');
  await E.stays(() => E.pubs().length === 1, 1500, 'DEV una volta sola');
  assert.deepStrictEqual(E.busyLeft(), [], 'nessun lucchetto rimasto');
}
test('M02-40 ramo principale del progetto cambiato durante la verifica finale: niente unione nel ramo di prima, poi in quello nuovo', { timeout: 240000 }, async t => {
  await destChange(t, { obj: G, name: 'foreignCommits', inside: IN_CHECK });
});
test('M02-40b ramo principale cambiato nell\'ultimo tratto prima di «git merge» (gate): niente unione nel ramo di prima', { timeout: 240000 }, async t => {
  await destChange(t, { obj: G, name: 'contentOf', inside: IN_MERGE_IN });
});
test('M02-40c controllo: ramo principale cambiato prima che la task sia fatta: si unisce in develop, una volta, senza fermate', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  sh(E.repo, 'branch', 'develop');
  const main0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, 'Feature');
  E.regEdit(j => { delete j.tasks.find(y => y.id === T.id).base; });
  sh(E.repo, 'checkout', '-q', 'develop'); // la cartella principale passa a develop, come il ramo principale
  const s = await S.loadSettings(E.repo); await S.saveSettings(E.repo, { ...s, baseBranch: 'develop' });
  await E.refresh();
  assert.strictEqual(E.task(T.id).base, 'develop');
  await done(E, T);
  await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita');
  assert.strictEqual(E.regTask(T.id).mergedInto, 'develop');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0);
  assert.strictEqual((await autostops(E, T.id)).length, 0, 'nessuna fermata');
  await E.wait(() => E.pubs().length >= 1, 'DEV');
  await E.stays(() => E.pubs().length === 1, 1000, 'DEV una volta sola');
});

// C16R2-R: ramo occupato al primo tentativo, ramo principale cambiato (stesso commit o un altro) prima del nuovo tentativo:
// il nuovo tentativo vede il ramo cambiato al primo controllo e la task si rivaluta da capo con il ramo nuovo (prima: ferma
// per sempre, senza avviso, quando i due rami avevano lo stesso commit)
for (const diffSha of [false, true]) {
  test('M02-41' + (diffSha ? 'c' : '') + ' ramo occupato, ramo principale cambiato prima del nuovo tentativo (develop ' + (diffSha ? 'su un altro commit' : 'sullo stesso commit') + ')', { timeout: 240000 }, async t => {
    const E = setup(t);
    await start(E);
    sh(E.repo, 'branch', 'develop');
    const main0 = sh(E.repo, 'rev-parse', 'main');
    const T = await newTask(E, 'Feature');
    E.regEdit(j => { delete j.tasks.find(y => y.id === T.id).base; });
    await E.refresh();
    assert.strictEqual(E.task(T.id).base, 'main');
    let busy = 0;
    const orig = M.claimBusy;
    M.claimBusy = function (repo, key, ...rest) {
      if (!busy && key === 'merge' && /at (async )?autoMergeNow \(|at (async )?mergeTask/.test(String(new Error().stack))) { busy++; return Promise.resolve({ ok: false, here: false, by: { what: 'merge altra-finestra', pid: 1 } }); }
      return orig.call(this, repo, key, ...rest);
    };
    restores.push(() => { M.claimBusy = orig; });
    const h = hook(M, 'registryPath', { inside: /listOnTimeout[\s\S]*|at (async )?autoMergeNow \(/, when: () => busy > 0 && /listOnTimeout/.test(String(new Error().stack)) && /autoMergeNow/.test(String(new Error().stack)), act: async () => {
      sh(E.repo, 'checkout', '-q', 'develop');
      if (diffSha) { fs.writeFileSync(path.join(E.repo, 'd.txt'), 'd\n'); sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'd'); }
      const s = await S.loadSettings(E.repo); await S.saveSettings(E.repo, { ...s, baseBranch: 'develop' });
    } });
    await done(E, T);
    let ok = false;
    for (let i = 0; i < 300 && !ok; i++) { await sleep(50); await E.refresh(); ok = !!(E.regTask(T.id) || {}).merged; }
    const r = E.regTask(T.id) || {};
    const ev = (await E.events()).filter(e => e.task === T.id).map(e => e.type + ':' + (e.text || '')).join(' | ');
    console.log('# M02-41 diffSha=' + diffSha + ' busy=' + busy + ' fired=' + h.fired + ' merged=' + !!r.merged + ' into=' + r.mergedInto + ' main mosso=' + (sh(E.repo, 'rev-parse', 'main') !== main0) + ' base=' + (E.task(T.id) || {}).base + ' DEV=' + E.pubs().length + ' eventi: ' + ev);
    assert.ok(busy === 1 && h.fired, 'agganci');
    assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'unita in main');
    assert.ok(ok, 'ferma: dopo il cambio di ramo non si unisce più');
    assert.strictEqual(r.mergedInto, 'develop', 'unita nel ramo nuovo');
  });
}

// C17R2-T: il ramo da cui la task è partita ha anche un tag con lo stesso nome. Il modello (collectProject) non lo
// riconosce e la task va nel ramo principale; il disco dice il ramo. Non è un cambio di ramo: nessun giro di
// aggiornamenti, si unisce dove dice il modello (come in 0.19.4). Senza tag: si unisce nel suo ramo.
for (const kind of ['tag', 'plain']) {
  test('M02-42' + (kind === 'tag' ? '' : 'b') + ' ramo della task con ' + (kind === 'tag' ? 'un tag omonimo: nessun giro di aggiornamenti, unita dove dice il modello' : 'nome semplice: unita nel suo ramo'), { timeout: 120000 }, async t => {
    const E = setup(t);
    await start(E);
    sh(E.repo, 'branch', 'rel');
    if (kind === 'tag') sh(E.repo, 'tag', 'rel');
    const main0 = sh(E.repo, 'rev-parse', 'main');
    const T = await newTask(E, 'Feature');
    E.regEdit(j => { j.tasks.find(y => y.id === T.id).base = 'rel'; });
    await E.refresh();
    const base0 = (E.task(T.id) || {}).base;
    await done(E, T);
    await sleep(3000);
    const n0 = E.f.posted.filter(x => x.type === 'model').length;
    await sleep(3000); // nessun aggiornamento chiesto dal test
    const n1 = E.f.posted.filter(x => x.type === 'model').length;
    assert.ok(n1 - n0 < 5, 'aggiornamenti continui senza stimoli: ' + (n1 - n0));
    await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita');
    assert.strictEqual(E.regTask(T.id).mergedInto, base0, 'unita nel ramo che mostra il modello');
    assert.strictEqual(base0, kind === 'tag' ? 'main' : 'rel');
    if (kind !== 'tag') assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'main fermo');
    assert.ok(!(await autostops(E, T.id)).some(e => /ramo di destinazione/.test(e.text || '')), 'nessuna fermata per un cambio di ramo che non c\'è');
  });
}

// C18R2-A: la task segue il ramo principale; durante la verifica il ramo principale diventa «rel», che ha anche un tag
// omonimo. Il ramo principale si cerca solo fra i rami (come chosenBase e mainBranch): il cambio si vede, niente unione
// in main, poi unita in rel. Senza tag: lo stesso.
for (const kind of ['tag', 'plain']) {
  test('M02-43' + (kind === 'tag' ? '' : 'b') + ' ramo principale cambiato durante la verifica in «rel»' + (kind === 'tag' ? ', che ha anche un tag omonimo' : '') + ': niente unione in main, poi unita in rel', { timeout: 240000 }, async t => {
    const E = setup(t);
    await start(E);
    sh(E.repo, 'branch', 'rel');
    if (kind === 'tag') sh(E.repo, 'tag', 'rel');
    const main0 = sh(E.repo, 'rev-parse', 'main');
    const T = await newTask(E, 'Feature');
    E.regEdit(j => { delete j.tasks.find(y => y.id === T.id).base; });
    await E.refresh();
    assert.strictEqual(E.task(T.id).base, 'main');
    const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: async () => { const s = await S.loadSettings(E.repo); await S.saveSettings(E.repo, { ...s, baseBranch: 'rel' }); } });
    await done(E, T);
    await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita');
    assert.ok(h.fired, 'il cambio è avvenuto durante la verifica');
    assert.strictEqual(E.regTask(T.id).mergedInto, 'rel', 'unita nel ramo principale di adesso');
    assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'main fermo');
    assert.ok((await autostops(E, T.id)).some(e => /ramo di destinazione è cambiato: adesso è «rel»/.test(e.text || '')), 'prima, niente unione nel ramo di prima');
  });
}

// C18R2-B: ramo della task «stash» con refs/stash presente: il modello (nomi brevi di for-each-ref: «heads/stash») non lo
// riconosce e usa main, il disco dice stash. Durante la valutazione il disco si confronta con la propria lettura
// iniziale, non con il modello: nessun giro, nessuna fermata, unita dove dice il modello.
test('M02-44 ramo della task che il modello e il disco leggono diversamente (stash con refs/stash): nessun giro, unita dove dice il modello', { timeout: 120000 }, async t => {
  const E = setup(t);
  await start(E);
  sh(E.repo, 'branch', 'stash');
  sh(E.repo, 'update-ref', 'refs/stash', 'HEAD');
  const T = await newTask(E, 'Feature');
  E.regEdit(j => { j.tasks.find(y => y.id === T.id).base = 'stash'; });
  await E.refresh();
  const base0 = (E.task(T.id) || {}).base;
  assert.strictEqual(base0, 'main', 'il modello non riconosce il ramo');
  await done(E, T);
  await sleep(3000);
  const n0 = E.f.posted.filter(x => x.type === 'model').length;
  await sleep(3000); // nessun aggiornamento chiesto dal test
  const n1 = E.f.posted.filter(x => x.type === 'model').length;
  assert.ok(n1 - n0 < 5, 'aggiornamenti continui senza stimoli: ' + (n1 - n0));
  await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita');
  assert.strictEqual(E.regTask(T.id).mergedInto, base0, 'unita nel ramo che mostra il modello');
  assert.ok(!(await autostops(E, T.id)).some(e => /ramo di destinazione/.test(e.text || '')), 'nessuna fermata per un cambio di ramo che non c\'è');
});

// C19R2: il ramo proprio della task ha un nome breve ambiguo per git (tag omonimo, refs/stash per «stash», un remoto
// omonimo con HEAD; anche lungo startedFrom): for-each-ref lo scrive «heads/X», il modello lo ignora e la task segue il
// ramo principale. destinationNow lo legge allo stesso modo (per costruzione): il ramo principale cambiato durante la
// verifica si vede, niente unione in main, poi unita in develop. plainctl: nessun ramo X, lo stesso.
for (const kind of ['tag', 'stash', 'remote', 'plainctl']) {
  test('M02-45 ' + kind + ': ramo proprio con nome breve ambiguo, ramo principale cambiato durante la verifica: niente unione in main, poi in develop', { timeout: 240000 }, async t => {
    const E = setup(t);
    await start(E);
    sh(E.repo, 'branch', 'develop');
    const own = kind === 'stash' ? 'stash' : 'rel';
    if (kind !== 'plainctl') sh(E.repo, 'branch', own);
    if (kind === 'tag') sh(E.repo, 'tag', own);
    if (kind === 'stash') sh(E.repo, 'update-ref', 'refs/stash', 'HEAD');
    if (kind === 'remote') sh(E.repo, 'update-ref', 'refs/remotes/rel/HEAD', 'HEAD');
    const main0 = sh(E.repo, 'rev-parse', 'main');
    const T = await newTask(E, 'Feature');
    E.regEdit(j => { j.tasks.find(y => y.id === T.id).base = own; });
    await E.refresh();
    assert.strictEqual((E.task(T.id) || {}).base, 'main', 'il modello segue il ramo principale');
    const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: async () => { const s = await S.loadSettings(E.repo); await S.saveSettings(E.repo, { ...s, baseBranch: 'develop' }); } });
    await done(E, T);
    await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita');
    assert.ok(h.fired, 'il cambio è avvenuto durante la verifica');
    assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'main fermo');
    assert.strictEqual(E.regTask(T.id).mergedInto, 'develop');
  });
}
test('M02-45b catena startedFrom con tag omonimo, ramo principale cambiato durante la verifica: niente unione in main', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  sh(E.repo, 'branch', 'develop'); sh(E.repo, 'branch', 'rel'); sh(E.repo, 'tag', 'rel');
  const main0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, 'Feature');
  E.regEdit(j => { const x = j.tasks.find(y => y.id === T.id); delete x.base; x.startedFrom = 'ghost-a'; j.tasks.push({ id: 'ghost-a', title: 'A', base: 'rel', merged: true, mergedInto: 'rel' }); });
  await E.refresh();
  assert.strictEqual((E.task(T.id) || {}).base, 'main');
  const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: async () => { const s = await S.loadSettings(E.repo); await S.saveSettings(E.repo, { ...s, baseBranch: 'develop' }); } });
  await done(E, T);
  await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita');
  assert.ok(h.fired);
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'main fermo');
  assert.strictEqual(E.regTask(T.id).mergedInto, 'develop');
});
// Un disaccordo fra il disco e il modello che destinationNow non sa leggere (qui simulato: il modello non vede il ramo
// principale scelto): durante la valutazione il disco si confronta con la propria lettura iniziale, non con il modello.
// Nessun giro di aggiornamenti, nessuna fermata, unita dove dice il modello.
test('M02-44b disaccordo fra disco e modello (simulato): nessun giro, unita dove dice il modello', { timeout: 120000 }, async t => {
  const E = setup(t);
  await start(E);
  sh(E.repo, 'branch', 'develop');
  const T = await newTask(E, 'Feature');
  E.regEdit(j => { delete j.tasks.find(y => y.id === T.id).base; });
  const orig = G.mainBranch;
  G.mainBranch = async () => 'main';
  restores.push(() => { G.mainBranch = orig; });
  const s = await S.loadSettings(E.repo); await S.saveSettings(E.repo, { ...s, baseBranch: 'develop' });
  await E.refresh();
  assert.strictEqual((E.task(T.id) || {}).base, 'main', 'il modello non vede il ramo scelto');
  await done(E, T);
  await sleep(3000);
  const n0 = E.f.posted.filter(x => x.type === 'model').length;
  await sleep(3000); // nessun aggiornamento chiesto dal test
  const n1 = E.f.posted.filter(x => x.type === 'model').length;
  assert.ok(n1 - n0 < 5, 'aggiornamenti continui senza stimoli: ' + (n1 - n0));
  await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita');
  assert.strictEqual(E.regTask(T.id).mergedInto, 'main', 'unita nel ramo che mostra il modello');
  assert.ok(!(await autostops(E, T.id)).some(e => /ramo di destinazione/.test(e.text || '')), 'nessuna fermata per un cambio di ramo che non c\'è');
});

// C20R2: il ramo di destinazione nella verifica si calcola con le stesse regole e le stesse domande a git del pannello
// (destinationOf, mainSteps): su un insieme di casi in cui il nome breve di git è ambiguo o sorprendente, le due
// risposte sono uguali per costruzione.
test('M02-46 il ramo di destinazione della verifica è quello del pannello (tag, stash, remoti, config, nomi con /, maiuscole)', { timeout: 120000 }, async t => {
  const E = setup(t);
  await start(E, { dev: false });
  await newTask(E, 'Feature'); // il registro delle task c'è
  for (const b of ['develop', 'rel', 'rel2', 'stash', 'rr', 'rx', 'config', 'feat/x', 'Upper', 'HEADX']) sh(E.repo, 'branch', b);
  sh(E.repo, 'tag', 'rel');
  sh(E.repo, 'tag', 'Rel2'); // solo le maiuscole diverse: conta su un disco che non le distingue
  sh(E.repo, 'update-ref', 'refs/stash', 'HEAD');
  sh(E.repo, 'update-ref', 'refs/remotes/rr/HEAD', 'HEAD');
  sh(E.repo, 'update-ref', 'refs/remotes/rx', 'HEAD');
  const bases = ['rel', 'rel2', 'stash', 'rr', 'rx', 'config', 'feat/x', 'Upper', 'upper', 'HEADX', 'nope', null];
  E.regEdit(j => {
    bases.forEach((b, i) => j.tasks.push({ id: 'g' + i, title: 'G' + i, ...(b ? { base: b } : {}), merged: true }));
    j.tasks.push({ id: 'chain', title: 'C', startedFrom: 'g0', merged: true });
  });
  const settingsF = path.join(E.common, 'maat-studio', 'settings.json');
  const ids = [...bases.map((b, i) => 'g' + i), 'chain'];
  let checked = 0;
  for (const chosen of [undefined, 'develop', 'rel', 'Develop', 'stash', 'nope']) {
    const s = await S.loadSettings(E.repo); if (chosen === undefined) delete s.baseBranch; else s.baseBranch = chosen;
    await S.saveSettings(E.repo, s);
    const pr = await M.collectProject(E.repo, { simulateMerges: false });
    const reg = JSON.parse(fs.readFileSync(E.regFile, 'utf8')), set = JSON.parse(fs.readFileSync(settingsF, 'utf8'));
    for (const id of ids) {
      const model = pr.tasks.find(x => x.id === id).base;
      const now = M.destinationNowSync(E.repo, reg, reg.tasks.find(x => x.id === id), set);
      assert.strictEqual(now, model, `ramo principale ${chosen}, task ${id}: verifica «${now}», pannello «${model}»`);
      checked++;
    }
  }
  assert.strictEqual(checked, 6 * ids.length);
});

// C20R2-A: su un disco che non distingue le maiuscole, il ramo «rel» con il tag «Rel»: git trova refs/tags/rel e lo scrive
// «heads/rel», il pannello fa seguire alla task il ramo principale. Cambiato durante la verifica: niente unione in main.
// config: git non conta $GIT_DIR/config come un ref, la task si unisce nel suo ramo «config».
const caseInsensitive = (() => { const d = fs.mkdtempSync(path.join(ROOT, 'case-')); fs.writeFileSync(path.join(d, 'A'), ''); return fs.existsSync(path.join(d, 'a')); })();
for (const kind of ['tagcase', 'config']) {
  test('M02-47 ' + kind + ': ramo proprio della task, ramo principale cambiato durante la verifica', { timeout: 240000, skip: kind === 'tagcase' && !caseInsensitive ? 'il disco distingue le maiuscole' : false }, async t => {
    const E = setup(t);
    await start(E);
    sh(E.repo, 'branch', 'develop');
    const own = kind === 'config' ? 'config' : 'rel';
    sh(E.repo, 'branch', own);
    if (kind === 'tagcase') sh(E.repo, 'tag', 'Rel');
    const main0 = sh(E.repo, 'rev-parse', 'main');
    const T = await newTask(E, 'Feature');
    E.regEdit(j => { j.tasks.find(y => y.id === T.id).base = own; });
    await E.refresh();
    assert.strictEqual((E.task(T.id) || {}).base, kind === 'config' ? 'config' : 'main');
    const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: async () => { const s = await S.loadSettings(E.repo); await S.saveSettings(E.repo, { ...s, baseBranch: 'develop' }); } });
    await done(E, T);
    await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita');
    assert.ok(h.fired, 'il cambio è avvenuto durante la verifica');
    assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'main fermo');
    assert.strictEqual(E.regTask(T.id).mergedInto, kind === 'config' ? 'config' : 'develop');
    if (kind === 'config') assert.ok(!(await autostops(E, T.id)).some(e => /ramo di destinazione/.test(e.text || '')), 'nessuna fermata con un motivo falso');
  });
}

// M02-48/49 (0.19.6, dalla prova C21R2-N della revisione del ciclo 21 e dalla revisione della 0.19.6): git che non
// risponde alla lettura del ramo di destinazione. Nel dubbio la verifica si ferma: nessuna unione finché git non risponde,
// il motivo nel pannello («riprova da sola») e nel registro degli eventi una volta sola; poi si riprova dopo la pausa
// degli stop temporanei e si unisce nel ramo giusto (mai una fermata per sempre, mai una valutazione a ogni aggiornamento).
const MUTE = () => { throw new Error('git non risponde (finto)'); };
const MUTE_RE = /git non risponde/;
const amView = (E, id) => { const am = lastModel(E.f).projects[0].autoMerge || {}; return { warned: (am.warned || {})[id] || '', later: (am.later || []).includes(id) }; };
test('M02-48 dopo: git muto durante la verifica, ramo principale cambiato: nessuna unione in main, il motivo una volta; git di nuovo vivo ⇒ unita in develop', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  sh(E.repo, 'branch', 'develop');
  const main0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, 'Feature');
  E.regEdit(j => { delete j.tasks.find(y => y.id === T.id).base; });
  await E.refresh();
  const orig = G.mainBranchSync; restores.push(() => { G.mainBranchSync = orig; });
  const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: async () => { const s = await S.loadSettings(E.repo); await S.saveSettings(E.repo, { ...s, baseBranch: 'develop' }); G.mainBranchSync = MUTE; } });
  await done(E, T);
  await E.wait(async () => (await autostops(E, T.id)).some(e => MUTE_RE.test(e.text || '')), 'fermata con il motivo «git non risponde»');
  assert.ok(h.fired, 'git è diventato muto durante la verifica');
  for (let i = 0; i < 6; i++) { await sleep(300); await E.refresh(); }
  assert.ok(!(E.regTask(T.id) || {}).merged, 'non unita finché git non risponde');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'main fermo');
  assert.strictEqual((await autostops(E, T.id)).filter(e => MUTE_RE.test(e.text || '')).length, 1, 'il motivo nel registro degli eventi una volta sola');
  const v = amView(E, T.id);
  assert.ok(MUTE_RE.test(v.warned) && v.later, 'nel pannello: riprova da sola, con il motivo ' + JSON.stringify(v));
  G.mainBranchSync = orig;
  await sleep(4200); await E.refresh();
  await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita quando git risponde di nuovo');
  assert.strictEqual(E.regTask(T.id).mergedInto, 'develop');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'main fermo');
});

test('M02-48 sempre: git muto fin dall\'inizio: nessuna unione, il motivo nel pannello una volta; git di nuovo vivo ⇒ unita', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const main0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, 'Feature');
  const orig = G.mainBranchSync; restores.push(() => { G.mainBranchSync = orig; });
  let calls = 0; G.mainBranchSync = (...a) => { calls++; return MUTE(...a); };
  await done(E, T);
  await E.wait(async () => (await autostops(E, T.id)).some(e => MUTE_RE.test(e.text || '')), 'fermata con il motivo «git non risponde»');
  await E.refresh();
  { const v = amView(E, T.id); assert.ok(MUTE_RE.test(v.warned) && v.later, 'nel pannello: riprova da sola, con il motivo ' + JSON.stringify(v)); }
  const c0 = calls, t0 = Date.now();
  for (let i = 0; i < 8; i++) { await sleep(50); await E.refresh(); }
  // al più una valutazione per pausa degli stop temporanei (4 s nei test), non una per aggiornamento (20)
  const most = 2 + Math.floor((Date.now() - t0) / 4000);
  assert.ok(calls - c0 <= most, `nessuna lettura sincrona a ogni aggiornamento: ${calls - c0} > ${most}`);
  assert.ok(!(E.regTask(T.id) || {}).merged, 'non unita finché git non risponde');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'main fermo');
  assert.strictEqual((await autostops(E, T.id)).length, 1, 'il motivo nel registro degli eventi una volta sola');
  G.mainBranchSync = orig;
  await sleep(4200); await E.refresh();
  await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita quando git risponde di nuovo');
  assert.strictEqual(E.regTask(T.id).mergedInto, 'main');
});

// M02-49 (revisione della 0.19.6, REV196-A): git non risponde alla prima domanda della valutazione (le cartelle del
// registro e degli agenti), poi risponde di nuovo. Prima la valutazione proseguiva senza il ramo letto all'inizio e il
// cambio del ramo principale durante la verifica (modello non ancora aggiornato) passava inosservato.
for (const fail of [true, false]) test(`M02-49${fail ? '' : ' controllo (git sempre vivo)'}: git muto alla prima domanda della valutazione, ramo principale cambiato durante la verifica: nessuna unione in main`, { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  sh(E.repo, 'branch', 'develop');
  const main0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, 'Feature');
  E.regEdit(j => { delete j.tasks.find(y => y.id === T.id).base; });
  await E.refresh();
  const h0 = { fired: !fail };
  if (fail) {
    const origAD = CP.agentDir; restores.push(() => { CP.agentDir = origAD; });
    CP.agentDir = function (...a) {
      const lim = Error.stackTraceLimit; Error.stackTraceLimit = 80; const st = String(new Error().stack); Error.stackTraceLimit = lim;
      // la prima chiamata da autoMergeNow (quella all'inizio della valutazione: viene prima del gate), una volta sola
      if (!h0.fired && /at (?:async )?autoMergeNow \(/.test(st) && !/autoMergeRevoked/.test(st)) { h0.fired = true; return Promise.reject(new Error('git non risponde (finto)')); }
      return origAD.apply(this, a);
    };
  }
  const origMB = G.mainBranch; restores.push(() => { G.mainBranch = origMB; });
  // il modello non sa ancora del cambio: decide la lettura sincrona dal disco. Si aggiorna appena la verifica si ferma per
  // il cambio (alla scrittura dell'evento, prima della rivalutazione: ordine deterministico)
  const origLE = S.logEvent; restores.push(() => { S.logEvent = origLE; });
  S.logEvent = (repo, ev, ...a) => { if (ev && ev.type === 'autostop' && /ramo di destinazione/.test(JSON.stringify(ev))) G.mainBranch = origMB; return origLE(repo, ev, ...a); };
  const h = hook(G, 'foreignCommits', { inside: IN_CHECK, act: async () => { const s = await S.loadSettings(E.repo); await S.saveSettings(E.repo, { ...s, baseBranch: 'develop' }); G.mainBranch = async () => 'main'; } });
  await done(E, T);
  if (fail) {
    await E.wait(async () => (await autostops(E, T.id)).some(e => MUTE_RE.test(e.text || '')), 'fermata con il motivo «git non risponde»');
    assert.ok(h0.fired, 'la prima domanda a git è fallita');
    assert.ok(!h.fired, 'nessuna verifica senza il ramo letto all\'inizio');
    await sleep(4200); await E.refresh();
  }
  // la verifica vede il cambio (lettura sincrona dal disco) e si ferma: niente unione nel ramo di prima
  await E.wait(async () => h.fired && (await autostops(E, T.id)).some(e => /ramo di destinazione è cambiato/.test(e.text || '')), 'fermata: ramo di destinazione cambiato');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'main fermo: la task non va unita nel ramo vecchio');
  // poi il modello si aggiorna e la task si unisce nel ramo nuovo
  await E.refresh();
  await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita nel ramo nuovo');
  assert.strictEqual(E.regTask(T.id).mergedInto, 'develop');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'main fermo');
});

// M02-50 (revisione 2 della 0.19.6, REV2-A): git che risponde alla lettura all'inizio di ogni valutazione e non a quella
// durante la verifica (lento al limite dei 3 s). Il motivo nell'output e nel registro degli eventi una volta sola per la
// serie di tentativi, mai una unione.
test('M02-50 git che risponde all\'inizio e non durante la verifica: nessuna unione, il motivo nel registro una volta sola', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const main0 = sh(E.repo, 'rev-parse', 'main');
  const T = await newTask(E, 'Feature');
  const orig = G.mainBranchSync; restores.push(() => { G.mainBranchSync = orig; });
  let mute = 0;
  G.mainBranchSync = function (...a) {
    const lim = Error.stackTraceLimit; Error.stackTraceLimit = 80; const st = String(new Error().stack); Error.stackTraceLimit = lim;
    if (/autoMergeRevokedNow/.test(st)) { mute++; throw new Error('git non risponde (finto)'); }
    return orig.apply(this, a);
  };
  await done(E, T);
  await E.wait(async () => (await autostops(E, T.id)).some(e => MUTE_RE.test(e.text || '')), 'prima fermata «git non risponde»');
  const m0 = mute;
  for (let i = 0; i < 3; i++) { await sleep(4300); await E.refresh(); await sleep(800); await E.refresh(); }
  assert.ok(mute > m0, 'altri tentativi fatti dopo la prima fermata: ' + (mute - m0));
  assert.ok(!(E.regTask(T.id) || {}).merged, 'non unita');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), main0, 'main fermo');
  assert.strictEqual((await autostops(E, T.id)).filter(e => MUTE_RE.test(e.text || '')).length, 1, 'il motivo nel registro degli eventi una volta sola');
  G.mainBranchSync = orig;
  await sleep(4200); await E.refresh();
  await E.wait(() => !!(E.regTask(T.id) || {}).merged, 'unita quando git risponde di nuovo');
});

// M02-51 (revisione 3 della 0.19.6): una serie nuova di tentativi dopo una nuova richiesta (unione automatica spenta e
// riaccesa, punto di arrivo fatta → DEV) riscrive il motivo «git non risponde» nell'output e nel registro degli eventi.
for (const how of ['cfg', 'stop']) test(`M02-51 ${how} git sempre muto: serie nuova dopo ${how === 'cfg' ? 'l\'unione automatica spenta e riaccesa' : 'fatta → DEV dal pannello'}, il motivo nel registro di nuovo`, { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, 'Feature', how === 'stop' ? 'done' : undefined);
  const orig = G.mainBranchSync; restores.push(() => { G.mainBranchSync = orig; });
  let calls = 0; G.mainBranchSync = (...a) => { calls++; return MUTE(...a); };
  await done(E, T);
  if (how === 'stop') await setStop(E, T, 'dev');
  await E.wait(async () => (await autostops(E, T.id)).some(e => MUTE_RE.test(e.text || '')), 'prima fermata «git non risponde»');
  await sleep(300); await E.refresh();
  const n1 = (await autostops(E, T.id)).filter(e => MUTE_RE.test(e.text || '')).length;
  const c0 = calls;
  if (how === 'cfg') { off(E); await E.refresh(); await sleep(200); E.setCfg('autoMerge', true); }
  else { await setStop(E, T, 'done'); await sleep(200); await E.refresh(); await setStop(E, T, 'dev'); }
  await E.wait(async () => calls > c0 && (await autostops(E, T.id)).filter(e => MUTE_RE.test(e.text || '')).length > n1, 'il motivo nel registro anche per la serie nuova');
  assert.ok(!(E.regTask(T.id) || {}).merged, 'non unita');
  assert.ok(MUTE_RE.test(amView(E, T.id).warned), 'il motivo nel pannello');
});
