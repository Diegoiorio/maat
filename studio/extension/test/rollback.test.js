'use strict';
require('./lang-it');
// Regressioni dei ritorni indietro (punti di ripristino, annullamento dell'aggiornamento dal main): repository git veri
// in cartelle temporanee. Ogni test riproduce un difetto trovato in revisione.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const CP = require('../lib/checkpoints');
const A = require('../lib/actions');
const M = require('../lib/model');
const G = require('../lib/git');
const UB = require('../lib/update-base');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const put = (wt, f, s) => { fs.mkdirSync(path.dirname(path.join(wt, f)), { recursive: true }); fs.writeFileSync(path.join(wt, f), s); };
const read = (wt, f) => fs.readFileSync(path.join(wt, f), 'utf8');
const has = (wt, f) => fs.existsSync(path.join(wt, f));

async function taskRepo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-rb-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  put(repo, 'a.js', 'const a = 1;\n');
  put(repo, 'b.js', 'const b = 1;\n');
  put(repo, '.gitignore', '*.log\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const t = await A.createTask(repo, { request: 'Coupon', mode: 'free' });
  return { root, repo, t, wt: t.worktree };
}

// Una cartella che al punto era un file: dentro ci sono file ignorati (oggi). Riscrivere il file con checkout-index -f
// cancellerebbe l'intera cartella, ignorati compresi: i file ignorati non si toccano mai.
test('ritorno a un punto: una cartella con file ignorati al posto di un file del punto non si cancella', async () => {
  const { repo, wt, t } = await taskRepo();
  put(wt, 'cfg', 'file di configurazione\n');
  const p1 = (await CP.create(wt, t.id, { reason: 'start' })).checkpoint;
  fs.unlinkSync(path.join(wt, 'cfg'));
  put(wt, 'cfg/index.js', 'module.exports = {};\n');
  put(wt, 'cfg/segreto.log', 'credenziali locali, ignorate\n');
  const r = await CP.restore(repo, t.id, p1.n);
  assert.strictEqual(read(wt, 'cfg/segreto.log'), 'credenziali locali, ignorate\n', 'il file ignorato resta');
  assert.ok(!has(wt, 'cfg/index.js'), 'il file aggiunto dopo si toglie');
  assert.ok(r.skipped.includes('cfg'), 'il file del punto non scritto è fra quelli non toccati');
  assert.strictEqual(r.exact, false, 'il ritorno non è esatto e lo dice');
});

