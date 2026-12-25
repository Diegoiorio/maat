'use strict';
require('./lang-it');
// Pannello: striscia dell'attenzione, lavagna delle task (colonne e trascinamento), tasti rapidi m r b g e 1…7,
// giro guidato del primo avvio, festa dell'unione. Il pannello gira in una sandbox con un DOM finto, quanto basta.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
// un elemento finto: attributi data-*, closest() sui selettori [data-…], classi, figli
function el(attrs = {}, extra = {}) {
  const cls = new Set();
  const o = {
    dataset: attrs, tagName: 'DIV', innerHTML: '', textContent: '', style: {}, children: [],
    classList: { add: (...c) => c.forEach(x => cls.add(x)), remove: (...c) => c.forEach(x => cls.delete(x)), toggle: (c, on) => { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); }, contains: c => cls.has(c) },
    closest(sel) { const m = /^\[data-([a-z-]+)\]$/.exec(sel); if (!m) return null; const k = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase()); return k in attrs ? o : null; },
    querySelector: () => null, querySelectorAll: () => [], appendChild(c) { o.children.push(c); return c; }, setAttribute() {}, getAttribute: () => null, hasAttribute: () => false, contains: () => false, focus() {}, remove() {}, click() {},
    ...extra,
  };
  // il resto (addEventListener, getBoundingClientRect…) risponde a tutto, come any()
  const px = new Proxy(o, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : any()) });
  o.closest = sel => { const m = /^\[data-([a-z-]+)\]$/.exec(sel); if (!m) return null; const k = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase()); return k in attrs ? px : null; };
  return px;
}
function panel(opts = {}) {
  const on = {}, ids = {};
  const body = el();
  const state = { active: null };
  const doc = new Proxy({}, { get: (t, k) => {
    if (k === 'addEventListener') return (type, fn) => { (on[type] = on[type] || []).push(fn); };
    if (k === 'getElementById') return id => (ids[id] = ids[id] || el({}, { id }));
    if (k === 'querySelector') return sel => (opts.qs ? opts.qs(sel) : null);
    if (k === 'querySelectorAll') return sel => (opts.qsa ? opts.qsa(sel) : []);
    if (k === 'createElement') return () => el();
    if (k === 'body') return body;
    if (k === 'activeElement') return state.active;
    if (k === 'hidden') return false;
    return any();
  } });
  const win = {};
  const ctx = vm.createContext({ document: doc, addEventListener: (type, fn) => { (win[type] = win[type] || []).push(fn); }, requestAnimationFrame: () => 0, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, console, innerWidth: 1200, innerHeight: 800, ...(opts.matchMedia ? { matchMedia: opts.matchMedia } : {}) });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("window.MaatI18n.setLang('it')", ctx);
  // i valori tornano dalla sandbox come copie semplici (gli oggetti di un altro contesto non sono deepStrictEqual)
  const run = expr => { const v = vm.runInContext(expr, ctx); return v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v; };
  const fire = (type, ev) => (on[type] || []).forEach(fn => fn({ preventDefault() { ev.prevented = true; }, stopPropagation() {}, ...ev }));
  return {
    run, on, ids, body, state, fire,
    sent: () => run('window.__sent || []'),
    click: attrs => fire('click', { target: el(attrs) }),
    key: (key, target) => { const ev = { key, target: target || { tagName: 'BODY' } }; fire('keydown', ev); return ev; },
    model: d => win.message.forEach(fn => fn({ data: { type: 'model', data: d } })),
    msg: m => win.message.forEach(fn => fn({ data: m })),
    toast: () => ids.toast ? ids.toast.textContent : '',
  };
}
const NOW = Date.now();
const T = (id, st, x = {}) => ({ id, title: `Task ${id}`, st, at: 1, percent: 40, files: [], testRuns: [], todo: [], state: '', phase: [], questions: [], worktree: `/r/negozio/.wt/${id}`, ...x });
const fixture = () => ({ setup: { lang: 'it', ready: true }, tourDone: true, projects: [{ repo: '/r/negozio', name: 'negozio', base: 'main', percent: 40, links: [], events: [], env: [], order: [], drafts: [{ id: 'd1', st: 'you', questions: [{ id: 'q', text: 'Quale formato?' }], ideas: [], spec: '# Esporta' }], sim: { c: { kind: 'ok', text: 'pulita' } },
  usage: { tasks: [{ key: 't:c', total: 12000, week: 12000 }] },
  tasks: [
    T('a', 'run'),
    T('b', 'you', { questions: [{ id: 'q1', text: 'Punto o virgola?' }] }),
    T('c', 'done', { lastTest: { ok: true, at: NOW - 60000, passed: 12 }, testState: 'fresh', color: '#ff8800' }),
    T('d', 'done', { lastTest: { ok: false, at: NOW - 60000 }, testState: 'fresh' }),
    T('e', 'stop', { alive: false }),
    T('f', 'run', { idleMin: 12, alive: true }),
    T('g', 'merged', { mergedAt: NOW - 3600000 }),
    T('h', 'merged', { mergedAt: NOW - 30 * 86400000 }),
    T('i', 'done', { altState: 'choose', altOf: 'i', alts: ['j'] }),
    T('k', 'block', { waitingFor: 'a' }),
    T('m', 'done', { lastTest: { ok: true, at: NOW - 600000 }, testState: 'stale' }),
  ] }] });

