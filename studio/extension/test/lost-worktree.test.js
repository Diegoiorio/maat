'use strict';
require('./lang-it');
// Una task con la cartella cancellata a mano (fuori da Maat Studio). Prima: se git l'aveva già potata la task spariva
// in silenzio, con ramo e registro rimasti; se no restava con «Riprendi», che falliva. Ora: una voce con il motivo e
// due uscite, «Ricrea la cartella» (dal ramo) e «Togli dalla lista» (il ramo resta).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const A = require('../lib/actions');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;

test('cartella di una task cancellata a mano: la voce con il motivo, «Ricrea la cartella», «Togli dalla lista»', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-lost-')));
  const repo = path.join(root, 'negozio');
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const t = await A.createTask(repo, { request: 'Coupon', mode: 'free' });
  fs.writeFileSync(path.join(t.worktree, 'c.txt'), 'coupon\n'); sh(t.worktree, 'add', '-A'); sh(t.worktree, 'commit', '-q', '-m', 'coupon');
  const f = fakeVscode(repo, []);
  f.vscode._config.autoTests = false;
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    assert.ok(last(f).projects[0].tasks.some(x => x.id === t.id));
    assert.deepStrictEqual(last(f).projects[0].lost, []);
    // cancellata a mano, git la elenca ancora: non più una task con «Riprendi», ma una voce persa
    fs.rmSync(t.worktree, { recursive: true, force: true });
    await refresh();
    let p = last(f).projects[0];
    assert.ok(!p.tasks.some(x => x.id === t.id), 'non fra le task vive');
    assert.deepStrictEqual(p.lost.map(x => [x.id, x.branch, x.hasBranch]), [[t.id, t.branch, true]]);
    // anche dopo che git l'ha potata
    sh(repo, 'worktree', 'prune');
    await refresh();
    assert.strictEqual(last(f).projects[0].lost.length, 1, 'non sparisce in silenzio');
    // «Ricrea la cartella»: dal ramo, con i suoi commit
    await f.send({ type: 'action', action: 'lostRestore', project: repo, id: t.id });
    assert.strictEqual(fs.readFileSync(path.join(t.worktree, 'c.txt'), 'utf8'), 'coupon\n');
    p = last(f).projects[0];
    assert.deepStrictEqual(p.lost, []);
    assert.ok(p.tasks.some(x => x.id === t.id), 'di nuovo fra le task');
    assert.ok(f.posted.some(m => m.type === 'toast' && /Cartella ricreata dal ramo/.test(m.text)));
    // di nuovo cancellata: «Togli dalla lista», il ramo resta
    fs.rmSync(t.worktree, { recursive: true, force: true });
    await refresh();
    await f.send({ type: 'action', action: 'lostForget', project: repo, id: t.id });
    p = last(f).projects[0];
    assert.deepStrictEqual(p.lost, []);
    assert.ok(!p.tasks.some(x => x.id === t.id));
    assert.strictEqual(sh(repo, 'log', '-1', '--format=%s', t.branch), 'coupon', 'il ramo resta, con i commit');
    assert.ok(f.posted.some(m => m.type === 'toast' && new RegExp(`Il ramo ${t.branch.replace(/[./]/g, '\\$&')} resta in git`).test(m.text)));
    assert.strictEqual(sh(repo, 'worktree', 'list').split('\n').length, 1, 'git non la ricorda più');
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});

test('«Togli dalla lista» con la cartella rimasta vuota (ramo e copia di lavoro già tolti): passa; con dei file dentro: lo dice', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-lost2-')));
  const repo = path.join(root, 'negozio');
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const t = await A.createTask(repo, { request: 'Percentuali', mode: 'free' });
  const u = await A.createTask(repo, { request: 'Altra', mode: 'free' });
  // come su Windows con un terminale aperto nella cartella: git la toglie, la cartella resta vuota
  for (const x of [t, u]) { fs.rmSync(x.worktree, { recursive: true, force: true }); fs.mkdirSync(x.worktree); }
  sh(repo, 'worktree', 'prune'); sh(repo, 'branch', '-D', t.branch);
  fs.writeFileSync(path.join(u.worktree, 'appunti.txt'), 'miei\n');
  await A.forgetTask(repo, t.id);
  const reg = await require('../lib/model').loadRegistry(repo);
  assert.ok(!reg.tasks.some(x => x.id === t.id), 'tolta dalla lista');
  assert.strictEqual(fs.existsSync(t.worktree), false, 'la cartella vuota è tolta');
  // una cartella con dei file non si tocca, e il messaggio dice cosa fare (non un pulsante che lì non c'è)
  await assert.rejects(A.forgetTask(repo, u.id), /non è più una copia di lavoro di git ma contiene ancora dei file/);
  assert.strictEqual(fs.readFileSync(path.join(u.worktree, 'appunti.txt'), 'utf8'), 'miei\n');
});
