'use strict';
require('./lang-it');
// Dove stanno le cartelle (lib/reveal.js): il progetto e il worktree della task nel gestore di file del sistema
// (Esplora file, Finder…) o il percorso negli appunti. Dal pannello (intestazioni, dettaglio, Ctrl+K, menu della barra
// laterale), dall'albero delle task e dalla tavolozza dei comandi; una cartella sparita è un errore con le sue correzioni.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const I = require('../media/i18n');
const ERR = require('../lib/errors');
const REV = require('../lib/reveal');
const { fakeVscode } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('etichetta: segue il sistema (Esplora file, Finder, la cartella), in italiano e in inglese', () => {
  assert.strictEqual(REV.revealLabel('win32'), 'Mostra in Esplora file');
  assert.strictEqual(REV.revealLabel('darwin'), 'Mostra nel Finder');
  assert.strictEqual(REV.revealLabel('linux'), 'Mostra nella cartella');
  I.setLang('en');
  try {
    assert.strictEqual(REV.revealLabel('win32'), 'Show in File Explorer');
    assert.strictEqual(REV.revealLabel('darwin'), 'Reveal in Finder');
    assert.strictEqual(REV.revealLabel('linux'), 'Open containing folder');
  } finally { I.setLang('it'); }
});

test('cartella: progetto o worktree; se manca, l\'errore che lib/errors.js riconosce con le sue correzioni', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-reveal-')));
  const p = { repo: dir }, t = { worktree: path.join(dir, 'wt') };
  assert.strictEqual(REV.pathOf(p, null), dir);
  assert.strictEqual(REV.pathOf(p, t), t.worktree);
  assert.strictEqual(REV.folderOf(p, null), dir);
  // il worktree non c'è: «cartella della task sparita» → Aggiorna, Apri la cartella (quella del progetto)
  assert.throws(() => REV.folderOf(p, t), e => ERR.classify(e, { task: true }).code === 'task-folder-missing');
  fs.mkdirSync(t.worktree);
  assert.strictEqual(REV.folderOf(p, t), t.worktree);
  // una task senza worktree (ancora da avviare)
  assert.throws(() => REV.folderOf(p, { worktree: '' }), e => ERR.classify(e, { task: true }).code === 'task-folder-missing');
  // il progetto non c'è più: Aggiorna, Aggiungi progetto
  const gone = { repo: path.join(dir, 'spostato') };
  let info = null;
  assert.throws(() => REV.folderOf(gone, null), e => { info = ERR.classify(e, {}); return true; });
  assert.strictEqual(info.code, 'project-folder-missing');
  assert.deepStrictEqual(info.actions.map(a => a.id), ['refresh', 'addProject']);
  assert.match(info.cause, /togli il progetto dall'elenco e aggiungilo/);
});

test('argomento dei comandi: elemento dell\'albero, menu del pannello, { project, id }; nient\'altro', () => {
  assert.deepStrictEqual(REV.argOf({ repo: '/r', taskId: 't1' }), { repo: '/r', task: 't1' });
  assert.deepStrictEqual(REV.argOf({ webviewSection: 'task', repo: '/r', task: 't2', preventDefaultContextMenuItems: true }), { repo: '/r', task: 't2' });
  assert.deepStrictEqual(REV.argOf({ webviewSection: 'project', repo: '/r' }), { repo: '/r', task: null });
  assert.deepStrictEqual(REV.argOf({ project: '/r', id: 't3' }), { repo: '/r', task: 't3' });
  assert.strictEqual(REV.argOf(undefined), null);
  assert.strictEqual(REV.argOf('x'), null);
  assert.strictEqual(REV.argOf({ label: 'senza repo' }), null);
});

test('pannello: intestazione del progetto, dettaglio della task (accanto ad «Apri cartella»), barra laterale, Ctrl+K', () => {
  const core = read('media/panel/core.js'), chrome = read('media/panel/chrome.js'), task = read('media/panel/task.js'), pal = read('media/panel/palette.js'), ev = read('media/panel/events.js');
  // i pulsanti a icona: mostra la cartella e copia il percorso, con il percorso nel suggerimento e un nome per i lettori di schermo
  assert.match(core, /function folderBtns\(repo, taskId, dir\)/);
  assert.match(core, /data-act="reveal"\$\{at\} aria-label="\$\{esc\(revealLabel\(\)\)\}"/);
  assert.match(core, /data-act="copyPath"\$\{at\} aria-label="\$\{esc\(L\('Copia il percorso'\)\)\}"/);
  // intestazione del progetto
  assert.match(chrome, /data-act="setBaseBranch"[^\n]*>\$\{esc\(p\.base\)\} ▾<\/button>\$\{folderBtns\(p\.repo, null, p\.repo\)\}/);
  // barra laterale: il menu contestuale di VS Code (webview/context) sulla riga del progetto e su quella della task
  assert.match(chrome, /vsContext\(\{ webviewSection: 'project', repo: p\.repo \}\)/);
  assert.match(chrome, /vsContext\(\{ webviewSection: 'task', repo: p\.repo, task: t\.id \}\)/);
  // dettaglio: la riga del percorso con i pulsanti; «Apri cartella» resta e accanto c'è «Mostra in Esplora file»
  assert.match(task, /<div class="fpath">[^]*?folderBtns\(p\.repo, t\.id, t\.worktree\)/);
  assert.match(task, /data-act="openFolder"[^]*?<\/button><button class="btn small" data-act="reveal" data-id="\$\{esc\(t\.id\)\}"/);
  // Ctrl+K: progetto e task
  assert.match(pal, /act\('reveal', null, null, cp\.repo\)/);
  assert.match(pal, /act\('copyPath', null, null, cp\.repo\)/);
  assert.match(pal, /act\('reveal', t\.id, null, tp\)/);
  assert.match(pal, /act\('copyPath', t\.id, null, tp\)/);
  // il progetto scritto sul pulsante vale anche fuori dalla vista del progetto
  assert.match(ev, /\(action === 'reveal' \|\| action === 'copyPath'\) && a\.dataset\.project/);
});

