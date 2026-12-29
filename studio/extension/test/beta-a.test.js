'use strict';
require('./lang-it');
// MAAT-01 (beta): lo stesso test rosso sul ramo e con la task non basta per dire «già presente»: serve lo stesso errore.
// Uscite realistiche dei runner principali (pytest, jest, vitest, node --test TAP e spec, go) stampate da comandi veri in
// cartelle diverse, con durate casuali, percorsi della cartella di lavoro, numeri di riga e indirizzi che cambiano; poi
// l'estensione intera (git vero, VS Code e Claude finti, DEV simulato che scrive il commit pubblicato su un file).
// Criteri: 1 stesso errore già presente ⇒ si prosegue (unione e DEV); 2 stesso test, errore diverso ⇒ niente unione né
// DEV; 3 test nuovo rosso ⇒ della task; 4 riferimento verde ⇒ della task; 5 uscita incompleta ⇒ mai «già presente»;
// 6 differenze irrilevanti ⇒ nessun blocco; 7 test corretti ⇒ si prosegue; 8 più suite coerenti; 9 prova di riferimento
// vecchia o di un'altra versione ⇒ rifatta.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { fakeVscode } = require('./helpers');
const S = require('../lib/studio');
const ATR = require('../lib/attribution');

process.env.MAAT_STUDIO_AUTO_RETRY_MS = process.env.MAAT_STUDIO_AUTO_RETRY_MS || '300';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = (t, p = 'maat-beta-a-') => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); if (t) t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* temporanea */ } }); return d; };

