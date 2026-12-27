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
  assert.match(st, /class="tag warn"/); assert.match(st, /↻ 5 ■/); assert.match(st, /Ancora rossi dopo 5 giri: guarda tu\./);
  // mai il rosso: troppi giri è ambra; codice non cambiato (rossi solo con la task) è ambra «guarda tu», non si unisce
  const same = tag({ n: 1, ok: false, stopped: 'same', names: [] });
  assert.match(same, /class="tag warn"/); assert.match(same, /↻ 1 ■/); assert.match(same, /falliscono solo con la task: non si unisce da sola\. Guarda tu/);
  assert.doesNotMatch(st + same + run, /tag ko/);
  // la scheda del flusso lo mostra accanto all'esito dei test
  P.run("window.MaatI18n.setLang('en')");
  const en = tag({ n: 1, ok: false, stopped: null, names: ['x'] });
  assert.doesNotMatch(en, /Giro|corregge|Falliti/, en);
});

// L'utente: «non deve essere rosso… vederlo rosso e bloccato lì finché non intervengo». Il nodo Test del flusso: mentre
// Claude corregge è «in corso»; «non per la task» (grigio, la linea prosegue) solo dal confronto con il ramo di unione;
// fermato perché il codice non cambia, o dopo troppi giri, è ambra «guarda tu». Il rosso resta solo per i test rossi
// senza giro di correzione.
test('nodo Test: mai rosso durante il giro di correzione né per un guasto che non è della task', () => {
  const P = panel();
  const p = { repo: '/r', testCommand: 'npm test', testSuites: [], running: [] };
  const red = { ok: false, failed: 1, passed: 3, at: Date.now(), command: 'npm test', ms: 1000 };
  const T = o => ({ id: 'a', title: 'A', engine: 'claude', st: 'done', worktree: '/w', testState: 'fresh', lastTest: red, suites: [], ...o });
  const node = t => P.run(`(() => { const p = ${JSON.stringify(p)}, t = ${JSON.stringify(t)}; const k = testStep(p, t); return { k, html: testNode(p, t, k) }; })()`);
  const plain = node(T({}));
  assert.strictEqual(plain.k, 'ko'); assert.match(plain.html, /node stop/, 'senza giro: rosso come prima');
  const fixing = JSON.parse(JSON.stringify(node(T({ st: 'run', testFix: { n: 2, ok: false, stopped: null, names: ['sconto'] } }))));
  assert.strictEqual(fixing.k, 'fixing'); assert.match(fixing.html, /node run/); assert.match(fixing.html, /Claude corregge · giro 2/); assert.match(fixing.html, /Falliti: sconto/);
  // «non per la task» solo dal confronto: gli stessi test rossi anche sul ramo di unione, senza la task
  const VP = { kind: 'preexisting', fresh: [], into: 'main' };
  const nt = JSON.parse(JSON.stringify(node(T({ testVerdict: VP }))));
  assert.strictEqual(nt.k, 'notTask'); assert.match(nt.html, /node skip/); assert.match(nt.html, /rossi anche su main/); assert.match(nt.html, /La task prosegue verso l/);
  // Claude non cambia il codice ma su main i test passano: fermata, ambra «guarda tu»
  const sm = JSON.parse(JSON.stringify(node(T({ testFix: { n: 1, ok: false, stopped: 'same', names: [] } }))));
  assert.strictEqual(sm.k, 'fixstop'); assert.match(sm.html, /node you/);
  const mx = JSON.parse(JSON.stringify(node(T({ testFix: { n: 5, ok: false, stopped: 'max', names: [] } }))));
  assert.strictEqual(mx.k, 'fixstop'); assert.match(mx.html, /node you/); assert.match(mx.html, /5 giri, non risolti/);
  for (const x of [fixing, nt, sm, mx]) assert.doesNotMatch(x.html, /node stop|✕/, x.k);
  // giro mandato ma la sessione si è fermata: nessuno corregge, non «Claude corregge» (ambra: la task non è fatta)
  assert.strictEqual(node(T({ st: 'stop', testFix: { n: 1, ok: false, stopped: null, names: [] } })).k, 'kowork');
  // «non per la task» vale solo per il codice provato: cambiato il codice, i test sono da rifare
  assert.strictEqual(node(T({ testState: 'stale', testVerdict: VP })).k, 'stale');
  // la scheda: etichetta dei test non rossa mentre corregge o se non per la task; la casella «Fatta» lo dice
  const card = t => P.run(`lastTests(${JSON.stringify(t)})`);
  assert.doesNotMatch(card(T({ testFix: { n: 1, ok: false, stopped: null, names: [] } })), /tag ko/);
  assert.doesNotMatch(card(T({ testVerdict: VP })), /tag ko/);
  assert.match(card(T({})), /tag ko/);
  const v = JSON.parse(JSON.stringify(P.run(`testVerdict(${JSON.stringify(p)}, ${JSON.stringify(T({ testVerdict: VP }))})`)));
  assert.strictEqual(v.k, 'nottask'); assert.match(v.html, /Test rossi, ma non per questa task/); assert.doesNotMatch(v.html, /c-red/);
  // in inglese
  P.run("window.MaatI18n.setLang('en')");
  assert.match(node(T({ testVerdict: VP })).html, /red on main too/);
});

test('«Quando è fatta»: quattro scelte, dalla sosta prima dell\'unione alla produzione; DEV mancante ⇒ «Imposta…»', () => {
  const P = panel();
  const pick = (cur, dep) => P.run(`stopPicker(${JSON.stringify({ repo: '/r', deploy: dep || {} })}, ${JSON.stringify(cur)}, 'data-stop')`);
  const h = pick('done', { dev: 'x' });
  for (const k of ['done', 'merge', 'dev', 'prod']) assert.match(h, new RegExp(`data-stop="${k}"`));
  assert.match(h, /class="on" data-stop="done"/); assert.match(h, /fermati prima dell/);
  assert.doesNotMatch(pick('done', {}), /Imposta…/, 'ferma prima dell\'unione: DEV non serve');
  assert.doesNotMatch(pick('merge', {}), /Imposta…/);
  assert.match(pick('dev', {}), /DEV non impostato · Imposta…/);
  assert.match(pick(undefined, {}), /class="on" data-stop="dev"/, 'predefinito: unisci e DEV');
});

test('nodo Test con la task ancora al lavoro: un esito rosso di prima è ambra «da rivedere», non la X rossa', () => {
  const P = panel();
  const p = { repo: '/r', testCommand: 'npm test', testSuites: [], running: [] };
  const red = { ok: false, failed: 1, passed: 3, at: Date.now(), command: 'npm test', ms: 1000 };
  const t = { id: 'a', title: 'A', engine: 'claude', st: 'run', worktree: '/w', testState: 'fresh', lastTest: red, suites: [] };
  const r = JSON.parse(JSON.stringify(P.run(`(() => { const p = ${JSON.stringify(p)}, t = ${JSON.stringify(t)}; const k = testStep(p, t); return { k, html: testNode(p, t, k), tag: lastTests(t) }; })()`)));
  assert.strictEqual(r.k, 'kowork'); assert.match(r.html, /node you/); assert.match(r.html, /1 falliti prima/);
  assert.doesNotMatch(r.html + r.tag, /node stop|tag ko/);
  for (const st of ['stop', 'you']) assert.strictEqual(P.run(`testStep(${JSON.stringify(p)}, ${JSON.stringify({ ...t, st })})`), 'kowork', st);
});
