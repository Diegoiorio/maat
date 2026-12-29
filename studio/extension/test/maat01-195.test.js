'use strict';
require('./lang-it');
// MAAT-01 (0.19.5): una differenza che conta nel fallimento non deve sparire nella normalizzazione delle firme.
// Riproduzione dell'audit: test node:test vero, «assert.equal(require('./mask'), '0xFFFF')»; sul ramo mask vale '0x1234',
// con la task '0x5678'. Rossi da entrambe le parti, stesso nome, stessi numeri, stessa uscita: le firme erano identiche
// (l'esadecimale spariva ovunque), classify diceva «preexisting» e la task si univa da sola, con DEV.
// Criteri: 1 esadecimali diversi nel valore ⇒ mai «già presente»; 2 atteso diverso; 3 date e 4 orari dell'asserzione
// conservati; 5 numeri; 6 indirizzi di memoria riconoscibili ⇒ nessun falso «nuovo»; 7 righe di stack spostate ⇒
// ancora lo stesso errore; 8 cartelle temporanee diverse ⇒ come prima; 9 messaggi diversi; 10 firme incomplete o
// ambigue ⇒ mai «già presente»; 11 i runner gestiti, uscite equivalenti ⇒ ancora «già presente»; 12 rossi identici e già
// presenti ⇒ unione e DEV automatici; 13 firme del vecchio algoritmo non riusate; 14 blocchi multilinea; 15 la
// riproduzione esatta nel flusso vero dell'estensione.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync, spawnSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const FX = require('../lib/fix');
const S = require('../lib/studio');
const AT = require('../lib/attribution');
const M = require('../lib/model');

process.env.MAAT_STUDIO_AUTO_RETRY_MS = process.env.MAAT_STUDIO_AUTO_RETRY_MS || '300';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = (t, p = 'maat-195-a-') => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); if (t) t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* temporanea */ } }); return d; };
// dentro node --test un node --test figlio vedrebbe NODE_TEST_CONTEXT e non eseguirebbe i suoi test
// (CI) da node 22 il reporter spec stampa alcuni rossi in un'altra forma: lì il verdetto può essere più prudente
// (incerto invece di già presente, nuovo invece di incerto con il diff intero), mai già presente al posto di un altro
const majorOf = n => +execFileSync(n, ['-p', 'process.versions.node.split(".")[0]'], { encoding: 'utf8' }).trim();
const noTestCtx = t => { const c = process.env.NODE_TEST_CONTEXT; delete process.env.NODE_TEST_CONTEXT; t.after(() => { if (c !== undefined) process.env.NODE_TEST_CONTEXT = c; }); };

// la voce per classify da un'uscita intera, come la raccoglie runCommand (nomi, firme, numeri su tutta l'uscita)
function entry(text, { dir = null, name = 'Test', code = 1 } = {}) {
  const p = FX.sigParser({ dir });
  for (const l of String(text).split(/\r?\n/)) p.line(l);
  const parsed = p.done();
  const names = FX.failedTestNames(text, Infinity);
  return { name, ok: false, code, tail: text, names, namesFull: true, sigs: FX.resolveSigs(names, parsed), sigsFull: parsed.full, ...S.summarizeTests(text) };
}
const kind = (task, base) => AT.classify([task], [base]).kind;
const verdict = (task, base) => AT.classify([task], [base]);

// ---------- uscite dei runner (come le stampano) ----------
const tapOut = ({ name = 'mask', error, keys = '', stack = 'TestContext.<anonymous> (/w/t.test.js:2:29)', dur = '3.91', loc = '/w/t.test.js:2:1' }) => [
  'TAP version 13', `# Subtest: ${name}`, `not ok 1 - ${name}`, '  ---', `  duration_ms: ${dur}`, `  location: '${loc}'`, "  failureType: 'testCodeFailure'",
  '  error: |-', ...error.map(l => `    ${l}`), "  code: 'ERR_ASSERTION'", "  name: 'AssertionError'", ...keys.split('\n').filter(Boolean).map(l => `  ${l}`),
  '  stack: |-', `    ${stack}`, '    Test.runInAsyncScope (node:async_hooks:206:9)', '  ...', '1..1', '# tests 1', '# pass 0', '# fail 1', `# duration_ms ${dur}0`].join('\n');
// node --test, uscita TAP vera della riproduzione (node 18 e 20)
const tapMask = (v, o = {}) => tapOut({ error: ['Expected values to be strictly equal:', '+ actual - expected', '', `+ '${v}'`, "- '0xFFFF'", '     ^'], keys: `expected: '0xFFFF'\nactual: '${v}'\noperator: 'strictEqual'`, ...o });
const jestOut = (name, lines, { line = 12, ms = 5, dir = '/w' } = {}) => [
  'FAIL src/cart.test.js', '  cart', `    ✕ ${name} (${ms} ms)`, '', `  ● cart › ${name}`, '', ...lines.map(l => `    ${l}`), '',
  `      ${line} |   test('${name}', () => {`, `    > ${line + 1} |     expect(x).toBe(y);`, '         |               ^', '',
  `      at Object.<anonymous> (${dir}/src/cart.test.js:${line + 1}:15)`, '',
  'Test Suites: 1 failed, 1 total', 'Tests:       1 failed, 3 passed, 4 total', 'Snapshots:   0 total', `Time:        ${ms / 10} s`, 'Ran all test suites.'].join('\n');
const vitestOut = (name, lines, { line = 12, ms = 5 } = {}) => [
  ' ❯ src/cart.test.js (2 tests | 1 failed) 8ms', `   × cart > ${name} ${ms}ms`, '', '⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯', '',
  ` FAIL  src/cart.test.js > cart > ${name}`, ...lines, '', ` ❯ src/cart.test.js:${line}:23`, `     ${line}|     expect(x).toBe(y);`, '', '⎯⎯⎯⎯⎯⎯⎯[1/1]⎯', '',
  ' Test Files  1 failed (1)', '      Tests  1 failed | 1 passed (2)', `   Start at  10:4${ms % 10}:22`, `   Duration  ${ms * 40}ms`].join('\n');
const pytestOut = (name, elines, { line = 12, ms = '0.12', pre = [] } = {}) => [
  '============================= test session starts ==============================', 'collected 3 items', '',
  'tests/test_shop.py ..F                                                   [100%]', '', '=================================== FAILURES ===================================',
  `________________________________ ${name} _________________________________`, '', `    def ${name}():`, ...pre, '>       assert cart.total() == 5', ...elines.map(l => `E       ${l}`), '',
  `tests/test_shop.py:${line}: AssertionError`, '=========================== short test summary info ============================',
  `FAILED tests/test_shop.py::${name} - ${elines[0]}`, `========================= 1 failed, 2 passed in ${ms}s ==========================`].join('\n');
const goOut = (name, lines, { line = 12, s = '0.01' } = {}) => [`--- FAIL: ${name} (${s}s)`, ...lines.map(l => `    cart_test.go:${line}: ${l}`), 'FAIL', `FAIL\texample.com/shop\t${s}2s`].join('\n');
const specOut = (name, lines, { ms = '4.82', dir = '/w', line = 2 } = {}) => [
  `✖ ${name} (${ms}ms)`, ...lines.map(l => `  ${l}`), `      at TestContext.<anonymous> (${dir}/t.test.js:${line}:29)`, '      at Test.runInAsyncScope (node:async_hooks:206:9)', '',
  'ℹ tests 1', 'ℹ suites 0', 'ℹ pass 0', 'ℹ fail 1', `ℹ duration_ms ${ms}0`].join('\n');

// ---------- 1 ----------
test('195-1 esadecimali diversi nel valore ricevuto ⇒ mai «già presente», per ogni runner (e «della task» dove il valore si riconosce)', () => {
  const pairs = [
    ['tap', tapMask('0x5678'), tapMask('0x1234')],
    ['jest', jestOut('mask', ['expect(received).toBe(expected) // Object.is equality', '', 'Expected: "0xFFFF"', 'Received: "0x5678"']), jestOut('mask', ['expect(received).toBe(expected) // Object.is equality', '', 'Expected: "0xFFFF"', 'Received: "0x1234"'])],
    ['vitest', vitestOut('mask', ["AssertionError: expected '0x5678' to be '0xFFFF' // Object.is equality"]), vitestOut('mask', ["AssertionError: expected '0x1234' to be '0xFFFF' // Object.is equality"])],
    ['pytest', pytestOut('test_mask', ["AssertionError: assert '0x5678' == '0xffff'"]), pytestOut('test_mask', ["AssertionError: assert '0x1234' == '0xffff'"])],
    ['go', goOut('TestMask', ['got 0x5678, want 0xffff']), goOut('TestMask', ['got 0x1234, want 0xffff'])],
    ['spec', specOut('mask', ["AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:", '', "'0x5678' !== '0xFFFF'"]), specOut('mask', ["AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:", '', "'0x1234' !== '0xFFFF'"])],
  ];
  for (const [f, task, base] of pairs) {
    const v = verdict(entry(task), entry(base));
    assert.strictEqual(v.kind, 'new', `${f}: ${JSON.stringify(v)}`);
    assert.ok(v.fresh.some(x => /errore diverso da quello sul ramo/.test(x)), `${f}: ${JSON.stringify(v.fresh)}`);
    // la stessa uscita da entrambe le parti resta «già presente» (l'attribuzione serve ancora)
    assert.strictEqual(kind(entry(base), entry(base)), 'preexisting', f);
  }
  // il normalizzatore: un esadecimale dentro un valore resta
  const n = FX.sigNormalizer(null);
  assert.notStrictEqual(n("actual: '0x5678'"), n("actual: '0x1234'"));
  assert.notStrictEqual(n('got 0x5678, want 0xffff'), n('got 0x1234, want 0xffff'));
});

// ---------- 2 ----------
test('195-2 valori attesi diversi e non equivalenti ⇒ della task', () => {
  const j = e => jestOut('total', ['expect(received).toBe(expected) // Object.is equality', '', `Expected: ${e}`, 'Received: 4']);
  assert.strictEqual(kind(entry(j(6)), entry(j(5))), 'new');
  const t = e => tapOut({ name: 'total', error: ['Expected values to be strictly equal:', '', `4 !== ${e}`, ''], keys: `expected: ${e}\nactual: 4` });
  assert.strictEqual(kind(entry(t('0x1000')), entry(t('0x1100'))), 'new');
  assert.strictEqual(kind(entry(t(5)), entry(t(6))), 'new');
});

// ---------- 3, 4 ----------
test('195-3 date diverse dentro l\'asserzione: conservate, mai «già presente»', () => {
  const n = FX.sigNormalizer(null);
  for (const [a, b] of [
    ['expected: 2024-01-01T00:00:00.000Z', 'expected: 2024-01-02T00:00:00.000Z'],
    ["Expected: \"2024-01-01 10:00\"", "Expected: \"2024-03-01 10:00\""],
    ['+ 2024-01-02T00:00:00.000Z', '+ 2025-01-02T00:00:00.000Z'],
    ["AssertionError: expected '2024-05-01T10:00:00+02:00' to equal '2024-05-01T10:00:00Z'", "AssertionError: expected '2024-05-02T10:00:00+02:00' to equal '2024-05-01T10:00:00Z'"],
  ]) assert.notStrictEqual(n(a), n(b), `${a} ≠ ${b}`);
  const d = v => tapOut({ name: 'due', error: ['Expected values to be strictly deep-equal:', '+ actual - expected', '', `+ ${v}`, '- 2024-01-01T00:00:00.000Z'], keys: `expected: 2024-01-01T00:00:00.000Z\nactual: ${v}` });
  assert.notStrictEqual(kind(entry(d('2024-01-03T00:00:00.000Z')), entry(d('2024-01-02T00:00:00.000Z'))), 'preexisting');
  // date senza ora (non possono venire dall'orologio di una corsa): un altro errore
  const q = v => jestOut('due', ['expect(received).toBe(expected) // Object.is equality', '', 'Expected: "2024-01-01"', `Received: "${v}"`]);
  assert.strictEqual(kind(entry(q('2024-01-03')), entry(q('2024-01-02'))), 'new');
  assert.strictEqual(kind(entry(d('2024-01-02T00:00:00.000Z')), entry(d('2024-01-02T00:00:00.000Z'))), 'preexisting');
});

test('195-4 orari diversi dentro l\'asserzione: conservati, mai «già presente»', () => {
  const n = FX.sigNormalizer(null);
  assert.notStrictEqual(n('Expected: "10:00:00"'), n('Expected: "11:30:00"'));
  assert.notStrictEqual(n("'10:00:00' !== '10:00:01'"), n("'10:00:00' !== '10:00:02'"));
  const o = v => pytestOut('test_open', [`AssertionError: assert '${v}' == '09:00:00'`]);
  assert.notStrictEqual(kind(entry(o('10:15:00')), entry(o('08:00:00'))), 'preexisting');
  assert.strictEqual(kind(entry(o('10:15:00')), entry(o('10:15:00'))), 'preexisting');
});

// ---------- 5 ----------
test('195-5 numeri applicativi diversi: distinti', () => {
  const p = v => pytestOut('test_total', [`assert ${v} == 42`, ` +  where ${v} = total()`]);
  assert.strictEqual(kind(entry(p(41)), entry(p(40))), 'new');
  const g = v => goOut('TestStock', [`stock = ${v}, want 10`]);
  assert.strictEqual(kind(entry(g(7)), entry(g(8))), 'new');
  const n = FX.sigNormalizer(null);
  assert.notStrictEqual(n('order 1234 not found'), n('order 1235 not found'));
  assert.notStrictEqual(n('connect ECONNREFUSED 127.0.0.1:5432'), n('connect ECONNREFUSED 127.0.0.1:5433'));
  assert.notStrictEqual(n("expected 'http://example.com:8080/a' to equal 'x'"), n("expected 'http://example.com:9090/a' to equal 'x'"));
});

// ---------- 6 ----------
test('195-6 indirizzi di memoria che cambiano a ogni corsa: nessun falso «nuovo» dove si riconoscono', () => {
  const addr = () => '0x7f' + Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
  // Python: l'oggetto nel valore dell'asserzione, un Mock
  const py = () => pytestOut('test_total', ['assert 4 == 5', ` +  where 4 = <bound method Cart.total of <shop.Cart object at ${addr()}>>()`]);
  assert.strictEqual(kind(entry(py()), entry(py())), 'preexisting');
  const mock = id => pytestOut('test_send', [`AssertionError: expected call not found.`, `Actual: <MagicMock name='send' id='${id}'>`]);
  assert.strictEqual(kind(entry(mock(140234567890123)), entry(mock(140234560000001))), 'preexisting');
  // go: un puntatore nello heap e i registri di un panic
  const go = p => goOut('TestRef', [`got &{ptr:0xc0000${p}}, want nil`]);
  // (ciclo 1) in una riga d'asserzione («got …») il puntatore è nel valore: né «già presente» né «della task»
  assert.strictEqual(kind(entry(go(12345)), entry(go(98765))), 'uncertain');
  assert.strictEqual(kind(entry(go(12345)), entry(go(12345))), 'preexisting');
  const n = FX.sigNormalizer(null);
  assert.strictEqual(n('[signal SIGSEGV: segmentation violation code=0x1 addr=0x0 pc=0x4a2b3c]'), n('[signal SIGSEGV: segmentation violation code=0x1 addr=0x0 pc=0x4a9f00]'));
  // un esadecimale che non si riconosce, fuori dai valori (diagnostica): né «già presente» né «della task»
  const diag = h => jestOut('open', [`Error: worker handle ${h} closed unexpectedly`]);
  assert.strictEqual(kind(entry(diag(addr())), entry(diag(addr()))), 'uncertain');
  // ma l'oggetto diverso resta diverso
  assert.notStrictEqual(n('<shop.Cart object at 0x7f00>'), n('<shop.Order object at 0x7f00>'));
});

// ---------- 7 ----------
test('195-7 stack e posizioni con numeri di riga diversi, stesso errore: ancora equivalenti', () => {
  assert.strictEqual(kind(entry(tapMask('0x1234', { stack: 'TestContext.<anonymous> (/w/t.test.js:9:29)', loc: '/w/t.test.js:9:1' })), entry(tapMask('0x1234'))), 'preexisting');
  const j = (line) => jestOut('total', ["TypeError: Cannot read properties of undefined (reading 'items')", `    at Cart.total (/w/src/cart.js:${line}:18)`], { line });
  assert.strictEqual(kind(entry(j(30)), entry(j(12))), 'preexisting');
  assert.strictEqual(kind(entry(goOut('TestTotal', ['got 4, want 5'], { line: 40 })), entry(goOut('TestTotal', ['got 4, want 5'], { line: 12 }))), 'preexisting');
  // pytest: SyntaxError di raccolta, con «File "…", line N» nelle righe E
  const syn = l => pytestOut('test_x', [`  File "/w/shop.py", line ${l}`, '    x = (', '        ^', "SyntaxError: '(' was never closed"]);
  assert.strictEqual(kind(entry(syn(14)), entry(syn(3))), 'preexisting');
  assert.strictEqual(kind(entry(specOut('mask', ["AssertionError [ERR_ASSERTION]: boom"], { line: 20 })), entry(specOut('mask', ["AssertionError [ERR_ASSERTION]: boom"], { line: 2 }))), 'preexisting');
  // ma un altro file nella posizione è un'altra posizione, e un messaggio diverso un altro errore
  const n = FX.sigNormalizer(null);
  // (ciclo 2) la posizione in testa al rapporto di go si toglie solo dove il lettore la riconosce (head: primo rientro
  // sotto «--- FAIL»); la stessa riga fuori da lì è un messaggio e resta
  const h = x => n.both(x, true)[0];
  assert.notStrictEqual(h('a_test.go:12: boom'), h('b_test.go:12: boom'));
  // una posizione dentro il valore di un'asserzione è il valore
  assert.notStrictEqual(h('parse_test.go:9: got error at config.py:3, want error at config.py:4'), h('parse_test.go:9: got error at config.py:5, want error at config.py:4'));
  assert.strictEqual(h('parse_test.go:9: got error at config.py:3, want error at config.py:4'), h('parse_test.go:30: got error at config.py:3, want error at config.py:4'));
  assert.strictEqual(h('a_test.go:12: boom'), h('a_test.go:99: boom'));
  assert.notStrictEqual(n('a_test.go:12: boom'), n('a_test.go:99: boom'));
  const gm = l => [`--- FAIL: TestParse (0.00s)`, `    parse_test.go:${l}: lint failed:`, `        main.go:${l}: unused variable x`, 'FAIL', 'FAIL\texample.com/p\t0.01s'].join('\n');
  assert.strictEqual(kind(entry(gm(3)), entry(gm(3))), 'preexisting');
  assert.strictEqual(kind(entry(gm(4)), entry(gm(3))), 'uncertain', 'la continuazione del messaggio non è un\'intestazione');
});

