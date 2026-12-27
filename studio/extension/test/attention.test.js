'use strict';
require('./lang-it');
// Estensione: notifiche per tipo (con maatStudio.notifications come interruttore generale), senza doppioni, che aprono
// la task giusta; il numero sull'icona di Maat Studio; la festa dell'unione con i test verdi (maatStudio.celebrate);
// il giro guidato ricordato una volta sola.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const AT = require('../lib/attention');
const S = require('../lib/studio');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;

test('wants: l\'interruttore generale spegne tutto; poi decide il tipo; predefinito acceso', () => {
  const cfg = o => (k, d) => (k in o ? o[k] : d);
  for (const k of AT.KINDS) assert.strictEqual(AT.wants(cfg({}), k), true, k);
  for (const k of AT.KINDS) assert.strictEqual(AT.wants(cfg({ notifications: false }), k), false, k);
  assert.strictEqual(AT.wants(cfg({ 'notify.testsRed': false }), 'testsRed'), false);
  assert.strictEqual(AT.wants(cfg({ 'notify.testsRed': false }), 'answer'), true);
  assert.strictEqual(AT.wants(cfg({ notifications: true, 'notify.ready': false }), 'ready'), false);
});

test('notifier: la stessa notifica non si ripete mentre è aperta né entro la finestra; dopo sì', async () => {
  let now = 1000;
  const N = AT.createNotifier({ windowMs: 60000, now: () => now });
  assert.strictEqual(N.take('a'), true);
  assert.strictEqual(N.take('a'), false, 'doppione');
  assert.strictEqual(N.take('b'), true, 'un\'altra chiave passa');
  now += 61000;
  let close;
  const held = N.hold('a', new Promise(r => { close = r; }));
  assert.strictEqual(N.take('a'), false, 'ancora aperta: niente doppione anche fuori dalla finestra');
  close(); await held;
  assert.strictEqual(N.take('a'), true, 'chiusa e fuori dalla finestra: di nuovo');
});

function setup(t, opts = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-attn-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 't.js'), "console.log('3 passed');\n");
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  f.vscode._config.autoTests = false;
  Object.assign(f.vscode._config, opts.config || {});
  const trees = [];
  f.vscode.window.createTreeView = (id, o) => { const tv = { id, o, badge: undefined, dispose() {} }; trees.push(tv); return tv; };
  const store = new Map();
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => (store.has(k) ? store.get(k) : d), update: async (k, v) => { store.set(k, v); } } });
  t.after(() => { for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const status = (wt, s) => fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify(s));
  return { repo, f, answers, trees, store, refresh, status };
}
async function newTask(E, title) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go' } });
  const t = last(E.f).projects[0].tasks.find(x => x.title === title);
  E.status(t.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  return t;
}
const count = (f, re) => f.shown.filter(m => re.test(String(m))).length;

