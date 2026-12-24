'use strict';
// Scritte di stato già in inglese (dal plugin Maat, o calcolate in inglese) con il pannello in italiano: le frasi note
// tornano in italiano, quelle sconosciute restano come sono, in inglese non cambia nulla (media/i18n.js, toIt, e
// media/panel/messages.js, applicata al modello che arriva dall'estensione).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const I = require('../media/i18n');

test('toIt: frasi note (anche con le parti variabili) in italiano; sconosciute uguali; in inglese niente', () => {
  I._reset();
  I.setLang('it');
  try {
    assert.strictEqual(I.toIt('Estimated from the phase Plan'), 'Stima dalla fase Piano');
    assert.strictEqual(I.toIt('Done · ready to merge'), 'Fatta · pronta da unire');
    assert.strictEqual(I.toIt('Claude is working'), I.L('Claude sta lavorando'));
    assert.strictEqual(I.toIt('Refactoring the coupon module'), 'Refactoring the coupon module', 'sconosciuta: resta');
    assert.strictEqual(I.toIt('Sto scrivendo i test'), 'Sto scrivendo i test', 'già in italiano: resta');
    assert.strictEqual(I.toIt(''), '');
    assert.strictEqual(I.toIt(null), null);
    I.setLang('en');
    assert.strictEqual(I.toIt('Done · ready to merge'), 'Done · ready to merge');
  } finally { I.setLang('en'); }
});

test('toIt: una parte fra virgolette (il titolo di una task, un nome) resta com\'è, anche se è una frase nota', () => {
  I._reset();
  I.setLang('it');
  try {
    // «Settings» e «Done» sono titoli scritti dall'utente: non diventano «Impostazioni» e «Fatta»
    assert.strictEqual(I.toIt('Waiting for «Settings» to be merged'), 'Aspetta che sia unita «Settings»');
    assert.strictEqual(I.toIt('waiting for “Done”'), I.L('aspetta «{0}»', 'Done'));
    // senza virgolette la parte variabile si traduce ancora (il nome della fase)
    assert.strictEqual(I.toIt('Estimated from the phase Plan'), 'Stima dalla fase Piano');
  } finally { I.setLang('en'); }
});

const ROOT = path.join(__dirname, '..');
const any = () => new Proxy(function () {}, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()),
  apply: () => any(), construct: () => any(), set: () => true,
});

test('il pannello in italiano mostra tradotte le scritte inglesi note del modello', () => {
  const on = {};
  const ctx = vm.createContext({ document: any(), addEventListener: (t, fn) => (on[t] = on[t] || []).push(fn), requestAnimationFrame: () => 0, setTimeout, clearTimeout, console });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  const fire = msg => (on.message || []).forEach(fn => { try { fn({ data: msg }); } catch { /* il ridisegno nel finto non serve */ } });
  const model = lang => ({ setup: { lang }, projects: [{ repo: '/r', tasks: [{ id: 't1', title: 'x', st: 'done', state: 'Done · ready to merge', now: 'Reading the code', progress: { pct: 40, estimated: true, label: 'Estimated from the phase Plan' }, status: { note: 'Waiting for the tests', step: 'code' } }], drafts: [{ id: 'd1', status: { note: 'Done · ready to merge' } }] }] });
  fire({ type: 'model', data: model('it') });
  const t = vm.runInContext('data.projects[0].tasks[0]', ctx);
  assert.strictEqual(t.state, 'Fatta · pronta da unire');
  assert.strictEqual(t.progress.label, 'Stima dalla fase Piano');
  assert.strictEqual(t.progress.pct, 40);
  assert.strictEqual(t.now, 'Reading the code', 'sconosciuta: resta');
  assert.strictEqual(t.status.note, 'Waiting for the tests');
  assert.strictEqual(vm.runInContext('data.projects[0].drafts[0].status.note', ctx), 'Fatta · pronta da unire');
  fire({ type: 'model', data: model('en') });
  assert.strictEqual(vm.runInContext('data.projects[0].tasks[0].progress.label', ctx), 'Estimated from the phase Plan', 'in inglese resta');
});
