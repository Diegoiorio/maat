'use strict';
// Parla con Claude: il pannello porta nel terminale della sessione, dove funziona il microfono di Claude Code (/voice).
// Microfono spento ⇒ offre di accenderlo con /voice hold; acceso ⇒ dice quale tasto usare, secondo il modo e la lingua.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

// Una cartella di Claude Code finta, tutta nostra: le impostazioni del microfono le scrive il test.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-voice-'));
fs.mkdirSync(path.join(home, 'plugins'));
fs.writeFileSync(path.join(home, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'maat@maat': [{ scope: 'user', version: '2.1.0' }] } }));
process.env.MAAT_STUDIO_CLAUDE_HOME = home;
const setUser = o => fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify(o));

const { fakeVscode } = require('./helpers');
const E = require('../lib/env');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const toasts = f => f.posted.filter(m => m.type === 'toast').map(m => m.text);

test('voiceSettings: impostazioni utente, poi quelle del progetto; spento se non c\'è niente', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-voice-cwd-'));
  setUser({});
  assert.deepStrictEqual(E.voiceSettings(cwd), { enabled: false, mode: 'hold', language: '' });
  setUser({ language: 'it', voice: { enabled: true, mode: 'tap' } });
  assert.deepStrictEqual(E.voiceSettings(cwd), { enabled: true, mode: 'tap', language: 'it' });
  fs.mkdirSync(path.join(cwd, '.claude'));
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ voice: { enabled: false } }));
  assert.strictEqual(E.voiceSettings(cwd).enabled, false, 'il progetto vince sull\'utente');
  assert.strictEqual(E.voiceSettings(cwd).mode, 'tap', 'quello che il progetto non dice resta dell\'utente');
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), '{ rotto');
  assert.strictEqual(E.voiceSettings(cwd).enabled, true, 'un file illeggibile non conta');
});

test('Parla con Claude: terminale della task, accensione con /voice hold, istruzioni secondo modo e lingua', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-voice-'));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  setUser({});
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
    await f.vscode._cmds['maatStudio.refresh']();
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'change', start: 'go' } });
    const t = last(f).projects[0].tasks.find(x => x.title === 'Coupon');
    const term = f.terminals.find(x => x.creationOptions.name === 'Maat · Coupon');
    assert.ok(term, 'sessione avviata');
    let shownFocus = null;
    term.show = p => { shownFocus = p; };

    // spento: chiede, e su «Accendi» manda /voice hold nella sessione giusta
    answers.push('Accendi il microfono');
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: t.id } });
    assert.strictEqual(shownFocus, false, 'il terminale prende il cursore');
    assert.ok(f.shown.some(m => /microfono di Claude è spento/.test(m)), f.shown.join('\n'));
    assert.deepStrictEqual(term.sent, ['/voice hold']);
    assert.ok(/tieni premuto Spazio/.test(toasts(f).pop()));

    // spento e «Più tardi»: niente comandi nel terminale
    answers.push('Più tardi');
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: t.id } });
    assert.deepStrictEqual(term.sent, ['/voice hold'], 'nessun /voice se non lo chiedi');

    // acceso, modo tap, lingua impostata: nessuna domanda, solo come si fa
    setUser({ language: 'it', voice: { enabled: true, mode: 'tap' } });
    const n = f.shown.length;
    shownFocus = null;
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: t.id } });
    assert.strictEqual(f.shown.length, n, 'acceso: nessuna domanda');
    assert.strictEqual(shownFocus, false, 'acceso: il terminale prende il cursore');
    const tip = toasts(f).pop();
    assert.ok(/premi Spazio per iniziare/.test(tip) && !/inglese/.test(tip), tip);
    // acceso senza lingua: avvisa che detta in inglese
    setUser({ voice: { enabled: true } });
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: t.id } });
    assert.ok(/tieni premuto Spazio/.test(toasts(f).pop()) && /inglese/.test(toasts(f).pop()));

    // terminale chiuso: riapre la conversazione di prima
    term.dispose();
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: t.id } });
    const again = f.terminals.filter(x => x.creationOptions.name === 'Maat · Coupon').pop();
    assert.notStrictEqual(again, term);
    assert.deepStrictEqual(again.creationOptions.shellArgs, ['--continue']);

    // task o bozza che non esistono: avviso, nessun terminale nuovo
    const nt = f.terminals.length;
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: 'nessuna' } });
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'draft', id: 'nessuna' } });
    assert.ok(f.shown.some(m => /La task non esiste più/.test(m)) && f.shown.some(m => /La bozza non esiste più/.test(m)));
    assert.strictEqual(f.terminals.length, nt);
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
  } finally {
    for (const s of subs) try { s.dispose(); } catch {}
    Module._load = orig;
  }
});
