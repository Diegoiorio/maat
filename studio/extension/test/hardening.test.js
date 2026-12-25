'use strict';
require('./lang-it');
// Regressioni dell'audit di stabilizzazione: ogni test riproduce un difetto trovato (repository git veri in cartelle
// temporanee) e prova la correzione.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const A = require('../lib/actions');
const M = require('../lib/model');
const G = require('../lib/git');
const S = require('../lib/studio');
const CP = require('../lib/checkpoints');
const RP = require('../lib/replay');
const PR = require('../lib/proc');
const U = require('../lib/update');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const put = (wt, f, s) => { fs.mkdirSync(path.dirname(path.join(wt, f)), { recursive: true }); fs.writeFileSync(path.join(wt, f), s); };
const has = (wt, f) => fs.existsSync(path.join(wt, f));

async function taskRepo(request = 'Coupon') {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-hd-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  put(repo, 'a.js', 'const a = 1;\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const t = await A.createTask(repo, { request, mode: 'free' });
  return { root, repo, t, wt: t.worktree };
}

// Un aggancio commit-msg del repository rifiuta il messaggio «Maat: …»: prima il ramo principale restava a metà unione
// (MERGE_HEAD, file della task nell'indice) e ogni operazione dopo era rifiutata.
test('unione rifiutata da un aggancio del repository: ramo principale com\'era, nessuna unione a metà', async t0 => {
  if (process.platform === 'win32') return t0.skip('aggancio sh');
  const { repo, wt, t } = await taskRepo();
  put(wt, 'b.js', 'nuovo\n');
  const hooks = path.join(await G.commonDir(repo), 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(path.join(hooks, 'commit-msg'), '#!/bin/sh\ngrep -q "^Maat:" "$1" && { echo "messaggio rifiutato dal progetto" >&2; exit 1; }\nexit 0\n', { mode: 0o755 });
  const head = sh(repo, 'rev-parse', 'HEAD');
  await assert.rejects(A.mergeTask(repo, t.id), e => e instanceof A.UserError && /rimasto com'era/.test(e.message) && /rifiutato/.test(e.message));
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), head);
  assert.ok(!has(path.join(await G.commonDir(repo)), 'MERGE_HEAD'), 'nessuna unione a metà');
  assert.strictEqual(sh(repo, 'status', '--porcelain', '--untracked-files=no'), '', 'indice e file del ramo principale come prima');
  assert.ok(!(await M.loadRegistry(repo)).tasks.find(x => x.id === t.id).merged, 'la task non risulta unita');
});

// Un repository annidato senza commit (git init in una sottocartella): git add -A si fermava e ogni punto di ripristino
// falliva, a ogni turno.
test('repository annidato vuoto: il punto di ripristino si salva lo stesso, senza la cartella annidata', async () => {
  const { wt, t } = await taskRepo();
  put(wt, 'b.js', 'b\n');
  fs.mkdirSync(path.join(wt, 'sotto'));
  sh(path.join(wt, 'sotto'), 'init', '-q');
  const r = await CP.create(wt, t.id, { reason: 'manual' });
  assert.strictEqual(r.created, true);
  const files = sh(wt, 'ls-tree', '-r', '--name-only', r.checkpoint.tree).split('\n');
  assert.ok(files.includes('b.js'), 'il resto c\'è');
  assert.ok(!files.some(f => f.startsWith('sotto')), 'la cartella annidata no');
  assert.deepStrictEqual(await G.addAll(wt, ['.'], { GIT_INDEX_FILE: path.join(os.tmpdir(), `ms-idx-${process.pid}-${Date.now()}`) }), ['sotto']);
});

// Ritorno a un punto di prima che ci fosse un repository annidato (nei punti è un riferimento, al suo posto sul disco c'è
// una cartella): unlink su una cartella falliva e il ritorno intero tornava indietro.
test('ritorno a un punto di prima di un repository annidato: la cartella resta, il resto torna', async () => {
  const { repo, wt, t } = await taskRepo();
  const p1 = (await CP.create(wt, t.id, { reason: 'start' })).checkpoint;
  const sub = path.join(wt, 'lib2');
  fs.mkdirSync(sub); sh(sub, 'init', '-q'); sh(sub, 'config', 'user.email', 't@e'); sh(sub, 'config', 'user.name', 't');
  put(sub, 'x.txt', 'x\n'); sh(sub, 'add', '-A'); sh(sub, 'commit', '-q', '-m', 'x');
  put(wt, 'a.js', 'cambiato\n');
  const p2 = (await CP.create(wt, t.id, { reason: 'manual' })).checkpoint;
  assert.match(sh(wt, 'ls-tree', p2.tree, 'lib2'), /^160000 /, 'nel punto la cartella annidata è un riferimento');
  const r = await CP.restore(repo, t.id, p1.n);
  assert.ok(r.skipped.includes('lib2'), JSON.stringify(r));
  assert.ok(has(wt, 'lib2/x.txt'), 'il repository annidato non si cancella');
  assert.strictEqual(fs.readFileSync(path.join(wt, 'a.js'), 'utf8'), 'const a = 1;\n', 'il resto è tornato');
});

test('potatura dei punti: tornando al più vecchio, quel punto resta nell\'elenco', async () => {
  const { repo, wt, t } = await taskRepo();
  for (let i = 0; i < CP.MAX; i++) { put(wt, 'a.js', `v${i}\n`); await CP.create(wt, t.id, { reason: 'manual' }); }
  const all = await CP.list(wt, t.id);
  assert.strictEqual(all.length, CP.MAX);
  const oldest = all[all.length - 1];
  put(wt, 'a.js', 'ultimo\n');
  await CP.restore(repo, t.id, oldest.n);
  assert.ok((await CP.list(wt, t.id)).some(c => c.n === oldest.n), 'il punto a cui si è tornati c\'è ancora');
});

// Un registro rovinato da fuori valeva come vuoto e il salvataggio dopo lo riscriveva: task perse senza traccia.
test('registro delle task illeggibile: copia salvata prima che un salvataggio lo riscriva', async () => {
  const { repo } = await taskRepo();
  const p = path.join(await G.commonDir(repo), 'maat-studio', 'tasks.json');
  const broken = fs.readFileSync(p, 'utf8').slice(0, 40);
  fs.writeFileSync(p, broken);
  M.takeDamaged();
  assert.deepStrictEqual((await M.loadRegistry(repo)).tasks, []);
  const copies = M.takeDamaged();
  assert.strictEqual(copies.length, 1);
  assert.strictEqual(fs.readFileSync(copies[0], 'utf8'), broken, 'la copia è il file com\'era');
  await M.loadRegistry(repo);
  assert.deepStrictEqual(M.takeDamaged(), [], 'una copia sola per lo stesso contenuto');
});

// Rimozione interrotta (su Windows, un programma con la cartella aperta): la cartella non è più un worktree e la task
// non si toglieva più (git status lì falliva o girava sul repository che la contiene).
test('task con la cartella rimasta a metà rimozione: si toglie, la cartella resta e si dice', async () => {
  const { repo, wt, t } = await taskRepo();
  fs.rmSync(path.join(wt, '.git'));
  sh(repo, 'worktree', 'prune');
  const r = await A.removeTask(repo, t.id, { force: true });
  assert.strictEqual(r.leftover, wt);
  assert.ok(fs.existsSync(path.join(wt, 'a.js')), 'la cartella non si cancella da sola');
  assert.ok(!(await M.loadRegistry(repo)).tasks.some(x => x.id === t.id));
  assert.strictEqual(sh(repo, 'branch', '--list', t.branch), '', 'ramo tolto');
});

test('id delle bozze: niente percorsi fuori dalla cartella delle bozze', async () => {
  const { repo } = await taskRepo();
  await assert.rejects(S.saveDraft(repo, { id: '../..' }));
  await assert.rejects(S.deleteDraft(repo, '../../..', repo));
  assert.ok(fs.existsSync(path.join(repo, 'a.js')), 'la cartella principale c\'è');
  assert.strictEqual(await S.getDraft(repo, '../x'), null);
  const d = await S.saveDraft(repo, { fields: { title: 'ok' } });
  assert.ok(await S.getDraft(repo, d.id));
});

// Un punto preso a turno iniziato (dal pannello, in ritardo, o salvato a mano) ha già le modifiche dell'agente: non vale
// come «il codice prima del turno».
test('moviola: un punto preso dopo l\'inizio del turno non è il punto di prima del turno', () => {
  const T0 = 1_000_000;
  const turns = [{ at: T0, files: [{ kind: 'edit', file: 'a.js' }] }, { at: T0 + 600000, files: [] }];
  const before = { n: 1, at: T0 - 1000, reason: 'start', tree: 't1', commit: 'c1' };
  const late = { n: 2, at: T0 + 60000, reason: 'late', tree: 't2', commit: 'c2' };
  const manual = { n: 3, at: T0 + 120000, reason: 'manual', tree: 't3', commit: 'c3' };
  const steps = RP.steps(turns, [before, late, manual]);
  assert.strictEqual(steps[0].point.n, 1, 'il punto di prima resta quello dell\'avvio');
  const hookLate = { n: 4, at: T0 + 5000, reason: 'prompt', tree: 't4', commit: 'c4' }; // l'aggancio, appena dopo l'ora del trascritto
  assert.strictEqual(RP.steps(turns, [before, hookLate])[0].point.n, 4, 'il punto dell\'aggancio vale');
  assert.strictEqual(RP.steps(turns, [late])[0].point, null, 'solo un punto tardivo: nessun punto di prima');
});

// L'aggancio non ha salvato il punto (tempo scaduto, errore): prima il pannello ne prendeva uno al giro dopo e lo
// presentava come «prima di un tuo messaggio».
test('punto dell\'aggancio non salvato: il pannello lo dice e salva un punto «late», non «prima del messaggio»', async () => {
  const TLH = require('../lib/timeline-host');
  const { repo, wt, t } = await taskRepo();
  const posted = [];
  const h = TLH.create({ vscode: { window: {} }, post: m => posted.push(m), busy: x => x, alive: () => null, out: { appendLine() {} }, findTask: () => ({}), baseScheme: 'x', UserError: A.UserError });
  const pf = path.join(wt, '.maat', 'studio', 'prompt.json');
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'Ora lo sconto' }));
  const task = { ...t, st: 'run' };
  await h.promptCheckpoints({ repo, tasks: [task] }); // visto per la prima volta, fresco: senza esito dell'aggancio
  // l'aggancio sta ancora partendo (nessun esito per questo messaggio): niente avviso e niente punto «late»
  assert.ok(!posted.some(m => m.type === 'toast'), JSON.stringify(posted));
  assert.ok(!(await CP.list(wt, t.id)).some(c => c.reason === 'late'));
  // esito «failed» dell'aggancio per questo messaggio
  put(wt, 'a.js', 'già cambiato dall\'agente\n');
  const mt = Date.now() + 5; fs.utimesSync(pf, mt / 1000, mt / 1000);
  require('../lib/cp-hook').record(wt, { id: 'h1', prompt: fs.statSync(pf).mtimeMs, state: 'failed', error: 'lucchetto occupato' });
  await h.promptCheckpoints({ repo, tasks: [task] });
  const cp = (await CP.list(wt, t.id))[0];
  assert.ok(cp && cp.reason === 'late', JSON.stringify(cp));
  assert.ok(posted.some(m => m.type === 'toast' && /non si è salvato \(lucchetto occupato\)/.test(m.text)));
  // esito «created»: nessun punto in più
  const n = (await CP.list(wt, t.id)).length;
  const mt2 = Date.now() + 10; fs.utimesSync(pf, mt2 / 1000, mt2 / 1000);
  require('../lib/cp-hook').record(wt, { id: 'h2', prompt: fs.statSync(pf).mtimeMs, state: 'created', n: 9 });
  await h.promptCheckpoints({ repo, tasks: [task] });
  assert.strictEqual((await CP.list(wt, t.id)).length, n);
});

