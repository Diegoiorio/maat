'use strict';
require('./lang-it');
// 0.20.1 — nella task con Claude Code aperto nel terminale, il 🎙 di «Scrivi a Claude» porta in quel terminale (microfono di
// Claude Code, /voice), come «Parla»; con Codex, o senza sessione, resta la dettatura nel campo. Una dettatura nei campi
// ancora accesa si annulla quando si passa al terminale.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const vm = require('vm');
const { execFileSync } = require('child_process');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-v201-')));
fs.mkdirSync(path.join(home, 'plugins'));
fs.writeFileSync(path.join(home, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'maat@maat': [{ scope: 'user', version: '2.1.0' }] } }));
process.env.MAAT_STUDIO_CLAUDE_HOME = home;
fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ voice: { enabled: true, mode: 'hold' }, language: 'italian' }));

const { fakeVscode } = require('./helpers');
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;

// ---------- pannello ----------
function panel() {
  const ROOT = path.join(__dirname, '..');
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  const scripts = [...src.matchAll(/<script ([^>]*)src="\$\{u\('([^']+)'\)\}"><\/script>/g)].map(m => m[2]);
  assert.ok(scripts.includes('panel/dictation.js'), 'dictation.js è nella pagina');
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const ctx = vm.createContext({ document: any(), addEventListener: () => {}, requestAnimationFrame: () => 0, setTimeout, clearTimeout, console, CSS: { escape: s => String(s) } });
  ctx.window = vm.runInContext('globalThis', ctx);
  for (const s of scripts) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', s), 'utf8'), ctx, { filename: s });
  vm.runInContext("I18N.setLang('it')", ctx);
  vm.runInContext("data = { projects: [{ repo: '/r', name: 'r', tasks: [{ id: 'tc', st: 'run', alive: true, title: 'C' }, { id: 'tx', st: 'run', alive: true, engine: 'codex', title: 'X' }, { id: 'tz', st: 'done', alive: false, title: 'Z' }], drafts: [], sim: {}, running: [] }] }; selProject = '/r';", ctx);
  const field = ds => ({ tagName: 'INPUT', type: 'text', value: 'già scritto', dataset: ds, placeholder: 'Una precisazione', closest: () => null });
  const sent = () => (ctx.window.__sent || []).filter(m => m.type === 'action');
  return { ctx, field, sent, start: el => { ctx.__el = el; vm.runInContext('startDictate(__el)', ctx); } };
}

test('V201-1 task con Claude aperto: il 🎙 di «Scrivi a Claude» porta nel terminale della task, non detta nel campo', () => {
  const P = panel();
  P.start(P.field({ say: 'tc' }));
  const s = P.sent();
  assert.strictEqual(s.length, 1);
  assert.strictEqual(JSON.stringify(s[0]), JSON.stringify({ type: 'action', action: 'voice', project: '/r', arg: { kind: 'task', id: 'tc' } }));
});

test('V201-2 task di Codex: resta la dettatura nel campo', () => {
  const P = panel();
  P.start(P.field({ say: 'tx' }));
  const s = P.sent();
  assert.strictEqual(s.length, 1);
  assert.strictEqual(s[0].action, 'dictate');
  assert.strictEqual(s[0].arg.sel, '[data-say="tx"]');
});

test('V201-3 sessione chiusa o task sconosciuta: dettatura nel campo come prima', () => {
  const P = panel();
  P.start(P.field({ say: 'tz' }));
  P.start(P.field({ say: 'nessuna' }));
  assert.strictEqual(JSON.stringify(P.sent().map(m => m.action)), JSON.stringify(['dictate', 'dictate']));
});

test('V201-4 gli altri campi (specifica, criteri) non cambiano', () => {
  const P = panel();
  P.start(P.field({ f: 'goal' }));
  P.start(P.field({ crit: '0' }));
  assert.strictEqual(JSON.stringify(P.sent().map(m => m.action + ' ' + m.arg.sel)), JSON.stringify(['dictate [data-f="goal"]', 'dictate [data-crit="0"]']));
});

