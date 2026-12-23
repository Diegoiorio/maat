'use strict';
require('./lang-it');
// Operazioni incompatibili: unione, «Unisci tutte», annullamento, rimozione e test della stessa task non si sovrappongono,
// né nella stessa finestra di VS Code né fra finestre diverse; senza lucchetto non si scrive niente.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const M = require('../lib/model');
const A = require('../lib/actions');
const S = require('../lib/studio');
const U = require('../lib/usage');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-lock-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'src', 'orders.ts'), 'export const orders = [];\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return { root, repo };
}
async function twoTasks(repo) {
  const a = await A.createTask(repo, { request: 'Esporta ordini' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'a.ts'), 'export const a = 1;\n');
  const b = await A.createTask(repo, { request: 'Storico ordini' });
  fs.writeFileSync(path.join(b.worktree, 'src', 'b.ts'), 'export const b = 1;\n');
  return { a, b };
}
const busyDir = repo => path.join(repo, '.git', 'maat-studio', 'busy');
const regFile = repo => path.join(repo, '.git', 'maat-studio', 'tasks.json');
// un processo vivo (un'altra finestra) e il pid di uno già finito
function liveChild() { return spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore' }); }
function deadPid() { return new Promise(res => { const ch = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' }); ch.on('exit', () => res(ch.pid)); }); }
const settle = ps => Promise.allSettled(ps);
// chi arriva prima dipende dai tempi di git: conta solo che ne passi esattamente una
const oneWins = r => { assert.deepStrictEqual(r.map(x => x.status).sort(), ['fulfilled', 'rejected']); return r.findIndex(x => x.status === 'rejected'); };

test('stessa finestra: due unioni insieme (doppio clic) → ne parte una sola, l\'altra è rifiutata', async () => {
  const { repo } = fixture();
  const { a, b } = await twoTasks(repo);
  const before = sh(repo, 'rev-parse', 'HEAD');
  const r = await settle([A.mergeTask(repo, a.id), A.mergeTask(repo, b.id)]);
  const lost = oneWins(r);
  assert.ok(r[lost].reason instanceof A.UserError);
  assert.match(r[lost].reason.message, /già in corso in questa finestra/);
  assert.strictEqual(sh(repo, 'rev-list', '--count', `${before}..HEAD`, '--merges'), '1', 'una sola unione');
  assert.strictEqual(fs.readdirSync(busyDir(repo)).length, 0, 'segnali tolti');
  await A.mergeTask(repo, [a, b][lost].id); // finita la prima, la seconda si può fare
  assert.strictEqual(sh(repo, 'rev-list', '--count', `${before}..HEAD`, '--merges'), '2');
});

test('stessa finestra: la stessa unione due volte → una sola', async () => {
  const { repo } = fixture();
  const { a } = await twoTasks(repo);
  const before = sh(repo, 'rev-parse', 'HEAD');
  oneWins(await settle([A.mergeTask(repo, a.id), A.mergeTask(repo, a.id)]));
  assert.strictEqual(sh(repo, 'rev-list', '--count', `${before}..HEAD`, '--merges'), '1');
});

test('unione e annullamento insieme: incompatibili; due annullamenti insieme: uno solo', async () => {
  const { repo } = fixture();
  const { a, b } = await twoTasks(repo);
  await A.mergeTask(repo, a.id);
  const head = sh(repo, 'rev-parse', 'HEAD');
  let r = await settle([A.revertTask(repo, a.id), A.mergeTask(repo, b.id)]);
  const lost = oneWins(r);
  assert.match(r[lost].reason.message, /questa finestra/);
  const reg = await M.loadRegistry(repo);
  const ra = reg.tasks.find(t => t.id === a.id), rb = reg.tasks.find(t => t.id === b.id);
  assert.strictEqual(sh(repo, 'rev-list', '--count', `${head}..HEAD`), lost === 0 ? '2' : '1', 'solo i commit dell\'operazione passata');
  assert.deepStrictEqual([!!ra.reverted, !!rb.merged], lost === 0 ? [false, true] : [true, false]);
  // due annullamenti della stessa task insieme
  if (lost === 1) await A.mergeTask(repo, b.id);
  const h2 = sh(repo, 'rev-parse', 'HEAD');
  r = await settle([A.revertTask(repo, b.id), A.revertTask(repo, b.id)]);
  oneWins(r);
  assert.strictEqual(sh(repo, 'rev-list', '--count', `${h2}..HEAD`), '1', 'un solo revert');
});

test('«Unisci tutte»: il ramo principale resta preso per tutta la sequenza, anche fra un\'unione e l\'altra', async () => {
  const { repo } = fixture();
  const { a, b } = await twoTasks(repo);
  await A.withMainLock(repo, 'all', async ({ merge }) => {
    await merge(a.id);
    // nel buco fra due unioni: né un annullamento né un'altra unione possono entrare
    await assert.rejects(A.revertTask(repo, a.id), /già in corso in questa finestra/);
    await assert.rejects(A.mergeTask(repo, b.id), /già in corso in questa finestra/);
    await merge(b.id);
  });
  const reg = await M.loadRegistry(repo);
  assert.deepStrictEqual(reg.tasks.map(t => [t.id, !!t.merged, !!t.reverted]), [[a.id, true, false], [b.id, true, false]]);
  assert.strictEqual(fs.readdirSync(busyDir(repo)).length, 0);
});

test('test di una task in corso: niente unione né rimozione di quella task (e viceversa); le altre sì', async () => {
  const { repo } = fixture();
  const { a, b } = await twoTasks(repo);
  const t = await M.claimBusy(repo, `test-${a.id}`, 'Esporta ordini');
  assert.ok(t.ok);
  const head = sh(repo, 'rev-parse', 'HEAD');
  await assert.rejects(A.mergeTask(repo, a.id), /Sono in corso i test di «Esporta ordini»/);
  await assert.rejects(A.removeTask(repo, a.id, { force: true }), /Sono in corso i test/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), head, 'nessuna unione');
  assert.ok(fs.existsSync(a.worktree), 'worktree non tolto');
  assert.ok((await M.claimBusy(repo, `test-${a.id}`)).ok === false, 'i test della stessa task non ripartono (nemmeno qui)');
  await A.mergeTask(repo, b.id); // un'altra task si unisce
  t.release();
  // al contrario: mentre una task si unisce o si toglie, i suoi test non partono
  const k = await M.claimBusy(repo, `task-${a.id}`);
  assert.ok(k.ok);
  const c = await M.claimBusy(repo, `test-${a.id}`);
  assert.strictEqual(c.ok, false);
  assert.strictEqual(c.conflict, `task-${a.id}`);
  k.release();
  assert.ok(!fs.existsSync(path.join(busyDir(repo), `test-${a.id}.json`)), 'il rifiutato non lascia il suo segnale');
  await A.mergeTask(repo, a.id);
});

test('un\'altra finestra viva tiene il ramo principale: annullamento e unione rifiutati, niente scritto', async () => {
  const { repo } = fixture();
  const { a, b } = await twoTasks(repo);
  await A.mergeTask(repo, a.id);
  const ch = liveChild();
  try {
    fs.writeFileSync(path.join(busyDir(repo), 'merge.json'), JSON.stringify({ pid: ch.pid, at: Date.now(), what: 'altra' }));
    const head = sh(repo, 'rev-parse', 'HEAD'), reg = fs.readFileSync(regFile(repo), 'utf8');
    await assert.rejects(A.revertTask(repo, a.id), /Un'altra finestra di VS Code sta unendo una task o annullando/);
    await assert.rejects(A.mergeTask(repo, b.id), /Un'altra finestra di VS Code sta unendo/);
    assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), head);
    assert.strictEqual(fs.readFileSync(regFile(repo), 'utf8'), reg, 'registro intatto');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(busyDir(repo), 'merge.json'), 'utf8')).pid, ch.pid, 'il segnale altrui resta');
  } finally { ch.kill(); }
});

