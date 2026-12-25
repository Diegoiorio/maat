'use strict';
require('./lang-it');
// «Sistema tutto automaticamente» (lib/autofix.js) e le correzioni di ogni voce (lib/autofix-host.js): ordine,
// conferme solo per commit e installazioni dal web, rifiuti, riepilogo. Nessun claude o codex vero: tutto finto.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-af-home-')));
fs.mkdirSync(path.join(home, 'plugins'));
fs.writeFileSync(path.join(home, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: {} }));
process.env.MAAT_STUDIO_CLAUDE_HOME = home; // mai la cartella di Claude vera

const AF = require('../lib/autofix');
const AFH = require('../lib/autofix-host');
const S = require('../lib/studio');
const E = require('../lib/env');
const DT = require('../lib/detect-tests');
const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();

// ---------- ordine e riepilogo ----------
test('ordine: prima git, poi il motore (una sola correzione per programma, accesso e Maat), poi il progetto', () => {
  const items = [
    { key: 'tests', title: 'T', auto: 'tests' }, { key: 'login-method', title: 'M', guide: 'loginMethod' },
    { key: 'maat', title: 'Maat', auto: 'setup' }, { key: 'git', title: 'G', auto: 'git' }, { key: 'login', title: 'A', auto: 'setup' },
    { key: 'maat-scope', title: 'C', auto: 'commitSettings' }, { key: 'boh', title: 'X', fix: 'a mano' },
  ];
  const p = AF.plan(items);
  assert.deepStrictEqual(p.map(s => s.id), ['git', 'setup', 'commitSettings', 'tests', 'loginMethod', null]);
  assert.deepStrictEqual(p[1].items.map(i => i.key), ['maat', 'login'], 'una volta sola per accesso e Maat');
});

