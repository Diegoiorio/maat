'use strict';
require('./lang-it');
// Task ferma per un motivo che si sa dire (lib/model.js liveExtras): il messaggio non è partito, oppure Claude ha finito
// il turno scrivendo nel terminale. Il pannello mostra il motivo e il pulsante per uscirne invece del caricamento.
const test = require('node:test');
const assert = require('node:assert');
const M = require('../lib/model');

const base = (o = {}) => ({ st: 'run', alive: true, todo: [], status: {}, live: null, activity: null, ...o });

test('task: risposte partite ma Claude non ha scritto niente dopo → notSent; appena partite si aspetta', () => {
  const now = Date.now();
  const t = base({ status: { answered: now - 30000 }, live: { lastAt: now - 60000, feed: [], format: 'ok' } });
  M._liveExtras(t);
  assert.strictEqual(t.notSent, true);
  const t2 = base({ status: { answered: now - 5000 }, live: { lastAt: now - 60000, feed: [], format: 'ok' } });
  M._liveExtras(t2);
  assert.strictEqual(t2.notSent, false);
  const t3 = base({ status: { answered: now - 30000 }, live: { lastAt: now - 1000, feed: [], format: 'ok' } });
  M._liveExtras(t3);
  assert.strictEqual(t3.notSent, false, 'Claude ha scritto dopo: è partito');
});

test('task: turno finito con una domanda nel terminale → waitsYou con il testo; al lavoro → null', () => {
  const now = Date.now();
  const t = base({ live: { lastAt: now - 9000, endTurn: true, lastSay: 'Procedo con A o con B?', feed: [], format: 'ok' } });
  M._liveExtras(t);
  assert.strictEqual(t.waitsYou, 'Procedo con A o con B?');
  const t2 = base({ live: { lastAt: now - 9000, endTurn: false, feed: [], format: 'ok' } });
  M._liveExtras(t2);
  assert.strictEqual(t2.waitsYou, null);
  const t3 = base({ st: 'you', live: { lastAt: now - 9000, endTurn: true, feed: [], format: 'ok' } });
  M._liveExtras(t3);
  assert.ok(!t3.waitsYou, 'lo stato dice già «aspetto te»: ci pensano le domande');
});

test('task: comando lungo in corso → «in corso da N min» e nessun «ferma»; frase dello stato vecchia → l\'azione vera', () => {
  const now = Date.now();
  const t = base({ now: 'Aspetto la risposta', live: { lastAt: now - 7 * 60000, feed: [{ kind: 'cmd', verb: 'Esegue', text: 'npm test' }], format: 'ok', running: { at: now - 7 * 60000, verb: 'Esegue', text: 'npm test' } } });
  M._liveExtras(t);
  assert.match(t.now, /Esegue npm test — in corso da 7 min/);
  assert.strictEqual(t.idleMin, 0, 'un comando di 7 minuti non è una task ferma');
  // lo stato dice ancora «Aspetto la risposta…» (scritto 5 minuti fa), il trascritto lavora da 10 secondi
  const st = { now: 'Aspetto la risposta su come portare la modifica su DEV' };
  Object.defineProperty(st, 'mtime', { value: now - 5 * 60000 });
  const t2 = base({ now: st.now, status: st, live: { lastAt: now - 10000, feed: [{ kind: 'read', verb: 'Legge', text: 'answers.md' }], format: 'ok' } });
  M._liveExtras(t2);
  assert.strictEqual(t2.now, 'Legge answers.md');
});

