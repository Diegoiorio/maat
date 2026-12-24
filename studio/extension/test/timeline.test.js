'use strict';
require('./lang-it');
// Cronologia delle task (lib/timeline.js) da trascritti finti di Claude Code e di Codex, e la scheda dal pannello con il
// VS Code finto: punti di ripristino all'avvio, prima di un messaggio e dall'aggancio del prompt; Confronta, Torna a
// questo punto (rifiutato mentre l'agente lavora), apertura di un file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const ROOT0 = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-tlp-')));
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(ROOT0, 'projects'); // mai i trascritti veri
process.env.MAAT_STUDIO_CODEX_SESSIONS = path.join(ROOT0, 'codex'); // né le sessioni vere di Codex
const TL = require('../lib/timeline');
const CP = require('../lib/checkpoints');
const A = require('../lib/actions');
const SS = require('../lib/sessions');
const { fakeVscode } = require('./helpers');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const iso = s => new Date(Date.UTC(2026, 11, 20, 10, 0, s)).toISOString();
const jsonl = rows => rows.map(r => typeof r === 'string' ? r : JSON.stringify(r)).join('\n') + '\n';
const tmpFile = (name, text) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-tl-')); const f = path.join(d, name); fs.writeFileSync(f, text); return f; };

test('cronologia da un trascritto di Claude Code: turni, file letti e modificati, comandi, token, errori, durata', () => {
  const cwd = '/lavoro/negozio';
  const f = tmpFile('s.jsonl', jsonl([
    { type: 'user', timestamp: iso(0), message: { role: 'user', content: 'Aggiungi il coupon' } },
    { type: 'assistant', timestamp: iso(5), message: { id: 'm1', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }, content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/lavoro/negozio/src/a.js' } }] } },
    // stessa risposta su più righe: i token si contano una volta
    { type: 'assistant', timestamp: iso(8), message: { id: 'm1', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }, content: [{ type: 'tool_use', name: 'Edit', input: { file_path: '/lavoro/negozio/src/a.js' } }] } },
    { type: 'user', timestamp: iso(9), message: { role: 'user', content: [{ type: 'tool_result', is_error: true, content: 'no' }] } },
    { type: 'assistant', timestamp: iso(12), message: { id: 'm2', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test -- --watch=false', description: 'Esegue i test' } }, { type: 'tool_use', name: 'Grep', input: { pattern: 'x' } }] } },
    { type: 'assistant', timestamp: iso(14), isSidechain: true, message: { id: 'm3', usage: { input_tokens: 50, output_tokens: 50 }, content: [{ type: 'tool_use', name: 'Edit', input: { file_path: '/lavoro/negozio/agente.js' } }] } },
    { type: 'assistant', timestamp: iso(20), message: { id: 'm4', content: [{ type: 'text', text: 'Fatto: coupon aggiunto.' }] } },
    { type: 'user', timestamp: iso(30), isMeta: true, message: { role: 'user', content: 'Caveat: messaggio di sistema' } },
    { type: 'user', timestamp: iso(40), message: { role: 'user', content: '<command-name>/maat:review</command-name><command-args>il coupon</command-args>' } },
    { type: 'assistant', timestamp: iso(45), message: { id: 'm5', usage: { input_tokens: 7, output_tokens: 3 }, content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'src/b.js' } }] } },
    'riga rotta {',
  ]));
  const r = TL.fromFile(f, 'claude', cwd);
  assert.strictEqual(r.format, 'ok');
  assert.strictEqual(r.partial, false);
  assert.strictEqual(r.turns.length, 2);
  const [t1, t2] = r.turns;
  assert.strictEqual(t1.prompt, 'Aggiungi il coupon');
  assert.deepStrictEqual(t1.files, [{ file: 'src/a.js', kind: 'edit' }], 'letto e poi modificato: una volta, modificato; l\'agente delegato non conta');
  assert.deepStrictEqual(t1.cmds, [{ text: 'Esegue i test', cmd: 'npm test -- --watch=false' }]);
  assert.strictEqual(t1.other, 1, 'la ricerca');
  assert.strictEqual(t1.errors, 1);
  assert.strictEqual(t1.tokens, 135 + 2 + 100, 'token del turno, delegati compresi, ogni risposta una volta');
  assert.strictEqual(t1.say, 'Fatto: coupon aggiunto.');
  assert.strictEqual(t1.dur, 20000);
  assert.strictEqual(t2.prompt, '/maat:review il coupon', 'i comandi come li hai scritti');
  assert.deepStrictEqual(t2.files, [{ file: 'src/b.js', kind: 'edit' }]);
  assert.strictEqual(t2.tokens, 10);
});

