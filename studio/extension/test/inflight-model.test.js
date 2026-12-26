'use strict';
require('./lang-it');
// Un'operazione lunga in corso resta segnata anche quando il pannello si aggiorna a metà (0.18.10). Prima il modello
// rifatto a ogni aggiornamento perdeva l'elenco delle operazioni in corso: il pulsante che l'aveva lanciata («Avvia»)
// tornava attivo mentre il caricamento era ancora su.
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

test('operazione lunga in corso: il modello di ogni aggiornamento la porta, finita sparisce', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-infl-')));
  const repo = path.join(root, 'negozio');
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const t = await A.createTask(repo, { request: 'Coupon', mode: 'free' });
  let answer; const pending = new Promise(r => { answer = r; });
  const f = fakeVscode(repo, [pending]);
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
    // «Annulla e cancella»: un'operazione lunga che aspetta la conferma (tenuta in sospeso)
    const running = f.send({ type: 'action', action: 'remove', project: repo, id: t.id });
    await new Promise(r => setTimeout(r, 50));
    await refresh();
    assert.ok((last(f).inflight || []).includes(`remove|${t.id}`), 'il modello rifatto dice ancora che è in corso');
    answer(undefined); // annullata
    await running;
    await refresh();
    assert.ok(!(last(f).inflight || []).includes(`remove|${t.id}`), 'finita: non più in corso');
  } finally {
    answer(undefined);
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
