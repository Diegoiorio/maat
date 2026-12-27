'use strict';
require('./lang-it');
// 0.19.4, quarto ciclo: il ciclo test → correzione con i rossi già presenti sul ramo di unione, da capo a fondo.
// 1. la task contiene il ramo e con lei passano meno test (ne ha tolti): incerto «removed», nessun giro a Claude, niente
//    unione da sola, avviso col motivo;
// 2. la task è indietro rispetto al ramo (là sono arrivati altri test verdi): i passati non si confrontano, «già
//    presenti» e unione da sola come in 0.19.3;
// 3. stessi nomi, più falliti (peggiorata) e Claude non cambia il codice: lo stop dice «va peggio», non «su main passano»;
// 4. monorepo con più riepiloghi nella stessa uscita: i numeri non si confrontano, decidono i nomi (già presenti).
// Git vero, comandi di test veri (l'uscita dipende dai file), VS Code e Claude finti. Le prove «nessun giro» aspettano
// l'esito e poi ancora 1,5 secondi.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');

process.env.MAAT_STUDIO_AUTO_RETRY_MS = process.env.MAAT_STUDIO_AUTO_RETRY_MS || '300';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Il comando di test: un caso fallito «test_x» più un caso passato per ogni riga di casi.txt (togliere righe = togliere test)
// (MAAT-01) il rosso con il suo errore, come lo stampa il reporter spec di node: lo stesso da entrambe le parti
const RUNNER = "const n = require('fs').readFileSync('casi.txt', 'utf8').split('\\n').filter(Boolean).length; console.log('\\u2716 test_x'); console.log('  AssertionError: atteso 1, ricevuto 2'); console.log('# pass ' + n); console.log('# fail 1'); process.exitCode = 1;\n";
const casi = n => Array.from({ length: n }, (_, i) => 'caso ' + (i + 1)).join('\n') + '\n';

function setup(t, first) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-af194-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  for (const [k, v] of Object.entries(first)) fs.writeFileSync(path.join(repo, k), v);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  Object.assign(f.vscode._config, { autoTests: true, autoMerge: true, autoFixTests: true });
  const outText = [];
  f.vscode.window.createOutputChannel = () => ({ appendLine: l => outText.push(String(l) + '\n'), append: l => outText.push(String(l)), show() {}, dispose() {} });
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  t.after(() => { try { ext.deactivate(); } catch { /* finto */ } for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; for (const x of f.terminals) try { x.dispose(); } catch { /* chiuso */ } });
  // dopo la chiusura dell'estensione
  t.after(() => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* cartella temporanea */ } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const status = (wt, s) => fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify(s));
  const task = id => last(f).projects[0].tasks.find(x => x.id === id);
  const wait = async (ok, what, n = 600) => { for (let i = 0; i < n && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  // i giri di correzione: la richiesta scritta nel terminale della task, e l'evento «giro» nella cronologia
  const said = () => f.terminals.flatMap(x => x.sent).filter(x => /I test di questa task sono rossi/.test(x));
  const rounds = async () => (await S.readEvents(repo)).filter(e => e.type === 'testfix' && /giro/i.test(JSON.stringify(e)));
  const shown = re => f.shown.some(s => re.test(String(s)));
  return { root, repo, f, refresh, status, task, wait, said, rounds, shown, out: () => outText.join('') };
}
async function start(E) {
  await S.saveSettings(E.repo, { testCommand: 'node t.js' });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  await E.refresh();
}
async function newTask(E, title) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go' } });
  const t = last(E.f).projects[0].tasks.find(x => x.title === title);
  E.status(t.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  fs.writeFileSync(path.join(t.worktree, title.toLowerCase().replace(/\W+/g, '-') + '.txt'), title + '\n');
  return t;
}
const verdictOf = T => { try { return JSON.parse(fs.readFileSync(path.join(T.worktree, '.maat', 'studio', 'test-verdict.json'), 'utf8')); } catch { return null; } };

test('AF194-1: task aggiornata sul ramo, stessi rossi ma 37 passati invece di 40: nessun giro a Claude, non si unisce, avviso «ne passano meno»', { timeout: 180000 }, async t => {
  const E = setup(t, { 't.js': RUNNER, 'casi.txt': casi(40) });
  await start(E);
  const T = await newTask(E, 'Tolti');
  // la task toglie 3 test: con lei ne passano 37, il rosso è lo stesso del ramo
  fs.writeFileSync(path.join(T.worktree, 'casi.txt'), casi(37));
  const head = sh(E.repo, 'rev-parse', 'main');
  assert.strictEqual(sh(T.worktree, 'merge-base', '--is-ancestor', head, 'HEAD'), '', 'la task contiene il ramo');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.shown(/ne passano meno/) || E.said().length > 0, 'un esito: l\'avviso o un giro');
  await sleep(1500); await E.refresh();
  assert.deepStrictEqual(E.said(), [], 'giro di correzione mandato a Claude per dei test che sono gli stessi del ramo');
  assert.deepStrictEqual(await E.rounds(), [], 'evento «giro» nella cronologia');
  const warn = E.f.shown.find(s => /ne passano meno/.test(String(s)));
  assert.ok(warn, E.f.shown.join('\n'));
  assert.match(warn, /37 test passati invece di 40/);
  assert.notStrictEqual(E.task(T.id).st, 'merged', 'unita da sola');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main si è mosso');
  const v = verdictOf(T);
  assert.ok(v, 'verdetto salvato');
  assert.deepStrictEqual([v.kind, v.removed], ['uncertain', true], JSON.stringify(v));
});