test('runAll: avanzamento per voce, errori e voci senza correzione; la ricontrollata decide cosa è sistemato davvero', async () => {
  const seen = [], steps = [];
  const items = [{ key: 'git', title: 'Git', auto: 'git' }, { key: 'maat', title: 'Maat', auto: 'setup' }, { key: 'tests', title: 'Test', auto: 'tests' }, { key: 'x', title: 'Altro', fix: 'fallo tu' }, { key: 'maat-scope', title: 'Settings', auto: 'commitSettings' }];
  const r = await AF.runAll(items, {
    handlers: {
      git: async () => { seen.push('git'); return { status: 'needs', reason: 'riapri VS Code' }; },
      setup: async () => { seen.push('setup'); return { status: 'fixed' }; },
      commitSettings: async () => { seen.push('commit'); throw new Error('hook rifiutato\naltro'); },
      tests: async () => { seen.push('tests'); return { status: 'fixed' }; },
    },
    onStep: s => steps.push(`${s.index + 1}/${s.total}:${s.id}:${s.state}`),
    // dopo: i test sono ancora da sistemare (la correzione aveva detto «fatto»), git è sparito da solo
    recheck: async () => [{ key: 'tests' }, { key: 'x' }, { key: 'maat-scope' }],
  });
  assert.deepStrictEqual(seen, ['git', 'setup', 'commit', 'tests']);
  assert.deepStrictEqual(steps.slice(0, 2), ['1/5:git:run', '1/5:git:needs']);
  const by = t => r.results.find(x => x.title === t);
  assert.strictEqual(by('Git').status, 'fixed', 'sparita alla ricontrollata');
  assert.deepStrictEqual([by('Settings').status, by('Settings').reason], ['failed', 'hook rifiutato']);
  assert.strictEqual(by('Test').status, 'failed'); assert.match(by('Test').reason, /c'è ancora/);
  assert.deepStrictEqual([by('Altro').status, by('Altro').reason], ['needs', 'fallo tu']);
  assert.deepStrictEqual([r.summary.fixed.length, r.summary.needs.length, r.summary.failed.length], [2, 1, 2]);
  const t = AF.summaryText(r.summary);
  assert.match(t.head, /Sistemati 2 · da fare da te 1 · non riusciti 2/);
  assert.match(t.detail, /✕ Settings — hook rifiutato/);
  // interrotto: le voci dopo restano a te
  let n = 0;
  const c = await AF.runAll(items.slice(0, 2), { handlers: { git: async () => ({ status: 'fixed' }), setup: async () => ({ status: 'fixed' }) }, cancelled: () => n++ > 0 });
  assert.deepStrictEqual(c.results.map(x => x.status), ['fixed', 'needs']);
  assert.strictEqual(AF.summaryText(AF.summarize([{ title: 'a', status: 'fixed' }])).head, 'Sistemato tutto (1).');
});

// ---------- correzioni, con un VS Code finto ----------
function fakeCode(answers = []) {
  const shown = [], terminals = [], opened = [], config = {}, posted = [], picks = [];
  const vscode = {
    ConfigurationTarget: { Global: 1 }, ProgressLocation: { Notification: 15 },
    Uri: { parse: s => ({ toString: () => s }) },
    env: { openExternal: async u => opened.push(u.toString()) },
    workspace: { getConfiguration: () => ({ update: async (k, v) => { config[k] = v; }, get: (k, d) => (k in config ? config[k] : d) }) },
    window: {
      withProgress: async (o, fn) => fn({ report() {} }, { isCancellationRequested: false }),
      showWarningMessage: async (msg, o, ...b) => { shown.push({ msg, o, b }); return o && o.modal ? answers.shift() : undefined; },
      showInformationMessage: async (msg, ...b) => { shown.push({ msg, b }); },
      showQuickPick: async items => { picks.push(items); const a = answers.shift(); return typeof a === 'function' ? a(items) : a; },
      createTerminal: o => { const t = { o, sent: [], show() {}, sendText(x, run) { this.sent.push([x, run]); } }; terminals.push(t); return t; },
    },
  };
  return { vscode, shown, terminals, opened, config, posted, picks, answers };
}
function gitRepo(files = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-af-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  for (const [f, c] of Object.entries(files)) { const p = path.join(repo, ...f.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof c === 'string' ? c : JSON.stringify(c)); }
  return repo;
}
function host(f, over = {}) {
  const calls = [];
  const projects = over.projects || [];
  const h = AFH.create({
    vscode: f.vscode, post: m => f.posted.push(m), refresh: async () => { calls.push('refresh'); if (over.onRefresh) over.onRefresh(); },
    findProject: r => projects.find(p => p.repo === r) || null,
    setupAll: over.setupAll || (async () => { calls.push('setupAll'); return { ok: true }; }),
    runClaude: over.runClaude || (async (exe, args) => { calls.push(`run ${args.join(' ')}`); return { ok: true, out: '', err: '' }; }),
    agentExe: () => '/opt/finto/claude', currentEngine: () => 'claude', claudeWorks: async p => !!p,
    setTestCommand: async () => { calls.push('setTestCommand'); }, maatConflict: () => '',
    runCommand: over.runCommand, which: over.which || (async () => null), locate: over.locate, npmPrefix: '', platform: over.platform,
  });
  return { h, calls };
}

test('test: un comando sicuro si imposta e si verifica senza domande; più parti ⇒ più suite, nel formato di sempre', async () => {
  const repo = gitRepo({ 'web/package.json': { scripts: { test: 'vitest run' } }, 'api/pytest.ini': '' });
  const f = fakeCode();
  const ran = [];
  const { h } = host(f, { projects: [{ repo, name: 'negozio', base: 'main' }], runCommand: async (dir, cmd) => { ran.push([dir, cmd]); return { code: 0, ok: true, tail: '2 tests collected', ms: 1 }; } });
  const r = await h.handlers.tests({ repo });
  assert.strictEqual(r.status, 'fixed', r.reason);
  assert.deepStrictEqual(await S.loadSettings(repo), { testSuites: [{ name: 'Vitest (web)', command: 'cd web && npm test' }, { name: 'Pytest (api)', command: 'cd api && python -m pytest -q', kind: 'backend' }] }, 'dal più sicuro');
  assert.deepStrictEqual(ran.map(x => x[1]).sort(), ['cd api && python -m pytest --collect-only -q', 'cd web && npx --no-install vitest list'], 'solo gli elenchi: nessun test eseguito');
  assert.ok(ran.every(x => x[0] === repo), 'nella cartella principale');
  assert.strictEqual(f.picks.length + f.shown.length, 0, 'nessuna domanda');
  // una parte sola: il comando dei test, come prima
  const one = gitRepo({ 'api/pytest.ini': '' });
  const { h: h1 } = host(fakeCode(), { projects: [{ repo: one, name: 'uno', base: 'main' }], runCommand: async () => ({ code: 0, ok: true, tail: '1 test collected' }) });
  assert.strictEqual((await h1.handlers.tests({ repo: one })).status, 'fixed');
  assert.deepStrictEqual(await S.loadSettings(one), { testCommand: 'cd api && python -m pytest -q' });
});

test('test: ambiguo ⇒ lista con il più probabile in cima, un clic; se non risponde lo dice e propone il prossimo', async () => {
  const repo = gitRepo({ 'pyproject.toml': '[project]\ndependencies = ["pytest"]\n', 'tox.ini': '[tox]\n' });
  const f = fakeCode([items => items[0], items => items.find(i => i.cand && i.cand.command === 'tox')]);
  const { h } = host(f, { projects: [{ repo, name: 'negozio', base: 'main' }], runCommand: async (dir, cmd) => (cmd.includes('pytest') ? { code: 1, ok: false, tail: 'No module named pytest' } : { code: 0, ok: true, tail: 'py: 3 passed' }) });
  const r = await h.handlers.tests({ repo });
  assert.strictEqual(r.status, 'fixed', r.reason);
  assert.match(f.picks[0][0].label, /python -m pytest -q/, 'il più probabile per primo');
  assert.ok(f.shown.some(s => /non risponde: .*No module named pytest/.test(s.msg)), 'dice perché');
  assert.ok(f.picks[1].some(i => i.failedCmd && /pytest/.test(i.label)), 'nella seconda lista quello fallito è segnato');
  assert.deepStrictEqual(await S.loadSettings(repo), { testCommand: 'tox' });
  // nessuna scelta: resta da fare, niente salvato
  const repo2 = gitRepo({ 'pyproject.toml': '[project]\ndependencies = ["pytest"]\n' });
  const { h: h2 } = host(fakeCode([undefined]), { projects: [{ repo: repo2, name: 'b', base: 'main' }], runCommand: async () => ({ code: 0, ok: true, tail: '' }) });
  assert.strictEqual((await h2.handlers.tests({ repo: repo2 })).status, 'needs');
  assert.deepStrictEqual(await S.loadSettings(repo2), {});
});

test('test: il sicuro non risponde ⇒ lo dice e si sceglie fra gli altri', async () => {
  const repo = gitRepo({ 'go.mod': 'module x\n', 'a_test.go': '', 'Makefile': 'test:\n\tgo test ./...\n' });
  const f = fakeCode([items => items.find(i => i.cand && i.cand.command === 'make test')]);
  const { h } = host(f, { projects: [{ repo, name: 'negozio', base: 'main' }], runCommand: async (dir, cmd) => (cmd.startsWith('go ') ? { code: 127, ok: false, tail: 'sh: go: command not found' } : { code: 0, ok: true, tail: 'go test ./...' }) });
  const r = await h.handlers.tests({ repo });
  assert.strictEqual(r.status, 'fixed', r.reason);
  assert.ok(f.picks[0].some(i => i.failedCmd && /go test/.test(i.label) && /non si trova/.test(i.detail)), 'il motivo accanto al fallito');
  assert.deepStrictEqual(await S.loadSettings(repo), { testCommand: 'make test' });
});

test('commit di .claude/settings.json: conferma che nomina file e ramo, solo quel file, mai push; rifiuto e ramo sbagliato', async () => {
  const repo = gitRepo({ '.claude/settings.json': '{ "enabledPlugins": { "maat@maat": true } }\n', 'b.js': 'altro\n' });
  sh(repo, 'add', 'b.js'); // un altro file già pronto per il commit: non deve entrare
  const p = { repo, name: 'negozio', base: 'main' };
  // rifiuto: niente commit
  let f = fakeCode([undefined]);
  let { h } = host(f, { projects: [p] });
  assert.strictEqual((await h.handlers.commitSettings({ repo })).status, 'needs');
  assert.strictEqual(sh(repo, 'rev-list', '--count', 'HEAD'), '1');
  assert.match(f.shown[0].msg, /Committo \.claude\/settings\.json nel ramo «main»\?/);
  assert.strictEqual(f.shown[0].o.modal, true);
  assert.match(f.shown[0].o.detail, /Non faccio push/);
  // conferma
  f = fakeCode(['Committa']);
  ({ h } = host(f, { projects: [p] }));
  const r = await h.handlers.commitSettings({ repo });
  assert.strictEqual(r.status, 'fixed', r.reason);
  assert.deepStrictEqual(sh(repo, 'show', '--name-only', '--format=', 'HEAD').split('\n'), ['.claude/settings.json'], 'solo quel file');
  assert.match(sh(repo, 'status', '--porcelain'), /^A {2}b\.js$/m, 'l\'altro file resta com\'era');
  assert.strictEqual(sh(repo, 'remote'), '', 'nessun remoto toccato');
  assert.strictEqual(await E.maatCommitted(repo, 'main', require('../lib/git').git), true);
  // cartella principale su un altro ramo: non si chiede nemmeno
  sh(repo, 'checkout', '-q', '-b', 'prova');
  f = fakeCode();
  ({ h } = host(f, { projects: [p] }));
  const w = await h.handlers.commitSettings({ repo });
  assert.strictEqual(w.status, 'needs'); assert.match(w.reason, /sul ramo «prova», non su «main»/);
  assert.strictEqual(f.shown.length, 0);
});

test('git: con winget o brew lo installa nel terminale dopo una conferma; senza, apre la pagina; rifiuto = resta a te', async () => {
  const items = [{ key: 'git', title: 'git non risponde', missing: true }];
  let f = fakeCode([undefined]);
  let { h } = host(f, { which: async c => (c === 'winget' || c === 'brew' ? '1.0' : null) });
  assert.deepStrictEqual((await h.handlers.git({ items })).status, 'needs');
  assert.strictEqual(f.terminals.length, 0, 'senza conferma non installa');
  for (const [platform, btn, re] of [['win32', 'Installa con winget', /^winget install --id Git\.Git -e --source winget --accept-source-agreements --accept-package-agreements$/], ['darwin', 'Installa con brew', /^brew install git$/]]) {
    f = fakeCode([undefined]);
    ({ h } = host(f, { platform, which: async () => '1.0' }));
    await h.handlers.git({ items });
    assert.strictEqual(f.terminals.length, 0, `${platform}: annullato = niente terminale`);
    f = fakeCode([btn]);
    ({ h } = host(f, { platform, which: async () => '1.0' }));
    await h.handlers.git({ items });
    assert.match(f.terminals[0].sent[0][0], re);
  }
  f = fakeCode(['Apri la pagina di download']);
  ({ h } = host(f, { which: async () => null }));
  const r = await h.handlers.git({ items: [{ key: 'git', title: 'git 2.30 è vecchio' }] });
  assert.strictEqual(r.status, 'needs');
  assert.deepStrictEqual(f.opened, ['https://git-scm.com/downloads']);
  assert.match(f.shown[0].msg, /Aggiorno git\?/);
});

test('motore: il programma trovato nelle cartelle solite si scrive nelle impostazioni; Maat vecchio si aggiorna prima di installare', async () => {
  const f = fakeCode();
  const { h, calls } = host(f, { locate: (id, o) => { calls.push(`locate ${id} ${o.npmPrefix}`); return '/home/runner/.local/bin/claude'; } });
  const r = await h.handlers.setup({ repo: '/r/negozio', items: [{ key: 'claude' }, { key: 'maat-old' }] });
  assert.strictEqual(r.status, 'fixed');
  assert.strictEqual(f.config.claudePath, '/home/runner/.local/bin/claude');
  assert.match(r.reason, /impostato maatStudio\.claudePath/);
  assert.deepStrictEqual(calls.filter(c => /^run|setupAll/.test(c)), ['run plugin marketplace update maat', 'run plugin update maat@maat', 'setupAll'], 'aggiornare, poi il giro di sempre');
  // non trovato: si prova lo stesso il giro di sempre, che installa l'estensione; il suo errore si riporta
  const f2 = fakeCode();
  const { h: h2 } = host(f2, { locate: () => null, setupAll: async () => ({ error: 'L\'accesso non è arrivato entro 10 minuti' }) });
  const r2 = await h2.handlers.setup({ repo: '/r/negozio', items: [{ key: 'claude' }] });
  assert.deepStrictEqual([r2.status, f2.config.claudePath], ['needs', undefined]);
});

test('Maat solo in locale: si installa per te; cambio dell\'account per il microfono: dopo la conferma il comando parte', async () => {
  const f = fakeCode();
  const { h, calls } = host(f, { runClaude: async (exe, args) => {
    calls.push(args.join(' '));
    if (args[1] === 'install') fs.writeFileSync(path.join(home, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'maat@maat': [{ scope: 'user', version: '2.2.0' }] } }));
    return { ok: true, out: '', err: '' };
  } });
  E._reset();
  const r = await h.handlers.maatUser({ repo: '/r/negozio', items: [] });
  assert.strictEqual(r.status, 'fixed', r.reason);
  assert.ok(calls.every(c => /--scope user/.test(c)), 'mai nel progetto');
  // il cambio dell'accesso lo decidi tu: senza conferma niente; confermato, il comando parte (non resta scritto)
  f.answers.push(undefined);
  let l = await h.handlers.loginMethod();
  assert.strictEqual(l.status, 'needs');
  assert.strictEqual(f.terminals.length, 0, 'senza conferma nessun terminale');
  f.answers.push('Accedi con claude.ai');
  l = await h.handlers.loginMethod();
  assert.strictEqual(l.status, 'needs');
  assert.match(l.reason, /completa nel browser/);
  assert.deepStrictEqual(f.terminals[0].sent, [['"/opt/finto/claude" auth login --claudeai', true]], 'lanciato dopo la conferma');
  assert.match(f.shown[f.shown.length - 1].o.detail, /incollare il codice/, 'anche il caso del browser che non si apre');
});