// ---------- 8 ----------
test('195-8 cartelle temporanee e di lavoro diverse: lo stesso errore resta lo stesso', () => {
  const t1 = tmp(null, 'maat-195-a-w1-'), t2 = tmp(null, 'maat-195-a-w2-');
  try {
    const e = (dir, r) => jestOut('load', [`Error: ENOENT: no such file or directory, open '${dir}/fixtures/${r}/config.json'`], { dir });
    assert.strictEqual(kind(entry(e(t1, 'a'), { dir: t1 }), entry(e(t2, 'a'), { dir: t2 })), 'preexisting');
    assert.strictEqual(kind(entry(e(t1, 'a'), { dir: t1 }), entry(e(t2, 'b'), { dir: t2 })), 'new', 'un altro file è un altro errore');
    const p = r => pytestOut('test_tmp', [`AssertionError: assert '/tmp/pytest-of-u/pytest-${r}/test_tmp0/out.txt' == 'x'`]);
    assert.strictEqual(kind(entry(p(41)), entry(p(42))), 'preexisting');
    const n = FX.sigNormalizer(null);
    assert.strictEqual(n("ENOENT '/tmp/tmp-123abc/f.json'"), n("ENOENT '/tmp/tmp-999zzz/f.json'"));
  } finally { for (const d of [t1, t2]) fs.rmSync(d, { recursive: true, force: true }); }
});

// ---------- 9 ----------
test('195-9 stesso nome, messaggi diversi ⇒ della task', () => {
  const g = m => jestOut('pay', [`Error: ${m}`]);
  assert.strictEqual(kind(entry(g('card expired')), entry(g('payment declined'))), 'new');
  const t = m => tapOut({ name: 'pay', error: [m], keys: '' });
  assert.strictEqual(kind(entry(t('card expired')), entry(t('payment declined'))), 'new');
  assert.strictEqual(kind(entry(goOut('TestPay', ['unexpected error: card expired'])), entry(goOut('TestPay', ['unexpected error: declined']))), 'new');
});

// ---------- 10 ----------
test('195-10 firme incomplete, ambigue, troncate, mancanti, di formati non riconosciuti o di omonimi ⇒ mai «già presente»', () => {
  const base = entry(tapMask('0x1234'));
  // mancante da una parte (il runner non stampa i dettagli)
  const bare = 'TAP version 13\nnot ok 1 - mask\n1..1\n# tests 1\n# pass 0\n# fail 1\n';
  assert.strictEqual(kind(entry(bare), base), 'uncertain');
  assert.strictEqual(kind(entry(bare), entry(bare)), 'uncertain');
  // troncata: una riga oltre il limite nel blocco, firme raccolte oltre un limite, coda tagliata senza firme
  const long = tapMask('0x1234').replace("actual: '0x1234'", `actual: '${'x'.repeat(5000)}'`);
  assert.strictEqual(kind(entry(long), entry(long)), 'uncertain');
  assert.strictEqual(kind({ ...base, sigsFull: false }, base), 'uncertain');
  assert.strictEqual(kind({ ...base, sigs: undefined, sigsFull: undefined, truncated: true }, base), 'uncertain');
  // un nome con la forma di un file, rosso senza dettagli (un runner fatto in casa: «✖ x.js»): non è una riga di file
  // di jest, e senza firma non prova niente (prima si saltava, e due rossi qualunque erano «già presenti»)
  const home = '✖ x.js\n✖ y.js\n';
  assert.strictEqual(kind(entry(home), entry(home)), 'uncertain');
  // la riga di file di jest e quella del pacchetto di go restano fuori dal confronto (non sono test)
  const jf = jestOut('total', ['Error: boom']);
  assert.strictEqual(kind(entry(jf), entry(jf)), 'preexisting');
  const gf = goOut('TestTotal', ['boom']);
  assert.strictEqual(kind(entry(gf), entry(gf)), 'preexisting');
  // omonimi non distinguibili: «works» in due suite, con gli errori scambiati fra ramo e task
  const homo = (e1, e2) => ['▶ A', '  ✖ works (1.1ms)', `    Error: ${e1}`, '▶ B', '  ✖ works (1.2ms)', `    Error: ${e2}`, '✖ A (2ms)', '✖ B (2ms)', 'ℹ tests 2', 'ℹ pass 0', 'ℹ fail 2'].join('\n');
  assert.notStrictEqual(kind(entry(homo('e2', 'e1')), entry(homo('e1', 'e2'))), 'preexisting');
  assert.notStrictEqual(kind(entry(homo('e1', 'e2')), entry(homo('e1', 'e2'))), 'preexisting', 'omonimi con errori diversi: nessuna firma per il nome');
  // formato non riconosciuto: nomi senza blocco
  const odd = '[FAIL] mask\n[FAIL] other\n2 failed\n';
  assert.notStrictEqual(kind(entry(odd), entry(odd)), 'preexisting');
});

// ---------- 11 ----------
test('195-11 uscite equivalenti dei runner gestiti (durate, cartelle, righe, indirizzi, ore del logger diversi) ⇒ ancora «già presente»', () => {
  const addr = () => '0x7f' + Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
  const ms = () => (Math.random() * 9 + 0.1).toFixed(3);
  const line = () => 10 + Math.floor(Math.random() * 30);
  const w1 = tmp(null, 'maat-195-a-x-'), w2 = tmp(null, 'maat-195-a-y-');
  try {
    const make = {
      tap: dir => tapMask('0x1234', { dur: ms(), stack: `TestContext.<anonymous> (${dir}/t.test.js:${line()}:29)`, loc: `${dir}/t.test.js:${line()}:1` }),
      jest: dir => jestOut('total', ['expect(received).toBe(expected) // Object.is equality', '', 'Expected: 5', 'Received: 4'], { line: line(), ms: Math.round(ms()), dir }),
      vitest: () => vitestOut('total', ['AssertionError: expected 4 to be 5 // Object.is equality', '', '- Expected', '+ Received', '', '- 5', '+ 4'], { line: line(), ms: Math.round(ms()) }),
      pytest: () => pytestOut('test_total', ['assert 4 == 5', ` +  where 4 = <bound method Cart.total of <shop.Cart object at ${addr()}>>()`], { line: line(), ms: ms() }),
      go: () => goOut('TestTotal', ['got 4, want 5'], { line: line(), s: '0.0' + Math.floor(Math.random() * 10) }),
      spec: dir => specOut('total', ['AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '', '4 !== 5', ''], { ms: ms(), dir, line: line() }),
      // go con un logger che scrive nel t.Log (posizione, poi l'ora) e un logger con l'ora in testa alla riga, nel blocco:
      // (ciclo 1) ore diverse ⇒ incerto (un orario in testa può essere il messaggio), mai «già presente» né «della task»
      golog: dir => [`--- FAIL: TestTotal (0.0${Math.floor(Math.random() * 10)}s)`, `    db_test.go:${line()}: 2024/05/0${dir === w1 ? 1 : 7} 10:0${dir === w1 ? 2 : 5}:11 connecting to db`, `    [10:0${dir === w1 ? 2 : 5}:11] retry 1`, `    cart_test.go:${line()}: got 4, want 5`, 'FAIL', 'FAIL\texample.com/shop\t0.012s'].join('\n'),
    };
    for (const [f, mk] of Object.entries(make)) {
      const a = entry(mk(w1), { dir: w1 }), b = entry(mk(w2), { dir: w2 });
      assert.ok(Object.values(a.sigs).some(x => x.h), `${f}: firma estratta ${JSON.stringify(a.sigs)}`);
      const v = verdict(a, b);
      assert.strictEqual(v.kind, f === 'golog' ? 'uncertain' : 'preexisting', `${f}: ${JSON.stringify({ v, a: a.sigs, b: b.sigs })}`);
      assert.strictEqual(kind(entry(mk(w1), { dir: w1 }), entry(mk(w1), { dir: w1 })), 'preexisting', `${f}: la stessa uscita`);
    }
  } finally { for (const d of [w1, w2]) fs.rmSync(d, { recursive: true, force: true }); }
});

// node --test vero: la riproduzione dell'audit, con TAP (predefinito senza terminale) e spec
test('195-1b node --test vero: 0x1234 sul ramo e 0x5678 con la task ⇒ della task; stessa uscita altrove ⇒ già presente', { timeout: 60000 }, async t => {
  noTestCtx(t);
  const mk = (v, pre = '') => { const d = tmp(t, 'maat-195-a-node-'); fs.writeFileSync(path.join(d, 'mask.js'), `module.exports = '${v}';\n`); fs.writeFileSync(path.join(d, 't.test.js'), `${pre}const test = require('node:test'); const assert = require('node:assert/strict');\ntest('mask', () => { assert.equal(require('./mask'), '0xFFFF'); });\n`); return d; };
  for (const reporter of ['', ' --test-reporter=spec']) {
    const run = async d => { const r = await S.runCommand(d, `"${process.execPath}" --test${reporter} t.test.js`); return { name: 'Test', ok: !!r.ok, tail: r.tail, code: r.code, ...S.countsOf(r), names: r.names, namesFull: r.namesFull, sigs: r.sigs, sigsFull: r.sigsFull }; };
    const base = await run(mk('0x1234')), task = await run(mk('0x5678')), same = await run(mk('0x1234', '// righe in più\n\n'));
    assert.deepStrictEqual([base.ok, task.ok, base.code, task.code, base.failed, task.failed], [false, false, task.code, base.code, 1, 1], reporter);
    assert.ok(base.sigs.mask && base.sigs.mask.v === FX.SIG_VERSION, reporter + JSON.stringify(base.sigs));
    const v = AT.classify([task], [base]);
    assert.strictEqual(v.kind, 'new', reporter + JSON.stringify(v));
    assert.ok(v.fresh.some(x => /^mask: errore diverso/.test(x)), JSON.stringify(v.fresh));
    assert.strictEqual(AT.classify([same], [base]).kind, 'preexisting', reporter + JSON.stringify(AT.classify([same], [base])));
  }
});

// ---------- 13 ----------
test('195-13 firme e verdetti del vecchio algoritmo (senza versione o di un\'altra) non valgono come prova', () => {
  const sig = o => ({ name: 'Test', ok: false, code: 1, tail: '', names: ['mask'], namesFull: true, failed: 1, passed: 0, sigs: { mask: o }, sigsFull: true });
  // la firma che la 0.19.4 scriveva per entrambe le uscite della riproduzione (identica): senza versione ⇒ incerto
  assert.strictEqual(kind(sig({ h: 'f1a2b3c4d5e6f708', s: 'Expected values to be strictly equal:' }), sig({ h: 'f1a2b3c4d5e6f708', s: 'Expected values to be strictly equal:' })), 'uncertain');
  assert.strictEqual(kind(sig({ v: 1, h: 'aa', l: 'aa', s: 'x' }), sig({ v: 1, h: 'aa', l: 'aa', s: 'x' })), 'uncertain');
  assert.strictEqual(kind(sig({ v: FX.SIG_VERSION + 1, h: 'aa', l: 'aa', s: 'x' }), sig({ v: FX.SIG_VERSION + 1, h: 'aa', l: 'aa', s: 'x' })), 'uncertain');
  // una parte nuova e una vecchia: incerto, nemmeno «della task» per un'impronta di un altro algoritmo
  assert.strictEqual(kind(sig({ v: FX.SIG_VERSION, h: 'aa', l: 'aa', s: 'x' }), sig({ h: 'bb', s: 'x' })), 'uncertain');
  assert.strictEqual(kind(sig({ v: FX.SIG_VERSION, h: 'aa', l: 'aa', s: 'x' }), sig({ v: FX.SIG_VERSION, h: 'aa', l: 'aa', s: 'x' })), 'preexisting');
  // ogni firma prodotta porta la versione
  const e = entry(tapMask('0x1234'));
  assert.ok(Number.isInteger(FX.SIG_VERSION) && FX.SIG_VERSION >= 2);
  assert.ok(Object.values(e.sigs).length && Object.values(e.sigs).every(x => x.v === FX.SIG_VERSION), JSON.stringify(e.sigs));
  assert.ok(Object.values(FX.failureSignatures(tapMask('0x1234'))).every(x => x.v === FX.SIG_VERSION));
  // un verdetto salvato senza la versione delle firme (0.19.4) non vale più: si rifà (model.js, extension.js)
  const req = [{ name: 'Test' }], last = [{ at: 5 }];
  assert.strictEqual(M.verdictRunsMatch({ v: 'v9', runs: [{ name: 'Test', at: 5 }] }, req, last), false);
  assert.strictEqual(M.verdictRunsMatch({ v: 'v9', sig: FX.SIG_VERSION, runs: [{ name: 'Test', at: 5 }] }, req, last), true);
});

// ---------- 14 ----------
test('195-14 blocchi diagnostici su più righe: i dati che contano restano', () => {
  const diff = (id, at, obj) => jestOut('order', ['expect(received).toEqual(expected) // deep equality', '', '- Expected  - 1', '+ Received  + 1', '', '  Object {', `-   "id": "0xFFFF",`, `+   "id": "${id}",`, `    "at": "${at}",`, `    "owner": <shop.User object at ${obj}>,`, '  }']);
  const base = entry(diff('0x1234', '2024-01-01T10:00:00Z', '0x7f0000000001'));
  // l'id ricevuto cambia in mezzo al blocco ⇒ della task
  assert.strictEqual(kind(entry(diff('0x5678', '2024-01-01T10:00:00Z', '0x7f0000000001')), base), 'new');
  // cambia solo l'indirizzo dell'oggetto ⇒ lo stesso errore
  assert.strictEqual(kind(entry(diff('0x1234', '2024-01-01T10:00:00Z', '0x7f00000000ff')), base), 'preexisting');
  // cambia una data con l'ora in una riga del blocco ⇒ mai «già presente»
  assert.notStrictEqual(kind(entry(diff('0x1234', '2024-01-02T10:00:00Z', '0x7f0000000001')), base), 'preexisting');
  // TAP: messaggio su più righe nel blocco «error: |-»
  const tm = v => tapOut({ name: 'cfg', error: ['Expected values to be strictly deep-equal:', '+ actual - expected', '', '  {', `+   port: ${v},`, '-   port: 8080,', "    host: 'localhost'", '  }'], keys: '' });
  assert.strictEqual(kind(entry(tm(8081)), entry(tm(8082))), 'new');
  assert.strictEqual(kind(entry(tm(8081)), entry(tm(8081))), 'preexisting');
  // pytest: diff su più righe E
  const pd = v => pytestOut('test_cfg', ["AssertionError: assert {'port': 8080} == {'port': " + v + '}', '  Differing items:', `  {'port': 8080} != {'port': ${v}}`, '  Full diff:', `  - {'port': ${v}}`, "  + {'port': 8080}"]);
  assert.strictEqual(kind(entry(pd(81)), entry(pd(82))), 'new');
});

// ---------- 12, 15: l'estensione intera (git vero, VS Code e Claude finti, node --test vero, DEV simulato) ----------
const lastModel = f => f.posted.filter(m => m.type === 'model').pop().data;
const MASK_TEST = "const test = require('node:test'); const assert = require('node:assert/strict');\ntest('mask', () => { assert.equal(require('./mask'), '0xFFFF'); });\ntest('adds', () => { assert.equal(1 + 1, 2); });\n";
function setup(t) {
  noTestCtx(t);
  const root = tmp(null);
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'mask.js'), "module.exports = '0x1234';\n");
  fs.writeFileSync(path.join(repo, 't.test.js'), MASK_TEST);
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const f = fakeVscode(repo, []);
  Object.assign(f.vscode._config, { autoTests: true, autoMerge: true, autoFixTests: true });
  const outText = [];
  f.vscode.window.createOutputChannel = () => ({ appendLine: l => outText.push(String(l) + '\n'), append: l => outText.push(String(l)), show() {}, dispose() {} });
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? f.vscode : orig.call(this, req, ...rest); };
  delete require.cache[require.resolve('../extension.js')];
  const ext = require('../extension.js');
  const subs = [];
  ext.activate({ subscriptions: subs, extensionUri: f.vscode.Uri.file(path.join(__dirname, '..')), globalState: { get: (k, d) => d, update: async () => {} } });
  t.after(() => { try { ext.deactivate(); } catch { /* finto */ } for (const s of subs) { try { s.dispose(); } catch { /* finto */ } } Module._load = orig; for (const x of f.terminals) try { x.dispose(); } catch { /* chiuso */ } });
  t.after(() => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* temporanea */ } });
  const refresh = () => f.vscode._cmds['maatStudio.refresh']();
  const status = (wt, s) => fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify(s));
  // DEV simulato, innocuo: scrive ambiente e commit pubblicato su un file
  const log = path.join(root, 'pubblicati.txt');
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + ' ' + require('child_process').execSync('git rev-parse HEAD', { encoding: 'utf8' }))" "${log.replace(/\\/g, '/')}"`;
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const task = id => lastModel(f).projects[0].tasks.find(x => x.id === id);
  const wait = async (ok, what, n = 900) => { for (let i = 0; i < n && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  const said = () => f.terminals.flatMap(x => x.sent).filter(x => /I test di questa task sono rossi/.test(x));
  return { root, repo, f, refresh, status, cmd, pubs, task, wait, said, out: () => outText.join('') };
}
async function start(E) {
  await S.saveSettings(E.repo, { testCommand: `"${process.execPath.replace(/\\/g, '/')}" --test t.test.js` });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: E.cmd, url: '' } });
  await E.refresh();
}
async function taskWith(E, title, mask) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go' } });
  const T = lastModel(E.f).projects[0].tasks.find(x => x.title === title);
  E.status(T.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  fs.writeFileSync(path.join(T.worktree, 'lavoro.txt'), title + '\n');
  if (mask) fs.writeFileSync(path.join(T.worktree, 'mask.js'), `module.exports = '${mask}';\n`);
  E.status(T.worktree, { step: 'done', state: 'done' });
  await E.refresh();
  return T;
}
const verdictOf = T => { try { return JSON.parse(fs.readFileSync(path.join(T.worktree, '.maat', 'studio', 'test-verdict.json'), 'utf8')); } catch { return null; } };
const stopped = T => () => { const v = verdictOf(T); return !!(v && v.kind && v.kind !== 'preexisting'); };
async function outcome(E, T, settled) {
  await E.wait(() => E.task(T.id).st === 'merged' || settled(), 'un esito: unita o fermata');
  if (E.task(T.id).st === 'merged') { for (let i = 0; i < 400 && !E.pubs().length; i++) await sleep(50); }
  await sleep(1500); await E.refresh();
  return { merged: E.task(T.id).st === 'merged', pubs: E.pubs(), head: sh(E.repo, 'rev-parse', 'main') };
}

