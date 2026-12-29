'use strict';
require('./lang-it');
// 0.19.4: i collegamenti delle correzioni, provati da capo a fondo. Ogni test fallisce se il collegamento si stacca
// (l'unione automatica che non passa expectTree/expectBase, «Unisci tutte» che salta la prova del commit unito, «Unisci»
// che non riverifica i commit estranei, la pulizia all'avvio che non parte...). Git vero, comandi di test veri, VS Code e
// Claude finti; si guardano la storia e i file di main, il registro delle pubblicazioni su DEV, gli avvisi e l'uscita.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const G = require('../lib/git');
const A = require('../lib/actions');
const AT = require('../lib/attribution');

// i nuovi tentativi dell'unione automatica (codice cambiato, ramo occupato) senza aspettare 15 secondi
process.env.MAAT_STUDIO_AUTO_RETRY_MS = process.env.MAAT_STUDIO_AUTO_RETRY_MS || '300';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// again: un secondo avvio dell'estensione sullo stesso repository (come dopo «Reload Window»)
function setup(t, config = {}, again = null) {
  const root = again ? again.root : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-wiring-')));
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
  // l'uscita di Maat Studio («Mostra l'uscita»): qui si legge il motivo detto per esteso
  const outText = [];
  f.vscode.window.createOutputChannel = () => ({ appendLine: l => outText.push(String(l) + '\n'), append: l => outText.push(String(l)), show() {}, dispose() {} });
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
  const wait = async (ok, what, n = 600) => { for (let i = 0; i < n && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  const out = () => outText.join('');
  return { root, repo, f, answers, refresh, status, cmd, pubs, task, wait, close, out };
}
async function start(E, { tests = 'node t.js', dev = true } = {}) {
  await S.saveSettings(E.repo, { ...(tests ? { testCommand: tests } : {}) });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  if (dev) await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: E.cmd, url: '' } });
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
const shownAny = (E, re) => E.f.shown.some(s => re.test(String(s)));
const mainFiles = E => sh(E.repo, 'ls-tree', '-r', '--name-only', 'main').split('\n');

// ---------- 1. l'unione automatica unisce solo il codice provato (expectTree / expectBase) ----------

test('WIRING-1: un file scritto nella task subito dopo la riverifica non entra in main senza test', { timeout: 180000 }, async t => {
  const E = setup(t);
  await start(E, { dev: false });
  const T = await newTask(E, 'Provata');
  const extra = path.join(T.worktree, 'non-provato.txt');
  // la riverifica sotto i lucchetti passa; subito dopo, prima del commit e dell'unione, qualcosa scrive nella cartella
  const orig = A.mergeTask;
  let written = 0;
  A.mergeTask = (repo, id, check, opts) => orig(repo, id, check && (async () => {
    const why = await check();
    if (!why && !written) { written = Date.now(); fs.writeFileSync(extra, 'mai provato\n'); }
    return why;
  }), opts);
  t.after(() => { A.mergeTask = orig; });
  const head = sh(E.repo, 'rev-parse', 'main');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => written > 0, 'l\'unione automatica arriva alla riverifica');
  // qualche secondo per i nuovi tentativi (unita dopo nuovi test sul codice con il file, oppure ferma): mai il file
  // entrato senza una corsa che l'abbia visto. Oggi la task resta «fatta» con i test scaduti, main fermo.
  for (let i = 0; i < 60 && E.task(T.id).st !== 'merged'; i++) { await sleep(100); await E.refresh(); }
  const runs = await S.testRuns(E.repo, T.id);
  const testedAfter = runs.some(r => (r.at || 0) > written);
  if (mainFiles(E).includes('non-provato.txt')) assert.ok(testedAfter, 'in main è entrato un file che nessun test ha visto (unito il codice cambiato dopo la riverifica)');
  // il primo tentativo non tocca main: il commit d'unione, se c'è, viene dopo una nuova corsa dei test
  if (sh(E.repo, 'rev-parse', 'main') !== head) assert.ok(testedAfter, 'main si è mosso senza test sul codice nuovo');
  else assert.notStrictEqual(E.task(T.id).testState, 'fresh', 'non unita: l\'esito dei test non copre più il codice con il file');
});