test('fixAll: tutte le voci in ordine, una conferma solo per il commit, il riepilogo al pannello', async () => {
  const repo = gitRepo({ 'api/pytest.ini': '', '.claude/settings.json': '{ "enabledPlugins": { "maat@maat": true } }\n' });
  const p = { repo, name: 'negozio', base: 'main', env: [
    { key: 'tests', title: 'Nessun comando per i test', auto: 'tests' },
    { key: 'maat-scope', title: '.claude/settings.json non è nel commit', auto: 'commitSettings' },
    { key: 'maat', title: 'Maat non è installato', auto: 'setup' },
  ] };
  const env0 = [...p.env];
  const f = fakeCode(['Committa']);
  const { h, calls } = host(f, { projects: [p], runCommand: async () => ({ code: 0, ok: true, tail: '1 test collected' }), onRefresh: () => { p.env = []; } });
  const res = await h.fixAll(repo);
  assert.deepStrictEqual(f.posted.filter(m => m.type === 'autofixStep' && m.state === 'run').map(m => m.id), ['setup', 'commitSettings', 'tests']);
  assert.strictEqual(f.shown.filter(s => s.o && s.o.modal).length, 1, 'una sola conferma: il commit');
  assert.ok(calls.includes('setupAll'));
  assert.deepStrictEqual(res.summary.fixed.map(x => x.key || x.title).length, 3);
  const done = f.posted.find(m => m.type === 'autofixDone');
  assert.ok(done && done.summary.fixed.length === 3, JSON.stringify(done));
  assert.deepStrictEqual(await S.loadSettings(repo), { testCommand: 'cd api && python -m pytest -q' });
  // una correzione sola (il pulsante della voce)
  const f2 = fakeCode();
  const { h: h2, calls: c2 } = host(f2, { projects: [{ ...p, env: env0 }] });
  await h2.fixAll(repo, 'setup');
  assert.deepStrictEqual(c2.filter(c => c === 'setupAll'), ['setupAll']);
});

test('detectTests: anche con un comando già scelto (sbagliato) riconosce, verifica e sostituisce', async () => {
  const repo = gitRepo({ 'app/package.json': { scripts: { test: 'jest' } } });
  await S.saveSettings(repo, { testCommand: 'npm run nonesiste', rules: '- x' });
  const f = fakeCode();
  const { h } = host(f, { projects: [{ repo, name: 'negozio', base: 'main' }], runCommand: async () => ({ code: 0, ok: true, tail: '/r/app/a.test.js' }) });
  DT._reset();
  const r = await h.detectTests(repo);
  assert.strictEqual(r.status, 'fixed', r.reason);
  assert.deepStrictEqual(await S.loadSettings(repo), { testCommand: 'cd app && npm test', rules: '- x' }, 'le altre impostazioni restano');
  assert.ok(f.posted.some(m => m.type === 'toast' && /Test configurati/.test(m.text)));
});
