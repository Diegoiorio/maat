'use strict';
require('./lang-it');
// Claude fermo senza la rotella (segnalato nell'uso vero e dal secondo controllo):
// - turno finito con la suite in background: aspetta il comando, non te (riparte da solo quando finisce);
// - «No» a un permesso o Esc: «[Request interrupted by user…]», aspetta istruzioni;
// - errore dell'API o limite d'uso: messaggio sintetico, nessuno Stop;
// - gli avvisi che Claude Code scrive come messaggi («<task-notification>…») sono righe leggibili, non «Tu: …».
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-hb-')));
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
const asst = (s, content, stop = 'tool_use', extra = {}) => ({ type: 'assistant', timestamp: ago(s), message: { id: 'm' + Math.random(), model: 'claude-opus-5-5', content, stop_reason: stop }, ...extra });
const user = (s, content) => ({ type: 'user', timestamp: ago(s), message: { role: 'user', content } });
const task = live => ({ st: 'run', alive: true, todo: [], status: {}, live, activity: null });

test('comando in background e turno finito: «aspetta un comando in background», non «tocca a te»; finito → via', () => {
  const lines = [
    asst(300, [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'bash run_tests.sh', description: 'Suite completa del backend', run_in_background: true } }]),
    user(299, [{ type: 'tool_result', tool_use_id: 'tu1', content: 'Command running in background with ID: b7x. Output is being written to: /tmp/x' }]),
    asst(290, [{ type: 'text', text: 'Aspetto la suite.' }], 'end_turn'),
  ];
  let L = session(lines);
  assert.strictEqual(L.bg.length, 1);
  assert.strictEqual(L.bg[0].text, 'Suite completa del backend');
  let t = task(L); M._liveExtras(t);
  assert.ok(t.bgWait, 'aspetta il comando');
  assert.strictEqual(t.waitsYou, null, 'non dice «aspetta una tua risposta»');
  assert.notStrictEqual(t.doing, 'wait');
  assert.match(t.now, /Aspetta un comando in background: Suite completa del backend \(da 5 min\)/);
  assert.strictEqual(t.idleMin, 0);
  L = session([...lines, user(10, '<task-notification> <task-id>b7x</task-id> <status>completed</status> <summary>Background command "Suite" completed (exit code 0)</summary></task-notification>')]);
  assert.strictEqual(L.bg.length, 0, 'l\'avviso di fine lo toglie');
  const note = L.feed.find(x => x.kind === 'note');
  assert.ok(note && /completed/.test(note.text), 'riga leggibile nel diario');
  assert.ok(!L.feed.some(x => x.kind === 'you' && /task-notification/.test(x.text)), 'non è un messaggio tuo');
});

test('«No» o Esc: interrotto, aspetta te (niente rotella); un errore API o il limite d\'uso: fermo con il testo', () => {
  let L = session([
    asst(60, [{ type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: 'rsync dev' } }]),
    user(50, [{ type: 'tool_result', tool_use_id: 'tu2', is_error: true, content: 'The user doesn\'t want to proceed' }, { type: 'text', text: '[Request interrupted by user for tool use]' }]),
  ]);
  assert.strictEqual(L.halt.kind, 'interrupted');
  let t = task(L); M._liveExtras(t);
  assert.strictEqual(t.halt.kind, 'interrupted');
  assert.strictEqual(t.doing, 'wait');
  assert.match(t.now, /Interrotto/);
  L = session([asst(40, [{ type: 'text', text: 'API Error: 529 Overloaded' }], 'stop_sequence', { isApiErrorMessage: true })]);
  t = task(L); M._liveExtras(t);
  assert.strictEqual(t.halt.kind, 'error');
  assert.match(t.now, /529 Overloaded/);
  L = session([asst(40, [{ type: 'text', text: 'Claude usage limit reached · resets 5pm' }], 'stop_sequence', { isApiErrorMessage: true })]);
  t = task(L); M._liveExtras(t);
  assert.strictEqual(t.halt.kind, 'limit');
  // dopo l'interruzione gli hai scritto e lavora: niente più «fermo»
  L = session([user(50, '[Request interrupted by user]'), user(20, 'usa scp invece'), asst(10, [{ type: 'tool_use', id: 'tu3', name: 'Read', input: { file_path: 'a' } }])]);
  assert.strictEqual(L.halt, null);
});