test('AF194-2: task indietro rispetto al ramo (là arrivati altri test verdi): i passati non si confrontano, già presenti, si unisce da sola, nessun giro', { timeout: 180000 }, async t => {
  const E = setup(t, { 't.js': RUNNER, 'casi.txt': casi(40) });
  await start(E);
  const T = await newTask(E, 'Indietro');
  // dopo la partenza della task, su main arriva un commit con 3 test verdi in più
  fs.writeFileSync(path.join(E.repo, 'casi.txt'), casi(43));
  sh(E.repo, 'commit', '-q', '-am', 'altri test');
  const head = sh(E.repo, 'rev-parse', 'main');
  assert.throws(() => sh(T.worktree, 'merge-base', '--is-ancestor', head, 'HEAD'), 'la task non contiene il ramo');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged' || E.said().length > 0, 'un esito: unita o un giro');
  await sleep(1500); await E.refresh();
  assert.deepStrictEqual(E.said(), [], 'giro di correzione per rossi già presenti');
  assert.deepStrictEqual(await E.rounds(), [], 'evento «giro»');
  assert.strictEqual(E.task(T.id).st, 'merged');
  assert.match(E.out(), /Esito del confronto: gli stessi test falliscono anche su main/);
  assert.ok(E.f.posted.some(m => m.type === 'toast' && /gli stessi test falliscono anche su main senza la task/.test(m.text)), 'il «si prosegue» si dice');
  assert.ok(!E.shown(/ne passano meno/), 'nessun avviso «ne passano meno»');
});

test('AF194-3: stessi nomi, più falliti con la task, Claude non cambia il codice: lo stop dice «va peggio che su main», non «su main passano»', { timeout: 180000 }, async t => {
  const one = "console.log('not ok 1 - somma'); console.log('# pass 12'); console.log('# fail 1'); process.exit(1);\n";
  const three = "console.log('not ok 1 - somma'); console.log('not ok 2 - somma'); console.log('not ok 3 - somma'); console.log('# pass 12'); console.log('# fail 3'); process.exit(1);\n";
  const E = setup(t, { 't.js': one });
  await start(E);
  const T = await newTask(E, 'Peggio');
  fs.writeFileSync(path.join(T.worktree, 't.js'), three);
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  // giro 1: peggiorata, quindi della task: la richiesta va a Claude
  await E.wait(() => E.said().length === 1, 'giro 1 chiesto a Claude');
  const v = verdictOf(T);
  assert.deepStrictEqual([v && v.kind, v && v.worse], ['new', true], JSON.stringify(v));
  assert.match(v.fresh.join(' '), /3 falliti invece di 1/);
  // Claude chiude il turno senza cambiare il codice
  E.status(T.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.shown(/Claude non ha cambiato il codice/), 'lo stop');
  const msg = E.f.shown.find(s => /Claude non ha cambiato il codice/.test(String(s)));
  assert.match(msg, /con la task la suite va peggio che su main/, msg);
  assert.doesNotMatch(msg, /falliscono solo con la task|su main passano/, msg);
  assert.match(msg, /3 falliti invece di 1/);
  assert.strictEqual(E.said().length, 1, 'nessun altro giro');
  assert.notStrictEqual(E.task(T.id).st, 'merged');
});

// Le uscite di un monorepo (pnpm -r, turbo): un riepilogo per pacchetto, in ordine variabile. La task e il ramo hanno lo
// stesso test rosso; i numeri dell'ultimo riepilogo sono di un pacchetto solo e non devono decidere.
async function monorepo(t, base, mine) {
  const lines = a => a.map(l => `console.log(${JSON.stringify(l)});`).join(' ') + ' process.exit(1);\n';
  const E = setup(t, { 't.js': lines(base) });
  await start(E);
  const T = await newTask(E, 'Monorepo');
  fs.writeFileSync(path.join(T.worktree, 't.js'), lines(mine));
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged' || E.said().length > 0, 'un esito: unita o un giro');
  await sleep(1500); await E.refresh();
  assert.deepStrictEqual(E.said(), [], 'giro di correzione per rossi già presenti (i numeri di un pacchetto solo hanno deciso)');
  assert.deepStrictEqual(await E.rounds(), [], 'evento «giro»');
  assert.match(E.out(), /Esito del confronto: gli stessi test falliscono anche su main/);
  assert.strictEqual(E.task(T.id).st, 'merged');
}