test('richieste del terminale: domande a scelta e piano dal trascritto, permesso dall\'aggancio; risposte e ritorno', () => {
  const now = Date.now();
  const live = running => ({ lastAt: running.at, feed: [], format: 'ok', running });
  const q = { at: now - 5000, kind: 'wait', verb: 'Ti chiede', text: 'Quale?', tool: 'AskUserQuestion', questions: [{ question: 'Quale?', header: 'Scelta', multi: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] };
  let t = base({ live: live(q) });
  M._liveExtras(t);
  assert.strictEqual(t.ask.kind, 'question');
  assert.strictEqual(t.doing, 'wait');
  assert.match(t.now, /Ti fa una domanda/);
  t = base({ live: live(q), askDone: now - 3000 });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null, 'appena risposto dal pannello: sparisce');
  t = base({ live: live(q), askDone: now - 1000 - 15000 + 0 });
  t.live.running = { ...q, at: now - 40000 }; t.live.lastAt = now - 40000;
  M._liveExtras(t);
  assert.strictEqual(t.ask.retry, true, 'ancora lì dopo 15 s: torna con l\'avviso');
  t = base({ live: live({ at: now - 3000, kind: 'wait', verb: 'Propone il piano', text: '', tool: 'ExitPlanMode', plan: '1. fare' }) });
  M._liveExtras(t);
  assert.strictEqual(t.ask.kind, 'plan');
  const bash = { at: now - 8000, kind: 'run', verb: 'Esegue', text: 'Copia su DEV', tool: 'Bash', cmd: 'scp a b' };
  t = base({ live: live(bash) });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null, 'un comando che gira non è una richiesta');
  t = base({ live: live(bash), askHook: { at: now - 6000, type: 'permission_prompt', message: 'needs your permission' } });
  M._liveExtras(t);
  assert.strictEqual(t.ask.kind, 'perm');
  assert.strictEqual(t.ask.cmd, 'scp a b');
  t = base({ live: live(bash), askHook: { at: now - 60000, type: 'permission_prompt', message: 'x' } });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null, 'una richiesta di prima dello strumento in corso non conta');
  t = base({ live: live(bash), askHook: { at: now - 6000, type: 'idle_prompt', message: 'waiting for your input' } });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null, '«aspetta il tuo input» non è una richiesta di permesso');
  t = base({ live: live({ ...bash, at: now - 30000 }) });
  M._liveExtras(t);
  assert.strictEqual(t.askMaybe, true, 'comando aperto da un po\' senza segnale: il suggerimento del terminale');
});

test('permesso senza strumento aperto (Claude Code 2.1.35x): dall\'aggancio, senza «Sì»; mai se più vecchio dell\'attività', () => {
  const now = Date.now();
  // il trascritto tace da 243 minuti (esito di prima, poi la chiamata al modello); l'aggancio è più recente
  const live = { lastAt: now - 243 * 60000, feed: [], format: 'ok', modelTurn: true };
  let t = base({ live, askHook: { at: now - 243 * 60000 + 16000, type: 'permission_prompt', message: 'Claude needs your permission' } });
  M._liveExtras(t);
  assert.ok(t.ask, 'la richiesta c\'è');
  assert.strictEqual(t.ask.kind, 'perm');
  assert.strictEqual(t.ask.blind, true);
  assert.strictEqual(t.idleMin, 0, 'non è «ferma da 243 min»: aspetta te');
  assert.strictEqual(M.viewOf(t), 'wait');
  assert.match(t.now, /Aspetta il tuo permesso/);
  t = base({ live: { ...live, lastAt: now - 5000 }, askHook: { at: now - 60000, type: 'permission_prompt', message: 'x' } });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null, 'attività dopo l\'aggancio: la richiesta ha già avuto risposta');
  t = base({ live, askHook: { at: now - 60000, type: 'idle_prompt', message: 'waiting for your input' } });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null, '«aspetta il tuo input» non è un permesso');
  t = base({ live, engine: 'codex', askHook: { at: now - 60000, type: 'permission_prompt', message: 'x' } });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null, 'Codex: le sue richieste si leggono dalla chiamata');
  t = base({ live, askHook: { at: now - 60000, type: 'permission_prompt', message: 'x' }, askDone: now - 2000 });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null, 'appena risposto dal pannello: sparisce');
  t = base({ live, askHook: { at: now - 60000, type: 'permission_prompt', message: 'x' }, askDone: now - 30000 });
  M._liveExtras(t);
  assert.strictEqual(t.ask.retry, true, 'ancora lì dopo 15 s: torna con l\'avviso');
  t = base({ alive: false, live, askHook: { at: now - 60000, type: 'permission_prompt', message: 'x' } });
  M._liveExtras(t);
  assert.ok(!t.ask, 'sessione chiusa: nessuna richiesta');
});

test('risposta dal pannello a un permesso senza comando: «Sì» rifiutato, «No» ammesso', () => {
  const { fakeVscode } = require('./helpers');
  const Module = require('module');
  const f = fakeVscode(require('os').tmpdir(), []);
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  try {
    delete require.cache[require.resolve('../extension.js')];
    const { _askCheck } = require('../extension.js');
    const blind = { kind: 'perm', at: 5, blind: true }, known = { kind: 'perm', at: 5, cmd: 'ls' };
    assert.strictEqual(_askCheck(blind, 'yes', '5'), 'bad');
    assert.strictEqual(_askCheck(blind, 'no', '5'), '');
    assert.strictEqual(_askCheck(known, 'yes', '5'), '', 'con il comando mostrato il «Sì» resta');
  } finally { Module._load = orig; }
});

