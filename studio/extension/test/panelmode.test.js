'use strict';
require('./lang-it');
// Pannello essenziale o completo: quali schede e quali sezioni si vedono, il menu «Altro ▾», l'interruttore, «Mostra di
// più», la scelta predefinita per chi arriva adesso e per chi c'era già, e che ogni funzione resti raggiungibile.
// Il pannello gira in una sandbox con un DOM finto (come test/board.test.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PM = require('../lib/panelmode');

const ROOT = path.join(__dirname, '..');
const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
function el(attrs = {}) {
  const cls = new Set();
  const o = {
    dataset: attrs, tagName: 'DIV', innerHTML: '', textContent: '', style: {}, children: [],
    classList: { add: (...c) => c.forEach(x => cls.add(x)), remove: (...c) => c.forEach(x => cls.delete(x)), toggle: (c, on) => { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); }, contains: c => cls.has(c) },
    querySelector: () => null, querySelectorAll: () => [], appendChild(c) { return c; }, setAttribute() {}, getAttribute: () => null, hasAttribute: () => false, contains: () => false, focus() {}, remove() {}, click() {},
  };
  const px = new Proxy(o, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : any()) });
  o.closest = sel => { const m = /^\[data-([a-z-]+)\]$/.exec(sel); if (!m) return null; const k = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase()); return k in attrs ? px : null; };
  return px;
}
function panel(width = 1200) {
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
    run, ids,
    sent: () => run('window.__sent || []'),
    click: attrs => fire('click', { target: el(attrs) }),
    key: key => fire('keydown', { key, target: { tagName: 'BODY' } }),
    model: d => win.message.forEach(fn => fn({ data: { type: 'model', data: d } })),
  };
}
const NOW = Date.now();
const T = (id, st, x = {}) => ({ id, title: `Task ${id}`, st, at: 1, percent: 40, files: [], testRuns: [], todo: [], state: '', phase: [], questions: [], worktree: `/r/negozio/.wt/${id}`, branch: `maat/${id}`, ...x });
const fixture = mode => ({ setup: { lang: 'it', ready: true }, tourDone: true, ...(mode ? { panelMode: mode } : {}), projects: [{ repo: '/r/negozio', name: 'negozio', base: 'main', percent: 40, links: [{ kind: 'overlap', a: 'a', b: 'c' }], events: [{ at: NOW - 60000, type: 'created', task: 'a', title: 'Task a' }], env: [], order: ['a', 'c', 'e'], drafts: [{ id: 'd1', st: 'ready', questions: [], ideas: [], spec: '# Esporta' }], sim: {},
  usage: { sessions: 1, today: 100, week: 1000, total: 5000, daily: [], tasks: [{ key: 't:c', total: 5000, week: 1000 }] },
  tasks: [T('a', 'run'), T('b', 'you', { questions: [{ id: 'q1', text: 'Punto o virgola?', options: [] }] }), T('c', 'done', { lastTest: { ok: true, at: NOW - 60000 }, testState: 'fresh' }), T('e', 'run'), T('g', 'merged', { mergedAt: NOW - 3600000 })] }] });
const tabsOf = html => [...html.matchAll(/data-v="([a-z]+)"/g)].map(m => m[1]);

test('panelmode: l\'impostazione vince; «auto» decide una volta: essenziale per chi arriva, completo per chi c\'era già', () => {
  const gs = (init = {}) => { const m = { ...init }; return { m, get: (k, d) => (k in m ? m[k] : d), update: async (k, v) => { m[k] = v; } }; };
  assert.strictEqual(PM.resolve('essential', gs({ 'maatStudio.tourDone': true })), 'essential');
  assert.strictEqual(PM.resolve('full', gs()), 'full');
  const fresh = gs();
  assert.strictEqual(PM.resolve('auto', fresh, 'maatStudio.projects'), 'essential', 'nessun segno di uso: essenziale');
  assert.strictEqual(fresh.m[PM.KEY_DEFAULT], 'essential', 'la scelta è ricordata');
  fresh.m['maatStudio.tourDone'] = true; // poi fa il giro guidato: resta sull'essenziale scelto la prima volta
  assert.strictEqual(PM.resolve('auto', fresh, 'maatStudio.projects'), 'essential');
  for (const seen of [{ 'maatStudio.tourDone': true }, { 'maatStudio.engineChosen': true }, { 'maatStudio.welcomeLater': true }, { 'maatStudio.projects': ['/r/negozio'] }]) {
    const g = gs(seen);
    assert.strictEqual(PM.resolve(undefined, g, 'maatStudio.projects'), 'full', JSON.stringify(seen));
    assert.strictEqual(g.m[PM.KEY_DEFAULT], 'full');
  }
  assert.strictEqual(PM.resolve('strano', gs({ [PM.KEY_DEFAULT]: 'full' })), 'full', 'un valore sconosciuto vale «auto»');
  assert.strictEqual(PM.other('essential'), 'full');
  assert.strictEqual(PM.normalize('x'), null);
});

