'use strict';
require('./lang-it');
// Più finestre di VS Code sullo stesso progetto: il registro delle task non perde le modifiche delle altre, e test,
// prova insieme e unioni in corso altrove si vedono e non partono due volte.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync, spawn } = require('child_process');
const { fakeVscode } = require('./helpers');
const M = require('../lib/model');
const A = require('../lib/actions');
const S = require('../lib/studio');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));
function repoWith(files = { 'a.txt': 'a\n' }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-win-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(repo, f), c);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return { root, repo };
}
const regFile = repo => path.join(repo, '.git', 'maat-studio', 'tasks.json');
// un processo che tiene un'operazione «in corso» finché non lo si ferma (un'altra finestra)
function holder(repo, key) {
  const code = `const M = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'model.js'))}); M.claimBusy(${JSON.stringify(repo)}, ${JSON.stringify(key)}, 'altra').then(c => { console.log(c.ok ? 'PRESO' : 'NO'); setInterval(() => {}, 1000); });`;
  const ch = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  // se il processo esce senza scrivere (o non risponde) l'esito è «non preso», non un'attesa senza fine
  return new Promise(res => {
    const t = setTimeout(() => { ch.kill(); res({ ch, ok: false }); }, 30000);
    ch.stdout.once('data', d => { clearTimeout(t); res({ ch, ok: String(d).includes('PRESO') }); });
    ch.once('exit', () => { clearTimeout(t); res({ ch, ok: false }); });
  });
}

test('fusione a tre vie: ognuna salva solo quello che ha cambiato; aggiunte altrui restano, tolte spariscono', async () => {
  const { repo } = repoWith();
  S.writeJson(regFile(repo), { tasks: [{ id: 't1', title: 'Uno', engine: null }, { id: 't2', title: 'Due' }] });
  const a = await M.loadRegistry(repo), b = await M.loadRegistry(repo);
  a.tasks.push({ id: 't3', title: 'Tre' });
  a.tasks[0].title = 'Uno bis';
  a.tasks = a.tasks.filter(t => t.id !== 't2');
  await M.saveRegistry(repo, a);
  b.tasks[0].engine = 'claude';
  b.tasks[1].preview = 'http://x';
  await M.saveRegistry(repo, b);
  const disk = JSON.parse(fs.readFileSync(regFile(repo), 'utf8'));
  assert.deepStrictEqual(disk.tasks.map(t => t.id), ['t1', 't3'], 'la task aggiunta da A resta; quella tolta da A non torna');
  assert.strictEqual(disk.tasks[0].title, 'Uno bis', 'il campo cambiato da A resta');
  assert.strictEqual(disk.tasks[0].engine, 'claude', 'il campo cambiato da B resta');
  assert.deepStrictEqual(b.tasks.map(t => t.id), ['t1', 't3'], 'B vede lo stato fuso');
  // B salva ancora senza cambiare nulla: non riporta indietro niente
  await M.saveRegistry(repo, b);
  assert.strictEqual(JSON.parse(fs.readFileSync(regFile(repo), 'utf8')).tasks[0].title, 'Uno bis');
});

test('molte scritture insieme da processi diversi: nessuna task persa', async () => {
  const { repo } = repoWith();
  const N = 6, K = 5;
  const code = (i) => `const M = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'model.js'))}); (async () => { for (let k = 0; k < ${K}; k++) { const r = await M.loadRegistry(${JSON.stringify(repo)}); await new Promise(z => setTimeout(z, Math.random() * 20)); r.tasks.push({ id: 'p${i}-' + k }); await M.saveRegistry(${JSON.stringify(repo)}, r); } })();`;
  await Promise.all(Array.from({ length: N }, (_, i) => new Promise((res, rej) => { const ch = spawn(process.execPath, ['-e', code(i)], { stdio: 'inherit' }); ch.on('exit', c => c === 0 ? res() : rej(new Error('uscita ' + c))); })));
  const ids = JSON.parse(fs.readFileSync(regFile(repo), 'utf8')).tasks.map(t => t.id);
  assert.strictEqual(ids.length, N * K, `trovate ${ids.length}: ${ids.join(' ')}`);
  assert.ok(!fs.existsSync(regFile(repo) + '.lock'), 'il lucchetto si toglie');
});

test('operazioni in corso in un\'altra finestra: si vedono, non partono due volte, scadono se il processo sparisce', async () => {
  const { repo } = repoWith();
  const h = await holder(repo, 'merge');
  try {
    assert.ok(h.ok);
    assert.deepStrictEqual(await M.busyElsewhere(repo), ['merge']);
    const c = await M.claimBusy(repo, 'merge');
    assert.strictEqual(c.ok, false, 'già presa altrove');
    await assert.rejects(A.mergeTask(repo, 'qualsiasi'), /Un'altra finestra di VS Code sta unendo/);
    const mine = await M.claimBusy(repo, 'test-t1');
    assert.ok(mine.ok, 'un\'altra operazione si può fare');
    assert.deepStrictEqual(await M.busyElsewhere(repo), ['merge'], 'le mie non contano come «altrove»');
    mine.release();
  } finally { h.ch.kill(); }
  await sleep(200);
  assert.deepStrictEqual(await M.busyElsewhere(repo), [], 'processo sparito: non vale più');
  const c2 = await M.claimBusy(repo, 'merge');
  assert.ok(c2.ok, 'si riprende');
  c2.release();
  assert.strictEqual(fs.readdirSync(path.join(repo, '.git', 'maat-studio', 'busy')).length, 0, 'tolta al termine');
});

test('pannello: i test in corso in un\'altra finestra si vedono sulla task e non si rilanciano', async () => {
  const { repo } = repoWith({ 't.js': "console.log('1 passed');\n" });
  await S.saveSettings(repo, { testCommand: 'node t.js' });
  const f = fakeVscode(repo, []);
  f.vscode._config.autoTests = false;
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  let h = null;
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'free', start: 'go' } });
    const t = last(f).projects[0].tasks.find(x => x.title === 'Coupon');
    h = await holder(repo, `test-${t.id}`);
    await refresh();
    assert.ok(last(f).projects[0].running.includes(t.id), 'la task risulta con i test in corso');
    await f.send({ type: 'action', action: 'runTests', project: repo, id: t.id });
    assert.ok(f.posted.some(m => m.type === 'toast' && /già in corso in un'altra finestra/.test(m.text)), 'lo dice');
    assert.strictEqual((await S.testRuns(repo, t.id)).length, 0, 'non li rilancia');
    h.ch.kill(); h = null;
    await sleep(200);
    await refresh();
    assert.ok(!last(f).projects[0].running.includes(t.id));
    // un'altra finestra unisce o toglie questa task: l'avviso dice questo, non «test già in corso»
    const ht = await holder(repo, `task-${t.id}`);
    f.posted.length = 0;
    await f.send({ type: 'action', action: 'runTests', project: repo, id: t.id });
    assert.ok(f.posted.some(m => m.type === 'toast' && /un'altra finestra di VS Code sta unendo o togliendo questa task/.test(m.text)), 'dice il motivo vero');
    assert.ok(!f.posted.some(m => m.type === 'toast' && /già in corso/.test(m.text)), 'non dice «già in corso»');
    assert.strictEqual((await S.testRuns(repo, t.id)).length, 0, 'non li lancia');
    ht.ch.kill();
    await sleep(200);
    const hm = await holder(repo, 'merge');
    await refresh();
    assert.strictEqual(last(f).projects[0].mergingElsewhere, true, 'unione in corso altrove');
    hm.ch.kill();
  } finally {
    if (h) h.ch.kill();
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