test('aggancio del punto: esito scritto (trying → created) per il messaggio', async () => {
  const { wt, t } = await taskRepo();
  put(wt, '.maat/studio/prompt.json', JSON.stringify({ prompt: 'ciao' }));
  put(wt, 'a.js', 'x\n');
  process.env.MAAT_STUDIO_WT = wt; process.env.MAAT_STUDIO_TASK = t.id;
  try { await require('../lib/cp-hook').main(); } finally { delete process.env.MAAT_STUDIO_WT; delete process.env.MAAT_STUDIO_TASK; delete process.env.MAAT_STUDIO_CP_LOCK_MS; }
  const rec = JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', 'cp-hook.json'), 'utf8'));
  assert.strictEqual(rec.state, 'created');
  assert.strictEqual(rec.prompt, fs.statSync(path.join(wt, '.maat', 'studio', 'prompt.json')).mtimeMs);
});

// codex.cmd di npm in un terminale: node-pty lo farebbe partire da cmd.exe, che esegue «"» e «&» del testo libero.
test('terminale con un .cmd di npm: parte node con lo script, senza cmd.exe; testi pericolosi riconosciuti', () => {
  const cmd = 'D:\\tools\\npm\\codex.cmd';
  const text = '@ECHO off\r\nGOTO start\r\n:start\r\nSETLOCAL\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n';
  const script = 'D:\\tools\\npm\\node_modules\\@openai\\codex\\bin\\codex.js';
  const exists = f => f === script;
  const p = PR.terminalPlan(cmd, ['" & calc & "'], { read: () => text, exists, findNode: () => 'C:\\node\\node.exe' });
  assert.deepStrictEqual(p, { exe: 'C:\\node\\node.exe', args: [script, '" & calc & "'] });
  assert.strictEqual(PR.terminalPlan(cmd, [], { read: () => text, exists: () => false, findNode: () => 'n' }), null, 'script assente');
  assert.strictEqual(PR.terminalPlan(cmd, [], { read: () => '@echo off\r\nfoo.exe %*', exists, findNode: () => 'n' }), null, 'non è un .cmd di npm');
  // pnpm e yarn scrivono %~dp0 invece di %dp0%
  const pn = 'D:\\tools\\pnpm\\claude.cmd';
  const pnText = '@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\..\\claude-code\\cli.js" %*\r\n) ELSE (\r\n  node  "%~dp0\\..\\claude-code\\cli.js" %*\r\n)\r\n';
  const pnScript = 'D:\\tools\\claude-code\\cli.js';
  assert.deepStrictEqual(PR.terminalPlan(pn, ['a " b'], { read: () => pnText, exists: f => f === pnScript, findNode: () => 'C:\\node\\node.exe' }), { exe: 'C:\\node\\node.exe', args: [pnScript, 'a " b'] });
  for (const s of ['a " & b', '100%', 'x | y', 'a > b', 'c^d', 'e!']) assert.ok(PR.unsafeForCmd(s), s);
  assert.ok(!PR.unsafeForCmd('Aggiungi il coupon, con test.'));
});