test('segnale di un processo morto, o mio di una vita precedente (stesso pid, non tenuto): si riprende', async () => {
  const { repo } = fixture();
  const { a, b } = await twoTasks(repo);
  fs.mkdirSync(busyDir(repo), { recursive: true });
  fs.writeFileSync(path.join(busyDir(repo), 'merge.json'), JSON.stringify({ pid: await deadPid(), at: Date.now(), what: 'x' }));
  await A.mergeTask(repo, a.id);
  fs.writeFileSync(path.join(busyDir(repo), 'merge.json'), JSON.stringify({ pid: process.pid, at: Date.now(), what: 'vecchio' }));
  await A.mergeTask(repo, b.id);
  assert.deepStrictEqual(fs.readdirSync(busyDir(repo)), [], 'nessun avanzo');
});

test('segnale non scrivibile: nessun via libera, niente unione', async () => {
  const { repo } = fixture();
  const { a } = await twoTasks(repo);
  fs.mkdirSync(path.dirname(busyDir(repo)), { recursive: true });
  fs.writeFileSync(busyDir(repo), 'non una cartella'); // la cartella dei segnali non si può creare
  const c = await M.claimBusy(repo, 'merge');
  assert.strictEqual(c.ok, false);
  assert.ok(c.error);
  const head = sh(repo, 'rev-parse', 'HEAD');
  await assert.rejects(A.mergeTask(repo, a.id), /Non riesco a segnare l'operazione come in corso/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), head);
});

test('lucchetto del registro tenuto da un processo vivo: errore, nessuna scrittura; morto o vecchio: recuperato', async () => {
  const { repo } = fixture();
  await A.createTask(repo, { request: 'Uno' });
  const p = regFile(repo), lock = p + '.lock';
  const disk = fs.readFileSync(p, 'utf8');
  const reg = await M.loadRegistry(repo);
  reg.tasks.push({ id: 'nuova', title: 'Nuova' });
  const ch = liveChild();
  try {
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: ch.pid, token: 'x', at: Date.now() }));
    let ran = false;
    assert.throws(() => M.withFileLock(lock, () => { ran = true; }, { waitMs: 200 }), e => e.code === 'EMAATLOCK' && /Non ho salvato niente/.test(e.message));
    assert.strictEqual(ran, false, 'la scrittura non parte');
    const t0 = Date.now();
    await assert.rejects(M.saveRegistry(repo, reg), e => e.code === 'EMAATLOCK');
    assert.ok(Date.now() - t0 >= 3500, 'ha aspettato prima di rinunciare');
    assert.strictEqual(fs.readFileSync(p, 'utf8'), disk, 'registro non sovrascritto');
    assert.ok(fs.existsSync(path.join(lock, 'owner.json')), 'il lucchetto altrui resta');
  } finally { ch.kill(); }
  // il proprietario è morto: si riprende subito, anche se il lucchetto è recente
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: await deadPid(), token: 'y', at: Date.now() }));
  await M.saveRegistry(repo, reg);
  assert.ok(JSON.parse(fs.readFileSync(p, 'utf8')).tasks.some(t => t.id === 'nuova'));
  assert.ok(!fs.existsSync(lock));
  // lucchetto vuoto (versione precedente) e vecchio: scaduto
  fs.mkdirSync(lock);
  const old = new Date(Date.now() - 60000); fs.utimesSync(lock, old, old);
  assert.strictEqual(M.withFileLock(lock, () => 7), 7);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(p)).filter(n => /\.lock|\.stale/.test(n)), [], 'nessun avanzo');
});

