'use strict';
require('./lang-it');
// Il ciclo test → correzione → test: la decisione pura (lib/fix.js nextTestFix) e il conto dei giri sulla scheda.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const FX = require('../lib/fix');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
function el() {
  const o = { dataset: {}, tagName: 'DIV', innerHTML: '', textContent: '', style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, querySelector: () => null, querySelectorAll: () => [], appendChild(c) { return c; }, setAttribute() {}, getAttribute: () => null, hasAttribute: () => false, contains: () => false, focus() {}, closest: () => null };
  return new Proxy(o, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : any()), set: (t, k, v) => { t[k] = v; return true; } });
}
function panel() {
  const ids = {}, win = {};
  const doc = new Proxy({}, { get: (t, k) => {
    if (k === 'addEventListener') return () => {};
    if (k === 'getElementById') return id => (ids[id] = ids[id] || el());
    if (k === 'querySelector') return () => null;
    if (k === 'querySelectorAll') return () => [];
    if (k === 'createElement') return () => el();
    if (k === 'activeElement') return null;
    return any();
  } });
  const ctx = vm.createContext({ document: doc, addEventListener: (type, fn) => { (win[type] = win[type] || []).push(fn); }, requestAnimationFrame: () => 0, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, console, innerWidth: 1280, innerHeight: 800 });
  ctx.window = vm.runInContext('globalThis', ctx);
  for (const m of read('extension.js').matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(read(path.join('media', m[1])), ctx, { filename: m[1] });
  vm.runInContext("window.MaatI18n.setLang('it')", ctx);
  return { ids, run: expr => vm.runInContext(expr, ctx), model: d => win.message.forEach(fn => fn({ data: { type: 'model', data: d } })) };
}

test('nextTestFix: rossi → giro 1, 2…; verdi → «dopo N giri»; codice uguale → stop; troppi giri → stop; dopo lo stop un codice nuovo riparte', () => {
  const N = (st, run, o) => FX.nextTestFix(st, run, { now: 5, ...o });
  assert.strictEqual(FX.TEST_FIX_MAX, 5);
  assert.deepStrictEqual(N(null, { ok: true, tree: 'a' }), { action: 'none', state: null }, 'verdi senza giri: niente');
  let r = N(null, { ok: false, tree: 'a', names: ['x'] });
  assert.deepStrictEqual(r, { action: 'fix', state: { n: 1, tree: 'a', ok: false, names: ['x'], at: 5 } });
  r = N(r.state, { ok: false, tree: 'b', names: ['y'] });
  assert.deepStrictEqual([r.action, r.state.n, r.state.names], ['fix', 2, ['y']]);
  const same = N(r.state, { ok: false, tree: 'b', names: ['y'] });
  assert.deepStrictEqual([same.action, same.state.n, same.state.stopped], ['stopSame', 2, 'same'], 'Claude non ha cambiato il codice');
  const g = N(r.state, { ok: true, tree: 'c' });
  assert.deepStrictEqual(g, { action: 'green', state: { n: 2, tree: 'c', ok: true, names: [], at: 5 } });
  assert.deepStrictEqual([N(g.state, { ok: false, tree: 'd' }).action, N(g.state, { ok: false, tree: 'd' }).state.n], ['fix', 1], 'dopo i verdi si riparte da 1');
  assert.deepStrictEqual(N(g.state, { ok: true, tree: 'd' }), { action: 'none', state: null }, 'verdi di nuovo: il conto vecchio si toglie');
  let s = null;
  for (let i = 1; i <= 5; i++) { s = N(s, { ok: false, tree: 't' + i }).state; assert.strictEqual(s.n, i); }
  const mx = N(s, { ok: false, tree: 't6', names: ['z'] });
  assert.deepStrictEqual([mx.action, mx.state.n, mx.state.stopped, mx.state.names], ['stopMax', 5, 'max', ['z']]);
  assert.strictEqual(N(mx.state, { ok: false, tree: 't6' }).action, 'stopMax', 'stesso codice: resta fermo');
  assert.deepStrictEqual([N(mx.state, { ok: false, tree: 'nuovo' }).action, N(mx.state, { ok: false, tree: 'nuovo' }).state.n], ['fix', 1], 'codice nuovo dopo lo stop: da capo');
  assert.strictEqual(N(same.state, { ok: false, tree: 'b' }).action, 'stopSame');
  assert.strictEqual(N({ n: 1, tree: null }, { ok: false, tree: null }).action, 'fix', 'senza albero non si ferma per «uguale»');
  assert.strictEqual(N(null, { ok: false, tree: 'a', names: Array.from({ length: 20 }, (_, i) => 'n' + i) }).state.names.length, 8, 'al massimo 8 nomi');
  assert.strictEqual(N('rotto', { ok: false, tree: 'a' }).state.n, 1, 'stato illeggibile: da capo');
});

test('scheda: ↻ con il numero di giri; verdi, in corso e fermato si distinguono e dicono che cosa è fallito (anche in inglese)', () => {
  const P = panel();
  const tag = f => P.run(`testFixTag(${JSON.stringify({ id: 'a', title: 'A', engine: 'claude', testFix: f })})`);
  assert.strictEqual(tag(null), '');
  assert.strictEqual(tag({ n: 0 }), '');
  const ok = tag({ n: 2, ok: true, stopped: null, names: [] });
  assert.match(ok, /class="tag ok"/); assert.match(ok, /↻ 2</); assert.match(ok, /Verdi dopo 2 giri fra correzione e test/);
  const run = tag({ n: 1, ok: false, stopped: null, names: ['applica lo sconto'] });
  assert.match(run, /class="tag warn"/); assert.match(run, /Giro 1: Claude corregge i test rossi/); assert.match(run, /Falliti: applica lo sconto\./);
  const st = tag({ n: 5, ok: false, stopped: 'max', names: ['b'] });
  assert.match(st, /class="tag ko"/); assert.match(st, /↻ 5 ■/); assert.match(st, /Ancora rossi dopo 5 giri: guarda tu\./);
  assert.match(tag({ n: 1, ok: false, stopped: 'same', names: [] }), /non ha cambiato il codice dall/);
  // la scheda del flusso lo mostra accanto all'esito dei test
  P.run("window.MaatI18n.setLang('en')");
  const en = tag({ n: 1, ok: false, stopped: null, names: ['x'] });
  assert.doesNotMatch(en, /Giro|corregge|Falliti/, en);
});