// ---------- 2. «Unisci tutte» → prova del commit unito prima di DEV (deployAfterManual) ----------

const RUNNER = "const fs=require('fs');let bad=0;for(const f of fs.readdirSync('checks').sort()){try{require('./checks/'+f);console.log('ok '+f)}catch(e){bad++;console.log('\\u2716 '+f)}}if(bad)process.exit(1);console.log(fs.readdirSync('checks').length+' passed');\n";
function base(E) {
  fs.writeFileSync(path.join(E.repo, 't.js'), RUNNER);
  fs.writeFileSync(path.join(E.repo, 'v.js'), 'module.exports = () => 1;\n');
  fs.mkdirSync(path.join(E.repo, 'checks'));
  fs.writeFileSync(path.join(E.repo, 'checks', 'base.js'), "if (require('../v.js')() !== 1) throw new Error('v');\n");
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'controlli');
}
// la prima entra da sola (main va avanti), la seconda, verde da sola, la unisci con «Unisci tutte»
async function viaMergeAll(E, compatible) {
  base(E);
  await start(E);
  const P = await newTask(E, 'Prima');
  const Q = await newTask(E, 'Seconda');
  fs.writeFileSync(path.join(P.worktree, 'v.js'), 'module.exports = () => 2;\n');
  fs.writeFileSync(path.join(P.worktree, 'checks', 'base.js'), "if (require('../v.js')() !== 2) throw new Error('v');\n");
  fs.writeFileSync(path.join(Q.worktree, 'checks', 'q.js'), compatible ? "if (typeof require('../v.js') !== 'function') throw new Error('q');\n" : "if (require('../v.js')() !== 1) throw new Error('q');\n");
  E.status(P.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(P.id).st === 'merged', 'la prima entra da sola');
  await E.wait(() => E.pubs().length === 1, 'DEV per la prima');
  E.f.vscode._config.autoMerge = false;
  E.status(Q.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(Q.id).testState === 'fresh' && E.task(Q.id).lastTest.ok, 'la seconda da sola è verde');
  E.answers.push({ match: /^Unire 1 task in main/, reply: 'Unisci tutte' });
  await E.f.send({ type: 'action', action: 'mergeAll', project: E.repo });
  await E.wait(() => E.task(Q.id).st === 'merged', 'unita con «Unisci tutte»');
  return { P, Q };
}

test('WIRING-2: «Unisci tutte» su main andato avanti, insieme rosse: DEV non parte, avviso con «Pubblica su DEV…»', { timeout: 240000 }, async t => {
  const E = setup(t);
  await viaMergeAll(E, false);
  const warned = () => shownAny(E, /il commit unito \(\w+\) non ha superato i test: DEV non parte da solo/);
  await E.wait(() => warned() || E.pubs().length > 1, 'un esito dopo l\'unione');
  await sleep(500);
  assert.strictEqual(E.pubs().length, 1, 'DEV ha pubblicato la combinazione rossa unita con «Unisci tutte»');
  assert.ok(warned(), 'avviso con il motivo');
  assert.ok(E.f.buttons.some(b => /non ha superato i test/.test(b.msg) && b.items.includes('Pubblica su DEV…')), 'il pulsante per pubblicare a mano');
  assert.throws(() => execFileSync('node', ['t.js'], { cwd: E.repo }), 'main è davvero rosso');
});

test('WIRING-2: «Unisci tutte» su main andato avanti, insieme verdi: DEV una volta sola, senza conferme', { timeout: 240000 }, async t => {
  const E = setup(t);
  await viaMergeAll(E, true);
  await E.wait(() => E.pubs().length === 2, 'DEV per la seconda');
  await sleep(1500); await E.refresh();
  assert.strictEqual(E.pubs().length, 2, 'DEV esattamente una volta per l\'unione con «Unisci tutte»');
  assert.ok(!shownAny(E, /Pubblicare su DEV|non ha superato i test/), 'nessuna conferma, nessun avviso');
  const ev = (await S.readEvents(E.repo)).map(e => e.text || '');
  assert.ok(ev.some(x => /Prova del commit unito \w+ prima di DEV: verde/.test(x)), ev.join('\n'));
});

