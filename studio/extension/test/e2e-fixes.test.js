'use strict';
require('./lang-it');
// Le correzioni nate dal banco di prova end-to-end (test-e2e/): Unioni con l'esito dei test, prossima mossa senza task,
// sigle senza doppioni, cronologia nella lingua di adesso, contrasto AA, CSS del pannello (stretto, fuoco, bersagli),
// barra laterale senza pulsanti dentro pulsanti.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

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
const T = (id, st, x = {}) => ({ id, title: `Task ${id}`, st, at: 4, percent: 100, files: [{ file: 'a.js', add: 1, del: 0 }], testRuns: [], todo: [], state: '', phase: [], questions: [], worktree: `/r/negozio/.wt/${id}`, branch: `maat/${id}`, created: 1, ...x });
const fixture = (tasks, x = {}) => ({ setup: { lang: 'it', ready: true }, tourDone: true, projects: [{ repo: '/r/negozio', name: 'negozio', base: 'main', percent: 40, links: [], events: [], env: [], order: tasks.map(t => t.id), drafts: [], sim: Object.fromEntries(tasks.map(t => [t.id, { kind: 'ok', text: 'Unione pulita' }])), testSuites: [{ name: 'test', command: 'npm test', enabled: true }], testCommand: 'npm test', tasks, ...x }] });
const run = (ok, at = Date.now()) => ({ ok, at, ms: 1000, command: 'npm test', passed: ok ? 3 : 1, failed: ok ? 0 : 2, tail: '' });

