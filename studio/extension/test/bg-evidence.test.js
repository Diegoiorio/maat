'use strict';
require('./lang-it');
// Comandi in background: si tolgono dalla lista «in corso» solo con una prova che sono finiti, e quando la prova manca
// il pannello lo dice («non verificabile») invece di inventare «tocca a te» o «sta lavorando».
// - stop (TaskStop, KillShell, KillBash): conta l'esito, non la richiesta; fallito → resta;
// - avviso di fine: conta lo stato scritto dentro (<status>); intermedio o sconosciuto → resta;
// - comandi vecchi senza avviso e conversazione ferma: stato non verificabile, né al lavoro né «tocca a te».
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-bge-')));
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(root, 'projects');
const SS = require('../lib/sessions');
const M = require('../lib/model');

let n = 0;
function session(lines) {
  const cwd = path.join(root, 'wt' + (++n));
  const dir = path.join(root, 'projects', SS.encodeCwd(cwd));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 's' + n + '.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  SS._reset();
  return SS.read(cwd);
}
const ago = s => new Date(Date.now() - s * 1000).toISOString();
const asst = (s, content, stop = 'tool_use') => ({ type: 'assistant', timestamp: ago(s), message: { id: 'm' + Math.random(), model: 'claude-opus-5-5', content, stop_reason: stop } });
const user = (s, content) => ({ type: 'user', timestamp: ago(s), message: { role: 'user', content } });
const task = live => ({ st: 'run', alive: true, todo: [], status: {}, live, activity: null });
// un comando lanciato in background s secondi fa, con il suo id del compito
const bgLine = (s, k, out = '/tmp/x') => [
  asst(s, [{ type: 'tool_use', id: 'tu' + k, name: 'Bash', input: { command: 'npx vitest run', description: 'Suite ' + k, run_in_background: true } }]),
  user(s - 1, [{ type: 'tool_result', tool_use_id: 'tu' + k, content: `Command running in background with ID: ${k}. Output is being written to: ${out}` }]),
];
const stopUse = (s, sid, tool, id) => asst(s, [{ type: 'tool_use', id: sid, name: tool, input: tool === 'KillShell' ? { shell_id: id } : tool === 'KillBash' ? { bash_id: id } : { task_id: id } }]);
const stopRes = (s, sid, content, isError) => user(s, [{ type: 'tool_result', tool_use_id: sid, content, ...(isError ? { is_error: true } : {}) }]);
const notice = (id, status, summary = 'Background command "Suite" finished') => `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>tu${id}</tool-use-id>\n${status === null ? '' : `<status>${status}</status>\n`}<summary>${summary}</summary>\n</task-notification>`;
const attach = (s, txt) => ({ type: 'attachment', timestamp: ago(s), attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: txt } });
const ids = L => L.bg.map(x => x.text).sort();

// ---------- MAAT-07: lo stop conta dal suo esito ----------

test('MAAT-07 stop fallito (is_error): il comando resta in corso, e a turno finito si aspetta lui, non te', () => {
  const L = session([...bgLine(300, 'k1'),
    stopUse(200, 'st1', 'TaskStop', 'k1'),
    stopRes(199, 'st1', 'Error: failed to stop task k1: permission denied', true),
    asst(190, [{ type: 'text', text: 'Non riesco a fermarlo, aspetto che finisca.' }], 'end_turn'),
  ]);
  assert.deepStrictEqual(ids(L), ['Suite k1'], 'lo stop è fallito: il processo non è provato finito');
  const t = task(L); M._liveExtras(t);
  assert.ok(t.bgWait, 'aspetta il comando');
  assert.strictEqual(t.waitsYou, null, 'nessun falso «tocca a te»');
});

test('MAAT-07 stop richiesto e senza esito ancora: nessuna conclusione anticipata', () => {
  const L = session([...bgLine(300, 'k2'), stopUse(10, 'st2', 'TaskStop', 'k2')]);
  assert.deepStrictEqual(ids(L), ['Suite k2'], 'la richiesta non basta');
});

