'use strict';
require('./lang-it');
// Pannello stretto (accanto all'editor): la barra laterale diventa un selettore in alto che apre l'elenco, il dettaglio
// della task copre la vista con «← Indietro»; il CSS ha le stesse soglie del codice e bersagli da almeno 28 px.
// Più il riquadro dell'errore nel pannello, con i pulsanti di correzione.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
function el(attrs = {}) {
  const cls = new Set();
  const o = {
    dataset: attrs, tagName: 'DIV', innerHTML: '', textContent: '', style: {},
    classList: { add: (...c) => c.forEach(x => cls.add(x)), remove: (...c) => c.forEach(x => cls.delete(x)), toggle: (c, on) => { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); }, contains: c => cls.has(c) },
    querySelector: () => null, querySelectorAll: () => [], appendChild(c) { return c; }, setAttribute() {}, getAttribute: () => null, hasAttribute: () => false, contains: () => false, focus() {}, remove() {}, click() {},
  };
  const px = new Proxy(o, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : any()) });
  o.closest = sel => { const m = /^\[data-([a-z-]+)\]$/.exec(sel); if (!m) return null; const k = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase()); return k in attrs ? px : null; };
  return px;
}
function panel(width) {
  const on = {}, ids = {}, win = {};
  const doc = new Proxy({}, { get: (t, k) => {
    if (k === 'addEventListener') return (type, fn) => { (on[type] = on[type] || []).push(fn); };
    if (k === 'getElementById') return id => (ids[id] = ids[id] || el({}));
    if (k === 'querySelector') return () => null;
    if (k === 'querySelectorAll') return () => [];
    if (k === 'createElement') return () => el();
    if (k === 'activeElement') return null;
    if (k === 'hidden') return false;
    return any();
  } });
  const ctx = vm.createContext({ document: doc, addEventListener: (type, fn) => { (win[type] = win[type] || []).push(fn); }, requestAnimationFrame: () => 0, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, console, innerWidth: width, innerHeight: 800 });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("window.MaatI18n.setLang('it')", ctx);
  const run = expr => { const v = vm.runInContext(expr, ctx); return v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v; };
  const fire = (type, ev) => (on[type] || []).forEach(fn => fn({ preventDefault() {}, stopPropagation() {}, ...ev }));
  return {
    run, ids, ctx, fire,
    sent: () => run('window.__sent || []'),
    click: attrs => fire('click', { target: el(attrs) }),
    key: key => fire('keydown', { key, target: { tagName: 'BODY' } }),
    msg: m => win.message.forEach(fn => fn({ data: m })),
    model: d => win.message.forEach(fn => fn({ data: { type: 'model', data: d } })),
  };
}
const T = (id, st, x = {}) => ({ id, title: `Task ${id}`, st, at: 1, percent: 40, files: [], testRuns: [], todo: [], state: '', phase: [], questions: [], worktree: `/r/negozio/.wt/${id}`, branch: `maat/${id}`, ...x });
const fixture = () => ({ setup: { lang: 'it', ready: true }, tourDone: true, projects: [{ repo: '/r/negozio', name: 'negozio', base: 'main', percent: 40, links: [], events: [], env: [], order: [], drafts: [], sim: {}, tasks: [T('a', 'run'), T('b', 'you', { questions: [{ id: 'q', text: 'Quale?', options: [] }] })] }] });
const app = P => P.ids.app;

test('pagina della task (stretto e largo): il clic apre la pagina intera, niente dettaglio laterale; «← Torna» ed Esc riportano dov\'eri', () => {
  for (const w of [360, 1280]) {
    const P = panel(w);
    P.model(fixture());
    P.run("selProject = '/r/negozio'; view = 'flow'; selTask = null; render()");
    assert.strictEqual(P.ids.detail.innerHTML, '', 'nessun dettaglio laterale');
    assert.ok(app(P).classList.contains('nodetail'));
    P.click({ task: 'a', project: '/r/negozio' });
    assert.strictEqual(P.run('view'), 'task');
    assert.match(P.ids.main.innerHTML, /class="taskpage"[^]*data-task-back>← Torna a Flusso[^]*Task a/, 'la pagina della task con il ritorno');
    assert.match(P.ids.head.innerHTML, /data-v="flow" class="on"/, 'nella testata resta evidenziato il Flusso');
    P.click({ taskBack: '' });
    assert.strictEqual(P.run('view'), 'flow', '«← Torna»: al Flusso');
    assert.strictEqual(P.run('selTask'), 'a', 'la task resta scelta (tasti m, r)');
    P.click({ act: 'select', id: 'b' });
    assert.strictEqual(P.run('view'), 'task');
    assert.match(P.ids.main.innerHTML, /Task b/);
    P.key('Escape');
    assert.strictEqual(P.run('view'), 'flow', 'Esc: indietro');
    P.run("view = 'overview'; render()");
    P.click({ task: 'b', project: '/r/negozio' });
    P.key('Escape');
    assert.strictEqual(P.run('view'), 'overview', 'torna alla vista da cui eri partito');
  }
});