// «Annulla l'aggiornamento»: il ramo torna indietro solo se anche i file possono tornare. Se il ritorno ai file del punto
// non riesce (punto tolto, cartella non scrivibile…), il ramo non deve restare alla cima di prima con i file dell'unione.
test('annulla l\'aggiornamento: se i file non possono tornare, il ramo non resta indietro a metà', async () => {
  const { repo, wt, t } = await taskRepo();
  put(wt, 'a.js', 'const a = 2; // task\n'); sh(wt, 'add', '-A'); sh(wt, 'commit', '-q', '-m', 'lavoro della task');
  put(repo, 'b.js', 'const b = 2;\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'main 1');
  const up = await UB.updateFromBase(repo, t.id);
  assert.ok(up.commit, 'aggiornata');
  const after = { head: await G.revParse(wt, 'HEAD'), tree: await G.contentTree(wt) };
  // il punto di prima dell'aggiornamento non c'è più
  const cp = (await CP.list(wt, t.id)).find(c => c.n === up.checkpoint);
  sh(wt, 'update-ref', '-d', cp.ref);
  await assert.rejects(UB.undoUpdate(repo, t.id), e => e instanceof A.UserError);
  assert.strictEqual(await G.revParse(wt, 'HEAD'), after.head, 'il ramo resta all\'aggiornamento');
  assert.strictEqual(await G.contentTree(wt), after.tree, 'i file restano quelli dell\'aggiornamento');
  assert.strictEqual(sh(wt, 'status', '--porcelain', '--untracked-files=no'), '', 'niente modifiche finte');
  assert.ok((await M.loadRegistry(repo)).tasks.find(x => x.id === t.id).lastUpdate, 'l\'aggiornamento resta annullabile');
});

test('annulla l\'aggiornamento: ritorno ai file non riuscito a metà (cartella non scrivibile) → ramo e file come prima', async t0 => {
  if (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) return t0.skip('serve una cartella in sola lettura vera');
  const { repo, wt, t } = await taskRepo();
  put(wt, 'a.js', 'const a = 2; // task\n'); sh(wt, 'add', '-A'); sh(wt, 'commit', '-q', '-m', 'lavoro della task');
  put(repo, 'ro/m.js', 'm\n'); put(repo, 'b.js', 'const b = 2;\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'main 1');
  const up = await UB.updateFromBase(repo, t.id);
  const after = { head: await G.revParse(wt, 'HEAD'), tree: await G.contentTree(wt) };
  fs.chmodSync(path.join(wt, 'ro'), 0o555);
  try {
    await assert.rejects(UB.undoUpdate(repo, t.id), e => e instanceof A.UserError);
  } finally { fs.chmodSync(path.join(wt, 'ro'), 0o755); }
  assert.strictEqual(await G.revParse(wt, 'HEAD'), after.head, 'il ramo resta all\'aggiornamento');
  assert.strictEqual(await G.contentTree(wt), after.tree);
  assert.strictEqual(sh(wt, 'status', '--porcelain', '--untracked-files=no'), '');
  // con la cartella di nuovo scrivibile l'annullamento riesce
  const r = await UB.undoUpdate(repo, t.id);
  assert.strictEqual(r.exact, true);
  assert.strictEqual(await G.revParse(wt, 'HEAD'), up.before);
  assert.ok(!has(wt, 'ro/m.js'));
});

// Una task eliminata (o scartata) lascia ref privati di Maat Studio: le istantanee delle revisioni indipendenti
// (refs/maat-studio/reviews/<task>/…) restavano per sempre, con tutti gli oggetti che tengono vivi. Si tolgono con la task.
test('togliere la task toglie anche le istantanee delle sue revisioni (e solo le sue)', async () => {
  const SR = require('../lib/second-review');
  const { repo, wt, t } = await taskRepo();
  const t2 = await A.createTask(repo, { request: 'Altra', mode: 'free' });
  sh(wt, 'update-ref', SR.refOf(t.id, 'v1'), 'HEAD');
  sh(wt, 'update-ref', SR.refOf(t2.id, 'v2'), 'HEAD');
  await A.removeTask(repo, t.id, { force: true });
  assert.strictEqual(sh(repo, 'for-each-ref', `refs/maat-studio/reviews/${t.id}/`), '', 'tolte con la task');
  assert.notStrictEqual(sh(repo, 'for-each-ref', `refs/maat-studio/reviews/${t2.id}/`), '', 'quelle dell\'altra restano');
});

// Un punto di ripristino che non si salva prima di un turno dell'agente: prima l'agente partiva lo stesso, con solo una
// riga nel registro. Ora si chiede: «Riprova», «Procedi senza punto», «Annulla» (nessun turno: né terminale né invio).
test('pannello: punto del turno non salvato → Annulla non fa partire niente; Procedi senza punto e Riprova sì', async () => {
  const Module = require('module');
  const { fakeVscode } = require('./helpers');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-rbx-')));
  process.env.MAAT_STUDIO_NATIVE_DIR = path.join(root, 'agganci');
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  put(repo, 'a.txt', 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const last = () => f.posted.filter(m => m.type === 'model').pop().data;
  const asked = () => f.shown.filter(m => /Non riesco a salvare il punto di ripristino di «Coupon»/.test(m)).length;
  const MATCH = /Non riesco a salvare il punto di ripristino/;
  process.env.MAAT_STUDIO_CP_LOCK_MS = '150';
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'free' } });
    const t0 = last().projects[0].tasks.find(t => t.title === 'Coupon'), wt = t0.worktree;
    assert.strictEqual(f.terminals.length, 1);
    const n0 = (await CP.list(wt, t0.id)).length;
    // un'altra finestra viva tiene i punti della task: il punto non si salva
    const busy = path.join(await G.commonDir(repo), 'maat-studio', 'busy', `cp-${t0.id}.json`);
    const hold = () => fs.writeFileSync(busy, JSON.stringify({ pid: process.ppid, at: Date.now(), what: 'punti di ripristino', token: 'altra' }));
    hold();
    put(wt, 'a.txt', 'cambiato\n');
    const term = f.terminals[0];
    // messaggio dal pannello, «Annulla»: niente arriva all'agente
    answers.push({ match: MATCH, reply: 'Annulla' });
    await f.send({ type: 'action', action: 'say', project: repo, id: t0.id, arg: { text: 'Ora lo sconto' } });
    assert.strictEqual(asked(), 1, 'lo chiede');
    assert.ok(!term.sent.includes('Ora lo sconto'), 'annullato: non inviato');
    // chiusa la finestra della domanda (nessuna scelta): come «Annulla»
    await f.send({ type: 'action', action: 'say', project: repo, id: t0.id, arg: { text: 'Senza risposta' } });
    assert.ok(!term.sent.includes('Senza risposta'));
    // «Procedi senza punto»: inviato, nessun punto nuovo
    answers.push({ match: MATCH, reply: 'Procedi senza punto' });
    await f.send({ type: 'action', action: 'say', project: repo, id: t0.id, arg: { text: 'Senza punto' } });
    assert.strictEqual(term.sent[term.sent.length - 1], 'Senza punto');
    assert.strictEqual((await CP.list(wt, t0.id)).length, n0, 'nessun punto');
    // «Riprova»: l'altra finestra intanto ha finito → il punto si salva, poi il messaggio parte
    answers.push({ match: MATCH, get reply() { fs.unlinkSync(busy); return 'Riprova'; } });
    await f.send({ type: 'action', action: 'say', project: repo, id: t0.id, arg: { text: 'Riprovato' } });
    assert.strictEqual(term.sent[term.sent.length - 1], 'Riprovato');
    const cp = (await CP.list(wt, t0.id))[0];
    assert.ok(cp.reason === 'say' && cp.label === 'Riprovato' && cp.n > n0, 'punto salvato al secondo tentativo');
    // ripresa di una sessione chiusa, «Annulla»: nessun terminale nuovo
    term.dispose();
    hold();
    answers.push({ match: MATCH, reply: 'Annulla' });
    await f.send({ type: 'action', action: 'resume', project: repo, id: t0.id });
    assert.strictEqual(f.terminals.length, 1, 'nessuna ripresa');
    // stesso contenuto dell'ultimo punto: nessun doppione e nessuna domanda
    fs.unlinkSync(busy);
    const before = asked();
    await f.send({ type: 'action', action: 'resume', project: repo, id: t0.id });
    assert.strictEqual(f.terminals.length, 2, 'ripresa');
    assert.strictEqual((await CP.list(wt, t0.id))[0].n, cp.n, 'nessun punto doppione');
    assert.strictEqual(asked(), before);
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    delete process.env.MAAT_STUDIO_NATIVE_DIR; delete process.env.MAAT_STUDIO_CP_LOCK_MS;
  }
});

