'use strict';
require('./lang-it');
// «Mentre eri via»: l'ultimo fatto importante per ogni task o specifica, e se è ancora attuale.
const test = require('node:test');
const assert = require('node:assert');
const W = require('../media/away');

const S = (at, task, step, state, o) => ({ at, type: 'status', task, title: task.toUpperCase(), step, state, ...o });

test('mentre eri via: domande, fatte, test rossi, unite; le cose già risolte non compaiono', () => {
  const p = {
    repo: '/r', name: 'negozio',
    events: [
      S(5, 'vecchia', 'code', 'waiting'), // prima di since: ignorata
      S(20, 'a', 'plan', 'waiting'), // domanda ancora aperta
      S(21, 'b', 'plan', 'waiting'), S(25, 'b', 'code', 'running'), // domanda già risposta
      S(30, 'c', 'done', 'done'), { at: 31, type: 'tests', task: 'c', ok: true }, // fatta, poi test verdi: resta «fatta»
      S(30, 'd', 'done', 'done'), { at: 32, type: 'tests', task: 'd', ok: false }, // fatta, poi test rossi: «test rossi»
      { at: 33, type: 'tests', task: 'e', ok: true }, // solo test verdi
      { at: 34, type: 'merged', task: 'f', title: 'F' },
      { at: 35, type: 'status', draft: 'x', title: 'Bozza', step: 'done', state: 'done' },
      { at: 36, type: 'answer', task: 'a' }, // non è un fatto da riferire
      S(99, 'futura', 'plan', 'waiting'), // dopo now: ignorata
    ],
    tasks: [{ id: 'a', st: 'you' }, { id: 'b', st: 'run' }, { id: 'c', st: 'merged' }, { id: 'd', st: 'done' }, { id: 'e', st: 'run' }, { id: 'f', st: 'merged' }],
    drafts: [{ id: 'x', st: 'ready' }],
  };
  const D = W.digest([p], 10, 50);
  assert.deepStrictEqual(D.items.map(i => [i.task || i.draft, i.kind, i.open]), [
    ['a', 'question', true], ['d', 'red', true], ['c', 'done', false], ['x', 'ready', true], ['f', 'merged', false], ['e', 'green', false],
  ]);
  assert.deepStrictEqual(D.counts, { question: 1, red: 1, done: 1, ready: 1, merged: 1, green: 1 });
  assert.strictEqual(D.items[0].title, 'A');
  assert.strictEqual(D.items[0].projectName, 'negozio');
  assert.strictEqual(W.headline(D.counts), '1 domanda nuova · 1 con i test rossi · 1 fatta · 1 specifica pronta · 1 unita');
  assert.strictEqual(W.headline({ done: 2, question: 3 }), '3 domande nuove · 2 fatte');
  assert.deepStrictEqual(W.digest([p], 100, 200).items, [], 'niente di nuovo');
  assert.deepStrictEqual(W.digest([], 0, 1), { items: [], counts: {} });
});
