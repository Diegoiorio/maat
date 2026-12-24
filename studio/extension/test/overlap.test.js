'use strict';
require('./lang-it');
// Due task cominciano a toccare lo stesso file: avviso subito, una volta sola; «Metti in fila» e «Avvisa Claude».
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const M = require('../lib/model');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { try { if (await fn()) return; } catch { /* ancora no */ } await sleep(25); } };

test('file in comune: avviso al primo cambio vero, non per quelli solo previsti, una volta sola', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-ov-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'cart.js'), 'uno\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');

  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const warned = () => f.shown.filter(m => /modificano lo stesso file/.test(m));
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    for (const r of ['Coupon', 'IVA']) { await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: r, mode: 'change', start: 'go' } }); await sleep(5); }
    const byTitle = s => last(f).projects[0].tasks.find(t => t.title === s);
    const coupon = byTitle('Coupon'), iva = byTitle('IVA');
    // solo previsto dal piano: nessun avviso
    for (const t of [coupon, iva]) fs.writeFileSync(path.join(t.worktree, '.maat', 'status.json'), JSON.stringify({ step: 'code', state: 'running', files: ['cart.js'] }));
    await refresh();
    assert.strictEqual(warned().length, 0, 'solo previsto: niente avviso');
    // cambio vero in entrambe
    fs.writeFileSync(path.join(coupon.worktree, 'cart.js'), 'coupon\n');
    fs.writeFileSync(path.join(iva.worktree, 'cart.js'), 'iva\n');
    answers.push('Metti in fila');
    await refresh();
    assert.deepStrictEqual(warned(), ['«Coupon» e «IVA» modificano lo stesso file: cart.js.']);
    await until(async () => (await M.loadRegistry(repo)).tasks.find(t => t.id === iva.id).waitingFor);
    const reg = await M.loadRegistry(repo);
    assert.strictEqual(reg.tasks.find(t => t.id === iva.id).waitingFor, coupon.id, 'la più recente aspetta la più vecchia');
    await refresh();
    assert.strictEqual(warned().length, 1, 'una volta sola');

    // terza task sullo stesso file: «Avvisa Claude» scrive nel terminale della più recente
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Spedizione', mode: 'change', start: 'go' } });
    const sped = byTitle('Spedizione');
    fs.writeFileSync(path.join(sped.worktree, 'cart.js'), 'spedizione\n');
    answers.push('Avvisa Claude', 'Avvisa Claude');
    await refresh();
    const sent = () => (f.terminals.find(t => t.creationOptions.name === 'Maat · Spedizione') || { sent: [] }).sent;
    await until(() => sent().some(x => /^Nota da Maat Studio/.test(x)));
    const term = f.terminals.find(t => t.creationOptions.name === 'Maat · Spedizione');
    assert.ok(term.sent.some(x => /^Nota da Maat Studio: anche la task «(Coupon|IVA)»/.test(x)), `avviso nel terminale: ${JSON.stringify(term.sent)}`);
    // l'avviso apre un turno dell'agente: prima, come per ogni messaggio dal pannello, il punto di ripristino del turno
    const cp = (await require('../lib/checkpoints').list(sped.worktree, sped.id))[0];
    assert.ok(cp && cp.reason === 'say' && /^Nota da Maat Studio/.test(cp.label), `punto del turno prima dell'avviso: ${JSON.stringify(cp)}`);
    assert.strictEqual(sh(sped.worktree, 'show', `${cp.commit}:cart.js`), 'spedizione', 'con i file di quel momento');
  } finally {
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
