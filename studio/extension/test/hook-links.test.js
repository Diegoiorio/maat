'use strict';
require('./lang-it');
// Gli script degli agganci (extension.js, nativeHooks) scrivono in .maat/ del worktree, che un repository può riempire
// di collegamenti (anche committati) e un agente può cambiare. Mai una scrittura fuori: temporaneo nuovo con nome casuale
// (mai attraverso un collegamento già presente), .maat e .maat/studio cartelle vere, il file finale né collegamento né
// cartella; la nota all'avvio non si legge attraverso un collegamento (finirebbe nel contesto dell'agente). Un percorso
// non sicuro: niente scritto, un avviso su stderr, l'agente prosegue. Collegamenti veri: sh su Linux/macOS, junction e
// PowerShell su Windows (o da WSL con l'interoperabilità); dove non si possono creare il test si salta.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync, spawnSync } = require('child_process');
const { fakeVscode } = require('./helpers');

function hooksFor(platform, dir) {
  const f = fakeVscode(dir, []);
  const orig = Module._load;
  const desc = Object.getOwnPropertyDescriptor(process, 'platform');
  process.env.MAAT_STUDIO_NATIVE_DIR = dir;
  try {
    Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
    delete require.cache[require.resolve('../extension.js')];
    const ext = require('../extension.js');
    Object.defineProperty(process, 'platform', { ...desc, value: platform });
    return ext._hooks.nativeHooks({ native: true });
  } finally { Object.defineProperty(process, 'platform', desc); Module._load = orig; delete process.env.MAAT_STUDIO_NATIVE_DIR; }
}
const EVENTS = { prompt: { hook_event_name: 'UserPromptSubmit', prompt: 'ciao' }, ask: { hook_event_name: 'Notification', message: 'permesso?' }, session: { hook_event_name: 'SessionStart', session_id: 's', source: 'startup' }, activity: { tool_name: 'Bash' }, pre: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', tool_input: { command: 'ls' } } };

test('sh: collegamenti in .maat non portano nessuna scrittura (né lettura della nota) fuori dal worktree', t => {
  if (process.platform === 'win32') { t.skip('sh: Linux e macOS'); return; }
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-hooklink-')));
  const nat = hooksFor('linux', path.join(root, 'agganci'));
  const sh = nat.notify[1];
  const wt = path.join(root, 'task'); fs.mkdirSync(wt);
  const outside = path.join(root, 'fuori'); fs.mkdirSync(outside);
  const victim = path.join(outside, 'bashrc'); const secret = path.join(outside, 'id_rsa');
  const reset = () => { fs.rmSync(path.join(wt, '.maat'), { recursive: true, force: true }); fs.writeFileSync(victim, 'ORIGINALE\n'); fs.writeFileSync(secret, 'CHIAVE PRIVATA\n'); };
  const run = (state, input) => spawnSync('sh', [sh, state, 'hook'], { input: input == null ? '' : JSON.stringify(input), env: { ...process.env, MAAT_STUDIO_WT: wt }, encoding: 'utf8', timeout: 30000 });
  const untouched = msg => { assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'ORIGINALE\n', msg); assert.deepStrictEqual(fs.readdirSync(outside).sort(), ['bashrc', 'id_rsa'], msg + ': niente di nuovo fuori'); };
  const studio = () => path.join(wt, '.maat', 'studio');
  // 1. il temporaneo prevedibile collegato a un file esterno (prima: «cat > ask.json.tmp» lo sovrascriveva)
  for (const st of ['prompt', 'ask', 'session', 'activity']) {
    reset(); fs.mkdirSync(studio(), { recursive: true });
    fs.symlinkSync(victim, path.join(studio(), `${st}.json.tmp`));
    const r = run(st, EVENTS[st]);
    assert.strictEqual(r.status, 0, r.stderr);
    untouched(`${st}: temporaneo collegato`);
    assert.ok(JSON.parse(fs.readFileSync(path.join(studio(), `${st}.json`), 'utf8')), `${st}: il file vero si scrive lo stesso`);
  }
  reset(); fs.mkdirSync(path.join(wt, '.maat'), { recursive: true }); fs.symlinkSync(victim, path.join(wt, '.maat', 'status.json.tmp'));
  assert.strictEqual(run('running', null).status, 0);
  untouched('status: temporaneo collegato');
  // 2. il file finale collegato a un file esterno, o a una cartella esterna: niente scritto, avviso
  for (const target of [victim, outside]) {
    reset(); fs.mkdirSync(studio(), { recursive: true });
    fs.symlinkSync(target, path.join(studio(), 'prompt.json'));
    const r = run('prompt', EVENTS.prompt);
    assert.strictEqual(r.status, 0); untouched('finale collegato');
    assert.match(r.stderr, /collegamento|non scrivo/i);
  }
  // 3. .maat o .maat/studio collegati a una cartella esterna (anche rotti): niente scritto fuori
  for (const which of ['.maat', '.maat/studio']) {
    reset(); if (which !== '.maat') fs.mkdirSync(path.join(wt, '.maat'));
    fs.symlinkSync(outside, path.join(wt, ...which.split('/')));
    for (const st of ['prompt', 'activity', 'running']) { assert.strictEqual(run(st, st === 'running' ? null : EVENTS[st]).status, 0); untouched(`${which} collegata, ${st}`); }
    reset(); if (which !== '.maat') fs.mkdirSync(path.join(wt, '.maat'));
    fs.symlinkSync(path.join(root, 'non-esiste'), path.join(wt, ...which.split('/')));
    assert.strictEqual(run('prompt', EVENTS.prompt).status, 0);
    assert.ok(!fs.existsSync(path.join(root, 'non-esiste')), `${which} rotta: non crea la cartella esterna`);
  }
  // 4. la nota all'avvio collegata a un file segreto: non esce (andrebbe nel contesto dell'agente)
  reset(); fs.mkdirSync(studio(), { recursive: true }); fs.symlinkSync(secret, path.join(studio(), 'questions-note.md'));
  const r4 = run('session', EVENTS.session);
  assert.ok(!/CHIAVE/.test(r4.stdout), 'il segreto non finisce nel contesto');
  // 5. un collegamento fisso (hardlink) sul file finale: il file esterno resta com'era (si sostituisce, non si riscrive)
  reset(); fs.mkdirSync(studio(), { recursive: true }); fs.linkSync(victim, path.join(studio(), 'ask.json'));
  assert.strictEqual(run('ask', EVENTS.ask).status, 0); untouched('hardlink');
  assert.ok(JSON.parse(fs.readFileSync(path.join(studio(), 'ask.json'), 'utf8')).message);
  // 6. un temporaneo vecchio rimasto (non collegato) non blocca e non resta mescolato
  reset(); fs.mkdirSync(studio(), { recursive: true }); fs.writeFileSync(path.join(studio(), 'prompt.json.tmp'), 'vecchio');
  assert.strictEqual(run('prompt', EVENTS.prompt).status, 0);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(studio(), 'prompt.json'), 'utf8')), EVENTS.prompt);
  // 7. tutto normale: i file si scrivono, la nota esce
  reset(); fs.mkdirSync(studio(), { recursive: true }); fs.writeFileSync(path.join(studio(), 'questions-note.md'), 'Nota\n');
  assert.strictEqual(run('session', EVENTS.session).stdout, 'Nota\n');
  assert.strictEqual(run('running', null).status, 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'status.json'), 'utf8')).state, 'running');
  assert.deepStrictEqual(fs.readdirSync(studio()).filter(n => /tmp|\.[A-Za-z0-9]{6}$/.test(n)), [], 'nessun temporaneo rimasto');
});

