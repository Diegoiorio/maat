'use strict';
require('./lang-it');
// Quando un messaggio mandato dal pannello è arrivato a Claude Code (0.18.10, STUDIO-01). La prova è un TUO messaggio
// preso da Claude Code dopo l'invio (sessions.js userAt), non un'attività qualunque: le notifiche automatiche (un
// comando o un agente in background finito) usano le stesse righe di coda dei messaggi messi in coda. Prima, con 0.18.9,
// una notifica arrivata dopo l'invio spegneva l'avviso «messaggio non partito». Righe come quelle viste in Claude Code
// 2.1.358 (queue-operation, attachment queued_command, call-started) e nel formato di prima (riga user di testo).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-dlv-')));
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(root, 'projects');
const SS = require('../lib/sessions');
const M = require('../lib/model');

const NOW = Date.now(), SENT = NOW - 60000; // le risposte partite dal pannello un minuto fa
const iso = ms => new Date(ms).toISOString();
let n = 0;
// un trascritto con le righe date; restituisce il riassunto letto dal lettore vero
function read(lines, raw = []) {
  const f = path.join(root, `s${++n}.jsonl`);
  fs.writeFileSync(f, [...lines.map(l => JSON.stringify(l)), ...raw].join('\n') + '\n');
  return SS.read(path.join(root, 'cwd'), { file: f });
}
const before = [
  { type: 'user', timestamp: iso(SENT - 120000), message: { content: 'Fai la pagina Clienti' }, version: '2.1.358' },
  { type: 'assistant', timestamp: iso(SENT - 110000), message: { id: 'm1', content: [{ type: 'text', text: 'Ho due domande.' }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' }, version: '2.1.358' },
];
const notif = at => ({ type: 'queue-operation', operation: 'enqueue', timestamp: iso(at), content: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>' });
const notifAtt = at => ({ type: 'attachment', timestamp: iso(at), attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: '<task-notification><task-id>b1</task-id></task-notification>' } });
const userLine = (at, text) => ({ type: 'user', timestamp: iso(at), message: { content: text }, version: '2.1.358' });
const queued = (at, text) => [
  { type: 'queue-operation', operation: 'enqueue', timestamp: iso(at), content: text },
  { type: 'attachment', timestamp: iso(at + 5), attachment: { type: 'queued_command', commandMode: 'prompt', prompt: [{ type: 'text', text }] } },
];
// lo stato della task che il pannello calcola dal riassunto (lib/model.js liveExtras)
function task(live, o = {}) {
  const t = { st: 'run', alive: true, todo: [], status: { answered: SENT }, live, activity: null, ...o };
  M._liveExtras(t);
  return t;
}

test('1. non ricevuto, niente dopo: «non partito» passato il tempo; appena mandato no', () => {
  assert.strictEqual(task(read(before)).notSent, true);
  assert.strictEqual(task(read(before), { status: { answered: NOW - 5000 } }).notSent, false, 'entro 20 s si aspetta');
});

test('2. ricevuto (riga di testo): nessun avviso', () => {
  assert.strictEqual(task(read([...before, userLine(SENT + 800, 'Risposte: A, poi B')])).notSent, false);
});

test('3. messo in coda (Claude occupato, 2.1.358): nessun falso avviso', () => {
  assert.strictEqual(task(read([...before, ...queued(SENT + 800, 'Risposte: A, poi B')])).notSent, false);
});

test('4-5. non ricevuto e poi una notifica automatica o la fine di un comando in background: non è una conferma', () => {
  // la notifica in coda e il suo allegato
  assert.strictEqual(task(read([...before, notif(SENT + 30000), notifAtt(SENT + 30005)])).notSent, true);
  // Claude lavora sulla notifica (legge l'esito, scrive): attività dopo l'invio, ma il tuo messaggio non c'è
  const work = [
    { type: 'user', timestamp: iso(SENT + 31000), message: { content: '<task-notification><task-id>b1</task-id></task-notification>' } },
    { type: 'call-started', timestamp: iso(SENT + 32000), toolUseId: 't9', name: 'Read', input: {} },
    { type: 'assistant', timestamp: iso(SENT + 31500), message: { id: 'm9', content: [{ type: 'tool_use', id: 't9', name: 'Read', input: { file_path: 'b1.output' } }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'tool_use' } },
    { type: 'user', timestamp: iso(SENT + 33000), message: { content: [{ type: 'tool_result', tool_use_id: 't9', content: 'ok' }] } },
  ];
  assert.strictEqual(task(read([...before, notif(SENT + 30000), notifAtt(SENT + 30005), ...work])).notSent, true);
  // il messaggio di un'altra sessione (agent-message) neppure
  assert.strictEqual(task(read([...before, { type: 'queue-operation', operation: 'enqueue', timestamp: iso(SENT + 30000), content: '<agent-message from="a1">fatto</agent-message>' }])).notSent, true);
});

test('6. più code: una notifica e poi il tuo messaggio → ricevuto; il tuo messaggio di prima dell\'invio non conta', () => {
  assert.strictEqual(task(read([...before, notif(SENT + 1000), ...queued(SENT + 2000, 'Risposte')])).notSent, false);
  assert.strictEqual(task(read([...before, ...queued(SENT - 5000, 'Un messaggio di prima'), notif(SENT + 1000)])).notSent, true);
});

test('8-9. permesso mentre arriva una notifica (2.1.358): la richiesta resta, senza «Sì»', () => {
  const L = read([...before, userLine(SENT + 800, 'Risposte'),
    { type: 'user', timestamp: iso(SENT + 5000), message: { content: [{ type: 'tool_result', tool_use_id: 't0', content: 'ok' }] }, version: '2.1.358' },
    { type: 'api-request', timestamp: iso(SENT + 5100), id: 'r' }, notif(SENT + 40000)]);
  const t = task(L, { askHook: { at: SENT + 20000, type: 'permission_prompt', message: 'Claude needs your permission' } });
  assert.ok(t.ask && t.ask.blind, 'la richiesta c\'è, senza comando');
  assert.strictEqual(t.notSent, false, 'le risposte sono arrivate');
});

test('10. trascritto del formato di prima (senza versione né code): si legge come prima', () => {
  const old = [
    { type: 'user', timestamp: iso(SENT - 9000), message: { content: 'Fai X' } },
    { type: 'assistant', timestamp: iso(SENT - 8000), message: { id: 'o1', content: [{ type: 'text', text: 'Domanda?' }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' } },
  ];
  assert.strictEqual(task(read(old)).notSent, true);
  assert.strictEqual(task(read([...old, { type: 'user', timestamp: iso(SENT + 500), message: { content: [{ type: 'text', text: 'Risposta' }] } }])).notSent, false);
  const L = read(old);
  assert.strictEqual(L.callStarted, false, 'formato di prima: il «Sì» con il comando resta possibile');
});

test('11. trascritto che non si capisce (formato nuovo ignoto): niente conferma inventata dal trascritto, vale l\'attività', () => {
  const bad = Array.from({ length: 30 }, (_, i) => (i % 2 ? '{"tipo":' : 'non json ' + i));
  const L = read(before, bad);
  assert.strictEqual(L.format, 'unknown');
  assert.strictEqual(task(L).notSent, true, 'nessuna attività dopo l\'invio');
  // un aggancio PostToolUse dopo l'invio: Claude lavora (non verificabile dal trascritto: nessun avviso falso)
  assert.strictEqual(task(L, { activity: { at: SENT + 5000, tool: 'Bash' } }).notSent, false);
});

test('12. ricevuto in ritardo: prima «non partito», poi a posto', () => {
  assert.strictEqual(task(read(before)).notSent, true);
  assert.strictEqual(task(read([...before, notif(SENT + 25000), userLine(SENT + 45000, 'Risposte')])).notSent, false);
});

test('Esc o «No» (interruzione) non è un messaggio; un comando /… che scrivi sì', () => {
  assert.strictEqual(task(read([...before, userLine(SENT + 900, '[Request interrupted by user]')])).notSent, true);
  assert.strictEqual(task(read([...before, userLine(SENT + 900, '<command-message>maat:change</command-message>')])).notSent, false);
});