test('modalità completa (anche senza l\'informazione): sette schede, nessun menu «Altro», panoramica intera senza doppioni', () => {
  for (const mode of [undefined, 'full']) {
    const P = panel();
    P.model(fixture(mode));
    P.run("selProject = '/r/negozio'; view = 'overview'; selTask = null; render()");
    const head = P.ids.head.innerHTML;
    assert.deepStrictEqual(tabsOf(head), ['overview', 'specs', 'flow', 'merge', 'prev', 'activity', 'board']);
    assert.doesNotMatch(head, /data-more="tabs"/);
    assert.match(head, /data-pmode="full" aria-pressed="true"/, 'l\'interruttore dice la modalità in uso');
    assert.match(head, /data-report/, 'Resoconto nell\'intestazione');
    const ov = P.run('overviewView(projects()[0])');
    for (const s of ['Al lavoro adesso', 'Pronte da unire', 'Mappa delle task', 'Tutte le task', 'Specifiche in preparazione', 'Token', 'Attività recente', 'sovrapposizioni', 'righe cambiate']) assert.ok(ov.includes(s), s);
    assert.doesNotMatch(ov, /data-ovmore/, 'nella completa niente «Mostra di più»');
    // doppioni tolti: «Ti aspettano» (le stesse cose della striscia) e il conteggio «da fare per te» nel riquadro in alto
    assert.doesNotMatch(ov, /Ti aspettano/);
    assert.doesNotMatch(ov, /<span>da fare per te<\/span>/);
    assert.doesNotMatch(head, /data-v="overview"[^>]*>Panoramica <span class="badge/, 'il numero sta nella barra laterale e nella striscia, non anche sulla scheda');
    // la pronta da unire ha il suo pulsante; nella panoramica l'azione principale è la nuova specifica della striscia
    assert.match(ov, /data-act="merge" data-id="c"/);
    assert.match(head, /class="btn ghost" data-act="newSpec"/, 'nella panoramica il pulsante dell\'intestazione non fa concorrenza alla striscia');
    P.run("view = 'flow'; render()");
    assert.match(P.ids.head.innerHTML, /class="btn primary" data-act="newSpec"/);
  }
});

test('modalità essenziale: quattro schede e «Altro ▾» con le altre; la scelta dal menu apre la scheda e la mostra accesa', () => {
  const P = panel();
  P.model(fixture('essential'));
  P.run("selProject = '/r/negozio'; view = 'overview'; selTask = null; render()");
  let head = P.ids.head.innerHTML;
  assert.deepStrictEqual(tabsOf(head), ['overview', 'specs', 'flow', 'merge']);
  assert.match(head, /data-more="tabs"[^>]*aria-expanded="false"[^>]*>Altro/);
  assert.doesNotMatch(head, /data-goview=/, 'menu chiuso');
  assert.doesNotMatch(head, /data-report/, 'Resoconto nell\'essenziale è in Ctrl+K');
  P.click({ more: 'tabs' });
  head = P.ids.head.innerHTML;
  assert.deepStrictEqual([...head.matchAll(/data-goview="([a-z]+)"/g)].map(m => m[1]), ['prev', 'activity', 'board']);
  assert.match(head, /data-goview="board"[^]*?<kbd>7<\/kbd>/, 'con il tasto rapido');
  P.click({ goview: 'board' });
  assert.strictEqual(P.run('view'), 'board');
  head = P.ids.head.innerHTML;
  assert.doesNotMatch(head, /data-goview=/, 'la scelta chiude il menu');
  assert.match(head, /class="tmore-b on"[^>]*>Lavagna/, 'la scheda nascosta aperta dà il nome al pulsante');
  // i tasti 1…7 valgono anche per le schede nel menu
  P.key('6'); assert.strictEqual(P.run('view'), 'activity');
  P.key('5'); assert.strictEqual(P.run('view'), 'prev');
  // Esc chiude il menu aperto
  P.click({ more: 'tabs' }); assert.strictEqual(P.run('moreOpen'), 'tabs');
  P.key('Escape'); assert.strictEqual(P.run('moreOpen'), null);
});

test('panoramica essenziale: attenzione, al lavoro, pronte da unire e nuova specifica; il resto dietro «Mostra di più», ricordato', () => {
  const P = panel();
  P.model(fixture('essential'));
  P.run("selProject = '/r/negozio'; view = 'overview'; selTask = null; render()");
  let ov = P.run('overviewView(projects()[0])');
  for (const s of ['Al lavoro adesso', 'Pronte da unire', 'data-act="newSpec" data-how="guided"', 'data-act="merge" data-id="c"', 'Prossima mossa']) assert.ok(ov.includes(s), s);
  for (const s of ['Mappa delle task', 'Tutte le task', 'Specifiche in preparazione', 'Attività recente', 'sovrapposizioni']) assert.ok(!ov.includes(s), `nascosto: ${s}`);
  assert.match(ov, /data-ovmore="1"[^>]*>▾ Mostra di più/);
  assert.match(P.ids.main.innerHTML, /class="attn"/, 'la striscia dell\'attenzione in cima');
  P.click({ ovmore: '1' });
  ov = P.run('overviewView(projects()[0])');
  for (const s of ['Tutte le task', 'Specifiche in preparazione', 'Token', 'Attività recente']) assert.ok(ov.includes(s), `mostrato: ${s}`);
  assert.match(ov, /data-ovmore="0"[^>]*>▴ Mostra di meno/);
  assert.deepStrictEqual(P.sent().filter(m => m.action === 'setOverviewMore').map(m => m.arg), [{ on: true }], 'l\'estensione lo ricorda per l\'utente');
  // un modello nuovo con overviewMore già acceso (ricordato dall'estensione) lo apre subito
  const P2 = panel();
  P2.model({ ...fixture('essential'), overviewMore: true });
  assert.match(P2.run('overviewView(projects()[0])'), /Attività recente/);
});

test('dettaglio della task: nell\'essenziale Specifica, Cronologia e Storia in «Altro ▾», Domande solo quando Claude chiede', () => {
  const P = panel();
  P.model(fixture('essential'));
  P.run("selProject = '/r/negozio'; view = 'overview'; selTask = 'a'; dtab = 'summary'; render()");
  let det = P.run('detailView()');
  const shown = html => [...html.replace(/<div class="tmenu"[^]*$/, '').matchAll(/<button class="[^"]*" data-dtab="([a-z]+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(shown(det), ['summary', 'files']);
  assert.match(det, /data-more="dtabs"/);
  P.click({ more: 'dtabs' });
  det = P.run('detailView()');
  assert.deepStrictEqual([...det.matchAll(/role="menuitem" data-dtab="([a-z]+)"/g)].map(m => m[1]), ['spec', 'timeline', 'history']);
  P.run("dtab = 'timeline'"); // la voce del menu ha data-dtab: la apre il gestore di sempre (events.js)
  assert.strictEqual(P.run('dtab'), 'timeline');
  assert.match(P.run('detailView()'), /class="tmore-b on"[^>]*>Cronologia/);
  P.run("selTask = 'b'; dtab = 'summary'");
  assert.deepStrictEqual(shown(P.run('detailView()')), ['summary', 'questions', 'files'], 'con le domande la scheda c\'è');
  // completa: tutte, come prima (Domande spenta compresa)
  const F = panel();
  F.model(fixture('full'));
  F.run("selProject = '/r/negozio'; view = 'overview'; selTask = 'a'; render()");
  const fd = F.run('detailView()');
  assert.deepStrictEqual(shown(fd), ['summary', 'questions', 'spec', 'files', 'timeline', 'history']);
  assert.doesNotMatch(fd, /data-more="dtabs"/);
});

test('interruttore: cambia subito il pannello e chiede all\'estensione di ricordarlo; Ctrl+K ha l\'interruttore e le schede nascoste', () => {
  const P = panel();
  P.model(fixture('full'));
  P.run("selProject = '/r/negozio'; view = 'overview'; selTask = null; render()");
  P.click({ pmode: 'essential' });
  assert.strictEqual(P.run('panelMode()'), 'essential');
  assert.deepStrictEqual(tabsOf(P.ids.head.innerHTML), ['overview', 'specs', 'flow', 'merge']);
  assert.deepStrictEqual(P.sent().filter(m => m.action === 'setPanelMode').map(m => m.arg), [{ id: 'essential' }]);
  P.click({ pmode: 'essential' });
  assert.strictEqual(P.sent().filter(m => m.action === 'setPanelMode').length, 1, 'già in uso: niente da chiedere');
  const labels = P.run('paletteItems().map(x => x.label)');
  for (const l of ['Anteprime', 'Attività', 'Lavagna delle task', 'Resoconto della giornata', 'Task da una Issue di GitHub'].slice(0, 4)) assert.ok(labels.includes(l), l);
  assert.ok(labels.includes('Pannello completo'));
  P.run("paletteItems().find(x => x.label === 'Anteprime').run()");
  assert.strictEqual(P.run('view'), 'prev');
  P.run("paletteItems().find(x => x.label === 'Pannello completo').run()");
  assert.strictEqual(P.run('panelMode()'), 'full');
  assert.ok(P.run('paletteItems().map(x => x.label)').includes('Pannello essenziale'));
});

test('ogni funzione resta raggiungibile nell\'essenziale: ogni scheda del progetto e della task è in vista o nel menu', () => {
  const P = panel();
  P.model(fixture('essential'));
  P.run("selProject = '/r/negozio'; view = 'overview'; selTask = 'b'; render()");
  P.click({ more: 'tabs' });
  const head = P.ids.head.innerHTML;
  for (const [v] of P.run('TABS')) assert.ok(head.includes(`data-v="${v}"`) || head.includes(`data-goview="${v}"`), `scheda ${v}`);
  P.click({ more: 'dtabs' });
  const det = P.run('detailView()');
  for (const k of ['summary', 'questions', 'spec', 'files', 'timeline', 'history']) assert.ok(det.includes(`data-dtab="${k}"`), `scheda della task ${k}`);
  // e la panoramica completa è a un clic
  assert.match(P.run('overviewView(projects()[0])'), /data-ovmore/);
});
