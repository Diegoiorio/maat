'use strict';
require('./lang-it');
// MAAT-03 (0.19.4, completamento): chi decide se una consegna all'agente è «automatica» (punto ritentato senza finestre,
// e se non c'è la riga non parte) o «tua» (se il punto non si salva, la domanda di sempre: Riprova / Procedi senza punto /
// Annulla). Prima ogni consegna fatta mentre l'unione automatica valutava la task valeva come automatica, anche un tuo
// messaggio: niente domanda, e il messaggio non partiva. Ora lo dice chi chiama: i tuoi messaggi hanno la loro domanda;
// le richieste dell'unione automatica (conflitto, incompatibilità) restano automatiche. Git vero, Claude finto.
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

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));
// nella cartella della prova d'integrazione il comando dei test aspetta il cancello (come in beta-b-automerge)
const RUNNER = "const fs = require('fs'), g = process.env.MAAT_T_GATE;\nif (g && process.cwd().includes('maat-studio-insieme')) { fs.writeFileSync(g + '.started', '1'); const t0 = Date.now(), z = new Int32Array(new SharedArrayBuffer(4)); while (!fs.existsSync(g + '.go') && Date.now() - t0 < 90000) Atomics.wait(z, 0, 0, 40); }\nconsole.log('3 passed');\n";

function setup(t, config = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bb-cp-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 't.js'), RUNNER);
  fs.writeFileSync(path.join(repo, 'comune.txt'), 'riga\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const gate = path.join(root, 'cancello');
  process.env.MAAT_T_GATE = gate;
  for (const [k, v] of Object.entries({ MAAT_STUDIO_CP_TRIES: '2', MAAT_STUDIO_CP_RETRY_MS: '30' })) process.env[k] = v;
  t.after(() => { delete process.env.MAAT_T_GATE; delete process.env.MAAT_STUDIO_CP_TRIES; delete process.env.MAAT_STUDIO_CP_RETRY_MS; try { fs.writeFileSync(gate + '.go', '1'); } catch { /* finito */ } });
  const answers = [];
  const f = fakeVscode(repo, answers);
  Object.assign(f.vscode._config, { autoTests: true, autoMerge: true }, config);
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
  const task = id => last(f).projects[0].tasks.find(x => x.id === id);
  const wait = async (ok, what, n = 600) => { for (let i = 0; i < n && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  const said = re => f.terminals.flatMap(x => x.sent).filter(x => re.test(x));
  return { root, repo, f, answers, modals, refresh, status, task, wait, said, gate, started: () => fs.existsSync(gate + '.started'), open: () => fs.writeFileSync(gate + '.go', '1') };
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
  E.status(t.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  return t;
}
// i punti dei turni di questa task non si salvano (git che non risponde): ogni tentativo fallisce
function failSay(t, id) {
  const orig = CP.create;
  CP.create = async (wt, tid, o = {}) => { if (tid === id && o.reason === 'say') throw new Error('git non risponde (finto)'); return orig(wt, tid, o); };
  t.after(() => { CP.create = orig; });
}
const CP_Q = /Non riesco a salvare il punto di ripristino/;
const cpButtons = f => f.buttons.filter(b => /punto di ripristino/.test(b.msg) && b.items.includes('Continua senza punto'));

test('MAAT-03 un tuo messaggio mentre l\'unione automatica valuta la stessa task, punto non salvato: la domanda di sempre; «Procedi senza punto» lo manda', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, 'Messaggio durante');
  fs.writeFileSync(path.join(T.worktree, 'nuovo.txt'), 'x\n');
  fs.writeFileSync(path.join(E.repo, 'altro.txt'), 'main avanti\n');
  sh(E.repo, 'add', '-A'); sh(E.repo, 'commit', '-q', '-m', 'main avanti');
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => E.started(), 'unione automatica in corso (prova trattenuta)');
  failSay(t, T.id);
  // prima risposta: Annulla (finestra chiusa) ⇒ non parte, e lo si dice; poi «Procedi senza punto» ⇒ parte
  await E.f.send({ type: 'action', action: 'say', project: E.repo, id: T.id, arg: { text: 'Aggiungi anche il README' } });
  assert.strictEqual(E.modals.filter(m => CP_Q.test(m)).length, 1, 'un messaggio tuo: la domanda, anche durante l\'unione automatica');
  assert.strictEqual(E.said(/Aggiungi anche il README/).length, 0, 'annullata: non parte');
  assert.deepStrictEqual(cpButtons(E.f), [], 'non trattato come richiesta automatica');
  E.answers.push({ match: CP_Q, reply: 'Procedi senza punto' });
  await E.f.send({ type: 'action', action: 'say', project: E.repo, id: T.id, arg: { text: 'Aggiungi anche il README' } });
  assert.strictEqual(E.said(/Aggiungi anche il README/).length, 1, 'la tua scelta esplicita: inviato senza punto');
  assert.ok(E.f.posted.some(m => m.type === 'toast' && /Messaggio inviato/.test(m.text)), 'detto inviato solo quando lo è');
  E.open();
});

test('MAAT-03 la richiesta di risolvere un conflitto, fatta dall\'unione automatica, resta automatica: nessuna finestra, non parte senza punto, motivo e «Riprova»', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const T = await newTask(E, 'Conflitto');
  fs.writeFileSync(path.join(T.worktree, 'comune.txt'), 'della task\n');
  fs.writeFileSync(path.join(E.repo, 'comune.txt'), 'di main\n');
  sh(E.repo, 'commit', '-q', '-am', 'main cambia la stessa riga');
  const head = sh(E.repo, 'rev-parse', 'main');
  failSay(t, T.id);
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  await E.wait(() => cpButtons(E.f).length > 0 || E.modals.length > 0, 'consegna tentata');
  await sleep(300);
  assert.deepStrictEqual(E.modals, [], 'nessuna finestra modale nell\'unione automatica');
  assert.strictEqual(E.said(/risolvi i conflitti/).length, 0, 'senza punto la richiesta non parte');
  assert.ok(cpButtons(E.f)[0].items.includes('Riprova'), 'motivo visibile con «Riprova»');
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head, 'main non si tocca');
});

test('MAAT-03 «Chiedi a Claude di risolvere» cliccato da te, punto non salvato: la domanda di sempre (non l\'avviso automatico)', { timeout: 180000 }, async t => {
  const E = setup(t, { autoMerge: false });
  await start(E);
  const T = await newTask(E, 'Conflitto a mano');
  failSay(t, T.id);
  E.answers.push({ match: CP_Q, reply: 'Procedi senza punto' });
  await E.f.send({ type: 'action', action: 'askResolve', project: E.repo, id: T.id });
  assert.strictEqual(E.modals.filter(m => CP_Q.test(m)).length, 1, 'chiesto a te');
  assert.strictEqual(E.said(/risolvi i conflitti/).length, 1, 'la tua scelta: inviato senza punto');
  assert.deepStrictEqual(cpButtons(E.f), []);
});
