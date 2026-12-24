'use strict';
require('./lang-it');
// La barra di stato e il pannello mostrano la stessa media dell'avanzamento (lib/model.js projectPercent): le task
// native senza piano, che non hanno una percentuale misurabile, non entrano nella media di nessuno dei due.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

process.env.MAAT_STUDIO_CLAUDE_PROJECTS = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-sb-')); // mai i trascritti veri
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const { fakeVscode } = require('./helpers');

test('barra di stato = media del modello, senza le task non misurabili', { timeout: 120000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-sb-')));
  const repo = path.join(root, 'negozio');
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const f = fakeVscode(repo, []);
  const items = [];
  f.vscode.window.createStatusBarItem = () => { const it = { show() {}, hide() {}, dispose() {} }; items.push(it); return it; };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const M = require('../lib/model');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Esporta gli ordini in CSV', mode: 'change', start: 'go' } });
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon nativo', start: 'go' } });
    const last = () => f.posted.filter(m => m.type === 'model').pop().data;
    const maat = last().projects[0].tasks.find(t => t.mode === 'change');
    fs.writeFileSync(path.join(maat.worktree, '.maat', 'status.json'), JSON.stringify({ step: 'review', state: 'running' }));
    await f.vscode._cmds['maatStudio.refresh']();
    const m = last(), tasks = m.projects[0].tasks;
    const nat = tasks.find(t => t.mode === 'free');
    assert.strictEqual(nat.progress.pct, null, 'nativa senza piano: non misurabile');
    assert.strictEqual(typeof nat.percent, 'number', 'ma ha un numero di fase, che la vecchia media della barra contava');
    assert.strictEqual(tasks.find(t => t.mode === 'change').percent, 65);
    assert.strictEqual(m.percent, 65, 'la media di tutti i progetti, per la pagina dei progetti');
    assert.strictEqual(m.projects[0].percent, 65, 'quella del progetto');
    assert.strictEqual(M.projectPercent(tasks), 65);
    const bar = items.find(it => /Maat/.test(it.text || ''));
    assert.ok(bar, items.map(it => it.text).join(' | '));
    assert.match(bar.text, /Maat 65%/, bar.text);
    assert.match(bar.tooltip.value, /completamento medio 65%/);
    // la pagina dei progetti usa il numero dell'estensione, non una media sua
    const home = fs.readFileSync(path.join(__dirname, '..', 'media', 'panel', 'home.js'), 'utf8');
    assert.ok(/const pct = data && typeof data\.percent === 'number' \? data\.percent : null;/.test(home));
    // le unite non entrano nella media (né del progetto né della barra)
    assert.strictEqual(M.projectPercent([...tasks, { st: 'merged', percent: 100, progress: { pct: 100 } }]), 65);
  } finally { for (const s of subs) try { s.dispose(); } catch {} Module._load = orig; }
});