test('195-15 la riproduzione dell\'audit nel flusso vero: 0x1234 sul ramo, 0x5678 con la task ⇒ niente unione né DEV automatici, «della task», giro di correzione', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  const head = sh(E.repo, 'rev-parse', 'main');
  const T = await taskWith(E, 'Maschera', '0x5678');
  const res = await outcome(E, T, stopped(T));
  assert.deepStrictEqual({ merged: res.merged, pubs: res.pubs, moved: res.head !== head }, { merged: false, pubs: [], moved: false }, 'la task con un altro valore nello stesso test è stata unita e/o pubblicata su DEV\n' + E.out().slice(-3000));
  const v = verdictOf(T);
  assert.strictEqual(v.kind, 'new', JSON.stringify(v));
  assert.strictEqual(v.sig, FX.SIG_VERSION, 'il verdetto porta la versione delle firme');
  assert.ok(v.fresh.some(x => /^mask: errore diverso da quello sul ramo di riferimento/.test(x)), JSON.stringify(v.fresh));
  await E.wait(() => E.said().length > 0, 'giro di correzione chiesto a Claude');
  assert.match(E.said()[0], /mask: errore diverso/);
  // Claude non cambia niente: ancora nessuna unione, nessun DEV
  E.status(T.worktree, { step: 'plan', state: 'running' }); await E.refresh();
  E.status(T.worktree, { step: 'done', state: 'done' }); await E.refresh();
  for (let i = 0; i < 60; i++) { await sleep(100); await E.refresh(); assert.ok(E.task(T.id).st !== 'merged' && !E.pubs().length, 'unita o pubblicata dopo un giro senza modifiche'); }
  assert.strictEqual(sh(E.repo, 'rev-parse', 'main'), head);
  assert.strictEqual(fs.readFileSync(path.join(E.repo, 'mask.js'), 'utf8'), "module.exports = '0x1234';\n", 'il ramo non è stato toccato');
});

test('195-12 rossi identici e davvero già presenti (node --test vero) ⇒ unione e DEV automatici, nessun giro', { timeout: 240000 }, async t => {
  const E = setup(t);
  await start(E);
  assert.notStrictEqual(spawnSync(process.execPath, ['--test', 't.test.js'], { cwd: E.repo, encoding: 'utf8' }).status, 0, 'precondizione: il ramo è rosso');
  const T = await taskWith(E, 'Etichette', null);
  const res = await outcome(E, T, stopped(T));
  assert.strictEqual(res.merged, true, JSON.stringify(verdictOf(T)) + '\n' + E.out().slice(-3000));
  assert.match(E.out(), /Esito del confronto: gli stessi test falliscono anche su main/);
  await E.wait(() => E.pubs().length === 1, 'DEV pubblicato: ' + E.pubs().join(' | '));
  assert.strictEqual(E.pubs()[0], `dev ${res.head}`, 'su DEV il commit unito');
  assert.deepStrictEqual(E.said(), [], 'nessun giro di correzione per rossi già presenti');
  assert.ok(fs.existsSync(path.join(E.repo, 'lavoro.txt')));
});

// ---------- revisione, ciclo 1 ----------
// node --test vero su due cartelle (ramo, task) con gli stessi test: l'esito di classify
async function realPair(t, tests, base, task, reporter) {
  const mk = files => { const d = tmp(t, 'maat-195-a-r1-'); for (const [f, c] of Object.entries({ ...tests, ...files })) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); } return d; };
  const run = async d => { const r = await S.runCommand(d, `"${process.execPath}" --test --test-reporter=${reporter} test/*.test.js`); return { name: 'Test', ...r, ...S.countsOf(r) }; };
  const b = await run(mk(base)), k = await run(mk(task));
  return AT.classify([k], [b]);
}

test('195-R1-1 indirizzi e registri dentro un valore (fra apici o riga d\'asserzione) restano: mai «già presente»', { timeout: 120000 }, async t => {
  const n = FX.sigNormalizer(null);
  for (const [a, b] of [["'pc=0x12'", "'pc=0x34'"], ["actual: 'pc=0x0102 sp=0xfffe'", "actual: 'pc=0x0104 sp=0xfffe'"], ["+ 'ptr 0xc012345678'", "+ 'ptr 0xc0abcdef01'"], ["bad repr 'Foo at 0x123456>'", "bad repr 'Foo at 0x999999>'"], ['Error: got "<MagicMock id=\'1234567\'>"', 'Error: got "<MagicMock id=\'7654321\'>"']]) assert.notStrictEqual(n(a), n(b), `${a} ≠ ${b}`);
  // i registri si tolgono solo nella riga del segnale di un panic
  assert.notStrictEqual(n('bad register sp=0x10'), n('bad register sp=0x20'));
  assert.strictEqual(n('[signal SIGSEGV: segmentation violation code=0x1 addr=0x0 pc=0x4a2b3c]'), n('[signal SIGSEGV: segmentation violation code=0x1 addr=0x0 pc=0x4a9f00]'));
  const regs = v => tapOut({ name: 'regs', error: ['Expected values to be strictly equal:', '+ actual - expected', '', `+ '${v}'`, "- 'pc=0x0100 sp=0xfffe'"], keys: `expected: 'pc=0x0100 sp=0xfffe'\nactual: '${v}'` });
  assert.strictEqual(kind(entry(regs('pc=0x0104 sp=0xfffe')), entry(regs('pc=0x0102 sp=0xfffe'))), 'new');
  noTestCtx(t);
  const T = { 'test/cpu.test.js': "const test=require('node:test');const assert=require('node:assert');test('cpu state',()=>{assert.strictEqual(require('../cpu')(),'pc=0x10');});\n" };
  for (const rep of ['tap', 'spec']) {
    const v = await realPair(t, T, { 'cpu.js': "module.exports=()=>'pc=0x12';" }, { 'cpu.js': "module.exports=()=>'pc=0x34';" }, rep);
    assert.strictEqual(v.kind, 'new', rep + JSON.stringify(v));
  }
});

test('195-R1-2 un orario in testa a un messaggio o una durata in coda: mai «già presente» (incerto)', { timeout: 120000 }, async t => {
  for (const [a, b] of [
    [jestOut('book', ['10:00:00 is already booked']), jestOut('book', ['11:30:00 is already booked'])],
    [jestOut('book', ['[10:00:00] already booked']), jestOut('book', ['[23:59:59] already booked'])],
    [jestOut('book', ['2024-01-01 10:00:00 already booked']), jestOut('book', ['2030-12-31 23:59:59 already booked'])],
    [jestOut('book', ['retry window too short (500ms)']), jestOut('book', ['retry window too short (5s)'])],
    [goOut('TestSlot', ['10:00:00 is busy']), goOut('TestSlot', ['11:30:00 is busy'])],
    [pytestOut('test_slot', ['10:00:00 overlaps']), pytestOut('test_slot', ['11:00:00 overlaps'])],
  ]) assert.strictEqual(kind(entry(b), entry(a)), 'uncertain', a.split('\n').find(l => /:00|ms\)/.test(l)));
  noTestCtx(t);
  const T = { 'test/b.test.js': "const test=require('node:test');test('book',()=>{require('../slot')();});\n" };
  for (const rep of ['tap', 'spec']) {
    const v = await realPair(t, T, { 'slot.js': "module.exports=()=>{throw new Error('slot taken:\\n10:00:00 by alice')};" }, { 'slot.js': "module.exports=()=>{throw new Error('slot taken:\\n11:30:00 by alice')};" }, rep);
    assert.strictEqual(v.kind, 'uncertain', rep + JSON.stringify(v));
  }
});

test('195-R1-3 rossi solo righe di file o di pacchetto (go che non compila, vitest che non carica il file): mai «già presente»', () => {
  const goBuild = e => ['# example.com/shop [example.com/shop.test]', `./cart.go:5:2: ${e}`, 'FAIL\texample.com/shop [build failed]', 'FAIL'].join('\n');
  assert.notStrictEqual(kind(entry(goBuild('cannot use x (variable of type int) as string value')), entry(goBuild('undefined: foo'))), 'preexisting');
  assert.notStrictEqual(kind(entry(goBuild('undefined: foo')), entry(goBuild('undefined: foo'))), 'preexisting', 'nessun dettaglio confrontabile');
  const vt = e => [' ❯ src/a.test.js (0 test)', '', '⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯', '', ' FAIL  src/a.test.js [ src/a.test.js ]', e, ' ❯ src/a.test.js:1:1', '', '⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯', '', ' Test Files  1 failed | 1 passed (2)', '      Tests  3 passed (3)'].join('\n');
  assert.strictEqual(kind(entry(vt('SyntaxError: Unexpected token )')), entry(vt("Error: Cannot find module './missing'"))), 'new');
  assert.strictEqual(kind(entry(vt('SyntaxError: Unexpected token )')), entry(vt('SyntaxError: Unexpected token )'))), 'preexisting');
  // e con il confronto per difetto: nomi di soli file, firme di file da entrambe le parti ⇒ incerto
  const only = { name: 'Test', ok: false, code: 1, tail: '', names: ['src/a.test.js'], namesFull: true, sigs: { 'src/a.test.js': { v: FX.SIG_VERSION, file: true } }, sigsFull: true };
  assert.strictEqual(kind(only, only), 'uncertain');
});

test('195-R1-4 test omonimi in file diversi (ramo rosso in a, task rossa in b): mai «già presente»', { timeout: 120000 }, async t => {
  noTestCtx(t);
  const hT = n => `const test=require('node:test');const assert=require('node:assert');test('handles empty input',()=>{assert.strictEqual(require('../${n}')(''),0);});\n`;
  const T = { 'test/a.test.js': hT('a'), 'test/b.test.js': hT('b') };
  for (const rep of ['tap', 'spec']) {
    const v = await realPair(t, T, { 'a.js': 'module.exports=()=>1;', 'b.js': 'module.exports=()=>0;' }, { 'a.js': 'module.exports=()=>0;', 'b.js': 'module.exports=()=>1;' }, rep);
    assert.notStrictEqual(v.kind, 'preexisting', rep + JSON.stringify(v));
    // lo stesso file rosso da entrambe le parti resta «già presente»
    const same = await realPair(t, T, { 'a.js': 'module.exports=()=>1;', 'b.js': 'module.exports=()=>0;' }, { 'a.js': 'module.exports=()=>1;', 'b.js': 'module.exports=()=>0;' }, rep);
    assert.strictEqual(same.kind, 'preexisting', rep + JSON.stringify(same));
  }
  // jest: lo stesso nome e messaggio, lo stack in un altro file
  const j = f => jestOut('total', ['Error: boom']).replace('/w/src/cart.test.js', `/w/src/${f}`);
  assert.notStrictEqual(kind(entry(j('b.test.js')), entry(j('cart.test.js'))), 'preexisting');
});

// ---------- revisione, ciclo 2 ----------
// la classe: l'impronta stretta toglie solo ciò che ha una prova di struttura (stack nella forma completa, riquadri di
// codice veri, intestazioni del runner); un nome rosso senza un file che lo distingua da un omonimo non è mai «già presente»
const SRC = "module.exports=v=>{ if (v) throw new Error('invalid total'); };";
const hEmpty = v => `const test=require('node:test');const total=require('../src');\ntest('handles empty input',()=>total(${v}));\n`;
const hSlow = slow => `const test=require('node:test');test('handles empty input',{timeout:150},()=>new Promise(r=>setTimeout(r,${slow ? 2000 : 1})));\n`;

test('195-R2-1 omonimi in file diversi anche con l\'errore nel codice provato o col tempo scaduto (spec e TAP): mai «già presente»', { timeout: 180000 }, async t => {
  noTestCtx(t);
  for (const rep of ['tap', 'spec']) {
    // l'errore nasce in src.js: lo stesso punto dello stack da entrambe le parti, il file del test no
    const v = await realPair(t, { 'src.js': SRC }, { 'test/a.test.js': hEmpty(1), 'test/b.test.js': hEmpty(0) }, { 'test/a.test.js': hEmpty(0), 'test/b.test.js': hEmpty(1) }, rep);
    assert.strictEqual(v.kind, 'new', rep + JSON.stringify(v));
    assert.ok(v.fresh.some(x => /b\.test\.js/.test(x) && /a\.test\.js/.test(x)), rep + JSON.stringify(v.fresh));
    const to = await realPair(t, {}, { 'test/a.test.js': hSlow(1), 'test/b.test.js': hSlow(0) }, { 'test/a.test.js': hSlow(0), 'test/b.test.js': hSlow(1) }, rep);
    assert.strictEqual(to.kind, 'new', rep + JSON.stringify(to));
    // lo stesso rosso, nello stesso file, da entrambe le parti: ancora «già presente» (anche con l'omonimo che passa)
    const same = await realPair(t, { 'src.js': SRC, 'test/a.test.js': hEmpty(1), 'test/b.test.js': hEmpty(0) }, {}, {}, rep);
    assert.strictEqual(same.kind, 'preexisting', rep + JSON.stringify(same));
  }
  // jest: «FAIL file» sopra i blocchi; lo stesso nome, messaggio e stack (in src/total.js) sotto un altro file di test
  const jt = f => ['FAIL ' + f, '  ● handles empty input', '', '    Error: invalid total', '', '      at total (/w/src/total.js:1:34)', '', 'Test Suites: 1 failed, 1 passed, 2 total', 'Tests:       1 failed, 1 passed, 2 total'].join('\n');
  assert.strictEqual(kind(entry(jt('src/b.test.js')), entry(jt('src/a.test.js'))), 'new');
  assert.strictEqual(kind(entry(jt('src/a.test.js')), entry(jt('src/a.test.js'))), 'preexisting');
  // go: lo stesso test in due pacchetti (il pacchetto sotto i suoi blocchi)
  const gp = p => ['--- FAIL: TestEmpty (0.00s)', '    total_test.go:9: invalid total', 'FAIL', `FAIL\texample.com/${p}\t0.01s`, `ok  \texample.com/${p === 'a' ? 'b' : 'a'}\t0.01s`].join('\n');
  assert.strictEqual(kind(entry(gp('b')), entry(gp('a'))), 'new');
  assert.strictEqual(kind(entry(gp('a')), entry(gp('a'))), 'preexisting');
  // senza file (spec senza il riepilogo): il nome compare anche fra i passati ⇒ non si sa quale sia rosso
  const nofile = ['✖ handles empty input (1.2ms)', '  Error: invalid total', '      at module.exports (/w/src.js:1:34)', '', '✔ handles empty input (0.4ms)', 'ℹ tests 2', 'ℹ pass 1', 'ℹ fail 1'].join('\n');
  assert.strictEqual(kind(entry(nofile), entry(nofile)), 'uncertain');
  const tapNo = ['TAP version 13', 'not ok 1 - handles empty input', '  ---', "  error: 'invalid total'", '  ...', 'ok 2 - handles empty input', '1..2', '# tests 2', '# pass 1', '# fail 1'].join('\n');
  assert.strictEqual(kind(entry(tapNo), entry(tapNo)), 'uncertain');
  // file della task assente dal riferimento ma stesso nome in un'altra cartella: incerto, non «già presente»
  const ff = (f, ...s) => ({ name: 'Test', ok: false, code: 1, tail: '', names: ['x'], namesFull: true, sigs: { x: { v: FX.SIG_VERSION, h: 'h', l: 'l', s: 'e', ...(f ? { f } : {}) } }, sigsFull: true, ...s });
  // (ciclo 3) due percorsi relativi alla stessa radice, diversi: file diversi; il suffisso vale solo con una radice ignota
  assert.strictEqual(kind(ff(['pkg1/x.test.js']), ff(['pkg2/x.test.js'])), 'new');
  assert.strictEqual(kind(ff(['a.test.js']), ff(['lib/a.test.js'])), 'new');
  assert.strictEqual(kind(ff(['test/user.test.js']), ff(['packages/api/test/user.test.js'])), 'new');
  assert.strictEqual(kind(ff(['<dir>/a.test.js']), ff(['<dir>/lib/a.test.js'])), 'new');
  assert.strictEqual(kind(ff(['/srv/u/p/x.test.js']), ff(['/tmp/w/x.test.js'])), 'uncertain');
  assert.strictEqual(kind(ff(['/srv/u/p/lib/a.test.js']), ff(['lib/a.test.js'])), 'preexisting');
  assert.strictEqual(kind(ff(['x.test.js']), ff(['<dir>/x.test.js'])), 'preexisting');
  assert.strictEqual(kind(ff(['a.test.js']), ff(null)), 'uncertain');
  assert.strictEqual(kind(ff(['a.test.js']), ff(['a.test.js', 'b.test.js'])), 'preexisting');
});

