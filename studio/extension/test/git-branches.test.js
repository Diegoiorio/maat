'use strict';
require('./lang-it');
// Gestione dei rami (0.18.2): ogni task ricorda il ramo da cui parte e lì si unisce; si può unire in un ramo non aperto
// nella cartella principale (senza toccarla); modifiche non salvate nella cartella principale non bloccano l'unione se
// non toccano gli stessi file; «Annulla e cancella» salva una copia del lavoro prima di cancellarlo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const M = require('../lib/model');
const A = require('../lib/actions');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-rami-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); fs.writeFileSync(path.join(repo, 'b.txt'), 'b\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  sh(repo, 'branch', 'develop');
  fs.writeFileSync(path.join(repo, 'd.txt'), 'develop\n'); sh(repo, 'checkout', '-q', 'develop'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'develop'); sh(repo, 'checkout', '-q', 'main');
  return { root, repo };
}

test('la task parte dal ramo scelto, lo ricorda, e una task nata da lei lo eredita', async () => {
  const { repo } = fixture();
  const t = await A.createTask(repo, { request: 'Su develop', mode: 'free', base: 'develop' });
  assert.strictEqual(t.base, 'develop');
  assert.strictEqual(sh(t.worktree, 'rev-parse', 'HEAD'), sh(repo, 'rev-parse', 'develop'));
  const reg = await M.loadRegistry(repo);
  assert.strictEqual(await A.taskBase(repo, reg, reg.tasks[0]), 'develop');
  const child = await A.createTask(repo, { request: 'Seguito', mode: 'free', fromTaskId: t.id });
  assert.strictEqual(child.base, 'develop', 'una task nata dal ramo di un\'altra si unisce dove si unisce l\'altra');
  // senza scelta: il ramo principale del progetto, scritto nella task
  const plain = await A.createTask(repo, { request: 'Senza scelta', mode: 'free' });
  assert.strictEqual(plain.base, 'main');
  // un ramo che non c'è, o un nome strano: rifiutato, nessuna task
  await assert.rejects(A.createTask(repo, { request: 'X', mode: 'free', base: 'non-esiste' }));
  await assert.rejects(A.createTask(repo, { request: 'Y', mode: 'free', base: '--output=x' }));
  assert.strictEqual((await M.loadRegistry(repo)).tasks.length, 3);
  const { all, current, project } = await A.localBranches(repo);
  assert.deepStrictEqual(all.slice().sort(), ['develop', 'main']);
  assert.strictEqual(current, 'main'); assert.strictEqual(project, 'main');
});

test('unione in un ramo non aperto: la cartella principale non si tocca, il ramo avanza', async () => {
  const { repo } = fixture();
  const t = await A.createTask(repo, { request: 'Su develop', mode: 'free', base: 'develop' });
  fs.writeFileSync(path.join(t.worktree, 'nuovo.txt'), 'task\n');
  // modifiche non salvate nella cartella principale (su main): restano dove sono
  fs.writeFileSync(path.join(repo, 'a.txt'), 'mia modifica\n');
  const mainBefore = sh(repo, 'rev-parse', 'main');
  const c = await A.mergeCheck(repo, t.id);
  assert.deepStrictEqual(c.problems, []);
  assert.strictEqual(c.base, 'develop'); assert.strictEqual(c.where, 'aside');
  await A.mergeTask(repo, t.id);
  assert.strictEqual(sh(repo, 'branch', '--show-current'), 'main', 'la cartella principale resta sul suo ramo');
  assert.strictEqual(sh(repo, 'rev-parse', 'main'), mainBefore, 'main non cambia');
  assert.strictEqual(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'mia modifica\n', 'le modifiche non salvate restano');
  assert.ok(!fs.existsSync(path.join(repo, 'nuovo.txt')));
  assert.strictEqual(sh(repo, 'show', 'develop:nuovo.txt'), 'task');
  assert.match(sh(repo, 'log', '-1', '--format=%s', 'develop'), /Maat: Su develop/);
  const reg = await M.loadRegistry(repo);
  assert.strictEqual(reg.tasks[0].mergedInto, 'develop');
  // nessuna cartella temporanea rimasta fra i worktree
  assert.strictEqual(sh(repo, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).length, 2, 'principale + task: la cartella temporanea è tolta');
});