test('Notification «idle_prompt» senza altri motivi: «aspetta un tuo messaggio»; con il turno finito ci pensa waitsYou', () => {
  const now = Date.now();
  const t = task({ lastAt: now - 90000, feed: [], format: 'ok' });
  t.askHook = { at: now - 30000, type: 'idle_prompt', message: 'Claude is waiting for your input' };
  M._liveExtras(t);
  assert.strictEqual(t.halt.kind, 'idle');
  assert.strictEqual(t.idleMin, 0);
});

test('pannello: riquadro «fermo» con Riprova (errore) o Scrivi (interrotto), e il terminale', () => {
  const { execFileSync } = require('child_process');
  const vm = require('vm');
  const ROOT = path.join(__dirname, '..');
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const ctx = vm.createContext({ document: any(), addEventListener() {}, requestAnimationFrame: () => 0, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, console, innerWidth: 1280, innerHeight: 800 });
  ctx.window = vm.runInContext('globalThis', ctx);
  ctx.acquireVsCodeApi = () => ({ postMessage() {}, getState: () => null, setState() {} });
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("if (window.MaatI18n) window.MaatI18n.setLang('it')", ctx);
  ctx.__t = { id: 'k1', halt: { kind: 'error', text: 'API Error: 529' } };
  let h = vm.runInContext('haltBox(__t)', ctx);
  assert.match(h, /si è fermato per un errore/); assert.match(h, /API Error: 529/);
  assert.match(h, /data-act="answer" data-id="k1" data-arg="Continua da dove ti eri fermato\."/);
  ctx.__t.halt = { kind: 'interrupted', text: '' };
  h = vm.runInContext('haltBox(__t)', ctx);
  assert.match(h, /hai risposto «No» o premuto Esc/); assert.ok(!/Riprova/.test(h));
  assert.match(h, /data-act="taskReply"/); assert.match(h, /data-act="terminal"/);
  assert.ok(execFileSync || true);
});

// Uso vero: Claude chiude il turno con una domanda («Vuoi che corregga …?») mentre il trascritto conta ancora comandi in
// background partiti un'ora prima (finiti senza la loro notifica). La domanda deve arrivare al pannello («tocca a te»),
// non restare dietro «aspetta i comandi in background».
test('turno finito con una domanda, o idle_prompt con comandi vecchi: tocca a te, non «aspetta i comandi»', () => {
  const bgLine = s => [
    asst(s, [{ type: 'tool_use', id: 'tb' + s, name: 'Bash', input: { command: 'npx vitest run', description: 'Suite completa', run_in_background: true } }]),
    user(s - 1, [{ type: 'tool_result', tool_use_id: 'tb' + s, content: 'Command running in background with ID: q' + s + '. Output is being written to: /tmp/x' }]),
  ];
  // domanda a fine turno: anche con un comando recente, la domanda vince
  let L = session([...bgLine(120), asst(60, [{ type: 'text', text: 'Ci sono due modi.\n\nVuoi che corregga script/prod/check-coerenza.py in questo modo?' }], 'end_turn')]);
  let t = task(L); M._liveExtras(t);
  assert.strictEqual(t.bgWait, null, 'la domanda non resta dietro i comandi');
  assert.match(String(t.waitsYou), /Vuoi che corregga/);
  assert.strictEqual(t.doing, 'wait');
  // nessuna domanda, comandi di un'ora fa e Claude Code che dice «aspetta un tuo messaggio»: tocca a te
  L = session([...bgLine(3600), asst(1800, [{ type: 'text', text: 'Fatto il riepilogo.' }], 'end_turn')]);
  t = { ...task(L), askHook: { type: 'idle_prompt', at: Date.now() - 1000, message: 'Claude is waiting for your input' } }; M._liveExtras(t);
  assert.strictEqual(t.bgWait, null, 'comandi vecchi e idle_prompt: non aspetta più loro');
  assert.strictEqual(t.doing, 'wait');
  // domanda in fondo a un messaggio lungo (oltre i 400 caratteri tenuti come anteprima)
  L = session([...bgLine(120), asst(60, [{ type: 'text', text: 'Spiegazione. '.repeat(60) + '\n\nVuoi che proceda così?' }], 'end_turn')]);
  t = task(L); M._liveExtras(t);
  assert.strictEqual(t.bgWait, null, 'domanda lunga: arriva comunque');
  // comandi recenti senza domanda: aspetta ancora loro, anche con idle_prompt
  L = session([...bgLine(300), asst(290, [{ type: 'text', text: 'Aspetto la suite.' }], 'end_turn')]);
  t = { ...task(L), askHook: { type: 'idle_prompt', at: Date.now() - 1000, message: 'Claude is waiting for your input' } }; M._liveExtras(t);
  assert.ok(t.bgWait, 'comando recente: aspetta lui');
});