test('195-R2-2 righe del messaggio con la forma di uno stack o di un riquadro («at …», «3 | x», tabelle): restano', { timeout: 180000 }, async t => {
  noTestCtx(t);
  const T = { 'test/v.test.js': "const test=require('node:test');test('validates',()=>{require('../p')()});\n" };
  for (const [a, b] of [['validation failed\\nat index 3', 'validation failed\\nat index 5'], ['bad row:\\n3 | x', 'bad row:\\n5 | x'], ['table:\\n| a | 3 |', 'table:\\n| a | 5 |']]) {
    for (const rep of ['tap', 'spec']) {
      const v = await realPair(t, T, { 'p.js': `module.exports=()=>{throw new Error('${a}')}` }, { 'p.js': `module.exports=()=>{throw new Error('${b}')}` }, rep);
      assert.notStrictEqual(v.kind, 'preexisting', `${rep} ${a}: ${JSON.stringify(v)}`);
    }
  }
  // jest, lo stesso nel blocco
  const j = i => jestOut('validates', ['Error: validation failed', `at index ${i}`]);
  assert.strictEqual(kind(entry(j(5)), entry(j(3))), 'new');
  // i riquadri veri restano fuori: jest (segno «^») e vitest (dopo «❯ file:N:N», o col segno), righe spostate ⇒ già presente
  const vt = line => [` FAIL  src/cart.test.js > cart > total`, 'AssertionError: expected 4 to be 5 // Object.is equality', '', ` ❯ src/cart.test.js:${line}:15`, `    ${line - 1}| test('total', () => {`, `    ${line}|   expect(total()).toBe(5)`, '       |               ^', `    ${line + 1}| })`, '', '⎯⎯⎯⎯[1/1]⎯', '', ' Test Files  1 failed (1)', '      Tests  1 failed (1)'].join('\n');
  assert.strictEqual(kind(entry(vt(30)), entry(vt(12))), 'preexisting');
  assert.strictEqual(kind(entry(jestOut('total', ['Error: boom'], { line: 40 })), entry(jestOut('total', ['Error: boom'], { line: 12 }))), 'preexisting');
  // righe numerate non consecutive o senza segno né posizione: messaggio
  const blk = rows => { const q = FX.sigParser({}); for (const l of ['✖ x (1ms)', ...rows.map(r => '  ' + r)]) q.line(l); return q.done().blocks.get('n:x')[0].h; };
  assert.notStrictEqual(blk(['Error: bad', '3 | x', '9 | y']), blk(['Error: bad', '4 | x', '9 | y']));
  assert.notStrictEqual(blk(['Error: bad', '5 | x', '3 | y', '  |   ^']), blk(['Error: bad', '6 | x', '3 | y', '  |   ^']), 'numeri non crescenti');
  // (ciclo 3) i riquadri si tolgono solo nei blocchi di jest (con lo stack subito sotto) e di vitest; con spec restano
  assert.notStrictEqual(blk(['Error: bad', '> 3 | x', '  |   ^']), blk(['Error: bad', '> 7 | x', '  |   ^']));
  const jb = rows => { const q = FX.sigParser({}); for (const l of ['FAIL src/a.test.js', '  ● x', ...rows.map(r => '    ' + r)]) q.line(l); return q.done().blocks.get('n:x')[0].h; };
  assert.strictEqual(jb(['Error: bad', '> 3 | x', '  |   ^', 'at Object.<anonymous> (src/a.test.js:3:1)']), jb(['Error: bad', '> 7 | x', '  |   ^', 'at Object.<anonymous> (src/a.test.js:7:1)']));
  assert.strictEqual(jb(['Error: bad', '10 | a', '> 12 | x', '  |   ^', '13 | y', 'at Object.<anonymous> (src/a.test.js:12:1)']), jb(['Error: bad', '20 | a', '> 22 | x', '  |   ^', '23 | y', 'at Object.<anonymous> (src/a.test.js:22:1)']));
  // le forme vere dello stack restano fuori, anche con spazi nel percorso
  assert.strictEqual(blk(['Error: bad', 'at f (D:\\Lavori\\Nome Cognome\\w\\a.js:3:5)', 'at async g (file:///w/b.mjs:1:2)', 'at new Promise (<anonymous>)', 'at /w/c.js:3:4']), blk(['Error: bad', 'at f (D:\\Lavori\\Nome Cognome\\w\\a.js:9:9)', 'at async g (file:///w/b.mjs:7:7)', 'at /w/c.js:8:8']));
  assert.notStrictEqual(blk(['Error: bad', 'at 10:20:30']), blk(['Error: bad', 'at 10:20:31']));
});

test('195-R2-3 posizioni dentro il testo del messaggio: solo nell\'impronta larga (incerto), lo stesso verdetto con TAP e spec', { timeout: 180000 }, async t => {
  noTestCtx(t);
  const T = { 'test/p.test.js': "const test=require('node:test');test('parses',()=>{require('../p')()});\n" };
  for (const [a, b] of [["new SyntaxError('Unexpected token at input.js:3:5')", "new SyntaxError('Unexpected token at input.js:7:1')"], ["new Error('lint failed:\\nmain.go:3: unused variable x')", "new Error('lint failed:\\nmain.go:4: unused variable x')"]]) {
    for (const rep of ['tap', 'spec']) {
      const v = await realPair(t, T, { 'p.js': `module.exports=()=>{throw ${a}}` }, { 'p.js': `module.exports=()=>{throw ${b}}` }, rep);
      assert.strictEqual(v.kind, 'uncertain', `${rep} ${a}: ${JSON.stringify(v)}`);
      const same = await realPair(t, T, { 'p.js': `module.exports=()=>{throw ${a}}` }, { 'p.js': `module.exports=()=>{throw ${a}}` }, rep);
      assert.strictEqual(same.kind, 'preexisting', `${rep} ${a}: ${JSON.stringify(same)}`);
    }
  }
  const n = FX.sigNormalizer(null);
  assert.notStrictEqual(n('Error: bad token (src/a.js:3:5)'), n('Error: bad token (src/a.js:7:1)'));
  assert.notStrictEqual(n('SyntaxError: invalid syntax (shop.py, line 3)'), n('SyntaxError: invalid syntax (shop.py, line 4)'));
  // le intestazioni restano tolte: «File "…", line N, in f»
  // (ciclo 3) una riga fatta solo di «file:N» è un elenco di posizioni del messaggio: resta (solo la larga la toglie)
  assert.notStrictEqual(n('src/routes.js:3'), n('src/routes.js:7'));
  assert.strictEqual(n('File "/w/shop.py", line 3, in total'), n('File "/w/shop.py", line 9, in total'));
});

test('195-R2-4 Mock e indirizzi solo nella forma esatta degli oggetti del linguaggio', () => {
  const n = FX.sigNormalizer(null);
  assert.notStrictEqual(n("Error: got <OrderMock id='100001'>"), n("Error: got <OrderMock id='100002'>"));
  assert.notStrictEqual(n("Error: got <Mock id='100001'>"), n("Error: got <Mock id='100002'>"), 'un id() vero ha più cifre');
  assert.notStrictEqual(n('Error: got <Foo at 0x123456>'), n('Error: got <Foo at 0x654321>'));
  assert.strictEqual(n("Actual: <MagicMock name='send' id='140234567890123'>"), n("Actual: <MagicMock name='send' id='140234560000001'>"));
  assert.strictEqual(n("Actual: <NonCallableMagicMock spec='Order' id='140234567890123'>"), n("Actual: <NonCallableMagicMock spec='Order' id='140299999999999'>"));
  assert.strictEqual(n('where 4 = <shop.Cart object at 0x7f3a2b1c4d50>'), n('where 4 = <shop.Cart object at 0x7f3a2b9e0010>'));
  // il registro fuori dalla riga del segnale: resta
  assert.notStrictEqual(n('[signal note] pc=0x10'), n('[signal note] pc=0x20'));
});

// ---------- revisione, ciclo 3 ----------
// come realPair, con la task in una sottocartella dal nome scelto (spazi, parentesi, Unicode) e il ramo in una cartella semplice
async function realPairIn(t, sub, base, task, reporter, cmd = null) {
  const mk = (files, s) => { let d = tmp(t, 'maat-195-a-r3-'); if (s) { d = path.join(d, s); fs.mkdirSync(d); } for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); } return d; };
  const run = async d => { const r = await S.runCommand(d, cmd || `"${process.execPath}" --test --test-reporter=${reporter}`); return { name: 'Test', ...r, ...S.countsOf(r) }; };
  const b = await run(mk(base, '')), k = await run(mk(task, sub));
  return AT.classify([k], [b]);
}
const H3 = "const test=require('node:test');const total=require('./src');\n";

test('195-R3-1 la stessa riga rossa con la task in una cartella con spazi, parentesi o lettere non latine: ancora «già presente»', { timeout: 240000 }, async t => {
  noTestCtx(t);
  const F = { 'src.js': SRC, 't.test.js': H3 + "test('handles input',()=>total(1));\ntest('ok',()=>total(0));\n" };
  for (const sub of ['Progetto 2024', 'Progetto (2024)', 'Lavori «nuovi» (copia) 東京']) {
    for (const rep of ['tap', 'spec']) {
      const v = await realPairIn(t, sub, F, F, rep);
      assert.strictEqual(v.kind, 'preexisting', `${rep} ${sub}: ${JSON.stringify(v)}`);
    }
  }
  // jest, con le cartelle di lavoro di Windows e POSIX (spazi, parentesi): il file del primo punto dello stack è lo stesso
  const jt = (d, sep = '/') => ['FAIL src/a.test.js', '  ● sum › adds', '', '    expect(received).toBe(expected) // Object.is equality', '', '    Expected: 4', '    Received: 3', '',
    "      3 | test('adds', () => {", '    > 4 |   expect(sum(1, 2)).toBe(4);', '        |                     ^', '      5 | });', '',
    `      at Object.toBe (${d}${sep}src${sep}a.test.js:4:21)`, '', 'Test Suites: 1 failed, 1 total', 'Tests:       1 failed, 1 passed, 2 total'].join('\n');
  const B = '/tmp/maat-studio-insieme-1-ab';
  for (const [d, sep] of [['/srv/u/My Projects/app', '/'], ['/srv/u/app (2)', '/'], ['D:\\Lavori\\Mario Rossi\\app (old)', '\\']]) {
    assert.strictEqual(kind(entry(jt(d, sep), { dir: d }), entry(jt(B), { dir: B })), 'preexisting', d);
  }
  // le righe di stack riconosciute, con ogni percorso; quelle del messaggio no
  const blk = rows => { const q = FX.sigParser({}); for (const l of ['✖ x (1ms)', ...rows.map(r => '  ' + r)]) q.line(l); return q.done().blocks.get('n:x')[0].h; };
  const top = 'at f (/w/a.js:1:1)', base = blk(['Error: bad', top]);
  for (const s of ['at f (/srv/u/Progetto (2024)/src.js:1:30)', 'at /srv/u/My Projects/a.js:3:4', 'at async Promise.all (index 3)', 'at eval (eval at load (/w/src.js:4:3), <anonymous>:1:1)',
    'at f (C:\\Lavori\\Nome Cognome\\app (2)\\a.ts:1:2)', 'at file:///srv/u/東京/a.mjs:1:2', 'at new Promise (<anonymous>)', 'at Object.<anonymous> (src/a.test.js:4:21)']) {
    assert.strictEqual(blk(['Error: bad', top, s]), base, s);
  }
  for (const s of ['at config.yaml:3:5', 'at 10:20:30', 'at index 3', 'at row (3)']) assert.notStrictEqual(blk(['Error: bad', top, s]), base, s);
});

test('195-R3-2 omonimi in file diversi con lo stesso nome base (a.test.js e lib/a.test.js): mai «già presente»', { timeout: 180000 }, async t => {
  noTestCtx(t);
  const T = (p, x) => H3.replace('./src', p) + `test('handles input',()=>total(${x}));\n`;
  const F = (a, b) => ({ 'src.js': SRC, 'a.test.js': T('./src', a), 'lib/a.test.js': T('../src', b) });
  for (const rep of ['tap', 'spec']) {
    assert.strictEqual((await realPairIn(t, '', F(1, 0), F(0, 1), rep)).kind, 'new', rep);
    assert.strictEqual((await realPairIn(t, '', F(1, 0), F(1, 0), rep)).kind, 'preexisting', rep);
  }
});

test('195-R3-3 omonimi nello stesso file: scambiati mai «già presente», identici sì', { timeout: 180000 }, async t => {
  noTestCtx(t);
  const F = (a, b) => ({ 'src.js': SRC, 't.test.js': H3 + `test('handles input',()=>total(${a}));\n\n\ntest('handles input',()=>total(${b}));\n` });
  for (const rep of ['tap', 'spec']) {
    assert.notStrictEqual((await realPairIn(t, '', F(1, 0), F(0, 1), rep)).kind, 'preexisting', rep);
    assert.strictEqual((await realPairIn(t, '', F(1, 0), F(1, 0), rep)).kind, 'preexisting', rep);
  }
  // jest (verboso): un omonimo passato sotto lo stesso file ⇒ non si sa quale sia rosso; in un altro file sì
  const jv = (pf, nm = 'adds') => [`${pf} src/a.test.js`, `    ✓ ${nm} (1 ms)`, '    ✕ adds (2 ms)', '', '  ● adds', '', '    Error: boom', '', '      at Object.<anonymous> (src/a.test.js:4:21)', '', 'Tests:       1 failed, 1 passed, 2 total'].join('\n');
  assert.strictEqual(kind(entry(jv('FAIL')), entry(jv('FAIL'))), 'uncertain');
  assert.strictEqual(kind(entry(jv('FAIL', 'other')), entry(jv('FAIL', 'other'))), 'preexisting');
});

test('195-R3-4 riquadri di codice solo dove li stampano jest e vitest: nel testo di un errore restano', { timeout: 180000 }, async t => {
  noTestCtx(t);
  const one = v => ({ 'p.js': `module.exports=()=>{throw new Error('Unexpected token (2:7)\\n  1 | a: 1\\n> 2 | port: ${v}\\n    |       ^')}`, 't.test.js': "const test=require('node:test');test('cfg',()=>{require('./p')()});\n" });
  for (const rep of ['tap', 'spec']) assert.notStrictEqual((await realPairIn(t, '', one('abc'), one('xyz'), rep)).kind, 'preexisting', rep);
  // jest: un riquadro senza «^» (colonna ignota) ma con la riga «>» e lo stack sotto: righe spostate ⇒ già presente
  const jf = (l, code = 'expect(x).toBe(y);') => ['FAIL src/a.test.js', '  ● adds', '', '    Error: boom', '', `      ${l} |   test('adds', () => {`, `    > ${l + 1} |     ${code}`, '', `      at Object.<anonymous> (src/a.test.js:${l + 1}:5)`, '', 'Tests:       1 failed, 1 total'].join('\n');
  assert.strictEqual(kind(entry(jf(30)), entry(jf(3))), 'preexisting');
  // un riquadro nel messaggio di jest, senza lo stack subito sotto: resta
  const jm = v => ['FAIL src/a.test.js', '  ● cfg', '', '    SyntaxError: Unexpected token (2:7)', '', '      1 | a: 1', `    > 2 | port: ${v}`, '        |       ^', '', '    Something else', '', 'Tests:       1 failed, 1 total'].join('\n');
  assert.notStrictEqual(kind(entry(jm('xyz')), entry(jm('abc'))), 'preexisting');
});

test('195-R3-5 posizioni e rappresentazioni nel messaggio: restano dove non sono strutturali', { timeout: 180000 }, async t => {
  noTestCtx(t);
  const one = msg => ({ 'p.js': `module.exports=()=>{throw new Error('${msg}')}`, 't.test.js': "const test=require('node:test');test('m',()=>{require('./p')()});\n" });
  for (const [a, b] of [['duplicate definitions:\\nsrc/routes.js:3\\nsrc/routes.js:40', 'duplicate definitions:\\nsrc/routes.js:7\\nsrc/routes.js:40'],
    ['bad entry <Symbol main at 0x00401000>', 'bad entry <Symbol main at 0x00402000>']]) {
    for (const rep of ['tap', 'spec']) assert.notStrictEqual((await realPairIn(t, '', one(a), one(b), rep)).kind, 'preexisting', `${rep} ${a}`);
  }
  const n = FX.sigNormalizer(null);
  // gli oggetti di CPython restano tolti
  assert.strictEqual(n('<generator object gen at 0x7f3a2b1c4d50>'), n('<generator object gen at 0x7f3a2b9e0010>'));
  assert.strictEqual(n('<bound method Cart.total of <shop.Cart object at 0x7f3a2b1c4d50>>'), n('<bound method Cart.total of <shop.Cart object at 0x7f00000e0010>>'));
});

// ---------- revisione, ciclo 4 ----------
// node --test vero con un comando qualsiasi ({node}: questo node), ramo e task in due cartelle
async function realCmd(t, base, task, cmd) {
  const mk = files => { const d = tmp(t, 'maat-195-a-r4-'); for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); } return d; };
  const run = async d => { const r = await S.runCommand(d, cmd.replace(/\{node\}/g, `"${process.execPath}"`)); return { name: 'Test', ...r, ...S.countsOf(r) }; };
  const b = await run(mk(base)), k = await run(mk(task));
  return AT.classify([k], [b]);
}
// un monorepo: lo stesso comando esegue node --test in packages/a e poi in packages/b (stessi file, stessi percorsi relativi)
const MONO_RUN = "const {spawnSync}=require('child_process');let r=0;for(const p of ['a','b']){const x=spawnSync(process.execPath,['--test','--test-reporter='+process.argv[2]],{cwd:require('path').join(__dirname,'packages',p),stdio:'inherit'});if(x.status)r=1;}process.exit(r);\n";
const mono = red => {
  const o = { 'run.js': MONO_RUN };
  for (const p of ['a', 'b']) {
    o[`packages/${p}/index.js`] = `module.exports=()=>{ if (${p === red || red === 'ab'}) throw new Error('invalid total'); };\n`;
    o[`packages/${p}/test/index.test.js`] = "const test=require('node:test');const total=require('../index');\ntest('totals',()=>total());\n";
  }
  return o;
};

