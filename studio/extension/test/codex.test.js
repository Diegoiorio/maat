'use strict';
// Codex come motore: un codex finto (script sh) risponde come quello vero secondo la sua documentazione
// (login status, plugin list --json, plugin marketplace add, plugin add) e registra i comandi.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const fake = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-codex-')));
process.env.MAAT_STUDIO_POLL_MS = '30';
process.env.MAAT_STUDIO_NO_PATH_PROBE = '1';
process.env.FAKE_DIR = fake;
fs.mkdirSync(path.join(fake, 'vscode-ext'));
process.env.MAAT_STUDIO_VSCODE_EXT_DIR = path.join(fake, 'vscode-ext');

const CODEX = `#!/bin/sh
echo "$*" >> "$FAKE_DIR/log"
case "$1 $2" in
  "login status") if [ -f "$FAKE_DIR/logged" ]; then echo "Logged in using ChatGPT"; else echo "Not logged in" >&2; exit 1; fi ;;
  "plugin list") if [ -f "$FAKE_DIR/maat.json" ]; then cat "$FAKE_DIR/maat.json"; else echo '{"plugins":[]}'; fi ;;
  "plugin marketplace") echo '{"ok":true}' ;;
  "plugin add") printf '%s' '{"plugins":[{"name":"maat@maat","version":"2.2.0","enabled":true}]}' > "$FAKE_DIR/maat.json" ;;
esac
`;
const codexBin = path.join(fake, 'codex');
fs.writeFileSync(codexBin, CODEX, { mode: 0o755 });
const log = () => { try { return fs.readFileSync(path.join(fake, 'log'), 'utf8').trim().split('\n'); } catch { return []; } };
const { fakeVscode } = require('./helpers');
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const toasts = f => f.posted.filter(m => m.type === 'toast').map(m => m.text);
async function until(fn, ms = 5000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 10)); } }

