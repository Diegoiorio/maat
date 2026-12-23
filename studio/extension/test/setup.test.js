'use strict';
require('./lang-it');
// «Prepara tutto»: Claude Code, l'accesso e Maat nell'ordine, saltando quello che c'è. Un claude finto (script sh)
// registra i comandi e risponde come quello vero: auth status in JSON, plugin install che scrive installed_plugins.json.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const fake = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-setup-')));
const home = path.join(fake, 'claude-home');
fs.mkdirSync(path.join(home, 'plugins'), { recursive: true });
fs.writeFileSync(path.join(home, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: {} }));
process.env.MAAT_STUDIO_CLAUDE_HOME = home;
process.env.MAAT_STUDIO_POLL_MS = '30';
process.env.MAAT_STUDIO_NO_PATH_PROBE = '1';
process.env.FAKE_DIR = fake;
const extDir = path.join(fake, 'vscode-ext');
fs.mkdirSync(extDir);
process.env.MAAT_STUDIO_VSCODE_EXT_DIR = extDir;

const CLAUDE = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/log"
case "$1 $2" in
  "auth status") cat "$FAKE_DIR/auth.json" ;;
  "plugin marketplace") echo '{"ok":true}' ;;
  "plugin install") if [ -f "$FAKE_DIR/install-fails" ]; then echo 'boom: rete assente' >&2; exit 1; fi
    printf '%s' '{"plugins":{"maat@maat":[{"scope":"user","version":"2.1.0"}]}}' > "$MAAT_STUDIO_CLAUDE_HOME/plugins/installed_plugins.json" ;;
esac
`;
const claudeBin = path.join(fake, 'claude');
fs.writeFileSync(claudeBin, CLAUDE, { mode: 0o755 });
const setAuth = (loggedIn, method = 'claude.ai') => fs.writeFileSync(path.join(fake, 'auth.json'), JSON.stringify({ loggedIn, authMethod: method }));
const log = () => { try { return fs.readFileSync(path.join(fake, 'log'), 'utf8').trim().split('\n'); } catch { return []; } };
const resetLog = () => { try { fs.unlinkSync(path.join(fake, 'log')); } catch {} };

const { fakeVscode } = require('./helpers');
const E = require('../lib/env');
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const toasts = f => f.posted.filter(m => m.type === 'toast').map(m => m.text);
async function until(fn, ms = 5000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 10)); } }

test('checks: accesso mancante e metodo diverso da claude.ai; Maat «per te» prima, «per il team» come alternativa', () => {
  const base = { maat: { version: '2.1.0', scope: 'user' }, git: '2.45.0', claude: { path: '/x', found: true }, testCommand: 'npm test' };
  assert.deepStrictEqual(E.checks(base), []);
  const no = E.checks({ ...base, auth: { loggedIn: false } });
  assert.strictEqual(no[0].key, 'login'); assert.strictEqual(no[0].setup, true);
  const other = E.checks({ ...base, auth: { loggedIn: true, method: 'console' } });
  assert.strictEqual(other[0].key, 'login-method'); assert.strictEqual(other[0].level, 'warn');
  assert.deepStrictEqual(E.checks({ ...base, auth: { loggedIn: true, method: 'claude.ai' } }), []);
  const miss = E.checks({ ...base, maat: {} }).find(x => x.key === 'maat');
  assert.ok(miss.setup && miss.copy.every(c => /--scope user$/.test(c)) && miss.team.every(c => /--scope project$/.test(c)), JSON.stringify(miss));
  assert.ok(miss.copy[0].includes(`maat.git#v${E.MAAT_LATEST}`));
});

function boot(tag) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `maat-studio-${tag}-`)));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
  f.vscode._config.claudePath = claudeBin;
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  return { repo, answers, f, done: () => { for (const s of subs) try { s.dispose(); } catch {} Module._load = orig; } };
}