// Il «runner»: stampa l'uscita di un runner vero (caso.json: format, fails { nome: variante }, pass, shift). Varianti:
// A = valore atteso diverso (5 atteso, 4 ricevuto), B = TypeError/AttributeError, none = il runner non stampa i dettagli.
// Durate, indirizzi esadecimali e la cartella di lavoro cambiano a ogni corsa; shift sposta i numeri di riga.
const PRINT = String.raw`
const fs = require('fs'), path = require('path');
const c = JSON.parse(fs.readFileSync('caso.json', 'utf8'));
const cwd = process.cwd(), sh = c.shift || 0;
const ms = () => (Math.random() * 9 + 0.1).toFixed(3);
const hex = () => '0x7f' + Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
const L = n => 10 + sh + n;
const fails = Object.entries(c.fails || {}), pass = c.pass || ['adds'];
const o = [], p = s => o.push(s);
const nf = fails.length;
if (c.format === 'pytest') {
  p('============================= test session starts =============================='); p('rootdir: ' + cwd); p('collected ' + (nf + pass.length) + ' items'); p('');
  p('tests/test_shop.py ' + pass.map(() => '.').join('') + fails.map(() => 'F').join('') + '                                         [100%]'); p('');
  if (fails.some(([, v]) => v !== 'none')) p('=================================== FAILURES ===================================');
  for (const [n, v] of fails) {
    if (v === 'none') continue;
    p('________________________________ ' + n + ' _________________________________'); p('');
    p('    def ' + n + '():'); p('        cart = Cart()'); p('>       assert cart.total() == 5');
    if (v === 'A') { p('E       assert 4 == 5'); p('E        +  where 4 = <bound method Cart.total of <shop.Cart object at ' + hex() + '>>()'); p(''); p('tests/test_shop.py:' + L(2) + ': AssertionError'); }
    else { p(''); p(cwd + '/shop.py:' + L(0) + ': in total'); p('    return sum(i.price for i in self.items.values())'); p("E   AttributeError: 'NoneType' object has no attribute 'values'"); p(''); p('shop.py:' + L(0) + ': AttributeError'); }
  }
  p('=========================== short test summary info ============================');
  for (const [n, v] of fails) p('FAILED tests/test_shop.py::' + n + ' - ' + (v === 'B' ? "AttributeError: 'NoneType' object has no attribute 'values'" : 'assert 4 == 5'));
  p('========================= ' + (nf ? nf + ' failed, ' : '') + pass.length + ' passed in ' + ms() + 's ==========================');
} else if (c.format === 'jest') {
  p((nf ? 'FAIL' : 'PASS') + ' src/cart.test.js'); p('  cart');
  for (const n of pass) p('    ✓ ' + n + ' (' + Math.round(ms()) + ' ms)');
  for (const [n] of fails) p('    ✕ ' + n + ' (' + Math.round(ms()) + ' ms)');
  p('');
  for (const [n, v] of fails) {
    if (v === 'none') continue;
    p('  ● cart › ' + n); p('');
    if (v === 'A') { p('    expect(received).toBe(expected) // Object.is equality'); p(''); p('    Expected: 5'); p('    Received: 4'); }
    else p("    TypeError: Cannot read properties of undefined (reading 'items')");
    p(''); p('      ' + L(0) + " |   test('" + n + "', () => {"); p('    > ' + L(2) + ' |     expect(c.total()).toBe(5);'); p('         |                       ^'); p('      ' + L(3) + ' |   });'); p('');
    p('      at Object.<anonymous> (' + cwd + '/src/cart.test.js:' + L(2) + ':23)'); p('');
  }
  p('Test Suites: ' + (nf ? '1 failed, ' : '') + '1 total'); p('Tests:       ' + (nf ? nf + ' failed, ' : '') + pass.length + ' passed, ' + (nf + pass.length) + ' total'); p('Snapshots:   0 total'); p('Time:        ' + ms() + ' s'); p('Ran all test suites.');
} else if (c.format === 'vitest') {
  p(' ❯ src/cart.test.js (' + (nf + pass.length) + ' tests | ' + nf + ' failed) ' + Math.round(ms()) + 'ms');
  for (const n of pass) p('   ✓ cart > ' + n + ' ' + Math.round(ms()) + 'ms');
  for (const [n, v] of fails) { p('   × cart > ' + n + ' ' + Math.round(ms()) + 'ms'); if (v === 'A') p('     → expected 4 to be 5 // Object.is equality'); if (v === 'B') p("     → Cannot read properties of undefined (reading 'items')"); }
  p('');
  if (nf) { p('⎯⎯⎯⎯⎯⎯⎯ Failed Tests ' + nf + ' ⎯⎯⎯⎯⎯⎯⎯'); p(''); }
  let i = 0;
  for (const [n, v] of fails) {
    i++;
    p(' FAIL  src/cart.test.js > cart > ' + n);
    if (v === 'A') { p('AssertionError: expected 4 to be 5 // Object.is equality'); p(''); p('- Expected'); p('+ Received'); p(''); p('- 5'); p('+ 4'); p(''); p(' ❯ src/cart.test.js:' + L(2) + ':23'); }
    if (v === 'B') { p("TypeError: Cannot read properties of undefined (reading 'items')"); p(' ❯ Cart.total src/cart.js:' + L(0) + ':18'); }
    if (v !== 'none') { p('     ' + L(1) + "|     const c = new Cart();"); p('     ' + L(2) + '|     expect(c.total()).toBe(5);'); p('       |                       ^'); }
    p(''); p('⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[' + i + '/' + nf + ']⎯'); p('');
  }
  p(' Test Files  ' + (nf ? '1 failed' : '1 passed') + ' (1)'); p('      Tests  ' + (nf ? nf + ' failed | ' : '') + pass.length + ' passed (' + (nf + pass.length) + ')');
  p('   Start at  10:4' + Math.floor(Math.random() * 10) + ':22'); p('   Duration  ' + Math.round(ms() * 40) + 'ms (transform 20ms, setup 0ms, collect 15ms, tests 6ms)');
} else if (c.format === 'tap') {
  p('TAP version 13');
  let k = 0;
  for (const n of pass) { k++; p('# Subtest: ' + n); p('ok ' + k + ' - ' + n); p('  ---'); p('  duration_ms: ' + ms()); p('  ...'); }
  for (const [n, v] of fails) {
    k++; p('# Subtest: ' + n); p('not ok ' + k + ' - ' + n); p('  ---'); p('  duration_ms: ' + ms());
    if (v !== 'none') {
      p("  location: '" + path.join(cwd, 'cart.test.js') + ':' + L(0) + ":1'"); p("  failureType: 'testCodeFailure'");
      if (v === 'A') { p('  error: |-'); p('    Expected values to be strictly equal:'); p('    '); p('    4 !== 5'); p('    '); p("  code: 'ERR_ASSERTION'"); p("  name: 'AssertionError'"); p('  expected: 5'); p('  actual: 4'); p("  operator: 'strictEqual'"); }
      else { p('  error: "Cannot read properties of undefined (reading \'items\')"'); p("  code: 'ERR_TEST_FAILURE'"); p("  name: 'TypeError'"); }
      p('  stack: |-'); p('    TestContext.<anonymous> (' + path.join(cwd, 'cart.test.js') + ':' + L(2) + ':10)'); p('    Test.runInAsyncScope (node:async_hooks:206:9)');
    }
    p('  ...');
  }
  p('1..' + k); p('# tests ' + k); p('# suites 0'); p('# pass ' + pass.length); p('# fail ' + nf); p('# cancelled 0'); p('# skipped 0'); p('# todo 0'); p('# duration_ms ' + ms());
} else if (c.format === 'spec') {
  p('▶ cart');
  for (const n of pass) p('  ✔ ' + n + ' (' + ms() + 'ms)');
  for (const [n, v] of fails) {
    p('  ✖ ' + n + ' (' + ms() + 'ms)');
    if (v === 'A') { p('    AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:'); p('    '); p('    4 !== 5'); p('    '); p('        at TestContext.<anonymous> (' + cwd + '/cart.test.js:' + L(2) + ':12)'); p('        at Test.runInAsyncScope (node:async_hooks:206:9) {'); p('      generatedMessage: true,'); p("      code: 'ERR_ASSERTION',"); p('      actual: 4,'); p('      expected: 5,'); p("      operator: 'strictEqual'"); p('    }'); }
    if (v === 'B') { p("    TypeError [Error]: Cannot read properties of undefined (reading 'items')"); p('        at Cart.total (' + cwd + '/cart.js:' + L(0) + ':18)'); p('        at TestContext.<anonymous> (' + cwd + '/cart.test.js:' + L(2) + ':12)'); }
  }
  p('');
  if (nf) p('✖ cart (' + ms() + 'ms)'); else p('▶ cart (' + ms() + 'ms)');
  p('ℹ tests ' + (nf + pass.length)); p('ℹ suites 1'); p('ℹ pass ' + pass.length); p('ℹ fail ' + nf); p('ℹ duration_ms ' + ms());
} else if (c.format === 'go') {
  for (const n of pass) p('ok  	' + n);
  for (const [n, v] of fails) {
    p('--- FAIL: ' + n + ' (0.0' + Math.floor(Math.random() * 10) + 's)');
    if (v === 'A') p('    cart_test.go:' + L(2) + ': got 4, want 5');
    if (v === 'B') p('    cart_test.go:' + L(4) + ': Checkout: unexpected error: cart has no items');
  }
  p('FAIL'); p('FAIL	example.com/shop	0.0' + Math.floor(Math.random() * 90 + 10) + 's');
}
console.log(o.join('\n'));
process.exitCode = nf ? 1 : 0;
`;
const caso = (dir, c) => fs.writeFileSync(path.join(dir, 'caso.json'), JSON.stringify(c));
function runnerDir(t, c) { const d = tmp(t, 'maat-beta-a-run-'); fs.writeFileSync(path.join(d, 'print.js'), PRINT); caso(d, c); return d; }
// la voce per classify da una corsa vera (come extension.js finishTests)
const entryOf = (name, r) => ({ name, ok: !!r.ok, tail: String(r.tail || ''), code: r.code, ...S.countsOf(r), ...(Array.isArray(r.names) && r.namesFull ? { names: r.ok ? [] : r.names, namesFull: true } : {}), ...(r.sigs ? { sigs: r.sigs, sigsFull: !!r.sigsFull } : {}), ...(r.truncated ? { truncated: true } : {}) });
async function corsa(t, c, name = 'Test') { const d = runnerDir(t, c); return entryOf(name, await S.runCommand(d, 'node print.js')); }

