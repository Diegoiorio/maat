'use strict';
require('./lang-it');
// Nel pannello vero (extension.js con un VS Code finto): la voce «Nessun comando per i test» con quello che il
// riconoscimento trova nelle sottocartelle, il suo «Configura automaticamente» che imposta e verifica davvero (una corsa
// in WSL/Linux con node), «Sistema tutto automaticamente» dal pannello e dal comando, l'errore «script test mancante»
// che propone di riconoscerlo; e le piccole automazioni: anteprima, regole proposte, ramo principale, programmi trovati.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const DT = require('../lib/detect-tests');
const PV = require('../lib/preview-detect');
const RD = require('../lib/rules-detect');
const LC = require('../lib/locate');
const G = require('../lib/git');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
function repoWith(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-afx-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  for (const [f, c] of Object.entries(files)) { const p = path.join(repo, ...f.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof c === 'string' ? c : JSON.stringify(c)); }
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return { root, repo };
}
function boot(repo) {
  const answers = [];
  const f = fakeVscode(repo, answers);
  f.vscode._config.autoTests = false;
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const close = () => { for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; };
  return { f, answers, refresh, close };
}
// un «test» che passa davvero: node scrive il riassunto ed esce con 0
const PASS = "console.log('1 passed'); process.exit(0);\n";

test('«Nessun comando per i test» in una sottocartella: la voce dice cosa ho trovato; «Configura automaticamente» lo prova e lo salva', async () => {
  const { repo } = repoWith({ 'app/package.json': { scripts: { test: 'node t.js' } }, 'app/t.js': PASS, 'README.md': 'x\n' });
  DT._reset();
  const { f, refresh, close } = boot(repo);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    const it = (last(f).projects[0].env || []).find(e => e.key === 'tests');
    assert.ok(it, JSON.stringify(last(f).projects[0].env));
    assert.deepStrictEqual([it.auto, it.autoLabel], ['tests', 'Configura automaticamente']);
    assert.match(it.text, /ho trovato cd app && npm test/);
    await f.send({ type: 'action', action: 'autofix', project: repo, arg: 'tests' });
    assert.deepStrictEqual(await S.loadSettings(repo), { testCommand: 'cd app && npm test' });
    assert.ok(!(last(f).projects[0].env || []).some(e => e.key === 'tests'), 'la voce sparisce');
    assert.strictEqual(last(f).projects[0].testCommand, 'cd app && npm test');
    const steps = f.posted.filter(m => m.type === 'autofixStep').map(m => `${m.id}:${m.state}`);
    assert.deepStrictEqual(steps, ['tests:run', 'tests:fixed']);
    const done = f.posted.find(m => m.type === 'autofixDone');
    assert.strictEqual(done.summary.fixed.length, 1);
    assert.match(done.summary.fixed[0].reason, /cd app && npm test: verificato \(i test passano\)/);
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
  } finally { close(); }
});

test('«Sistema tutto automaticamente» dal comando e dal pannello; niente da sistemare ⇒ lo dice; l\'errore «script test mancante» propone di riconoscerlo', async () => {
  const { repo } = repoWith({ 'svc/package.json': { scripts: { test: 'node t.js' } }, 'svc/t.js': PASS });
  DT._reset();
  const { f, refresh, close } = boot(repo);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    assert.ok(typeof f.vscode._cmds['maatStudio.fixAll'] === 'function', 'il comando c\'è');
    await f.vscode._cmds['maatStudio.fixAll']();
    assert.deepStrictEqual(await S.loadSettings(repo), { testCommand: 'cd svc && npm test' });
    await f.vscode._cmds['maatStudio.fixAll']();
    assert.ok(f.shown.some(m => /Niente da sistemare/.test(m)), f.shown.join('\n'));
    // un comando sbagliato: l'errore porta «Riconosci e verifica il comando dei test»
    await S.saveSettings(repo, { testCommand: 'npm run manca' });
    f.posted.length = 0;
    await f.send({ type: 'action', action: 'fix', project: repo, arg: { id: 'detectTests' } });
    assert.deepStrictEqual(await S.loadSettings(repo), { testCommand: 'cd svc && npm test' });
    const ERR = require('../lib/errors');
    assert.deepStrictEqual(ERR.classify(new Error('npm ERR! Missing script: "test"')).actions.map(a => a.id), ['detectTests', 'setTestCommand']);
  } finally { close(); }
});