test('striscia dell\'attenzione: conti per gruppo uguali a «Da fare per te» e al numero sull\'icona; un clic apre le cose del gruppo, con le loro azioni', () => {
  const P = panel();
  const D = fixture();
  P.model(D);
  // stessi elementi di inboxItems (pannello) e di media/attn.js (estensione, numero sull'icona)
  assert.strictEqual(P.run('window.MaatAttn.items(projects()).length'), P.run('inboxItems().length'));
  const AT = require('../lib/attention');
  assert.strictEqual(AT.badgeCount(D.projects), P.run('inboxItems().length'));
  const c = P.run('window.MaatAttn.counts(window.MaatAttn.items(projects()))');
  // b e la specifica d1 aspettano una risposta, i (proposte) una scelta; d ha i test rossi; c e d pronte da unire;
  // (m, con i test da rifare, sta con le pronte, non con i test rossi); e ferma, f senza attività
  assert.deepStrictEqual({ answer: c.answer, tests: c.tests, merge: c.merge, stop: c.stop, env: c.env }, { answer: 3, tests: 1, merge: 3, stop: 2, env: 0 });
  let html = P.run("attnStrip('/r/negozio')");
  assert.match(html, /<b>3<\/b> aspettano una tua risposta/);
  assert.match(html, /<b>1<\/b> ha i test rossi/);
  assert.match(html, /<b>3<\/b> pronte da unire/);
  assert.match(html, /<b>2<\/b> ferme/);
  assert.doesNotMatch(html, /attn-list/, 'chiusa finché non si clicca');
  // la home e la vista del progetto la mostrano in cima
  P.run("selProject = '/r/negozio'; view = 'overview'; render()");
  assert.match(P.ids.main.innerHTML, /class="attn"/);
  P.click({ attn: '/r/negozio|merge' });
  html = P.run("attnStrip('/r/negozio')");
  assert.match(html, /attn-seg k-green on/);
  assert.match(html, /data-act="merge" data-id="c"/, 'la riga ha il pulsante dell\'azione giusta');
  assert.match(html, /data-act="merge" data-id="d"/);
  assert.match(html, /data-act="runTests" data-id="m"/, 'i test da rifare, con «Esegui i test»');
  assert.doesNotMatch(html, /data-go-task="b"/, 'solo le cose del gruppo aperto');
  P.click({ attn: '/r/negozio|merge' });
  assert.doesNotMatch(P.run("attnStrip('/r/negozio')"), /attn-list/, 'secondo clic: si chiude');
  // niente che aspetti te: nessuna striscia
  P.model({ ...D, projects: [{ ...D.projects[0], drafts: [], tasks: [T('a', 'run')] }] });
  assert.strictEqual(P.run("attnStrip('/r/negozio')"), '');
});

