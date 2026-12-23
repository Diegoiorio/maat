'use strict';
require('./lang-it');
// Le differenze fra Claude Code e Codex: argomenti, accesso, installazione e riconoscimento di Maat.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const N = require('../lib/engine');

test('comandi di Maat: in Claude Code invariati, in Codex le skill per nome', () => {
  assert.strictEqual(N.prompt('claude', '/maat:change aggiungi lo sconto'), '/maat:change aggiungi lo sconto');
  assert.strictEqual(N.prompt('codex', '/maat:change aggiungi lo sconto'), 'Usa la skill «change» del plugin Maat ($change) con questa richiesta: aggiungi lo sconto');
  assert.strictEqual(N.prompt('codex', '/maat:review'), 'Usa la skill «review» del plugin Maat ($review) sulle modifiche di questa cartella.');
  assert.strictEqual(N.prompt('codex', 'Leggi la specifica e realizzala.'), 'Leggi la specifica e realizzala.');
  assert.deepStrictEqual(N.taskArgs('codex', ['/maat:spec .maat/x.md']), ['Usa la skill «spec» del plugin Maat ($spec) con questa richiesta: .maat/x.md']);
});

test('avvio e ripresa: --continue / --session-id per Claude; Codex solo con l\'id, mai --last', () => {
  assert.deepStrictEqual(N.resumeArgs('claude', 'ciao'), ['--continue', 'ciao'], 'task vecchie senza sessione nota');
  assert.deepStrictEqual(N.resumeArgs('claude', 'ciao', 's-1'), ['--resume', 's-1', 'ciao']);
  assert.strictEqual(N.resumeArgs('codex', 'ciao'), null, 'senza sessione certa nessun comando: si chiede all\'utente');
  assert.strictEqual(N.resumeArgs('codex'), null);
  assert.deepStrictEqual(N.resumeArgs('codex', 'ciao', 'cx-1'), ['resume', 'cx-1', 'ciao']);
  const d = { rel: '.maat/studio/drafts/a/brief.md', sessionId: 'u-1' };
  assert.deepStrictEqual(N.draftArgs('claude', d), ['--session-id', 'u-1', '/maat:spec .maat/studio/drafts/a/brief.md']);
  assert.deepStrictEqual(N.draftArgs('claude', { ...d, resume: true, say: 'x' }), ['--resume', 'u-1', 'x']);
  assert.deepStrictEqual(N.draftArgs('codex', d), ['Usa la skill «spec» del plugin Maat ($spec) con questa richiesta: .maat/studio/drafts/a/brief.md']);
  assert.strictEqual(N.draftArgs('codex', { ...d, resume: true, say: 'x' }), null);
  assert.deepStrictEqual(N.draftArgs('codex', { ...d, resume: true, say: 'x', codexId: 'cx-2' }), ['resume', 'cx-2', 'x']);
});

test('accesso: JSON di claude, testo e codice di uscita di codex; un programma che non parte resta «non noto»', () => {
  assert.deepStrictEqual(N.parseAuth('claude', { code: 0, out: '{"loggedIn":true,"authMethod":"claude.ai"}\n', err: '' }), { known: true, loggedIn: true, method: 'claude.ai' });
  assert.deepStrictEqual(N.parseAuth('claude', { code: -1, out: '', err: 'ENOENT' }), { known: false });
  assert.deepStrictEqual(N.parseAuth('codex', { code: 0, out: 'Logged in using ChatGPT\n', err: '' }), { known: true, loggedIn: true, method: 'chatgpt' });
  assert.deepStrictEqual(N.parseAuth('codex', { code: 0, out: 'Logged in using an API key - sk-***\n', err: '' }), { known: true, loggedIn: true, method: 'apikey' });
  assert.deepStrictEqual(N.parseAuth('codex', { code: 1, out: '', err: 'Not logged in\n' }), { known: true, loggedIn: false, method: '' });
  assert.deepStrictEqual(N.parseAuth('codex', { code: 2, out: '', err: 'error: something else\n' }), { known: true, loggedIn: false, method: '' }, 'risponde con un errore: nessun accesso');
  assert.deepStrictEqual(N.parseAuth('codex', { code: -1, out: '', err: 'spawn codex ENOENT' }), { known: false });
  assert.deepStrictEqual(N.authArgs('codex'), ['login', 'status']);
  assert.deepStrictEqual(N.loginArgs('codex'), ['login']);
  assert.deepStrictEqual(N.loginArgs('claude'), ['auth', 'login', '--claudeai']);
});