test('Prepara tutto: accesso nel browser atteso, poi Maat per te; la seconda volta non rifà niente', async () => {
  setAuth(false); resetLog();
  const { repo, f, done } = boot('setup1');
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    await until(() => (last(f).projects[0].env || []).some(e => e.key === 'login'));
    assert.ok(last(f).projects[0].env.some(e => e.key === 'maat' && e.setup), 'Maat manca, con «Prepara tutto»');
    const st0 = last(f).setup;
    assert.deepStrictEqual([st0.claude, st0.login, st0.maat, st0.project, st0.ready], [true, false, false, true, false], JSON.stringify(st0));
    assert.ok(f.posted.some(m => m.type === 'model' && m.select && m.select.view === 'welcome'), 'manca qualcosa: il Benvenuto si apre da solo');
    const welcomes = () => f.posted.filter(m => m.type === 'model' && m.select && m.select.view === 'welcome').length;
    const w0 = welcomes();
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(welcomes(), w0, 'una volta sola per sessione');

    const run = f.send({ type: 'action', action: 'setup', project: repo });
    await until(() => f.terminals.some(t => t.creationOptions.name === 'Maat · Accesso a Claude'));
    const lt = f.terminals.find(t => t.creationOptions.name === 'Maat · Accesso a Claude');
    assert.deepStrictEqual(lt.creationOptions.shellArgs, ['auth', 'login', '--claudeai']);
    assert.ok(!log().some(l => l.startsWith('plugin')), 'Maat aspetta l\'accesso');
    setAuth(true); // l'utente ha finito nel browser
    await run;
    assert.strictEqual(lt.exitStatus && lt.exitStatus.code, 0, 'il terminale dell\'accesso si chiude');
    const L = log();
    assert.ok(L.includes(`plugin marketplace add ${E.MAAT_SOURCE} --scope user --json`), L.join('\n'));
    assert.ok(L.includes('plugin install maat@maat --scope user --json'), L.join('\n'));
    assert.ok(!L.some(l => /--scope project/.test(l)), 'nessun file del progetto toccato');
    assert.strictEqual(toasts(f).pop(), 'Pronto: accesso fatto · Maat 2.1.0 installato.');
    const steps = f.posted.filter(m => m.type === 'setupStep').map(m => `${m.step}:${m.state}`);
    assert.deepStrictEqual(steps.filter((x, i) => x !== steps[i - 1]), ['claude:run', 'claude:ok', 'login:run', 'login:ok', 'maat:run', 'maat:ok'], 'il pannello segue i passi');
    assert.ok(f.posted.some(m => m.type === 'setupStep' && m.step === 'login' && /browser/.test(m.text)), 'dice cosa fare durante l\'accesso');
    assert.strictEqual(last(f).setup.ready, true, 'tutto pronto');
    assert.ok(f.executed.some(a => a[0] === 'setContext' && a[1] === 'maatStudio.ready' && a[2] === true), 'la guida di VS Code si spunta');
    assert.ok(!(last(f).projects[0].env || []).some(e => e.level === 'error'), JSON.stringify(last(f).projects[0].env));

    resetLog();
    await f.send({ type: 'action', action: 'setup', project: repo });
    assert.strictEqual(toasts(f).pop(), 'Era già tutto pronto.');
    // tutto installato, ma l'accesso è scaduto: non è «pronto»
    setAuth(false);
    await f.send({ type: 'action', action: 'envRecheck', project: repo });
    await until(() => last(f).setup.login === false);
    assert.strictEqual(last(f).setup.ready, false, 'senza accesso non si è pronti');
    setAuth(true);
    assert.ok(!log().some(l => l.startsWith('plugin')), 'niente da installare');
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
  } finally { done(); }
});

test('Prepara tutto: installa Claude Code se manca; se Maat non si installa lo dice', async () => {
  setAuth(true, 'console'); resetLog();
  fs.writeFileSync(path.join(home, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: {} }));
  fs.writeFileSync(path.join(fake, 'install-fails'), '');
  const { repo, f, done } = boot('setup2');
  try {
    f.vscode._config.claudePath = '';
    // installare l'estensione mette il claude sul disco, come fa VS Code
    f.vscode._onCommand = (c, id) => {
      if (c !== 'workbench.action.installExtension' && c !== 'workbench.extensions.installExtension') return;
      assert.strictEqual(id, 'anthropic.claude-code');
      const d = path.join(extDir, 'anthropic.claude-code-9.9.9', 'resources', 'native-binary');
      fs.mkdirSync(d, { recursive: true });
      fs.copyFileSync(claudeBin, path.join(d, 'claude')); fs.chmodSync(path.join(d, 'claude'), 0o755);
    };
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.send({ type: 'action', action: 'setup', project: repo });
    assert.ok(f.executed.some(a => a[0] === 'workbench.extensions.installExtension' && a[1] === 'anthropic.claude-code'));
    assert.ok(log().includes('plugin install maat@maat --scope user --json'), 'Maat provato con il claude appena installato');
    assert.ok(f.shown.some(m => /Maat non risulta installato \(boom: rete assente\)/.test(m)), f.shown.join('\n'));
    assert.ok(f.posted.some(m => m.type === 'setupStep' && m.step === 'error' && /Maat non risulta installato/.test(m.text)), 'l\'errore arriva anche al Benvenuto');
    await f.send({ type: 'action', action: 'welcomeLater', project: '' });
    assert.ok(!toasts(f).some(t => /^Pronto/.test(t)), 'nessun «Pronto» se manca Maat');
    // accesso con la Console: le sessioni vanno, il microfono no
    fs.unlinkSync(path.join(fake, 'install-fails'));
    await f.send({ type: 'action', action: 'setup', project: repo });
    assert.ok(/Maat 2\.1\.0 installato\. Il microfono di Claude chiede l'account claude\.ai\./.test(toasts(f).pop()));
  } finally { done(); }
});

test('Accesso: risposta illeggibile = «da verificare», non si richiede a ogni giro; «Ricontrolla» richiede', async () => {
  fs.writeFileSync(path.join(fake, 'auth.json'), 'Benvenuto! formato nuovo, non JSON'); resetLog();
  const { repo, f, done } = boot('authunk');
  const asks = () => log().filter(l => l === 'auth status').length;
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await until(() => last(f).setup && last(f).setup.loginCheck === 'unknown');
    assert.strictEqual(last(f).setup.login, null, 'non si sa: né sì né no');
    const n = asks();
    await f.vscode._cmds['maatStudio.refresh']();
    await f.vscode._cmds['maatStudio.refresh']();
    await new Promise(r => setTimeout(r, 150));
    assert.strictEqual(asks(), n, 'non richiede a ogni aggiornamento');
    setAuth(true);
    await f.send({ type: 'action', action: 'envRecheck', project: repo });
    await until(() => last(f).setup.loginCheck === 'done');
    assert.strictEqual(last(f).setup.login, true);
  } finally { done(); }
});