test('striscia dell\'attenzione: una cartella con le virgolette nel nome non rompe l\'attributo del gruppo', () => {
  const P = panel();
  const D = fixture();
  const repo = '/r/il "negozio" & co';
  D.projects[0].repo = repo;
  for (const t of D.projects[0].tasks) t.worktree = `${repo}/.wt/${t.id}`;
  P.model(D);
  const html = P.run(`attnStrip(${JSON.stringify(repo)})`);
  // il valore dell'attributo, letto come lo legge il browser, è di nuovo «<cartella>|<gruppo>»
  const vals = [...html.matchAll(/data-attn="([^"]*)"/g)].map(m => m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  assert.ok(vals.length >= 4, html);
  for (const v of vals) assert.match(v, /^\/r\/il "negozio" & co\|(answer|tests|merge|stop)$/, v);
});

test('tasti rapidi: Spazio su un pulsante lo preme, non apre «Una alla volta»; altrove sì', () => {
  const P = panel();
  const D = fixture();
  // le domande come arrivano dall'estensione (lib/questions.js): sempre con l'elenco delle scelte
  for (const x of [...D.projects[0].tasks, ...D.projects[0].drafts]) for (const q of x.questions || []) q.options = q.options || [];
  P.model(D);
  P.run("selProject = '/r/negozio'; selTask = null; view = 'overview'; render()");
  // un <button> col fuoco: il tasto resta al browser (che preme il pulsante)
  const b = P.key(' ', { tagName: 'BUTTON', getAttribute: () => null });
  assert.strictEqual(P.run('view'), 'overview');
  assert.ok(!b.prevented, 'il browser deve poter premere il pulsante');
  // una riga con ruolo di pulsante (barra laterale, schede): Spazio la preme, come Invio
  let clicked = 0;
  const r = P.key(' ', { tagName: 'DIV', getAttribute: k => (k === 'role' ? 'button' : null), click: () => { clicked++; } });
  assert.strictEqual(clicked, 1);
  assert.ok(r.prevented);
  assert.strictEqual(P.run('view'), 'overview');
  // senza niente col fuoco: la scorciatoia di sempre
  P.key(' ');
  assert.strictEqual(P.run('view'), 'focus');
});

test('Guida chiusa con Esc e riaperta da un altro pulsante: alla chiusura il fuoco torna al nuovo pulsante', () => {
  const P = panel();
  P.model(fixture());
  P.body.contains = () => true;
  let focused = '';
  const btn = name => el({ help: 'start' }, { focus: () => { focused = name; } });
  P.state.active = btn('primo');
  P.run("openHelp('start')");
  P.key('Escape'); // events.js: chiude la finestra
  assert.strictEqual(P.ids.modal.innerHTML, '');
  P.state.active = btn('secondo');
  P.run("openHelp('legend')");
  P.run('closeHelp()');
  assert.strictEqual(focused, 'secondo');
});

test('finestre: Tab e Maiusc+Tab girano dentro la finestra aperta (Guida, Ctrl+K, conferme)', () => {
  const P = panel();
  P.model(fixture());
  let focused = '';
  const f = name => el({}, { focus: () => { focused = name; P.state.active = items[name]; }, offsetParent: {} });
  const items = { a: f('a'), b: f('b'), c: f('c') };
  P.run("openHelp('start')");
  P.ids.modal.querySelectorAll = () => [items.a, items.b, items.c];
  const tab = (shift, at) => { P.state.active = at; const ev = { key: 'Tab', shiftKey: shift, target: at || { tagName: 'BODY' } }; P.fire('keydown', ev); return ev; };
  let ev = tab(false, items.c);
  assert.strictEqual(focused, 'a', 'dall\'ultimo, Tab torna al primo');
  assert.ok(ev.prevented);
  focused = ''; ev = tab(true, items.a);
  assert.strictEqual(focused, 'c', 'dal primo, Maiusc+Tab va all\'ultimo');
  focused = ''; ev = tab(false, items.a);
  assert.strictEqual(focused, '', 'in mezzo il Tab resta al browser');
  assert.ok(!ev.prevented);
  focused = ''; tab(false, el({}));
  assert.strictEqual(focused, 'a', 'fuoco fuori dalla finestra: rientra');
  // finestra chiusa: il Tab è libero
  P.ids.modal.innerHTML = '';
  focused = ''; ev = tab(false, items.c);
  assert.strictEqual(focused, '');
  assert.ok(!ev.prevented);
});