test('gestione delle suite: i comandi riconosciuti nelle sottocartelle e «Riconosci e verifica automaticamente»', async () => {
  const { repo } = repoWith({ 'svc/package.json': { scripts: { test: 'node t.js' } }, 'svc/t.js': PASS, 'api/pytest.ini': '' });
  DT._reset();
  const { f, answers, refresh, close } = boot(repo);
  let seen = null;
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    const origPick = f.vscode.window.showQuickPick;
    f.vscode.window.showQuickPick = async (items, o) => { if (!seen) seen = items; return origPick(items, o); };
    answers.push(undefined);
    await f.send({ type: 'action', action: 'setTestCommand', project: repo });
    const labels = seen.map(i => i.label);
    assert.ok(labels.includes('$(sparkle) cd svc && npm test') || labels.includes('$(sparkle) cd api && python -m pytest -q'), labels.join('\n'));
    assert.ok(seen.some(i => /fiducia \d+%/.test(i.detail || '')), 'con la fiducia');
    assert.ok(labels.includes('$(wand) Riconosci e verifica automaticamente'));
  } finally { close(); }
});

test('anteprima: indirizzo riconosciuto dal progetto (porta dello script, della configurazione o del framework) e l\'ultimo usato', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-prev-')));
  const mk = (name, files) => { const d = path.join(root, name); for (const [f, c] of Object.entries(files)) { const p = path.join(d, ...f.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof c === 'string' ? c : JSON.stringify(c)); } return d; };
  assert.deepStrictEqual(PV.guess(mk('a', { 'package.json': { scripts: { dev: 'vite --port 4100' }, devDependencies: { vite: '5' } } })).url, 'http://localhost:4100');
  assert.strictEqual(PV.guess(mk('b', { 'package.json': { scripts: { dev: 'vite' }, devDependencies: { vite: '5' } }, 'vite.config.ts': 'export default { server: { port: 3333 } }' })).port, 3333);
  assert.strictEqual(PV.guess(mk('c', { 'package.json': { scripts: { dev: 'nuxt dev' }, dependencies: { nuxt: '3' } } })).url, 'http://localhost:3000');
  assert.strictEqual(PV.guess(mk('d', { 'package.json': { scripts: { start: 'ng serve' }, dependencies: { '@angular/core': '17' } } })).port, 4200);
  const mono = PV.guess(mk('e', { 'package.json': { private: true }, 'modules/app/apps/admin/package.json': { scripts: { dev: 'nuxt dev --port 3010' }, dependencies: { nuxt: '3' } } }));
  assert.strictEqual(mono.port, 3010, 'anche in fondo a un monorepo');
  assert.match(mono.why, /modules\/app\/apps\/admin/);
  assert.strictEqual(PV.guess(mk('f', { 'manage.py': '' })).port, 8000);
  assert.strictEqual(PV.guess(mk('g', { 'README.md': '' })), null);
  // nel pannello: il primo «Anteprima» propone quello riconosciuto; il secondo l'ultimo usato
  const { repo } = repoWith({ 'package.json': { scripts: { dev: 'vite --port 4100' }, devDependencies: { vite: '5' } } });
  const { f, answers, refresh, close } = boot(repo);
  const asked = [];
  try {
    const A = require('../lib/actions');
    const t = await A.createTask(repo, { request: 'Uno', mode: 'free' });
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    f.vscode.window.showInputBox = async o => { asked.push(o.value); return answers.shift(); };
    answers.push('http://localhost:4200');
    await f.send({ type: 'action', action: 'preview', project: repo, id: t.id });
    assert.strictEqual(asked[0], 'http://localhost:4100');
    assert.strictEqual((await S.loadSettings(repo)).previewUrl, 'http://localhost:4200', 'ricordato per il progetto');
    const t2 = await A.createTask(repo, { request: 'Due', mode: 'free' });
    await refresh();
    answers.push(undefined);
    await f.send({ type: 'action', action: 'preview', project: repo, id: t2.id });
    assert.strictEqual(asked[1], 'http://localhost:4200', 'l\'ultimo usato');
  } finally { close(); }
});

test('regole proposte dai file del progetto; CLAUDE.md e AGENTS.md non si ripetono; nel modello solo finché non ce ne sono', async () => {
  const { repo } = repoWith({
    'package.json': { scripts: { lint: 'eslint .' }, packageManager: 'pnpm@9.0.0' }, '.prettierrc': '{}', 'eslint.config.js': 'export default []',
    'tsconfig.json': '{ "compilerOptions": { "strict": true } }', '.editorconfig': 'root = true\n[*]\nindent_style = space\nindent_size = 4\n',
    'CONTRIBUTING.md': '# come\n', 'commitlint.config.js': 'module.exports = {}', 'pyproject.toml': '[tool.ruff]\nline-length = 100\n',
    'CLAUDE.md': '# regole per gli agenti\n', 'AGENTS.md': '# idem\n',
  });
  const r = RD.suggest(repo);
  const all = r.join('\n');
  for (const re of [/Usa pnpm/, /Prettier.*\.prettierrc/, /ESLint.*eslint\.config\.js.*«lint»/, /strict/, /ruff/, /Conventional Commits/, /4 spazi/, /Segui CONTRIBUTING\.md/]) assert.match(all, re);
  assert.ok(!/CLAUDE\.md|AGENTS\.md/.test(all), 'li leggono già gli agenti');
  assert.ok(r.every(x => x.startsWith('- ')));
  assert.deepStrictEqual(RD.suggest(repoWith({ 'a.txt': '' }).repo), []);
  const { f, refresh, close } = boot(repo);
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await refresh();
    assert.match(last(f).projects[0].rulesSuggested, /Usa pnpm/);
    await f.send({ type: 'action', action: 'setRules', project: repo, arg: { text: '- mie' } });
    assert.strictEqual(last(f).projects[0].rulesSuggested, '', 'con le regole scritte non si propone più niente');
  } finally { close(); }
  // nel pannello: l'editor delle regole parte da quelle proposte
  const src = fs.readFileSync(path.join(__dirname, '..', 'media', 'panel', 'events.js'), 'utf8');
  assert.match(src, /pr\.rules \|\| pr\.rulesSuggested \|\| '- '/);
});