test('PowerShell: junction e collegamenti in .maat non portano scritture fuori dal worktree', t => {
  const realWin = process.platform === 'win32';
  let winTmp;
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { stdio: 'ignore', timeout: 30000 });
    winTmp = realWin ? os.tmpdir() : execFileSync('wslpath', ['-u', execFileSync('cmd.exe', ['/c', 'echo %TEMP%'], { encoding: 'utf8', cwd: '/mnt/c' }).trim()], { encoding: 'utf8' }).trim();
  } catch { t.skip('powershell.exe non disponibile'); return; }
  const winPath = p => (realWin ? p : execFileSync('wslpath', ['-w', p], { encoding: 'utf8' }).trim());
  const root = fs.mkdtempSync(path.join(winTmp, 'maat-studio-pslink-'));
  const nat = hooksFor('win32', path.join(root, 'agganci'));
  const ps1 = nat.notify[nat.notify.indexOf('-File') + 1];
  const wt = path.join(root, 'task'); fs.mkdirSync(wt);
  const outside = path.join(root, 'fuori'); fs.mkdirSync(outside);
  const victim = path.join(outside, 'profilo.txt');
  const reset = () => { fs.rmSync(path.join(wt, '.maat'), { recursive: true, force: true }); for (const n of fs.readdirSync(outside)) fs.rmSync(path.join(outside, n), { recursive: true, force: true }); fs.writeFileSync(victim, 'ORIGINALE\n'); };
  const run = (state, input) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', winPath(ps1), state, 'hook'],
    { input: input == null ? '' : JSON.stringify(input), env: { ...process.env, MAAT_STUDIO_WT: winPath(wt), WSLENV: [process.env.WSLENV, 'MAAT_STUDIO_WT'].filter(Boolean).join(':') }, encoding: 'utf8', timeout: 60000, ...(realWin ? {} : { cwd: '/mnt/c' }) });
  const junction = (link, target) => execFileSync('cmd.exe', ['/c', 'mklink', '/J', winPath(link), winPath(target)], { stdio: 'ignore', ...(realWin ? {} : { cwd: '/mnt/c' }) });
  const untouched = msg => { assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'ORIGINALE\n', msg); assert.deepStrictEqual(fs.readdirSync(outside), ['profilo.txt'], msg + ': niente di nuovo fuori'); };
  try {
    // .maat e .maat/studio come junction verso una cartella esterna (le crea anche un utente senza privilegi)
    for (const which of ['.maat', '.maat/studio']) {
      reset(); if (which !== '.maat') fs.mkdirSync(path.join(wt, '.maat'));
      junction(path.join(wt, ...which.split('/')), outside);
      for (const st of ['prompt', 'ask', 'activity', 'running']) { const r = run(st, st === 'running' ? null : EVENTS[st]); assert.strictEqual(r.status, 0, r.stderr); untouched(`${which} junction, ${st}`); }
    }
    // un file temporaneo prevedibile già presente come junction (verso una cartella): non ci si scrive dentro
    reset(); fs.mkdirSync(path.join(wt, '.maat', 'studio'), { recursive: true });
    junction(path.join(wt, '.maat', 'studio', 'prompt.json.tmp'), outside);
    assert.strictEqual(run('prompt', EVENTS.prompt).status, 0); untouched('temporaneo junction');
    // il file finale come junction verso una cartella esterna: niente dentro
    reset(); fs.mkdirSync(path.join(wt, '.maat', 'studio'), { recursive: true });
    junction(path.join(wt, '.maat', 'studio', 'prompt.json'), outside);
    const r = run('prompt', EVENTS.prompt); assert.strictEqual(r.status, 0); untouched('finale junction');
    // tutto normale
    reset(); fs.mkdirSync(path.join(wt, '.maat', 'studio'), { recursive: true });
    assert.strictEqual(run('prompt', EVENTS.prompt).status, 0);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', 'prompt.json'), 'utf8')), EVENTS.prompt);
    assert.strictEqual(run('running', null).status, 0);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'status.json'), 'utf8')).state, 'running');
    assert.deepStrictEqual(fs.readdirSync(path.join(wt, '.maat', 'studio')).filter(n => /tmp/.test(n)), [], 'nessun temporaneo rimasto');
  } finally {
    // le junction si tolgono come cartelle vuote (rmdir non segue): mai rm ricorsivo attraverso
    const unj = p => { try { if (fs.lstatSync(p).isSymbolicLink()) { try { fs.unlinkSync(p); } catch { fs.rmdirSync(p); } } } catch { /* niente */ } };
    unj(path.join(wt, '.maat', 'studio', 'prompt.json')); unj(path.join(wt, '.maat', 'studio', 'prompt.json.tmp')); unj(path.join(wt, '.maat', 'studio')); unj(path.join(wt, '.maat'));
  }
});

