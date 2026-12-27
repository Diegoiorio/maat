'use strict';
require('./lang-it');
// MAAT-03: il punto di ripristino prima di un turno partito da solo (ripresa dopo il riavvio di VS Code, giro di
// correzione dei test). Prima: con il punto non salvato la ripresa automatica mandava lo stesso «continua» e l'agente
// cambiava il codice senza protezione; il giro di correzione apriva una finestra modale nel mezzo di un flusso
// automatico. Ora: si ritenta da soli; se il punto non c'è, nessuna istruzione automatica che faccia cambiare il codice,
// un avviso non modale con «Riprova» e «Continua senza punto». Repository git veri in cartelle temporanee.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const CP = require('../lib/checkpoints');
const G = require('../lib/git');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const CONTINUE = /continua da dove eri rimasto/;

function setup(t, config = {}, again = null) {
  const root = again ? again.root : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-cpauto-')));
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
  Object.assign(f.vscode._config, { autoTests: true }, config);
  // le finestre modali si contano: in un flusso automatico non ce ne devono essere
  const modals = [];
  const warn = f.vscode.window.showWarningMessage;
  f.vscode.window.showWarningMessage = (msg, o, ...rest) => { if (o && typeof o === 'object' && o.modal) modals.push(msg); return warn(msg, o, ...rest); };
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
  const wait = async (ok, what, n = 200) => { for (let i = 0; i < n && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  return { root, repo, f, answers, modals, refresh, status, task, wait, close };
}
async function start(E, tests = 'node t.js') {
  await S.saveSettings(E.repo, { ...(tests ? { testCommand: tests } : {}) });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  await E.refresh();
}
async function newTask(E, title) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go' } });
  const t = last(E.f).projects[0].tasks.find(x => x.title === title);
  E.status(t.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  return t;
}
// un'altra finestra viva tiene i punti della task: il punto non si salva finché non lo lascia
async function holdCheckpoints(repo, id) {
  const dir = path.join(await G.commonDir(repo), 'maat-studio', 'busy');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `cp-${id}.json`);
  fs.writeFileSync(f, JSON.stringify({ pid: process.ppid, at: Date.now(), what: 'punti di ripristino', token: 'altra' }));
  return () => { try { fs.unlinkSync(f); } catch { /* già tolto */ } };
}
function envs(t, o) {
  for (const [k, v] of Object.entries(o)) process.env[k] = v;
  t.after(() => { for (const k of Object.keys(o)) delete process.env[k]; });
}
// una task che lavorava quando VS Code si è chiuso, con il terminale ancora aperto; poi «Reload Window»
async function restartWhileWorking(t) {
  const E = setup(t);
  await start(E, null);
  const A = await newTask(E, 'Ripresa');
  E.status(A.worktree, { step: 'code', state: 'running' });
  await E.refresh();
  const sid = E.task(A.id).sessionId;
  assert.ok(sid);
  fs.writeFileSync(path.join(A.worktree, 'lavoro.txt'), 'lavoro a metà\n'); // il punto della ripresa sarà nuovo
  E.close();
  return { E, A, sid };
}
// Un guasto del salvataggio dei punti (git che non risponde, disco pieno…): le prime n volte (Infinity: sempre) CP.create
// fallisce per i punti dei turni (non per quelli che il test non riguarda). Il modulo è lo stesso che usa l'estensione.
function failCreate(t, n, reasons = ['start', 'resume', 'say']) {
  const orig = CP.create;
  const seen = { fails: 0, calls: 0 };
  CP.create = async (wt, id, o = {}) => {
    if (reasons.includes(o.reason)) { seen.calls++; if (seen.fails < n) { seen.fails++; throw new Error('git non risponde (finto)'); } }
    return orig(wt, id, o);
  };
  const restore = () => { CP.create = orig; };
  t.after(restore);
  return Object.assign(seen, { restore, stopFailing: () => { n = 0; } });
}
const cpButtons = f => f.buttons.filter(b => /punto di ripristino/.test(b.msg) && b.items.includes('Continua senza punto'));

test('MAAT-03 ripresa automatica, punto non salvato in modo persistente: sessione riaperta SENZA «continua», avviso non modale, mai «ripresa» come se nulla fosse', { timeout: 120000 }, async t => {
  envs(t, { MAAT_STUDIO_RESUME_DELAY_MS: '50', MAAT_STUDIO_CP_LOCK_MS: '100', MAAT_STUDIO_CP_TRIES: '3', MAAT_STUDIO_CP_RETRY_MS: '50' });
  const { E, A, sid } = await restartWhileWorking(t);
  // guasto vero: un'altra finestra viva tiene i punti della task per tutto il test
  const release = await holdCheckpoints(E.repo, A.id);
  t.after(release);
  const n0 = (await CP.list(A.worktree, A.id)).length;
  const R = setup(t, { autoResume: true }, E);
  await R.f.vscode._cmds['maatStudio.open']();
  await R.f.send({ type: 'ready' });
  await R.wait(() => R.f.terminals.length >= 1, 'la sessione si riapre');
  await sleep(300);
  assert.strictEqual(R.f.terminals.length, 1, 'una sola sessione');
  const args = R.f.terminals[0].creationOptions.shellArgs;
  assert.deepStrictEqual(args.slice(2, 4), ['--resume', sid]);
  assert.ok(!args.some(a => CONTINUE.test(String(a))), 'nessun «continua» senza il punto: ' + JSON.stringify(args.slice(2)));
  assert.deepStrictEqual(R.modals, [], 'nessuna finestra modale all\'avvio');
  await R.wait(() => cpButtons(R.f).length > 0, 'avviso non modale con i pulsanti', 60);
  assert.ok(cpButtons(R.f)[0].items.includes('Riprova'), 'anche «Riprova»');
  assert.ok(!R.f.terminals[0].sent.some(s => CONTINUE.test(s)), 'nemmeno inviato dopo');
  assert.strictEqual((await CP.list(A.worktree, A.id)).length, n0, 'nessun punto salvato');
  assert.ok(!R.f.posted.some(m => m.type === 'toast' && /«Ripresa»: sessione ripresa da sola dopo il riavvio/.test(m.text)), 'non si dice ripresa come al solito');
  const ev = (await S.readEvents(R.repo)).filter(e => e.type === 'resumed');
  assert.strictEqual(ev.length, 1);
  assert.match(ev[0].text, /senza «continua»/);
});

test('MAAT-03 ripresa automatica, punto non salvato: «Riprova» a guasto passato ⇒ punto salvato, poi «continua»; «Continua senza punto» ⇒ inviato senza punto', { timeout: 120000 }, async t => {
  envs(t, { MAAT_STUDIO_RESUME_DELAY_MS: '50', MAAT_STUDIO_CP_TRIES: '2', MAAT_STUDIO_CP_RETRY_MS: '30' });
  const { E, A } = await restartWhileWorking(t);
  const fail = failCreate(t, Infinity);
  const R = setup(t, { autoResume: true }, E);
  R.answers.push({ match: /punto di ripristino/, reply: () => { fail.stopFailing(); return 'Riprova'; } });
  await R.f.vscode._cmds['maatStudio.open']();
  await R.f.send({ type: 'ready' });
  await R.wait(() => R.f.terminals.length >= 1, 'riaperta');
  await sleep(300);
  assert.ok(!R.f.terminals[0].creationOptions.shellArgs.some(a => CONTINUE.test(String(a))), 'non con la riga di avvio');
  await R.wait(() => R.f.terminals[0].sent.some(s => CONTINUE.test(s)), '«continua» dopo «Riprova»', 60);
  const cp = (await CP.list(A.worktree, A.id))[0];
  assert.ok(cp && cp.reason === 'say' && CONTINUE.test(cp.label), 'punto salvato prima dell\'invio: ' + JSON.stringify(cp && { r: cp.reason, l: cp.label }));
  assert.strictEqual(R.f.terminals.length, 1, 'nessuna sessione doppia');
  assert.deepStrictEqual(R.modals, []);
  R.close();
  fail.restore();
  // di nuovo: questa volta «Continua senza punto» (la scelta esplicita di sempre)
  fs.writeFileSync(path.join(A.worktree, 'lavoro.txt'), 'altro lavoro\n');
  S.writeMeta(path.join(A.worktree, '.maat', 'studio', 'resume.json'), JSON.stringify({ at: Date.now(), sid: E.task(A.id).sessionId, working: true }));
  failCreate(t, Infinity);
  const n1 = (await CP.list(A.worktree, A.id)).length;
  const Q = setup(t, { autoResume: true }, E);
  Q.answers.push({ match: /punto di ripristino/, reply: 'Continua senza punto' });
  await Q.f.vscode._cmds['maatStudio.open']();
  await Q.f.send({ type: 'ready' });
  await Q.wait(() => Q.f.terminals.length === 1 && Q.f.terminals[0].sent.some(s => CONTINUE.test(s)), '«continua» dopo la scelta esplicita', 100);
  assert.strictEqual((await CP.list(A.worktree, A.id)).length, n1, 'nessun punto');
  assert.strictEqual(Q.f.terminals.length, 1);
  assert.deepStrictEqual(Q.modals, []);
});

test('MAAT-03 ripresa automatica, guasto passeggero: si ritenta da soli, punto salvato PRIMA del «continua», nessun avviso', { timeout: 120000 }, async t => {
  envs(t, { MAAT_STUDIO_RESUME_DELAY_MS: '50', MAAT_STUDIO_CP_TRIES: '4', MAAT_STUDIO_CP_RETRY_MS: '30' });
  const { E, A, sid } = await restartWhileWorking(t);
  const fail = failCreate(t, 2); // i primi due tentativi falliscono
  const R = setup(t, { autoResume: true }, E);
  await R.f.vscode._cmds['maatStudio.open']();
  await R.f.send({ type: 'ready' });
  await R.wait(() => R.f.terminals.length >= 1, 'ripresa');
  await sleep(200);
  assert.strictEqual(R.f.terminals.length, 1);
  const args = R.f.terminals[0].creationOptions.shellArgs;
  assert.deepStrictEqual(args.slice(2, 4), ['--resume', sid]);
  assert.match(args[4] || '', CONTINUE, 'continua');
  const cp = (await CP.list(A.worktree, A.id))[0];
  assert.ok(cp && cp.reason === 'resume', 'il punto della ripresa c\'è: ' + JSON.stringify(cp && cp.reason));
  assert.strictEqual(fail.calls, 3, 'due guasti, riuscito al terzo');
  assert.ok(!R.f.shown.length, 'nessun avviso: ' + R.f.shown.join(' | '));
  assert.ok(R.f.posted.some(m => m.type === 'toast' && /«Ripresa»: sessione ripresa da sola dopo il riavvio/.test(m.text)));
});

test('MAAT-03 ripresa a mano (clic su «Riprendi») con il punto non salvato: resta la domanda di sempre (Riprova / Procedi senza punto / Annulla)', { timeout: 120000 }, async t => {
  envs(t, { MAAT_STUDIO_CP_TRIES: '3', MAAT_STUDIO_CP_RETRY_MS: '30' });
  const E = setup(t);
  await start(E, null);
  const A = await newTask(E, 'Manuale');
  const term = E.f.terminals[0];
  term.dispose(); await E.refresh();
  fs.writeFileSync(path.join(A.worktree, 'x.txt'), 'x\n');
  const fail = failCreate(t, Infinity);
  E.answers.push({ match: /Non riesco a salvare il punto di ripristino/, reply: 'Annulla' });
  await E.f.send({ type: 'action', action: 'say', project: E.repo, id: A.id, arg: { text: 'Riprendi da qui' } });
  assert.strictEqual(E.modals.length, 1, 'la domanda modale di sempre (l\'ha chiesto l\'utente)');
  assert.strictEqual(fail.calls, 1, 'a mano niente ritentativi silenziosi: decide l\'utente');
  assert.strictEqual(E.f.terminals.length, 1, '«Annulla»: nessuna ripresa');
  E.answers.push({ match: /Non riesco a salvare il punto di ripristino/, reply: 'Procedi senza punto' });
  await E.f.send({ type: 'action', action: 'say', project: E.repo, id: A.id, arg: { text: 'Riprendi da qui' } });
  assert.strictEqual(E.f.terminals.length, 2, '«Procedi senza punto»: ripresa');
  assert.ok(E.f.terminals[1].creationOptions.shellArgs.includes('Riprendi da qui'));
});

test('MAAT-03 giro automatico di correzione dei test, punto non salvato: nessuna finestra modale, la richiesta non parte, il motivo giusto; «Continua senza punto» la manda', { timeout: 180000 }, async t => {
  envs(t, { MAAT_STUDIO_CP_TRIES: '2', MAAT_STUDIO_CP_RETRY_MS: '30' });
  const E = setup(t, { autoFixTests: true });
  await start(E);
  const A = await newTask(E, 'Sua');
  fs.writeFileSync(path.join(A.worktree, 't.js'), "console.log('\\u2716 caso'); process.exit(1);\n");
  const term = E.f.terminals.find(x => x.creationOptions.env && x.creationOptions.env.MAAT_STUDIO_TASK === A.id);
  assert.ok(term, 'il terminale della task è aperto');
  const said = () => term.sent.filter(x => /I test di questa task sono rossi/.test(x));
  failCreate(t, Infinity);
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.modals.length > 0 || cpButtons(E.f).length > 0, 'la consegna è stata tentata');
  await sleep(200);
  assert.deepStrictEqual(E.modals, [], 'nessuna finestra modale nel flusso automatico');
  assert.strictEqual(said().length, 0, 'senza punto la richiesta di cambiare il codice non parte');
  assert.ok(!E.f.posted.some(m => m.type === 'toast' && /la sessione non è ripartita/.test(m.text)), 'non il motivo sbagliato');
  assert.ok(E.f.posted.some(m => m.type === 'toast' && /punto di ripristino/.test(m.text)), 'il motivo giusto');
  assert.ok(cpButtons(E.f)[0].items.includes('Riprova'));
  // un'altra corsa rossa riporta lo stesso avviso; questa volta la scelta esplicita: la richiesta parte, senza punto
  const n0 = (await CP.list(A.worktree, A.id)).length;
  E.answers.push({ match: /punto di ripristino/, reply: 'Continua senza punto' });
  await E.f.send({ type: 'action', action: 'runTests', project: E.repo, id: A.id });
  await E.wait(() => said().length === 1, 'inviata dopo la scelta');
  assert.strictEqual((await CP.list(A.worktree, A.id)).length, n0, 'senza punto');
  assert.deepStrictEqual(E.modals, []);
});