// ---------- 3. «Unisci»: commit estranei riverificati al momento dell'unione ----------

async function foreignSetup(t) {
  const E = setup(t, { autoMerge: false });
  await start(E, { tests: null, dev: false });
  sh(E.repo, 'branch', 'altro');
  const T = await newTask(E, 'Estranea');
  const alt = path.join(E.root, 'alt');
  sh(E.repo, 'worktree', 'add', '-q', alt, 'altro');
  fs.writeFileSync(path.join(alt, 'mai-visto.txt'), 'di altro\n'); sh(alt, 'add', '-A'); sh(alt, 'commit', '-q', '-m', 'altro');
  sh(T.worktree, 'add', '-A'); sh(T.worktree, 'commit', '-q', '-m', 'task');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'done', 'fatta');
  return { E, T };
}

test('WIRING-3a: commit estraneo arrivato nel ramo della task mentre confermi «Unisci»: non si unisce', { timeout: 180000 }, async t => {
  const { E, T } = await foreignSetup(t);
  assert.strictEqual(await G.foreignCommits(E.repo, 'main', T.branch), 0, 'all\'inizio nessun commit estraneo');
  const head = sh(E.repo, 'rev-parse', 'main');
  E.answers.push({ b: 'main', label: 'main' });
  E.answers.push({ match: /^Unire «Estranea» in main/, reply: () => { sh(T.worktree, 'merge', '-q', '--no-edit', 'altro'); return 'Unisci'; } });
  await E.f.send({ type: 'action', action: 'merge', project: E.repo, id: T.id });
  await E.wait(() => E.task(T.id).st === 'merged' || shownAny(E, /Non unisco «Estranea»/), 'un esito');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main si è mosso: è entrato un commit estraneo arrivato durante la conferma');
  assert.ok(!mainFiles(E).includes('mai-visto.txt'));
  assert.ok(shownAny(E, /Non unisco «Estranea»: mentre confermavi sono arrivati nel suo ramo commit che non ha fatto lei \(1\)/), E.f.shown.join('\n'));
});

test('WIRING-3b: la verifica dei commit estranei riesce prima della conferma e non risponde alla riverifica: non si unisce', { timeout: 180000 }, async t => {
  const { E, T } = await foreignSetup(t);
  const orig = G.foreignCommits;
  let mute = false;
  G.foreignCommits = (...a) => (mute ? Promise.resolve(null) : orig(...a));
  t.after(() => { G.foreignCommits = orig; });
  const head = sh(E.repo, 'rev-parse', 'main');
  E.answers.push({ b: 'main', label: 'main' });
  E.answers.push({ match: /^Unire «Estranea» in main/, reply: () => { mute = true; return 'Unisci'; } });
  await E.f.send({ type: 'action', action: 'merge', project: E.repo, id: T.id });
  await E.wait(() => E.task(T.id).st === 'merged' || shownAny(E, /Non unisco «Estranea»/), 'un esito');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'unita con la riverifica dei commit estranei che non ha risposto');
  assert.ok(shownAny(E, /Non unisco «Estranea»: non sono riuscito a riverificare i commit che non ha fatto lei \(git non ha risposto\)/), E.f.shown.join('\n'));
  // conservazione: git torna a rispondere ⇒ «Unisci» unisce
  mute = false;
  E.answers.push({ b: 'main', label: 'main' });
  E.answers.push({ match: /^Unire «Estranea» in main/, reply: 'Unisci' });
  await E.f.send({ type: 'action', action: 'merge', project: E.repo, id: T.id });
  await E.wait(() => E.task(T.id).st === 'merged', 'unita');
});

// ---------- 4. classify: stessi nomi, stessi passati, più falliti ----------

