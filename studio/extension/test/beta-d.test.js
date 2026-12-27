'use strict';
require('./lang-it');
// Revisioni D ed E (0.19.4, ciclo 1) su MAAT-01: le firme degli errori ignorano le cartelle temporanee che cambiano a
// ogni corsa (pytest-of-u/pytest-41, mkdtemp, %TEMP%), ma non i nomi dei file dentro, né numeri, id o porte.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const FX = require('../lib/fix');

test('BD-E3 la stessa asserzione con la cartella temporanea di pytest diversa ha la stessa firma', () => {
  const n = FX.sigNormalizer(null);
  assert.strictEqual(n("E  AssertionError: assert '/tmp/pytest-of-u/pytest-41/test_x0/out.txt' == 'x'"), n("E  AssertionError: assert '/tmp/pytest-of-u/pytest-42/test_x0/out.txt' == 'x'"));
  assert.strictEqual(n("Error: ENOENT '/tmp/maat-abc123/f.json'"), n("Error: ENOENT '/tmp/maat-zz9/f.json'"));
  assert.strictEqual(n(`Error: ENOENT '${path.join(os.tmpdir(), 'jest-1a2b', 'f.json')}'`), n(`Error: ENOENT '${path.join(os.tmpdir(), 'jest-9z8y', 'f.json')}'`));
  // la cartella temporanea di Windows (composta a pezzi: nessun percorso di macchina scritto nei file pubblicati)
  const win = r => ['C:', 'Users', 'u', 'AppData', 'Local', 'Temp', r, 'a.js'].join('\\');
  assert.strictEqual(n(`Error at ${win('tmp-123')}`), n(`Error at ${win('tmp-456')}`));
});

test('BD-E3b errori davvero diversi restano diversi: file diversi, numeri, id, porte', () => {
  const n = FX.sigNormalizer(null);
  for (const [a, b] of [
    ["Error: ENOENT '/tmp/maat-abc123/a.json'", "Error: ENOENT '/tmp/maat-abc123/b.json'"],
    ['expected 1234567890 to equal 1234567891', 'expected 1234567891 to equal 1234567891'],
    ['id 3f2b8c9e-1a2b-4c3d-8e9f-0123456789ab not found', 'id 3f2b8c9e-1a2b-4c3d-8e9f-0123456789ac not found'],
    ['connect ECONNREFUSED localhost:3000', 'connect ECONNREFUSED localhost:3001'],
  ]) assert.notStrictEqual(n(a), n(b), `${a} ≠ ${b}`);
});