test('MAAT-03 giro automatico di correzione, guasto passeggero: ritentato da solo, la richiesta parte con il suo punto', { timeout: 180000 }, async t => {
  envs(t, { MAAT_STUDIO_CP_TRIES: '4', MAAT_STUDIO_CP_RETRY_MS: '30' });
  const E = setup(t, { autoFixTests: true });
  await start(E);
  const A = await newTask(E, 'Sua');
  fs.writeFileSync(path.join(A.worktree, 't.js'), "console.log('\\u2716 caso'); process.exit(1);\n");
  const term = E.f.terminals.find(x => x.creationOptions.env && x.creationOptions.env.MAAT_STUDIO_TASK === A.id);
  const said = () => term.sent.filter(x => /I test di questa task sono rossi/.test(x));
  const fail = failCreate(t, 2, ['say']);
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => said().length === 1 || E.modals.length > 0, 'consegna tentata');
  assert.deepStrictEqual(E.modals, [], 'nessuna finestra modale');
  assert.strictEqual(said().length, 1, 'richiesta inviata');
  assert.strictEqual(fail.calls, 3, 'due guasti, riuscito al terzo');
  const cp = (await CP.list(A.worktree, A.id))[0];
  assert.ok(cp && cp.reason === 'say' && /I test di questa task sono rossi/.test(cp.label), 'punto del turno salvato');
  assert.ok(!cpButtons(E.f).length, 'nessun avviso');
});