test('installare Maat: per Codex dal repo con il tag della 2.2.0; i comandi da copiare senza --json', () => {
  assert.deepStrictEqual(N.installMaat('codex'), [['plugin', 'marketplace', 'add', 'Diegoiorio/maat', '--ref', 'v2.2.0', '--json'], ['plugin', 'add', 'maat@maat', '--json']]);
  assert.deepStrictEqual(N.installCopy('codex'), ['codex plugin marketplace add Diegoiorio/maat --ref v2.2.0', 'codex plugin add maat@maat']);
  assert.deepStrictEqual(N.installCopy('claude', 'SRC'), ['claude plugin marketplace add SRC --scope user', 'claude plugin install maat@maat --scope user']);
});

test('Maat in Codex dall\'elenco dei plugin: JSON in forme diverse, testo, disattivato, assente', () => {
  assert.deepStrictEqual(N.parseMaatList('{"plugins":[{"name":"other","version":"9.0.0"},{"name":"maat@maat","version":"2.2.0","enabled":true}]}'), { version: '2.2.0', scope: 'user' });
  assert.deepStrictEqual(N.parseMaatList('[{"id":"maat","manifest":{"version":"2.3.1"}}]'), { version: '2.3.1', scope: 'user' });
  assert.deepStrictEqual(N.parseMaatList('[{"name":"maat","version":"2.2.0","enabled":false}]'), {});
  assert.deepStrictEqual(N.parseMaatList('maat@maat   2.2.0   enabled\nother 1.0.0'), { version: '2.2.0', scope: 'user' });
  assert.deepStrictEqual(N.parseMaatList('[{"name":"maatlike","version":"1.0.0"}]'), {});
  assert.deepStrictEqual(N.parseMaatList(''), {});
});

test('il programma dentro l\'estensione VS Code: Claude in resources/native-binary, Codex cercato per nome', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-engine-')));
  const exe = n => (process.platform === 'win32' ? n + '.exe' : n);
  const put = (...p) => { const f = path.join(dir, ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ''); return f; };
  assert.strictEqual(N.bundledBinary('codex', dir), null);
  const old = put('openai.chatgpt-1.0.0', 'bin', 'linux-x86_64', exe('codex'));
  const nuovo = put('openai.chatgpt-2.0.0', 'bin', 'linux-x86_64', exe('codex'));
  put('openai.chatgpt-2.0.0', 'node_modules', 'x', exe('codex'));
  assert.strictEqual(N.bundledBinary('codex', dir), nuovo, 'la versione più recente');
  assert.ok(old);
  put('anthropic.claude-code-2.1.0', 'bin', exe('claude')); // fuori posto: non vale
  assert.strictEqual(N.bundledBinary('claude', dir), null);
  const c = put('anthropic.claude-code-2.1.0', 'resources', 'native-binary', exe('claude'));
  assert.strictEqual(N.bundledBinary('claude', dir), c);
});

test('accesso a Claude: JSON su più righe (2.1.353), su una riga, testo', () => {
  const N = require('../lib/engine');
  const multi = '{\n  "loggedIn": true,\n  "authMethod": "claude.ai",\n  "apiProvider": "firstParty"\n}\n';
  assert.deepStrictEqual(N.parseAuth('claude', { code: 0, out: multi, err: '' }), { known: true, loggedIn: true, method: 'claude.ai' });
  assert.deepStrictEqual(N.parseAuth('claude', { code: 0, out: 'avviso\n{"loggedIn":false,"authMethod":"none"}', err: '' }), { known: true, loggedIn: false, method: 'none' });
  assert.deepStrictEqual(N.parseAuth('claude', { code: 1, out: '', err: 'Not logged in. Please run claude auth login' }), { known: true, loggedIn: false, method: '' });
  assert.deepStrictEqual(N.parseAuth('claude', { code: 0, out: 'Benvenuto!', err: '' }), { known: false });
});