test('cronologia da una sessione di Codex: turni, file del patch, comandi, token dal conteggio cumulativo', () => {
  const cwd = '/lavoro/negozio';
  const f = tmpFile('rollout-2026-12-20T10-00-00-0000.jsonl', jsonl([
    { type: 'session_meta', timestamp: iso(0), payload: { id: 'abc', cwd } },
    { type: 'turn_context', timestamp: iso(0), payload: { model: 'gpt-5-codex' } },
    { type: 'event_msg', timestamp: iso(1), payload: { type: 'user_message', message: 'Correggi il totale' } },
    { type: 'response_item', timestamp: iso(3), payload: { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', 'npm test'] }) } },
    { type: 'response_item', timestamp: iso(4), payload: { type: 'function_call_output', output: JSON.stringify({ metadata: { exit_code: 1 } }) } },
    { type: 'response_item', timestamp: iso(6), payload: { type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: src/totale.js\n@@\n-a\n+b\n*** Add File: test/totale.test.js\n+x\n*** End Patch' } },
    { type: 'event_msg', timestamp: iso(7), payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 200, output_tokens: 50 } } } },
    { type: 'response_item', timestamp: iso(9), payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Totale corretto.' }] } },
    { type: 'event_msg', timestamp: iso(30), payload: { type: 'user_message', message: 'Ora i test' } },
    { type: 'response_item', timestamp: iso(32), payload: { type: 'local_shell_call', action: { command: ['npm', 'run', 'lint'] } } },
    { type: 'event_msg', timestamp: iso(35), payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 300, output_tokens: 100 } } } },
  ]));
  const r = TL.fromFile(f, 'codex', cwd);
  assert.strictEqual(r.format, 'ok');
  assert.strictEqual(r.turns.length, 2);
  const [t1, t2] = r.turns;
  assert.strictEqual(t1.prompt, 'Correggi il totale');
  assert.deepStrictEqual(t1.cmds.map(c => c.cmd), ['npm test']);
  assert.deepStrictEqual(t1.files, [{ file: 'src/totale.js', kind: 'edit' }, { file: 'test/totale.test.js', kind: 'edit' }]);
  assert.strictEqual(t1.errors, 1);
  assert.strictEqual(t1.tokens, 250);
  assert.strictEqual(t1.say, 'Totale corretto.');
  assert.strictEqual(t1.dur, 8000);
  assert.strictEqual(t2.prompt, 'Ora i test');
  assert.deepStrictEqual(t2.cmds.map(c => c.cmd), ['npm run lint']);
  assert.strictEqual(t2.tokens, 150, 'la crescita del conteggio');
});

