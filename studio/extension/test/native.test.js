'use strict';
require('./lang-it');
// Claude Code nativo è la modalità predefinita delle task: parte senza Maat, e due agganci di Claude Code dicono al
// pannello quando tocca a te. Maat Assurance resta una scelta, per task o come predefinita.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const ROOT0 = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-natp-')));
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(ROOT0, 'projects'); // mai i trascritti veri
const { fakeVscode, taskArgs } = require('./helpers');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const last = f => f.posted.filter(m => m.type === 'model').pop().data;

test('predefinita nativa: parte senza Maat, con gli agganci; fine turno → tocca a te; «fatta» resiste alla fine turno; Maat Assurance a scelta', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-nat-')));
  const claudeHome = path.join(root, 'claude-home'); fs.mkdirSync(claudeHome); // niente Maat installato
  process.env.MAAT_STUDIO_CLAUDE_HOME = claudeHome;
  process.env.MAAT_STUDIO_NATIVE_DIR = path.join(root, 'agganci');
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
    assert.ok(last(f).projects[0].env.some(e => e.key === 'maat' && e.level === 'error'), 'Maat manca');
    assert.strictEqual(last(f).setup.taskMode, 'free', 'il pannello sa che la predefinita è nativa');

    // senza modalità indicata: nativa, nessuna domanda su Maat
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Coupon una volta sola' } });
    assert.ok(!f.shown.some(m => /Maat/.test(m) && /install/i.test(m)), 'nessun avviso su Maat:\n' + f.shown.join('\n'));
    assert.strictEqual(f.terminals.length, 1, 'parte subito');
    const o = f.terminals[0].creationOptions;
    assert.strictEqual(o.shellArgs[0], '--settings');
    assert.deepStrictEqual(taskArgs(o.shellArgs), ['Coupon una volta sola'], 'la richiesta così com\'è, senza /maat:change');
    assert.strictEqual(o.env.MAAT_STUDIO_WT, o.cwd);
    assert.match(o.name, /^Claude · /);
    const hooks = JSON.parse(fs.readFileSync(o.shellArgs[1], 'utf8')).hooks;
    assert.ok(hooks.Stop && hooks.UserPromptSubmit, 'agganci a fine turno e al messaggio');
    const task = () => last(f).projects[0].tasks.find(t => t.title === 'Coupon una volta sola');
    assert.strictEqual(task().mode, 'free');
    assert.strictEqual(task().st, 'run');

    // gli agganci come li eseguirebbe Claude Code: stdin con il JSON dell'evento, ambiente del terminale
    const fire = which => {
      const h = hooks[which][0].hooks[0];
      execFileSync('sh', ['-c', h.command], { cwd: o.cwd, input: '{"hook_event_name":"x"}', env: { ...process.env, ...o.env } });
    };
    fire('Stop');
    await refresh();
    assert.strictEqual(task().st, 'you', 'fine turno: tocca a te');
    assert.match(task().status.note, /Ha finito il turno/);
    fire('UserPromptSubmit');
    await refresh();
    assert.strictEqual(task().st, 'run', 'gli hai scritto: lavora');

    // #7: attività e trascritto dagli agganci, non dalle cartelle interne di Claude Code
    const fireWith = (which, input) => {
      const h = hooks[which][0].hooks[0];
      execFileSync('sh', ['-c', h.command], { cwd: o.cwd, input, env: { ...process.env, ...o.env } });
    };
    fireWith('PostToolUse', JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'echo "ciao"; rm x' } }));
    await refresh();
    assert.strictEqual(task().now, 'Sta usando Bash', 'senza trascritto basta l\'aggancio');
    assert.ok(Date.now() - task().lastAt < 60000, 'ultima attività dall\'aggancio');
    const tr = path.join(root, 'trascritti-altrove', 'sessione.jsonl');
    fs.mkdirSync(path.dirname(tr), { recursive: true });
    fs.writeFileSync(tr, JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'm1', content: [{ type: 'tool_use', name: 'Read', input: { file_path: path.join(o.cwd, 'a.txt') } }], usage: { input_tokens: 1, output_tokens: 1 } } }) + '\n');
    fireWith('SessionStart', JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'sessione', transcript_path: tr }));
    await refresh();
    assert.match(task().now, /^Legge a\.txt/, 'il trascritto indicato dall\'aggancio, anche fuori dalla cartella solita');

    // una richiesta nel terminale (permesso): l'aggancio Notification la segnala, il pannello la mostra e risponde lui
    assert.ok(hooks.Notification, 'aggancio alle richieste del terminale');
    fs.appendFileSync(tr, JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'm2', content: [{ type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: 'scp a.txt dev:/srv', description: 'Copia su DEV' } }], usage: { input_tokens: 1, output_tokens: 1 } } }) + '\n');
    await new Promise(r => setTimeout(r, 30));
    fireWith('Notification', JSON.stringify({ hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt' }));
    await refresh();
    assert.strictEqual(task().ask && task().ask.kind, 'perm', 'la richiesta di permesso nel pannello');
    assert.strictEqual(task().ask.cmd, 'scp a.txt dev:/srv', 'con il comando esatto');
    assert.match(task().now, /Aspetta il tuo permesso: Esegue Copia su DEV/);
    const term = f.terminals[0], before = term.keys.length;
    await f.send({ type: 'action', action: 'askAnswer', project: repo, id: task().id, arg: 'yes@' + (task().ask.at - 5000) });
    assert.strictEqual(term.keys.length, before, 'una richiesta diversa da quella vista: nessun tasto al buio');
    await f.send({ type: 'action', action: 'askAnswer', project: repo, id: task().id, arg: 'yes@' + task().ask.at });
    assert.deepStrictEqual(term.keys.slice(before), [['1', false]], '«Sì»: il tasto 1, senza Invio');
    await refresh();
    assert.strictEqual(task().ask, null, 'risposto: il riquadro sparisce');
    await f.send({ type: 'action', action: 'askAnswer', project: repo, id: task().id, arg: 'rm -rf /@1' });
    assert.strictEqual(term.keys.length, before + 1, 'altro che le forme note non arriva al terminale');
    fs.appendFileSync(tr, JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_result', tool_use_id: 'tu2', content: 'ok' }] } }) + '\n');
    fs.appendFileSync(tr, Array.from({ length: 30 }, (_, i) => 'formato nuovo ' + i).join('\n') + '\n'); // i trascritti crescono solo in coda
    await refresh();
    assert.strictEqual(task().now, 'Sta usando Bash', 'trascritto illeggibile: nessun errore, resta l\'aggancio');
    assert.strictEqual(sh(o.cwd, 'status', '--porcelain'), '', 'i file degli agganci restano fuori da git');

    await f.send({ type: 'action', action: 'markDone', project: repo, id: task().id });
    fire('Stop');
    await refresh();
    assert.strictEqual(task().st, 'done', 'la fine di un turno non cancella «fatta»');
    fire('UserPromptSubmit');
    await refresh();
    assert.strictEqual(task().st, 'run', 'un messaggio nuovo la riapre');

    // la stessa sessione nella chat di Claude Code (microfono, testo modificabile): prima si chiude il terminale
    const sid = o.shellArgs[o.shellArgs.indexOf('--session-id') + 1];
    assert.match(sid, /^[0-9a-f-]{36}$/, 'la sessione la sceglie Maat Studio all\'avvio');
    assert.strictEqual(task().sessionId, sid, 'vale più di quella dell\'aggancio');
    await f.send({ type: 'action', action: 'openChat', project: repo, id: task().id });
    assert.ok(!f.executed.some(e => e[0] === 'openExternal'), 'senza l\'estensione Claude Code non apre niente');
    f.vscode.extensions.getExtension = id => (id === 'anthropic.claude-code' ? {} : undefined);
    process.env.MAAT_STUDIO_CHAT_WAIT = '0';
    await f.send({ type: 'action', action: 'openChat', project: repo, id: task().id });
    assert.ok(!f.executed.some(e => e[0] === 'openExternal'), 'senza conferma non chiude il terminale');
    assert.strictEqual(f.terminals[0].exitStatus, undefined);
    answers.push('Apri nella chat');
    await f.send({ type: 'action', action: 'openChat', project: repo, id: task().id });
    assert.ok(f.terminals[0].exitStatus, 'terminale chiuso');
    assert.ok(f.executed.some(e => e[0] === 'openExternal' && e[1] === 'vscode://anthropic.claude-code/open?session=' + sid), JSON.stringify(f.executed));
    assert.strictEqual(sh(o.cwd, 'status', '--porcelain'), '', 'lo stato resta fuori da git');

    // Maat Assurance scelta per la task: chiede di Maat come prima
    answers.push('Mostrami come installarlo');
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Con Maat', mode: 'change' } });
    assert.strictEqual(f.terminals.length, 1, 'senza Maat non parte, se non lo chiedi');

    // predefinita cambiata in Configurazione
    await f.send({ type: 'action', action: 'setTaskMode', arg: { id: 'maat' } });
    assert.strictEqual(f.vscode._config.taskMode, 'maat');
    assert.strictEqual(last(f).setup.taskMode, 'change');
    answers.push('Avvia lo stesso');
    await f.send({ type: 'action', action: 'createTask', project: repo, arg: { request: 'Sconto' } });
    assert.strictEqual(f.terminals.length, 2);
    const ma = f.terminals[1].creationOptions.shellArgs;
    assert.deepStrictEqual(taskArgs(ma), ['/maat:change Sconto'], 'Maat');
    const mh = JSON.parse(fs.readFileSync(ma[1], 'utf8')).hooks;
    assert.ok(mh.SessionStart && mh.PostToolUse, 'anche con Maat: trascritto e attività dagli agganci');
    assert.ok(!mh.Stop, 'lo stato lo scrive Maat, non gli agganci');
    // la nota sulle domande spiegate: senza specifica non sta negli argomenti, la dà l'aggancio all'avvio (non alla ripresa)
    const mo = f.terminals[1].creationOptions;
    const startOut = src => execFileSync('sh', ['-c', mh.SessionStart[0].hooks[0].command], { cwd: mo.cwd, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's2', source: src }), env: { ...process.env, ...mo.env }, encoding: 'utf8' });
    assert.ok(startOut('startup').includes(require('../lib/questions').NOTE_HEAD), 'all\'avvio Claude riceve la nota sulle domande');
    assert.strictEqual(startOut('resume'), '', 'alla ripresa non si ripete');
    assert.strictEqual(sh(mo.cwd, 'status', '--porcelain'), '', 'la nota resta fuori da git');
    const natOut = execFileSync('sh', ['-c', hooks.SessionStart[0].hooks[0].command], { cwd: o.cwd, input: '{"hook_event_name":"SessionStart","source":"startup"}', env: { ...process.env, ...o.env }, encoding: 'utf8' });
    assert.strictEqual(natOut, '', 'nativa: senza Maat nessuna nota');
    assert.deepStrictEqual(mh.UserPromptSubmit[0].hooks.map(h => / prompt hook$/.test(h.command)), [true], 'al messaggio solo il punto di ripristino, non lo stato');
    assert.match(f.terminals[1].creationOptions.name, /^Maat · /);
  } finally {
    for (const s of subs) { try { s.dispose(); } catch { /* finto */ } }
    Module._load = orig;
    delete process.env.MAAT_STUDIO_NATIVE_DIR;
  }
});