test('195-R4-1 monorepo: lo stesso rosso in un altro pacchetto è un altro errore; nello stesso pacchetto resta «già presente»', { timeout: 240000 }, async t => {
  noTestCtx(t);
  for (const rep of ['spec', 'tap']) {
    const cmd = `{node} run.js ${rep}`;
    assert.strictEqual((await realCmd(t, mono('a'), mono('b'), cmd)).kind, 'new', rep);
    assert.strictEqual((await realCmd(t, mono('a'), mono('a'), cmd)).kind, 'preexisting', rep);
    // rossi in entrambi i pacchetti, identici: due falliti con un solo nome (regola dei conteggi, incerto), mai «della task»
    assert.notStrictEqual((await realCmd(t, mono('ab'), mono('ab'), cmd)).kind, 'new', rep);
  }
  // il primo punto dello stack: il percorso nella cartella di lavoro, non il solo nome del file; un'uscita salvata e
  // riletta senza la cartella (percorso assoluto) vale per suffisso
  const sp = (d, pkg) => ['✖ totals (1.2ms)', '  Error: invalid total', `      at module.exports (${d}/packages/${pkg}/index.js:1:45)`, `      at TestContext.<anonymous> (${d}/packages/${pkg}/test/index.test.js:2:29)`, '', 'ℹ tests 1', 'ℹ fail 1'].join('\n');
  const A = '/srv/u/app', B = '/srv/u/app-2';
  assert.strictEqual(kind(entry(sp(A, 'b'), { dir: A }), entry(sp(B, 'a'), { dir: B })), 'new');
  assert.strictEqual(kind(entry(sp(A, 'a'), { dir: A }), entry(sp(B, 'a'), { dir: B })), 'preexisting');
  const saved = { name: 'Test', ok: false, tail: sp(A, 'a'), failed: 1, names: ['totals'] };
  assert.strictEqual(kind(saved, entry(sp(B, 'a'), { dir: B })), 'preexisting');
  // radice ignota e un altro pacchetto: stesso nome di file, non si può dire ⇒ incerto
  assert.strictEqual(kind({ ...saved, tail: sp(A, 'b') }, entry(sp(B, 'a'), { dir: B })), 'uncertain');
  // più esecuzioni di node --test e un file relativo che nessun punto dello stack ancora: radice ignota, mai «stesso» per
  // il solo nome relativo
  const two = ['✖ totals (1.2ms)', "  'test timed out after 100ms'", 'ℹ tests 1', 'ℹ fail 1', '✔ ok (1ms)', 'ℹ tests 1', 'ℹ pass 1', '', '✖ failing tests:', '', 'test at test/index.test.js:2:1', '✖ totals (1.2ms)', "  'test timed out after 100ms'"].join('\n');
  const e2 = entry(two, { dir: A });
  assert.deepStrictEqual(e2.sigs.totals.f, ['?/test/index.test.js']);
  assert.strictEqual(kind(e2, entry(two, { dir: B })), 'uncertain');
});

test('195-R4-2 omonimi in un altro file: il test rosso spostato resta «già presente» (le posizioni contano solo nello stesso file)', { timeout: 240000 }, async t => {
  noTestCtx(t);
  const H = "const {describe,test}=require('node:test');const total=require('../src');\n";
  const homo = shift => ({ 'src.js': SRC, 'test/a.test.js': H + (shift ? "test('new one',()=>{});\n" : '') + "test('works',()=>total(1));\n", 'test/b.test.js': H + "test('works',()=>total(0));\n" });
  const suite = shift => ({ 'src.js': SRC, 'test/a.test.js': H + (shift ? '// nota\n' : '') + "test('login',()=>total(1));\n", 'test/b.test.js': H + "describe('login',()=>{test('ok',()=>total(0));});\n" });
  const added = add => ({ 'src.js': SRC, 'test/a.test.js': H + "test('works',()=>total(1));\n", 'test/b.test.js': H + (add ? "test('works',()=>total(0));\n" : "test('other',()=>total(0));\n") });
  const same = sw => ({ 'src.js': SRC, 'test/a.test.js': H + `test('works',()=>total(${sw ? 0 : 1}));\n\n\ntest('works',()=>total(${sw ? 1 : 0}));\n` });
  for (const rep of ['spec', 'tap']) {
    const cmd = `{node} --test --test-reporter=${rep}`;
    for (const [lab, f] of [['spostato', homo], ['suite omonima', suite], ['omonimo aggiunto', added]]) {
      const v = await realCmd(t, f(false), f(true), cmd);
      assert.strictEqual(v.kind, 'preexisting', `${rep} ${lab}: ${JSON.stringify(v)}`);
    }
    // omonimi nello stesso file, scambiati: mai «già presente»
    assert.notStrictEqual((await realCmd(t, same(false), same(true), cmd)).kind, 'preexisting', rep);
    assert.strictEqual((await realCmd(t, same(false), same(false), cmd)).kind, 'preexisting', rep);
  }
});

test('195-R4-3 jest: un riquadro di codice dentro il messaggio non è quello del test (resta); quello vero con le righe spostate sì', () => {
  const jmsg = (v, frame) => ['FAIL src/cfg.test.js', '  ● cfg › parses', '', '    SyntaxError: Unexpected token (2:7)', '', '      1 | a: 1', `    > 2 | port: ${v}`, '        |       ^', '',
    ...(frame ? ["      4 | test('parses', () => {", '    > 5 |   parse(src);', '        |   ^', ''] : []),
    '      at parse (src/parser.js:40:11)', '      at Object.<anonymous> (src/cfg.test.js:5:3)', '', 'Tests:       1 failed, 1 total'].join('\n');
  for (const frame of [false, true]) {
    assert.strictEqual(kind(entry(jmsg('xyz', frame)), entry(jmsg('abc', frame))), 'new', String(frame));
    assert.strictEqual(kind(entry(jmsg('abc', frame)), entry(jmsg('abc', frame))), 'preexisting', String(frame));
  }
  const jt = l => ['FAIL src/a.test.js', '  ● adds', '', '    expect(received).toBe(expected) // Object.is equality', '', '    Expected: 4', '    Received: 3', '',
    `      ${l - 1} | test('adds', () => {`, `    > ${l} |   expect(sum(1, 2)).toBe(4);`, '        |                     ^', `      ${l + 1} | });`, '', `      at Object.toBe (src/a.test.js:${l}:21)`, '', 'Tests:       1 failed, 1 total'].join('\n');
  assert.strictEqual(kind(entry(jt(40)), entry(jt(4))), 'preexisting');
});

test('195-R4-4 stesso messaggio lanciato da un\'altra funzione: mai «già presente» (incerto); stessa funzione sì', { timeout: 240000 }, async t => {
  noTestCtx(t);
  const cart = fn => `function total(c){ return c.id; }\nfunction discount(c){ return c.id; }\nmodule.exports={ total, discount, run: c => ${fn}(c) };\n`;
  const T = "const test=require('node:test');const cart=require('../cart');\ntest('totals',()=>cart.run(undefined));\n";
  for (const rep of ['spec', 'tap']) {
    const cmd = `{node} --test --test-reporter=${rep}`;
    assert.strictEqual((await realCmd(t, { 'cart.js': cart('total'), 'test/t.test.js': T }, { 'cart.js': cart('discount'), 'test/t.test.js': T }, cmd)).kind, 'uncertain', rep);
    assert.strictEqual((await realCmd(t, { 'cart.js': cart('total'), 'test/t.test.js': T }, { 'cart.js': '\n\n' + cart('total'), 'test/t.test.js': T }, cmd)).kind, 'preexisting', rep);
  }
  // la funzione senza «async», «new», «[as x]»; anonime e minificate senza nome
  const h = row => { const q = FX.sigParser({}); for (const l of ['✖ x (1ms)', '  Error: bad', '  ' + row]) q.line(l); return q.done().blocks.get('n:x')[0].h; };
  assert.strictEqual(h('at async Cart.total (/w/a.js:3:9)'), h('at Cart.total (/w/a.js:9:2)'));
  assert.strictEqual(h('at Cart.total [as sum] (/w/a.js:3:9)'), h('at Cart.total (/w/a.js:3:9)'));
  assert.strictEqual(h('at new Cart (/w/a.js:3:9)'), h('at Cart (/w/a.js:3:9)'));
  assert.strictEqual(h('at /w/a.js:3:9'), h('at <anonymous> (/w/a.js:5:1)'));
  assert.notStrictEqual(h('at total (/w/a.js:3:9)'), h('at discount (/w/a.js:3:9)'));
});

// ---------- revisione, ciclo 5 ----------
test('195-R5-1 URL file:// nelle posizioni e negli stack (moduli ES, node 18): la cartella di lavoro si riconosce anche con spazi e Unicode', { timeout: 240000 }, async t => {
  noTestCtx(t);
  // TAP di node 18 con un test ESM: «location: 'file:///…/My%20App%20(v2)%20%C3%A8/test/total.test.js:2:1'»
  const enc = d => d.split('/').map(encodeURIComponent).join('/');
  const tap18 = (d, url = `file://${enc(d)}`) => ['TAP version 13', '# Subtest: counts items', 'not ok 1 - counts items', '  ---', '  duration_ms: 2.325093',
    `  location: '${url}/test/total.test.js:2:1'`, "  failureType: 'testCodeFailure'", '  error: |-', '    Expected values to be strictly equal:', '    ', '    2 !== 3', '    ',
    "  code: 'ERR_ASSERTION'", "  name: 'AssertionError'", '  stack: |-', `    TestContext.<anonymous> (${url}/test/total.test.js:2:72)`, '  ...', '1..1', '# tests 1', '# pass 0', '# fail 1'].join('\n');
  const A = '/srv/u/My App (v2) è', B = '/tmp/maat-studio-insieme-1-ab';
  assert.strictEqual(kind(entry(tap18(A), { dir: A }), entry(tap18(B), { dir: B })), 'preexisting');
  assert.deepStrictEqual(entry(tap18(A), { dir: A }).sigs['counts items'].f, ['<dir>/test/total.test.js']);
  // Windows: «file:///D:/Lavori/My%20App/…» con la cartella «D:\Lavori\My App»
  const W = 'D:\\Lavori\\My App (v2) è';
  assert.strictEqual(kind(entry(tap18(W, 'file:///' + enc('D:/Lavori/My App (v2) è')), { dir: W }), entry(tap18(B), { dir: B })), 'preexisting');
  // un altro file resta un altro file; una codifica non valida resta com'è (nessuna eccezione)
  assert.strictEqual(kind(entry(tap18(A).replace(/test\/total/g, 'test/other'), { dir: A }), entry(tap18(B), { dir: B })), 'new');
  assert.ok(entry(tap18(A, 'file:///srv/u/bad%E0%A4'), { dir: A }).sigs['counts items']);
  // spec di node 18: «test at file:/…» (una sola barra)
  const spec18 = d => ['✖ counts items (2ms)', '  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '', '  2 !== 3', '', `      at TestContext.<anonymous> (file://${enc(d)}/test/total.test.js:2:72)`,
    'ℹ tests 1', 'ℹ fail 1', '', '✖ failing tests:', '', `test at file:${enc(d)}/test/total.test.js:2:1`, '✖ counts items (2ms)', '  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '', '  2 !== 3', '',
    `      at TestContext.<anonymous> (file://${enc(d)}/test/total.test.js:2:72)`].join('\n');
  assert.deepStrictEqual(entry(spec18(A), { dir: A }).sigs['counts items'].f, ['<dir>/test/total.test.js']);
  assert.strictEqual(kind(entry(spec18(A), { dir: A }), entry(spec18(B), { dir: B })), 'preexisting');
  // node --test vero, ESM, in una cartella con spazi, parentesi e Unicode (e node 18, se c'è)
  const esm = { 'package.json': '{"type":"module"}', 'src/total.js': 'export const total = o => o.items.length;\n',
    'test/total.test.js': "import test from 'node:test'; import assert from 'node:assert'; import { total } from '../src/total.js';\ntest('counts items', () => assert.strictEqual(total({ items: [1, 2] }), 3));\n" };
  const nodes = [process.execPath, ...['/usr/bin/node'].filter(n => n !== process.execPath && fs.existsSync(n))];
  for (const n of nodes) for (const rep of ['', ' --test-reporter=tap', ' --test-reporter=spec']) {
    const v = await realPairIn(t, 'My App (v2) è', esm, esm, null, `"${n}" --test${rep}`);
    assert.strictEqual(v.kind, 'preexisting', `${n}${rep}: ${JSON.stringify(v)}`);
  }
});

test('195-R5-2 jest: errore lanciato da una dipendenza (le righe di node_modules prima del punto del test) e test spostato: ancora «già presente»', () => {
  // come lo stampa jest-message-util: il riquadro è sul primo punto fuori da node_modules, lo stack comincia dalla dipendenza
  const jz = (l, extra = '') => ['FAIL src/user.test.js', '  user', '    ✕ parses the payload (4 ms)', '    ✓ ok (1 ms)', '', '  ● user › parses the payload', '',
    '    ZodError: [', '      {', '        "code": "invalid_type",', '        "expected": "string",', `        "received": "number${extra}",`, '        "path": [ "name" ]', '      }', '    ]', '',
    `      ${l - 1} | describe('user', () => {`, `      ${l} |   test('parses the payload', () => {`, `    > ${l + 1} |     User.parse({ name: 1 });`, '        |          ^', `      ${l + 2} |   });`, '',
    '      at Object.get error [as error] (node_modules/zod/lib/types.js:55:31)', '      at ZodObject.parse (node_modules/zod/lib/types.js:131:22)',
    `      at Object.parse (src/user.test.js:${l + 1}:10)`, '      at Promise.then.completed (node_modules/jest-circus/build/utils.js:298:28)', '',
    'Test Suites: 1 failed, 1 total', 'Tests:       1 failed, 1 passed, 2 total', 'Snapshots:   0 total', 'Time:        0.5 s'].join('\n');
  assert.strictEqual(kind(entry(jz(5)), entry(jz(4))), 'preexisting');
  assert.strictEqual(kind(entry(jz(4)), entry(jz(4))), 'preexisting');
  assert.strictEqual(kind(entry(jz(4, 'x')), entry(jz(4))), 'new');
  // un riquadro nel messaggio con lo stack della dipendenza sotto e i numeri di un altro file: resta
  const jm = v => ['FAIL src/cfg.test.js', '  ● cfg › parses', '', '    YAMLException: bad indentation (2:7)', '', '      1 | a: 1', `    > 2 | port: ${v}`, '        |       ^', '',
    '      at throwError (node_modules/js-yaml/lib/loader.js:183:9)', '      at Object.<anonymous> (src/cfg.test.js:5:3)', '', 'Tests:       1 failed, 1 total'].join('\n');
  assert.strictEqual(kind(entry(jm('xyz')), entry(jm('abc'))), 'new');
});

test('195-R5-3 omonimi: in un altro file e rossi senza omonimi restano «già presenti»; il file del test si legge solo se è un file regolare', { timeout: 240000 }, async t => {
  noTestCtx(t);
  const other = { 'src/check.js': "module.exports = v => { if (v === 1) throw new Error('rejected'); };\n",
    'test/check.test.js': "const test = require('node:test'); const check = require('../src/check');\ntest('accepts the value', () => check(1));\n",
    'test/more.test.js': "const test = require('node:test'); const check = require('../src/check');\ntest('accepts the value', () => check(2));\n" };
  const solo = { ...other, 'test/more.test.js': "const test = require('node:test'); const check = require('../src/check');\ntest('another', () => check(2));\n" };
  for (const rep of ['tap', 'spec']) {
    assert.strictEqual((await realPairIn(t, '', other, other, rep)).kind, 'preexisting', rep);
    assert.strictEqual((await realPairIn(t, '', solo, solo, rep)).kind, 'preexisting', rep);
  }
  // il file del test che non è un file regolare (una cartella con quel nome): non si legge, omonimo possibile
  const d = tmp(t);
  fs.mkdirSync(path.join(d, 'x.test.js'));
  const spec = ['✖ adds (1ms)', '  Error: boom', '✔ adds (1ms)', 'ℹ tests 2', 'ℹ fail 1', '', '✖ failing tests:', '', 'test at x.test.js:2:1', '✖ adds (1ms)', '  Error: boom'].join('\n');
  assert.strictEqual(entry(spec, { dir: d }).sigs.adds.hs, true);
});

// ---------- revisione, ciclo 7 ----------
const chk = bad => `module.exports = v => { if (v === ${bad}) throw new Error('rejected'); };\n`;
const TH = "const { test, describe } = require('node:test'); const check = require('../src/check');\n";
test('195-R7-1 test generati nello stesso punto (ciclo, helper, tabella): limite dichiarato, l\'uscita del runner non li distingue; le altre regole restano', { timeout: 300000 }, async t => {
  noTestCtx(t);
  const loop = bad => ({ 'src/check.js': chk(bad), 'test/check.test.js': TH + "for (const v of [1, 2]) test('accepts the value', () => check(v));\n" });
  const helper = bad => ({ 'src/check.js': chk(bad), 'test/check.test.js': TH + "function accepts(label, v) { test(label, () => check(v)); }\naccepts('accepts the value', 1);\naccepts('accepts the value', 2);\n" });
  // tabella di casi con un omonimo verde in un altro file, nome con un apostrofo fra apici: rossi identici ⇒ già presenti
  const table = { 'src/check.js': chk(1), 'test/check.test.js': TH + "for (const [name, v] of [['works', 1], ['it\\'s fine', 1], ['other', 2]]) test(name, () => check(v));\n",
    'test/b.test.js': "const test = require('node:test');\ntest('works', () => {});\ntest(\"it's fine\", () => {});\n" };
  // omonimi scritti nello stesso file e scambiati: le posizioni li distinguono ancora (anche con l'apostrofo)
  const swap = (a, b) => ({ 'src/check.js': chk(1), 'test/check.test.js': TH + `test('it\\'s fine', () => check(${a}));\n\n\ntest("it's fine", () => check(${b}));\n` });
  for (const rep of ['spec', 'tap']) {
    // limite (come nella 0.19.4): rossi scambiati fra due iterazioni, stesso errore ⇒ ancora «già presente»
    assert.strictEqual((await realPairIn(t, '', loop(1), loop(2), rep)).kind, 'preexisting', rep + ' ciclo (limite)');
    assert.strictEqual((await realPairIn(t, '', helper(1), helper(2), rep)).kind, 'preexisting', rep + ' helper (limite)');
    assert.strictEqual((await realPairIn(t, '', table, table, rep)).kind, 'preexisting', rep + ' tabella');
    assert.notStrictEqual((await realPairIn(t, '', swap(1, 0), swap(0, 1), rep)).kind, 'preexisting', rep + ' scambiati');
    assert.strictEqual((await realPairIn(t, '', swap(1, 0), swap(1, 0), rep)).kind, 'preexisting', rep + ' identici');
  }
});

