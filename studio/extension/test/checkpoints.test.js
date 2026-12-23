'use strict';
require('./lang-it');
// Punti di ripristino delle task (lib/checkpoints.js): istantanee del worktree sotto refs/maat-studio/checkpoints/,
// senza toccare indice, HEAD e ramo; ritorno a un punto annullabile; rifiuti; ref tolti con la task.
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

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const read = (wt, f) => fs.readFileSync(path.join(wt, f), 'utf8');
const has = (wt, f) => fs.existsSync(path.join(wt, f));

async function taskRepo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-cp-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'b\n');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'c.js'), 'c\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), '*.log\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const t = await A.createTask(repo, { request: 'Coupon', mode: 'free' });
  return { root, repo, t, wt: t.worktree };
}
// lo stato git che i punti non devono toccare: HEAD, cima del ramo, indice (contenuto), ramo corrente
const gitState = (wt, branch) => ({ head: sh(wt, 'rev-parse', 'HEAD'), tip: sh(wt, 'rev-parse', branch), index: sh(wt, 'ls-files', '-s'), branch: sh(wt, 'symbolic-ref', '--short', 'HEAD') });

test('punti: creati sotto un ref privato senza toccare indice, HEAD e ramo; niente doppioni; al massimo 30', async () => {
  const { wt, t } = await taskRepo();
  const before = gitState(wt, t.branch);
  const r1 = await CP.create(wt, t.id, { reason: 'start', label: 'Coupon' });
  assert.ok(r1.created);
  assert.strictEqual(r1.checkpoint.n, 1);
  assert.strictEqual(sh(wt, 'rev-parse', `refs/maat-studio/checkpoints/${t.id}/1`), r1.checkpoint.commit);
  const again = await CP.create(wt, t.id, { reason: 'say' });
  assert.strictEqual(again.created, false, 'stesso contenuto: nessun punto nuovo');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'a2\n');
  fs.writeFileSync(path.join(wt, 'nuovo.txt'), 'n\n'); // non tracciato: conta
  fs.writeFileSync(path.join(wt, 'x.log'), 'ignorato\n'); // ignorato: non conta
  const r2 = await CP.create(wt, t.id, { reason: 'say', label: 'Messaggio\ncon a capo' });
  assert.ok(r2.created);
  const ls = sh(wt, 'ls-tree', '-r', '--name-only', r2.checkpoint.tree).split('\n');
  assert.ok(ls.includes('nuovo.txt') && !ls.includes('x.log') && !ls.some(f => f.startsWith('.maat')), ls.join(','));
  const list = await CP.list(wt, t.id);
  assert.deepStrictEqual(list.map(c => c.n), [2, 1], 'dal più recente');
  assert.strictEqual(list[0].reason, 'say');
  assert.strictEqual(list[0].label, 'Messaggio con a capo');
  assert.ok(Math.abs(list[0].at - Date.now()) < 60000);
  assert.deepStrictEqual(gitState(wt, t.branch), before, 'indice, HEAD e ramo come prima');
  assert.match(sh(wt, 'status', '--porcelain'), /a\.txt/, 'le modifiche restano dove sono');
  for (let i = 0; i < 32; i++) { fs.writeFileSync(path.join(wt, 'giro.txt'), `${i}\n`); await CP.create(wt, t.id, { reason: 'prompt' }); }
  const all = await CP.list(wt, t.id);
  assert.strictEqual(all.length, CP.MAX, 'al massimo 30');
  assert.strictEqual(all[0].n, 34);
  assert.strictEqual(all[all.length - 1].n, 5, 'tolti i più vecchi');
  assert.strictEqual(sh(wt, 'for-each-ref', `refs/maat-studio/checkpoints/${t.id}/`).split('\n').length, CP.MAX);
  assert.deepStrictEqual(gitState(wt, t.branch), before);
});

