'use strict';
require('./lang-it');
// Resoconto in markdown dal modello del pannello.
const test = require('node:test');
const assert = require('node:assert');
const { report } = require('../lib/report');

test('resoconto: unite oggi, fatte, al lavoro, risposte, ferme, specifiche, totali', () => {
  const now = new Date(2026, 11, 23, 18, 0).getTime();
  const T = (o) => ({ title: 'T', st: 'run', at: 1, percent: 30, todo: [], testRuns: [], questions: [], ...o });
  const p = {
    name: 'negozio', percent: 52,
    events: [
      { at: new Date(2026, 11, 23, 9, 0).getTime(), type: 'status', task: 'p', title: 'PayPal', step: 'plan', state: 'running' },
      { at: new Date(2026, 11, 23, 10, 0).getTime(), type: 'status', task: 'p', title: 'PayPal', step: 'plan', state: 'waiting' },
    ],
    tasks: [
      T({ title: 'CSV', st: 'merged', mergedAt: new Date(2026, 11, 23, 11, 5).getTime(), adds: 40, dels: 3 }),
      T({ title: 'Vecchia', st: 'merged', mergedAt: new Date(2026, 11, 20).getTime() }),
      T({ title: 'Coupon', st: 'done', at: 4, summary: 'Sconto 10%,\nuna volta per cliente.', testRuns: [{ ok: true, passed: 14 }], outOfPlan: ['src/x.ts'] }),
      T({ title: 'IVA', st: 'run', at: 3, percent: 84, now: 'Controllo il totale', todo: [{ done: true }, { done: false }], live: { tokens: { total: 120000 } } }),
      T({ title: 'SMS', idleMin: 9 }),
      // nativa senza piano: nessuna percentuale (il pannello dice «Nessun piano»); stimata: con «≈»
      T({ title: 'Nativa', mode: 'free', percent: 26, progress: { pct: null, estimated: true } }),
      T({ title: 'Stima', at: 2, percent: 65, progress: { pct: 65, estimated: true } }),
      T({ title: 'PayPal', st: 'you', at: 0, questions: [{ text: 'Rimborsi parziali?' }, { text: 'Valuta?' }] }),
      T({ title: 'Storico', st: 'block', state: 'Aspetta che sia unita «CSV»' }),
    ],
    drafts: [{ st: 'ready', spec: '# Disattivare un cliente\n' }, { st: 'task', fields: { title: 'Non va' } }, { st: 'you', free: '# Consigliati\naltro', live: { tokens: { total: 5000 } } }],
  };
  const md = report([p, { name: 'vuoto', tasks: [], drafts: [] }], { now });
  assert.match(md, /^# Resoconto · mercoledì 23 dicembre/);
  assert.match(md, /1 unite · 7 aperte · 2 aspettano una risposta · 125 k token/);
  assert.match(md, /## negozio · 52%/);
  assert.match(md, /Tempo: Claude ha lavorato 1 h · ha aspettato te 8 h \(la più lunga: PayPal, 8 h, ancora aperta\)/);
  assert.match(md, /- CSV · alle 11:05 · \+40 −3 righe/);
  assert.ok(!md.includes('Vecchia'), 'solo le unite da oggi');
  assert.match(md, /- Coupon · test verdi \(14 passati\) · 1 file fuori dal piano\n  Sconto 10%, una volta per cliente\./);
  assert.match(md, /- IVA · Prova reale · 84% · piano 1\/2\n  Adesso: Controllo il totale/);
  assert.match(md, /- SMS · Codice e test · 30%\n  ⚠ nessuna attività da 9 min/);
  assert.match(md, /- Nativa · Codice e test\n/);
  assert.match(md, /- Stima · Revisione · ≈65%/);
  assert.match(md, /- PayPal · Piano\n  Rimborsi parziali\? \(e altre 1\)/);
  assert.match(md, /- Storico · Aspetta che sia unita «CSV»/);
  assert.match(md, /- Disattivare un cliente · pronta/);
  assert.match(md, /- Consigliati · domande per te/);
  assert.ok(!md.includes('Non va'), 'le specifiche diventate task non si ripetono');
  assert.ok(!md.includes('## vuoto'), 'i progetti senza niente da dire non compaiono');
  assert.match(report([], { now }), /Niente da riferire/);
});

test('resoconto: proposte da scegliere raggruppate, fuori da «da unire»; superate da scartare', () => {
  const now = new Date(2026, 11, 24, 18, 0).getTime();
  const T = (o) => ({ title: 'T', st: 'run', at: 1, percent: 30, todo: [], testRuns: [], questions: [], ...o });
  const p = {
    name: 'app', tasks: [
      T({ id: 'a', title: 'Calendario', st: 'done', at: 4, percent: 100, created: 1, altState: 'choose', adds: 3, dels: 1, summary: 'File .ics a mano.', testRuns: [{ ok: true, passed: 12 }] }),
      T({ id: 'b', title: 'Calendario · proposta 2', altOf: 'a', st: 'run', at: 2, percent: 60, created: 2, altState: 'choose', adds: 5 }),
      T({ id: 'c', title: 'Orari', altOf: 'z', st: 'done', at: 4, altState: 'superseded', supersededBy: 'Orari · proposta 2' }),
      T({ id: 'd', title: 'Solo', st: 'done', at: 4 }),
    ], drafts: [],
  };
  const md = report([p], { now });
  const sec = name => (md.split(`**${name}**`)[1] || '').split('\n**')[0];
  assert.match(sec('Fatte, da unire'), /- Solo/);
  assert.doesNotMatch(sec('Fatte, da unire'), /Calendario|Orari/);
  assert.match(sec('Da scegliere fra più proposte'), /- Calendario · 2 proposte\n  P1: fatta · test verdi \(12 passati\) · \+3 −1 · File \.ics a mano\.\n  P2: Revisione 60% · \+5 −0/);
  assert.match(sec('Proposte superate, da scartare'), /- Orari · unita al suo posto: Orari · proposta 2/);
});
