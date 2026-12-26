'use strict';
require('./lang-it');
// Permesso chiesto senza uno strumento aperto nel trascritto (0.18.9). Claude Code 2.1.35x scrive la chiamata solo dopo
// il tuo permesso: mentre lo chiede, il trascritto finisce con l'esito di prima e la riga «api-request»; poi, se un
// comando in background finisce, una riga «queue-operation». Prima il pannello non mostrava la richiesta e, passati sei
// minuti, diceva «nessuna attività da N min». Ora la mostra, senza «Sì» (il comando si vede solo nel terminale).
// Agganci veri (sh), terminale e Claude Code finti.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const pause = ms => new Promise(r => setTimeout(r, ms));

test('permesso senza strumento aperto nel trascritto: riquadro senza «Sì», «No» passa, sparisce dopo la risposta', { skip: process.platform === 'win32' && 'agganci sh' }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-askb-')));
  process.env.MAAT_STUDIO_CLAUDE_HOME = path.join(root, 'claude-home'); fs.mkdirSync(process.env.MAAT_STUDIO_CLAUDE_HOME);
  process.env.MAAT_STUDIO_NATIVE_DIR = path.join(root, 'agganci');
  const repo = path.join(root, 'negozio'); fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const f = fakeVscode(repo, []);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Pulizia' } });
    const o = f.terminals[0].creationOptions, term = f.terminals[0];
    const hooks = JSON.parse(fs.readFileSync(o.shellArgs[1], 'utf8')).hooks;
    const fire = (which, input) => execFileSync('sh', ['-c', hooks[which][0].hooks[0].command], { cwd: o.cwd, input: JSON.stringify(input), env: { ...process.env, ...o.env } });
    const task = () => last(f).projects[0].tasks.find(t => t.title === 'Pulizia');
    const tr = path.join(root, 'trascritto.jsonl');
    const line = j => fs.appendFileSync(tr, JSON.stringify(j) + '\n');
    const iso = (d = 0) => new Date(Date.now() + d).toISOString();
    fs.writeFileSync(tr, '');
    fire('SessionStart', { hook_event_name: 'SessionStart', session_id: 'sessione', transcript_path: tr });
    // il turno di prima: uno strumento e il suo esito, poi Claude chiama il modello (la riga «api-request»)
    line({ type: 'assistant', timestamp: iso(-60000), message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'a.txt' } }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'tool_use' } });
    line({ type: 'user', timestamp: iso(-50000), message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'a' }] } });
    line({ type: 'api-request', timestamp: iso(-49000), id: 'r1' });
    await refresh();
    assert.strictEqual(task().ask, null, 'nessuna richiesta finché non arriva l\'aggancio');
    // Claude chiede il permesso: la chiamata NON è nel trascritto, c'è solo l'aggancio Notification
    fire('Notification', { hook_event_name: 'Notification', message: 'Claude needs your permission', notification_type: 'permission_prompt' });
    await pause(30);
    // un comando in background finisce: Claude Code mette l'avviso in coda (non è attività di Claude)
    line({ type: 'queue-operation', operation: 'enqueue', timestamp: iso(), content: '<task-notification><task-id>b1</task-id></task-notification>' });
    await refresh();
    const a = task().ask;
    assert.ok(a, 'il pannello mostra la richiesta di permesso');
    assert.strictEqual(a.kind, 'perm');
    assert.strictEqual(a.blind, true, 'il comando non si conosce');
    assert.strictEqual(task().view, 'wait');
    assert.ok(!task().idleMin, 'niente «nessuna attività da N min»');
    // «Sì» dal pannello no: non si approva quello che il pannello non mostra
    const k0 = term.keys.length;
    await f.send({ type: 'action', action: 'askAnswer', project: repo, id: task().id, arg: 'yes@' + a.at });
    assert.strictEqual(term.keys.length, k0, 'nessun tasto');
    assert.ok(f.posted.some(m => m.type === 'toast' && /non corrisponde/.test(m.text)));
    // approvato nel terminale: Claude Code scrive «call-started» e poi la chiamata, con l'ora di quando era stata generata
    // (prima della richiesta). Il riquadro non torna: l'ultima attività è la più recente, non l'ultima riga.
    await pause(1500); // nella realtà si approva dopo secondi; entro 1 s le due ore valgono come la stessa
    line({ type: 'call-started', timestamp: iso(), toolUseId: 'tu2', name: 'Bash', input: { command: 'rm -rf build' } });
    line({ type: 'assistant', timestamp: iso(-48000), message: { id: 'm2', content: [{ type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: 'rm -rf build', description: 'Cancella' } }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'tool_use' } });
    await refresh();
    assert.strictEqual(task().ask, null, 'dopo il permesso il comando gira: nessuna richiesta');
    assert.strictEqual(task().view, 'run');
    // un secondo permesso, di nuovo senza la chiamata nel trascritto: «No» dal pannello passa (Esc)
    line({ type: 'user', timestamp: iso(), message: { content: [{ type: 'tool_result', tool_use_id: 'tu2', content: 'ok' }] } });
    line({ type: 'api-request', timestamp: iso(), id: 'r2' });
    await pause(30);
    fire('Notification', { hook_event_name: 'Notification', message: 'Claude needs your permission', notification_type: 'permission_prompt' });
    await refresh();
    const b = task().ask;
    assert.ok(b && b.blind && b.at > a.at, 'la richiesta nuova');
    const k1 = term.keys.length;
    await f.send({ type: 'action', action: 'askAnswer', project: repo, id: task().id, arg: 'no@' + b.at });
    assert.deepStrictEqual(term.keys.slice(k1), [['\x1b', false]], '«No»: Esc');
  } finally {
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    for (const x of f.terminals) try { x.dispose(); } catch { /* già chiuso */ }
  }
});