// Quinto ciclo: i riepiloghi si sommano (l'ordine dei pacchetti non conta); stessi numeri per pacchetto in ordine diverso
// e gli stessi nomi: già presenti.
test('AF194-4: monorepo, pacchetti finiti in ordine diverso, stessi numeri e stessi nomi falliti: già presenti, si unisce da sola, nessun giro', { timeout: 180000 }, async t => {
  await monorepo(t,
    ['\u2716 test_x', '  Error: boom', 'packages/b: Tests  1 failed | 4 passed', 'packages/a: Tests  50 passed'],
    ['packages/a: Tests  50 passed', '\u2716 test_x', '  Error: boom', 'packages/b: Tests  1 failed | 4 passed']);
});

// (D13) il numero del pacchetto b è quello di vitest («Tests  1 failed (1)»): una riga «1 failed» da sola è di un runner
// di cui non si leggono i nomi (playwright) e renderebbe il confronto incerto
test('AF194-4b: monorepo con un numero per pacchetto («50 passed», «1 failed») in ordine diverso: già presenti', { timeout: 180000 }, async t => {
  await monorepo(t,
    ['\u2716 test_x', '  Error: boom', 'packages/b: Tests  1 failed (1)', 'packages/a: Tests  50 passed'],
    ['packages/a: Tests  50 passed', '\u2716 test_x', '  Error: boom', 'packages/b: Tests  1 failed (1)']);
});
// il verso del controllo «la task contiene il ramo» (merge-base --is-ancestor <base> HEAD): con un commit della task
// sopra la base il verso giusto dice sì, quello rovesciato no (e i passati non si confronterebbero più)
test('AF194-5: task con un suo commit sopra il ramo, stessi rossi ma 37 passati invece di 40: incerto, nessun giro, non si unisce', { timeout: 180000 }, async t => {
  const E = setup(t, { 't.js': RUNNER, 'casi.txt': casi(40) });
  await start(E);
  const T = await newTask(E, 'Tolti e salvati');
  fs.writeFileSync(path.join(T.worktree, 'casi.txt'), casi(37));
  sh(T.worktree, 'add', '-A'); sh(T.worktree, 'commit', '-q', '-m', 'toglie tre casi');
  const head = sh(E.repo, 'rev-parse', 'main');
  assert.notStrictEqual(sh(T.worktree, 'rev-parse', 'HEAD'), head, 'la task ha un suo commit');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.shown(/ne passano meno/) || E.said().length > 0 || E.task(T.id).st === 'merged', 'un esito');
  await sleep(1500); await E.refresh();
  assert.notStrictEqual(E.task(T.id).st, 'merged', 'unita da sola con meno test passati');
  assert.deepStrictEqual(E.said(), [], 'giro di correzione mandato a Claude');
  const v = verdictOf(T);
  assert.deepStrictEqual([v && v.kind, v && v.removed], ['uncertain', true], JSON.stringify(v));
});

// Settimo ciclo (D7): i numeri della task vengono da tutta l'uscita, come quelli del riferimento. Il pacchetto che
// finisce per primo ha un fallito nuovo e i log dell'altro lo spingono fuori dalla coda: non è «già presente».
test('AF194-6 (D7-B1): monorepo con molti log, il fallito nuovo del primo pacchetto esce dalla coda: non si unisce da sola', { timeout: 180000 }, async t => {
  const prog = first => `const log = s => process.stdout.write(s + '\\n');\n${first}\nfor (let i = 0; i < 400; i++) log('p2: debug ' + 'x'.repeat(60) + ' ' + i);\nlog('\\u2716 test_old'); log('p2: Tests  1 failed | 99 passed');\nprocess.exitCode = 1;\n`;
  const E = setup(t, { 't.js': prog("log('p1: Tests  1 passed');") });
  await start(E);
  const T = await newTask(E, 'Monorepo lungo');
  fs.writeFileSync(path.join(T.worktree, 't.js'), prog("log('\\u2716 test_new'); log('p1: Tests  1 failed');").replace('99 passed', '101 passed'));
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged' || E.said().length > 0 || /Esito del confronto/.test(E.out()), 'un esito');
  await sleep(1500); await E.refresh();
  assert.notStrictEqual(E.task(T.id).st, 'merged', 'unita con un test rotto uscito dalla coda');
  assert.doesNotMatch(E.out(), /Esito del confronto: gli stessi test falliscono anche su main/);
});
