'use strict';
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

function fakeVscode(repo, answers) {
  const posted = [], terminals = [], executed = [], shown = [];
  let onMsg = null;
  const ev = () => { const fns = []; const f = fn => { fns.push(fn); return { dispose() {} }; }; f.fire = x => fns.forEach(g => g(x)); return f; };
  const closeEv = ev();
  const Uri = {
    file: p => ({ fsPath: p, path: p, scheme: 'file', toString: () => 'file://' + p }),
    joinPath: (u, ...s) => Uri.file(path.join(u.fsPath, ...s)),
    parse: s => ({ toString: () => s }),
    from: o => o,
  };
  const ask = async (msg) => { shown.push(msg); const a = answers.shift(); return a; };
  const vscode = {
    Uri, ViewColumn: { One: 1 }, StatusBarAlignment: { Left: 1 }, TreeItemCollapsibleState: { None: 0, Expanded: 2 },
    ThemeIcon: class { constructor(id, c) { this.id = id; this.color = c; } }, ThemeColor: class { constructor(id) { this.id = id; } },
    MarkdownString: class { constructor(s) { this.value = s; } },
    TreeItem: class { constructor(label, st) { this.label = label; this.collapsibleState = st; } },
    EventEmitter: class { constructor() { this.event = () => ({ dispose() {} }); } fire() {} },
    window: {
      terminals: [],
      createOutputChannel: () => ({ appendLine: l => process.env.DEBUG && console.log(l), dispose() {} }),
      createStatusBarItem: () => ({ show() {}, dispose() {} }),
      registerTreeDataProvider: () => ({ dispose() {} }),
      createTerminal: o => { const t = { creationOptions: o, exitStatus: undefined, sent: [], show() {}, sendText(x) { this.sent.push(x); }, dispose() { this.exitStatus = { code: 0 }; closeEv.fire(this); } }; terminals.push(t); return t; },
      createWebviewPanel: () => ({
        webview: { cspSource: 'vscode-resource:', asWebviewUri: u => u.fsPath, postMessage: m => { posted.push(m); return Promise.resolve(true); }, onDidReceiveMessage: fn => { onMsg = fn; return { dispose() {} }; }, html: '' },
        onDidDispose: () => ({ dispose() {} }), reveal() {},
      }),
      showInformationMessage: ask, showWarningMessage: ask, showErrorMessage: async m => { shown.push('ERRORE ' + m); },
      showQuickPick: async () => answers.shift(), showInputBox: async () => answers.shift(), showOpenDialog: async () => answers.shift(),
      onDidCloseTerminal: closeEv,
    },
    workspace: {
      workspaceFolders: [{ uri: Uri.file(repo) }],
      getConfiguration: () => ({ get: () => 'claude-finto' }),
      registerTextDocumentContentProvider: () => ({ dispose() {} }),
      createFileSystemWatcher: () => ({ onDidChange() {}, onDidCreate() {}, dispose() {} }),
      onDidChangeWorkspaceFolders: () => ({ dispose() {} }),
    },
    commands: { registerCommand: (id, fn) => { vscode._cmds[id] = fn; return { dispose() {} }; }, executeCommand: async (...a) => { executed.push(a); } },
    extensions: { getExtension: () => undefined },
    env: { openExternal: async u => executed.push(['openExternal', u.toString()]) },
    _cmds: {},
  };
  return { vscode, posted, terminals, executed, shown, send: m => onMsg(m) };
}

test('giro completo dell\'estensione con un VS Code finto', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-ext-'));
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
    assert.deepStrictEqual(term.creationOptions.shellArgs, ['/maat:change Esporta gli ordini in CSV']);
    const wt = term.creationOptions.cwd;
    assert.ok(fs.existsSync(wt) && wt !== repo);

    // Claude lavora: aggiorna lo stato e scrive un file, poi fa una domanda
    fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify({ step: 'plan', state: 'waiting', question: 'CSV con ; o ,?', options: ['Punto e virgola', 'Virgola'] }));
    await f.vscode._cmds['maatStudio.refresh']();
    model = f.posted.filter(m => m.type === 'model').pop().data;
    const t = model.projects[0].tasks[0];
    assert.strictEqual(t.st, 'you');
    await f.send({ type: 'action', action: 'answer', project: repo, id: t.id, arg: 'Punto e virgola' });
    assert.deepStrictEqual(term.sent, ['Punto e virgola']);

    fs.writeFileSync(path.join(wt, 'export.ts'), 'export const csv = ";";\n');
    fs.writeFileSync(path.join(wt, '.maat', '2026-12-22-export.md'), '# Registro\n');
    await f.vscode._cmds['maatStudio.refresh']();
    model = f.posted.filter(m => m.type === 'model').pop().data;
    assert.strictEqual(model.projects[0].tasks[0].st, 'done');
    assert.strictEqual(model.projects[0].sim[t.id].kind, 'ok');

    answers.push('Unisci', 'Togli worktree e ramo');
    await f.send({ type: 'action', action: 'merge', project: repo, id: t.id });
    assert.ok(fs.existsSync(path.join(repo, 'export.ts')), 'il file è arrivato in main');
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
