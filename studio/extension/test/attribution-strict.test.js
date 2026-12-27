'use strict';
require('./lang-it');
// MAAT-01 (0.19.4): «gli stessi test falliscono anche senza la task» non basta per dire che i rossi non sono suoi. Con la
// task la suite può fermarsi prima (meno test passati), fallire più volte nello stesso test parametrizzato, uscire per un
// guasto dell'ambiente (comando assente, memoria, tempo scaduto) o con un'uscita tagliata: in tutti questi casi la prova
// non dimostra «preesistenti e non aggravati», e la task non si unisce da sola.
const test = require('node:test');
const assert = require('node:assert');
const AT = require('../lib/attribution');
const S = require('../lib/studio');

// un'uscita TAP di node: i falliti per nome, poi il riepilogo
// (MAAT-01) ogni fallito con il suo blocco d'errore, come lo stampa node: senza, lo stesso nome non basta più
const yerr = `\n  ---\n  error: 'fallito'\n  ...`;
const tap = (names, pass) => names.map((n, i) => `not ok ${i + 1} - ${n}${yerr}`).join('\n') + `\n# pass ${pass}\n# fail ${names.length}\n`;
const E = (tail, o = {}) => ({ name: 'default', ok: false, tail, code: 1, ...S.summarizeTests(tail), ...o });

test('stessi nomi ma la suite con la task si ferma prima (meno test passati): non preesistenti', () => {
  const base = [E(tap(['a'], 40))];
  const task = [E(tap(['a'], 3))];
  const r = AT.classify(task, base);
  assert.notStrictEqual(r.kind, 'preexisting', 'si è fermata dopo 3 test invece di 40');
  assert.strictEqual(r.kind, 'new');
  assert.match(r.fresh.join(' '), /default/, 'dice quale suite è peggiorata');
  // stessi numeri: preesistenti (la regola non chiede di più)
  assert.strictEqual(AT.classify([E(tap(['a'], 40))], base).kind, 'preexisting');
  // la task aggiunge test che passano: va bene
  assert.strictEqual(AT.classify([E(tap(['a'], 45))], base).kind, 'preexisting');
});

test('test parametrizzato che fallisce più volte con la task (stesso nome, più falliti): non preesistenti', () => {
  const many = `not ok 1 - somma${yerr}\nnot ok 2 - somma${yerr}\nnot ok 3 - somma${yerr}\n# pass 10\n# fail 3\n`;
  const r = AT.classify([E(many)], [E(tap(['somma'], 12))]);
  assert.strictEqual(r.kind, 'new');
  // al contrario, meno falliti con la task (ne ha corretti due) e più passati: preesistenti
  assert.strictEqual(AT.classify([E(tap(['somma'], 12))], [E(many)]).kind, 'preexisting');
});

test('guasto dell\'ambiente o del comando, anche con gli stessi nomi: mai preesistenti', () => {
  const base = [E(tap(['a'], 10))];
  for (const [o, why] of [[{ code: 127 }, 'comando non trovato'], [{ code: 137 }, 'ucciso (memoria)'], [{ code: null }, 'chiuso da un segnale'], [{ code: -1 }, 'non partito'], [{ timedOut: true }, 'tempo scaduto'], [{ code: 2 }, 'uscita diversa dal riferimento']]) {
    const r = AT.classify([E(tap(['a'], 10), o)], base);
    assert.strictEqual(r.kind, 'uncertain', why);
  }
  // anche il riferimento guasto non prova niente
  assert.strictEqual(AT.classify([E(tap(['a'], 10))], [E(tap(['a'], 10), { timedOut: true })]).kind, 'uncertain', 'riferimento fermato dal tempo');
  assert.strictEqual(AT.classify([E(tap(['a'], 10))], [E(tap(['a'], 10), { code: 137 })]).kind, 'uncertain', 'riferimento ucciso');
});

test('uscita tagliata senza numero di falliti: nomi non completi, incerto', () => {
  const t = E('not ok 1 - a\n', { truncated: true, failed: null, passed: null });
  assert.strictEqual(AT.namesOf(t), null);
  assert.strictEqual(AT.classify([t], [E('not ok 1 - a\n', { failed: null, passed: null })]).kind, 'uncertain');
  // non tagliata e senza riepilogo (go test, per esempio): i nomi bastano
  const g = E('--- FAIL: TestA (0.00s)\n    a_test.go:3: fallito\nFAIL\n', { failed: null, passed: null });
  assert.strictEqual(AT.classify([g], [g]).kind, 'preexisting');
  // un riepilogo da una parte sola: non confrontabile
  assert.strictEqual(AT.classify([E(tap(['a'], 10))], [E('not ok 1 - a\n', { failed: null, passed: null })]).kind, 'uncertain');
});

test('suitesOf porta uscita, tempo scaduto, taglio e numeri della prova di riferimento', () => {
  const s = AT.suitesOf({ suites: [{ name: 'x', ok: false, code: 137, timedOut: true, truncated: true, passed: 2, failed: 1, tail: 'not ok 1 - a', names: ['a'] }] })[0];
  assert.deepStrictEqual([s.code, s.timedOut, s.truncated, s.passed, s.failed], [137, true, true, 2, 1]);
});

test('runCommand segna l\'uscita tagliata', async () => {
  const os = require('os');
  const r = await S.runCommand(os.tmpdir(), `node -e "for (let i = 0; i < 3000; i++) console.log('riga ' + i)"`);
  assert.strictEqual(r.truncated, true);
  const r2 = await S.runCommand(os.tmpdir(), `node -e "console.log('breve')"`);
  assert.ok(!r2.truncated);
});