test('ramo principale: senza main né master vale il ramo predefinito del remoto (origin/HEAD), se c\'è in locale', async () => {
  const { root, repo } = repoWith({ 'a.txt': 'x\n' });
  sh(repo, 'branch', '-m', 'main', 'develop');
  sh(repo, 'checkout', '-q', '-b', 'funzione');
  assert.strictEqual(await G.mainBranch(repo), 'funzione', 'senza remoto: il ramo corrente, come prima');
  const bare = path.join(root, 'origine.git');
  sh(root, 'init', '-q', '--bare', '-b', 'develop', bare);
  sh(repo, 'remote', 'add', 'origin', bare);
  sh(repo, 'push', '-q', 'origin', 'develop');
  sh(repo, 'remote', 'set-head', 'origin', 'develop');
  assert.strictEqual(await G.mainBranch(repo), 'develop');
  sh(repo, 'branch', '-q', 'main', 'develop');
  assert.strictEqual(await G.mainBranch(repo), 'main', 'main vince sempre');
});

test('lingua: senza una scelta esplicita vale quella di VS Code; una scelta scritta vince', async () => {
  const { repo } = repoWith({ 'a.txt': '' });
  const answers = [];
  const f = fakeVscode(repo, answers);
  delete f.vscode._config.language; // nessuna scelta
  f.vscode.env.language = 'it';
  const base = f.vscode.workspace.getConfiguration;
  f.vscode.workspace.getConfiguration = s => ({ ...base(s), inspect: k => ({ key: k, defaultValue: 'en', globalValue: f.vscode._config[k] }) });
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  try {
    ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    assert.strictEqual(last(f).setup.lang, 'it', 'VS Code in italiano');
    f.vscode.env.language = 'de';
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(last(f).setup.lang, 'en', 'altre lingue: inglese');
    f.vscode._config.language = 'it'; // scelta esplicita
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(last(f).setup.lang, 'it');
  } finally { for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; require('../media/i18n').setLang('it'); }
});

test('programmi dei motori: PATH, npm globale, Homebrew, nvm, su Windows solo claude.exe', () => {
  const files = new Set(['/home/runner/.nvm/versions/node/v20.1.0/bin/claude', '/opt/homebrew/bin/codex']);
  const o = { platform: 'linux', env: { PATH: '/usr/bin:/bin' }, home: '/home/runner', exists: f => files.has(f), list: d => (d === '/home/runner/.nvm/versions/node' ? ['v18.0.0', 'v20.1.0'] : []) };
  assert.strictEqual(LC.locate('claude', o), '/home/runner/.nvm/versions/node/v20.1.0/bin/claude');
  assert.strictEqual(LC.locate('codex', o), '/opt/homebrew/bin/codex');
  assert.strictEqual(LC.locate('claude', { ...o, npmPrefix: '/srv/npm', exists: f => f === '/srv/npm/bin/claude' }), '/srv/npm/bin/claude');
  const w = { platform: 'win32', env: { PATH: 'C:\\Windows', APPDATA: 'C:\\Profiles\\u\\AppData\\Roaming' }, home: 'C:\\Profiles\\u', list: () => [] };
  assert.strictEqual(LC.locate('claude', { ...w, exists: f => f === 'C:\\Profiles\\u\\AppData\\Roaming\\npm\\claude.cmd' }), null, 'un .cmd non parte senza shell');
  assert.strictEqual(LC.locate('claude', { ...w, exists: f => f === 'C:\\Profiles\\u\\.local\\bin\\claude.exe' }), 'C:\\Profiles\\u\\.local\\bin\\claude.exe');
  assert.strictEqual(LC.locate('codex', { ...w, exists: f => f === 'C:\\Profiles\\u\\AppData\\Roaming\\npm\\codex.cmd' }), 'C:\\Profiles\\u\\AppData\\Roaming\\npm\\codex.cmd');
});