// ---------- formati: stesso errore in un'altra cartella (6), errore diverso (2), dettagli assenti (5) ----------

for (const format of ['pytest', 'jest', 'vitest', 'tap', 'spec', 'go']) {
  const name = format === 'go' ? 'TestCheckout' : format === 'pytest' ? 'test_checkout' : 'checkout';
  test(`BA-F ${format}: stesso errore altrove ⇒ già presente; errore diverso ⇒ della task; dettagli assenti ⇒ incerto`, { timeout: 60000 }, async t => {
    const base = await corsa(t, { format, fails: { [name]: 'A' } });
    const same = await corsa(t, { format, fails: { [name]: 'A' }, shift: 7 });
    const other = await corsa(t, { format, fails: { [name]: 'B' }, shift: 7 });
    const none = await corsa(t, { format, fails: { [name]: 'none' } });
    assert.ok(base.names && base.names.length, JSON.stringify(base));
    const ts = Object.values(base.sigs || {});
    assert.ok(ts.length, 'firma estratta: ' + JSON.stringify(base));
    assert.deepStrictEqual(ATR.classify([same], [base]).kind, 'preexisting', JSON.stringify({ same: same.sigs, base: base.sigs, why: ATR.classify([same], [base]).why }));
    const cl = ATR.classify([other], [base]);
    assert.strictEqual(cl.kind, 'new', JSON.stringify(cl));
    assert.ok(cl.fresh.some(x => x.includes(`${name}: errore diverso da quello sul ramo`)), JSON.stringify(cl.fresh));
    // il runner non ha stampato i dettagli (con la task): incerto; dall'altra parte, o da entrambe, mai «già presente»
    // (jest e vitest senza il blocco dell'errore hanno anche meno nomi: allora è un nome in più, «della task»)
    assert.strictEqual(ATR.classify([none], [base]).kind, 'uncertain', JSON.stringify(ATR.classify([none], [base])));
    assert.notStrictEqual(ATR.classify([base], [none]).kind, 'preexisting');
    assert.notStrictEqual(ATR.classify([none], [none]).kind, 'preexisting');
  });
}

// node --test vero (TAP, il predefinito quando l'uscita non è un terminale, e spec), con node:test e node:assert
test('BA-R: node --test vero: stesso errore in un\'altra cartella con le righe spostate ⇒ già presente; errore diverso ⇒ della task', { timeout: 60000 }, async t => {
  const SRC = pre => `${pre}const test = require('node:test');\nconst assert = require('node:assert');\ntest.describe('cart', () => {\n  test.it('adds', () => { assert.strictEqual(1, 1); });\n  test.it('checkout', () => { const c = { total: () => ${pre.includes('ROTTO') ? 'undefined.items' : '4'} }; assert.strictEqual(c.total(), 5); });\n});\n`;
  // dentro node --test il figlio vedrebbe NODE_TEST_CONTEXT e non eseguirebbe i suoi test
  const ctx = process.env.NODE_TEST_CONTEXT; delete process.env.NODE_TEST_CONTEXT;
  t.after(() => { if (ctx !== undefined) process.env.NODE_TEST_CONTEXT = ctx; });
  for (const reporter of ['', ' --test-reporter=spec']) {
    const mk = pre => { const d = tmp(t, 'maat-beta-a-node-'); fs.writeFileSync(path.join(d, 'cart.test.js'), SRC(pre)); return d; };
    const run = async d => entryOf('Test', await S.runCommand(d, `"${process.execPath}" --test${reporter} cart.test.js`));
    const a = await run(mk(''));
    const b = await run(mk('// righe in più in testa\n\n\n'));
    const c = await run(mk('// ROTTO\n'));
    assert.ok(a.names.includes('checkout'), reporter + JSON.stringify(a));
    assert.ok(a.sigs && a.sigs.checkout, reporter + ' firma di checkout: ' + JSON.stringify(a.sigs) + a.tail);
    assert.strictEqual(ATR.classify([b], [a]).kind, 'preexisting', reporter + JSON.stringify({ a: a.sigs, b: b.sigs, why: ATR.classify([b], [a]).why }));
    const cl = ATR.classify([c], [a]);
    assert.strictEqual(cl.kind, 'new', reporter + JSON.stringify(cl));
    assert.ok(cl.fresh.some(x => /^checkout: errore diverso/.test(x)), JSON.stringify(cl.fresh));
  }
});