test('notifiche per tipo: risposta, ferma, pronta; nessun doppione; il clic apre la task giusta; numero sull\'icona', async t => {
  const E = setup(t);
  const { f } = E;
  await f.vscode._cmds['maatStudio.open']();
  await f.send({ type: 'ready' });
  await E.refresh();
  assert.strictEqual(E.trees.length, 1, 'la vista delle task è creata con createTreeView, per il numero sull\'icona');
  const A = await newTask(E, 'Coupon');
  assert.strictEqual(E.trees[0].badge, undefined, 'niente che aspetti te: nessun numero');

  // aspetta una risposta: una notifica; il clic su «Rispondi» apre il pannello su quella task
  E.answers.push({ match: /aspetta una tua risposta/, reply: 'Rispondi' });
  E.status(A.worktree, { step: 'plan', state: 'waiting', question: 'Sconto fisso o in percentuale?' });
  await E.refresh();
  assert.strictEqual(count(f, /^«Coupon» aspetta una tua risposta\.$/), 1);
  await new Promise(r => setTimeout(r, 20));
  const sel = f.posted.filter(m => m.type === 'model' && m.select).pop();
  assert.deepStrictEqual({ project: sel.select.project, task: sel.select.task }, { project: E.repo, task: A.id }, 'apre la task giusta');
  assert.deepStrictEqual(E.trees[0].badge && E.trees[0].badge.value, 1, 'numero sull\'icona: 1 cosa aspetta te');
  assert.match(E.trees[0].badge.tooltip, /1 cosa aspetta te/);
  // torna al lavoro e richiede la stessa cosa: nessun doppione
  E.status(A.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  E.status(A.worktree, { step: 'plan', state: 'waiting', question: 'Sconto fisso o in percentuale?' }); await E.refresh();
  assert.strictEqual(count(f, /aspetta una tua risposta/), 1, 'la stessa domanda non si notifica due volte');
  // una domanda nuova sì
  E.status(A.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  E.status(A.worktree, { step: 'plan', state: 'waiting', question: 'Vale anche sui saldi?' }); await E.refresh();
  assert.strictEqual(count(f, /aspetta una tua risposta/), 2);

  // «risposta richiesta» spenta: le domande non avvisano più, il resto sì
  f.vscode._config['notify.answer'] = false;
  E.status(A.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  E.status(A.worktree, { step: 'plan', state: 'waiting', question: 'Codice maiuscolo?' }); await E.refresh();
  assert.strictEqual(count(f, /aspetta una tua risposta/), 2, 'tipo spento');
  // ferma per un problema (tipo «ferma»)
  E.status(A.worktree, { step: 'code', state: 'stopped', note: 'manca la chiave delle API' }); await E.refresh();
  assert.strictEqual(count(f, /^«Coupon» si è fermata: manca la chiave delle API$/), 1);
  // pronta da unire (tipo «pronta»)
  fs.writeFileSync(path.join(A.worktree, 'coupon.js'), '// coupon\n');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  assert.strictEqual(count(f, /^«Coupon» è fatta: pronta da unire\.$/), 1);
  assert.strictEqual(E.trees[0].badge.value, 1, 'pronta da unire: conta sull\'icona');

  // interruttore generale spento (compatibilità): niente, di nessun tipo
  const B = await newTask(E, 'Spedizioni');
  f.vscode._config.notifications = false;
  f.vscode._config['notify.answer'] = true;
  E.status(B.worktree, { step: 'plan', state: 'waiting', question: 'Corriere?' }); await E.refresh();
  E.status(B.worktree, { step: 'code', state: 'stopped', note: 'rete' }); await E.refresh();
  assert.strictEqual(count(f, /Spedizioni/), 0, 'con maatStudio.notifications spento nessuna notifica');
  assert.strictEqual(E.trees[0].badge.value, 2, 'il numero sull\'icona resta: una pronta e una ferma');
  assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
});

test('test rossi partiti da soli: una notifica (tipo «test rossi»), spenta dall\'impostazione; quelli lanciati da te rispondono sempre', async t => {
  const E = setup(t, { config: { autoTests: true, autoFixTests: false } });
  const { f } = E;
  fs.writeFileSync(path.join(E.repo, 't.js'), "console.log('1 failed'); process.exit(1);\n");
  sh(E.repo, 'commit', '-q', '-am', 'rossi');
  await S.saveSettings(E.repo, { testCommand: 'node t.js' });
  await f.vscode._cmds['maatStudio.open']();
  await f.send({ type: 'ready' });
  await E.refresh();
  const A = await newTask(E, 'Rossa');
  fs.writeFileSync(path.join(A.worktree, 'r.js'), '// r\n');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  for (let i = 0; i < 100 && !count(f, /^Test rossi per «Rossa»/); i++) await new Promise(r => setTimeout(r, 50));
  assert.strictEqual(count(f, /^Test rossi per «Rossa»/), 1, 'i test automatici rossi avvisano');
  // spento il tipo: i test automatici non avvisano; lanciati da te sì
  f.vscode._config['notify.testsRed'] = false;
  const B = await newTask(E, 'Rossa due');
  fs.writeFileSync(path.join(B.worktree, 'r2.js'), '// r2\n');
  E.status(B.worktree, { step: 'done', state: 'done' }); await E.refresh();
  for (let i = 0; i < 100 && !last(f).projects[0].tasks.find(x => x.id === B.id).lastTest; i++) { await new Promise(r => setTimeout(r, 50)); await E.refresh(); }
  assert.ok(last(f).projects[0].tasks.find(x => x.id === B.id).lastTest, 'i test sono partiti da soli');
  assert.strictEqual(count(f, /^Test rossi per «Rossa due»/), 0, 'tipo spento');
  await new Promise(r => setTimeout(r, 400));
  await f.send({ type: 'action', action: 'runTests', project: E.repo, id: B.id });
  assert.strictEqual(count(f, /^Test rossi per «Rossa due»/), 1, 'chiesti da te: rispondono sempre');
});

// Il ciclo test → correzione → test, da solo: rossi → la richiesta va a Claude nella stessa task (nessuna notifica da
// guardare); quando la task torna fatta i test ripartono; i giri si contano sulla scheda; verdi → «dopo N giri».
// Codice non cambiato dall'ultimo giro → si ferma con un avviso; poi, se il codice cambia, riparte da capo.
test('test rossi: correzione automatica a giri finché tornano verdi; stop se il codice non cambia', { timeout: 180000 }, async t => {
  const E = setup(t, { config: { autoTests: true, autoFixTests: true } });
  const { f } = E;
  const RED = n => `console.log('ok 1 - a'); console.log('\u2716 applica lo sconto ${n} (2ms)'); console.log('# fail 1'); process.exit(1);\n`;
  // main resta verde (t.js del repo di prova): i test falliscono solo con la task, quindi la correzione tocca a lei
  await S.saveSettings(E.repo, { testCommand: 'node t.js' });
  await f.vscode._cmds['maatStudio.open']();
  await f.send({ type: 'ready' });
  await E.refresh();
  const A = await newTask(E, 'Ciclo');
  fs.writeFileSync(path.join(A.worktree, 't.js'), RED(0));
  const state = () => { try { return JSON.parse(fs.readFileSync(path.join(A.worktree, '.maat', 'studio', 'test-fix.json'), 'utf8')); } catch { return null; } };
  const said = () => f.terminals.flatMap(x => x.sent).filter(x => /I test di questa task sono rossi/.test(x));
  const wait = async (ok, what) => { for (let i = 0; i < 600 && !ok(); i++) { await new Promise(r => setTimeout(r, 50)); } assert.ok(ok(), what); };
  const done = async () => { E.status(A.worktree, { step: 'plan', state: 'running' }); await E.refresh(); E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh(); };
  fs.writeFileSync(path.join(A.worktree, 'r.js'), '// r\n');
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  // giro 1: la richiesta va da sola alla sessione della task, con i test falliti
  await wait(() => said().length === 1, 'giro 1 chiesto a Claude');
  assert.match(said()[0], /Falliti: applica lo sconto 0/);
  assert.deepStrictEqual([state().n, state().ok, state().names], [1, false, ['applica lo sconto 0']]);
  assert.ok(f.posted.some(m => m.type === 'toast' && /giro 1 di 5/.test(m.text)), 'il giro si dice');
  assert.strictEqual(count(f, /^Test rossi per «Ciclo»/), 0, 'nessuna X rossa da guardare: corregge da solo');
  await E.refresh();
  { const { at, ...tf } = last(f).projects[0].tasks.find(x => x.id === A.id).testFix; assert.ok(at > 0, 'il giro dice quando è partito'); assert.deepStrictEqual(tf, { n: 1, ok: false, stopped: null, names: ['applica lo sconto 0'] }, 'sulla scheda'); }
  // Claude cambia il codice ma è ancora rosso: giro 2
  fs.writeFileSync(path.join(A.worktree, 't.js'), RED(1));
  await done();
  await wait(() => said().length === 2, 'giro 2 chiesto a Claude');
  assert.strictEqual(state().n, 2);
  // Claude lo fa tornare verde: «verdi dopo 2 giri», e il conto resta sulla scheda
  fs.writeFileSync(path.join(A.worktree, 't.js'), "console.log('3 passed');\n");
  await done();
  await wait(() => f.posted.some(m => m.type === 'toast' && /Test verdi dopo 2 giri di correzione/.test(m.text)), 'verdi dopo 2 giri');
  assert.deepStrictEqual([state().n, state().ok], [2, true]);
  await E.refresh();
  { const { at, ...tf } = last(f).projects[0].tasks.find(x => x.id === A.id).testFix; assert.ok(at > 0); assert.deepStrictEqual(tf, { n: 2, ok: true, stopped: null, names: [] }); }
  // di nuovo rosso: si riparte dal giro 1; Claude non cambia nulla → si ferma e lo dice
  fs.writeFileSync(path.join(A.worktree, 't.js'), RED(2));
  await done();
  await wait(() => said().length === 3, 'nuovo ciclo, giro 1');
  assert.strictEqual(state().n, 1);
  await done();
  // Claude non ha cambiato il codice ma su main i test passano: stop motivato, nessuna unione da sola
  await wait(() => f.shown.some(s => /falliscono solo con la task/.test(String(s))), 'fermato con il motivo');
  assert.strictEqual(said().length, 3, 'nessun altro giro');
  assert.deepStrictEqual([state().stopped, state().n], ['same', 1]);
  // il codice cambia (l'hai toccato tu): riparte da capo
  fs.writeFileSync(path.join(A.worktree, 't.js'), RED(3));
  await done();
  await wait(() => said().length === 4, 'ripartito dopo lo stop');
  assert.deepStrictEqual([state().n, state().stopped], [1, undefined]);
  // spento dall'impostazione: torna l'avviso di sempre
  f.vscode._config.autoFixTests = false;
  fs.writeFileSync(path.join(A.worktree, 't.js'), RED(4));
  await done();
  await wait(() => count(f, /^Test rossi per «Ciclo»/) === 1, 'impostazione spenta: avviso');
  assert.strictEqual(said().length, 4);
});

// Task nativa (Claude Code senza Maat Assurance): dopo la correzione la task non torna «fatta» da sola; a fine turno
// (da «al lavoro» a «tocca a te») i test ripartono e il ciclo va avanti. Impostazione spenta: il conto si toglie.
test('test rossi, task nativa: a fine turno i test ripartono da soli; impostazione spenta: il conto si toglie', { timeout: 180000 }, async t => {
  const E = setup(t, { config: { autoTests: true, autoFixTests: true } });
  const { f } = E;
  const RED = n => `console.log('\u2716 caso ${n}'); process.exit(1);\n`;
  await S.saveSettings(E.repo, { testCommand: 'node t.js' });
  await f.vscode._cmds['maatStudio.open']();
  await f.send({ type: 'ready' });
  await E.refresh();
  const A = await newTask(E, 'Nativa');
  // rossi solo nella task (sul ramo di unione sono verdi): sono suoi, e il giro di correzione parte
  fs.writeFileSync(path.join(A.worktree, 't.js'), RED(0));
  const sf = path.join(A.worktree, '.maat', 'studio', 'test-fix.json');
  const state = () => { try { return JSON.parse(fs.readFileSync(sf, 'utf8')); } catch { return null; } };
  const said = () => f.terminals.flatMap(x => x.sent).filter(x => /I test di questa task sono rossi/.test(x));
  const wait = async (ok, what) => { for (let i = 0; i < 600 && !ok(); i++) { await new Promise(r => setTimeout(r, 50)); } assert.ok(ok(), what); };
  const native = s => fs.writeFileSync(path.join(A.worktree, '.maat', 'status.json'), JSON.stringify({ step: s === 'done' ? 'done' : 'code', state: s, native: true }));
  // «Segna fatta»: i test partono, rossi → giro 1
  native('done'); await E.refresh();
  await wait(() => said().length === 1, 'giro 1');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(A.worktree, '.maat', 'status.json'), 'utf8')).state, 'running', 'di nuovo al lavoro');
  await E.refresh();
  // Claude corregge (ancora rosso) e chiude il turno: l'aggancio nativo scrive «waiting»
  fs.writeFileSync(path.join(A.worktree, 't.js'), RED(1));
  native('waiting'); await E.refresh();
  await wait(() => said().length === 2, 'fine turno: i test ripartono, giro 2');
  assert.strictEqual(state().n, 2);
  // di nuovo al lavoro, poi fine turno: giro 3
  native('running'); await E.refresh();
  fs.writeFileSync(path.join(A.worktree, 't.js'), RED(2));
  native('waiting'); await E.refresh();
  await wait(() => said().length === 3, 'giro 3');
  assert.strictEqual(state().n, 3);
  assert.strictEqual(count(f, /^Test rossi per «Nativa»/), 0, 'nessun avviso da guardare');
  // spenta: il conto si toglie dalla scheda alla corsa successiva
  f.vscode._config.autoFixTests = false;
  await f.send({ type: 'action', action: 'runTests', project: E.repo, id: A.id });
  assert.strictEqual(state(), null, 'conto tolto');
  await E.refresh();
  assert.strictEqual(last(f).projects[0].tasks.find(x => x.id === A.id).testFix, null);
});

