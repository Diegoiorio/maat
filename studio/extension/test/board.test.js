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
    if (k === 'querySelector') return () => null;
    if (k === 'querySelectorAll') return () => [];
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
  // clic sulla scheda: apre la task restando sulla lavagna, con il dettaglio accanto
  P.click({ act: 'select', id: 'a', view: 'board' });
  assert.strictEqual(P.run('selTask'), 'a');
  assert.strictEqual(P.run('view'), 'board');
  assert.ok(P.ids.detail.innerHTML.length > 0, 'il dettaglio della task si apre accanto');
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
  P.run("selTask = 'a'"); P.key('m');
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
