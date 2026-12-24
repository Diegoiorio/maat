'use strict';
require('./lang-it');
// Clic sul progetto (non su una sua task): porta alla vista del progetto, senza aprire da sola una task, e da lì si
// crea una nuova specifica. Il pannello gira in una sandbox; i gestori di clic e di messaggi vengono catturati.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
function panel() {
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const on = {};
  const doc = new Proxy({}, { get: (t, k) => (k === 'addEventListener' ? (type, fn) => { on[type] = fn; } : any()) });
  const ctx = vm.createContext({ document: doc, addEventListener: (type, fn) => { on['w:' + type] = fn; }, requestAnimationFrame: () => 0, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, console });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("window.MaatI18n.setLang('it')", ctx);
  const run = expr => vm.runInContext(expr, ctx);
  // un elemento finto: risponde a closest() solo per i selettori dei suoi attributi data-*
  const el = attrs => ({ dataset: attrs, tagName: 'DIV', closest: sel => { const m = /^\[data-([a-z-]+)\]$/.exec(sel); if (!m) return null; const k = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase()); return k in attrs ? el(attrs) : null; } });
  return { run, click: attrs => on.click({ target: el(attrs), preventDefault() {}, stopPropagation() {} }), model: d => on['w:message']({ data: { type: 'model', data: d } }) };
}
const T = (id, st) => ({ id, title: `Task ${id}`, st, at: 1, percent: 10, files: [], testRuns: [], todo: [], state: '', phase: [] });
const DATA = { setup: { lang: 'it' }, projects: [{ repo: '/r/negozio', name: 'negozio', base: 'main', percent: 10, tasks: [T('a', 'run'), T('b', 'done')], drafts: [], links: [], events: [], env: [], order: [], sim: {}, links2: [] }] };

test('clic sul progetto: vista del progetto senza task aperta; le schede con il dettaglio scelgono ancora una task', () => {
  const P = panel();
  P.model(DATA);
  P.run("view = 'home'; selProject = '*'; selTask = null");
  P.click({ project: '/r/negozio' });
  assert.strictEqual(P.run('view'), 'overview');
  assert.strictEqual(P.run('selTask'), null, 'nessuna task scelta da sola nella vista del progetto');
  // la scheda Flusso ha bisogno di una task: la sceglie come prima
  P.run("view = 'flow'; render()");
  assert.strictEqual(P.run('selTask'), 'a');
  // da una task aperta, il clic sul progetto nella barra laterale torna alla vista del progetto, senza la task
  P.click({ project: '/r/negozio', task: 'b' });
  assert.strictEqual(P.run('selTask'), 'b', 'il clic sulla task apre la task');
  P.click({ project: '/r/negozio' });
  assert.strictEqual(P.run('view'), 'overview');
  assert.strictEqual(P.run('selTask'), null);
  // anche dalla scheda Specifiche il progetto riporta alla sua vista
  P.run("view = 'specs'");
  P.click({ project: '/r/negozio' });
  assert.strictEqual(P.run('view'), 'overview');
});

test('vista del progetto: nuova specifica con le tre strade, anche quando ci sono task', () => {
  const P = panel();
  P.model(DATA);
  const html = P.run("overviewView(projects()[0])");
  for (const how of ['guided', 'free', 'brainstorm']) assert.match(html, new RegExp(`data-act="newSpec" data-how="${how}"`));
  assert.match(html, /Nuova specifica/);
});

test('dettaglio: la riga di stato non ripete le parti uguali («Fatta · Fatta · Fatta»)', () => {
  const P = panel();
  P.model(DATA);
  // stato e fase uguali, avanzamento uguale: una parola sola
  const done = P.run("stateLine({ ...task('b'), st: 'done', at: 4, percent: 100, progress: { pct: 100, label: 'Fatta' } })");
  assert.strictEqual(done.replace(/<[^>]+>/g, '').split('·').length, 1, done);
  // parti diverse: restano tutte e tre
  const run = P.run("stateLine({ ...task('a'), st: 'run', at: 1, progress: { pct: 30, label: '1 di 2 passi del piano' } })");
  assert.strictEqual(run.replace(/<[^>]+>/g, '').split('·').length, 3, run);
});

test('cronologia: una voce salvata in un\'altra lingua si legge nella lingua di adesso (msg), non nel testo di allora', () => {
  const P = panel();
  P.model(DATA);
  const ev = JSON.stringify({ at: Date.now(), type: 'created', task: 'a', title: 'Task a', text: 'Created: worktree and branch ready', msg: { k: 'Creata: worktree e ramo pronti', a: [] } });
  assert.strictEqual(P.run(`evText(${ev})`), 'Creata: worktree e ramo pronti');
  assert.match(P.run(`tlEvent(${ev})`), /Creata: worktree e ramo pronti/);
  // senza msg (voci vecchie): il testo salvato, come prima
  assert.strictEqual(P.run("evText({ type: 'created', text: 'Creata a mano' })"), 'Creata a mano');
});