// Chiusura improvvisa a metà di un ritorno (VS Code o l'aggancio uccisi): restano i lucchetti con il pid di un processo
// morto, un indice temporaneo abbandonato e i file a metà. Al riavvio niente è bloccato e si recupera tutto tornando al
// punto «Prima del ritorno», che si salva prima di toccare un file; indice vero, HEAD e ramo non sono mai stati toccati.
test('chiusura improvvisa a metà di un ritorno: lucchetti orfani ripresi, file recuperabili, git intatto', async () => {
  const { repo, wt, t } = await taskRepo();
  const p1 = (await CP.create(wt, t.id, { reason: 'start' })).checkpoint;
  put(wt, 'a.js', 'lavoro dell\'agente\n'); put(wt, 'nuovo.js', 'nuovo\n');
  const head = sh(wt, 'rev-parse', 'HEAD'), index = sh(wt, 'ls-files', '-s');
  // il ritorno era partito: punto «prima del ritorno» salvato, un file riscritto, l'altro non ancora tolto
  const r0 = await CP.create(wt, t.id, { reason: 'before-restore', force: true });
  const busy = path.join(await G.commonDir(repo), 'maat-studio', 'busy');
  fs.mkdirSync(busy, { recursive: true });
  for (const k of [`cp-${t.id}`, `task-${t.id}`]) fs.writeFileSync(path.join(busy, `${k}.json`), JSON.stringify({ pid: 999999, at: Date.now(), what: 'ripristino', token: 'morto' }));
  fs.writeFileSync(path.join(os.tmpdir(), 'maat-studio-ripristino-abbandonato'), 'indice a metà');
  put(wt, 'a.js', 'const a = 1;\n');
  assert.strictEqual(sh(wt, 'rev-parse', 'HEAD'), head);
  assert.strictEqual(sh(wt, 'ls-files', '-s'), index, 'l\'indice vero non si tocca');
  // al riavvio: si torna al punto di prima del ritorno, senza aspettare i lucchetti del processo morto
  process.env.MAAT_STUDIO_CP_LOCK_MS = '300';
  try {
    const r = await CP.restore(repo, t.id, r0.checkpoint.n);
    assert.ok(r.exact);
  } finally { delete process.env.MAAT_STUDIO_CP_LOCK_MS; }
  assert.strictEqual(read(wt, 'a.js'), 'lavoro dell\'agente\n');
  assert.strictEqual(read(wt, 'nuovo.js'), 'nuovo\n');
  // e il ritorno voluto si rifà da capo
  assert.ok((await CP.restore(repo, t.id, p1.n)).exact);
  assert.ok(!has(wt, 'nuovo.js'));
  assert.strictEqual(sh(wt, 'rev-parse', 'HEAD'), head);
  fs.unlinkSync(path.join(os.tmpdir(), 'maat-studio-ripristino-abbandonato'));
});