test('Codex: Benvenuto e Prepara tutto con i comandi di Codex, task e revisione con le skill di Maat, ritorno a Claude', { timeout: 30000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-codex-')));
  const repo = path.join(root, 'negozio');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  const git = (...a) => execFileSync('git', a, { cwd: repo });
  git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno\n'); git('add', '-A'); git('commit', '-q', '-m', 'inizio');
  fs.writeFileSync(path.join(fake, 'maat.json'), '{"plugins":[{"name":"maat@maat","version":"2.1.0"}]}'); // Maat senza Codex
  const f = fakeVscode(repo, []);
  Object.assign(f.vscode._config, { engine: 'codex', codexPath: codexBin, claudePath: path.join(fake, 'nessun-claude') });
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await until(() => last(f).setup && last(f).setup.login === false && last(f).setup.maatVersion === '2.1.0');
    await f.vscode._cmds['maatStudio.refresh']();
    const st = last(f).setup;
    assert.deepStrictEqual([st.engine, st.engineLabel, st.loginTitle, st.maatMin, st.claude, st.maat, st.ready], ['codex', 'Codex', 'Accesso a ChatGPT', '2.2.0', true, false, false], JSON.stringify(st));
    assert.deepStrictEqual(st.install, ['codex plugin marketplace add Diegoiorio/maat --ref v2.2.0', 'codex plugin add maat@maat']);
    const env = last(f).projects[0].env;
    const old = env.find(e => e.key === 'maat-old');
    assert.ok(old && old.level === 'error' && old.setup && /Codex/.test(old.title), JSON.stringify(env));
    assert.ok(env.some(e => e.key === 'login' && e.title === 'Codex non ha un accesso'), JSON.stringify(env));

    const run = f.send({ type: 'action', action: 'setup', project: repo });
    await until(() => f.terminals.some(t => t.creationOptions.name === 'Maat · Accesso a ChatGPT'));
    const lt = f.terminals.find(t => t.creationOptions.name === 'Maat · Accesso a ChatGPT');
    assert.deepStrictEqual([lt.creationOptions.shellPath, lt.creationOptions.shellArgs], [codexBin, ['login']]);
    assert.ok(!log().some(l => l.startsWith('plugin marketplace')), 'Maat aspetta l\'accesso');
    fs.writeFileSync(path.join(fake, 'logged'), '');
    await run;
    const L = log();
    assert.ok(L.includes('plugin marketplace add Diegoiorio/maat --ref v2.2.0 --json'), L.join('\n'));
    assert.ok(L.includes('plugin add maat@maat --json'), L.join('\n'));
    assert.ok(!L.some(l => /^auth|--claudeai|plugin install/.test(l)), 'nessun comando di Claude dato a codex');
    assert.strictEqual(toasts(f).pop(), 'Pronto: accesso fatto · Maat 2.2.0 installato.');
    assert.strictEqual(last(f).setup.ready, true, JSON.stringify(last(f).setup));

    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Esporta gli ordini in CSV', mode: 'change', start: 'go' } });
    const term = f.terminals.find(t => t.creationOptions.name === 'Maat · Esporta gli ordini in CSV');
    assert.ok(term, f.terminals.map(t => t.creationOptions.name).join(', '));
    assert.deepStrictEqual([term.creationOptions.shellPath, term.creationOptions.shellArgs], [codexBin, ['Usa la skill «change» del plugin Maat ($change) con questa richiesta: Esporta gli ordini in CSV']]);
    const t = last(f).projects[0].tasks[0];
    await f.send({ type: 'action', action: 'review', project: repo, id: t.id });
    assert.strictEqual(term.sent.pop(), 'Usa la skill «review» del plugin Maat ($review) sulle modifiche di questa cartella.');

    // non si passa a un motore non configurato (qui Claude manca): si dice e si offre di configurarlo
    const nShown = f.shown.length;
    await f.send({ type: 'action', action: 'setEngine', project: repo, arg: { engine: 'claude' } });
    assert.strictEqual(f.vscode._config.engine, 'codex', 'resta Codex');
    assert.ok(f.shown.slice(nShown).some(x => /Claude Code non è ancora configurato/.test(x)), f.shown.slice(nShown).join('\n'));
    // scelto Claude dalle impostazioni ma non pronto, Codex pronto: si usa Codex e lo si dice
    f.vscode._config.engine = 'claude';
    await f.vscode._cmds['maatStudio.refresh']();
    assert.strictEqual(last(f).setup.engine, 'codex', 'ripiego sul motore pronto');
    assert.ok(toasts(f).some(x => /Claude Code non è pronto: uso Codex/.test(x)), toasts(f).join('\n'));
    // la task nata con Codex si riprende con Codex
    term.dispose();
    await until(() => last(f).projects[0].tasks[0].engine === 'codex');
    await f.send({ type: 'action', action: 'resume', project: repo, id: t.id });
    const again = f.terminals.filter(x => x.creationOptions.name.startsWith('Maat · Esporta gli ordini in CSV')).pop();
    assert.notStrictEqual(again, term, 'un terminale nuovo');
    assert.deepStrictEqual([again.creationOptions.shellPath, again.creationOptions.shellArgs[0], again.creationOptions.shellArgs[1]], [codexBin, 'resume', '--last']);
    // Codex sparisce: la task non si riprende con un altro motore, si offre di riconfigurarlo
    again.dispose();
    f.vscode._config.codexPath = path.join(fake, 'codex-tolto');
    await f.vscode._cmds['maatStudio.refresh']();
    const nT = f.terminals.length, nS = f.shown.length;
    await f.send({ type: 'action', action: 'resume', project: repo, id: t.id });
    assert.ok(!f.terminals.slice(nT).some(x => x.creationOptions.name.startsWith('Maat · Esporta')), 'la task non riparte con un altro motore');
    assert.ok(f.shown.slice(nS).some(x => /è nata con Codex, che ora non è pronto/.test(x)), f.shown.slice(nS).join('\n'));
  } finally { for (const s of subs) try { s.dispose(); } catch {} Module._load = orig; }
});
