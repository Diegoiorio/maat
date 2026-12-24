'use strict';
require('./lang-it');
// I segni nell'editor collegati all'estensione: dopo un aggiornamento del modello, il file della cartella principale
// cambiato da una task ha la barretta nel colore della task; con maatStudio.editorMarks spento, niente.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const TC = require('../media/taskcolor');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('estensione: la task cambia una riga, l\'editor della cartella principale la segna nel colore della task', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-marks-ext-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'uno\ndue\ntre\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');

  const f = fakeVscode(repo, []);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  const ext = require('../extension.js');
  const subs = [];
  const api = ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Riscrivi la seconda riga', mode: 'change', start: 'go' } });
    const wt = f.terminals[0].creationOptions.cwd;
    fs.writeFileSync(path.join(wt, 'a.txt'), 'uno\nDUE\ntre\n');
    const ed = { document: { uri: f.vscode.Uri.file(path.join(repo, 'a.txt')), lineCount: 3 }, decos: new Map(), setDecorations(t, r) { this.decos.set(t, r); } };
    f.vscode.window.visibleTextEditors.push(ed);
    await api._test.refresh();
    await sleep(600); // il calcolo parte dopo una breve pausa (più richieste ravvicinate = un calcolo)
    const t = api._test.model().projects[0].tasks[0];
    const painted = [...ed.decos].filter(([, r]) => r.length);
    assert.strictEqual(painted.length, 1, 'una barretta');
    assert.strictEqual(painted[0][0].options.borderColor.id, TC.taskColor(t.id).ansi, 'nel colore della task');
    assert.deepStrictEqual(painted[0][1].map(r => r.start.line), [1], 'sulla seconda riga');
    assert.match(f.vscode._hover.provideHover(ed.document, { line: 1 }).contents.value, /Riscrivi la seconda riga/);

    f.vscode._config.editorMarks = false;
    await api._test.refresh();
    await sleep(600);
    assert.strictEqual([...ed.decos.values()].flat().length, 0, 'spento: niente barrette');
  } finally {
    for (const term of f.terminals) term.dispose();
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