test('ritorno a un punto: file modificati, tolti, aggiunti e non tracciati; ignorati e .maat intatti; ramo e commit fermi; annullabile', async () => {
  const { repo, wt, t } = await taskRepo();
  fs.writeFileSync(path.join(wt, 'vecchio.txt'), 'non tracciato di allora\n');
  const p1 = (await CP.create(wt, t.id, { reason: 'start' })).checkpoint;
  // l'agente lavora: un commit sul ramo e poi modifiche non salvate
  fs.writeFileSync(path.join(wt, 'b.txt'), 'b committato\n');
  sh(wt, 'add', 'b.txt'); sh(wt, 'commit', '-q', '-m', 'lavoro');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'a cambiato\n');
  fs.unlinkSync(path.join(wt, 'src', 'c.js'));
  fs.unlinkSync(path.join(wt, 'vecchio.txt'));
  fs.mkdirSync(path.join(wt, 'nuova', 'sotto'), { recursive: true });
  fs.writeFileSync(path.join(wt, 'nuova', 'sotto', 'n.js'), 'n\n');
  fs.writeFileSync(path.join(wt, 'debug.log'), 'ignorato\n');
  fs.writeFileSync(path.join(wt, '.maat', 'mio.txt'), 'di Maat\n');
  const before = gitState(wt, t.branch);
  const r = await CP.restore(repo, t.id, p1.n);
  assert.ok(r.exact, 'contenuto uguale al punto');
  assert.strictEqual(read(wt, 'a.txt'), 'a\n');
  assert.strictEqual(read(wt, 'b.txt'), 'b\n', 'anche il file committato dopo torna com\'era');
  assert.strictEqual(read(wt, 'src/c.js'), 'c\n', 'il file tolto torna');
  assert.strictEqual(read(wt, 'vecchio.txt'), 'non tracciato di allora\n', 'il non tracciato di allora torna');
  assert.ok(!has(wt, 'nuova'), 'il file aggiunto dopo sparisce, con le cartelle vuote');
  assert.strictEqual(read(wt, 'debug.log'), 'ignorato\n', 'gli ignorati non si toccano');
  assert.strictEqual(read(wt, '.maat/mio.txt'), 'di Maat\n', '.maat non si tocca');
  assert.deepStrictEqual(gitState(wt, t.branch), before, 'ramo, commit e indice come prima');
  assert.strictEqual(await G.contentTree(wt), p1.tree);
  // il punto «prima del ritorno» c'è ed è lo stato di prima: tornandoci si annulla
  assert.strictEqual(r.before.reason, 'before-restore');
  assert.notStrictEqual(r.before.n, p1.n);
  const back = await CP.restore(repo, t.id, r.before.n);
  assert.ok(back.exact);
  assert.strictEqual(read(wt, 'a.txt'), 'a cambiato\n');
  assert.strictEqual(read(wt, 'b.txt'), 'b committato\n');
  assert.ok(!has(wt, 'src/c.js') && !has(wt, 'vecchio.txt'));
  assert.strictEqual(read(wt, 'nuova/sotto/n.js'), 'n\n');
  assert.deepStrictEqual(gitState(wt, t.branch), before);
});

test('ritorno a un punto: rifiutato con un\'operazione di git a metà, con la task occupata, su un punto che non c\'è', async () => {
  const { repo, wt, t } = await taskRepo();
  const p1 = (await CP.create(wt, t.id)).checkpoint;
  fs.writeFileSync(path.join(wt, 'a.txt'), 'dopo\n');
  const mh = path.resolve(wt, sh(wt, 'rev-parse', '--git-path', 'MERGE_HEAD'));
  fs.writeFileSync(mh, sh(wt, 'rev-parse', 'HEAD') + '\n');
  await assert.rejects(CP.restore(repo, t.id, p1.n), e => e instanceof A.UserError && /a metà \(MERGE_HEAD\)/.test(e.message));
  fs.unlinkSync(mh);
  assert.strictEqual(read(wt, 'a.txt'), 'dopo\n', 'niente cambiato');
  for (const key of [`test-${t.id}`, `task-${t.id}`]) {
    const c = await M.claimBusy(repo, key, 'altro');
    assert.ok(c.ok);
    try { await assert.rejects(CP.restore(repo, t.id, p1.n), e => e instanceof A.UserError && /test|unione/.test(e.message), key); } finally { c.release(); }
  }
  await assert.rejects(CP.restore(repo, t.id, 99), e => e instanceof A.UserError && /non esiste più/.test(e.message));
  assert.strictEqual(read(wt, 'a.txt'), 'dopo\n', 'niente cambiato');
  assert.strictEqual((await CP.list(wt, t.id)).length, 1, 'nessun punto «prima del ritorno» per un ritorno rifiutato');
  const r = await CP.restore(repo, t.id, p1.n);
  assert.strictEqual(read(wt, 'a.txt'), 'a\n', 'libera: si torna');
  assert.ok(r.exact);
  // l'agente al lavoro: il pannello lo chiede prima (terminale vivo, stato «run», non fermo)
  assert.match(CP.agentWorking({ title: 'Coupon', st: 'run', idleMin: 0 }, true), /sta lavorando/);
  assert.strictEqual(CP.agentWorking({ title: 'Coupon', st: 'you', idleMin: 0 }, true), null);
  assert.strictEqual(CP.agentWorking({ title: 'Coupon', st: 'run', idleMin: 12 }, true), null, 'ferma da tanto: si può');
  assert.strictEqual(CP.agentWorking({ title: 'Coupon', st: 'run', idleMin: 0 }, false), null, 'terminale chiuso');
});

test('togliere la task toglie i suoi punti (e solo i suoi)', async () => {
  const { repo, wt, t } = await taskRepo();
  const t2 = await A.createTask(repo, { request: 'Altra', mode: 'free' });
  await CP.create(wt, t.id);
  fs.writeFileSync(path.join(wt, 'a.txt'), 'x\n');
  await CP.create(wt, t.id);
  await CP.create(t2.worktree, t2.id);
  assert.strictEqual((await CP.list(repo, t.id)).length, 2, 'i ref sono comuni a tutti i worktree');
  await A.removeTask(repo, t.id, { force: true });
  assert.strictEqual(sh(repo, 'for-each-ref', `refs/maat-studio/checkpoints/${t.id}/`), '');
  assert.strictEqual((await CP.list(repo, t2.id)).length, 1, 'quelli dell\'altra restano');
});