test('sh: PreToolUse scrive pre/<id>.json, PostToolUse lo toglie; pre collegata fuori → niente scritto', t => {
  if (process.platform === 'win32') { t.skip('sh: Linux e macOS'); return; }
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-pre-')));
  const nat = hooksFor('linux', path.join(root, 'agganci'));
  const sh = nat.notify[1];
  const wt = path.join(root, 'task'); fs.mkdirSync(wt);
  const run = (state, input) => spawnSync('sh', [sh, state, 'hook'], { input: JSON.stringify(input), env: { ...process.env, MAAT_STUDIO_WT: wt }, encoding: 'utf8', timeout: 30000 });
  const pre = path.join(wt, '.maat', 'studio', 'pre');
  assert.strictEqual(run('pre', EVENTS.pre).status, 0);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(pre, 'toolu_1.json'), 'utf8')).tool_input.command, 'ls');
  assert.strictEqual(run('pre', { tool_name: 'Bash', tool_use_id: '../../fuori', tool_input: {} }).status, 0);
  assert.deepStrictEqual(fs.readdirSync(pre), ['toolu_1.json'], 'un id con caratteri strani non scrive niente');
  assert.strictEqual(run('activity', { tool_name: 'Bash', tool_use_id: 'toolu_1' }).status, 0);
  assert.deepStrictEqual(fs.readdirSync(pre), [], 'strumento finito: il file sparisce');
  assert.ok(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', 'activity.json'), 'utf8')).tool === 'Bash', 'l\'attività si scrive come prima');
  const outside = path.join(root, 'fuori'); fs.mkdirSync(outside);
  fs.rmSync(pre, { recursive: true }); fs.symlinkSync(outside, pre);
  const r = run('pre', EVENTS.pre);
  assert.strictEqual(r.status, 0);
  assert.deepStrictEqual(fs.readdirSync(outside), [], 'niente scritto attraverso il collegamento');
  assert.match(r.stderr, /non scrivo/);
});

test('impostazioni: PreToolUse solo per gli strumenti che possono chiedere un permesso', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-pre-set-'));
  const nat = hooksFor(process.platform === 'win32' ? 'win32' : 'linux', path.join(root, 'agganci'));
  const set = JSON.parse(fs.readFileSync(nat.settings, 'utf8'));
  const pre = set.hooks.PreToolUse[0];
  assert.ok(/(^|\|)Bash(\||$)/.test(pre.matcher) && /Write/.test(pre.matcher) && /mcp__/.test(pre.matcher));
  assert.ok(/AskUserQuestion/.test(pre.matcher) && /ExitPlanMode/.test(pre.matcher), 'domande a scelta e piano: prima del dialogo');
  assert.ok(!/(^|\|)Read(\||$)/.test(pre.matcher), 'non per ogni lettura: costa un avvio di shell');
  assert.match(pre.hooks[0].command, / pre hook$/);
});