test('unione nel ramo aperto: modifiche non salvate in altri file ok, negli stessi file o in stage no', async () => {
  const { repo } = fixture();
  const t = await A.createTask(repo, { request: 'Cambia b', mode: 'free' });
  fs.writeFileSync(path.join(t.worktree, 'b.txt'), 'task\n');
  // stesso file: rifiutata, niente cambia
  fs.writeFileSync(path.join(repo, 'b.txt'), 'mia\n');
  let c = await A.mergeCheck(repo, t.id);
  assert.ok(c.problems.some(p => /stessi file.*b\.txt/.test(p)), c.problems.join(' | '));
  await assert.rejects(A.mergeTask(repo, t.id), /modifiche non salvate/);
  // file nuovo non tracciato con lo stesso nome di uno che la task aggiunge: rifiutata anche questa
  sh(repo, 'checkout', '-q', '--', 'b.txt');
  fs.writeFileSync(path.join(t.worktree, 'c.txt'), 'task\n');
  fs.writeFileSync(path.join(repo, 'c.txt'), 'mio\n');
  c = await A.mergeCheck(repo, t.id);
  assert.ok(c.problems.some(p => /c\.txt/.test(p)), c.problems.join(' | '));
  fs.rmSync(path.join(repo, 'c.txt'));
  // in stage: rifiutata
  fs.writeFileSync(path.join(repo, 'a.txt'), 'in stage\n'); sh(repo, 'add', 'a.txt');
  c = await A.mergeCheck(repo, t.id);
  assert.ok(c.problems.some(p => /area di stage/.test(p)), c.problems.join(' | ')); assert.strictEqual(c.scm, true, 'si propone il Controllo del codice sorgente');
  sh(repo, 'reset', '-q');
  // altro file, non in stage: si unisce e la modifica resta
  c = await A.mergeCheck(repo, t.id);
  assert.deepStrictEqual(c.problems, []); assert.strictEqual(c.where, 'here'); assert.strictEqual(c.mainDirty, 1); assert.strictEqual(c.scm, false);
  await A.mergeTask(repo, t.id);
  assert.strictEqual(fs.readFileSync(path.join(repo, 'b.txt'), 'utf8').replace(/\r/g, ''), 'task\n');
  assert.strictEqual(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'in stage\n');
  assert.strictEqual(sh(repo, 'status', '--porcelain'), 'M a.txt');
});