test('aggiornamento: solo indirizzi https di GitHub', () => {
  assert.ok(U.allowed('https://github.com/Diegoiorio/maat/releases/download/x/a.vsix'));
  assert.ok(U.allowed('https://objects.githubusercontent.com/github-production-release-asset/1'));
  assert.ok(U.allowed('https://release-assets.githubusercontent.com/x'));
  assert.ok(!U.allowed('http://github.com/x'));
  assert.ok(!U.allowed('https://github.com.evil.example/x'));
  assert.ok(!U.allowed('https://evil.example/github.com'));
});

// Il registro delle attività cresce per sempre e si leggeva tutto a ogni aggiornamento del pannello.
test('registro delle attività lungo: si legge solo la coda, ultime voci intatte', async () => {
  const { repo } = await taskRepo();
  const f = path.join(await S.home(repo), 'activity.jsonl');
  const filler = JSON.stringify({ at: 1, type: 'status', text: 'x'.repeat(500) }) + '\n';
  fs.writeFileSync(f, filler.repeat(5000)); // circa 2,5 MB
  for (let i = 0; i < 3; i++) await S.logEvent(repo, { type: 'answer', text: `ultima ${i}` });
  const ev = await S.readEvents(repo, 400);
  assert.strictEqual(ev.length, 400);
  assert.deepStrictEqual(ev.slice(-3).map(e => e.text), ['ultima 0', 'ultima 1', 'ultima 2']);
  assert.ok(ev.every(e => e && e.type), 'nessuna riga tagliata a metà');
});
