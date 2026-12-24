'use strict';
require('./lang-it');
// Moviola e ricerca nel pannello (media/panel/replay.js, convsearch.js), in una sandbox: tacche per turno (spente e con
// il motivo se manca il punto), frecce, clic, ▶ ogni 1,5 s, pulsanti che chiedono all'estensione i confronti e il file
// com'era; ricerca da 3 lettere nella tavolozza e nella scheda Attività; un risultato apre la task su quel turno.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
function panel() {
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const on = {}, timers = [], intervals = [];
  const els = {};
  // un elemento per id che tiene innerHTML e le proprietà scritte; il resto risponde a tutto
  const elem = id => els[id] || (els[id] = new Proxy({ id, innerHTML: '' }, { get: (t, k) => (k in t ? t[k] : any()), set: (t, k, v) => { t[k] = v; return true; } }));
  const doc = new Proxy({}, { get: (t, k) => {
    if (k === 'addEventListener') return (type, fn) => { (on[type] = on[type] || []).push(fn); };
    if (k === 'getElementById') return elem;
    if (k === 'querySelector') return () => null;
    if (k === 'querySelectorAll') return () => [];
    if (k === 'activeElement') return null;
    return any();
  } });
  const ctx = vm.createContext({ document: doc, addEventListener: (type, fn) => { (on['w:' + type] = on['w:' + type] || []).push(fn); }, requestAnimationFrame: () => 0,
    setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {}, setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval: h => { if (intervals[h - 1]) intervals[h - 1].off = true; }, console });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("window.MaatI18n.setLang('it')", ctx);
  const run = expr => vm.runInContext(expr, ctx);
  const json = expr => JSON.parse(vm.runInContext(`JSON.stringify(${expr})`, ctx));
  // un elemento finto per i gestori: closest() sui suoi attributi data-* e sulle classi date
  const el = (attrs, cls = []) => { const e = { dataset: attrs, tagName: 'DIV', closest: sel => {
    const m = /^\[data-([a-z-]+)\]$/.exec(sel);
    if (m) { const k = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase()); return k in attrs ? e : null; }
    if (sel.startsWith('.')) return cls.includes(sel.slice(1)) ? e : null;
    return null;
  } }; return e; };
  const fire = (type, ev) => { let stopped = false; const e = { preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() { stopped = true; }, ...ev }; for (const fn of on[type] || []) { fn(e); if (stopped) break; } return stopped; };
  const message = data => { for (const fn of on['w:message'] || []) fn({ data }); };
  const sent = () => ctx.window.__sent || [];
  return { run, json, el, fire, message, sent: () => JSON.parse(JSON.stringify(sent())), timers, intervals, els, ctx };
}

const NOW = Date.now();
const turns = [
  { at: NOW - 300000, prompt: 'Aggiungi il coupon', files: [{ file: 'src/a.js', kind: 'edit' }], cmds: [], errors: 0, say: 'Fatto.' },
  { at: NOW - 200000, prompt: 'Correggi <i>i test</i>', files: [{ file: 'src/b.js', kind: 'edit' }, { file: 'src/c.js', kind: 'edit' }], cmds: [], errors: 2 },
  { at: NOW - 100000, prompt: 'Scritto nel terminale di Codex', files: [], cmds: [], errors: 0 },
];
const rp = [
  { i: 0, at: turns[0].at, point: { n: 4, at: NOW - 301000, commit: 'c4' }, why: null, note: '', shared: false, after: { n: 5, at: NOW - 201000, commit: 'c5' }, tests: 'ok', edits: 1, errors: 0 },
  { i: 1, at: turns[1].at, point: { n: 5, at: NOW - 201000, commit: 'c5' }, why: null, note: '', shared: false, after: null, tests: 'fail', edits: 2, errors: 2 },
  { i: 2, at: turns[2].at, point: null, why: 'codex', note: 'Turno scritto nel terminale di Codex: prima di questi turni non si salva un punto di ripristino.', shared: false, after: 'now', tests: null, edits: 0, errors: 0 },
];
function setup() {
  const P = panel();
  P.ctx.__t = { id: 't1', title: 'Coupon', st: 'run', at: 1, percent: 10, state: '', worktree: '/w/coupon', events: [], files: [], testRuns: [], todo: [], phase: [], questions: [], alts: [] };
  P.run("data = { setup: {}, projects: [{ repo: '/r/negozio', name: 'negozio', tasks: [__t], drafts: [], events: [], links: [], env: [], order: [], sim: {} }] }; selProject = '/r/negozio'; selTask = 't1'; dtab = 'timeline'; view = 'flow';");
  P.message({ type: 'timeline', id: 't1', data: { max: 30, tl: { engine: 'codex', format: 'ok', turns }, cps: [], rp } });
  const html = () => P.run("timelineTab(projOfTask('t1'), task('t1'))");
  return { P, html };
}
const ticks = h => [...h.matchAll(/<button class="rp-tick ([^"]*)" data-rp="(\d+)"[^>]*>/g)].map(m => ({ cls: m[1], i: Number(m[2]), tag: m[0] }));