test('MAAT-03 giro automatico di correzione con la sessione chiusa e il punto non salvato: nessuna ripresa con la richiesta, avviso col motivo', { timeout: 180000 }, async t => {
  envs(t, { MAAT_STUDIO_CP_TRIES: '2', MAAT_STUDIO_CP_RETRY_MS: '30' });
  const E = setup(t, { autoFixTests: true });
  await start(E);
  const A = await newTask(E, 'Chiusa');
  fs.writeFileSync(path.join(A.worktree, 't.js'), "console.log('\\u2716 caso'); process.exit(1);\n");
  E.f.terminals[0].dispose(); await E.refresh();
  failCreate(t, Infinity);
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.modals.length > 0 || cpButtons(E.f).length > 0 || E.f.terminals.length > 1, 'consegna tentata');
  await sleep(200);
  assert.deepStrictEqual(E.modals, [], 'nessuna finestra modale');
  assert.strictEqual(E.f.terminals.length, 1, 'nessuna sessione riaperta con la richiesta di correzione');
  assert.ok(cpButtons(E.f).length, 'avviso non modale con i pulsanti');
  assert.ok(E.f.posted.some(m => m.type === 'toast' && /punto di ripristino/.test(m.text)), 'il motivo giusto');
});

// la richiesta dell'unione automatica (incompatibilità con il ramo andato avanti): partita da sola anche lei
const RUNNER = "const fs=require('fs');let bad=0;for(const f of fs.readdirSync('checks').sort()){try{require('./checks/'+f);console.log('ok '+f)}catch(e){bad++;console.log('\\u2716 '+f)}}if(bad)process.exit(1);console.log(fs.readdirSync('checks').length+' passed');\n";
test('MAAT-03 richiesta dell\'unione automatica (incompatibilità) con il punto non salvato: nessuna finestra modale, la richiesta non parte, main non si tocca', { timeout: 240000 }, async t => {
  envs(t, { MAAT_STUDIO_CP_TRIES: '2', MAAT_STUDIO_CP_RETRY_MS: '30' });
  const E = setup(t, { autoFixTests: true, autoMerge: true });
  fs.writeFileSync(path.join(E.repo, 't.js'), RUNNER);
  fs.writeFileSync(path.join(E.repo, 'v.js'), 'module.exports = () => 1;\n');
  fs.mkdirSync(path.join(E.repo, 'checks'));
  fs.writeFileSync(path.join(E.repo, 'checks', 'base.js'), "if (require('../v.js')() !== 1) throw new Error('v');\n");
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'controlli');
  await start(E);
  const A = await newTask(E, 'Due');
  const B = await newTask(E, 'Uno');
  fs.writeFileSync(path.join(A.worktree, 'v.js'), 'module.exports = () => 2;\n');
  fs.writeFileSync(path.join(A.worktree, 'checks', 'base.js'), "if (require('../v.js')() !== 2) throw new Error('v');\n");
  fs.writeFileSync(path.join(B.worktree, 'checks', 'b.js'), "if (require('../v.js')() !== 1) throw new Error('b');\n");
  E.status(A.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.task(A.id).st === 'merged', 'A unita', 600);
  const headA = sh(E.repo, 'rev-parse', 'main');
  // da qui i punti del turno di B non si salvano
  const orig = CP.create;
  CP.create = async (wt, id, o = {}) => { if (id === B.id && o.reason === 'say') throw new Error('git non risponde (finto)'); return orig(wt, id, o); };
  t.after(() => { CP.create = orig; });
  E.status(B.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.modals.length > 0 || cpButtons(E.f).length > 0, 'consegna tentata', 600);
  await sleep(300);
  assert.deepStrictEqual(E.modals, [], 'nessuna finestra modale nell\'unione automatica');
  assert.strictEqual(E.f.terminals.flatMap(x => x.sent).filter(x => /Unendo questa task a main/.test(x)).length, 0, 'senza punto la richiesta non parte');
  assert.ok(cpButtons(E.f)[0].items.includes('Riprova'));
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), headA, 'main non si tocca');
  assert.strictEqual(E.task(B.id).st, 'done', 'B non unita');
});
