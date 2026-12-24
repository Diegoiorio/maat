'use strict';
require('./lang-it');
// Il fuoco della tastiera nel pannello dopo un ridisegno (media/panel/render.js keepFocus): resta sull'elemento
// equivalente se la vista è la stessa; dopo Invio su una task o una scelta di Ctrl+K va alla zona appena aperta (il
// dettaglio o la vista), mai al body; e il pannello non ruba il fuoco se nessuno lo stava usando.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });

// Un DOM minimo: quello che usano focusKey, findByKey, focusZone e keepFocus.
function dom() {
  const D = { active: null };
  let root = null;
  function mk(tag, attrs = {}, text = '') {
    const e = {
      tagName: tag.toUpperCase(), attrs: { ...attrs }, children: [], parent: null, text, innerHTML: 'x', offsetParent: {},
      get id() { return this.attrs.id || ''; },
      get attributes() { return Object.entries(this.attrs).map(([name, value]) => ({ name, value })); },
      getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; },
      hasAttribute(n) { return n in this.attrs; },
      setAttribute(n, v) { this.attrs[n] = String(v); },
      get textContent() { return this.text + this.children.map(c => c.textContent).join(''); },
      get isConnected() { let p = this; while (p.parent) p = p.parent; return p === root; },
      closest(sel) { const ids = sel.split(',').map(s => s.trim().replace(/^#/, '')); for (let p = this; p; p = p.parent) if (ids.includes(p.attrs.id)) return p; return null; },
      querySelectorAll(t) { const out = []; const walk = n => { for (const c of n.children) { if (c.tagName === t.toUpperCase()) out.push(c); walk(c); } }; walk(this); return out; },
      focus() { D.active = this; },
      append(...cs) { for (const c of cs) { c.parent = this; this.children.push(c); } return this; },
      replace(...cs) { for (const c of this.children) c.parent = null; this.children = []; return this.append(...cs); },
    };
    Object.defineProperty(e, 'tabIndex', { set(v) { e.attrs.tabindex = String(v); }, get() { return Number(e.attrs.tabindex ?? 0); } });
    // il resto (appendChild, style, classList…) risponde a tutto: basta per il codice che i file eseguono al caricamento
    return new Proxy(e, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : any()), set: (t, k, v) => { t[k] = v; return true; } });
  }
  root = mk('html');
  const body = mk('body');
  root.append(body);
  const zones = {};
  for (const id of ['side', 'head', 'main', 'detail']) body.append(zones[id] = mk(id === 'main' ? 'section' : 'aside', { id }));
  zones.app = mk('div', { id: 'app' });
  zones.modal = mk('div', { id: 'modal' }); zones.modal.innerHTML = '';
  const doc = new Proxy({}, { get: (t, k) => {
    if (k === 'addEventListener') return () => {};
    if (k === 'getElementById') return id => (zones[id] = zones[id] || mk('div', { id }));
    if (k === 'activeElement') return D.active && D.active.isConnected ? D.active : body;
    if (k === 'body') return body;
    if (k === 'querySelector') return () => null;
    if (k === 'querySelectorAll') return () => [];
    if (k === 'createElement') return () => any();
    return any();
  } });
  return { D, mk, body, zones, doc };
}
function panel() {
  const X = dom();
  const ctx = vm.createContext({ document: X.doc, addEventListener() {}, requestAnimationFrame: () => 0, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, console, innerWidth: 1280, innerHeight: 800 });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  ctx.__X = X;
  return { X, run: expr => vm.runInContext(expr, ctx), ctx };
}
const btn = (X, attrs, text) => X.mk('button', attrs, text);

test('stessa vista: dopo il ridisegno il fuoco torna sul pulsante equivalente (stessi data-*), non sul body', () => {
  const P = panel(); const { X } = P;
  const a = btn(X, { 'data-act': 'runTests', 'data-id': 't1' }, 'Esegui i test');
  X.zones.main.append(btn(X, { 'data-act': 'merge', 'data-id': 't1' }, 'Unisci'), a);
  a.focus();
  const before = P.run('focusKey(document.activeElement)');
  // il ridisegno: elementi nuovi, quello vecchio sparisce
  const a2 = btn(X, { 'data-act': 'runTests', 'data-id': 't1' }, 'Esegui i test');
  X.zones.main.replace(btn(X, { 'data-act': 'merge', 'data-id': 't1' }, 'Unisci'), a2);
  assert.strictEqual(X.doc.activeElement, X.body, 'senza keepFocus il fuoco è sul body');
  ctx(P).before = before;
  P.run('keepFocus(before, false, false)');
  assert.strictEqual(X.D.active, a2);
});