// ---------- estensione ----------
async function until(fn, ms = 5000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 10)); } }

test('V201-5 una dettatura nei campi ancora accesa si annulla quando si passa al terminale della task', async () => {
  const vdir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ms-voce201-')));
  process.env.MAAT_STUDIO_VOICE_DIR = vdir;
  process.env.MAAT_STUDIO_MIC_READY_MS = '3000';
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-v201-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const f = fakeVscode(repo, []);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const states = () => f.posted.filter(m => m.type === 'micState');
  const micTerm = () => f.terminals.filter(t => t.creationOptions.name === 'Maat · Microfono di Claude').pop();
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'change', start: 'go' } });
    const t = last(f).projects[0].tasks.find(x => x.title === 'Coupon');
    const term = f.terminals.find(x => x.creationOptions.name === 'Maat · Coupon');
    assert.ok(term, 'sessione della task avviata');
    let shown = null;
    term.show = p => { shown = p; };

    // dettatura nel campo dell'obiettivo con il microfono di Claude, in ascolto
    const p1 = f.send({ type: 'action', action: 'dictate', project: '', arg: { sel: '[data-f="goal"]', label: 'Obiettivo', text: '', project: repo } });
    await until(() => micTerm());
    const mt = micTerm();
    const h = JSON.parse(fs.readFileSync(mt.creationOptions.shellArgs[1], 'utf8')).hooks.SessionStart[0].hooks[0];
    execFileSync('sh', ['-c', h.command], { input: JSON.stringify({ hook_event_name: 'SessionStart' }), env: { ...process.env, ...mt.creationOptions.env }, encoding: 'utf8', timeout: 30000 });
    await p1;
    assert.strictEqual(states().pop().state, 'listening');

    // il 🎙 di «Scrivi a Claude» (o «Parla»): Esc alla sessione nascosta, campo libero, terminale della task in vista
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: t.id } });
    assert.strictEqual(mt.sent[mt.sent.length - 1], '\x1b', 'la dettatura nel campo si ferma');
    assert.strictEqual(states().pop().state, null, 'il campo non resta in ascolto');
    assert.strictEqual(shown, false, 'il terminale della task prende il cursore');
    assert.ok(f.posted.some(m => m.type === 'toast' && /tieni premuto Spazio/.test(m.text)), 'dice come parlare');

    // una dettatura che sta già trascrivendo non si annulla: il testo arriva comunque nel suo campo
    await f.send({ type: 'action', action: 'dictate', project: '', arg: { sel: '[data-crit="0"]', label: 'Criterio', text: '', project: repo } });
    assert.strictEqual(states().pop().state, 'listening', 'sessione già pronta: subito in ascolto');
    await f.send({ type: 'action', action: 'dictate', project: '', arg: { sel: '[data-crit="0"]', label: 'Criterio', text: '', project: repo } });
    assert.strictEqual(states().pop().state, 'working', 'secondo clic: trascrive');
    const n = mt.sent.length;
    await f.send({ type: 'action', action: 'voice', project: repo, arg: { kind: 'task', id: t.id } });
    assert.ok(!mt.sent.slice(n).includes('\x1b'), 'nessun Esc a una dettatura che trascrive');
    const hs = JSON.parse(fs.readFileSync(mt.creationOptions.shellArgs[1], 'utf8')).hooks.UserPromptSubmit[0].hooks[0];
    execFileSync('sh', ['-c', hs.command], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'vale una volta sola' }), env: { ...process.env, ...mt.creationOptions.env }, encoding: 'utf8', timeout: 30000 });
    await until(() => f.posted.some(m => m.type === 'dictated' && m.sel === '[data-crit="0"]' && m.text === 'vale una volta sola'));
    assert.ok(!f.shown.some(s => String(s).startsWith('ERRORE')), f.shown.join('\n'));
  } finally { for (const s of subs) try { s.dispose(); } catch {} Module._load = orig; delete process.env.MAAT_STUDIO_VOICE_DIR; delete process.env.MAAT_STUDIO_MIC_READY_MS; }
});
