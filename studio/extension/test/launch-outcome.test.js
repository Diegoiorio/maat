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
    const saved = fs.readdirSync(path.join(wt, '.maat', 'studio')).filter(n => /^answers-[\w-]+\.md$/.test(n));
    assert.strictEqual(saved.length, 1);
    assert.match(fs.readFileSync(path.join(wt, '.maat', 'studio', saved[0]), 'utf8'), /Sì/, 'le risposte sono salvate (nel file di questo invio)');
    assert.ok(!fs.existsSync(path.join(wt, '.maat', 'studio', 'answers.md')), 'answers.md, quello che legge l\'agente, non cambia per un invio non arrivato');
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

// Installazione pulita (0.18.3): la cartella delle sessioni di Claude Code non c'è ancora. Prima Maat Studio «non
// giudicava» e riprendeva una conversazione inesistente («No conversation found» nel terminale). Ora: senza la cartella
// e senza il segno dell'aggancio d'avvio (session.json, che porta il trascritto vero anche con una cartella di
// configurazione diversa) la conversazione non c'è; con il segno sì.
test('installazione pulita: senza la cartella delle sessioni una task mai partita riparte da capo, una sessione mai nata non si riprende', async () => {
  await withExt(async ({ f, repo, answers }) => {
    fs.rmSync(process.env.MAAT_STUDIO_CLAUDE_PROJECTS, { recursive: true, force: true }); // mai usato Claude Code qui
    const realCreate = CP.create;
    let fail = true;
    CP.create = async (...a) => { if (fail) throw new Error('disco pieno'); return realCreate(...a); };
    try {
      answers.push({ match: MATCH, reply: 'Annulla' });
      await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Listino', mode: 'free' } });
      fail = false;
      const t0 = (await M.loadRegistry(repo)).tasks.find(t => t.title === 'Listino');
      assert.ok(!t0.sessionId && t0.sessionTracked);
      // 1. mai partita: «Riprendi» la avvia da capo, con la sua sessione
      await f.send({ type: 'action', action: 'resume', project: repo, id: t0.id });
      assert.strictEqual(f.terminals.length, 1);
      const args = f.terminals[0].creationOptions.shellArgs;
      assert.ok(!args.includes('--continue') && !args.includes('--resume'), `parte da capo: ${args.join(' ')}`);
      const sid = args[args.indexOf('--session-id') + 1];
      assert.ok(sid);
      // 2. il terminale si è aperto ma Claude Code non ha mai scritto la conversazione (si è chiuso subito): la ripresa
      //    non prova «--resume» su una sessione che non c'è, lo dice e propone una sessione nuova
      f.terminals[0].dispose();
      await f.send({ type: 'ready' });
      answers.push({ match: /non si trova più/, reply: undefined });
      await f.send({ type: 'action', action: 'resume', project: repo, id: t0.id });
      assert.strictEqual(f.terminals.length, 1, 'nessun terminale con una ripresa destinata a fallire');
      assert.ok(f.shown.some(m => /non si trova più/.test(m)), f.shown.join('\n'));
      // 3. una cartella di configurazione diversa (CLAUDE_CONFIG_DIR solo nel terminale): l'aggancio d'avvio ha scritto il
      //    trascritto vero, che c'è: la sessione si riprende
      const wt = (await M.loadRegistry(repo)).tasks.find(t => t.id === t0.id).worktree;
      const other = path.join(path.dirname(repo), 'altra-config', 'projects', 'x'); fs.mkdirSync(other, { recursive: true });
      fs.writeFileSync(path.join(other, `${sid}.jsonl`), '{}\n');
      fs.mkdirSync(path.join(wt, '.maat', 'studio'), { recursive: true });
      fs.writeFileSync(path.join(wt, '.maat', 'studio', 'session.json'), JSON.stringify({ session_id: sid, transcript_path: path.join(other, `${sid}.jsonl`), source: 'startup' }));
      await f.send({ type: 'action', action: 'resume', project: repo, id: t0.id });
      assert.strictEqual(f.terminals.length, 2);
      const a3 = f.terminals[1].creationOptions.shellArgs;
      assert.ok(a3.includes('--resume') && a3.includes(sid), a3.join(' '));
      // 4. una task mai partita ma con il segno d'avvio (una sessione partita da fuori Maat Studio con gli agganci): non
      //    riparte da capo
      fail = true;
      answers.push({ match: MATCH, reply: 'Annulla' });
      await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Seconda', mode: 'free' } });
      fail = false;
      const t1 = (await M.loadRegistry(repo)).tasks.find(t => t.title === 'Seconda');
      fs.mkdirSync(path.join(t1.worktree, '.maat', 'studio'), { recursive: true });
      fs.writeFileSync(path.join(t1.worktree, '.maat', 'studio', 'session.json'), JSON.stringify({ session_id: 'y', source: 'startup' }));
      await f.send({ type: 'ready' });
      await f.send({ type: 'action', action: 'resume', project: repo, id: t1.id });
      const a4 = f.terminals[f.terminals.length - 1].creationOptions.shellArgs;
      assert.ok(!a4.includes('--session-id'), `c'è stata una sessione: si riprende, non si riparte: ${a4.join(' ')}`);
    } finally { CP.create = realCreate; }
  });
});

