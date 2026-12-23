'use strict';
require('./lang-it');
// «La giornata»: tratti di tempo per task dagli eventi di stato.
const test = require('node:test');
const assert = require('node:assert');
const DAY = require('../media/day');

const at = (h, m) => new Date(2026, 11, 23, h, m).getTime();
const S = (h, m, step, state, o) => ({ at: at(h, m), type: 'status', task: 'a', title: 'CSV', step, state, ...o });

test('giornata: lavoro, attesa per te, fine alla «fatta», segni dei test e dell\'unione', () => {
  const ev = [
    S(9, 0, 'plan', 'running'),
    S(9, 20, 'plan', 'waiting', { note: 'Separatore?' }),
    { at: at(9, 50), type: 'answer', task: 'a', title: 'CSV' },
    S(9, 50, 'code', 'running'),
    { at: at(10, 30), type: 'tests', task: 'a', ok: false },
    S(11, 0, 'done', 'done'),
    { at: at(11, 30), type: 'merged', task: 'a' },
    // seconda task, ancora in attesa adesso
    { at: at(11, 0), type: 'status', task: 'b', title: 'PayPal', step: 'plan', state: 'waiting' },
    // eventi senza task o senza tempo: ignorati
    { at: at(11, 0), type: 'status', step: 'plan', state: 'running' },
    { type: 'status', task: 'c', step: 'plan', state: 'running' },
  ];
  const D = DAY.lanes(ev, { now: at(12, 0) });
  assert.strictEqual(D.lanes.length, 2);
  const [a, b] = D.lanes;
  assert.deepStrictEqual(a.segs.map(s => [s.kind, s.step, (s.to - s.from) / 60000]), [['work', 'plan', 20], ['you', 'plan', 30], ['work', 'code', 70]]);
  assert.strictEqual(a.segs[1].note, 'Separatore?');
  assert.deepStrictEqual(a.marks.map(m => m.kind), ['red', 'done', 'merged']);
  assert.deepStrictEqual(a.totals, { work: 90 * 60000, you: 30 * 60000, stop: 0 });
  assert.strictEqual(b.title, 'PayPal');
  assert.deepStrictEqual(b.segs.map(s => [s.kind, (s.to - s.from) / 60000]), [['you', 60]], 'l\'attesa aperta arriva fino ad adesso');
  assert.deepStrictEqual(D.totals, { work: 90 * 60000, you: 90 * 60000, stop: 0 });
  assert.deepStrictEqual([D.longestWait.title, D.longestWait.ms / 60000, D.longestWait.open], ['PayPal', 60, true]);
  assert.strictEqual(D.from, at(9, 0));
  assert.strictEqual(D.to, at(12, 0));
});

test('giornata: taglia all\'inizio del giorno, che comincia alle 4; ripresa dopo una «fatta»', () => {
  const ev = [
    { at: at(8, 0) - 24 * 3600000, type: 'status', task: 'x', title: 'Ieri', step: 'code', state: 'running' },
    S(10, 0, 'done', 'done'),
    S(10, 30, 'review', 'running'),
  ];
  const D = DAY.lanes(ev, { now: at(11, 0) });
  const L = D.lanes.find(l => l.title === 'Ieri');
  assert.strictEqual(L.segs[0].from, new Date(2026, 11, 23).getTime(), 'tagliato alla mezzanotte');
  const a = D.lanes.find(l => l.title === 'CSV');
  assert.deepStrictEqual(a.segs.map(s => [s.step, (s.to - s.from) / 60000]), [['review', 30]], 'dopo la «fatta» riparte solo con un nuovo stato');
  // alle 2 di notte la giornata è ancora quella di ieri
  const night = DAY.lanes([{ at: at(22, 0), type: 'status', task: 'n', title: 'Tardi', step: 'code', state: 'running' }], { now: at(22, 0) + 4 * 3600000 });
  assert.strictEqual(night.lanes[0].totals.work, 4 * 3600000);
  assert.strictEqual(DAY.lanes([], { now: at(12, 0) }).lanes.length, 0);
});

test('durate e tacche leggibili', () => {
  assert.strictEqual(DAY.dur(20000), 'meno di 1 min');
  assert.strictEqual(DAY.dur(25 * 60000), '25 min');
  assert.strictEqual(DAY.dur(60 * 60000), '1 h');
  assert.strictEqual(DAY.dur(130 * 60000), '2 h 10 min');
  assert.deepStrictEqual(DAY.ticks(at(9, 10), at(11, 0)).map(t => new Date(t).getMinutes()), [30, 0, 30, 0]);
  assert.strictEqual(DAY.ticks(at(6, 0), at(13, 0)).length, 8, 'ogni ora su una finestra di 7 ore');
});
