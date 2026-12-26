'use strict';
// Inglese predefinito: senza impostazione l'estensione e il pannello parlano inglese; «Italiano» in Configurazione
// riporta l'italiano. (Gli altri test girano in italiano: test/lang-it.js.)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const I = require('../media/i18n');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const toasts = f => f.posted.filter(m => m.type === 'toast').map(m => m.text);

test('senza impostazione: inglese (toast, avvisi, stato del pannello); «Italiano» in Configurazione torna all\'italiano', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-en-')));
  const repo = path.join(root, 'shop'); fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'start');
  process.env.MAAT_STUDIO_NATIVE_DIR = path.join(root, 'hooks');
  const f = fakeVscode(repo, []);
  delete f.vscode._config.language; // come un utente che non ha mai scelto
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const dict = I.dict();
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(last(f).setup.lang, 'en');
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon once', mode: 'free', start: 'go' } });
    assert.ok(toasts(f).includes(dict['Avviata «{0}», dal ramo «{1}»'].replace('{0}', 'Coupon once').replace('{1}', 'main')), toasts(f).join('\n'));
    assert.ok(!toasts(f).some(t => /^Avviata/.test(t)), 'niente italiano');
    const html = fs.readFileSync(path.join(__dirname, '..', 'extension.js'), 'utf8');
    assert.ok(/lang="\$\{uiLang\(\)\}"/.test(html), 'la pagina dichiara la lingua');

    await f.send({ type: 'action', action: 'setLanguage', arg: { id: 'it' } });
    assert.strictEqual(f.vscode._config.language, 'it');
    assert.strictEqual(last(f).setup.lang, 'it');
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Sconto', mode: 'free', start: 'go' } });
    assert.ok(toasts(f).includes('Avviata «Sconto», dal ramo «main»'), toasts(f).join('\n'));
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    delete process.env.MAAT_STUDIO_NATIVE_DIR;
  }
});