test('Unioni: «Unione pulita» con i test rossi dice dei test rossi e non propone «Unisci…» come se niente fosse', () => {
  const P = panel();
  const tasks = [
    T('verde', 'done', { title: 'Verde', lastTest: run(true), testState: 'fresh' }),
    T('rossa', 'done', { title: 'Rossa', lastTest: run(false), testState: 'fresh' }),
    T('vecchia', 'done', { title: 'Vecchia', lastTest: run(true), testState: 'stale' }),
    T('mai', 'done', { title: 'Mai', lastTest: null, testState: 'none' }),
  ];
  P.model(fixture(tasks));
  const html = P.run("mergeView(projects()[0])");
  const li = name => { const i = html.indexOf(`<b>${name}</b>`); return html.slice(i, html.indexOf('</li>', i)); };
  assert.match(li('Verde'), /data-mtest="ok"/);
  assert.match(li('Verde'), /<button class="btn small primary"[^>]*data-act="merge" data-id="verde">Unisci…/);
  // rossa: l'esito si vede, la correzione è il pulsante principale, l'unione resta possibile ma dice «comunque»
  assert.match(li('Rossa'), /data-mtest="ko">✕ Test rossi su questo codice/);
  assert.match(li('Rossa'), /data-act="fixTests" data-id="rossa"/);
  assert.match(li('Rossa'), /<button class="btn small" data-act="merge" data-id="rossa"[^>]*>Unisci comunque…/);
  assert.doesNotMatch(li('Rossa'), /btn small primary" [^>]*data-act="merge"/);
  // da rifare e mai eseguiti: prima i test (come la conferma dell'unione)
  for (const [n, k] of [['Vecchia', 'stale'], ['Mai', 'none']]) {
    assert.match(li(n), new RegExp(`data-mtest="${k}"`));
    assert.match(li(n), /<button class="btn small primary" data-act="runTests" data-id="[a-z]+">/);
  }
  // «Unisci tutte le pronte» salta le rosse, come mergeAll nell'estensione
  assert.match(html, /Unisci tutte le pronte \(3\)/);
});

test('Unioni: senza comando di test non compare nessun esito inventato', () => {
  const P = panel();
  P.model(fixture([T('a', 'done', { title: 'A' })], { testSuites: [], testCommand: null }));
  const html = P.run("mergeView(projects()[0])");
  assert.doesNotMatch(html, /data-mtest=/);
  assert.match(html, /data-act="merge" data-id="a">Unisci…/);
});

test('prossima mossa: con zero task e zero bozze propone la prima specifica; con task al lavoro dice che non serve niente', () => {
  const P = panel();
  P.model(fixture([]));
  const zero = P.run('nextMove([], 0)');
  assert.match(zero, /Scrivi la prima specifica/);
  assert.match(zero, /data-act="newSpec"/);
  assert.doesNotMatch(zero, /Niente da fare per te/);
  assert.match(P.run('nextMove([], 2)'), /Niente da fare per te/);
  assert.match(P.run('homeView()'), /Scrivi la prima specifica/);
  // il progetto senza task ha già la sua pagina vuota con «Nuova specifica»
  P.run("selProject = '/r/negozio'");
  assert.match(P.run('overviewView(projects()[0])'), /data-act="newSpec"/);
});

test('sigle: due task diverse con la stessa sigla si distinguono (RL, RL2), sempre nello stesso modo', () => {
  const TC = require('../media/taskcolor');
  const ts = [
    { id: 'b', title: 'Report lavori', created: 20 },
    { id: 'a', title: 'Ricerca libri', created: 10 },
    { id: 'c', title: 'Riepilogo lordo', created: 30 },
    { id: 'd', title: 'Totale carrello', created: 5 },
    { id: 'a2', title: 'Ricerca libri · proposta 2', created: 11, altOf: 'a' },
  ];
  const m = TC.uniqueInitials(ts);
  assert.strictEqual(m.get('a'), 'RL');
  assert.strictEqual(m.get('a2'), 'RL', 'le proposte della stessa richiesta hanno la stessa sigla');
  assert.strictEqual(m.get('b'), 'RL2');
  assert.strictEqual(m.get('c'), 'RL3');
  assert.strictEqual(m.get('d'), 'TC');
  assert.deepStrictEqual([...TC.uniqueInitials([...ts].reverse())].sort(), [...m].sort(), 'non dipende dall\'ordine');
  // nel pannello e nei segni dell'editor
  const P = panel();
  P.model(fixture([T('x', 'run', { title: 'Report lavori', created: 2 }), T('y', 'run', { title: 'Ricerca libri', created: 1 })]));
  assert.match(P.run("tchip(task('x'))"), />RL2</);
  assert.match(P.run("tchip(task('y'))"), />RL</);
  assert.match(read('lib/marks.js'), /TC\.uniqueInitials\(loc\.p\.tasks/);
});

test('cronologia: le voci nuove si leggono nella lingua di adesso, le vecchie restano com\'erano', async () => {
  const I = require('../media/i18n');
  const S = require('../lib/studio');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-ev-')));
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  try {
    I.setLang('it');
    await S.logEvent(root, { type: 'old', text: 'Unita in main' }); // una voce di prima: solo testo
    await S.logEvent(root, { type: 'merged', ...I.LE('Unita in {0}', 'main') });
    await S.logEvent(root, { type: 'tests', ...I.LE('Test {0}{1}{2}{3}{4} · {5} s', I.LK('mirati ({0} file) ', 2), '', I.LK('rossi'), I.LK(' · {0} passati', 1), '', 4) });
    const it = await S.readEvents(root);
    assert.deepStrictEqual(it.map(e => e.text), ['Unita in main', 'Unita in main', 'Test mirati (2 file) rossi · 1 passati · 4 s']);
    I.setLang('en');
    const en = await S.readEvents(root);
    assert.deepStrictEqual(en.map(e => e.text), ['Unita in main', 'Merged into main', 'Tests targeted (2 files) red · 1 passed · 4 s']);
    // nel file restano chiave e argomenti, per leggerle in un'altra lingua domani
    const line = JSON.parse(fs.readFileSync(path.join(root, '.git', 'maat-studio', 'activity.jsonl'), 'utf8').split('\n')[1]);
    assert.deepStrictEqual(line.msg, { k: 'Unita in {0}', a: ['main'] });
    assert.strictEqual(line.text, 'Unita in main');
  } finally { I.setLang('it'); }
  // nessun testo della cronologia scritto a mano in italiano nell'estensione: passano tutti da LE
  for (const f of ['extension.js', 'lib/actions.js', 'lib/pr.js', 'lib/update-base.js', 'lib/timeline-host.js']) {
    for (const m of read(f).matchAll(/logEvent\([^\n]*/g)) assert.doesNotMatch(m[0], /text: [`'L]/, `${f}: ${m[0].slice(0, 90)}`);
  }
});

test('barra laterale: la riga di una bozza non è un pulsante che contiene il cestino', () => {
  const P = panel();
  P.model({ ...fixture([]), projects: [{ ...fixture([]).projects[0], drafts: [{ id: 'd1', st: 'draft', spec: '# Bozza uno' }] }] });
  P.run('side()');
  const h = P.ids.side.innerHTML;
  const row = h.slice(h.indexOf('rdraft'), h.indexOf('</div>', h.indexOf('rdraft')));
  assert.match(row, /<span class="rmain" data-project="\/r\/negozio" data-draft="d1"/);
  assert.match(row, /<\/span><\/span><button class="rtrash"/, 'il cestino è fratello della parte cliccabile');
  assert.match(read('media/panel/chrome.js'), /#side \.row:not\(\.rdraft\), #side \.rdraft \.rmain, #side \.nav/);
});

test('titoli in ordine: niente h4 nel pannello (h1 → h2), con l\'aspetto di prima', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'media', 'panel'))) assert.doesNotMatch(read(`media/panel/${f}`), /<h4[ >]/, f);
  assert.match(read('media/panel.css'), /\.panel \.hx, \.sec \.hx, \.aform \.hx \{/);
  assert.match(read('media/panel.css'), /h2\.hx \{ font-size: 1em;/);
});

test('CSS: body senza il padding di VS Code, pulsanti piccoli da 24 px, Flusso che segue la larghezza della vista', () => {
  const css = read('media/panel.css'), narrow = read('media/panel-narrow.css');
  assert.match(css, /body \{ margin: 0; padding: 0;/);
  assert.match(narrow, /\.btn\.small \{ min-height: 24px; \}/);
  assert.match(narrow, /@media \(max-width: 1400px\) \{ \.nav \.etag \{ display: none; \} \}/);
  assert.match(narrow, /\.dtabs \{ flex-wrap: wrap; overflow: visible; \}/);
  // il dettaglio aperto a 1280 px lascia ~700 px alla vista: le colonne si stringono e le azioni restano dentro
  const cq = narrow.slice(narrow.indexOf('@container mview (max-width: 900px)'));
  assert.ok(cq.length > 40, 'manca il container query del Flusso');
  assert.match(cq, /\.phases-head, \.lane \{ grid-template-columns: 0 minmax\(200px, 2\.2fr\) repeat\(5, minmax\(34px, 1fr\)\) 96px; \}/);
  assert.match(cq, /\.phases-head \.phs \{ display: inline; \}/);
  assert.match(narrow, /#main:focus, #detail:focus, #side:focus \{ outline: none; \}/);
});

// ---------- contrasto WCAG con i colori dei temi di VS Code (test-e2e/panel/themes.js) ----------
const hex = h => { const m = /^#([0-9a-f]{6})$/i.exec(h); return m ? [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)) : null; };
const mix = (a, b, p) => a.map((x, i) => x * p + b[i] * (1 - p));
const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; const [r, g, b] = c.map(f); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function themes() { const w = {}; vm.runInNewContext(read('test-e2e/panel/themes.js'), { window: w }); return w.__E2E_THEMES; }

test('contrasto: i testi piccoli colorati arrivano a 4,5:1 nei temi Light Modern e Dark Modern', () => {
  const th = themes();
  const narrow = read('media/panel-narrow.css');
  const pct = (sel, v) => { const m = new RegExp(`${sel}[^}]*color-mix\\(in srgb, var\\(--${v}[^)]*\\) (\\d+)%`).exec(narrow); assert.ok(m, `${sel} ${v}`); return Number(m[1]) / 100; };
  // tema chiaro: i colori dei grafici, scuriti (body.vscode-light)
  const L = th.light.vars, white = hex(L['--vscode-editor-background']), hover = hex(L['--vscode-list-hoverBackground']), ltext = hex(L['--vscode-foreground']);
  const light = {};
  for (const [v, src] of [['blue', 'charts-blue'], ['green', 'charts-green'], ['amber', 'charts-yellow'], ['red', 'charts-red'], ['orange', 'charts-orange'], ['cyan', 'terminal-ansiCyan']]) {
    const m = new RegExp(`--${v}: color-mix\\(in srgb, var\\(--vscode-${src}, #[0-9a-f]{6}\\) (\\d+)%, #000\\)`).exec(narrow);
    assert.ok(m, `manca --${v} per i temi chiari`);
    light[v] = mix(hex(L[`--vscode-${src}`]), [0, 0, 0], Number(m[1]) / 100);
    assert.ok(ratio(light[v], white) >= 4.5, `${v} sul bianco: ${ratio(light[v], white).toFixed(2)}`);
    assert.ok(ratio(light[v], hover) >= 4.5, `${v} su un pulsante: ${ratio(light[v], hover).toFixed(2)}`);
  }
  // i contatori ambra (fondo --amber scurito): il numero bianco del tema chiaro, quello scuro del tema scuro
  assert.match(narrow, /body\.vscode-light \.badge\.amber \{ color: #fff; \}/);
  assert.ok(ratio([255, 255, 255], light.amber) >= 4.5, `contatore ambra chiaro: ${ratio([255, 255, 255], light.amber).toFixed(2)}`);
  assert.ok(ratio(hex('#1b1300'), hex(th.dark.vars['--vscode-charts-yellow'])) >= 4.5, 'contatore ambra scuro');
  // le sigle delle task: il colore della task mescolato col testo, sul suo fondo al 15%
  const TC = require('../media/taskcolor');
  const p = pct('\\.tchip', 'tc');
  for (const c of TC.PALETTE) {
    for (const [bg, text] of [[white, ltext], [hex(L['--vscode-list-inactiveSelectionBackground']), ltext], [hex(th.dark.vars['--vscode-editor-background']), hex(th.dark.vars['--vscode-foreground'])], [hex(th.dark.vars['--vscode-list-inactiveSelectionBackground']), hex(th.dark.vars['--vscode-foreground'])]]) {
      const tc = hex(c.hex), fg = mix(tc, text, p), back = mix(tc, bg, 0.15);
      assert.ok(ratio(fg, back) >= 4.5, `sigla ${c.name}: ${ratio(fg, back).toFixed(2)}`);
    }
  }
  // tema scuro: le etichette rosse da 10 px e i pulsanti Ferma/Elimina
  const D = th.dark.vars, dbg = hex(D['--vscode-editor-background']), dtext = hex(D['--vscode-foreground']), dred = hex(D['--vscode-charts-red']);
  const ik = mix(dred, dtext, pct('\\.ikind\\.k-red', 'red'));
  assert.ok(ratio(ik, mix(dred, dbg, 0.13)) >= 4.5, `etichetta rossa: ${ratio(ik, mix(dred, dbg, 0.13)).toFixed(2)}`);
  const dz = mix(dred, dtext, pct('\\.btn\\.danger', 'red'));
  assert.ok(ratio(dz, hex(D['--vscode-list-hoverBackground'])) >= 4.5, `Ferma/Elimina: ${ratio(dz, hex(D['--vscode-list-hoverBackground'])).toFixed(2)}`);
  // i testi rossi piccoli (−righe del diff, «⚗ rossi», icone rosse della cronologia) sul fondo e sulla tinta al 13%
  const sr = mix(dred, dtext, pct('\\.c-red, \\.btest\\.ko, \\.tl li\\.c-red \\.ei', 'red'));
  for (const [name, bg] of [['fondo', dbg], ['pulsante', hex(D['--vscode-list-hoverBackground'])], ['icona', mix(dred, dbg, 0.13)]]) assert.ok(ratio(sr, bg) >= 4.5, `rosso piccolo su ${name}: ${ratio(sr, bg).toFixed(2)}`);
  assert.doesNotMatch(read('media/panel/task.js'), /class="btn small" style="color:var\(--red\)"/);
});

test('grafico delle unioni: i nomi delle task seguono il tema (niente testo chiaro fisso, illeggibile sul tema chiaro)', () => {
  const src = read('media/panel/flow.js');
  const g = src.slice(src.indexOf('function mergeGraph'), src.indexOf('// ---------- Anteprime'));
  assert.doesNotMatch(g, /<text [^>]*fill="#(e6e6e6|9aa0a6)"/);
  assert.match(g, /style="fill:var\(--text\)"/);
});
