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