// Invii di risposte che si incrociano (0.18.3). Prima: un solo answers.md, scritto PRIMA di sapere se la riga arrivava;
// una seconda finestra (che non può consegnare: l'agente è aperto nella prima) lo sovrascriveva lo stesso, e l'agente
// leggeva risposte diverse da quelle della riga ricevuta. Ora ogni invio ha il suo file e answers.md cambia solo dopo
// una consegna riuscita.
test('risposte: invii che si incrociano non si coprono; un invio non arrivato non cambia ciò che l\'agente legge', async () => {
  await withExt(async ({ f, repo }) => {
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Doppio', mode: 'free' } });
    const t = (await M.loadRegistry(repo)).tasks.find(x => x.title === 'Doppio');
    const studio = path.join(t.worktree, '.maat', 'studio');
    const statusPath = path.join(t.worktree, '.maat', 'status.json');
    const ask = () => { S.writeJson(statusPath, { step: 'plan', state: 'waiting', questions: [{ id: 'q1', text: 'A o B?', options: ['A', 'B'] }] }); };
    ask(); await f.send({ type: 'ready' });
    const term = f.terminals[0];
    const lines = () => term.sent.filter(x => /^Ho risposto/.test(x));
    const fileOf = l => /leggi \.maat\/studio\/(answers-[\w-]+\.md) e continua\.$/.exec(l)[1];
    // 1. un invio da un'altra finestra che non arriva (la sua scrittura c'è, la consegna no): answers.md non cambia
    await f.send({ type: 'action', action: 'answers', project: repo, arg: { target: 'task', id: t.id, answers: { q1: { choice: ['A'] } } } });
    assert.strictEqual(lines().length, 1);
    const fa = fileOf(lines()[0]), mdA = fs.readFileSync(path.join(studio, fa), 'utf8');
    assert.match(mdA, /Scelta: A/);
    assert.strictEqual(fs.readFileSync(path.join(studio, 'answers.md'), 'utf8'), mdA, 'answers.md: l\'ultimo invio arrivato');
    S.writeAnswers({ answersPath: path.join(studio, 'answers.md'), statusPath, cwd: t.worktree, md: '# Risposte\n\nScelta: B\n', mark: false, id: 'altra-finestra' });
    assert.strictEqual(fs.readFileSync(path.join(studio, fa), 'utf8'), mdA, 'il file che l\'agente sta per leggere non cambia');
    assert.strictEqual(fs.readFileSync(path.join(studio, 'answers.md'), 'utf8'), mdA, 'nemmeno answers.md');
    // 2. due invii insieme dalla stessa finestra (doppio clic, due moduli): ogni riga nomina il suo file, intatto
    ask(); await f.send({ type: 'ready' });
    await Promise.all(['A', 'B'].map(c => f.send({ type: 'action', action: 'answers', project: repo, arg: { target: 'task', id: t.id, answers: { q1: { choice: [c] } } } })));
    const sent = lines().slice(1);
    assert.ok(sent.length >= 1, 'almeno un invio arrivato');
    const files = sent.map(fileOf);
    assert.strictEqual(new Set(files).size, files.length, 'file diversi');
    const contents = files.map(n => fs.readFileSync(path.join(studio, n), 'utf8'));
    assert.ok(contents.every(c => /Scelta: (A|B)\n/.test(c)));
    if (sent.length === 2) assert.notStrictEqual(contents[0], contents[1], 'le due risposte restano distinte');
    assert.ok(contents.includes(fs.readFileSync(path.join(studio, 'answers.md'), 'utf8')), 'answers.md è uno degli invii arrivati');
    // 3. i file vecchi non si accumulano oltre il limite
    for (let i = 0; i < 25; i++) S.writeAnswers({ answersPath: path.join(studio, 'answers.md'), statusPath, cwd: t.worktree, md: `n${i}`, mark: false, id: `vecchio-${String(i).padStart(2, '0')}` });
    assert.ok(fs.readdirSync(studio).filter(n => /^answers-/.test(n)).length <= 20);
  });
});

// «Riprendi tutte» (0.18.3): l'errore di una ripresa non ferma le altre. Prima il giro si interrompeva alla prima che
// falliva, senza riprendere le successive e senza dire niente.
test('Riprendi tutte: una ripresa che fallisce non ferma le altre, e si dice quale', async () => {
  await withExt(async ({ f, repo }) => {
    for (const r of ['Uno', 'Due', 'Tre']) await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: r, mode: 'free' } });
    assert.strictEqual(f.terminals.length, 3);
    for (const x of f.terminals) x.dispose();
    await f.send({ type: 'ready' });
    const make = f.vscode.window.createTerminal;
    f.vscode.window.createTerminal = o => { if (/Due/.test(o.name)) throw new Error('shell non trovata'); return make(o); };
    try {
      await f.send({ type: 'action', action: 'resumeAll', project: repo });
    } finally { f.vscode.window.createTerminal = make; }
    const reopened = f.terminals.slice(3).map(x => x.creationOptions.name);
    assert.ok(reopened.some(n => /Uno/.test(n)) && reopened.some(n => /Tre/.test(n)), 'le altre ripartono: ' + reopened.join(' | '));
    const toast = f.posted.filter(m => m.type === 'toast').pop();
    assert.match(toast.text, /Riprese 2 sessioni su 3/);
    assert.match(toast.text, /«Due»/);
  });
});