test('pannello stretto: il selettore in alto dice dove sei e apre l\'elenco; una voce lo chiude e porta lì', () => {
  const P = panel(480);
  P.model(fixture());
  P.run("selProject = '/r/negozio'; view = 'overview'; selTask = null; render()");
  const head = P.ids.head.innerHTML;
  assert.match(head, /class="nsel" data-sidetoggle aria-expanded="false"[^]*<b class="ell">negozio<\/b> <span class="badge amber">1<\/span>/, 'nome del progetto e cose da fare');
  P.click({ sidetoggle: '' });
  assert.ok(app(P).classList.contains('side-open'));
  assert.match(P.ids.head.innerHTML, /aria-expanded="true"/);
  P.click({ nav: 'inbox' });
  assert.ok(!app(P).classList.contains('side-open'), 'la voce chiude l\'elenco');
  assert.strictEqual(P.run('view'), 'inbox');
  P.click({ sidetoggle: '' });
  P.click({ sideScrim: '' });
  assert.ok(!app(P).classList.contains('side-open'), 'un clic fuori lo chiude');
  P.click({ sidetoggle: '' });
  P.key('Escape');
  assert.ok(!app(P).classList.contains('side-open'), 'Esc lo chiude');
});

test('CSS del pannello stretto: soglie uguali al codice, nessuno scorrimento orizzontale della pagina, bersagli da 28 px', () => {
  const css = fs.readFileSync(path.join(ROOT, 'media', 'panel-narrow.css'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'media', 'panel', 'narrow.js'), 'utf8');
  const side = /NARROW_SIDE = (\d+)/.exec(js)[1], det = /NARROW_DETAIL = (\d+)/.exec(js)[1];
  assert.match(css, new RegExp(`@media \\(max-width: ${side}px\\) \\{[^]*?\\.app, \\.app\\.nodetail \\{ grid-template-columns: minmax\\(0, 1fr\\); \\}`), 'una colonna sola');
  assert.match(css, new RegExp(`@media \\(max-width: ${det}px\\) \\{[^]*?\\.detail \\{ position: fixed;`), 'il dettaglio copre la vista');
  assert.match(css, /\.app\.side-open \.side \{ display: block;/);
  assert.match(css, /container-type: inline-size/, 'i blocchi seguono la larghezza della vista');
  assert.match(css, /\.btn, \.btn\.small, \.nav, \.row, \.tabs button, \.dtabs button[^{]*\{ min-height: 28px; \}/);
  assert.match(css, /\.cmpv \{ overflow-x: auto; \}/, 'il confronto scorre dentro il suo riquadro');
  // e la webview lo carica, dopo gli altri fogli di stile
  const ext = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  assert.match(ext, /panel-ux\.css'\)\}"><link rel="stylesheet" href="\$\{u\('panel-narrow\.css'\)\}">/);
});

test('errore nel pannello: il riquadro con i pulsanti; un clic chiede la correzione all\'estensione; Chiudi lo toglie', () => {
  const P = panel(1280);
  P.model(fixture());
  P.run("selProject = '/r/negozio'; view = 'overview'; selTask = null; render()");
  P.msg({ type: 'fixable', text: 'La task non esiste più', cause: 'Il pannello mostrava uno stato vecchio: aggiornalo.', actions: [{ id: 'refresh', label: 'Aggiorna il pannello' }], project: '/r/negozio', id: 'x' });
  const html = P.ids.main.innerHTML;
  assert.match(html, /class="fixbox" role="alert"/);
  assert.match(html, /<b>La task non esiste più<\/b><div class="muted small">Il pannello mostrava uno stato vecchio/);
  assert.match(html, /data-fix="refresh" data-project="\/r\/negozio" data-task-id="x">Aggiorna il pannello/);
  P.click({ fix: 'refresh', project: '/r/negozio', taskId: 'x' });
  assert.deepStrictEqual(P.sent().filter(m => m.action === 'fix').map(m => [m.project, m.arg]), [['/r/negozio', { id: 'refresh', task: 'x' }]]);
  assert.doesNotMatch(P.ids.main.innerHTML, /fixbox/, 'scelta la correzione, il riquadro va via');
  P.msg({ type: 'fixable', text: 'Altro errore', actions: [] });
  assert.match(P.ids.main.innerHTML, /Altro errore/);
  P.click({ fixClose: '' });
  assert.doesNotMatch(P.ids.main.innerHTML, /fixbox/);
  // un progetto che non si legge: la causa e le azioni al posto della vista vuota
  const D = fixture();
  D.projects[0] = { ...D.projects[0], tasks: [], error: 'fatal: boom', errorFix: { code: 'branch-gone', cause: 'Il ramo non c\'è più', actions: [{ id: 'retry', label: 'Riprova' }] } };
  P.model(D);
  const ov = P.run('overviewView(projects()[0])');
  assert.match(ov, /Non riesco a leggere il progetto[^]*fatal: boom[^]*data-fix="retry"/);
});

test('pagina della task coperta dal terminale: la vista scorre (niente «wide»), Studio e bozza tengono le loro colonne', () => {
  const css = fs.readFileSync(path.join(ROOT, 'media', 'panel.css'), 'utf8');
  assert.match(css, /\.view \{[^}]*overflow: auto/, 'la vista normale scorre');
  assert.match(css, /\.view\.wide \{[^}]*overflow: hidden/, '«wide» non scorre: serve solo a chi ha colonne proprie');
  assert.match(css, /\.seditor \{[^}]*overflow: auto/); assert.match(css, /\.dleft \{[^}]*overflow: auto/);
  for (const w of [360, 1280]) {
    const P = panel(w);
    P.model(fixture());
    P.run("selProject = '/r/negozio'; view = 'flow'; selTask = null; render()");
    P.click({ task: 'a', project: '/r/negozio' });
    assert.strictEqual(P.run('view'), 'task');
    assert.ok(!P.ids.main.classList.contains('wide'), 'la pagina della task scorre con la vista: si arriva in fondo anche col terminale aperto');
  }
  const render = fs.readFileSync(path.join(ROOT, 'media', 'panel', 'render.js'), 'utf8');
  assert.match(render, /classList\.toggle\('wide', view === 'studio' \|\| view === 'draft'\)/, 'Studio e bozza restano a colonne');
});

test('primo clic dopo aver scritto in un campo: il ridisegno aspetta il rilascio del mouse (prima «Fammi le domande» andava cliccato due volte)', () => {
  const P = panel(1280);
  P.model(fixture());
  P.run("selProject = '/r/negozio'; view = 'flow'; selTask = null; render()");
  const q = [];
  P.ctx.setTimeout = fn => { q.push(fn); return q.length; };
  const tick = () => { while (q.length) q.shift()(); };
  P.run("var __r = 0; var __render = render; render = function () { __r++; return __render.apply(this, arguments); }");
  // aggiornamento tenuto da parte mentre scrivi; poi premi un pulsante: il campo perde il fuoco col tasto ancora giù
  P.run("pending.add('x')");
  P.fire('pointerdown', {}); P.fire('focusout', {}); tick();
  assert.strictEqual(P.run('__r'), 0, 'tasto giù: nessun ridisegno, il pulsante sotto il mouse resta quello');
  P.fire('pointerup', {}); tick();
  assert.strictEqual(P.run('__r'), 1, 'rilasciato (dopo il clic): il ridisegno arriva');
  // senza mouse (Tab): come prima
  P.run("pending.add('y')"); P.fire('focusout', {}); tick();
  assert.strictEqual(P.run('__r'), 2);
});