test('unione in un ramo aperto in un\'altra cartella: rifiutata con il percorso; scelta esplicita di un altro ramo', async () => {
  const { root, repo } = fixture();
  const other = path.join(root, 'altra');
  sh(repo, 'worktree', 'add', '-q', other, 'develop');
  const t = await A.createTask(repo, { request: 'X', mode: 'free', base: 'develop' });
  fs.writeFileSync(path.join(t.worktree, 'x.txt'), 'x\n');
  const c = await A.mergeCheck(repo, t.id);
  assert.ok(c.problems.some(p => /aperto in un'altra cartella/.test(p) && p.includes('altra')), c.problems.join(' | '));
  await assert.rejects(A.mergeTask(repo, t.id), /altra cartella/);
  assert.ok(!sh(repo, 'log', '--format=%s', 'develop').includes('Maat: X'));
  // l'utente sceglie main: si unisce lì
  const c2 = await A.mergeCheck(repo, t.id, { into: 'main' });
  assert.deepStrictEqual(c2.problems, []); assert.strictEqual(c2.base, 'main');
  await A.mergeTask(repo, t.id, null, { into: 'main' });
  assert.strictEqual(sh(repo, 'show', 'main:x.txt'), 'x');
  assert.strictEqual((await M.loadRegistry(repo)).tasks[0].mergedInto, 'main');
});

test('il ramo cambia mentre si unisce da parte: niente sovrascritto', async () => {
  const { repo } = fixture();
  const t = await A.createTask(repo, { request: 'Corsa', mode: 'free', base: 'develop' });
  fs.writeFileSync(path.join(t.worktree, 'r.txt'), 'r\n');
  // qualcun altro sposta develop mentre l'unione gira nella cartella temporanea (qui: un aggancio post-merge)
  const moved = sh(repo, 'rev-parse', 'main');
  const hook = path.join(sh(repo, 'rev-parse', '--git-common-dir'), 'hooks', 'post-merge');
  fs.writeFileSync(path.resolve(repo, hook), `#!/bin/sh\ngit update-ref refs/heads/develop ${moved}\n`, { mode: 0o755 });
  await assert.rejects(A.mergeTask(repo, t.id), /è cambiato/);
  assert.strictEqual(sh(repo, 'rev-parse', 'develop'), moved, 'il ramo resta dove l\'ha messo l\'altro: niente sovrascritto');
  assert.ok(!(await M.loadRegistry(repo)).tasks[0].merged);
  assert.strictEqual(sh(repo, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).length, 2, 'resta solo la task: la cartella temporanea è tolta');
});

test('«Annulla e cancella»: copia del lavoro in refs/maat-backup, poi cartella e ramo tolti', async () => {
  const { repo } = fixture();
  const t = await A.createTask(repo, { request: 'Da buttare', mode: 'free' });
  fs.writeFileSync(path.join(t.worktree, 'a.txt'), 'cambiato\n');
  fs.writeFileSync(path.join(t.worktree, 'nuovo.txt'), 'nuovo\n');
  await assert.rejects(A.removeTask(repo, t.id), /modifiche non unite/);
  const r = await A.removeTask(repo, t.id, { force: true });
  assert.strictEqual(r.backup, `refs/maat-backup/${t.id}`);
  assert.strictEqual(r.leftover, null);
  assert.ok(!fs.existsSync(t.worktree));
  assert.strictEqual(sh(repo, 'branch', '--list', t.branch), '');
  assert.strictEqual((await M.loadRegistry(repo)).tasks.length, 0);
  // il lavoro si recupera dalla copia, file nuovi compresi
  assert.strictEqual(sh(repo, 'show', `${r.backup}:a.txt`), 'cambiato');
  assert.strictEqual(sh(repo, 'show', `${r.backup}:nuovo.txt`), 'nuovo');
  assert.strictEqual(sh(repo, 'rev-parse', 'main'), sh(repo, 'rev-parse', 'main'));
  assert.strictEqual(sh(repo, 'status', '--porcelain'), '', 'la cartella principale non cambia');
  // resti di cartella senza .git si tolgono; una cartella che è un repository no
  const dir = path.join(path.dirname(repo), 'resti'); fs.mkdirSync(path.join(dir, 'x'), { recursive: true });
  assert.strictEqual(A.purgeDir(dir), null);
  assert.strictEqual(A.purgeDir(repo), repo);
  assert.ok(fs.existsSync(path.join(repo, 'a.txt')));
});

// Copie prima dell'eliminazione (0.18.3): anche quando la cartella della task non c'è più (il ramo, con i suoi commit,
// si cancellava con -D senza copia), mai sopra una copia che c'è già, e sempre riletta prima di cancellare.
test('«Annulla e cancella» con la cartella sparita: il ramo si salva in refs/maat-backup prima di -D; una copia vecchia resta', async () => {
  const { repo } = fixture();
  const t = await A.createTask(repo, { request: 'Sparita', mode: 'free' });
  fs.writeFileSync(path.join(t.worktree, 'lavoro.txt'), 'ore di lavoro\n');
  sh(t.worktree, 'add', '-A'); sh(t.worktree, 'commit', '-q', '-m', 'lavoro');
  const tip = sh(t.worktree, 'rev-parse', 'HEAD');
  // una copia di prima con lo stesso nome (per esempio di un'eliminazione precedente): non si tocca
  sh(repo, 'update-ref', `refs/maat-backup/${t.id}`, sh(repo, 'rev-parse', 'main'));
  const oldCopy = sh(repo, 'rev-parse', `refs/maat-backup/${t.id}`);
  fs.rmSync(t.worktree, { recursive: true, force: true }); // cancellata a mano
  const r = await A.removeTask(repo, t.id, { force: true });
  assert.ok(r.backup && r.backup.startsWith(`refs/maat-backup/${t.id}`) && r.backup !== `refs/maat-backup/${t.id}`, String(r.backup));
  assert.strictEqual(sh(repo, 'rev-parse', r.backup), tip, 'la copia è il ramo com\'era');
  assert.strictEqual(sh(repo, 'rev-parse', `refs/maat-backup/${t.id}`), oldCopy, 'la copia vecchia resta');
  assert.strictEqual(sh(repo, 'branch', '--list', t.branch), '', 'il ramo è tolto');
  // si recupera
  sh(repo, 'branch', 'recuperato', r.backup);
  assert.strictEqual(sh(repo, 'show', 'recuperato:lavoro.txt'), 'ore di lavoro');
});