test('festa: unione con i test verdi la manda al pannello; con maatStudio.celebrate spento no; giro guidato ricordato', async t => {
  const E = setup(t);
  const { f } = E;
  await S.saveSettings(E.repo, { testCommand: 'node t.js' });
  await f.vscode._cmds['maatStudio.open']();
  await f.send({ type: 'ready' });
  await E.refresh();
  assert.strictEqual(last(f).tourDone, false, 'giro guidato non ancora visto');
  await f.send({ type: 'action', action: 'tourDone', project: '' });
  assert.strictEqual(E.store.get('maatStudio.tourDone'), true);
  await E.refresh();
  assert.strictEqual(last(f).tourDone, true, 'ricordato: non riparte');

  const merge = async (title) => {
    const T = await newTask(E, title);
    fs.writeFileSync(path.join(T.worktree, `${title}.js`), '// x\n');
    E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
    await f.send({ type: 'action', action: 'runTests', project: E.repo, id: T.id });
    assert.strictEqual(last(f).projects[0].tasks.find(x => x.id === T.id).testState, 'fresh');
    E.answers.push({ match: /^Unire «/, reply: 'Unisci' }, { match: /è unita in/, reply: 'Più tardi' });
    await f.send({ type: 'action', action: 'merge', project: E.repo, id: T.id });
    assert.ok(fs.existsSync(path.join(E.repo, `${title}.js`)), 'unita');
  };
  await merge('verde');
  const cel = f.posted.filter(m => m.type === 'celebrate');
  assert.deepStrictEqual(cel.map(m => m.titles), [['verde']]);
  f.vscode._config.celebrate = false;
  await merge('spenta');
  assert.strictEqual(f.posted.filter(m => m.type === 'celebrate').length, 1, 'impostazione spenta: niente festa');
  assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
});