test('consumi: lucchetto occupato → il riepilogo arriva lo stesso, usage.json non si sovrascrive', async () => {
  const { repo } = fixture();
  const f = path.join(repo, '.git', 'maat-studio', 'usage.json');
  S.writeJson(f, { sessions: { s0: { total: 5 } } });
  const before = fs.readFileSync(f, 'utf8');
  const ch = liveChild();
  try {
    fs.mkdirSync(f + '.lock');
    fs.writeFileSync(path.join(f + '.lock', 'owner.json'), JSON.stringify({ pid: ch.pid, token: 'z', at: Date.now() }));
    const sum = await U.track(repo, { tasks: [{ id: 't1', title: 'T', usage: { sessionId: 's1', total: 10, today: 10, week: 10 } }] });
    assert.ok(sum);
    assert.strictEqual(fs.readFileSync(f, 'utf8'), before);
  } finally { ch.kill(); }
});

test('unione fatta in git ma registro bloccato: lo dice; riprovando si annota l\'unione giusta e resta annullabile', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Esporta ordini' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'a.ts'), 'export const a = 1;\n');
  const lock = regFile(repo) + '.lock';
  const ch = liveChild();
  process.env.MAAT_STUDIO_SAVE_RETRIES = '0';
  let unione;
  try {
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: ch.pid, token: 'x', at: Date.now() }));
    await assert.rejects(A.mergeTask(repo, a.id), /Unione di «Esporta ordini»: fatto in git \(commit [0-9a-f]{8}\).*non l'ho annotato/);
    unione = sh(repo, 'rev-parse', 'HEAD');
    assert.match(sh(repo, 'log', '-1', '--format=%s'), /^Maat: Esporta ordini/, 'git ha unito');
    assert.ok(!(await M.loadRegistry(repo)).tasks.find(x => x.id === a.id).merged, 'non annotata');
  } finally { ch.kill(); fs.rmSync(lock, { recursive: true, force: true }); delete process.env.MAAT_STUDIO_SAVE_RETRIES; }
  // altra finestra chiusa: si riprova, git non crea niente, ma l'unione di prima si ritrova e si annota
  await A.mergeTask(repo, a.id);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), unione);
  const r = (await M.loadRegistry(repo)).tasks.find(x => x.id === a.id);
  assert.strictEqual(r.mergeCommit, unione);
  assert.strictEqual(r.emptyMerge, false);
  await A.revertTask(repo, a.id);
  assert.ok(!fs.existsSync(path.join(repo, 'src', 'a.ts')), 'annullabile');
});

test('riverifica finale dentro i lucchetti dell\'unione: se non vale non unisce; se vale unisce', async () => {
  const { repo } = fixture();
  const { a } = await twoTasks(repo);
  const head = sh(repo, 'rev-parse', 'HEAD');
  let seen = null;
  const check = async () => {
    seen = ['merge', `task-${a.id}`].map(k => fs.existsSync(path.join(busyDir(repo), `${k}.json`)));
    return 'esito scaduto';
  };
  await assert.rejects(A.mergeTask(repo, a.id, check), e => e.stale === true && /esito scaduto/.test(e.message));
  assert.deepStrictEqual(seen, [true, true], 'la riverifica gira con il ramo principale e la task presi');
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), head, 'niente unito');
  assert.ok(!(await M.loadRegistry(repo)).tasks.find(x => x.id === a.id).merged);
  assert.ok(!fs.existsSync(path.join(busyDir(repo), 'merge.json')), 'lucchetti rilasciati');
  await A.mergeTask(repo, a.id, async () => null);
  assert.strictEqual((await M.loadRegistry(repo)).tasks.find(x => x.id === a.id).merged, true);
});