// Un turno appena avviato da Maat Studio (avvio, o ripresa con un messaggio): fra l'apertura del terminale e il momento in
// cui lo stato diventa «al lavoro», lo stato è ancora quello vecchio («tocca a te»). Il ritorno a un punto lo prendeva
// per fermo e riscriveva i file sotto l'agente. Il segno dell'agente con «turn», più recente dello stato, conta come lavoro.
test('ritorno a un punto: rifiutato appena avviato un turno, prima che lo stato diventi «al lavoro»', async () => {
  const { repo, wt, t } = await taskRepo();
  const p1 = (await CP.create(wt, t.id)).checkpoint;
  put(wt, 'a.js', 'dopo\n');
  // fine del turno di prima, poi ripresa con un messaggio: il segno del turno è più recente dello stato
  A.writeStatus(wt, { step: 'code', state: 'waiting', native: true });
  await new Promise(r => setTimeout(r, 20));
  await CP.markAgent(wt, t.id, true, { turn: true });
  await assert.rejects(CP.restore(repo, t.id, p1.n), e => e instanceof A.UserError && /sta lavorando adesso/.test(e.message));
  assert.strictEqual(read(wt, 'a.js'), 'dopo\n', 'niente cambiato');
  // il turno finisce (stato scritto dopo il segno): si può
  await new Promise(r => setTimeout(r, 20));
  A.writeStatus(wt, { step: 'code', state: 'waiting', native: true });
  assert.ok((await CP.restore(repo, t.id, p1.n)).exact);
  // terminale solo aperto (nessun turno, come dopo un ricaricamento della finestra): si può, come prima
  put(wt, 'a.js', 'ancora\n');
  await CP.markAgent(wt, t.id, true);
  assert.ok((await CP.restore(repo, t.id, p1.n)).exact);
  await CP.markAgent(wt, t.id, false);
});

// Nella stessa finestra, mentre la ripresa è ancora in corso (il terminale non c'è ancora): il ritorno la rifiuta subito.
test('pannello: «Torna a questo punto» rifiutato mentre la task si sta avviando o riprendendo', async () => {
  const Module = require('module');
  const { fakeVscode } = require('./helpers');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-rbl-')));
  process.env.MAAT_STUDIO_NATIVE_DIR = path.join(root, 'agganci');
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  put(repo, 'a.txt', 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const last = () => f.posted.filter(m => m.type === 'model').pop().data;
  process.env.MAAT_STUDIO_CP_LOCK_MS = '5000';
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'free' } });
    const t0 = last().projects[0].tasks.find(t => t.title === 'Coupon'), wt = t0.worktree;
    const p1 = (await CP.list(wt, t0.id))[0];
    f.terminals[0].dispose();
    A.writeStatus(wt, { step: 'code', state: 'waiting', native: true });
    put(wt, 'a.txt', 'cambiato\n');
    await f.vscode._cmds['maatStudio.refresh']();
    // un'altra finestra tiene per un attimo i punti: la ripresa aspetta il suo punto, senza terminale
    const busy = path.join(await G.commonDir(repo), 'maat-studio', 'busy', `cp-${t0.id}.json`);
    fs.mkdirSync(path.dirname(busy), { recursive: true });
    fs.writeFileSync(busy, JSON.stringify({ pid: process.ppid, at: Date.now(), what: 'punti di ripristino', token: 'altra' }));
    const resuming = f.send({ type: 'action', action: 'resume', project: repo, id: t0.id });
    await new Promise(r => setTimeout(r, 300));
    assert.strictEqual(f.terminals.length, 1, 'la ripresa è ancora in corso');
    answers.push('Torna a questo punto');
    await f.send({ type: 'action', action: 'cpRestore', project: repo, id: t0.id, arg: p1.n });
    assert.ok(f.shown.some(m => /sta lavorando adesso/.test(m)), `rifiutato: ${f.shown.slice(-3).join(' | ')}`);
    assert.strictEqual(read(wt, 'a.txt'), 'cambiato\n', 'niente cambiato');
    fs.unlinkSync(busy);
    await resuming;
    assert.strictEqual(f.terminals.length, 2, 'ripresa');
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    delete process.env.MAAT_STUDIO_NATIVE_DIR; delete process.env.MAAT_STUDIO_CP_LOCK_MS;
  }
});
