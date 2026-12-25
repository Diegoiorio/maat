'use strict';
require('./lang-it');
// Approvazioni dal pannello (0.18.4): i tasti partono solo per la richiesta che c'è ADESSO nel terminale ed è quella che
// vedevi. Prima il confronto si faceva sullo stato in memoria (qualche secondo prima): una richiesta nuova arrivata nel
// frattempo (un altro comando) riceveva il «Sì» dato alla vecchia. E una scelta fuori dalle opzioni, o una scelta
// multipla, arrivava al terminale. Agganci veri (sh), terminale e Claude Code finti.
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

test('approvazione dal pannello: mai a una richiesta diversa da quella vista, mai fuori dalle opzioni', { skip: process.platform === 'win32' && 'agganci sh' }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-askv-')));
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
    const use = (id, name, input) => fs.appendFileSync(tr, JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'm' + id, content: [{ type: 'tool_use', id, name, input }], usage: { input_tokens: 1, output_tokens: 1 } } }) + '\n');
    const result = id => fs.appendFileSync(tr, JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } }) + '\n');
    fs.writeFileSync(tr, '');
    fire('SessionStart', { hook_event_name: 'SessionStart', session_id: 'sessione', transcript_path: tr });
    // 1. permesso per un comando innocuo, visto nel pannello
    use('tu1', 'Bash', { command: 'ls', description: 'Elenca' });
    await new Promise(r => setTimeout(r, 30));
    fire('Notification', { hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt' });
    await refresh();
    assert.strictEqual(task().ask.cmd, 'ls');
    const seen = task().ask.at;
    // intanto (prima che il pannello si aggiorni) quella richiesta finisce e ne arriva un'altra, per un altro comando
    result('tu1');
    use('tu2', 'Bash', { command: 'rm -rf build', description: 'Cancella' });
    await new Promise(r => setTimeout(r, 30));
    fire('Notification', { hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt' });
    const before = term.keys.length;
    await f.send({ type: 'action', action: 'askAnswer', project: repo, id: task().id, arg: 'yes@' + seen });
    assert.strictEqual(term.keys.length, before, 'il «Sì» dato a «ls» non arriva alla richiesta di «rm -rf build»');
    assert.ok(f.posted.some(m => m.type === 'toast' && /è cambiata/.test(m.text)));
    assert.strictEqual(task().ask.cmd, 'rm -rf build', 'il pannello ora mostra la richiesta vera');
    // la richiesta nuova, vista: la risposta passa, con il tasto 1 (solo questa volta)
    await f.send({ type: 'action', action: 'askAnswer', project: repo, id: task().id, arg: 'no@' + task().ask.at });
    assert.deepStrictEqual(term.keys.slice(before), [['\x1b', false]], '«No»: Esc');
    // 2. domande a scelta: fuori dalle opzioni, «Sì», o una scelta multipla non arrivano al terminale
    result('tu2');
    use('tu3', 'AskUserQuestion', { questions: [{ question: 'Quale?', header: 'Scelta', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }] }] });
    await refresh();
    assert.strictEqual(task().ask.kind, 'question');
    const at3 = task().ask.at, k3 = term.keys.length;
    for (const bad of ['q:5', 'q:0,1', 'yes']) {
      await f.send({ type: 'action', action: 'askAnswer', project: repo, id: task().id, arg: `${bad}@${at3}` });
      assert.strictEqual(term.keys.length, k3, `${bad}: nessun tasto`);
    }
    assert.ok(f.posted.some(m => m.type === 'toast' && /non corrisponde/.test(m.text)));
    await f.send({ type: 'action', action: 'askAnswer', project: repo, id: task().id, arg: `q:1@${at3}` });
    assert.deepStrictEqual(term.keys.slice(k3), [['2', false]], 'la seconda opzione: il tasto 2');
    result('tu3');
    use('tu4', 'AskUserQuestion', { questions: [{ question: 'Quali?', header: 'Più', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }] }] });
    await refresh();
    const k4 = term.keys.length;
    await f.send({ type: 'action', action: 'askAnswer', project: repo, id: task().id, arg: `q:0@${task().ask.at}` });
    assert.strictEqual(term.keys.length, k4, 'scelta multipla: si fa nel terminale');
    // 3. il terminale chiuso nel frattempo: niente tasti
    result('tu4');
    use('tu5', 'Bash', { command: 'echo', description: 'Scrive' });
    await new Promise(r => setTimeout(r, 30));
    fire('Notification', { hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt' });
    await refresh();
    const at5 = task().ask.at, k5 = term.keys.length;
    term.dispose();
    await f.send({ type: 'action', action: 'askAnswer', project: repo, id: task().id, arg: `yes@${at5}` });
    assert.strictEqual(term.keys.length, k5);
  } finally {
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    for (const x of f.terminals) try { x.dispose(); } catch { /* già chiuso */ }
    delete process.env.MAAT_STUDIO_NATIVE_DIR;
  }
});

