'use strict';
require('./lang-it');
// Due tentativi con tutti e due i motori pronti: Claude Code contro Codex dalla stessa richiesta, e il motore scelto
// per «+ Seconda proposta». Un claude e un codex finti (script sh) rispondono all'accesso e all'elenco dei plugin.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const fake = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-att-eng-')));
process.env.MAAT_STUDIO_POLL_MS = '30';
process.env.MAAT_STUDIO_NO_PATH_PROBE = '1';
process.env.FAKE_DIR = fake;
fs.mkdirSync(path.join(fake, 'vscode-ext'));
process.env.MAAT_STUDIO_VSCODE_EXT_DIR = path.join(fake, 'vscode-ext');
process.env.MAAT_STUDIO_CODEX_SESSIONS = path.join(fake, 'codex-sessions'); // mai ~/.codex
const claudeHome = path.join(fake, 'claude-home');
fs.mkdirSync(path.join(claudeHome, 'plugins'), { recursive: true });
fs.writeFileSync(path.join(claudeHome, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'maat@maat': [{ scope: 'user', version: '2.2.0' }] } }));
process.env.MAAT_STUDIO_CLAUDE_HOME = claudeHome;

const CODEX = '#!/bin/sh\ncase "$1 $2" in\n  "login status") echo "Logged in using ChatGPT" ;;\n  "plugin list") echo \'{"plugins":[{"name":"maat@maat","version":"2.2.0","enabled":true}]}\' ;;\nesac\n';
const CLAUDE = '#!/bin/sh\ncase "$1 $2" in\n  "auth status") echo \'{"loggedIn":true,"authMethod":"claude.ai"}\' ;;\n  *) echo ok ;;\nesac\n';
const codexBin = path.join(fake, 'codex'), claudeBin = path.join(fake, 'claude');
fs.writeFileSync(codexBin, CODEX, { mode: 0o755 });
fs.writeFileSync(claudeBin, CLAUDE, { mode: 0o755 });
const { fakeVscode } = require('./helpers');
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const toasts = f => f.posted.filter(m => m.type === 'toast').map(m => m.text);
async function until(fn, ms = 20000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 10)); } }

test('Claude Code contro Codex: due tentativi, ognuno col suo programma; il motore della nuova proposta si sceglie', { timeout: 120000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-att-eng-')));
  const repo = path.join(root, 'negozio');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  const git = (...a) => execFileSync('git', a, { cwd: repo });
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno\n'); git('add', '-A'); git('commit', '-q', '-m', 'inizio');
  const f = fakeVscode(repo, []);
  Object.assign(f.vscode._config, { engine: 'claude', codexPath: codexBin, claudePath: claudeBin });
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const qp = f.vscode.window.showQuickPick;
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.send({ type: 'action', action: 'envRecheck', arg: { engine: '' } });
    await until(() => { const e = (last(f).setup || {}).engines || {}; return e.claude && e.claude.ready && e.codex && e.codex.ready; });
    await refresh();

    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Esporta gli ordini', mode: 'change', start: 'go', attempts: 2, engines: ['claude', 'codex'] } });
    const P = () => last(f).projects[0];
    const one = P().tasks.find(t => t.title === 'Esporta gli ordini · proposta 1'), two = P().tasks.find(t => t.title === 'Esporta gli ordini · proposta 2');
    assert.ok(one && two, JSON.stringify(P().tasks.map(t => t.title)));
    assert.deepStrictEqual([one.engine, two.engine], ['claude', 'codex']);
    const t1 = f.terminals.find(t => t.creationOptions.name === 'Maat · Esporta gli ordini · proposta 1');
    const t2 = f.terminals.find(t => t.creationOptions.name === 'Maat · Esporta gli ordini · proposta 2 (Codex)');
    assert.ok(t1 && t2, f.terminals.map(t => t.creationOptions.name).join(', '));
    assert.strictEqual(t1.creationOptions.shellPath, claudeBin, 'la prima con Claude Code');
    assert.strictEqual(t2.creationOptions.shellPath, codexBin, 'la seconda con Codex');
    assert.ok(t2.creationOptions.shellArgs.some(a => /^Usa la skill «change» del plugin Maat \(\$change\) con questa richiesta: Esporta gli ordini — Questa è una proposta indipendente/.test(a)), JSON.stringify(t2.creationOptions.shellArgs));
    assert.ok(toasts(f).some(t => t === 'Avviati due tentativi di «Esporta gli ordini»: Claude Code contro Codex. Alla fine li confronti fianco a fianco.'), toasts(f).join(' | '));

    // «+ Seconda proposta» senza motore: si chiede, la prima voce è il motore della proposta di partenza
    let asked = null;
    f.vscode.window.showQuickPick = async (items, o) => { asked = { items, o }; return items.find(i => i.id === 'codex'); };
    await f.send({ type: 'action', action: 'alt', project: repo, id: one.id });
    assert.ok(asked, 'chiesto il motore');
    assert.deepStrictEqual(asked.items.map(i => i.label), ['Claude Code', 'Codex']);
    assert.match(asked.items[0].description, /come la prima proposta/);
    assert.match(asked.o.title, /Con quale motore la nuova proposta di «Esporta gli ordini»\?/);
    const three = P().tasks.find(t => t.title === 'Esporta gli ordini · proposta 3');
    assert.strictEqual(three && three.engine, 'codex');
    // annullata: nessuna proposta nuova
    f.vscode.window.showQuickPick = async () => undefined;
    await f.send({ type: 'action', action: 'alt', project: repo, id: one.id });
    assert.ok(!P().tasks.some(t => t.title === 'Esporta gli ordini · proposta 4'), 'scelta annullata: niente');
    // il motore già scelto dal pannello: nessuna domanda
    let n = 0;
    f.vscode.window.showQuickPick = async () => { n++; return undefined; };
    await f.send({ type: 'action', action: 'alt', project: repo, id: one.id, arg: 'claude' });
    assert.strictEqual(n, 0);
    const four = P().tasks.find(t => t.title === 'Esporta gli ordini · proposta 4');
    assert.strictEqual(four && four.engine, 'claude');
  } finally {
    f.vscode.window.showQuickPick = qp;
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
  }
});