// ---------- 3, 4, 5, 8: il confronto ----------

test('BA-3/4: test nuovo rosso ⇒ della task; riferimento verde ⇒ della task', { timeout: 60000 }, async t => {
  const base = await corsa(t, { format: 'tap', fails: { checkout: 'A' } });
  const more = await corsa(t, { format: 'tap', fails: { checkout: 'A', refund: 'A' } });
  const cl = ATR.classify([more], [base]);
  assert.deepStrictEqual([cl.kind, cl.fresh], ['new', ['refund']]);
  const green = await corsa(t, { format: 'tap', fails: {} });
  assert.strictEqual(green.ok, true);
  const cl2 = ATR.classify([base], [green]);
  assert.deepStrictEqual([cl2.kind, cl2.fresh], ['new', ['checkout']]);
});

test('BA-5: uscita incompleta (coda tagliata senza firme, limiti superati) ⇒ incerto, mai già presente', { timeout: 60000 }, async t => {
  const base = await corsa(t, { format: 'jest', fails: { checkout: 'A' } });
  const task = await corsa(t, { format: 'jest', fails: { checkout: 'A' } });
  assert.strictEqual(ATR.classify([task], [base]).kind, 'preexisting');
  // firme raccolte ma un limite superato (righe perse): non valgono
  assert.strictEqual(ATR.classify([{ ...task, sigsFull: false }], [base]).kind, 'uncertain');
  assert.strictEqual(ATR.classify([task], [{ ...base, sigsFull: false }]).kind, 'uncertain');
  // corsa salvata senza firme (prima della v9) con la coda tagliata: dalla coda non si leggono
  const { sigs, sigsFull, ...old } = task; void sigs; void sigsFull;
  assert.strictEqual(ATR.classify([{ ...old, truncated: true, namesFull: true }], [base]).kind, 'uncertain');
  // la stessa corsa senza firme ma con la coda intera: le firme si leggono dalla coda
  assert.strictEqual(ATR.classify([old], [base]).kind, 'preexisting');
  // un blocco con una riga lunghissima (oltre il limite) non ha firma
  const long = `FAIL src/a.test.js\n  ✕ checkout (3 ms)\n\n  ● cart › checkout\n\n    ${'x'.repeat(5000)}\n\nTests:       1 failed, 1 total\n`;
  const FX = require('../lib/fix');
  const p = FX.sigParser(); for (const l of long.split('\n')) p.line(l);
  assert.deepStrictEqual(FX.resolveSigs(['cart › checkout'], p.done()), {}, 'riga oltre il limite: nessuna firma');
});

test('BA-8: più suite: una con lo stesso errore e una con un errore diverso ⇒ della task; entrambe uguali ⇒ già presenti; una incerta ⇒ incerto', { timeout: 60000 }, async t => {
  const bu = await corsa(t, { format: 'vitest', fails: { checkout: 'A' } }, 'unit');
  const ba = await corsa(t, { format: 'pytest', fails: { test_refund: 'A' } }, 'api');
  const tu = await corsa(t, { format: 'vitest', fails: { checkout: 'A' }, shift: 2 }, 'unit');
  const taSame = await corsa(t, { format: 'pytest', fails: { test_refund: 'A' }, shift: 2 }, 'api');
  const taOther = await corsa(t, { format: 'pytest', fails: { test_refund: 'B' } }, 'api');
  const taNone = await corsa(t, { format: 'pytest', fails: { test_refund: 'none' } }, 'api');
  assert.strictEqual(ATR.classify([tu, taSame], [bu, ba]).kind, 'preexisting');
  const cl = ATR.classify([tu, taOther], [bu, ba]);
  assert.strictEqual(cl.kind, 'new');
  assert.deepStrictEqual(cl.fresh.length, 1, JSON.stringify(cl.fresh));
  assert.match(cl.fresh[0], /^tests\/test_shop\.py::test_refund: errore diverso/);
  const cl2 = ATR.classify([tu, taNone], [bu, ba]);
  assert.strictEqual(cl2.kind, 'uncertain', JSON.stringify(cl2));
  assert.ok(cl2.why.some(w => /^api: errore di tests\/test_shop\.py::test_refund non confrontabile/.test(w)), JSON.stringify(cl2.why));
});

// ---------- 9: evidenze vecchie ----------