// Gli agganci di Windows (PowerShell 5.1): Claude Code passa l'evento in UTF-8 su stdin. Letto con la codifica della
// console (850, 1252…) un «perché» o un percorso con «é» si guasta. Si provano davvero solo dove powershell.exe gira
// (Windows, o WSL con l'interoperabilità); altrove il test si salta.
test('agganci PowerShell: testi e percorsi Unicode arrivano intatti in prompt.json e session.json; la nota all\'avvio; senza nota nessun errore', t => {
  const realWin = process.platform === 'win32';
  const winPath = p => (realWin ? p : execFileSync('wslpath', ['-w', p], { encoding: 'utf8' }).trim());
  try { execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { stdio: 'ignore', timeout: 30000 }); winPath(os.tmpdir()); }
  catch { t.skip('powershell.exe non disponibile'); return; }
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-ps-')));
  const dir = path.join(root, 'agganci òè 東京'), wt = path.join(root, 'task con spazi è ü');
  fs.mkdirSync(path.join(wt, '.maat', 'studio'), { recursive: true });
  const desc = Object.getOwnPropertyDescriptor(process, 'platform');
  process.env.MAAT_STUDIO_NATIVE_DIR = dir;
  let nat;
  const f = fakeVscode(root, []);
  const orig = Module._load;
  try {
    Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
    delete require.cache[require.resolve('../extension.js')];
    const ext = require('../extension.js');
    Object.defineProperty(process, 'platform', { ...desc, value: 'win32' });
    nat = ext._hooks.nativeHooks({ native: true });
  } finally { Object.defineProperty(process, 'platform', desc); Module._load = orig; delete process.env.MAAT_STUDIO_NATIVE_DIR; }
  const ps1 = nat.notify[nat.notify.indexOf('-File') + 1];
  assert.ok(fs.existsSync(ps1));
  const run = (state, input) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', winPath(ps1), state, 'hook'],
    { input: Buffer.from(input, 'utf8'), env: { ...process.env, MAAT_STUDIO_WT: winPath(wt), WSLENV: [process.env.WSLENV, 'MAAT_STUDIO_WT'].filter(Boolean).join(':') }, timeout: 60000 });
  const prompt = { hook_event_name: 'UserPromptSubmit', prompt: 'perché il caffè costa 3 € — 東京' };
  run('prompt', JSON.stringify(prompt));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', 'prompt.json'), 'utf8')), prompt, 'il testo del turno intatto (etichetta del punto di ripristino)');
  const start = { hook_event_name: 'SessionStart', session_id: 's1', source: 'startup', transcript_path: path.join(root, 'José Ñ', 'trascritti', 's1.jsonl') };
  assert.strictEqual(String(run('session', JSON.stringify(start))), '', 'senza la nota: niente in uscita, nessun errore');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', 'session.json'), 'utf8')), start, 'il percorso del trascritto intatto');
  fs.writeFileSync(path.join(wt, '.maat', 'studio', 'questions-note.md'), 'Nota: le domande così ✓\n');
  assert.strictEqual(run('session', JSON.stringify(start)).toString('utf8'), 'Nota: le domande così ✓\n', 'all\'avvio la nota, byte per byte');
  assert.strictEqual(String(run('session', JSON.stringify({ ...start, source: 'resume' }))), '', 'alla ripresa no');
});

test('Codex: «Claude» diventa «Codex» nei testi, mai fra «…» (titoli e parole tue); «Claude Code» resta', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-swap-')));
  const f = fakeVscode(root, []);
  const orig = Module._load;
  let ext;
  try {
    Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
    delete require.cache[require.resolve('../extension.js')];
    ext = require('../extension.js');
  } finally { Module._load = orig; }
  const sw = ext._swapClaude;
  assert.strictEqual(sw('La sessione di «Integra le API di Claude» è chiusa: riprendila per avvisare Claude.'), 'La sessione di «Integra le API di Claude» è chiusa: riprendila per avvisare Codex.');
  assert.strictEqual(sw('Messaggio inviato a Claude'), 'Messaggio inviato a Codex');
  assert.strictEqual(sw('Apri Claude Code'), 'Apri Claude Code');
  // il pannello fa lo stesso
  const src = fs.readFileSync(path.join(__dirname, '..', 'media', 'panel', 'core.js'), 'utf8');
  assert.match(src, /split\(\/\(«\[\^»\]\*»\)\/\)/, 'anche byEngine lascia stare il testo fra «…»');
});
