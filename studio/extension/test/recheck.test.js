'use strict';
require('./lang-it');
// «Ricontrolla» dopo un'installazione fatta a mano dal terminale: Claude Code messo in ~/.local/bin a VS Code già
// aperto (quindi fuori dal suo PATH) si trova lo stesso; il riepilogo dice programma, accesso e Maat. Il motore si
// cambia da Configurazione.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const fake = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-recheck-')));
const home = path.join(fake, 'home');
const claudeHome = path.join(home, '.claude');
fs.mkdirSync(path.join(claudeHome, 'plugins'), { recursive: true });
fs.writeFileSync(path.join(claudeHome, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'maat@maat': [{ scope: 'user', version: '2.2.0' }] } }));
process.env.HOME = home;
process.env.MAAT_STUDIO_CLAUDE_HOME = claudeHome;
process.env.MAAT_STUDIO_POLL_MS = '30';
process.env.MAAT_STUDIO_VSCODE_EXT_DIR = path.join(fake, 'vscode-ext'); fs.mkdirSync(process.env.MAAT_STUDIO_VSCODE_EXT_DIR);
delete process.env.MAAT_STUDIO_NO_PATH_PROBE;
// PATH ridotto: solo node e git, così un claude vero della macchina non conta
const gitDir = path.dirname(execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim());
process.env.PATH = [path.dirname(process.execPath), gitDir].join(path.delimiter);

const CLAUDE = '#!/bin/sh\ncase "$1 $2" in\n  "auth status") echo \'{"loggedIn":true,"authMethod":"claude.ai"}\' ;;\n  *) echo ok ;;\nesac\n';
const { fakeVscode } = require('./helpers');
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const toasts = f => f.posted.filter(m => m.type === 'toast').map(m => m.text);

test('installato a mano dopo l\'avvio: «Ricontrolla» lo trova e lo dice; il motore si cambia da Configurazione', async () => {
  const repo = path.join(fake, 'negozio'); fs.mkdirSync(repo);
  sh(fake, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  Object.assign(f.vscode._config, { claudePath: '', codexPath: path.join(fake, 'nessun-codex'), engine: 'codex' });
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    assert.ok(f.vscode._cmds['maatStudio.recheck'], 'comando nella palette');
    await f.vscode._cmds['maatStudio.recheck']();
    let t = toasts(f).pop();
    assert.match(t, /Claude Code: programma \? · accesso [?✗]/, t);
    assert.match(t, /Codex: programma ✗/, t);
    assert.strictEqual(last(f).setup.engines.claude.ready, false);

    // installato a mano, nella cartella dell'installer nativo
    fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(home, '.local', 'bin', 'claude'), CLAUDE, { mode: 0o755 });
    await f.send({ type: 'action', action: 'envRecheck', arg: { engine: 'claude' } });
    t = toasts(f).pop();
    assert.strictEqual(t, 'Claude Code: programma ✓ · accesso ✓ · Maat 2.2.0 ✓ — pronto', t);
    assert.strictEqual(last(f).setup.engines.claude.ready, true);
    assert.strictEqual(last(f).claude, path.join(home, '.local', 'bin', 'claude'), 'le sessioni partono con quello');

    // da Configurazione: si passa a Claude Code (pronto) anche se l'impostazione diceva Codex
    await f.send({ type: 'action', action: 'setEngine', arg: { engine: 'claude' } });
    assert.strictEqual(f.vscode._config.engine, 'claude');
    assert.strictEqual(last(f).setup.engine, 'claude');

    // un marketplace «maat» che punta a una copia locale: «marketplace add» da GitHub non lo sostituisce, quindi Maat
    // non si installa per l'utente. Il pannello lo dice, propone i comandi giusti e, se confermi, lo sostituisce.
    const P = path.join(claudeHome, 'plugins');
    fs.writeFileSync(path.join(P, 'installed_plugins.json'), JSON.stringify({ plugins: { 'maat@maat': [{ scope: 'project', version: '1.0.0', projectPath: path.join(fake, 'altro') }] } }));
    fs.writeFileSync(path.join(P, 'known_marketplaces.json'), JSON.stringify({ maat: { source: { source: 'directory', path: path.join(fake, 'maat-v1.0.0') } } }));
    const log = path.join(fake, 'claude.log');
    fs.writeFileSync(path.join(home, '.local', 'bin', 'claude'), '#!/bin/sh\necho "$*" >> ' + JSON.stringify(log) + '\ncase "$1 $2 $3" in\n  "auth status"*) echo \'{"loggedIn":true,"authMethod":"claude.ai"}\' ;;\n  "plugin install"*) printf \'{"plugins":{"maat@maat":[{"scope":"user","version":"2.2.0"}]}}\' > ' + JSON.stringify(path.join(P, 'installed_plugins.json')) + ' ;;\n  *) echo ok ;;\nesac\n', { mode: 0o755 });
    await f.send({ type: 'action', action: 'envRecheck', arg: { engine: 'claude' } });
    t = toasts(f).pop();
    assert.match(t, /Maat ✗ — il marketplace «maat» di Claude Code punta a .*maat-v1\.0\.0, non a GitHub/, t);
    const ec = last(f).setup.engines.claude;
    assert.match(ec.maatConflict, /maat-v1\.0\.0$/);
    assert.strictEqual(ec.maatLatest, '2.2.0', 'si installa l\'ultima, non la minima');
    assert.strictEqual(ec.install[0], 'claude plugin marketplace remove maat');
    assert.match(ec.install[1], /maat\.git#v2\.2\.0 --scope user$/);
    // automatico senza conferma: non tocca niente
    await f.send({ type: 'action', action: 'setup', arg: { engine: 'claude' } });
    const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '').split('\n').filter(l => /^plugin/.test(l));
    assert.deepStrictEqual(calls(), [], 'senza conferma nessun comando sui plugin');
    // con conferma: toglie, aggiunge da GitHub (2.2.0), installa
    answers.push('Sostituisci');
    await f.send({ type: 'action', action: 'setup', arg: { engine: 'claude' } });
    assert.deepStrictEqual(calls().map(l => l.replace(/ --json$/, '')), ['plugin marketplace remove maat', 'plugin marketplace add https://github.com/Diegoiorio/maat.git#v2.2.0 --scope user', 'plugin install maat@maat --scope user']);
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
