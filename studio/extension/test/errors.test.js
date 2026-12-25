'use strict';
require('./lang-it');
// Errori che dicono cosa fare (lib/errors.js): codice → causa e azioni, riconosciuti dal codice di sistema e dal testo
// (in italiano e in inglese); nell'estensione i pulsanti delle notifiche e del pannello eseguono davvero l'azione.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const I = require('../media/i18n');
const ERR = require('../lib/errors');
const { fakeVscode } = require('./helpers');

const ids = info => info && info.actions.map(a => a.id);

test('mappa degli errori: i casi comuni hanno il loro codice, la causa e le azioni giuste', () => {
  const C = (e, ctx) => ERR.classify(e, ctx);
  const sys = (p, msg) => Object.assign(new Error(msg || `spawn ${p} ENOENT`), { code: 'ENOENT', path: p });
  const cases = [
    [sys('git'), 'git-missing', ['installGit', 'recheck']],
    [sys('/usr/local/bin/claude'), 'engine-missing', ['setup', 'openSettings']],
    [sys('C:\\tools\\codex.cmd', 'spawn C:\\tools\\codex.cmd ENOENT'), 'engine-missing', ['setup', 'openSettings']],
    [new Error("error: unknown option `write-tree'"), 'git-old', ['installGit', 'recheck']],
    [new Error('Invalid API key · Please run /login'), 'not-signed-in', ['setup', 'recheck']],
    [new Error(I.L('La cartella della task non c\'è più.')), 'task-folder-missing', ['refresh', 'openFolder']],
    [new Error(I.L('La cartella del progetto non c\'è più: {0}', '/r/negozio')), 'project-folder-missing', ['refresh', 'addProject']],
    [new Error(I.L('La task non esiste più')), 'task-gone', ['refresh']],
    [new Error("fatal: not a valid object name: 'maat/coupon'"), 'branch-gone', ['refresh', 'showOutput']],
    [new Error(I.L('La cartella principale ha modifiche non salvate in un commit.')), 'main-dirty', ['openScm', 'retry']],
    [new Error('error: Your local changes to the following files would be overwritten by merge'), 'main-dirty', ['openScm', 'retry']],
    [new Error(I.L('La cartella principale è sul ramo «{0}», non su «{1}».', 'prova', 'main')), 'main-wrong-branch', ['openScm', 'retry']],
    [new Error(I.L('Nella cartella principale c\'è un\'operazione di git a metà ({0}): finiscila o annullala, poi riprova.', 'MERGE_HEAD')), 'git-halfway', ['openScm', 'projectTerminal', 'retry']],
    [new Error(I.L('Un\'altra finestra di VS Code sta unendo una task o annullando un\'unione in questo progetto: riprova tra poco.')), 'lock-busy', ['retry']],
    [new Error("fatal: Unable to create '/r/negozio/.git/index.lock': File exists."), 'lock-busy', ['retry']],
    [new Error(I.L('Conflitto in {0}.', 'src/a.js')), 'merge-conflict', ['askResolve', 'openScm']],
    [new Error('CONFLICT (content): Merge conflict in src/a.js'), 'merge-conflict', ['askResolve', 'openScm']],
    [new Error(I.L('Non unisco «{0}»: dopo gli ultimi test il codice o le suite sono cambiati, quell\'esito non vale più. Rifai i test.', 'Coupon')), 'tests-stale', ['rerunTests']],
    [new Error('npm ERR! Missing script: "test"'), 'tests-missing', ['detectTests', 'setTestCommand']],
    [new Error(I.L('Il terminale di Claude è chiuso: riprendi la task, poi riprova.')), 'terminal-closed', ['showTerminal']],
    [new Error(I.L('Limite di richieste a GitHub raggiunto: riprova più tardi, oppure autentica la CLI gh.')), 'gh-auth', ['ghLogin', 'retry']],
    [new Error('HttpError: Bad credentials'), 'gh-auth', ['ghLogin', 'retry']],
  ];
  for (const [e, code, actions] of cases) {
    const info = C(e, { task: true, retry: true });
    assert.ok(info, `riconosciuto: ${e.message}`);
    assert.strictEqual(info.code, code, e.message);
    assert.deepStrictEqual(ids(info), actions, e.message);
    for (const a of info.actions) assert.ok(a.label && a.label === ERR.ACTION_LABEL[a.id](), `etichetta di ${a.id}`);
  }
  assert.ok(cases.every(([, code]) => ERR.CODES.includes(code)));
  // ogni codice ha almeno un caso qui sopra
  assert.deepStrictEqual(ERR.CODES.filter(c => !cases.some(x => x[1] === c)), []);
  // senza task o senza «riprova» le azioni che non avrebbero senso spariscono
  assert.deepStrictEqual(ids(C(new Error(I.L('Conflitto in {0}.', 'a')), { task: false, retry: false })), ['openScm']);
  assert.deepStrictEqual(ids(C(new Error(I.L('La cartella principale ha modifiche non salvate in un commit.')), { retry: false })), ['openScm']);
  // un codice esplicito vince sul testo; un errore qualunque non è classificato
  assert.strictEqual(C(Object.assign(new Error('boh'), { fixCode: 'lock-busy' })).code, 'lock-busy');
  assert.strictEqual(C(new Error('qualcosa di mai visto')), null);
  assert.strictEqual(C(null), null);
  // impostazione da aprire per il motore
  assert.strictEqual(C(sys('claude')).setting, 'maatStudio.claudePath');
  // il testo: il messaggio di sempre più la causa, solo se non la dice già
  const g = C(sys('git'));
  assert.strictEqual(ERR.describe(sys('git'), g), `spawn git ENOENT — ${g.cause}`);
  assert.strictEqual(ERR.describe({ message: g.cause }, g), g.cause);
});