test('BA-9: prova di riferimento in cache: riusata sullo stesso albero; scaduta, di un altro sistema o di prima della v9 ⇒ rifatta; integrazione v8 ⇒ rifatta', { timeout: 60000 }, async t => {
  const root = tmp(t);
  const repo = path.join(root, 'r'); fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'a');
  const suites = [{ name: 'Test', command: 'node t.js' }];
  let runs = 0;
  const run = async (r, sha) => { runs++; return { baseSha: sha, mergedTree: sh(repo, 'rev-parse', `${sha}^{tree}`), suites: [{ name: 'Test', ok: false, code: 1, tail: 'not ok 1 - x', failed: 1, passed: 0, names: ['x'], namesFull: true, sigs: { x: { h: 'abc', s: 'e' } }, sigsFull: true }] }; };
  const head = sh(repo, 'rev-parse', 'main');
  const first = await ATR.baselineAt(repo, head, suites, { run });
  assert.deepStrictEqual([runs, first.cached], [1, false]);
  assert.deepStrictEqual(first.suites[0].sigs, { x: { h: 'abc', s: 'e' } }, 'le firme entrano nella prova salvata');
  const again = await ATR.baselineAt(repo, head, suites, { run });
  assert.deepStrictEqual([runs, again.cached], [1, true], 'stesso albero, stesse suite, nuova: riusata');
  const dir = path.join(await S.home(repo), 'tests', 'riferimento');
  const files = fs.readdirSync(dir);
  assert.strictEqual(files.length, 1);
  const file = path.join(dir, files[0]);
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.strictEqual(rec.v, 'v9');
  assert.match(rec.runtime, new RegExp(`^${process.platform}\\nnode${process.versions.node.split('.')[0]}$`));
  // scaduta (8 giorni)
  fs.writeFileSync(file, JSON.stringify({ ...rec, at: Date.now() - 8 * 24 * 3600 * 1000 }));
  const old = await ATR.baselineAt(repo, head, suites, { run });
  assert.deepStrictEqual([runs, old.cached], [2, false], 'prova di 8 giorni fa riusata');
  // un altro sistema o un'altra versione di node nello stesso file
  fs.writeFileSync(file, JSON.stringify({ ...rec, at: Date.now(), runtime: 'altro\nnode99' }));
  await ATR.baselineAt(repo, head, suites, { run });
  assert.strictEqual(runs, 3, 'prova di un altro sistema riusata');
  // scritta da una versione di prima (senza v9)
  const { v, ...noV } = rec; void v;
  fs.writeFileSync(file, JSON.stringify({ ...noV, at: Date.now() }));
  await ATR.baselineAt(repo, head, suites, { run });
  assert.strictEqual(runs, 4, 'prova di prima della v9 riusata');
  // la prova d'integrazione salvata con counts v8 (senza firme) non si riusa
  let iruns = 0;
  const task = { id: 'tsk', worktree: repo };
  const irun = async (r, into, tasks, s, { file: f }) => { iruns++; const res = { ok: false, key: S.combinedKey(head, [{ id: 'tsk', tree: await require('../lib/git').contentTree(repo) }], 'main'), config: S.suitesKey(s), suites: [{ name: 'Test', ok: false, code: 1, tail: '' }], counts: 'v9' }; S.writeJson(f, res); return res; }; // 0.19.5 (MAAT-03): una prova senza la suite richiesta è incompleta e non si salva
  await ATR.integrate(repo, 'main', task, suites, { run: irun });
  await ATR.integrate(repo, 'main', task, suites, { run: irun });
  assert.strictEqual(iruns, 1, 'integrazione v9 riusata');
  const ifile = path.join(await S.home(repo), 'tests', 'integra-tsk.json');
  fs.writeFileSync(ifile, JSON.stringify({ ...JSON.parse(fs.readFileSync(ifile, 'utf8')), counts: 'v8' }));
  await ATR.integrate(repo, 'main', task, suites, { run: irun });
  assert.strictEqual(iruns, 2, 'integrazione v8 riusata');
});

// ---------- 1, 2, 5, 6, 7: l'estensione intera ----------

const lastModel = f => f.posted.filter(m => m.type === 'model').pop().data;
function setup(t, first) {
  const root = tmp(null);
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'print.js'), PRINT);
  caso(repo, first);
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
  // DEV simulato, innocuo: scrive ambiente e commit pubblicato
  const log = path.join(root, 'pubblicati.txt');
  const cmd = `node -e "require('fs').appendFileSync(process.argv[1], process.env.MAAT_DEPLOY_ENV + ' ' + require('child_process').execSync('git rev-parse HEAD', { encoding: 'utf8' }))" "${log.replace(/\\/g, '/')}"`;
  const pubs = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const task = id => lastModel(f).projects[0].tasks.find(x => x.id === id);
  const wait = async (ok, what, n = 900) => { for (let i = 0; i < n && !ok(); i++) { await sleep(50); await refresh(); } assert.ok(ok(), what); };
  const said = () => f.terminals.flatMap(x => x.sent).filter(x => /I test di questa task sono rossi/.test(x));
  return { root, repo, f, refresh, status, log, cmd, pubs, task, wait, said, out: () => outText.join('') };
}
async function start(E) {
  await S.saveSettings(E.repo, { testCommand: 'node print.js' });
  await E.f.vscode._cmds['maatStudio.open']();
  await E.f.send({ type: 'ready' });
  await E.f.send({ type: 'action', action: 'deploySave', project: E.repo, arg: { env: 'dev', cmd: E.cmd, url: '' } });
  await E.refresh();
}
async function taskWith(E, title, c) {
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: title, mode: 'change', start: 'go' } });
  const T = lastModel(E.f).projects[0].tasks.find(x => x.title === title);
  E.status(T.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  fs.writeFileSync(path.join(T.worktree, 'lavoro.txt'), title + '\n');
  caso(T.worktree, c);
  E.status(T.worktree, { step: 'done', state: 'done' });
  await E.refresh();
  return T;
}
const verdictOf = T => { try { return JSON.parse(fs.readFileSync(path.join(T.worktree, '.maat', 'studio', 'test-verdict.json'), 'utf8')); } catch { return null; } };
// fermata: un verdetto che non lascia unire («già presenti» invece porta all'unione, che si aspetta)
const stopped = T => () => { const v = verdictOf(T); return !!(v && v.kind && v.kind !== 'preexisting'); };
// unita o no, e che cosa è andato su DEV: dopo un'unione si aspetta DEV fino a 20 s
async function outcome(E, T, settled) {
  await E.wait(() => E.task(T.id).st === 'merged' || settled(), 'un esito: unita o fermata');
  const merged = E.task(T.id).st === 'merged';
  if (merged) { for (let i = 0; i < 400 && !E.pubs().length; i++) await sleep(50); }
  await sleep(1500); await E.refresh();
  return { merged: E.task(T.id).st === 'merged', pubs: E.pubs(), head: sh(E.repo, 'rev-parse', 'main') };
}

