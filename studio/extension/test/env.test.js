'use strict';
require('./lang-it');
// Controllo dell'ambiente: Maat installato e in che versione, ambito, git, claude, comando dei test.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const E = require('../lib/env');

function home(plugins) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-env-')));
  fs.mkdirSync(path.join(d, 'plugins'));
  if (plugins !== undefined) fs.writeFileSync(path.join(d, 'plugins', 'installed_plugins.json'), typeof plugins === 'string' ? plugins : JSON.stringify({ version: 2, plugins }));
  return d;
}
const keys = l => l.map(x => `${x.level}:${x.key}`);
const ok = { git: '2.45.1', claude: { path: '/x/claude', found: true }, testCommand: 'npm test' };

test('Maat: per l\'utente vale ovunque, per progetto solo nella sua cartella; vince la versione più alta', () => {
  E._reset();
  const repo = path.join(os.tmpdir(), 'Negozio');
  const h = home({
    'maat@maat': [
      { scope: 'project', projectPath: path.join(os.tmpdir(), 'altro'), version: '9.0.0' },
      { scope: 'project', projectPath: repo.toUpperCase() + path.sep, version: '2.1.0' },
      { scope: 'user', version: '2.0.2' },
    ],
    'altro@x': [{ scope: 'user', version: '5.0.0' }],
  });
  assert.deepStrictEqual(E.maatFor(repo, h), { version: '2.1.0', scope: 'project', where: repo.toUpperCase() + path.sep }, 'stessa cartella anche con maiuscole e barra finale');
  E._reset();
  const h2 = home({ 'maat@maat': [{ scope: 'project', projectPath: '/altrove', version: '2.1.0' }] });
  const m = E.maatFor(repo, h2);
  assert.strictEqual(m.version, null);
  assert.strictEqual(m.others.length, 1);
  E._reset();
  assert.strictEqual(E.maatFor(repo, home()).version, null, 'nessun file: nessun Maat');
  E._reset();
  assert.strictEqual(E.maatFor(repo, home('{rotto')).version, null, 'file illeggibile: nessun Maat, nessun errore');
});

test('controlli: cosa manca, dal più grave, con il comando per sistemarlo', () => {
  assert.deepStrictEqual(E.checks({ ...ok, maat: { version: '2.1.0', scope: 'user' } }), [], 'tutto a posto: niente da dire');
  const none = E.checks({ ...ok, maat: { version: null, others: [{}] } });
  assert.deepStrictEqual(keys(none), ['error:maat']);
  assert.match(none[0].text, /solo per un'altra cartella/);
  assert.deepStrictEqual(none[0].copy, ['claude plugin marketplace add https://github.com/Diegoiorio/maat.git#v2.2.0 --scope user', 'claude plugin install maat@maat --scope user'], 'prima scelta: per te');
  assert.deepStrictEqual(none[0].team, ['claude plugin marketplace add https://github.com/Diegoiorio/maat.git#v2.2.0 --scope project', 'claude plugin install maat@maat --scope project'], 'alternativa: per il team');
  assert.deepStrictEqual(keys(E.checks({ ...ok, maat: { version: '1.10.0', scope: 'user' } })), ['error:maat-old']);
  assert.deepStrictEqual(keys(E.checks({ ...ok, maat: { version: '2.0.2', scope: 'user' } })), ['warn:maat-old']);
  assert.deepStrictEqual(keys(E.checks({ ...ok, maat: { version: '2.1.0', scope: 'project' }, maatCommitted: true })), []);
  assert.deepStrictEqual(keys(E.checks({ ...ok, maat: { version: '2.1.0', scope: 'project' }, maatCommitted: false })), ['warn:maat-scope']);
  assert.deepStrictEqual(keys(E.checks({ ...ok, maat: { version: '2.1.0', scope: 'local' } })), ['warn:maat-scope']);
  const many = E.checks({ maat: { version: '2.1.0', scope: 'user' }, git: '2.30.1', claude: { path: 'C:/no/claude.exe', found: false }, testCommand: '' });
  assert.deepStrictEqual(keys(many), ['error:claude', 'warn:git', 'warn:tests'], 'prima gli errori');
  assert.strictEqual(many.find(x => x.key === 'tests').action, 'setTestCommand');
  assert.deepStrictEqual(keys(E.checks({ ...ok, git: null, maat: { version: '2.1.0', scope: 'user' } })), ['error:git']);
  assert.deepStrictEqual(keys(E.checks({ ...ok, claude: { path: 'claude', found: null }, maat: { version: '2.1.0', scope: 'user' } })), [], 'un nome nudo lo cerca il sistema: non si segnala');
});

test('versioni e settings.json nel ramo principale', async () => {
  assert.ok(E.cmpVer('2.10.0', '2.9.9') > 0);
  assert.ok(E.cmpVer('2.1', '2.1.0') === 0);
  assert.ok(E.cmpVer('2.38.0.windows.1', '2.38.0') === 0);
  E._reset();
  const calls = [];
  const fake = out => async (repo, args) => { calls.push(args.join(' ')); return out; };
  assert.strictEqual(await E.maatCommitted('/r', 'main', fake({ code: 0, stdout: '{ "enabledPlugins": { "maat@maat": true } }' })), true);
  assert.deepStrictEqual(calls, ['show main:.claude/settings.json']);
  assert.strictEqual(await E.maatCommitted('/r', 'main', fake({ code: 1, stdout: '' })), true, 'per un minuto si usa la risposta di prima');
  E._reset();
  assert.strictEqual(await E.maatCommitted('/r', 'main', fake({ code: 128, stdout: '' })), false);
  E._reset();
  assert.strictEqual(await E.maatCommitted('/r', 'main', fake({ code: 0, stdout: '{ "enabledPlugins": { "maat@maat": false } }' })), false);
});