test('menu «Altro»: frecce su e giù, Home e Fine scorrono le voci; Esc lo chiude e rimette il fuoco al pulsante', () => {
  let focused = '';
  const mk = name => el({}, { focus: () => { focused = name; P.state.active = M[name]; } });
  const M = { x: mk('x'), y: mk('y'), z: mk('z'), btn: mk('btn') };
  const P = panel({ qsa: sel => (/menuitem/.test(sel) ? [M.x, M.y, M.z] : []), qs: sel => (sel === '[data-more="tabs"]' ? M.btn : null) });
  P.model({ ...fixture(), panelMode: 'essential' });
  P.run("selProject = '/r/negozio'; view = 'overview'; render()");
  P.click({ more: 'tabs' });
  assert.strictEqual(P.run('moreOpen'), 'tabs');
  P.state.active = M.btn;
  let ev = P.key('ArrowDown', M.btn);
  assert.strictEqual(focused, 'x'); assert.ok(ev.prevented);
  P.key('ArrowDown', M.x); assert.strictEqual(focused, 'y');
  P.key('ArrowUp', M.y); assert.strictEqual(focused, 'x');
  P.key('ArrowUp', M.x); assert.strictEqual(focused, 'z', 'dal primo, su va all\'ultimo');
  P.key('Home', M.z); assert.strictEqual(focused, 'x');
  P.key('End', M.x); assert.strictEqual(focused, 'z');
  P.key('Escape', M.z);
  assert.strictEqual(P.run('moreOpen'), null);
  assert.strictEqual(focused, 'btn', 'il fuoco torna al pulsante «Altro»');
});

test('id con le virgolette: negli attributi HTML sempre con l\'escape', () => {
  const P = panel();
  const D = fixture();
  const bad = 'q"z\'w<v>';
  const t = D.projects[0].tasks.find(x => x.id === 'c'); t.id = bad;
  D.projects[0].tasks.find(x => x.id === 'b').id = bad + 'b';
  D.projects[0].drafts[0].id = bad + 'd';
  for (const x of [...D.projects[0].tasks, ...D.projects[0].drafts]) for (const q of x.questions || []) q.options = q.options || [];
  for (const x of D.projects[0].tasks) { x.phaseTimes = x.phaseTimes || []; x.events = x.events || []; x.commits = x.commits || []; }
  D.projects[0].events = [{ at: Date.now(), type: 'created', task: bad, title: 'x', text: 'y' }, { at: Date.now(), type: 'spec', draft: bad + 'd', title: 'x', text: 'y' }];
  P.model(D);
  const html = [];
  const views = [['*', 'home'], ['*', 'inbox'], ['*', 'tasks'], ['/r/negozio', 'overview'], ['/r/negozio', 'specs'], ['/r/negozio', 'flow'], ['/r/negozio', 'merge'], ['/r/negozio', 'board'], ['/r/negozio', 'activity']];
  for (const [p, v] of views) for (const st of [null, bad, bad + 'b']) {
    P.run(`selProject = ${JSON.stringify(p)}; view = ${JSON.stringify(v)}; selTask = ${JSON.stringify(st)}; render()`);
    html.push(P.ids.main.innerHTML, P.ids.detail.innerHTML, P.ids.side.innerHTML);
    for (const tab of ['summary', 'questions', 'timeline', 'history', 'compare']) { P.run(`dtab = '${tab}'; document.getElementById('detail').__force = true; render()`); html.push(P.ids.detail.innerHTML); }
  }
  P.run("awayFrom = Date.now() - 3600000; awayTo = Date.now(); selProject = '*'; view = 'home'; render()");
  html.push(P.ids.main.innerHTML);
  const all = html.join('\n');
  assert.ok(all.includes('q&quot;z&#39;w&lt;v&gt;'), 'l\'id compare (con l\'escape)');
  const raw = all.split('\n').filter(l => l.includes('q"z')).map(l => l.slice(Math.max(0, l.indexOf('q"z') - 80), l.indexOf('q"z') + 20));
  assert.deepStrictEqual(raw.slice(0, 5), []);
});