test('WIRING-4: stessi test falliti, stessi passati, più falliti con la task: «new», non preesistenti', () => {
  const E4 = (tail, o = {}) => ({ name: 'default', ok: false, tail, code: 1, ...S.summarizeTests(tail), ...o });
  // (MAAT-01) ogni rosso con il suo errore
  const y = '\n  ---\n  error: somma\n  ...';
  const many = `not ok 1 - somma${y}\nnot ok 2 - somma${y}\nnot ok 3 - somma${y}\n# pass 12\n# fail 3\n`;
  const one = `not ok 1 - somma${y}\n# pass 12\n# fail 1\n`;
  const task = [E4(many)], ref = [E4(one)];
  assert.strictEqual(task[0].passed, ref[0].passed, 'stessi passati: decide solo il numero dei falliti');
  const r = AT.classify(task, ref);
  assert.strictEqual(r.kind, 'new', JSON.stringify(r));
  assert.match(r.fresh.join(' '), /3 falliti invece di 1/);
  // conservazione: stessi numeri ⇒ preesistenti
  assert.strictEqual(AT.classify([E4(one)], ref).kind, 'preexisting');
});

// ---------- 5. verdictStillValid: una corsa parziale dopo il confronto, sotto i lucchetti ----------

test('WIRING-5: «Esegui questa suite» fra il modello del pannello e l\'unione: il «non per la task» non vale più, niente unione', { timeout: 240000 }, async t => {
  const E = setup(t, { autoFixTests: false });
  const names = path.join(E.root, 'nomi.txt');
  fs.writeFileSync(names, 'ambiente\n');
  process.env.MAAT_T_NOMI = names;
  t.after(() => { delete process.env.MAAT_T_NOMI; });
  fs.writeFileSync(path.join(E.repo, 't.js'), "const n = require('fs').readFileSync(process.env.MAAT_T_NOMI, 'utf8').trim().split('\\n'); for (const x of n) { console.log('\\u2716 ' + x); console.log('  Error: ' + x); } console.log('# fail ' + n.length); process.exitCode = 1;\n");
  sh(E.repo, 'commit', '-q', '-am', 'rossi da fuori');
  await start(E, { dev: false });
  const T = await newTask(E, 'Parziale');
  // l'unione automatica parte con il modello di prima; prima dei lucchetti un test in più fallisce e lo mostra una
  // corsa della sola suite (nessun nuovo confronto). Il codice è lo stesso: solo le corse confrontate lo distinguono.
  const orig = A.mergeTask;
  let partial = false;
  A.mergeTask = async (...a) => {
    if (!partial) {
      partial = true;
      fs.writeFileSync(names, 'ambiente\nnuovo\n');
      await E.f.send({ type: 'action', action: 'runSuite', project: E.repo, id: T.id, arg: S.DEFAULT_SUITE });
    }
    return orig(...a);
  };
  t.after(() => { A.mergeTask = orig; });
  const head = sh(E.repo, 'rev-parse', 'main');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged' || shownAny(E, /«Parziale» non unita da sola/), 'un esito');
  assert.ok(partial, 'l\'unione automatica è arrivata a unire');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'unita con un test rosso nuovo che il confronto non ha visto');
  assert.ok(shownAny(E, /«Parziale» non unita da sola: il confronto con main non vale più per questo codice/), E.f.shown.join('\n'));
});

// ---------- 6. pulizia all'avvio delle cartelle temporanee rimaste ----------

