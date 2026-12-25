'use strict';
require('./lang-it');
// Esiti degli avvii e degli invii all'agente: un'operazione annullata o non riuscita non si annuncia come riuscita e
// non cambia lo stato della task. Repository git veri in cartelle temporanee, VS Code finto (test/helpers.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const CP = require('../lib/checkpoints');
const G = require('../lib/git');
const S = require('../lib/studio');
const M = require('../lib/model');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const put = (wt, f, s) => { fs.mkdirSync(path.dirname(path.join(wt, f)), { recursive: true }); fs.writeFileSync(path.join(wt, f), s); };
const MATCH = /Non riesco a salvare il punto di ripristino/;

async function withExt(fn) {
  const { fakeVscode } = require('./helpers');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-lo-')));
  process.env.MAAT_STUDIO_NATIVE_DIR = path.join(root, 'agganci');
  // una cartella delle sessioni di Claude Code finta e vuota: si sa dire se una task ha mai avuto una conversazione
  process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(root, 'sessioni');
  fs.mkdirSync(process.env.MAAT_STUDIO_CLAUDE_PROJECTS);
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
  process.env.MAAT_STUDIO_CP_LOCK_MS = '150';
  const last = () => f.posted.filter(m => m.type === 'model').pop().data;
  // un'altra finestra viva tiene i punti della task: il punto del turno non si salva finché non si toglie
  const lock = async id => {
    const busy = path.join(await G.commonDir(repo), 'maat-studio', 'busy', `cp-${id}.json`);
    fs.mkdirSync(path.dirname(busy), { recursive: true });
    return { hold: () => fs.writeFileSync(busy, JSON.stringify({ pid: process.ppid, at: Date.now(), what: 'punti di ripristino', token: 'altra' })), free: () => fs.rmSync(busy, { force: true }) };
  };
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    await fn({ f, repo, answers, last, lock });
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    for (const k of ['MAAT_STUDIO_NATIVE_DIR', 'MAAT_STUDIO_CP_LOCK_MS', 'MAAT_STUDIO_CLAUDE_PROJECTS']) delete process.env[k];
  }
}

// Il difetto riprodotto: task in attesa di risposte, terminale chiuso, risposte dal pannello, punto non salvato,
// «Annulla». Prima: nessun terminale, ma stato «running», domande tolte, «Risposte inviate» nel registro e nel pannello.
test('risposte a terminale chiuso, punto non salvato, «Annulla»: domande e stato restano, nessun «inviate»', async () => {
  await withExt(async ({ f, repo, answers, last, lock }) => {
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'change' } });
    const t0 = last().projects[0].tasks.find(t => t.title === 'Coupon'), wt = t0.worktree;
    assert.strictEqual(f.terminals.length, 1);
    // la conversazione di Claude Code c'è (il trascritto): la sessione si può riprendere
    const SE = require('../lib/sessions');
    const sid = (await M.loadRegistry(repo)).tasks.find(t => t.id === t0.id).sessionId;
    put(path.join(process.env.MAAT_STUDIO_CLAUDE_PROJECTS, SE.encodeCwd(wt)), `${sid}.jsonl`, '{}\n');
    const statusPath = path.join(wt, '.maat', 'status.json');
    const waiting = { step: 'plan', state: 'waiting', note: 'Una cosa da decidere', questions: [{ id: 'q1', text: 'Vale per gli ospiti?' }] };
    S.writeJson(statusPath, waiting);
    f.terminals[0].dispose();
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(last().projects[0].tasks.find(t => t.id === t0.id).questions.length, 1);
    put(wt, 'a.txt', 'cambiato\n');
    const l = await lock(t0.id);
    l.hold();
    const answersLogged = async () => (await S.readEvents(repo)).filter(e => e.type === 'answer').length;
    const before = { posted: f.posted.length, events: await answersLogged() };
    answers.push({ match: MATCH, reply: 'Annulla' });
    await f.send({ type: 'action', action: 'answers', project: repo, arg: { target: 'task', id: t0.id, answers: { q1: { text: 'Sì' } } } });
    assert.strictEqual(f.terminals.length, 1, 'nessuna ripresa');
    const st = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
    assert.strictEqual(st.state, 'waiting', 'lo stato resta «aspetta te»');
    assert.deepStrictEqual(st.questions, waiting.questions, 'le domande restano');
    const posted = f.posted.slice(before.posted);
    assert.ok(!posted.some(m => m.type === 'answersSent'), 'il modulo non si svuota');
    assert.ok(posted.some(m => m.type === 'answersNotSent'), 'il pannello smette di aspettare');
    assert.ok(!posted.some(m => m.type === 'toast' && /Risposte inviate/.test(m.text)), 'nessun «inviate»');
    assert.ok(posted.some(m => m.type === 'toast' && /Risposte non inviate/.test(m.text)));
    assert.strictEqual(await answersLogged(), before.events, 'nessun evento di successo nel registro');
    assert.match(fs.readFileSync(path.join(wt, '.maat', 'studio', 'answers.md'), 'utf8'), /Sì/, 'le risposte sono salvate');
    // l'altra finestra ha finito: le stesse risposte partono, la sessione riprende e solo ora lo stato cambia
    l.free();
    await f.send({ type: 'action', action: 'answers', project: repo, arg: { target: 'task', id: t0.id, answers: { q1: { text: 'Sì' } } } });
    assert.strictEqual(f.terminals.length, 2, 'sessione ripresa');
    assert.match(f.terminals[1].creationOptions.shellArgs.join(' '), new RegExp(`--resume ${sid} Ho risposto nel pannello di Maat Studio`));
    const st2 = JSON.parse(fs.readFileSync(statusPath, 'utf8'));
    assert.strictEqual(st2.state, 'running');
    assert.ok(!st2.questions, 'domande tolte solo a invio riuscito');
    assert.ok(f.posted.some(m => m.type === 'answersSent' && m.key === `task:${t0.id}`));
    assert.strictEqual(await answersLogged(), before.events + 1, 'una riga «Risposte inviate»');
  });
});