// Risposte a più domande (0.18.5): un tasto per domanda, una pausa, poi Invio. Prima la verifica si faceva solo prima
// del primo tasto: se intanto la richiesta cambiava, gli altri tasti e l'Invio finale andavano a quella nuova, e
// l'esito era «risposto». Ora prima di ogni tasto si rilegge tutto dal disco; se terminale, richiesta o sessione non
// sono più quelli, ci si ferma, lo si dice e la risposta non risulta data.
test('risposta a più domande: ogni tasto solo alla richiesta vista, fermata se cambia a metà', { skip: process.platform === 'win32' && 'agganci sh' }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-askm-')));
  process.env.MAAT_STUDIO_CLAUDE_HOME = path.join(root, 'claude-home'); fs.mkdirSync(process.env.MAAT_STUDIO_CLAUDE_HOME);
  process.env.MAAT_STUDIO_NATIVE_DIR = path.join(root, 'agganci');
  const oldEnter = process.env.MAAT_STUDIO_ENTER_MS; process.env.MAAT_STUDIO_ENTER_MS = '120';
  const repo = path.join(root, 'negozio'); fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const f = fakeVscode(repo, []);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const A = require('../lib/actions');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  try {
    await f.vscode._cmds['maatStudio.open']();
    await f.send({ type: 'ready' });
    const task = () => last(f).projects[0].tasks.find(t => t.title === 'Moduli');
    const toasts = () => f.posted.filter(m => m.type === 'toast').map(m => m.text);
    const tr = path.join(root, 'trascritto.jsonl');
    fs.writeFileSync(tr, '');
    let n = 0;
    const use = (name, input) => { const id = 'tu' + (++n); fs.appendFileSync(tr, JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'm' + id, content: [{ type: 'tool_use', id, name, input }], usage: { input_tokens: 1, output_tokens: 1 } } }) + '\n'); return id; };
    const result = id => fs.appendFileSync(tr, JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } }) + '\n');
    const two = { questions: [
      { question: 'Colore?', header: 'Colore', multiSelect: false, options: [{ label: 'Rosso' }, { label: 'Blu' }] },
      { question: 'Misura?', header: 'Misura', multiSelect: false, options: [{ label: 'S' }, { label: 'M' }, { label: 'L' }] },
    ] };
    // avvia (o riavvia) la task e la sua sessione; ritorna il terminale e il modo di far scattare gli agganci
    const start = async () => {
      if (!task()) await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Moduli' } });
      const term = f.terminals[f.terminals.length - 1], o = term.creationOptions;
      const hooks = JSON.parse(fs.readFileSync(o.shellArgs[1], 'utf8')).hooks;
      const fire = (which, input) => execFileSync('sh', ['-c', hooks[which][0].hooks[0].command], { cwd: o.cwd, input: JSON.stringify(input), env: { ...process.env, ...o.env } });
      fire('SessionStart', { hook_event_name: 'SessionStart', session_id: 'sessione', transcript_path: tr });
      return { term, fire };
    };
    const ask = async (term, arg, onFirst) => {
      const orig1 = term.sendText.bind(term); let first = true;
      term.sendText = (x, run) => { orig1(x, run); if (first) { first = false; if (onFirst) onFirst(); } };
      const k = term.keys.length;
      await f.send({ type: 'action', action: 'askAnswer', project: repo, id: task().id, arg });
      term.sendText = orig1;
      return term.keys.slice(k).map(x => x[0]);
    };
    let { term, fire } = await start();
    // 1. valida: due domande, una scelta per ciascuna e Invio; la richiesta non cambia fra un tasto e l'altro
    let q = use('AskUserQuestion', two); await refresh();
    assert.strictEqual(task().ask.kind, 'question');
    assert.deepStrictEqual(await ask(term, `q:1,2@${task().ask.at}`), ['2', '3', '\r']);
    assert.ok(!toasts().some(t => /mentre rispondevo/.test(t)));
    const doneAt = () => { try { return JSON.parse(fs.readFileSync(path.join(task().worktree, '.maat', 'studio', 'ask-done.json'), 'utf8')).at; } catch { return null; } };
    const done1 = doneAt();
    assert.ok(done1, 'la risposta completa è segnata come data');
    // 2. la richiesta cambia dopo il primo tasto (finita, e ne arriva un'altra): niente altri tasti, niente Invio
    result(q); q = use('AskUserQuestion', two); await refresh();
    let keys = await ask(term, `q:0,0@${task().ask.at}`, () => { result(q); q = use('Bash', { command: 'rm -rf dist', description: 'Cancella' }); fire('Notification', { hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt' }); });
    assert.deepStrictEqual(keys, ['1'], 'dopo il cambio nessun tasto arriva alla richiesta nuova');
    assert.ok(toasts().some(t => /cambiata mentre rispondevo: ho premuto 1 tasti su 3/.test(t)), toasts().join('\n'));
    assert.strictEqual(doneAt(), done1, 'una risposta interrotta non è segnata come data');
    // la risposta interrotta non risulta data: la richiesta nuova è nel pannello, senza «già risposto»
    await refresh();
    assert.strictEqual(task().ask.cmd, 'rm -rf dist'); assert.ok(!task().ask.retry);
    // una risposta semplice a quella nuova, vista: passa (un tasto, nessuna pausa)
    assert.deepStrictEqual(await ask(term, `no@${task().ask.at}`), ['\x1b']);
    // 3. richiesta sostituita da un'altra uguale (stesse domande, ora diversa): ci si ferma lo stesso
    result(q); q = use('AskUserQuestion', two); await refresh();
    keys = await ask(term, `q:1,1@${task().ask.at}`, () => { result(q); q = use('AskUserQuestion', two); });
    assert.deepStrictEqual(keys, ['2']);
    // 4. sessione sostituita a metà (la task riparte con un'altra sessione): ci si ferma
    await refresh();
    keys = await ask(term, `q:0,1@${task().ask.at}`, () => { A.setSession(repo, task().id, 'altra-sessione-1234'); });
    assert.deepStrictEqual(keys, ['1'], toasts().slice(-2).join('\n'));
    // 5. terminale chiuso a metà: ci si ferma e lo si dice
    await A.setSession(repo, task().id, 'altra-sessione-1234'); await refresh();
    keys = await ask(term, `q:0,0@${task().ask.at}`, () => term.dispose());
    assert.deepStrictEqual(keys, ['1']);
    assert.ok(toasts().some(t => /si è chiuso mentre rispondevo/.test(t)), toasts().join('\n'));
  } finally {
    if (oldEnter === undefined) delete process.env.MAAT_STUDIO_ENTER_MS; else process.env.MAAT_STUDIO_ENTER_MS = oldEnter;
    for (const x of subs) { try { x.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    for (const x of f.terminals) try { x.dispose(); } catch { /* già chiuso */ }
    delete process.env.MAAT_STUDIO_NATIVE_DIR;
  }
});