// CONTROPROVA (2): sul ramo «checkout» fallisce per un valore atteso diverso; la task lo fa fallire per un TypeError.
// Stesso nome, stessi numeri, stessa uscita (1): in 0.19.3 la task si univa da sola e DEV partiva.
test('BA-E2 (controprova checkout): stesso test, errore diverso dal ramo ⇒ niente unione automatica né DEV, giro di correzione', { timeout: 240000 }, async t => {
  const E = setup(t, { format: 'tap', fails: { checkout: 'A' }, pass: ['adds', 'removes'] });
  await start(E);
  const head = sh(E.repo, 'rev-parse', 'main');
  const T = await taskWith(E, 'Sconti', { format: 'tap', fails: { checkout: 'B' }, pass: ['adds', 'removes'], shift: 4 });
  const res = await outcome(E, T, stopped(T));
  assert.deepStrictEqual({ merged: res.merged, pubs: res.pubs, moved: res.head !== head }, { merged: false, pubs: [], moved: false }, 'la task con un errore nuovo nello stesso test è stata unita e/o pubblicata su DEV');
  const v = verdictOf(T);
  assert.strictEqual(v.kind, 'new', JSON.stringify(v));
  assert.ok(v.fresh.some(x => /^checkout: errore diverso da quello sul ramo di riferimento/.test(x) && /TypeError|Cannot read/.test(x)), JSON.stringify(v.fresh));
  await E.wait(() => E.said().length > 0, 'giro di correzione chiesto a Claude');
  assert.match(E.said()[0], /checkout: errore diverso/);
});

test('BA-E1+6: stesso errore già sul ramo, con durate, cartella e numeri di riga diversi ⇒ si unisce da sola e DEV pubblica il commit unito', { timeout: 240000 }, async t => {
  const E = setup(t, { format: 'tap', fails: { checkout: 'A' }, pass: ['adds', 'removes'] });
  await start(E);
  const T = await taskWith(E, 'Etichette', { format: 'tap', fails: { checkout: 'A' }, pass: ['adds', 'removes'], shift: 9 });
  const res = await outcome(E, T, () => false);
  assert.strictEqual(res.merged, true, E.out().slice(-3000));
  assert.strictEqual(verdictOf(T) === null || verdictOf(T).kind === 'preexisting', true);
  assert.match(E.out(), /Esito del confronto: gli stessi test falliscono anche su main/);
  await E.wait(() => E.pubs().length === 1, 'DEV pubblicato: ' + E.pubs().join(' | '));
  assert.strictEqual(E.pubs()[0], `dev ${res.head}`, 'su DEV il commit unito');
  assert.deepStrictEqual(E.said(), [], 'nessun giro di correzione per rossi già presenti');
});

test('BA-E5: con la task il runner non stampa i dettagli del fallimento ⇒ incerto, niente unione né DEV, nessun giro', { timeout: 240000 }, async t => {
  const E = setup(t, { format: 'tap', fails: { checkout: 'A' }, pass: ['adds'] });
  await start(E);
  const T = await taskWith(E, 'Muta', { format: 'tap', fails: { checkout: 'none' }, pass: ['adds'] });
  const res = await outcome(E, T, stopped(T));
  assert.deepStrictEqual([res.merged, res.pubs], [false, []]);
  const v = verdictOf(T);
  assert.strictEqual(v.kind, 'uncertain', JSON.stringify(v));
  assert.ok(v.why.some(w => /errore di checkout non confrontabile/.test(w)), JSON.stringify(v.why));
});