test('mappa degli errori: in inglese riconosce i messaggi tradotti e traduce cause e pulsanti', () => {
  I.setLang('en');
  try {
    const msg = I.L('La cartella principale ha modifiche non salvate in un commit.');
    assert.notStrictEqual(msg, 'La cartella principale ha modifiche non salvate in un commit.', 'c\'è la traduzione');
    const info = ERR.classify(new Error(msg), { retry: true });
    assert.strictEqual(info.code, 'main-dirty');
    assert.deepStrictEqual(info.actions.map(a => a.label), ['Open Source Control', 'Retry']);
    assert.match(info.cause, /Commit \(or stash\)/);
    // un messaggio nato in italiano, prima del cambio di lingua, si riconosce lo stesso
    assert.strictEqual(ERR.classify(new Error('La task non esiste più')).code, 'task-gone');
  } finally { I.setLang('it'); }
});

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('estensione: l\'errore mostra i pulsanti, anche nel pannello; un clic esegue l\'azione; modalità del pannello nel modello', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-err-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  const gsm = {};
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => (k in gsm ? gsm[k] : d), update: async (k, v) => { gsm[k] = v; } } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await sleep(300);
    const lastModel = () => f.posted.filter(m => m.type === 'model').pop().data;
    // utente nuovo (nessun ricordo in globalState): pannello essenziale, scelta ricordata
    assert.strictEqual(lastModel().panelMode, 'essential');
    assert.strictEqual(gsm['maatStudio.panelModeDefault'], 'essential');
    assert.strictEqual(lastModel().overviewMore, false);
    // l'interruttore del pannello scrive l'impostazione e rimanda il modello
    await f.send({ type: 'action', action: 'setPanelMode', project: '', arg: { id: 'full' } });
    assert.strictEqual(f.vscode._config.panelMode, 'full');
    assert.strictEqual(lastModel().panelMode, 'full');
    await f.send({ type: 'action', action: 'setPanelMode', project: '', arg: { id: 'boh' } });
    assert.strictEqual(f.vscode._config.panelMode, 'full', 'un valore sconosciuto non si scrive');
    await f.send({ type: 'action', action: 'setOverviewMore', project: '', arg: { on: true } });
    assert.strictEqual(gsm['maatStudio.overviewMore'], true);
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(lastModel().overviewMore, true);

    // un'azione su una task sparita: l'avviso di sempre, con «Aggiorna il pannello», e lo stesso nel pannello
    const p = lastModel().projects[0].repo;
    const before = f.buttons.length;
    await f.send({ type: 'action', action: 'diff', project: p, id: 'sparita' }); // il gestore vero cattura l'errore e lo mostra
    const shownAsk = f.buttons.slice(before).find(b => b.msg === 'La task non esiste più');
    assert.ok(shownAsk, `avviso mostrato: ${JSON.stringify(f.buttons.slice(before))}`);
    assert.deepStrictEqual(shownAsk.items, ['Aggiorna il pannello']);
    const fx = f.posted.filter(m => m.type === 'fixable');
    assert.ok(fx.length && fx[fx.length - 1].actions[0].id === 'refresh', 'anche nel pannello, con lo stesso pulsante');

    // il clic sul pulsante esegue l'azione: terminale chiuso e messaggio non arrivato (la sessione di Claude Code non c'è
    // più: una cartella delle sessioni vuota) → «Mostra il terminale» → la domanda per riprenderla
    await f.send({ type: 'action', action: 'createTask', project: p, arg: { request: 'Esporta gli ordini', mode: 'free', start: 'go' } });
    const t = lastModel().projects[0].tasks[0];
    assert.ok(t, 'task creata');
    f.terminals[f.terminals.length - 1].dispose();
    const prevProjects = process.env.MAAT_STUDIO_CLAUDE_PROJECTS;
    process.env.MAAT_STUDIO_CLAUDE_PROJECTS = fs.mkdtempSync(path.join(require('os').tmpdir(), 'ms-sessioni-'));
    answers.push({ match: /Il terminale di Claude è chiuso/, reply: 'Mostra il terminale' });
    const b2 = f.buttons.length;
    try { await f.send({ type: 'action', action: 'askResolve', project: p, id: t.id }); } finally { if (prevProjects === undefined) delete process.env.MAAT_STUDIO_CLAUDE_PROJECTS; else process.env.MAAT_STUDIO_CLAUDE_PROJECTS = prevProjects; }
    assert.deepStrictEqual((f.buttons.slice(b2).find(b => /Il terminale di Claude è chiuso/.test(b.msg)) || {}).items, ['Mostra il terminale']);
    for (let i = 0; i < 40 && !f.shown.some(m => /Il terminale di «Esporta gli ordini» è chiuso/.test(m)); i++) await sleep(25);
    assert.ok(f.shown.some(m => /Il terminale di «Esporta gli ordini» è chiuso/.test(m)), `il pulsante ha aperto il terminale della task: ${f.shown.join('\n')}`);
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));

    // i pulsanti del pannello (azione «fix»)
    const n0 = f.executed.length;
    await f.send({ type: 'action', action: 'fix', project: p, arg: { id: 'openScm' } });
    await f.send({ type: 'action', action: 'fix', project: p, arg: { id: 'installGit' } });
    await f.send({ type: 'action', action: 'fix', project: p, arg: { id: 'openSettings' } });
    await f.send({ type: 'action', action: 'fix', project: p, arg: { id: 'openFolder' } });
    const ex = f.executed.slice(n0).map(x => x[0]);
    assert.deepStrictEqual(ex, ['workbench.view.scm', 'openExternal', 'workbench.action.openSettings', 'revealFileInOS']);
    assert.strictEqual(f.executed.slice(n0)[1][1], 'https://git-scm.com/downloads');
    const nt = f.terminals.length;
    await f.send({ type: 'action', action: 'fix', project: p, arg: { id: 'projectTerminal' } });
    await f.send({ type: 'action', action: 'fix', project: p, arg: { id: 'ghLogin' } });
    assert.strictEqual(f.terminals.length, nt + 2);
    assert.strictEqual(f.terminals[nt].creationOptions.cwd, p);
    // il clic sul pulsante è la conferma: il comando parte con le scelte già fatte (prima restava scritto, con tre domande)
    assert.deepStrictEqual(f.terminals[nt + 1].keys, [['gh auth login --hostname github.com --git-protocol https --web', true]]);
  } finally {
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