test('MAAT-07 stop riuscito, in tutte le forme (TaskStop, KillShell, KillBash): tolto', () => {
  for (const tool of ['TaskStop', 'KillShell', 'KillBash']) {
    const L = session([...bgLine(300, 'k3'), ...bgLine(290, 'k4'),
      stopUse(200, 'st3', tool, 'k3'),
      stopRes(199, 'st3', '{"message":"Successfully stopped task: k3"}'),
    ]);
    assert.deepStrictEqual(ids(L), ['Suite k4'], `${tool}: tolto solo quello fermato`);
  }
  // ...e fallito, in tutte le forme: resta
  for (const tool of ['TaskStop', 'KillShell', 'KillBash']) {
    const L = session([...bgLine(300, 'k3'), stopUse(200, 'st3', tool, 'k3'), stopRes(199, 'st3', 'Error stopping shell', true)]);
    assert.deepStrictEqual(ids(L), ['Suite k3'], `${tool} fallito: resta`);
  }
});

test('MAAT-07 stop fallito perché il processo non gira più: è la prova che è finito', () => {
  const L = session([...bgLine(300, 'k5'), stopUse(200, 'st5', 'TaskStop', 'k5'), stopRes(199, 'st5', 'Task k5 is not running (status: completed)', true)]);
  assert.strictEqual(L.bg.length, 0);
});

test('MAAT-07 stop fallito e poi l\'avviso di fine: tolto; esiti doppi, tardivi o fuori ordine non lo rimettono', () => {
  let L = session([...bgLine(300, 'k6'),
    stopUse(200, 'st6', 'TaskStop', 'k6'),
    stopRes(199, 'st6', 'Error: timeout', true),
    attach(150, notice('k6', 'killed')),
  ]);
  assert.strictEqual(L.bg.length, 0, 'l\'avviso di fine è la prova');
  // l'avviso arriva prima dell'esito dello stop, che poi è un errore: resta tolto
  L = session([...bgLine(300, 'k7'),
    stopUse(200, 'st7', 'TaskStop', 'k7'),
    attach(199, notice('k7', 'killed')),
    stopRes(198, 'st7', 'Error: no such task', true),
    stopRes(197, 'st7', 'Error: no such task', true),
  ]);
  assert.strictEqual(L.bg.length, 0, 'un esito tardivo non lo rimette in corso');
  // esito riuscito ripetuto: nessun effetto sugli altri comandi
  L = session([...bgLine(300, 'k8'), ...bgLine(290, 'k9'),
    stopUse(200, 'st8', 'TaskStop', 'k8'),
    stopRes(199, 'st8', 'ok'), stopRes(198, 'st8', 'ok'),
  ]);
  assert.deepStrictEqual(ids(L), ['Suite k9']);
  // un esito di un altro strumento con lo stesso testo non ferma niente
  L = session([...bgLine(300, 'k10'), stopRes(199, 'qualcos-altro', 'Successfully stopped task: k10')]);
  assert.deepStrictEqual(ids(L), ['Suite k10']);
});

// ---------- MAAT-09: l'avviso conta per lo stato che dichiara ----------

test('MAAT-09 avviso con stato intermedio (running, started, pending, in_progress): il comando resta', () => {
  for (const status of ['running', 'started', 'pending', 'in_progress']) {
    let L = session([...bgLine(300, 'n1'), user(100, notice('n1', status, 'Background command "Suite" is ' + status))]);
    assert.deepStrictEqual(ids(L), ['Suite n1'], `messaggio, ${status}: resta`);
    L = session([...bgLine(300, 'n1'), attach(100, notice('n1', status, 'Background command "Suite" is ' + status))]);
    assert.deepStrictEqual(ids(L), ['Suite n1'], `allegato, ${status}: resta`);
  }
});

test('MAAT-09 avviso con stato sconosciuto: nessuna conclusione', () => {
  const L = session([...bgLine(300, 'n2'), attach(100, notice('n2', 'paused', 'Background command "Suite" paused'))]);
  assert.deepStrictEqual(ids(L), ['Suite n2']);
});

test('MAAT-09 stati conclusivi: tolto (completed, failed, killed, stopped, error, cancelled, …)', () => {
  for (const status of ['completed', 'failed', 'killed', 'stopped', 'error', 'cancelled', 'canceled', 'timeout', 'COMPLETED']) {
    const L = session([...bgLine(300, 'n3'), attach(100, notice('n3', status))]);
    assert.strictEqual(L.bg.length, 0, `${status}: tolto`);
  }
});