test('195-R7-2 le firme non leggono file: nemmeno con 1.000 rossi; il file di un rosso solo se il suo nome è anche fra i passati, una volta', t => {
  const d = tmp(t, 'maat-195-a-r7-');
  const rows = n => { const o = []; for (let i = 0; i < n; i++) o.push(`test at t.test.js:${i + 2}:1`, `✖ case ${i} (1ms)`, '  Error: boom'); return o; };
  fs.writeFileSync(path.join(d, 't.test.js'), "test('case 0', () => {});\n");
  const parse = lines => { const q = FX.sigParser({ dir: d }); for (const l of lines) q.line(l); return q.done(); };
  const many = parse(['ℹ tests 1000', 'ℹ fail 1000', '', '✖ failing tests:', '', ...rows(1000)]);
  assert.strictEqual(many.scanned, 0);
  const homo = parse(['✔ case 0 (1ms)', '✔ case 1 (1ms)', 'ℹ tests 1000', '', '✖ failing tests:', '', ...rows(1000)]);
  assert.strictEqual(homo.scanned, 1);
});

// ---------- revisione, ciclo 8 ----------
test('195-R8-1 spec: errori con proprietà proprie (util.inspect, ultima riga dello stack con « {»): un test aggiunto o righe spostate non cambiano il rosso', { timeout: 300000 }, async t => {
  noTestCtx(t);
  const H = "const test = require('node:test'); const assert = require('node:assert');\n";
  const red = "test('works', () => assert.strictEqual(1, 2));\ntest('coded', () => { const e = new Error('boom'); e.code = 'E_X'; throw e; });\n";
  const deep = "function f(n) { if (!n) assert.strictEqual(1, 2); f(n - 1); }\ntest('deep', () => f(20));\n";
  const base = { 't.test.js': H + red + deep };
  for (const rep of ['spec', 'tap']) {
    // un test aggiunto prima dei rossi (non sono più i primi della coda) e righe spostate nel file
    const task = { 't.test.js': H + "test('added first', () => {});\n\n\n" + red + '\n\n' + deep };
    assert.strictEqual((await realPairIn(t, '', base, task, rep)).kind, 'preexisting', rep);
    // un altro valore o un altro code: della task
    assert.strictEqual((await realPairIn(t, '', base, { 't.test.js': H + red.replace("'E_X'", "'E_Y'") + deep }, rep)).kind, 'new', rep + ' code');
    assert.strictEqual((await realPairIn(t, '', base, { 't.test.js': H + red.replace('strictEqual(1, 2)', 'strictEqual(1, 3)') + deep }, rep)).kind, 'new', rep + ' valore');
  }
  // la riga di stack con « {» è una riga di stack
  const h = row => { const q = FX.sigParser({}); for (const l of ['✖ x (1ms)', '  Error: bad', '  at f (/w/a.js:1:1)', '  ' + row]) q.line(l); return q.done().blocks.get('n:x')[0].h; };
  assert.strictEqual(h('at async Test.processPendingSubtests (node:internal/test_runner/test:526:7) {'), h('at Test.run (node:internal/test_runner/test:835:12)'));
  assert.strictEqual(h('at g (/w/b.js:10:3) {'), h('at g (/w/b.js:99:1)'));
});

test('195-R8-2 conteggio delle stringhe fra apici: lineare, commenti saltati, non sicuro ⇒ sconosciuto', () => {
  const c = s => { const m = FX.literalCounts(s); return m && Object.fromEntries(m); };
  assert.deepStrictEqual(c("/* don't */ test('works', 1); // it's\ntest(\"works\"); x = 'it\\'s fine';"), { works: 2, "it's fine": 1 });
  assert.deepStrictEqual(c("test(`a ${b('x')} c`); test(`plain`); f({ a: { b: 1 } }); `${`n${'y'}`}`"), { x: 1, plain: 1, y: 1 });
  for (const s of ["x = 'open\ny = 1;", 'x = "never closed', '/* open', '`${ open']) assert.strictEqual(FX.literalCounts(s), null, s);
  // una riga da 1 MB di «\"» senza chiusura (prima: quadratico, minuti): un passaggio
  const t0 = Date.now();
  assert.strictEqual(FX.literalCounts('x = "' + '\\"'.repeat(500000) + '\n'), null);
  assert.ok(FX.literalCounts("t('a');".repeat(150000)).get('a') === 150000);
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
});

test('195-R8-3 un apostrofo in un commento prima del test non falsa il conteggio: omonimi scambiati nello stesso file mai «già presente»', { timeout: 300000 }, async t => {
  noTestCtx(t);
  const F = (a, b) => ({ 'src.js': SRC, 't.test.js': H3 + `/* don't */ test('handles input',()=>total(${a}));\n\n\ntest('handles input',()=>total(${b}));\n` });
  for (const rep of ['tap', 'spec']) {
    assert.notStrictEqual((await realPairIn(t, '', F(1, 0), F(0, 1), rep)).kind, 'preexisting', rep);
    assert.strictEqual((await realPairIn(t, '', F(1, 0), F(1, 0), rep)).kind, 'preexisting', rep);
  }
});

// ---------- revisione, ciclo 9 ----------
test('195-R9-1 regex letterali con «/*» o con un backtick nel file del test: gli omonimi scambiati nello stesso file restano distinti', { timeout: 300000 }, async t => {
  noTestCtx(t);
  const H = "const test = require('node:test'); const assert = require('node:assert'); const bad = require('./bad');\n";
  const T = k => `test('works', () => assert.strictEqual(bad(${k}), 0));\n`;
  const bodies = {
    'regex con /* e JSDoc': H + "const trim = p => p.replace(/\\/*$/, '');\n" + T(1) + "\n/** a helper */\nfunction h() { return trim('a/'); }\n\n" + T(2),
    'backtick in regex': H + T(1) + "const strip = s => s.replace(/`/g, '');\n\n" + T(2) + "const q = s => s.split(/`/);\n",
    'classe [/*] e commento': H + "const re = /[/*]/;\n" + T(1) + "\n/* nota */\n" + T(2),
  };
  const F = (body, k) => ({ 't.test.js': body, 'bad.js': `module.exports = k => (k === ${k} ? 1 : 0);\n` });
  for (const rep of ['spec', 'tap']) {
    for (const [lab, body] of Object.entries(bodies)) {
      assert.notStrictEqual((await realPairIn(t, '', F(body, 1), F(body, 2), rep)).kind, 'preexisting', `${rep} ${lab}`);
      assert.strictEqual((await realPairIn(t, '', F(body, 1), F(body, 1), rep)).kind, 'preexisting', `${rep} ${lab} identici`);
    }
  }
});

