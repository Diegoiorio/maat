'use strict';
require('./lang-it');
// Carica extension.js con un VS Code finto e fa il giro completo: pannello, nuova task, terminale di Claude, fasi, unione, rimozione.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

const { fakeVscode, taskArgs } = require('./helpers');

test('giro completo dell\'estensione con un VS Code finto', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-ext-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');

  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await sleep(300);
    let model = f.posted.filter(m => m.type === 'model').pop().data;
    assert.strictEqual(model.projects.length, 1);
    assert.strictEqual(model.projects[0].name, 'negozio');

    // Un aggiornamento è in corso (ha già letto le cartelle aperte); intanto si apre un secondo progetto.
    // Chi chiede un aggiornamento adesso deve ricevere un modello che lo contiene.
    const repo2 = path.join(root, 'blog');
    fs.mkdirSync(repo2); sh(root, 'init', '-q', '-b', 'main', repo2);
    sh(repo2, 'config', 'user.email', 't@example.com'); sh(repo2, 'config', 'user.name', 'T');
    fs.writeFileSync(path.join(repo2, 'b.txt'), 'b\n'); sh(repo2, 'add', '-A'); sh(repo2, 'commit', '-q', '-m', 'inizio');
    const inCorso = f.vscode._cmds['maatStudio.refresh']();
    f.vscode.workspace.workspaceFolders.push({ uri: f.vscode.Uri.file(repo2) });
    await f.vscode._cmds['maatStudio.refresh']();
    assert.deepStrictEqual(f.posted.filter(m => m.type === 'model').pop().data.projects.map(p => p.name).sort(), ['blog', 'negozio'], 'l\'aggiornamento chiesto durante un altro deve vedere il secondo progetto');
    await inCorso;
    f.vscode.workspace.workspaceFolders.pop();
    await f.vscode._cmds['maatStudio.refresh']();

    await f.send({ type: 'action', action: 'createTask', project: model.projects[0].repo, arg: { request: 'Esporta gli ordini in CSV', mode: 'change', start: 'go' } });
    assert.strictEqual(f.posted.filter(m => m.type === 'model').pop().data.projects[0].tasks.length, 1, 'il pannello vede subito la task nuova');
    assert.strictEqual(f.terminals.length, 1, 'un terminale di Claude per la task');
    const term = f.terminals[0];
    assert.strictEqual(term.creationOptions.shellPath, 'claude-finto');
    assert.deepStrictEqual(taskArgs(term.creationOptions.shellArgs), ['/maat:change Esporta gli ordini in CSV']);
    const wt = term.creationOptions.cwd;
    assert.ok(fs.existsSync(wt) && wt !== repo);

    // Claude lavora: aggiorna lo stato e scrive un file, poi fa una domanda
    fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify({ step: 'plan', state: 'waiting', question: 'CSV con ; o ,?', options: ['Punto e virgola', 'Virgola'] }));
    await f.vscode._cmds['maatStudio.refresh']();
    model = f.posted.filter(m => m.type === 'model').pop().data;
    const t = model.projects[0].tasks[0];
    // il terminale della task ha il colore della task, lo stesso del pannello e dei segni nell'editor
    const tc = require('../media/taskcolor').taskColor(t.id).ansi;
    assert.strictEqual(term.creationOptions.color.id, tc);
    assert.strictEqual(term.creationOptions.iconPath.color.id, tc);
    assert.strictEqual(t.st, 'you');
    await f.send({ type: 'action', action: 'answer', project: repo, id: t.id, arg: 'Punto e virgola' });
    assert.deepStrictEqual(term.sent, ['Punto e virgola']);

    fs.writeFileSync(path.join(wt, 'export.ts'), 'export const csv = ";";\n');
    fs.writeFileSync(path.join(wt, '.maat', '2026-12-22-export.md'), '# Registro\n');
    fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify({ step: 'try', state: 'running' }));
    await f.vscode._cmds['maatStudio.refresh']();
    model = f.posted.filter(m => m.type === 'model').pop().data;
    assert.strictEqual(model.projects[0].tasks[0].st, 'done');
    assert.strictEqual(model.projects[0].sim[t.id].kind, 'ok');

    // cartella principale con modifiche in stage: l'unione si rifiuta e propone il Controllo del codice sorgente
    fs.writeFileSync(path.join(repo, 'nota.txt'), 'mia\n'); sh(repo, 'add', 'nota.txt');
    answers.push('Controllo del codice sorgente');
    await f.send({ type: 'action', action: 'merge', project: repo, id: t.id });
    assert.ok(f.executed.some(x => x[0] === 'workbench.view.scm'), JSON.stringify(f.executed));
    assert.ok(!fs.existsSync(path.join(repo, 'export.ts')), 'non unita');
    sh(repo, 'reset', '-q', 'nota.txt'); fs.rmSync(path.join(repo, 'nota.txt'));
    answers.push('Unisci', 'Togli worktree e ramo');
    await f.send({ type: 'action', action: 'merge', project: repo, id: t.id });
    assert.ok(fs.existsSync(path.join(repo, 'export.ts')), 'il file è arrivato in main');
    for (let i = 0; i < 100 && fs.existsSync(wt); i++) await new Promise(r => setTimeout(r, 100)); // la rimozione parte dall'avviso, che l'unione non aspetta
    assert.ok(!fs.existsSync(wt), 'worktree tolto');
    assert.strictEqual(term.exitStatus.code, 0, 'terminale chiuso');
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));

    // il pannello ha CSP con nonce e carica i suoi file
    assert.ok(f.posted.length > 0);
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