test('MAAT-09 prima «running» e poi «completed» per lo stesso comando: tolto, e la riga di fine nel diario c\'è', () => {
  const L = session([...bgLine(300, 'n4'),
    attach(200, notice('n4', 'running', 'Background command "Suite" running')),
    attach(100, notice('n4', 'completed', 'Background command "Suite" completed (exit code 0)')),
    user(99, notice('n4', 'completed', 'Background command "Suite" completed (exit code 0)')),
  ]);
  assert.strictEqual(L.bg.length, 0);
  assert.strictEqual(L.feed.filter(x => x.kind === 'note' && /completed/.test(x.text)).length, 1, 'la fine una volta sola, anche se arriva due volte');
});

test('MAAT-09 avvisi di processi diversi non si confondono', () => {
  const L = session([...bgLine(300, 'n5'), ...bgLine(290, 'n6'), ...bgLine(280, 'n7'),
    attach(200, notice('n5', 'completed')),
    attach(190, notice('n6', 'running')),
  ]);
  assert.deepStrictEqual(ids(L), ['Suite n6', 'Suite n7']);
});

test('MAAT-09 avvisi vecchi senza <status>: valgono solo se il testo dice che è finito', () => {
  let L = session([...bgLine(300, 'n8'), user(100, '<task-notification> <task-id>n8</task-id> <summary>Background command completed</summary></task-notification>')]);
  assert.strictEqual(L.bg.length, 0, 'senza stato ma «completed» nel riassunto: finito');
  L = session([...bgLine(300, 'n9'), user(100, '<bash-notification> <shell-id>n9</shell-id> <summary>Background command "x" exited with code 1</summary></bash-notification>')]);
  assert.strictEqual(L.bg.length, 0, 'forma vecchia, «exited with code»: finito');
  L = session([...bgLine(300, 'n10'), attach(100, notice('n10', null, 'Background command "Suite" has new output'))]);
  assert.deepStrictEqual(ids(L), ['Suite n10'], 'senza stato né parole di fine: nessuna conclusione');
});

// ---------- MAAT-08: l'età da sola non prova la fine ----------

test('MAAT-08 comando attivo da 30, 60, 120 min, conversazione ferma, nessun avviso: non verificabile, né «tocca a te» né «al lavoro»', () => {
  for (const min of [30, 60, 120]) {
    const L = session([...bgLine(min * 60, 'm' + min), asst(min * 60 - 5, [{ type: 'text', text: 'Aspetto la suite.' }], 'end_turn')]);
    const t = task(L); M._liveExtras(t);
    assert.strictEqual(t.waitsYou, null, `${min} min: nessun falso «tocca a te»`);
    assert.strictEqual(t.bgWait, null, `${min} min: non si dice che lavora`);
    assert.ok(Array.isArray(t.bgUnknown) && t.bgUnknown.length === 1, `${min} min: incertezza esplicita`);
    assert.strictEqual(M.viewOf(t), 'unsure');
    assert.notStrictEqual(t.doing, 'wait');
    assert.strictEqual(t.idleMin, 0, 'non «ferma da troppo»: il motivo si sa dire');
    assert.match(t.now, /non verificabile/);
  }
});

test('MAAT-08 comando lungo con l\'uscita scritta da poco: attivo verificato, si aspetta lui', () => {
  const out = path.join(root, 'out-live.txt');
  fs.writeFileSync(out, 'riga\n');
  const L = session([...bgLine(120 * 60, 'mo', out), asst(120 * 60 - 5, [{ type: 'text', text: 'Aspetto la suite.' }], 'end_turn')]);
  const t = task(L); M._liveExtras(t);
  assert.ok(t.bgWait, 'l\'uscita cresce: lavora');
  assert.strictEqual(t.bgUnknown, null);
  assert.strictEqual(M.viewOf(t), 'bg');
  // la forma vera dell'esito: dopo il percorso, sulla stessa riga, «. You will be notified…»
  const L2 = session([
    asst(120 * 60, [{ type: 'tool_use', id: 'tumo2', name: 'Bash', input: { command: 'npm test', description: 'Suite mo2', run_in_background: true } }]),
    user(120 * 60 - 1, [{ type: 'tool_result', tool_use_id: 'tumo2', content: `Command running in background with ID: mo2. Output is being written to: ${out}. You will be notified when it completes — do not poll that file.` }]),
    asst(120 * 60 - 5, [{ type: 'text', text: 'Aspetto la suite.' }], 'end_turn'),
  ]);
  assert.strictEqual(L2.bg[0].out, out, 'il percorso senza il testo che segue');
  const t3 = task(L2); M._liveExtras(t3);
  assert.ok(t3.bgWait);
  // uscita ferma da più di 20 minuti: nessuna prova, torna non verificabile
  const old = (Date.now() - 40 * 60 * 1000) / 1000;
  fs.utimesSync(out, old, old);
  const t2 = task(L); M._liveExtras(t2);
  assert.strictEqual(t2.bgWait, null);
  assert.ok(t2.bgUnknown);
});