// Aggiornamento dalla 0.19.4: il verdetto salvato allora (con le corse confrontate, senza v: 'v9') guardava solo i nomi.
// Un «già presenti» di allora non vale più: il confronto si rifà con le firme, e un errore diverso non si unisce.
test('BA-E9: verdetto «già presenti» della 0.19.4 (prima della v9) su un errore diverso: non vale più, niente unione né DEV', { timeout: 240000 }, async t => {
  const E = setup(t, { format: 'tap', fails: { checkout: 'A' }, pass: ['adds', 'removes'] });
  await start(E);
  const head = sh(E.repo, 'rev-parse', 'main');
  const T = await taskWith(E, 'Vecchio verdetto', { format: 'tap', fails: { checkout: 'B' }, pass: ['adds', 'removes'] });
  await E.wait(stopped(T), 'confronto di adesso: errore diverso');
  // come l'avrebbe scritto la 0.19.4: le corse confrontate ci sono, la versione no, e il verdetto dice «già presenti»
  const vf = path.join(T.worktree, '.maat', 'studio', 'test-verdict.json');
  const v = verdictOf(T); delete v.v; v.kind = 'preexisting'; v.fresh = []; delete v.why; fs.writeFileSync(vf, JSON.stringify(v));
  await E.refresh();
  assert.ok(!E.task(T.id).testVerdict || E.task(T.id).testVerdict.kind !== 'preexisting', 'il verdetto della 0.19.4 vale ancora: ' + JSON.stringify(E.task(T.id).testVerdict));
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  for (let i = 0; i < 40; i++) { await sleep(150); await E.refresh(); }
  // (la task può essere tornata a Claude per un giro di correzione: «run»; mai «merged»)
  assert.deepStrictEqual({ merged: E.task(T.id).st === 'merged', moved: sh(E.repo, 'rev-parse', 'main') !== head, pubs: E.pubs() }, { merged: false, moved: false, pubs: [] }, 'unita e/o pubblicata su un verdetto della 0.19.4');
});

test('BA-E7: la task corregge il test rosso del ramo ⇒ verdi, si unisce da sola e DEV pubblica', { timeout: 240000 }, async t => {
  const E = setup(t, { format: 'tap', fails: { checkout: 'A' }, pass: ['adds'] });
  await start(E);
  const T = await taskWith(E, 'Corretta', { format: 'tap', fails: {}, pass: ['adds', 'checkout'] });
  const res = await outcome(E, T, () => false);
  assert.strictEqual(res.merged, true);
  await E.wait(() => E.pubs().length === 1, 'DEV pubblicato');
  assert.strictEqual(E.pubs()[0], `dev ${res.head}`);
});

// Revisione D, ciclo 1: una corsa salvata dalla 0.19.3 (counts 'v8') con 2 falliti di cui uno solo ha un nome leggibile.
// Il verdetto si rifà dalle corse salvate: senza i conteggi della v8 il fallito senza nome spariva, restava il solo
// test rosso anche sul ramo con lo stesso errore e il rosso risultava «già presente» ⇒ unione e DEV.
test('BA-E10: corsa della 0.19.3 con un fallito senza nome: il verdetto rifatto non è «già presente», niente unione senza una corsa nuova', { timeout: 240000 }, async t => {
  const E = setup(t, { format: 'tap', fails: { checkout: 'A' }, pass: ['adds', 'removes'] });
  await start(E);
  const head = sh(E.repo, 'rev-parse', 'main');
  await E.f.send({ type: 'action', action: 'createTask', project: E.repo, arg: { request: 'Corsa vecchia', mode: 'change', start: 'go' } });
  const T = lastModel(E.f).projects[0].tasks.find(x => x.title === 'Corsa vecchia');
  // ferma a «fatta»: la prova di adesso (stesso errore del ramo) non deve unirla prima che la corsa diventi «vecchia»
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'done' });
  E.status(T.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  fs.writeFileSync(path.join(T.worktree, 'lavoro.txt'), 'corsa vecchia\n');
  caso(T.worktree, { format: 'tap', fails: { checkout: 'A' }, pass: ['adds', 'removes'] });
  E.status(T.worktree, { step: 'done', state: 'done' });
  await E.refresh();
  await E.wait(() => !!verdictOf(T), 'verdetto della prova di adesso');
  // come l'avrebbe salvata la 0.19.3: conteggi v8 (2 falliti), nessuna firma, il secondo fallito senza nome nell'uscita
  const rf = path.join(await S.home(E.repo), 'tests', `${T.id}.json`);
  const runs = JSON.parse(fs.readFileSync(rf, 'utf8'));
  const r = runs.filter(x => !x.targeted).slice(-1)[0];
  assert.ok(r && !r.ok && String(r.tail).length < 5900, 'una corsa rossa, completa');
  r.counts = 'v8'; r.failed = 2; delete r.sigs; delete r.sigsFull; delete r.names; delete r.namesFull;
  fs.writeFileSync(rf, JSON.stringify(runs));
  // e un verdetto «già presenti» senza versione, che quindi si rifà dalle corse salvate
  const vf = path.join(T.worktree, '.maat', 'studio', 'test-verdict.json');
  const v = verdictOf(T); delete v.v; v.kind = 'preexisting'; v.fresh = []; delete v.why; fs.writeFileSync(vf, JSON.stringify(v));
  await E.refresh();
  await E.f.send({ type: 'action', action: 'setStop', project: E.repo, id: T.id, arg: 'dev' });
  for (let i = 0; i < 80 && E.task(T.id).st !== 'merged'; i++) { await sleep(150); await E.refresh(); }
  // con i conteggi della v8 i falliti sono 2 contro 1 sul ramo: della task, e i test si rifanno (E12; la corsa vera che
  // segue trova il solo rosso del ramo e allora l'unione è giusta). Senza, «già presente»: unita e pubblicata dalla corsa vecchia.
  const later = JSON.parse(fs.readFileSync(rf, 'utf8')).filter(x => !x.targeted && x.at > r.at);
  assert.ok(E.task(T.id).st !== 'merged' || later.length >= 1, 'unita dalla corsa della 0.19.3, senza una corsa nuova: ' + JSON.stringify(verdictOf(T)));
});