test('comandi: titoli nei due package.nls, menu dell\'albero (progetto e task) e del pannello', () => {
  const pkg = JSON.parse(read('package.json'));
  for (const id of ['maatStudio.revealFolder', 'maatStudio.copyFolderPath']) {
    const c = pkg.contributes.commands.find(x => x.command === id);
    assert.ok(c, id);
    const key = c.title.replace(/^%|%$/g, '');
    for (const n of ['package.nls.json', 'package.nls.it.json']) assert.ok(JSON.parse(read(n))[key], `${n} ${key}`);
    const tree = pkg.contributes.menus['view/item/context'].find(x => x.command === id);
    assert.ok(tree && /viewItem =~ \/\^\(project\|task\)\$\//.test(tree.when), `albero: ${id}`);
    const web = pkg.contributes.menus['webview/context'].find(x => x.command === id);
    assert.ok(web && /webviewId == 'maatStudio'/.test(web.when) && /webviewSection/.test(web.when), `pannello: ${id}`);
  }
});

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('estensione: mostra la cartella (progetto e task), copia il percorso, comandi dall\'albero; cartella sparita → correzioni', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-reveal-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  let tree = null;
  f.vscode.window.createTreeView = (id, o) => { tree = o.treeDataProvider; return { dispose() {} }; };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(ROOT), globalState: { get: (k, d) => d, update: async () => {} } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await sleep(300);
    const lastModel = () => f.posted.filter(m => m.type === 'model').pop().data;
    assert.strictEqual(lastModel().revealLabel, REV.revealLabel(), 'l\'etichetta del sistema arriva al pannello');
    const reveals = () => f.executed.filter(x => x[0] === 'revealFileInOS').map(x => x[1].fsPath);
    const clips = () => f.executed.filter(x => x[0] === 'clipboard').map(x => x[1]);

    // il progetto, dal pannello
    await f.send({ type: 'action', action: 'reveal', project: repo });
    assert.deepStrictEqual(reveals(), [repo]);
    await f.send({ type: 'action', action: 'copyPath', project: repo });
    assert.deepStrictEqual(clips(), [repo]);
    assert.ok(f.posted.some(m => m.type === 'toast' && m.text === `Percorso copiato: ${repo}`));

    // la task: il suo worktree, dal pannello e dai comandi (elemento dell'albero, menu del pannello)
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Esporta gli ordini', mode: 'free', start: 'go' } });
    const t = lastModel().projects[0].tasks[0];
    assert.ok(t && t.worktree && fs.existsSync(t.worktree), 'task con il suo worktree');
    await f.send({ type: 'action', action: 'reveal', project: repo, id: t.id });
    assert.strictEqual(reveals().pop(), t.worktree);
    const [projItem] = await tree.getChildren();
    assert.strictEqual(projItem.contextValue, 'project');
    const taskItem = (await tree.getChildren(projItem)).find(x => x.taskId === t.id);
    assert.ok(taskItem && taskItem.contextValue === 'task' && taskItem.repo === repo, 'la task nell\'albero ha il suo menu');
    await f.vscode._cmds['maatStudio.revealFolder'](taskItem);
    assert.strictEqual(reveals().pop(), t.worktree);
    await f.vscode._cmds['maatStudio.revealFolder'](projItem);
    assert.strictEqual(reveals().pop(), repo);
    await f.vscode._cmds['maatStudio.copyFolderPath']({ webviewSection: 'task', repo, task: t.id });
    assert.strictEqual(clips().pop(), t.worktree);

    // il worktree sparito: niente revealFileInOS su una cartella che non c'è, l'avviso con le correzioni
    fs.renameSync(t.worktree, t.worktree + '-spostato');
    const n = reveals().length;
    await f.send({ type: 'action', action: 'reveal', project: repo, id: t.id });
    assert.strictEqual(reveals().length, n, 'nessuna cartella inesistente aperta');
    assert.ok(f.shown.some(s => /La cartella della task non c'è più\. — La cartella di lavoro della task è stata spostata/.test(s)), f.shown.slice(-2).join('\n'));
    const fx = f.posted.filter(m => m.type === 'fixable').pop();
    assert.strictEqual(fx.id, t.id);
    assert.deepStrictEqual(fx.actions.map(a => a.id), ['refresh', 'openFolder'], 'nel pannello: Aggiorna, Apri la cartella');
    fs.renameSync(t.worktree + '-spostato', t.worktree);
  } finally {
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