test('MAAT-08 finito con l\'avviso: tolto, niente incertezza; tocca a te', () => {
  const L = session([...bgLine(3600, 'mf'), attach(3000, notice('mf', 'completed')), asst(2990, [{ type: 'text', text: 'Suite verde, ho finito.' }], 'end_turn')]);
  const t = task(L); M._liveExtras(t);
  assert.strictEqual(L.bg.length, 0);
  assert.strictEqual(t.bgUnknown, null);
  assert.strictEqual(t.doing, 'wait');
});

test('MAAT-08 domanda vera a fine turno o Claude Code che aspetta un tuo messaggio: arriva al pannello anche con comandi elencati', () => {
  let L = session([...bgLine(3600, 'mq'), asst(1800, [{ type: 'text', text: 'Vuoi che corregga il test in questo modo?' }], 'end_turn')]);
  let t = task(L); M._liveExtras(t);
  assert.match(String(t.waitsYou), /Vuoi che corregga/);
  assert.strictEqual(M.viewOf(t), 'wait');
  L = session([...bgLine(3600, 'mi'), asst(1800, [{ type: 'text', text: 'Fatto il riepilogo.' }], 'end_turn')]);
  t = { ...task(L), askHook: { type: 'idle_prompt', at: Date.now() - 1000, message: 'Claude is waiting for your input' } }; M._liveExtras(t);
  assert.strictEqual(M.viewOf(t), 'wait', 'idle_prompt: tocca a te (comportamento della 0.19.2)');
  // comando recente: aspetta lui (verificato dall'età giovane), nessuna incertezza
  L = session([...bgLine(300, 'mr'), asst(290, [{ type: 'text', text: 'Aspetto.' }], 'end_turn')]);
  t = task(L); M._liveExtras(t);
  assert.ok(t.bgWait); assert.strictEqual(t.bgUnknown, null);
});

test('MAAT-08 bozza e pannello: la stessa incertezza, con la sua etichetta', () => {
  const L = session([...bgLine(3600, 'md'), asst(3500, [{ type: 'text', text: 'Aspetto.' }], 'end_turn')]);
  const dir = path.join(root, 'draft-dir'); fs.mkdirSync(path.join(dir, '.maat', 'studio'), { recursive: true });
  const d = { id: 'd1', st: 'run', alive: true, engine: 'claude', status: {}, live: L };
  M._draftExtras(d, dir);
  assert.strictEqual(d.view, 'unsure');
  assert.ok(d.bgUnknown);
  // pannello: la riga della task e la scheda dicono «non verificabile», non «Claude sta lavorando»
  const vm = require('vm');
  const ROOT = path.join(__dirname, '..');
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const ctx = vm.createContext({ document: any(), addEventListener() {}, requestAnimationFrame: () => 0, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, console, innerWidth: 1280, innerHeight: 800 });
  ctx.window = vm.runInContext('globalThis', ctx);
  ctx.acquireVsCodeApi = () => ({ postMessage() {}, getState: () => null, setState() {} });
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("if (window.MaatI18n) window.MaatI18n.setLang('it')", ctx);
  ctx.__t = { st: 'run', view: 'unsure', bgUnknown: [{ text: 'Suite' }] };
  assert.strictEqual(vm.runInContext('ds(__t)', ctx), 'unsure');
  assert.match(vm.runInContext('L(STLABEL[ds(__t)])', ctx), /stato dei comandi in background non verificabile/i);
  // in inglese
  vm.runInContext("if (window.MaatI18n) window.MaatI18n.setLang('en')", ctx);
  assert.match(vm.runInContext('L(STLABEL[ds(__t)])', ctx), /background commands.*cannot be verified/i);
});