test('stessa vista, più elementi con gli stessi attributi: conta anche il testo', () => {
  const P = panel(); const { X } = P;
  const b = btn(X, { 'data-dtab': 'files' }, 'File');
  X.zones.detail.append(btn(X, { 'data-dtab': 'summary' }, 'Riepilogo'), b);
  b.focus();
  ctx(P).before = P.run('focusKey(document.activeElement)');
  const b2 = btn(X, { 'data-dtab': 'files' }, 'File');
  X.zones.detail.replace(btn(X, { 'data-dtab': 'summary' }, 'Riepilogo'), b2);
  P.run('keepFocus(before, false, false)');
  assert.strictEqual(X.D.active, b2);
});

test('Invio su una task che apre il dettaglio: il fuoco va al dettaglio (raggiungibile col codice, non col Tab)', () => {
  const P = panel(); const { X } = P;
  const row = X.mk('div', { 'data-go-task': 't1', role: 'button', tabindex: '0' }, 'Totale carrello');
  X.zones.main.append(row); row.focus();
  ctx(P).before = P.run('focusKey(document.activeElement)');
  X.zones.main.replace(X.mk('div', {}, 'Flusso'));
  P.run('keepFocus(before, true, true)');
  assert.strictEqual(X.D.active, X.zones.detail);
  assert.strictEqual(X.zones.detail.getAttribute('tabindex'), '-1');
});

test('cambio di vista senza dettaglio: il fuoco va alla vista principale', () => {
  const P = panel(); const { X } = P;
  const row = X.mk('div', { 'data-nav': 'inbox', role: 'button' }, 'Da fare');
  X.zones.main.append(row); row.focus();
  ctx(P).before = P.run('focusKey(document.activeElement)');
  X.zones.main.replace(X.mk('div', { 'data-nav': 'inbox', role: 'button' }, 'Da fare')); // c'è ancora, ma la vista è cambiata
  P.run('keepFocus(before, true, false)');
  assert.strictEqual(X.D.active, X.zones.main);
});

test('barra laterale: dopo il cambio di vista il fuoco resta sulla stessa voce (si continua a navigare di lì)', () => {
  const P = panel(); const { X } = P;
  const nav = X.mk('div', { 'data-project': '/r/negozio', role: 'button' }, 'negozio');
  X.zones.side.append(nav); nav.focus();
  ctx(P).before = P.run('focusKey(document.activeElement)');
  const nav2 = X.mk('div', { 'data-project': '/r/negozio', role: 'button' }, 'negozio');
  X.zones.side.replace(nav2);
  P.run('keepFocus(before, true, false)');
  assert.strictEqual(X.D.active, nav2);
});

test('l\'elemento non c\'è più nella stessa vista: il fuoco va alla sua zona', () => {
  const P = panel(); const { X } = P;
  const b = btn(X, { 'data-act': 'merge', 'data-id': 't1' }, 'Unisci');
  X.zones.detail.append(b); b.focus();
  ctx(P).before = P.run('focusKey(document.activeElement)');
  X.zones.detail.replace(X.mk('div', {}, 'Unita'));
  P.run('keepFocus(before, false, false)');
  assert.strictEqual(X.D.active, X.zones.detail);
});

test('nessuno stava usando la tastiera nel pannello: il ridisegno non sposta il fuoco', () => {
  const P = panel(); const { X } = P;
  X.zones.main.append(btn(X, { 'data-act': 'merge' }, 'Unisci'));
  P.run('keepFocus(null, true, true)');
  assert.strictEqual(X.D.active, null);
  assert.strictEqual(P.run('focusKey(document.body)'), null);
});

test('una scelta di Ctrl+K (focusWant nav): il fuoco va alla vista aperta; il fuoco già al suo posto non si tocca', () => {
  const P = panel(); const { X } = P;
  P.run('focusWant = { nav: true }; keepFocus(null, false, false)');
  assert.strictEqual(X.D.active, X.zones.main);
  assert.strictEqual(P.run('focusWant'), null);
  const b = btn(X, { 'data-x': '1' }, 'x'); X.zones.head.append(b); b.focus();
  P.run('focusWant = { nav: true }; keepFocus(null, true, true)');
  assert.strictEqual(X.D.active, b, 'il fuoco su un elemento ancora presente resta lì');
});

test('render chiama keepFocus con lo stato del fuoco preso prima del ridisegno', () => {
  const src = fs.readFileSync(path.join(ROOT, 'media', 'panel', 'render.js'), 'utf8');
  const body = src.slice(src.indexOf('function render()'), src.indexOf('function autoGrow'));
  assert.ok(body.indexOf('focusKey(document.activeElement)') < body.indexOf('setHTML('), 'il fuoco va letto prima di ridisegnare');
  assert.match(body, /keepFocus\(fBefore, navChanged, navChanged && taskOpened && withDetail\)/);
  const pal = fs.readFileSync(path.join(ROOT, 'media', 'panel', 'palette.js'), 'utf8');
  assert.match(pal, /function pickPalette[^\n]*focusWant = \{ nav: true \}[^\n]*keepFocus\(/);
});

function ctx(P) { return P.ctx; }