test('lavagna: le task nelle colonne giuste, unite solo le recenti, schede con colore, fase, test e token', () => {
  const P = panel();
  P.model(fixture());
  const cols = P.run("(() => { const c = boardColumns(projects()[0]); return Object.fromEntries(Object.entries(c).map(([k, l]) => [k, l.map(t => t.id)])); })()");
  assert.deepStrictEqual(cols, { run: ['a'], you: ['b'], stop: ['e', 'f', 'k'], done: ['c', 'd', 'i', 'm'], merged: ['g'] });
  const html = P.run("selProject = '/r/negozio'; view = 'board'; render(); document.getElementById('main').innerHTML");
  assert.match(html, /class="board"/);
  for (const k of ['run', 'you', 'stop', 'done', 'merged']) assert.match(html, new RegExp(`data-bcol="${k}"`));
  assert.match(html, /data-bcard="c"[^>]*style="--tc:#ff8800"/, 'il colore della task, se c\'è');
  const ca = P.run("TCOL.taskColor('a').css").replace(/[()]/g, '\\$&');
  assert.match(html, new RegExp(`data-bcard="a"[^>]*style="--tc:${ca}"`), 'altrimenti il colore stabile della task, come nella mappa');
  assert.match(html, /data-bcard="a"[\s\S]*?<span class="tchip"/, 'e la sigla della task');
  assert.match(html, /data-bcard="g"[^>]*draggable="false"/, 'le unite non si trascinano');
  assert.match(html, /data-bcard="c"[^>]*draggable="true"/);
  assert.match(html, /data-bcard="c"[^>]*tabindex="0" role="button"/, 'raggiungibile da tastiera');
  assert.match(html, /btest ok"[^>]*>⚗ verdi/);
  assert.match(html, /btest ko"[^>]*>⚗ rossi/);
  assert.match(html, /12 k token/);
  assert.match(html, /data-act="merge" data-id="c"/, 'la pronta ha «Unisci…»');
  assert.doesNotMatch(html, /data-act="merge" data-id="i"/, 'le proposte da scegliere no');
  assert.doesNotMatch(html, /data-bcard="h"/, 'unita da più di 7 giorni: fuori');
  // clic sulla scheda: apre la pagina della task; «← Torna» riporta alla lavagna
  P.click({ act: 'select', id: 'a', view: 'board' });
  assert.strictEqual(P.run('selTask'), 'a');
  assert.strictEqual(P.run('view'), 'task');
  assert.strictEqual(P.run('taskFrom'), 'board');
  assert.match(P.ids.main.innerHTML, /data-task-back>← Torna a Lavagna/, 'la pagina della task, con il ritorno alla lavagna');
  // la scheda è nelle schede del progetto, l'ultima (tasto 7)
  assert.deepStrictEqual(P.run('TABS.map(x => x[0])'), ['overview', 'specs', 'flow', 'merge', 'prev', 'activity', 'board']);
});

test('lavagna: si può lasciare solo da «Pronte da unire» su «Unite» (apre la conferma dell\'unione); il resto è rifiutato con il perché', () => {
  const P = panel();
  P.model(fixture());
  const drop = (id, to) => P.run(`boardDrop(task('${id}'), '${to}')`);
  assert.deepStrictEqual({ ...drop('c', 'merged') }, { ok: true, act: 'merge' });
  assert.strictEqual(drop('a', 'merged').ok, false);
  assert.match(drop('a', 'merged').why, /Si unisce solo una task pronta/);
  assert.strictEqual(drop('i', 'merged').ok, false, 'le proposte si scelgono, non si uniscono trascinando');
  assert.match(drop('i', 'merged').why, /proposte/);
  assert.strictEqual(drop('a', 'done').ok, false);
  assert.match(drop('a', 'done').why, /diventa pronta da sola/);
  assert.match(drop('c', 'run').why, /non si sposta a mano in «In corso»/);
  assert.strictEqual(drop('c', 'done').same, true, 'stessa colonna: niente');
  // con gli eventi veri del trascinamento: sopra «Unite» la colonna accetta, il rilascio chiede l'unione all'estensione
  P.run("selProject = '/r/negozio'; view = 'board'; render()");
  const card = el({ bcard: 'c', project: '/r/negozio' });
  const merged = el({ bcol: 'merged' }), runCol = el({ bcol: 'run' });
  P.fire('dragstart', { target: card, dataTransfer: { setData() {} } });
  assert.ok(card.classList.contains('dragging'));
  const over = { target: merged, dataTransfer: {} };
  P.fire('dragover', over);
  assert.strictEqual(over.prevented, true, 'su «Unite» si può lasciare');
  assert.ok(merged.classList.contains('drop-ok'));
  const before = P.sent().length;
  P.fire('drop', { target: merged });
  const s = P.sent().slice(before);
  assert.deepStrictEqual(s.map(m => [m.type, m.action, m.id, m.project]), [['action', 'merge', 'c', '/r/negozio']], 'chiede l\'unione: la conferma la mostra l\'estensione');
  // una task al lavoro trascinata su «Pronte da unire»: rifiutata, con la spiegazione; nessuna azione
  const card2 = el({ bcard: 'a', project: '/r/negozio' }), doneCol = el({ bcol: 'done' });
  P.fire('dragstart', { target: card2 });
  const over2 = { target: doneCol, dataTransfer: {} };
  P.fire('dragover', over2);
  assert.notStrictEqual(over2.prevented, true, 'rifiutata: il browser non la lascia cadere');
  assert.ok(doneCol.classList.contains('drop-no'));
  const n = P.sent().length;
  P.fire('dragend', {});
  assert.strictEqual(P.sent().length, n, 'nessuna azione');
  assert.match(P.toast(), /diventa pronta da sola/, 'il perché, in un avviso');
  // la pronta trascinata su «In corso»: rifiutata anche lei
  P.fire('dragstart', { target: card });
  const over3 = { target: runCol, dataTransfer: {} };
  P.fire('dragover', over3);
  assert.notStrictEqual(over3.prevented, true);
  P.fire('drop', { target: runCol });
  assert.strictEqual(P.sent().length, n, 'nemmeno un rilascio forzato fa qualcosa');
});

test('tasti rapidi: m unisce (con la conferma dell\'estensione) solo se pronta, r esegue i test, b lavagna, g vista del progetto, 7 lavagna; ? li elenca', () => {
  const P = panel();
  P.model(fixture());
  const acts = () => P.sent().filter(m => m.type === 'action').map(m => `${m.action}:${m.id}`);
  P.run("selProject = '/r/negozio'; selTask = 'c'; view = 'overview'; render()");
  P.key('m');
  assert.deepStrictEqual(acts().slice(-1), ['merge:c']);
  P.run("selTask = 'a'");
  const n = acts().length;
  P.key('m');
  assert.strictEqual(acts().length, n, 'non pronta: niente unione');
  assert.match(P.toast(), /non è ancora pronta da unire/);
  P.run("selTask = 'i'"); P.key('m');
  assert.strictEqual(acts().length, n);
  assert.match(P.toast(), /proposte/);
  P.run("selTask = 'a'"); P.key('r');
  assert.deepStrictEqual(acts().slice(-1), ['runTests:a']);
  P.key('b');
  assert.strictEqual(P.run('view'), 'board');
  P.key('g');
  assert.strictEqual(P.run('view'), 'overview');
  assert.strictEqual(P.run('selTask'), null, 'la vista del progetto, senza task aperta');
  P.run("selProject = '*'; view = 'home'; render()");
  P.run("selTask = null");
  P.key('b');
  assert.strictEqual(P.run('view'), 'board', 'con un solo progetto, b va alla sua lavagna anche dalla home');
  P.key('1'); assert.strictEqual(P.run('view'), 'overview');
  P.key('7'); assert.strictEqual(P.run('view'), 'board');
  // sulla lavagna, m vale per la scheda che ha il fuoco
  P.state.active = el({ bcard: 'c' });
  P.run("selTask = 'a'"); P.msg({ type: 'inflight', keys: [] }); P.key('m');
  assert.deepStrictEqual(acts().slice(-1), ['merge:c']);
  P.state.active = null;
  // mentre si scrive, i tasti restano al campo
  const k = acts().length;
  P.key('m', { tagName: 'INPUT' });
  assert.strictEqual(acts().length, k);
  P.key('?');
  const help = P.ids.modal.innerHTML;
  for (const s of ['Unisci la task scelta', 'Esegui i test della task scelta', 'Lavagna delle task del progetto', 'Vista del progetto', '1 … 7', 'Rivedi il giro guidato']) assert.ok(help.includes(s), s);
});

test('giro guidato: parte da solo una volta, si salta, l\'estensione lo ricorda; si riapre dalla guida dei tasti', () => {
  const D = { ...fixture(), tourDone: false };
  const P = panel();
  P.model(D);
  assert.ok(P.run('tour'), 'al primo avvio parte');
  assert.strictEqual(P.run('tour.i'), 0);
  P.run("tourGo('next')"); assert.strictEqual(P.run('tour.i'), 1);
  P.run("tourGo('back')"); assert.strictEqual(P.run('tour.i'), 0);
  P.key('Escape');
  assert.strictEqual(P.run('tour'), null, 'Esc lo salta');
  assert.deepStrictEqual(P.sent().filter(m => m.action === 'tourDone').length, 1, 'l\'estensione lo ricorda');
  // un modello vecchio (ancora tourDone: false) non lo fa ripartire
  P.model({ ...fixture(), tourDone: false });
  assert.strictEqual(P.run('tour'), null);
  // dalla guida dei tasti si rivede, e alla fine non si rimanda tourDone
  P.key('?');
  P.ids.modal.onclick({ target: el({ modal: 'tour' }) });
  assert.ok(P.run('tour'));
  P.run("tourGo('next'); tourGo('next'); tourGo('next')");
  assert.ok(P.run('tour'), 'il quarto passo: la Guida');
  P.run("tourGo('next')");
  assert.strictEqual(P.run('tour'), null, 'quattro passi');
  assert.strictEqual(P.sent().filter(m => m.action === 'tourDone').length, 1);
  // già visto (tourDone dall'estensione): non parte
  const P2 = panel(); P2.model(fixture());
  assert.strictEqual(P2.run('tour'), null);
  // senza progetti o con il motore non pronto: aspetta
  const P3 = panel(); P3.model({ ...fixture(), tourDone: false, projects: [] });
  assert.strictEqual(P3.run('tour'), null);
  const P4 = panel(); P4.model({ ...fixture(), tourDone: false, setup: { lang: 'it', ready: false } });
  assert.strictEqual(P4.run('tour'), null);
});

test('festa dell\'unione: coriandoli e spunta; con «riduci animazioni» solo l\'avviso', () => {
  const P = panel({ matchMedia: () => ({ matches: false }) });
  P.model(fixture());
  P.msg({ type: 'celebrate', titles: ['Esporta CSV'] });
  assert.strictEqual(P.run('lastCelebration'), 'confetti');
  const cel = P.body.children.filter(c => c.className === 'celebrate');
  assert.strictEqual(cel.length, 1);
  assert.match(cel[0].innerHTML, /cel-check/);
  assert.match(P.toast(), /Unita con i test verdi: «Esporta CSV»/);
  const Q = panel({ matchMedia: q => ({ matches: /prefers-reduced-motion: reduce/.test(q) }) });
  Q.model(fixture());
  Q.msg({ type: 'celebrate', titles: ['A', 'B'] });
  assert.strictEqual(Q.run('lastCelebration'), 'quiet');
  assert.strictEqual(Q.body.children.filter(c => c.className === 'celebrate').length, 0, 'nessun coriandolo');
  assert.match(Q.toast(), /Unite con i test verdi: 2 task/);
  // il segnale sonoro senza audio nella webview non rompe niente
  assert.doesNotThrow(() => Q.msg({ type: 'chime' }));
});