test('cronologia: formato ignoto, file assente o vuoto senza errori; trascritto lungo letto solo in coda, ultimi turni', () => {
  const odd = tmpFile('x.jsonl', jsonl([{ foo: 1 }, { bar: [2] }, 'non json']));
  for (const engine of ['claude', 'codex']) {
    const r = TL.fromFile(odd, engine, '/x');
    assert.strictEqual(r.format, 'unknown', engine);
    assert.deepStrictEqual(r.turns, []);
  }
  assert.deepStrictEqual(TL.fromFile(path.join(ROOT0, 'manca.jsonl'), 'claude', '/x').turns, []);
  assert.strictEqual(TL.fromFile(tmpFile('v.jsonl', ''), 'claude', '/x').format, 'empty');
  const rows = [];
  for (let i = 0; i < 60; i++) {
    rows.push({ type: 'user', timestamp: iso(i * 2), message: { role: 'user', content: `richiesta ${i} ${'x'.repeat(200)}` } });
    rows.push({ type: 'assistant', timestamp: iso(i * 2 + 1), message: { id: `m${i}`, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'tool_use', name: 'Read', input: { file_path: `f${i}.js` } }] } });
  }
  const big = tmpFile('big.jsonl', jsonl(rows));
  const all = TL.fromFile(big, 'claude', '/x');
  assert.strictEqual(all.turns.length, TL.MAX_TURNS, 'gli ultimi 40 turni');
  assert.match(all.turns[TL.MAX_TURNS - 1].prompt, /^richiesta 59 /);
  assert.ok(all.partial, 'non tutti i turni');
  const tail = TL.fromFile(big, 'claude', '/x', { maxBytes: 4000 });
  assert.ok(tail.partial && tail.turns.length > 0 && tail.turns.length < 20, 'letta solo la coda');
  assert.match(tail.turns[tail.turns.length - 1].prompt, /^richiesta 59 /);
});

const last = f => f.posted.filter(m => m.type === 'model').pop().data;
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await new Promise(r => setTimeout(r, 50)); } };