test('permesso senza comando: niente falsi riquadri (permesso dato subito, turno finito, notifiche d\'altro tipo); messaggio in coda non è «fermo»', () => {
  const now = Date.now();
  const live = { lastAt: now - 60000, feed: [], format: 'ok', modelTurn: true };
  // permesso dato subito nel terminale: l'esito del comando è scritto 0,5 s prima che l'aggancio (lento) finisca
  let t = base({ live: { ...live, lastAt: now - 59500 }, askHook: { at: now - 60000 + 0, type: 'permission_prompt', message: 'x' } });
  t.live.lastAt = now - 60000 + 500; t.askHook.at = now - 60000 + 100;
  M._liveExtras(t);
  assert.strictEqual(t.ask, null, 'attività dopo l\'aggancio, anche di poco: nessuna richiesta');
  t = base({ live: { ...live, endTurn: true }, askHook: { at: now - 30000, type: 'permission_prompt', message: 'x' } });
  M._liveExtras(t);
  assert.ok(!t.ask, 'turno finito: non sta chiedendo un permesso');
  t = base({ live, askHook: { at: now - 30000, type: '', message: 'Claude is waiting for your input' } });
  M._liveExtras(t);
  assert.ok(!t.ask, 'versione senza tipo: «aspetta il tuo input» non è un permesso');
  t = base({ live, askHook: { at: now - 30000, type: '', message: 'Claude needs your permission to use Bash' } });
  M._liveExtras(t);
  assert.ok(t.ask && t.ask.blind, 'versione senza tipo: dal testo');
  // risposte dal pannello messe in coda da Claude Code mentre era occupato: prese, non ferme
  t = base({ status: { answered: now - 30000 }, live: { lastAt: now - 60000, queuedAt: now - 29000, feed: [], format: 'ok' } });
  M._liveExtras(t);
  assert.strictEqual(t.notSent, false);
});

test('permesso con uno strumento già aperto: delega o sessione con «call-started» → senza «Sì»; formato vecchio → il comando', () => {
  const now = Date.now();
  const hook = { at: now - 6000, type: 'permission_prompt', message: 'Claude needs your permission to use Bash' };
  const grep = { at: now - 8000, kind: 'search', verb: 'Cerca', text: 'coupon', tool: 'Grep', cmd: '' };
  let t = base({ live: { lastAt: grep.at, feed: [], format: 'ok', running: grep, callStarted: true }, askHook: hook });
  M._liveExtras(t);
  assert.ok(t.ask && t.ask.blind, 'la richiesta è per un altro strumento, non scritto: niente «Sì» sulla ricerca');
  assert.strictEqual(t.ask.cmd, '');
  const agent = { at: now - 8000, kind: 'agent', verb: 'Delega', text: 'revisione', tool: 'Agent', cmd: '' };
  t = base({ live: { lastAt: agent.at, feed: [], format: 'ok', running: agent }, askHook: hook });
  M._liveExtras(t);
  assert.ok(t.ask && t.ask.blind, 'chiesto da un agente delegato: il comando non si vede');
  const bash = { at: now - 8000, kind: 'run', verb: 'Esegue', text: 'Copia', tool: 'Bash', cmd: 'scp a b' };
  t = base({ live: { lastAt: bash.at, feed: [], format: 'ok', running: bash }, askHook: hook });
  M._liveExtras(t);
  assert.ok(t.ask && !t.ask.blind && t.ask.cmd === 'scp a b', 'formato di prima: la chiamata aperta è quella che chiede');
});

test('formato nuovo con strumento aperto: un permesso dato subito non torna come richiesta mentre il comando gira', () => {
  const now = Date.now();
  // call-started del comando approvato 0,5 s dopo che l'aggancio (lento) ha scritto la richiesta
  const run = { at: now - 60000, kind: 'run', verb: 'Esegue', text: 'npm test', tool: 'Bash', cmd: 'npm test' };
  const t = base({ live: { lastAt: now - 59500, feed: [], format: 'ok', running: run, callStarted: true }, askHook: { at: now - 60000, type: 'permission_prompt', message: 'x' } });
  M._liveExtras(t);
  assert.strictEqual(t.ask, null);
});
