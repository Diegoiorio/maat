'use strict';
require('./lang-it');
// STUDIO-01: l'attribuzione dei test rossi si fonda sul confronto con il codice di riferimento, test per test, mai
// sull'assenza di modifiche dell'agente.
const test = require('node:test');
const assert = require('node:assert');
const AT = require('../lib/attribution');

// (MAAT-01) ogni rosso con il suo errore, come lo stampa il reporter spec di node: senza, lo stesso nome non basta più
const out = (...names) => names.map(n => `✖ ${n} (2ms)\n  Error: fallito`).join('\n') + `\n# fail ${names.length}\n`;
const S = (ok, tail = '', failed) => ({ name: 'default', ok, tail, ...(failed != null ? { failed } : {}) });

test('verdi; rossi anche senza la task (stessi test) ⇒ preesistenti; un test in più ⇒ nuovi', () => {
  assert.deepStrictEqual(AT.classify([S(true)], [S(false, out('a'))]), { kind: 'green', fresh: [] });
  assert.strictEqual(AT.classify([S(false, out('a'))], [S(false, out('a'))]).kind, 'preexisting');
  assert.strictEqual(AT.classify([S(false, out('a'))], [S(false, out('a', 'b'))]).kind, 'preexisting', 'la task ne ha corretto uno');
  assert.deepStrictEqual(AT.classify([S(false, out('a', 'c'))], [S(false, out('a'))]), { kind: 'new', fresh: ['c'] });
});

test('riferimento verde e task rossa ⇒ nuovi, anche se l\'agente non ha cambiato niente', () => {
  assert.deepStrictEqual(AT.classify([S(false, out('sconto'))], [S(true)]), { kind: 'new', fresh: ['sconto'] });
  // senza nomi leggibili: comunque della task (sul riferimento è verde)
  assert.deepStrictEqual(AT.classify([S(false, 'exit 1')], [S(true)]), { kind: 'new', fresh: ['default'] });
});

test('stesso numero di falliti ma test diversi: nessuna falsa equivalenza', () => {
  assert.deepStrictEqual(AT.classify([S(false, out('y'), 1)], [S(false, out('x'), 1)]), { kind: 'new', fresh: ['y'] });
});

test('prova mancante o incompleta ⇒ incerto (mai «preesistente» per ipotesi)', () => {
  assert.strictEqual(AT.classify([S(false, 'exit 1')], [S(false, 'exit 1')]).kind, 'uncertain', 'nessun nome da confrontare');
  assert.strictEqual(AT.classify([S(false, out('a'), 3)], [S(false, out('a'), 3)]).kind, 'uncertain', 'coda tagliata: 3 falliti, 1 nome');
  assert.strictEqual(AT.classify([S(false, out('a'))], []).kind, 'uncertain', 'suite non eseguita sul riferimento');
  // più suite: una nuova basta a dire «nuovi»
  const two = [{ name: 'api', ok: false, tail: out('k') }, { name: 'web', ok: false, tail: out('w') }];
  assert.strictEqual(AT.classify(two, [{ name: 'api', ok: false, tail: out('k') }, { name: 'web', ok: true }]).kind, 'new');
  assert.strictEqual(AT.classify(two, [{ name: 'api', ok: false, tail: out('k') }, { name: 'web', ok: false, tail: out('w') }]).kind, 'preexisting');
});

test('nomi tutti, oltre il limite mostrato sulla scheda', () => {
  const many = Array.from({ length: 30 }, (_, i) => 't' + i);
  assert.strictEqual(AT.namesOf(S(false, out(...many))).length, 30);
  assert.strictEqual(AT.classify([S(false, out(...many))], [S(false, out(...many.slice(0, 29)))]).kind, 'new');
});

// i nomi presi dall'uscita intera (combine.js) valgono più della coda tagliata: niente «incerto» per una coda lunga
test('nomi salvati prima del taglio: confrontabili anche se la coda ne ha persi', () => {
  // (MAAT-01) nomi e firme raccolti sull'uscita intera (runCommand), la coda ne ha persi
  const cut = { name: 'default', ok: false, tail: out('b'), failed: 2, names: ['a', 'b'], sigs: require('../lib/fix').failureSignatures(out('a', 'b'), ['a', 'b']), sigsFull: true };
  assert.deepStrictEqual(AT.namesOf(cut), ['a', 'b']);
  assert.strictEqual(AT.classify([{ name: 'default', ok: false, tail: out('a', 'b') }], [cut]).kind, 'preexisting');
  assert.deepStrictEqual(AT.suitesOf({ suites: [cut] })[0].names, ['a', 'b'], 'suitesOf li passa');
  assert.strictEqual(AT.classify([{ name: 'default', ok: false, tail: out('a', 'b') }], [{ ...cut, names: undefined, sigs: undefined }]).kind, 'uncertain', 'senza: coda tagliata = incerto');
});