test('pannello: punti all\'avvio, prima di un messaggio e dall\'aggancio; Cronologia; Confronta; Torna a questo punto (non mentre lavora); apri file', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-tlx-')));
  process.env.MAAT_STUDIO_NATIVE_DIR = path.join(root, 'agganci');
  process.env.MAAT_STUDIO_CP_QUIET_MS = '0';
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const answers = [];
  const f = fakeVscode(repo, answers);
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
    await refresh();
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon', mode: 'free' } });
    const task = () => last(f).projects[0].tasks.find(t => t.title === 'Coupon');
    const t0 = task(), wt = t0.worktree;
    // all'avvio: un punto con il contenuto di partenza
    const start = await until(async () => (await CP.list(wt, t0.id))[0]);
    assert.ok(start, 'punto all\'avvio');
    assert.strictEqual(start.reason, 'start');

    // un messaggio dal pannello: il punto è salvato PRIMA che il testo arrivi al terminale
    fs.writeFileSync(path.join(wt, 'a.txt'), 'prima del messaggio\n');
    await f.send({ type: 'action', action: 'say', project: repo, id: t0.id, arg: { text: 'Ora lo sconto' } });
    assert.deepStrictEqual(f.terminals[0].sent.slice(-1), ['Ora lo sconto']);
    const said = (await CP.list(wt, t0.id))[0];
    assert.strictEqual(said.reason, 'say');
    assert.strictEqual(said.label, 'Ora lo sconto');
    assert.strictEqual(sh(wt, 'show', `${said.commit}:a.txt`), 'prima del messaggio');

    // un messaggio scritto nel terminale: l'aggancio UserPromptSubmit (lo script vero) scrive prompt.json → punto
    const hooks = JSON.parse(fs.readFileSync(f.terminals[0].creationOptions.shellArgs[1], 'utf8')).hooks;
    const promptHook = hooks.UserPromptSubmit[0].hooks.find(h => / prompt hook$/.test(h.command));
    fs.writeFileSync(path.join(wt, 'nuovo.js'), 'n\n');
    execFileSync('sh', ['-c', promptHook.command], { cwd: wt, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'Aggiungi i test' }), env: { ...process.env, ...f.terminals[0].creationOptions.env } });
    // il punto c'è già quando l'aggancio esce, cioè prima che Claude legga il messaggio: non al giro dopo del pannello
    const typed = (await CP.list(wt, t0.id))[0];
    assert.strictEqual(typed.reason, 'prompt', 'punto salvato dall\'aggancio stesso');
    assert.strictEqual(typed.label, 'Aggiungi i test');
    assert.strictEqual(sh(wt, 'show', `${typed.commit}:nuovo.js`), 'n');
    // l'agente comincia a cambiare i file: il giro del pannello non ne fa un altro con i file già cambiati
    fs.writeFileSync(path.join(wt, 'nuovo.js'), 'cambiato dall\'agente\n');
    await refresh();
    assert.strictEqual((await CP.list(wt, t0.id))[0].n, typed.n, 'nessun punto in più dal pannello');
    fs.writeFileSync(path.join(wt, 'nuovo.js'), 'n\n');
    await refresh();
    assert.strictEqual((await CP.list(wt, t0.id)).length, 3, 'lo stesso prompt non dà altri punti');
    assert.strictEqual(sh(wt, 'status', '--porcelain', '--', '.maat'), '', 'prompt.json resta fuori da git');

    // la Cronologia: turni dal trascritto della sessione della task, punti con i file diversi da adesso
    const sid = task().sessionId;
    const dir = path.join(process.env.MAAT_STUDIO_CLAUDE_PROJECTS, SS.encodeCwd(wt));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${sid}.jsonl`), jsonl([
      { type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: 'Coupon' } },
      { type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'm1', usage: { input_tokens: 3, output_tokens: 4 }, content: [{ type: 'tool_use', name: 'Edit', input: { file_path: path.join(wt, 'a.txt') } }] } },
    ]));
    SS._reset(); // l'elenco delle cartelle dei trascritti si tiene 10 secondi
    f.posted.length = 0;
    await f.send({ type: 'action', action: 'timeline', project: repo, id: t0.id });
    const msg = f.posted.find(m => m.type === 'timeline');
    assert.ok(msg, 'la risposta al pannello');
    assert.strictEqual(msg.id, t0.id);
    assert.deepStrictEqual(msg.data.tl.turns.map(x => [x.prompt, x.files, x.tokens]), [['Coupon', [{ file: 'a.txt', kind: 'edit' }], 7]]);
    assert.deepStrictEqual(msg.data.cps.map(c => c.reason), ['prompt', 'say', 'start']);
    assert.ok(msg.data.cps[0].current, 'l\'ultimo punto è uguale ad adesso');
    assert.deepStrictEqual(msg.data.cps[2].changes.map(c => c.file).sort(), ['a.txt', 'nuovo.js']);

    // Confronta: con un solo file diverso apre subito la vista confronto punto ↔ adesso
    await f.send({ type: 'action', action: 'cpCompare', project: repo, id: t0.id, arg: String(said.n) });
    const diff = f.executed.find(e => e[0] === 'vscode.diff');
    assert.ok(diff, JSON.stringify(f.executed));
    assert.strictEqual(diff[1].scheme, 'maat-base');
    assert.strictEqual(JSON.parse(diff[1].query).base, said.commit);
    assert.strictEqual(diff[2].fsPath, path.join(wt, 'nuovo.js'));

    // Torna a questo punto: rifiutato mentre l'agente lavora (terminale vivo, stato «al lavoro»)
    await refresh();
    assert.strictEqual(task().st, 'run');
    await f.send({ type: 'action', action: 'cpRestore', project: repo, id: t0.id, arg: String(start.n) }).catch(() => {});
    assert.ok(f.shown.some(m => /sta lavorando adesso/.test(m)), f.shown.join('\n'));
    assert.strictEqual(fs.readFileSync(path.join(wt, 'a.txt'), 'utf8'), 'prima del messaggio\n', 'niente cambiato');
    // fine turno: chiede conferma; senza conferma niente
    A.writeStatus(wt, { step: 'code', state: 'waiting', note: 'fine turno', native: true });
    await refresh();
    await f.send({ type: 'action', action: 'cpRestore', project: repo, id: t0.id, arg: String(start.n) });
    assert.ok(f.shown.some(m => /Riportare i file di «Coupon»/.test(m)));
    assert.ok(fs.existsSync(path.join(wt, 'nuovo.js')), 'senza conferma niente');
    answers.push('Torna a questo punto');
    f.posted.length = 0;
    await f.send({ type: 'action', action: 'cpRestore', project: repo, id: t0.id, arg: String(start.n) });
    assert.strictEqual(fs.readFileSync(path.join(wt, 'a.txt'), 'utf8'), 'a\n');
    assert.ok(!fs.existsSync(path.join(wt, 'nuovo.js')));
    assert.ok(f.posted.some(m => m.type === 'toast' && /File riportati al punto/.test(m.text)));
    const after = f.posted.filter(m => m.type === 'timeline').pop();
    assert.strictEqual(after.data.cps[0].reason, 'before-restore', 'il punto per annullare, in cima');
    assert.ok(task().events.some(e => e.type === 'restored'), 'nella storia della task');

    // apri un file dalla cronologia (solo dentro il worktree)
    await f.send({ type: 'action', action: 'tlOpen', project: repo, id: t0.id, arg: 'a.txt' });
    assert.strictEqual(f.vscode._active.document.fsPath, path.join(wt, 'a.txt'));
    f.vscode._active = null;
    await f.send({ type: 'action', action: 'tlOpen', project: repo, id: t0.id, arg: '../fuori.txt' });
    assert.strictEqual(f.vscode._active, null, 'fuori dal worktree: niente');
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    delete process.env.MAAT_STUDIO_NATIVE_DIR;
    delete process.env.MAAT_STUDIO_CP_QUIET_MS;
  }
});

test('pannello: la scheda Cronologia disegna turni, test, unioni e punti, con i filtri', () => {
  const vm = require('vm');
  const ROOT = path.join(__dirname, '..');
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  const scripts = [...src.matchAll(/<script ([^>]*)src="\$\{u\('([^']+)'\)\}"><\/script>/g)].map(m => m[2]);
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const listeners = {};
  const ctx = vm.createContext({ document: any(), addEventListener: (k, fn) => { (listeners[k] = listeners[k] || []).push(fn); }, requestAnimationFrame: () => 0, setTimeout, clearTimeout, console });
  ctx.window = vm.runInContext('globalThis', ctx);
  for (const s of scripts) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', s), 'utf8'), ctx, { filename: s });
  vm.runInContext("I18N.setLang('it')", ctx);
  const now = Date.now();
  const t = { id: 't1', title: 'Coupon', st: 'you', worktree: '/w', events: [{ type: 'tests', at: now - 1000, ok: true, text: 'Test verdi · 3 passati' }, { type: 'merged', at: now - 500, text: 'Unita in main' }, { type: 'answer', at: now, text: 'non in cronologia' }] };
  ctx.__t = t;
  vm.runInContext("data = { projects: [{ repo: '/r', tasks: [__t], drafts: [] }] }; selTask = 't1'; dtab = 'timeline';", ctx);
  const html = () => vm.runInContext("timelineTab(projOfTask('t1'), task('t1'))", ctx);
  assert.match(html(), /Leggo la cronologia/, 'prima della risposta');
  assert.ok((ctx.window.__sent || []).some(m => m.type === 'action' && m.action === 'timeline' && m.id === 't1'), 'la chiede all\'estensione');
  const data = { max: 30, tl: { engine: 'claude', partial: false, format: 'ok', turns: [{ at: now - 3000, dur: 42000, prompt: 'Aggiungi <b>coupon</b>', tokens: 12000, files: [{ file: 'src/a.js', kind: 'edit' }, { file: 'src/b.js', kind: 'read' }], cmds: [{ text: 'Esegue i test', cmd: 'npm test' }], other: 2, errors: 1, say: 'Fatto.' }] },
    cps: [{ n: 3, at: now - 4000, reason: 'say', label: 'Aggiungi coupon', current: false, changes: [{ status: 'M', file: 'src/a.js' }] }] };
  vm.runInContext("dtab = 'summary'", ctx); // la risposta ridisegna solo con la scheda aperta: qui si disegna a mano
  for (const fn of listeners.message || []) fn({ data: { type: 'timeline', id: 't1', data } });
  vm.runInContext("dtab = 'timeline'", ctx);
  const all = html();
  assert.match(all, /Aggiungi &lt;b&gt;coupon&lt;\/b&gt;/, 'richiesta, con il testo protetto');
  assert.match(all, /data-act="tlOpen" data-id="t1" data-arg="src\/a\.js"/, 'file cliccabile');
  assert.match(all, /Esegue i test/);
  assert.match(all, /42 s · 12 k token/);
  assert.match(all, /Test verdi · 3 passati/);
  assert.match(all, /Unita in main/);
  assert.doesNotMatch(all, /non in cronologia/);
  assert.match(all, /data-act="cpRestore" data-id="t1" data-arg="3"/);
  assert.match(all, /data-act="cpCompare" data-id="t1" data-arg="3"/);
  assert.match(all, /1 file diversi da adesso/);
  vm.runInContext("tlFilter = 'tests'", ctx);
  const tests = html();
  assert.match(tests, /Test verdi/);
  assert.doesNotMatch(tests, /Esegue i test|cpRestore/);
  vm.runInContext("tlFilter = 'files'", ctx);
  const files = html();
  assert.match(files, /src\/a\.js/);
  assert.doesNotMatch(files, /Esegue i test|Test verdi/);
  vm.runInContext("tlFilter = 'points'", ctx);
  assert.doesNotMatch(html(), /tlOpen/);
  assert.match(html(), /cpRestore/);
  // task unita: niente «Torna a questo punto»; trascritto illeggibile: lo dice, senza errori
  t.st = 'merged';
  data.tl = { engine: 'codex', partial: false, format: 'unknown', turns: [] };
  vm.runInContext("tlFilter = 'all'", ctx);
  const merged = html();
  assert.doesNotMatch(merged, /cpRestore|cpSave/);
  assert.match(merged, /formato del trascritto di Codex non si riconosce/);
});

// Regressione: il punto dell'avvio e della ripresa c'era solo «prima o poi» (salvato in parallelo all'apertura del
// terminale). Ora c'è già quando nasce il terminale dell'agente, con il contenuto di quel momento.
test('pannello: il punto dell\'avvio e della ripresa è salvato prima che si apra il terminale dell\'agente', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-tlo-')));
  process.env.MAAT_STUDIO_NATIVE_DIR = path.join(root, 'agganci');
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const f = fakeVscode(repo, []);
  // al momento esatto in cui si apre un terminale: i punti già scritti in git e, dell'ultimo, il contenuto di a.txt
  const seen = [];
  const create0 = f.vscode.window.createTerminal;
  f.vscode.window.createTerminal = o => {
    const refs = sh(repo, 'for-each-ref', '--sort=-committerdate', '--format=%(refname)', 'refs/maat-studio/checkpoints/').split('\n').filter(Boolean);
    const lastRef = refs.sort((x, y) => Number(y.split('/').pop()) - Number(x.split('/').pop()))[0];
    seen.push({ n: refs.length, a: lastRef ? sh(repo, 'show', `${lastRef}:a.txt`) : null });
    return create0(o);
  };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    await f.vscode._cmds['maatStudio.refresh']();
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Sconto', mode: 'free' } });
    const t0 = last(f).projects[0].tasks.find(t => t.title === 'Sconto');
    assert.strictEqual(f.terminals.length, 1);
    assert.deepStrictEqual(seen[0], { n: 1, a: 'a' }, 'all\'avvio: il punto c\'è già quando nasce il terminale');
    assert.strictEqual((await CP.list(t0.worktree, t0.id))[0].reason, 'start');
    // il terminale si chiude, i file cambiano, la task si riprende: il punto con il contenuto di adesso, prima
    f.terminals[0].dispose();
    fs.writeFileSync(path.join(t0.worktree, 'a.txt'), 'cambiato a mano\n');
    await f.send({ type: 'action', action: 'resume', project: repo, id: t0.id });
    assert.strictEqual(f.terminals.length, 2);
    assert.deepStrictEqual(seen[1], { n: 2, a: 'cambiato a mano' }, 'alla ripresa: il punto c\'è già quando nasce il terminale');
    assert.strictEqual((await CP.list(t0.worktree, t0.id))[0].reason, 'resume');
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    delete process.env.MAAT_STUDIO_NATIVE_DIR;
  }
});