test('WIRING-6: all\'avvio la cartella temporanea di una finestra chiusa a metà si toglie; la task con la cartella assente resta', { timeout: 180000 }, async t => {
  const E1 = setup(t, { autoMerge: false });
  await start(E1, { tests: null, dev: false });
  const T = await newTask(E1, 'Lontana');
  E1.close();
  // un pid che non esiste: la finestra che aveva creato la cartella temporanea non c'è più
  let dead = 999999; while ((() => { try { process.kill(dead, 0); return true; } catch (e) { return e.code === 'EPERM'; } })()) dead--;
  const orphan = path.join(fs.realpathSync(os.tmpdir()), `maat-studio-insieme-${dead}-a1b2c3`);
  fs.rmSync(orphan, { recursive: true, force: true });
  sh(E1.repo, 'worktree', 'add', '-q', '--detach', orphan, 'main');
  // la cartella della task per ora non si vede (disco non montato): la sua voce git non va potata
  const away = T.worktree + '-via';
  fs.renameSync(T.worktree, away);
  t.after(() => { try { if (fs.existsSync(away)) fs.renameSync(away, T.worktree); } catch { /* già tornata */ } fs.rmSync(orphan, { recursive: true, force: true }); });
  const listed = p => sh(E1.repo, 'worktree', 'list', '--porcelain').split('\n').some(l => l === `worktree ${p}`);
  assert.ok(listed(orphan) && listed(T.worktree));
  const E = setup(t, { autoMerge: false }, E1);
  await start(E, { tests: null, dev: false });
  await E.wait(() => !fs.existsSync(orphan) && !listed(orphan), 'la cartella temporanea rimasta e la sua voce git sono tolte dopo l\'avvio', 200);
  assert.ok(listed(T.worktree), 'la voce git della task con la cartella assente resta');
  fs.renameSync(away, T.worktree);
  assert.strictEqual(sh(T.worktree, 'rev-parse', '--abbrev-ref', 'HEAD'), T.branch, 'tornata la cartella, git la riconosce');
});

// ---------- 7. guasto dell'ambiente con la task: mai un'unione da sola ----------

async function brokenSuite(t, taskScript, { slow = false } = {}) {
  const E = setup(t, { autoFixTests: false });
  // su main: lo stesso test rosso che avrà la task
  fs.writeFileSync(path.join(E.repo, 't.js'), "console.log('\\u2716 ambiente'); console.log('# fail 1'); process.exit(1);\n");
  sh(E.repo, 'commit', '-q', '-am', 'rossi');
  await start(E, { dev: false });
  const T = await newTask(E, 'Guasta');
  fs.writeFileSync(path.join(T.worktree, 't.js'), taskScript);
  if (slow) {
    // il tempo massimo dei test (20 minuti) accorciato solo per la cartella della task
    const orig = S.runCommand;
    S.runCommand = (dir, cmd, o = {}) => orig(dir, cmd, path.resolve(dir) === path.resolve(T.worktree) ? { ...o, timeoutMs: 2000 } : o);
    t.after(() => { S.runCommand = orig; });
  }
  const head = sh(E.repo, 'rev-parse', 'main');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(T.id).testVerdict || E.task(T.id).st === 'merged', 'un verdetto sui rossi');
  for (let i = 0; i < 10; i++) { await sleep(150); await E.refresh(); }
  return { E, T, head };
}

test('WIRING-7: la suite della task esce con 127 (comando non trovato), su main gli stessi nomi rossi: niente unione, il motivo si dice', { timeout: 180000 }, async t => {
  const { E, T, head } = await brokenSuite(t, "console.log('\\u2716 ambiente'); console.log('# fail 1'); process.exit(127);\n");
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'unita da sola con la suite che non è arrivata in fondo');
  assert.notStrictEqual(E.task(T.id).st, 'merged');
  assert.strictEqual(E.task(T.id).testVerdict.kind, 'uncertain');
  assert.match(E.out(), /Motivo: Test: con la task la suite non è arrivata in fondo \(uscita 127\)/);
  assert.ok(shownAny(E, /Test rossi per «Guasta»/), 'l\'avviso dei test rossi');
});

test('WIRING-7: la suite della task supera il tempo massimo, su main gli stessi nomi rossi: niente unione, il motivo si dice', { timeout: 180000 }, async t => {
  const { E, T, head } = await brokenSuite(t, "console.log('\\u2716 ambiente'); console.log('# fail 1'); setInterval(() => {}, 1000);\n", { slow: true });
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'unita da sola con la suite fermata per tempo');
  assert.notStrictEqual(E.task(T.id).st, 'merged');
  assert.strictEqual(E.task(T.id).testVerdict.kind, 'uncertain');
  assert.match(E.out(), /Motivo: Test: con la task la suite non è arrivata in fondo \(tempo scaduto\)/);
});