test('risposte a terminale aperto, «Annulla» sul punto: niente al terminale, stato e domande invariati', async () => {
  await withExt(async ({ f, repo, answers, last, lock }) => {
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Sconto', mode: 'change' } });
    const t0 = last().projects[0].tasks.find(t => t.title === 'Sconto'), wt = t0.worktree;
    const statusPath = path.join(wt, '.maat', 'status.json');
    S.writeJson(statusPath, { step: 'plan', state: 'waiting', questions: [{ id: 'q1', text: 'Quanto?' }] });
    await f.vscode._cmds['maatStudio.refresh']();
    put(wt, 'a.txt', 'cambiato\n');
    const l = await lock(t0.id); l.hold();
    answers.push({ match: MATCH, reply: 'Annulla' });
    await f.send({ type: 'action', action: 'answers', project: repo, arg: { target: 'task', id: t0.id, answers: { q1: { text: '10%' } } } });
    assert.deepStrictEqual(f.terminals[0].sent, [], 'niente al terminale');
    assert.strictEqual(JSON.parse(fs.readFileSync(statusPath, 'utf8')).questions.length, 1);
    l.free();
  });
});

// L'agente risponde prima che Maat Studio segni le risposte: il suo stato nuovo vale più del nostro.
test('markAnswered non sovrascrive uno stato cambiato dall\'agente nel frattempo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-ma-'));
  const p = path.join(dir, 'status.json');
  S.writeJson(p, { state: 'waiting', questions: [{ id: 'a' }] });
  const raw = fs.readFileSync(p, 'utf8');
  S.writeJson(p, { state: 'waiting', questions: [{ id: 'b' }] }); // nuove domande dell'agente
  assert.strictEqual(S.markAnswered(p, raw), false);
  assert.strictEqual(JSON.parse(fs.readFileSync(p, 'utf8')).questions[0].id, 'b');
  assert.strictEqual(S.markAnswered(p, fs.readFileSync(p, 'utf8')), true);
  assert.strictEqual(JSON.parse(fs.readFileSync(p, 'utf8')).state, 'running');
  fs.writeFileSync(p, '{ rotto');
  assert.strictEqual(S.markAnswered(p), false, 'un file rotto non si tocca');
});