// Uso vero (26/12): Claude Code recenti scrivono l'avviso di fine di un comando in background come allegato
// («queued_command» con <task-notification>), non come messaggio dell'utente. Il pannello diceva «aspetta 5 comandi in
// background» per ore, a turno finito e con Claude che aspettava una scelta.
const attach = (s, id, tid) => ({ type: 'attachment', timestamp: ago(s), attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>${tid}</tool-use-id>\n<status>completed</status>\n<summary>Background command "Suite" completed (exit code 0)</summary>\n</task-notification>` } });
test('avviso di fine come allegato, TaskStop, avviso doppio: i comandi finiti non restano «in corso»; tocca a te', () => {
  const bgLine = (s, k) => [
    asst(s, [{ type: 'tool_use', id: 'tz' + k, name: 'Bash', input: { command: 'npx vitest run', description: 'Suite ' + k, run_in_background: true } }]),
    user(s - 1, [{ type: 'tool_result', tool_use_id: 'tz' + k, content: `Command running in background with ID: z${k}. Output is being written to: /tmp/x` }]),
  ];
  const base = [...bgLine(900, 1), ...bgLine(800, 2), ...bgLine(700, 3)];
  let L = session([...base, asst(600, [{ type: 'text', text: 'Aspetto.' }], 'end_turn')]);
  assert.strictEqual(L.bg.length, 3, 'tre in corso');
  L = session([...base,
    attach(650, 'z1', 'tz1'),
    asst(640, [{ type: 'tool_use', id: 'stop2', name: 'TaskStop', input: { task_id: 'z2' } }]),
    user(639, [{ type: 'tool_result', tool_use_id: 'stop2', content: '{"message":"Successfully stopped task: z2"}' }]),
    // il terzo: avviso come allegato e poi anche come messaggio (lo stesso)
    attach(630, 'z3', 'tz3'),
    user(629, '<task-notification> <task-id>z3</task-id> <status>completed</status> <summary>Background command "Suite" completed (exit code 0)</summary></task-notification>'),
    asst(600, [{ type: 'text', text: 'Due strade:\n- escludere il test\n- non lanciare i test backend' }], 'end_turn'),
  ]);
  assert.strictEqual(L.bg.length, 0, 'finiti (allegato), fermato (TaskStop), finito (avviso doppio)');
  assert.strictEqual(L.feed.filter(x => x.kind === 'note' && /completed/.test(x.text)).length, 2, 'una riga per avviso, anche se arriva due volte');
  const t = task(L); M._liveExtras(t);
  assert.strictEqual(t.bgWait, null, 'niente «aspetta i comandi»');
  assert.strictEqual(t.doing, 'wait', 'tocca a te');
});
// 0.19.4: l'età da sola non prova che il comando sia finito. Prima qui si diceva «tocca a te»; ora lo stato è «non
// verificabile» (bgUnknown), né al lavoro né una falsa attesa della tua risposta (test/bg-evidence.test.js).
test('comandi vecchi e conversazione ferma da altrettanto: non si aspettano più, stato non verificabile; recenti: aspetta ancora', () => {
  const bgLine = s => [
    asst(s, [{ type: 'tool_use', id: 'ty' + s, name: 'Bash', input: { command: 'npx vitest run', description: 'Suite', run_in_background: true } }]),
    user(s - 1, [{ type: 'tool_result', tool_use_id: 'ty' + s, content: `Command running in background with ID: y${s}. Output is being written to: /tmp/x` }]),
  ];
  let L = session([...bgLine(4 * 3600), asst(3 * 3600, [{ type: 'text', text: 'Fatto il riepilogo.' }], 'end_turn')]);
  let t = task(L); M._liveExtras(t);
  assert.strictEqual(t.bgWait, null, 'avviso di fine perso: dopo 20 minuti di silenzio non si aspetta più');
  assert.ok(t.bgUnknown, 'ma non è provato che sia finito: stato non verificabile');
  assert.strictEqual(t.waitsYou, null, 'nessun falso «tocca a te»');
  L = session([...bgLine(4 * 3600), asst(60, [{ type: 'text', text: 'Fatto il riepilogo.' }], 'end_turn')]);
  t = task(L); M._liveExtras(t);
  assert.ok(t.bgWait, 'comando vecchio ma conversazione viva da poco, senza idle_prompt: aspetta ancora');
});