test('moviola: una tacca per turno colorata dall\'esito; senza punto spenta e con il motivo; l\'ultimo turno scelto all\'inizio', () => {
  const { P, html } = setup();
  const h = html();
  const tk = ticks(h);
  assert.strictEqual(tk.length, 3);
  assert.match(tk[0].cls, /k-ok/);
  assert.match(tk[1].cls, /k-fail/);
  assert.match(tk[2].cls, /nopt/);
  assert.match(tk[2].tag, /aria-disabled="true"/);
  assert.doesNotMatch(tk[0].tag, /aria-disabled/);
  assert.match(tk[2].cls, /\bon\b/, 'l\'ultimo turno');
  assert.match(h, /role="slider"[^>]*aria-valuenow="3"/);
  assert.match(h, /Scritto nel terminale di Codex/);
  assert.match(h, /rp-why">⚠ Turno scritto nel terminale di Codex/, 'il motivo');
  assert.doesNotMatch(h.slice(h.indexOf('rp-card')), /data-act="cpRestore"/, 'senza punto niente «Torna a questo punto»');
  // nessuna richiesta di file per un passo senza punto
  assert.ok(!P.sent().some(m => m.action === 'rpChanges'));
});

test('moviola: frecce e clic cambiano turno, i tasti non arrivano ai tasti rapidi; i file del turno con +/− chiesti una volta', () => {
  const { P, html } = setup();
  const track = P.el({ id: 't1' }, ['rp-track']);
  assert.ok(P.fire('keydown', { key: 'ArrowLeft', target: track }), 'fermato prima di palette.js');
  assert.strictEqual(P.run("rpSel['t1']"), 1);
  P.fire('keydown', { key: 'Home', target: track });
  assert.strictEqual(P.run("rpSel['t1']"), 0);
  P.fire('keydown', { key: 'ArrowLeft', target: track });
  assert.strictEqual(P.run("rpSel['t1']"), 0, 'non sotto il primo');
  P.fire('keydown', { key: 'End', target: track });
  assert.strictEqual(P.run("rpSel['t1']"), 2);
  P.fire('click', { target: P.el({ rp: '0', id: 't1' }) });
  assert.strictEqual(P.run("rpSel['t1']"), 0);
  let h = html();
  assert.match(h, /Aggiungi il coupon/);
  assert.match(h, /aria-valuenow="1"/);
  const ask = P.sent().filter(m => m.action === 'rpChanges');
  assert.deepStrictEqual(ask.map(m => m.arg), [{ from: 4, to: 5, step: 0 }]);
  html();
  assert.strictEqual(P.sent().filter(m => m.action === 'rpChanges').length, 1, 'fra due punti si chiede una volta');
  assert.match(h, /Leggo i file cambiati/);
  P.message({ type: 'replay', id: 't1', key: '4>5', files: [{ file: 'src/a.js', status: 'M', add: 7, del: 2 }, { file: 'src/n.js', status: 'A', add: 3, del: 0 }] });
  h = html();
  assert.match(h, /src\/a\.js<\/span><span class="n"><span class="rp-add">\+7<\/span> <span class="rp-del">−2<\/span>/);
  assert.match(h, /data-rpx="old" data-id="t1" data-file="src\/n\.js" disabled/, 'un file nuovo non ha un «com\'era»');
  assert.match(h, /data-act="cpRestore" data-id="t1" data-arg="4"/, '«Torna a questo punto» con il punto del turno');
  // la riga del turno nella cronologia è evidenziata e cliccabile
  assert.match(h, new RegExp(`class="tlx-turn rp-cur" data-rpat="${turns[0].at}"`));
  P.fire('click', { target: P.el({ rpat: String(turns[1].at) }) });
  assert.strictEqual(P.run("rpSel['t1']"), 1);
  // turno 2: il turno dopo non ha un punto → niente «prima ↔ dopo», i file dal trascritto
  h = html();
  assert.match(h, /Modificati secondo il trascritto/);
  assert.match(h, /confronto si può fare solo con adesso/);
  assert.doesNotMatch(h, /data-rpx="diff"/);
});

test('moviola: i pulsanti chiedono il confronto prima ↔ dopo, con adesso e il file com\'era', () => {
  const { P, html } = setup();
  P.run("rpSel['t1'] = 0");
  html();
  P.fire('click', { target: P.el({ rpx: 'diff', id: 't1', file: 'src/a.js' }) });
  P.fire('click', { target: P.el({ rpx: 'now', id: 't1' }) });
  P.fire('click', { target: P.el({ rpx: 'old', id: 't1', file: 'src/a.js' }) });
  const acts = P.sent().filter(m => /^rp(Diff|Old)$/.test(m.action)).map(m => [m.action, m.arg, m.project]);
  assert.deepStrictEqual(acts, [
    ['rpDiff', { from: 4, to: 5, step: 0, file: 'src/a.js' }, '/r/negozio'],
    ['rpDiff', { from: 4, to: 'now', step: 0, file: null }, '/r/negozio'],
    ['rpOld', { n: 4, file: 'src/a.js', step: 0 }, '/r/negozio'],
  ]);
  // un turno senza punto: i pulsanti non mandano niente
  P.run("rpSel['t1'] = 2");
  const n = P.sent().length;
  P.fire('click', { target: P.el({ rpx: 'now', id: 't1' }) });
  assert.strictEqual(P.sent().length, n);
});

test('moviola: ▶ fa scorrere un turno ogni 1,5 s e si ferma in fondo; di nuovo ▶ la ferma', () => {
  const { P } = setup();
  P.run("rpSel['t1'] = 0");
  P.fire('click', { target: P.el({ rpx: 'play', id: 't1' }) });
  const iv = P.intervals[P.intervals.length - 1];
  assert.strictEqual(iv.ms, 1500);
  iv.fn();
  assert.strictEqual(P.run("rpSel['t1']"), 1);
  iv.fn();
  assert.strictEqual(P.run("rpSel['t1']"), 2);
  iv.fn();
  assert.ok(iv.off, 'in fondo si ferma');
  assert.strictEqual(P.run('rpPlay'), null);
  // dalla fine riparte dal primo; Spazio sul cursore la ferma
  P.fire('click', { target: P.el({ rpx: 'play', id: 't1' }) });
  assert.strictEqual(P.run("rpSel['t1']"), 0);
  assert.ok(P.run('rpPlay'));
  P.fire('keydown', { key: ' ', target: P.el({ id: 't1' }, ['rp-track']) });
  assert.strictEqual(P.run('rpPlay'), null);
  assert.ok(P.intervals[P.intervals.length - 1].off);
});

test('ricerca: nella tavolozza da 3 lettere, sezione «Nelle conversazioni» dopo i risultati rapidi; il clic apre la task su quel turno', () => {
  const { P, html } = setup();
  P.run("selTask = null; dtab = 'summary'; view = 'overview'");
  P.run("palConvoAsk('co')");
  P.timers.forEach(f => f()); P.timers.length = 0;
  assert.ok(!P.sent().some(m => m.type === 'search'), 'sotto le 3 lettere niente');
  P.run("palConvoAsk('coupon')");
  P.timers.forEach(f => f()); P.timers.length = 0;
  const q = P.sent().filter(m => m.type === 'search').pop();
  assert.deepStrictEqual([q.q, q.project, q.scope], ['coupon', '/r/negozio', 'pal']);
  assert.match(P.run("palConvoItems('coupon')[0].label"), /Cerco nelle conversazioni/);
  const hit = { kind: 'turn', project: '/r/negozio', projectName: 'negozio', task: 't1', title: 'Coupon', at: turns[1].at, turn: 2, role: 'user', files: ['src/b.js'], snippet: [{ t: 'il ', hl: false }, { t: 'coupon', hl: true }, { t: ' <b>', hl: false }], matched: 1, of: 1 };
  P.message({ type: 'searchResults', scope: 'pal', seq: q.seq - 1, hits: [] });
  assert.match(P.run("palConvoItems('coupon')[0].label"), /Cerco/, 'una risposta vecchia non conta');
  P.message({ type: 'searchResults', scope: 'pal', seq: q.seq, hits: [hit], total: 1 });
  // la tavolozza: risultati rapidi, poi il gruppo delle conversazioni
  P.run("pal = { q: 'coupon', i: 0, items: paletteItems() }; drawPalette()");
  const pall = P.els.pall.innerHTML;
  assert.match(pall, /<div class="palg">Nelle conversazioni<\/div>/);
  assert.match(pall, /<mark class="cvm">coupon<\/mark> &lt;b&gt;/, 'parola evidenziata, testo protetto');
  assert.ok(pall.indexOf('Nelle conversazioni') > pall.indexOf('Coupon'), 'dopo i risultati rapidi');
  const n = P.run('pal.shown.length') - 1;
  P.run(`pickPalette(${n})`);
  assert.strictEqual(P.run('selTask'), 't1');
  assert.strictEqual(P.run('dtab'), 'timeline');
  html();
  assert.strictEqual(P.run("rpSel['t1']"), 1, 'la moviola sul turno del risultato');
  // un turno che la cronologia non ha: lo dice
  P.run(`rpJump('/r/negozio', 't1', ${NOW - 999999999})`);
  assert.match(html(), /non è fra quelli della cronologia/);
});

test('ricerca: la casella nella scheda Attività, con i risultati e il clic', () => {
  const { P } = setup();
  const box = P.run("activityView(projects()[0])");
  assert.match(box, /id="cvq"/);
  assert.match(box, /Almeno 3 lettere/);
  P.fire('input', { target: Object.assign(P.el({ project: '/r/negozio' }), { id: 'cvq', value: 'date' }) });
  P.timers.forEach(f => f()); P.timers.length = 0;
  const q = P.sent().filter(m => m.type === 'search').pop();
  assert.deepStrictEqual([q.q, q.scope, q.limit], ['date', 'box', 30]);
  P.message({ type: 'searchResults', scope: 'box', seq: q.seq, hits: [{ kind: 'spec', project: '/r/negozio', task: 't1', title: 'Coupon', at: NOW, snippet: [{ t: 'date', hl: true }], files: [] }], total: 1 });
  assert.match(P.els.cvr.innerHTML, /<li data-cv="0" data-cvs="box">/);
  assert.match(P.els.cvr.innerHTML, /Specifica/);
  P.run("selTask = null");
  P.fire('click', { target: P.el({ cv: '0', cvs: 'box' }) });
  assert.strictEqual(P.run('selTask'), 't1');
  assert.strictEqual(P.run('dtab'), 'spec', 'una specifica di task si apre nella sua scheda');
});