// Primo avvio annullato: prima restava registrata una sessione di Claude mai nata, e «Riprendi» la cercava
// (--resume <id> → errore nel terminale). Ora la sessione si registra all'apertura del terminale e una task mai partita
// alla ripresa parte da capo. E «Avviata» non compare.
test('primo avvio annullato: nessuna sessione fantasma, nessun «Avviata», «Riprendi» la avvia da capo', async () => {
  await withExt(async ({ f, repo, answers, last }) => {
    // il primo punto non si salva: la cartella dei punti della task è tenuta da un'altra finestra viva
    const common = await G.commonDir(repo);
    const busyDir = path.join(common, 'maat-studio', 'busy');
    fs.mkdirSync(busyDir, { recursive: true });
    const realCreate = CP.create;
    let fail = true;
    CP.create = async (...a) => { if (fail) throw new Error('disco pieno'); return realCreate(...a); };
    try {
      answers.push({ match: MATCH, reply: 'Annulla' });
      await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Listino', mode: 'free' } });
      assert.strictEqual(f.terminals.length, 0, 'nessun terminale');
      const posted = f.posted.filter(m => m.type === 'toast').map(m => m.text);
      assert.ok(!posted.some(x => /^Avviata/.test(x)), 'nessun «Avviata»');
      assert.ok(posted.some(x => /l'agente non è partito/.test(x)));
      const t0 = (await M.loadRegistry(repo)).tasks.find(t => t.title === 'Listino');
      assert.ok(!t0.sessionId, 'nessuna sessione registrata per un avvio che non c\'è stato');
      fail = false;
      await f.send({ type: 'action', action: 'resume', project: repo, id: t0.id });
      assert.strictEqual(f.terminals.length, 1);
      const args = f.terminals[0].creationOptions.shellArgs;
      assert.ok(!args.includes('--continue') && !args.includes('--resume'), `parte da capo: ${args.join(' ')}`);
      const i = args.indexOf('--session-id');
      assert.ok(i >= 0, args.join(' '));
      assert.strictEqual((await M.loadRegistry(repo)).tasks.find(t => t.id === t0.id).sessionId, args[i + 1], 'registrata ora');
      // una task di prima della 0.18.0 (senza sessionTracked), senza id di sessione e senza trascritto: non riparte da
      // capo (rieseguirebbe la richiesta sul lavoro già fatto), si riprende l'ultima conversazione
      fail = true;
      answers.push({ match: MATCH, reply: 'Annulla' });
      await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Vecchia', mode: 'free' } });
      fail = false;
      const reg = await M.loadRegistry(repo);
      const old = reg.tasks.find(t => t.title === 'Vecchia');
      assert.ok(old && !old.sessionId && old.sessionTracked, 'task nuova: segnata, senza sessione');
      delete old.sessionTracked;
      await M.saveRegistry(repo, reg);
      await f.send({ type: 'ready' }); // il pannello rilegge l'elenco
      const before = f.terminals.length;
      await f.send({ type: 'action', action: 'resume', project: repo, id: old.id });
      assert.strictEqual(f.terminals.length, before + 1);
      const args2 = f.terminals[f.terminals.length - 1].creationOptions.shellArgs;
      assert.ok(!args2.includes('--session-id'), `task vecchia: riprende, non riparte: ${args2.join(' ')}`);
      void last;
    } finally { CP.create = realCreate; }
  });
});

test('risposte sotto lucchetto: con il lucchetto preso da un\'altra finestra si aspetta; poi si scrive e il lucchetto sparisce', () => {
  const os = require('os');
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-ans-')));
  const answersPath = path.join(dir, 'answers.md'), statusPath = path.join(dir, 'status.json');
  fs.writeFileSync(statusPath, JSON.stringify({ step: 'q', state: 'waiting', questions: [{ id: 'a' }] }));
  // un lucchetto vivo di un altro processo (scade per età dopo 15 s): l'attesa massima è 4 s, poi un errore chiaro
  fs.mkdirSync(answersPath + '.lock'); fs.writeFileSync(path.join(answersPath + '.lock', 'owner.json'), JSON.stringify({ pid: process.pid, token: 'altra', at: Date.now() }));
  const t0 = Date.now();
  assert.throws(() => S.writeAnswers({ answersPath, statusPath, cwd: dir, md: 'x' }));
  assert.ok(Date.now() - t0 >= 3500, 'ha aspettato');
  assert.ok(!fs.existsSync(answersPath), 'niente scritto senza lucchetto');
  fs.rmSync(answersPath + '.lock', { recursive: true });
  const raw = fs.readFileSync(statusPath, 'utf8');
  S.writeAnswers({ answersPath, statusPath, cwd: dir, md: '# r', mark: false });
  assert.strictEqual(S.markAnswered(statusPath, raw, answersPath), true);
  assert.strictEqual(JSON.parse(fs.readFileSync(statusPath, 'utf8')).state, 'running');
  assert.ok(!fs.existsSync(answersPath + '.lock'), 'lucchetto tolto');
});