test('195-R9-2 il conteggio di un nome non sta mai sotto il vero: occorrenze grezze anche dove lo scanner sbaglia', () => {
  const d = tmp(null, 'maat-195-a-r9-');
  try {
    const files = {
      'a.test.js': "const trim = p => p.replace(/\\/*$/, '');\ntest('works', 1);\n/** x */\ntest('works', 2);\n",
      'b.test.js': "test('it\\'s fine', 1);\ntest(\"it's fine\", 2);\n",
      'c.test.js': "test('works', 1);\nconst x = 'open\n",
      'd.test.js': "const trim = p => p.replace(/\\/*$/, '');\ntest('it\\'s fine', 1);\n/** x */\ntest('it\\'s fine', 2);\n",
    };
    for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(d, f), c);
    const hsOf = (f, name) => {
      const q = FX.sigParser({ dir: d });
      for (const l of [`✔ ${name} (1ms)`, 'ℹ tests 2', '', '✖ failing tests:', '', `test at ${f}:2:1`, `✖ ${name} (1ms)`, '  Error: boom']) q.line(l);
      return FX.resolveSigs([name], q.done())[name].hs;
    };
    assert.strictEqual(hsOf('a.test.js', 'works'), true, 'regex con /*: due occorrenze');
    assert.strictEqual(hsOf('b.test.js', "it's fine"), true, 'apice con escape e doppi apici: due');
    assert.strictEqual(hsOf('c.test.js', 'works'), true, 'scanner non sicuro: sconosciuto');
    assert.strictEqual(hsOf('d.test.js', "it's fine"), true, 'regex con /* e apice con escape: due');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('195-R10-1 omonimi nello stesso file scritti con escape o con spazi che il runner taglia: scambiati restano distinti', { timeout: 300000 }, async t => {
  noTestCtx(t);
  const H = "const test = require('node:test'); const assert = require('node:assert'); const bad = require('./bad');\n";
  const two = (a, b) => H + `test(${a}, () => assert.strictEqual(bad(1), 0));\n\n\n` + `test(${b}, () => assert.strictEqual(bad(2), 0));\n`;
  const bodies = {
    'u00e9': two("'caf\\u00e9 works'", "'café works'"),
    'x6b': two("'wor\\x6bs'", "'works'"),
    'u{6b}': two("'wor\\u{6b}s'", "'works'"),
    'continuazione': two("'wor\\\nks'", "'works'"),
    'u2019': two("'the user\\u2019s input'", "'the user’s input'"),
    'template con \\u0020': two('`works\\u0020`', '"works"'),
    'spazio in coda': two("'works '", "'works'"),
    'spazio in testa': two("' works'", "'works'"),
  };
  const F = (body, k) => ({ 't.test.js': body, 'bad.js': `module.exports = k => (k === ${k} ? 1 : 0);\n` });
  for (const rep of ['spec', 'tap']) {
    for (const [lab, body] of Object.entries(bodies)) {
      assert.notStrictEqual((await realPairIn(t, '', F(body, 1), F(body, 2), rep)).kind, 'preexisting', `${rep} ${lab}`);
      assert.strictEqual((await realPairIn(t, '', F(body, 1), F(body, 1), rep)).kind, 'preexisting', `${rep} ${lab} identici`);
    }
  }
});

test('195-R10-2 i letterali contano col valore che stampa il runner: escape decodificati, spazi tagliati, ottali sconosciuti', () => {
  const L = FX.literalCounts;
  const c = (src, v) => { const m = L(src); return m && (m.get(v) || 0); };
  assert.strictEqual(c("'caf\\u00e9 works'; 'café works'", 'café works'), 2);
  assert.strictEqual(c("'wor\\x6bs' + 'wor\\u{6b}s' + `wor\\u006bs` + 'works'", 'works'), 4);
  assert.strictEqual(c("'wor\\\nks'; 'wor\\\r\nks'; 'works'", 'works'), 3);
  assert.strictEqual(c("' works '; 'works\\n'; `works\r\n`; 'works'", 'works'), 4);
  assert.strictEqual(c("'a\\n b'; 'a b'", 'a b'), 2, 'righe unite come i nomi stampati');
  assert.strictEqual(c("'\\0x'; 'it\\'s'; \"it\\\"s\"; 'a\\qb'", 'aqb'), 1, 'escape d\'identità');
  assert.strictEqual(c("'\\0x'", '\0x'), 1);
  assert.strictEqual(c("'works'; 'a\\101'", 'aA'), 1, '(ciclo 11) ottale legacy decodificato');
  assert.strictEqual(L("'works'; 'a\\xZZ'"), null, '\\x malformato ⇒ sconosciuto');
  assert.strictEqual(L("'works'; 'a\\u{110000}'"), null, 'oltre U+10FFFF ⇒ sconosciuto');
  const d = tmp(null, 'maat-195-a-r10-');
  try {
    const files = {
      'a.test.js': "test('caf\\u00e9 works', 1);\ntest('café works', 2);\n",
      'b.test.js': "test('works ', 1);\ntest('works', 2);\n",
      'c.test.js': "test('wor\\\nks', 1);\ntest('works', 2);\n",
      'd.test.js': "const s = 'tab\\there\\n';\ntest('works', 1);\ntest('other\\u0021', 2);\n",
    };
    for (const [f, c2] of Object.entries(files)) fs.writeFileSync(path.join(d, f), c2);
    const hsOf = (f, name) => {
      const q = FX.sigParser({ dir: d });
      for (const l of [`✔ ${name} (1ms)`, 'ℹ tests 2', '', '✖ failing tests:', '', `test at ${f}:2:1`, `✖ ${name} (1ms)`, '  Error: boom']) q.line(l);
      return FX.resolveSigs([name], q.done())[name].hs;
    };
    assert.strictEqual(hsOf('a.test.js', 'café works'), true, '\\u00e9');
    assert.strictEqual(hsOf('b.test.js', 'works'), true, 'spazio in coda');
    assert.strictEqual(hsOf('c.test.js', 'works'), true, 'continuazione');
    assert.strictEqual(!!hsOf('d.test.js', 'works'), false, 'escape altrove, nome scritto una volta: nessun omonimo');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('195-R11-1 regola prudente sugli omonimi: le due letture del file devono coincidere (regex con /* o //, ottali, «#», nome su due righe)', { timeout: 600000 }, async t => {
  noTestCtx(t);
  const H = "const test = require('node:test'); const assert = require('node:assert'); const bad = require('./bad');\n";
  const T = (lit, k) => `test(${lit}, () => assert.strictEqual(bad(${k}), 0));\n`;
  const swapped = {
    // una regex con «\/*» apre un finto commento che il /* … */ dopo chiude: lo scanner non vede il secondo test
    'R1 regex /* e escape diversi': H + "const GLOB = /^src\\/*x$/;\n" + T("'caf\\xe9 works'", 1) + "/* fine */\n\n" + T("'caf\\u00e9 works'", 2),
    'R1b regex /* e spazi tagliati': H + "const GLOB = /^src\\/*x$/;\n" + T("' works'", 1) + "/* fine */\n\n" + T("'works '", 2),
    'R1c regex // sulla riga del test': H + "const ok = /^https:\\/\\//.test('x'); " + T("'caf\\xe9 works'", 1) + "\n\n" + T("'caf\\u00e9 works'", 2),
    'R3 helper /\\/*$/ e JSDoc': H + T("'shows the user\\u2019s cart'", 1) + "\nconst noSlash = s => s.replace(/\\/*$/, '');\n\n" + T("'shows the user\\u2019s cart'", 2) + "\n/** helper */\nfunction h() { return noSlash('a/'); }\n",
    'N1 regex /* e una sola forma con escape': H + "const GLOB = /^src\\/*x$/;\n" + T("'café works'", 1) + "/* fine */\n\n" + T("'caf\\u00e9 works'", 2),
    'D3 «#» nel nome': H + T("'handles issue #12'", 1) + "\n\n" + T("'handles issue #12'", 2),
  };
  const F = (body, k) => ({ 't.test.js': body, 'bad.js': `module.exports = k => (k === ${k} ? 1 : 0);\n` });
  for (const rep of ['spec', 'tap']) {
    for (const [lab, body] of Object.entries(swapped)) {
      assert.notStrictEqual((await realPairIn(t, '', F(body, 1), F(body, 2), rep)).kind, 'preexisting', `${rep} ${lab}`);
      assert.strictEqual((await realPairIn(t, '', F(body, 1), F(body, 1), rep)).kind, 'preexisting', `${rep} ${lab} identici`);
    }
    // D2: un ottale legacy in un file non stretto non rende sconosciuto il file: il rosso solo spostato resta già presente
    const A = extra => H + "const RED = '\\033[31m';\n" + extra + T("'works'", 1);
    const B = "const test = require('node:test');\ntest('works', () => {});\n";
    const base = { ...F(A(''), 1), 'b.test.js': B }, task = { ...F(A("test('added', () => {});\n"), 1), 'b.test.js': B };
    assert.strictEqual((await realPairIn(t, '', base, task, rep)).kind, 'preexisting', `${rep} D2 ottale, rosso spostato`);
    // D4: nome su due righe (spec stampa la durata sull'ultima): un rosso identico resta già presente
    const two = H + T('`works\n  when empty`', 1) + "\n\n" + T("' works'", 0);
    { const k = (await realPairIn(t, '', F(two, 1), F(two, 1), rep)).kind; assert.ok(k === 'preexisting' || (majorOf(process.execPath) >= 22 && k === 'uncertain'), `${rep} D4 nome su due righe, identici: ${k}`); }
  }
});

test('195-R11-2 le due letture: senza sintassi mai sotto lo scanner, diverse ⇒ sconosciuto; ottali; direttive di TAP; durata del nome su più righe', () => {
  const L = FX.literalCounts;
  // ottali legacy come JavaScript non stretto, \8 \9 d'identità
  const c = (src, v) => { const m = L(src); return m && (m.get(v) || 0); };
  assert.strictEqual(c("'\\033[31m'", '\x1b[31m'), 1);
  assert.strictEqual(c("'\\0'; '\\08'; '\\377'; '\\400'; '\\8'", '\0'), 1);
  assert.strictEqual(c("'\\08'", '\x008'), 1);
  assert.strictEqual(c("'\\377'", '\xff'), 1);
  assert.strictEqual(c("'a\\400'", 'a 0'), 1);
  assert.strictEqual(c("'\\8\\9'", '89'), 1);
  const d = tmp(null, 'maat-195-a-r11-');
  try {
    const files = {
      'a.test.js': "const G = /^src\\/*x$/;\ntest('caf\\xe9 works', 1);\n/* x */\ntest('caf\\u00e9 works', 2);\n",
      'b.test.js': "const ok = /^https:\\/\\//.test('x'); test(' works', 1);\ntest('works ', 2);\n",
      'c.test.js': "test('works', 1);\n// non 'works' qui\n",
      'd.test.js': "const RED = '\\033[31m';\ntest('works', 1);\ntest('other', 2);\n",
      'e.test.js': "// it's fine, \"quoted\" too\ntest('works', 1);\nconst s = `a ${'b'} c`;\n",
      // lo scanner non vede il primo (regex), la lettura senza sintassi non vede il secondo (concatenazione): 0 contro 1
      'f.test.js': "const G = /^src\\/*x$/;\ntest('works', 1);\n/* x */\ntest('wor' + 'ks', 2);\n",
    };
    for (const [f, c2] of Object.entries(files)) fs.writeFileSync(path.join(d, f), c2);
    const hsOf = (f, name) => {
      const q = FX.sigParser({ dir: d });
      for (const l of [`✔ ${name} (1ms)`, 'ℹ tests 2', '', '✖ failing tests:', '', `test at ${f}:2:1`, `✖ ${name} (1ms)`, '  Error: boom']) q.line(l);
      return !!FX.resolveSigs([name], q.done())[name].hs;
    };
    assert.strictEqual(hsOf('a.test.js', 'café works'), true, 'regex /*: le letture differiscono');
    assert.strictEqual(hsOf('b.test.js', 'works'), true, 'regex //: le letture differiscono');
    assert.strictEqual(hsOf('c.test.js', 'works'), true, 'il nome fra apici in un commento: sconosciuto');
    assert.strictEqual(hsOf('d.test.js', 'works'), false, 'ottale legacy: il file resta leggibile');
    assert.strictEqual(hsOf('f.test.js', 'works'), true, 'letture diverse anche se una dà 1: sconosciuto, non il massimo');
    assert.strictEqual(hsOf('e.test.js', 'works'), false, 'apostrofo in un commento, template con espressione: le letture coincidono');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  // «#» nel nome di spec e di TAP: solo la direttiva SKIP/TODO si taglia
  const passedOf = lines => { const q = FX.sigParser({}); for (const l of lines) q.line(l); return [...q.done().passed.keys()]; };
  assert.deepStrictEqual(passedOf(['✔ handles issue #12 (1.5ms)']), ['handles issue #12']);
  assert.deepStrictEqual(passedOf(['﹣ later (0.2ms) # SKIP']), ['later']);
  assert.deepStrictEqual(passedOf(['ok 1 - x # skip because']), ['x']);
  assert.deepStrictEqual(passedOf(['ok 2 - y # TODO later']), ['y']);
  assert.deepStrictEqual(passedOf(['ok 3 - issue \\#12 works']), ['issue \\#12 works']);
  // spec, nome su due righe: la durata in coda alla continuazione non entra nella firma
  const sig = ms => {
    const q = FX.sigParser({});
    for (const l of ['✖ failing tests:', '', 'test at t.test.js:2:1', '✖ works', `  when empty (${ms}ms)`, '  AssertionError [ERR_ASSERTION]: boom', '      at Object.<anonymous> (t.test.js:2:3)']) q.line(l);
    return FX.resolveSigs(['works'], q.done()).works;
  };
  assert.strictEqual(sig('5.1').h, sig('7.25').h);
  assert.strictEqual(sig('5.1').l, sig('7.25').l);
  // una riga con la durata dopo l'errore resta (non è il nome)
  const after = ms => {
    const q = FX.sigParser({});
    for (const l of ['✖ failing tests:', '', 'test at t.test.js:2:1', '✖ works', '  Error: took too long', `  waited (${ms}ms)`]) q.line(l);
    return FX.resolveSigs(['works'], q.done()).works;
  };
  assert.notStrictEqual(after('5').h, after('9').h);
});

test('195-R11-3 nomi con «#», «\\» o caratteri di controllo (TAP li stampa con escape, spec no): omonimi scambiati mai «già presenti»', { timeout: 600000 }, async t => {
  noTestCtx(t);
  const H = "const test = require('node:test'); const assert = require('node:assert'); const bad = require('./bad');\n";
  const two = (a, b) => H + `test(${a}, () => assert.strictEqual(bad(1), 0));\n\n\n` + `test(${b}, () => assert.strictEqual(bad(2), 0));\n`;
  const bodies = {
    'tab: \\t e \\u0009': two("'a\\tb works'", "'a\\u0009b works'"),
    'tab: \\t e tab vero (template)': two("'a\\tb works'", "`a\tb works`"),
    'cancelletto: # e \\x23': two("'a #b works'", "'a \\x23b works'"),
    'barra: \\\\ e \\x5c': two("'a\\\\b works'", "'a\\x5cb works'"),
    'fix #42 scritti uguali': two("'fix #42 works'", "'fix #42 works'"),
  };
  const F = (body, k) => ({ 't.test.js': body, 'bad.js': `module.exports = k => (k === ${k} ? 1 : 0);\n` });
  for (const rep of ['spec', 'tap']) {
    for (const [lab, body] of Object.entries(bodies)) {
      assert.notStrictEqual((await realPairIn(t, '', F(body, 1), F(body, 2), rep)).kind, 'preexisting', `${rep} ${lab}`);
      assert.strictEqual((await realPairIn(t, '', F(body, 1), F(body, 1), rep)).kind, 'preexisting', `${rep} ${lab} identici`);
    }
  }
});

test('195-R11-4 le forme di TAP dei letterali e i nomi passati di spec con «#»', () => {
  const L = FX.literalCounts;
  const c = (src, v) => { const m = L(src); return m && (m.get(v) || 0); };
  assert.strictEqual(c("'a\\\\b works'", 'a\\\\b works'), 1, 'TAP: «\\» raddoppiata');
  assert.strictEqual(c("'a\\x5cb works'", 'a\\\\b works'), 1);
  assert.strictEqual(c("'a #b'", 'a \\#b'), 1, 'TAP: «\\#»');
  assert.strictEqual(c("'a\\tb'", 'a\\\\tb'), 1, 'TAP di node 20: «\\\\t»');
  assert.strictEqual(c("'a\\tb'", 'a\\tb'), 1, 'TAP con «\\t»');
  assert.strictEqual(c("'a\\tb'", 'a\tb'), 1, 'spec: il tab com\'è');
  assert.strictEqual(c("'a\\nb'", 'a\\\\nb'), 1, 'TAP: a capo con escape');
  assert.strictEqual(c("'a\\nb'", 'a b'), 1, 'spec: righe unite');
  // nome nella forma di TAP («\#»), scritto una volta: le due letture coincidono (1), nessun omonimo
  const d = tmp(null, 'maat-195-a-r11b-');
  try {
    fs.writeFileSync(path.join(d, 'a.test.js'), "test('a #b works', 1);\ntest('other', 2);\n");
    fs.writeFileSync(path.join(d, 'b.test.js'), "test('a\\tb works', 1);\ntest('other', 2);\n");
    const hsOf = (f, name) => {
      const q = FX.sigParser({ dir: d });
      for (const l of [`ok 1 - ${name}`, '', '✖ failing tests:', '', `test at ${f}:1:1`, `✖ ${name} (1ms)`, '  Error: boom']) q.line(l);
      return !!FX.resolveSigs([name], q.done())[name].hs;
    };
    assert.strictEqual(hsOf('a.test.js', 'a \\#b works'), false, 'TAP «\\#»: un solo test');
    assert.strictEqual(hsOf('b.test.js', 'a\\\\tb works'), false, 'TAP «\\\\t»: un solo test');
    // la stessa forma anche in un commento: la seconda lettura la vede (più lunga del tratto, non si salta)
    fs.writeFileSync(path.join(d, 'c.test.js'), "test('a #b works', 1);\n// 'a #b works'\n");
    assert.strictEqual(hsOf('c.test.js', 'a \\#b works'), true, 'TAP «\\#» anche in un commento: sconosciuto');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  const passedOf = lines => { const q = FX.sigParser({}); for (const l of lines) q.line(l); return [...q.done().passed.keys()]; };
  assert.deepStrictEqual(passedOf(['✔ fix #42 works (0.7ms)']), ['fix #42 works']);
  assert.deepStrictEqual(passedOf(['﹣ fix #42 later (0.2ms) # SKIP']), ['fix #42 later']);
  assert.deepStrictEqual(passedOf(['✔ fix #42 todo (0.2ms) # TODO']), ['fix #42 todo']);
  assert.deepStrictEqual(passedOf(['ok 4 - fix \\#42 works # SKIP']), ['fix \\#42 works']);
});

test('195-R12-1 fixture JSON fra virgolette nel file del rosso e nome che finisce con un a capo: il rosso solo spostato o identico resta «già presente»', { timeout: 600000 }, async t => {
  noTestCtx(t);
  const H = "const test = require('node:test'); const assert = require('node:assert'); const bad = require('./bad');\n";
  const o = {}; for (let i = 0; i < 400; i++) o['key' + i] = 'value ' + i;
  const FIXT = 'const FIX = JSON.parse(' + JSON.stringify(JSON.stringify(o)) + ');\n';
  assert.ok(FIXT.length >= 6000);
  const T = (lit, k) => `test(${lit}, () => assert.strictEqual(bad(${k}), 0));\n`;
  const B = "const test = require('node:test');\ntest('works', () => {});\n";
  const F = (body, k, extra = {}) => ({ 't.test.js': body, 'bad.js': `module.exports = k => (k === ${k} ? 1 : 0);\n`, ...extra });
  const A = H + FIXT + T("'works'", 1);
  const two = H + FIXT + T("'works'", 1) + "\n\n" + T("'works'", 2);
  const trail = H + T("'trail\\n'", 1);
  for (const rep of ['spec', 'tap']) {
    assert.strictEqual((await realPairIn(t, '', F(A, 1, { 'b.test.js': B }), F('\n\n' + A, 1, { 'b.test.js': B }), rep)).kind, 'preexisting', `${rep} JSON, rosso spostato`);
    assert.notStrictEqual((await realPairIn(t, '', F(two, 1), F(two, 2), rep)).kind, 'preexisting', `${rep} JSON, omonimi scambiati`);
    assert.strictEqual((await realPairIn(t, '', F(two, 1), F(two, 1), rep)).kind, 'preexisting', `${rep} JSON, omonimi identici`);
    // con TAP il nome con «\n» resta incerto («nomi assenti o incompleti», come in f25553f): verso prudente
    if (rep === 'spec') assert.strictEqual((await realPairIn(t, '', F(trail, 1), F(trail, 1), rep)).kind, 'preexisting', `${rep} nome con a capo in coda, identici`);
  }
});

test('195-R12-2 la lettura senza sintassi è lineare anche con molte virgolette con escape; durata da sola sulla riga dopo il nome', () => {
  // un JSON fra virgolette: con letture che ripartono da ogni «\"» il lavoro sarebbe quadratico e il tetto (8 volte il
  // file) scatterebbe (null); lineare, resta sotto il tetto a ogni dimensione
  const o = {};
  for (const n of [400, 4000, 40000]) {
    for (let i = Object.keys(o).length; i < n; i++) o['key' + i] = 'value ' + i;
    const txt = 'const FIX = JSON.parse(' + JSON.stringify(JSON.stringify(o)) + ");\ntest('works', 1);\n";
    const m = FX.looseLiteralCounts(txt, new Set(['works']));
    assert.ok(m, `${txt.length} caratteri: sotto il tetto`);
    assert.strictEqual(m.get('works'), 1);
    assert.strictEqual(FX.literalCounts(txt).get('works'), 1);
  }
  // un apice con escape non fa partire una lettura, quello senza sì
  assert.strictEqual(FX.looseLiteralCounts("x = \\'works'").get('works'), undefined);
  assert.strictEqual(FX.looseLiteralCounts("x = \\\\'works'").get('works'), 1);
  // con gli inizi dello scanner la seconda lettura conta solo il resto; se lo scanner ha aperto da un apice con escape
  // (regex) le letture non possono coincidere
  const sc = FX.literalCounts("test('works', 1);\n// 'works'\n");
  assert.strictEqual(FX.looseLiteralCounts("test('works', 1);\n// 'works'\n", null, sc.spans).get('works'), 1);
  const d = tmp(null, 'maat-195-a-r12-');
  try {
    fs.writeFileSync(path.join(d, 'a.test.js'), "const re = /\\'works'/;\ntest(NAME, 1);\n");
    fs.writeFileSync(path.join(d, 'b.test.js'), "const FIX = " + JSON.stringify(JSON.stringify({ a: 1, b: 'x' })) + ";\ntest('works', 1);\n");
    const hsOf = (f, name) => {
      const q = FX.sigParser({ dir: d });
      for (const l of [`✔ ${name} (1ms)`, 'ℹ tests 2', '', '✖ failing tests:', '', `test at ${f}:2:1`, `✖ ${name} (1ms)`, '  Error: boom']) q.line(l);
      return !!FX.resolveSigs([name], q.done())[name].hs;
    };
    assert.strictEqual(hsOf('a.test.js', 'works'), true, 'stringa aperta da un apice con escape: sconosciuto');
    assert.strictEqual(hsOf('b.test.js', 'works'), false, 'JSON fra virgolette: le letture coincidono');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  // spec: nome che finisce con un a capo, la durata da sola sulla riga dopo (già tagliata)
  const sig = ms => FX.failureSignatures(['✖ trail', ` (${ms}ms)`, '  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '  1 !== 2', '', '✖ failing tests:', '', 'test at test/a.test.js:3:1', '✖ trail', ` (${ms}ms)`, '  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '  1 !== 2', ''].join('\n'), ['trail'], {}).trail;
  assert.strictEqual(sig('0.890603').h, sig('5.340576').h);
});

test('195-R13-1 garanzia: la lettura senza sintassi non sta mai sotto lo scanner, per nessun nome (file generati deterministici)', () => {
  // pezzi di sorgente: letterali con escape e a capo fra ' " `, regex con apici e backtick, righe con più stringhe
  const parts = [
    "test('a b', 1);\n", 'test("a b", 2);\n', 'test(`a b`, 3);\n', "test('it\\'s', 1);\n", 'test("say \\"hi\\"", 1);\n',
    'test(`x\\`y`, 1);\n', "test('wor\\\nks', 1);\n", 'test(`two\nlines`, 1);\n', "test('caf\\u00e9', 1);\n",
    'test("tab\\there", 1);\n', "const re = /'/;\n", 'const re2 = /"/;\n', 'const fence = /`/;\n', "const g = /\\/*x/;\n",
    "const pair = ['a', 'b'];\n", 'const mix = ["x", \'y\', `z`];\n', '/* c */\n', "// it's\n", 'const t = `p ${"q"} r`;\n',
    "const j = \"{\\\"k\\\":\\\"v\\\"}\";\n", "test('handles \"quoted\" names', 1);\n", 'test("handles \\"quoted\\" names", 2);\n',
  ];
  let seed = 13;
  const rnd = k => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
  let checked = 0;
  for (let n = 0; n < 3000; n++) {
    let src = '';
    for (let k = 0, L = 2 + rnd(7); k < L; k++) src += parts[rnd(parts.length)];
    const m = FX.literalCounts(src);
    if (!m) continue;
    const names = [...m.keys()], W = new Set(names);
    // una stringa che lo scanner apre da un apice con escape (ingannato da una regex) non è un letterale vero: la
    // seconda lettura non parte da lì, e con gli inizi dello scanner dice «non coincidono» (null)
    const escOpen = m.spans.starts.some(i => { let b = 0; while (src[i - 1 - b] === '\\') b++; return b % 2 === 1; });
    const extra = FX.looseLiteralCounts(src, W, m.spans);
    if (escOpen) { assert.strictEqual(extra, null, src); continue; }
    const loose = FX.looseLiteralCounts(src, W);
    assert.ok(loose && extra, src);
    for (const nm of names) {
      assert.ok((loose.get(nm) || 0) >= m.get(nm), `mai sotto: ${JSON.stringify(nm)} in ${JSON.stringify(src)}`);
      assert.strictEqual(loose.get(nm) || 0, m.get(nm) + (extra.get(nm) || 0), `scanner + resto: ${JSON.stringify(nm)} in ${JSON.stringify(src)}`);
    }
    checked++;
  }
  assert.ok(checked > 1000);
});

test('195-R13-2 regex con un backtick e omonimi scritti fra virgolette con escape e fra apici: scambiati mai «già presenti»', { timeout: 300000 }, async t => {
  noTestCtx(t);
  const H = "const test = require('node:test'); const assert = require('node:assert'); const bad = require('./bad');\n";
  const body = H + 'const fence = /`/;\ntest("handles \\"quoted\\" names", () => assert.strictEqual(bad(1), 0));\nconst fenceEnd = /`/;\n' +
    "test('handles \"quoted\" names', () => assert.strictEqual(bad(2), 0));\nconst pair = ['a', 'b'];\n";
  const F = k => ({ 't.test.js': body, 'bad.js': `module.exports = k => (k === ${k} ? 1 : 0);\n` });
  for (const rep of ['spec', 'tap']) {
    assert.notStrictEqual((await realPairIn(t, '', F(1), F(2), rep)).kind, 'preexisting', `${rep} scambiati`);
    assert.strictEqual((await realPairIn(t, '', F(1), F(1), rep)).kind, 'preexisting', `${rep} identici`);
  }
});

// ---------- ciclo 15 ----------
test('195-R15-1 rientri relativi, righe vuote e spazi in coda dentro un valore su più righe contano (node --test vero, go, jest, vitest, pytest)', { timeout: 300000 }, async t => {
  noTestCtx(t);
  const F = v => ({ 'val.js': `module.exports = ${JSON.stringify(v)};\n`,
    't.test.js': "const test = require('node:test'); const assert = require('node:assert'); const got = require('./val');\n" +
      "test('renders yaml', () => { if (got !== 'x') assert.fail('render mismatch\\ngot:\\n' + got + '\\nwant:\\nx'); });\n" });
  const pairs = [['items:\n  - a\n  - b', 'items:\n    - a\n    - b'], ['a\n\nb', 'a\n\n\n\nb'], ['a  \nb', 'a\nb']];
  const nodes = [process.execPath, ...['/usr/bin/node'].filter(n => n !== process.execPath && fs.existsSync(n))];
  for (const n of nodes) for (const rep of ['spec', 'tap']) {
    const cmd = `"${n}" --test --test-reporter=${rep}`;
    for (const [a, b] of pairs) {
      const v = await realPairIn(t, '', F(a), F(b), null, cmd);
      assert.strictEqual(v.kind, 'uncertain', `${n} ${rep} ${JSON.stringify([a, b])}: ${JSON.stringify(v)}`);
      assert.strictEqual((await realPairIn(t, '', F(b), F(b), null, cmd)).kind, 'preexisting', `${n} ${rep} identici ${JSON.stringify(b)}`);
    }
  }
  // go (t.Errorf su più righe: le righe dopo la prima rientrate di 8 spazi), jest, vitest, pytest: testi come li stampano
  const go = v => ['--- FAIL: TestRender (0.00s)', '    render_test.go:14: mismatch', '        got:', ...v.split('\n').map(l => '        ' + l), 'FAIL', 'FAIL\texample.com/gen\t0.005s'].join('\n');
  const jest = v => ['FAIL src/render.test.js', '  ● renders yaml', '', '    expect(received).toContain(expected) // indexOf', '', '    Expected substring: "x"',
    '    Received string:    "' + v.split('\n').join('\n    ') + '"', '', '      at Object.<anonymous> (src/render.test.js:5:17)', '', 'Tests:       1 failed, 1 total'].join('\n');
  const vt = v => vitestOut('renders yaml', ['AssertionError: render mismatch', ...v.split('\n')]);
  const py = v => pytestOut('test_render', ['AssertionError: mismatch', '  got:', ...v.split('\n').map(l => '  ' + l)]);
  for (const [name, out] of [['go', go], ['jest', jest], ['vitest', vt], ['pytest', py]]) {
    for (const [a, b] of pairs) {
      assert.strictEqual(kind(entry(out(b)), entry(out(a))), 'uncertain', `${name} ${JSON.stringify([a, b])}`);
      assert.strictEqual(kind(entry(out(b)), entry(out(b))), 'preexisting', `${name} identici ${JSON.stringify(b)}`);
    }
    assert.strictEqual(kind(entry(out('items:\n  - b')), entry(out('items:\n  - a'))), 'new', `${name} valori diversi`);
  }
  // le righe vuote dopo la fine del blocco e il rientro di struttura del reporter non contano
  const sp = (pad, tail) => specOut('renders yaml', ['AssertionError [ERR_ASSERTION]: render mismatch', 'got:', 'items:', '  - a'].map(l => pad + l)) + tail;
  assert.strictEqual(kind(entry(sp('  ', '\n\n')), entry(sp('', ''))), 'preexisting');
});

test('195-R15-2 errori accorciati dal runner (spec di node: «...», «Lines skipped», «more items»; pytest «Full output truncated»): mai «già presenti»', { timeout: 300000 }, async t => {
  noTestCtx(t);
  const big = bad => ({ 't.test.js': "const test = require('node:test'); const assert = require('assert');\n" +
    `test('big list', () => { const exp = Array.from({ length: 300 }, (_, i) => i); assert.deepEqual(exp.map(i => (i === ${bad} ? -1 : i)), exp); });\n` });
  const strict = k => ({ 't.test.js': "const test = require('node:test'); const assert = require('assert');\n" +
    `test('prices', () => { const exp = Array.from({ length: 300 }, (_, i) => i); assert.deepStrictEqual(exp.map(i => (i < 200 ? i + 1 : i + ${k})), exp); });\n` });
  const nodes = [process.execPath, ...['/usr/bin/node'].filter(n => n !== process.execPath && fs.existsSync(n))];
  for (const n of nodes) {
    const spec = `"${n}" --test --test-reporter=spec`, tap = `"${n}" --test --test-reporter=tap`;
    // la differenza (250 contro 260) è nella parte che spec non mostra: incerto; identici: ancora incerto, non «nuovo»
    assert.strictEqual((await realPairIn(t, '', big(250), big(260), null, spec)).kind, 'uncertain', `${n} spec 250/260`);
    assert.strictEqual((await realPairIn(t, '', big(250), big(250), null, spec)).kind, 'uncertain', `${n} spec identici`);
    assert.strictEqual((await realPairIn(t, '', big(250), big(10), null, spec)).kind, 'new', `${n} spec differenza visibile`);
    { const k = (await realPairIn(t, '', strict(1), strict(2), null, spec)).kind; assert.ok(k === 'uncertain' || (majorOf(n) >= 22 && k === 'new'), `${n} spec Lines skipped: ${k}`); }
    // TAP stampa actual ed expected per intero: la firma non è troncata
    assert.strictEqual((await realPairIn(t, '', big(250), big(260), null, tap)).kind, 'new', `${n} tap 250/260`);
    assert.strictEqual((await realPairIn(t, '', big(250), big(250), null, tap)).kind, 'preexisting', `${n} tap identici`);
  }
  const sp = extra => specOut('export csv', ['AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '', "'0,customer 0,ok\\n' +", ...extra]);
  const e = entry(sp(["  '1,customer 1,ok\\n' +", '... 9500 more characters']));
  assert.strictEqual(e.sigs['export csv'].t, true);
  assert.strictEqual(kind(e, entry(sp(["  '1,customer 1,ok\\n' +", '... 9500 more characters']))), 'uncertain');
  assert.strictEqual(kind(entry(sp(["  '1,customer 1,ok\\n'"])), entry(sp(["  '1,customer 1,ok\\n'"]))), 'preexisting');
  const py = extra => pytestOut('test_rows', ['AssertionError: assert [0, 1, 2, 3] == [0, 1, 2, 4]', '  At index 3 diff: 3 != 4', ...extra]);
  const hid = ["  ...Full output truncated (2 lines hidden), use '-vv' to show"];
  assert.strictEqual(kind(entry(py(hid)), entry(py(hid))), 'uncertain');
  assert.strictEqual(kind(entry(py([])), entry(py([]))), 'preexisting');
  // una firma con t che non è true non è una firma valida (t: 0 non vuol dire «non troncata»)
  const bad = JSON.parse(JSON.stringify(e)); bad.sigs['export csv'].t = 0;
  assert.strictEqual(kind(bad, bad), 'uncertain');
});

test('195-R15-3 limite dichiarato: monorepo con spec in più cartelle, rosso senza il file del test nello stack ⇒ incerto (TAP dice il file: già presente)', { timeout: 300000 }, async t => {
  if (process.platform === 'win32') return;
  noTestCtx(t);
  const F = { 'packages/a/test/x.test.js': "const test = require('node:test');\ntest('slow sync', { timeout: 20 }, () => new Promise(r => setTimeout(r, 500)));\n",
    'packages/b/test/y.test.js': "require('node:test')('fine', () => {});\n" };
  const cmd = rep => `cd packages/a && "${process.execPath}" --test --test-reporter=${rep} test/*.test.js; a=$?; cd ../b && "${process.execPath}" --test --test-reporter=${rep} test/*.test.js; exit $a`;
  assert.strictEqual((await realPairIn(t, '', F, F, null, cmd('spec'))).kind, 'uncertain');
  assert.strictEqual((await realPairIn(t, '', F, F, null, cmd('tap'))).kind, 'preexisting');
});

test('195-R16-1 valori oltre la profondità di util.inspect nelle proprietà dell\'errore («[Object]», «[Array]»): spec mai «già presente»', { timeout: 300000 }, async t => {
  noTestCtx(t);
  const F = (v, arr) => ({ 'test/data.json': JSON.stringify(v), 'test/d.test.js': "const test = require('node:test'); const assert = require('assert'); const D = require('./data.json');\n" +
    (arr ? "test('deep', () => { assert.deepStrictEqual({ a: { b: [D] } }, { a: { b: [1] } }, 'list mismatch'); });\n"
      : "test('deep', () => { assert.deepStrictEqual({ a: { b: { c: D } } }, { a: { b: { c: 1 } } }, 'config mismatch'); });\n") });
  const nodes = [process.execPath, ...['/usr/bin/node'].filter(n => n !== process.execPath && fs.existsSync(n))];
  for (const n of nodes) for (const arr of [false, true]) {
    const spec = `"${n}" --test --test-reporter=spec test/*.test.js`, tap = `"${n}" --test --test-reporter=tap test/*.test.js`;
    assert.notStrictEqual((await realPairIn(t, '', F(2, arr), F(3, arr), null, spec)).kind, 'preexisting', `${n} spec ${arr} 2/3`);
    assert.strictEqual((await realPairIn(t, '', F(2, arr), F(2, arr), null, spec)).kind, 'uncertain', `${n} spec ${arr} identici`);
    // TAP stampa i valori per intero
    assert.strictEqual((await realPairIn(t, '', F(2, arr), F(3, arr), null, tap)).kind, 'new', `${n} tap ${arr} 2/3`);
    assert.strictEqual((await realPairIn(t, '', F(2, arr), F(2, arr), null, tap)).kind, 'preexisting', `${n} tap ${arr} identici`);
  }
  // fra apici, o il codice dell'errore («[ERR_ASSERTION]»), non sono segni di profondità
  const sp = v => specOut('deep', ['AssertionError [ERR_ASSERTION]: config mismatch', `actual: '${v}'`]);
  assert.strictEqual(kind(entry(sp('[Object]')), entry(sp('[Object]'))), 'preexisting');
  assert.strictEqual(entry(specOut('deep', ['Error: bad', '  body: { data: [Object] }'])).sigs.deep.t, true);
  assert.strictEqual(entry(specOut('deep', ['Error: bad', '  body: { data: [Map] }'])).sigs.deep.t, true);
  // (ciclo 19) anche quando assert ha scritto lui il diff: il segno conta sempre
  assert.strictEqual(entry(specOut('deep', ['AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:', '+ actual - expected', '', '  {', "+   a: [1, 2, { b: 'x' }]", "-   a: [1, 2, { b: 'y' }]", '  }', '    at TestContext.<anonymous> (/w/t.test.js:2:29) {', '  generatedMessage: true,', "  operator: 'deepStrictEqual',", '  actual: { a: [ 1, 2, [Object] ] },'])).sigs.deep.t, true);
});

test('195-R17-1 messaggio generato ma accorciato da assert (deepEqual, equal oltre 512 caratteri) e altri segni di util.inspect: spec mai «già presente»', { timeout: 300000 }, async t => {
  noTestCtx(t);
  const BIG = "const big = v => { const o = {}; for (let i = 0; i < 40; i++) o['key' + i] = 'value' + i; o.z = { a: { b: { c: v } } }; return o; };\n";
  const F = (v, call) => ({ 'test/data.json': JSON.stringify(v), 'test/d.test.js': "const test = require('node:test'); const assert = require('assert'); const D = require('./data.json');\n" + BIG + `test('big', () => { ${call}; });\n` });
  const nodes = [process.execPath, ...['/usr/bin/node'].filter(n => n !== process.execPath && fs.existsSync(n))];
  for (const n of nodes) {
    const spec = `"${n}" --test --test-reporter=spec test/*.test.js`;
    for (const call of ['assert.deepEqual(big(D), big(1))', 'assert.equal(big(D), big(1))']) {
      assert.notStrictEqual((await realPairIn(t, '', F(2, call), F(3, call), null, spec)).kind, 'preexisting', `${n} ${call} 2/3`);
      assert.strictEqual((await realPairIn(t, '', F(2, call), F(2, call), null, spec)).kind, 'uncertain', `${n} ${call} identici`);
    }
    // (ciclo 19) anche deepStrictEqual: i valori profondi rendono incerti pure i rossi identici; i diversi restano nuovi
    const s = 'assert.deepStrictEqual({ a: { b: { c: D } } }, { a: { b: { c: 1 } } })';
    assert.strictEqual((await realPairIn(t, '', F(2, s), F(2, s), null, spec)).kind, 'uncertain', `${n} deepStrictEqual identici`);
    assert.notStrictEqual((await realPairIn(t, '', F(2, s), F(3, s), null, spec)).kind, 'preexisting', `${n} deepStrictEqual 2/3`);
  }
  const tOf = lines => entry(specOut('p', ['Error: bad response', ...lines])).sigs.p.t;
  for (const v of ['[URL]', '[UUID]', '[DOMException]', '[Object: null prototype]', '[Getter/Setter]', '[Getter]']) assert.strictEqual(tOf([`  body: { data: ${v} }`]), true, v);
  for (const v of ["'[URL]'", '[Function: f]', '[Circular *1]']) assert.strictEqual(tOf([`  body: { data: ${v} }`]), undefined, v);
  assert.strictEqual(tOf(['  [ERR_ASSERTION]: x']), undefined);
  // nessun messaggio generato fa eccezione (ciclo 19: nemmeno deepStrictEqual)
  const gen = (op, last) => tOf(['    at TestContext.<anonymous> (/w/t.test.js:2:29) {', '  generatedMessage: true,', `  operator: '${op}',`, '  actual: { a: [Object] },', ...(last ? [last] : [])]);
  assert.strictEqual(gen('deepStrictEqual'), true);
  assert.strictEqual(gen('strictEqual'), true);
  assert.strictEqual(gen('deepEqual'), true);
  assert.strictEqual(gen('deepStrictEqual', "  + 'abc..."), true);
});

test('195-R18-1 segni di profondità fuori da actual ed expected (una proprietà aggiunta a un AssertionError generato): spec mai «già presente»', { timeout: 300000 }, async t => {
  noTestCtx(t);
  const F = (v, body) => ({ 'test/data.json': JSON.stringify(v), 'test/d.test.js': "const test = require('node:test'); const assert = require('assert'); const D = require('./data.json');\n" + body });
  const add = "test('ap', () => { try { assert.strictEqual(500, 200); } catch (e) { e.body = { error: { detail: { code: D } } }; throw e; } });\n";
  const cause = "test('ca', () => { try { assert.strictEqual(500, 200); } catch (e) { throw Object.assign(new Error('bad response', { cause: e }), { body: { error: { detail: { code: D } } } }); } });\n";
  const sdeep = "test('sd', () => { assert.deepStrictEqual({ a: { b: { c: D } } }, { a: { b: { c: 1 } } }); });\n";
  const nodes = [process.execPath, ...['/usr/bin/node'].filter(n => n !== process.execPath && fs.existsSync(n))];
  for (const n of nodes) {
    const spec = `"${n}" --test --test-reporter=spec test/*.test.js`;
    for (const b of [add, cause]) {
      assert.notStrictEqual((await realPairIn(t, '', F(2, b), F(3, b), null, spec)).kind, 'preexisting', `${n} ${b.slice(6, 8)} 2/3`);
      assert.strictEqual((await realPairIn(t, '', F(2, b), F(2, b), null, spec)).kind, 'uncertain', `${n} ${b.slice(6, 8)} identici`);
    }
    // (ciclo 19) nemmeno dentro actual ed expected di un diff completo il segno è perdonato
    assert.strictEqual((await realPairIn(t, '', F(2, sdeep), F(2, sdeep), null, spec)).kind, 'uncertain', `${n} deepStrictEqual identici`);
  }
  const tOf = lines => entry(specOut('p', ['AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '', '500 !== 200', '',
    '    at TestContext.<anonymous> (/w/t.test.js:2:29) {', '  generatedMessage: true,', "  code: 'ERR_ASSERTION',", ...lines, "  operator: 'strictEqual'", '}'])).sigs.p.t;
  assert.strictEqual(tOf(['  actual: { a: { b: [Object] } },', '  expected: { a: { b: [Object] } },']), true);
  assert.strictEqual(tOf(['  actual: 500,', '  expected: 200,', '  body: { error: { detail: [Object] } },']), true);
  assert.strictEqual(tOf(['  actual: {', '    a: { b: [Object] }', '  },', '  body: {', '    error: { detail: [Object] }', '  },']), true);
});

test('195-R19-1 actual o expected riassegnati in un AssertionError generato (il diff non li contiene): spec mai «già presente»', { timeout: 300000 }, async t => {
  noTestCtx(t);
  const F = (v, body) => ({ 'test/data.json': JSON.stringify(v), 'test/d.test.js': "const test = require('node:test'); const assert = require('assert'); const D = require('./data.json');\n" + body });
  const nodes = [process.execPath, ...['/usr/bin/node'].filter(n => n !== process.execPath && fs.existsSync(n))];
  for (const n of nodes) {
    const spec = `"${n}" --test --test-reporter=spec test/*.test.js`;
    for (const k of ['actual', 'expected']) {
      const b = `test('ra', () => { try { assert.strictEqual(500, 200); } catch (e) { e.${k} = { error: { detail: { code: D } } }; throw e; } });\n`;
      assert.notStrictEqual((await realPairIn(t, '', F(2, b), F(3, b), null, spec)).kind, 'preexisting', `${n} ${k} 2/3`);
      assert.strictEqual((await realPairIn(t, '', F(2, b), F(2, b), null, spec)).kind, 'uncertain', `${n} ${k} identici`);
    }
  }
  const tOf = lines => entry(specOut('p', ['AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:', '', '500 !== 200', '',
    '    at TestContext.<anonymous> (/w/t.test.js:2:29) {', '  generatedMessage: true,', "  code: 'ERR_ASSERTION',", ...lines, "  operator: 'strictEqual'", '}'])).sigs.p.t;
  assert.strictEqual(tOf(['  actual: { error: { detail: [Object] } },', '  expected: 200,']), true);
  assert.strictEqual(tOf(['  actual: 500,', '  expected: { error: { detail: [Object] } },']), true);
  assert.strictEqual(tOf(['  actual: 500,', '  expected: 200,']), undefined);
});