// Ciclo 2 (doppio avvio): Claude chiude il giro di correzione (al lavoro → fatta) mentre il giro è aperto. I test partono
// dal passaggio; il controllo del giro di correzione, nello stesso aggiornamento, non deve farli partire una seconda volta
// (prima: «I test sono già in corso», o una seconda corsa).
test('BA-E11 giro di correzione chiuso da Claude (al lavoro → fatta): i test partono una volta sola', { timeout: 240000 }, async t => {
  const E = setup(t, { format: 'tap', pass: ['adds', 'removes'] });
  await start(E);
  const T = await taskWith(E, 'Rotta', { format: 'tap', fails: { checkout: 'B' }, pass: ['adds', 'removes'] });
  await E.wait(() => E.said().length >= 1, 'giro di correzione aperto (messaggio all\'agente)');
  await E.refresh(); // MAAT-04 (0.19.5): il modello letto dopo il messaggio, non quello di un aggiornamento partito prima
  const tf = E.task(T.id).testFix;
  assert.ok(tf && !tf.ok && tf.at, 'giro aperto: ' + JSON.stringify(tf));
  const toasts = () => E.f.posted.filter(m => m.type === 'toast' && /già in corso/.test(m.text)).map(m => m.text);
  const runsBefore = (E.out().match(/Test automatici/g) || []).length;
  const rf = path.join(await S.home(E.repo), 'tests', `${T.id}.json`);
  const after = () => { try { return JSON.parse(fs.readFileSync(rf, 'utf8')).filter(x => !x.targeted && x.at > tf.at).length; } catch { return 0; } };
  const n0 = toasts().length;
  // Claude corregge: al lavoro, poi fatta con i test verdi
  E.status(T.worktree, { step: 'plan', state: 'running' });
  await E.refresh();
  caso(T.worktree, { format: 'tap', pass: ['adds', 'removes', 'checkout'] });
  E.status(T.worktree, { step: 'done', state: 'done' });
  await E.refresh();
  await E.wait(() => E.task(T.id).st === 'merged', 'unita dopo la correzione');
  await sleep(1500); await E.refresh();
  assert.deepStrictEqual(toasts().slice(n0), [], 'test avviati due volte');
  assert.strictEqual(after(), 1, 'una sola corsa completa dopo l\'apertura del giro');
  assert.strictEqual((E.out().match(/Test automatici/g) || []).length, runsBefore, 'nessun errore dei test automatici: ' + E.out().slice(-800));
});

// Ciclo 3: il giro di correzione aperto da poco (la task è ancora «fatta», Claude non ha cominciato) non fa rifare i test
// sullo stesso codice; quando Claude riscrive «fatta» senza che si veda il passaggio «al lavoro», i test si rifanno una volta.
test('BA-E11b giro di correzione: nessuna corsa prima che Claude riscriva lo stato; poi una sola, e la task si unisce', { timeout: 240000 }, async t => {
  const E = setup(t, { format: 'tap', pass: ['adds', 'removes'] });
  await start(E);
  const T = await taskWith(E, 'Rotta2', { format: 'tap', fails: { checkout: 'B' }, pass: ['adds', 'removes'] });
  await E.wait(() => E.said().length >= 1, 'giro di correzione aperto (messaggio all\'agente)');
  // MAAT-04 (0.19.5): il giro si salva (test-fix.json) prima del messaggio all'agente, ma il modello visto qui può venire
  // da un aggiornamento partito prima del salvataggio e finito dopo il messaggio (sotto carico: «giro aperto: null»).
  // refresh() aspetta sempre un aggiornamento cominciato dopo la chiamata (extension.js, refresh): quello vede il giro.
  await E.refresh();
  const rf = path.join(await S.home(E.repo), 'tests', `${T.id}.json`);
  const tf = E.task(T.id).testFix;
  assert.ok(tf && !tf.ok && tf.at, 'giro aperto: ' + JSON.stringify(tf));
  // le corse complete partite dopo l'apertura del giro
  const after = () => { try { return JSON.parse(fs.readFileSync(rf, 'utf8')).filter(x => !x.targeted && x.at > tf.at).length; } catch { return 0; } };
  // qualche giro di aggiornamento con lo stato non riscritto: nessuna corsa sullo stesso codice
  for (let i = 0; i < 30; i++) { await sleep(50); await E.refresh(); }
  await sleep(2500); await E.refresh();
  assert.strictEqual(after(), 0, 'test rifatti sullo stesso codice prima che Claude cominciasse');
  assert.ok(!(lastModel(E.f).projects[0].running || []).includes(T.id), 'test in corso sullo stesso codice prima che Claude cominciasse');
  assert.notStrictEqual(E.task(T.id).st, 'merged');
  // Claude corregge e riscrive «fatta» (il passaggio «al lavoro» non si vede qui)
  await sleep(20);
  caso(T.worktree, { format: 'tap', pass: ['adds', 'removes', 'checkout'] });
  E.status(T.worktree, { step: 'done', state: 'done', updated: new Date().toISOString() });
  await E.wait(() => E.task(T.id).st === 'merged', 'unita dopo la correzione');
  assert.strictEqual(after(), 1, 'una sola corsa dopo la correzione');
});
