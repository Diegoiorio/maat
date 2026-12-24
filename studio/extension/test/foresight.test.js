'use strict';
require('./lang-it');
// Il pannello per i conflitti visti in anticipo e il rischio delle modifiche (media/panel/foresight.js e dove si usa:
// mappa, panoramica, Unioni, «Da fare per te», scheda File della task). Funzioni pure, dati → HTML.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const RK = require('../lib/risk');

const ROOT = path.join(__dirname, '..');
function panel() {
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const ctx = vm.createContext({ document: any(), addEventListener() {}, requestAnimationFrame: () => 0, setTimeout, clearTimeout, console });
  ctx.window = vm.runInContext('globalThis', ctx);
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  for (const m of src.matchAll(/<script [^>]*src="\$\{u\('([^']+)'\)\}"><\/script>/g)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', m[1]), 'utf8'), ctx, { filename: m[1] });
  vm.runInContext("window.MaatI18n.setLang('it')", ctx);
  return (expr, data) => { ctx.D = data; return vm.runInContext(expr, ctx); };
}
const T = (id, st, extra = {}) => ({ id, title: `Task ${id}`, st, at: 1, files: [], questions: [], events: [], ...extra });
const CONFLICT = { a: 'a', b: 'b', state: 'conflict', lines: 3, files: [{ file: 'src/cart.js', kind: 'content', lines: 3, hunks: [{ a: [10, 12], b: [10, 11], ours: ['sconto <A>', 'x', 'y'], theirs: ['iva', 'z'], oursMore: 0, theirsMore: 0 }] }] };
function proj(pairs, extra = {}) {
  return {
    repo: '/r/negozio', name: 'negozio', base: 'main', order: ['a', 'b', 'c'], sim: {}, env: [], drafts: [],
    tasks: [T('a', 'run'), T('b', 'done'), T('c', 'run')],
    links: [{ kind: 'overlap', a: 'a', b: 'b', files: ['src/cart.js'], planned: false }, { kind: 'overlap', a: 'b', b: 'c', files: ['src/price.js'], planned: false }],
    conflicts: { pairs, order: ['b', 'c', 'a'], changed: true, reason: 'Prima «Task b», poi «Task a»: i conflitti li sistema solo «Task a», una volta sola.', resolvers: ['a'], conflicts: pairs.filter(x => x.state === 'conflict').length },
    ...extra,
  };
}

test('mappa: l\'arco di una coppia che litiga è rosso, con il perché nel title; pulita verde; senza prova come prima', () => {
  const run = panel();
  const svg = run('taskMapSvg(D)', proj([CONFLICT, { a: 'b', b: 'c', state: 'clean', lines: 0, files: [] }]));
  assert.strictEqual((svg.match(/class="me e-overlap conflict"/g) || []).length, 1);
  assert.strictEqual((svg.match(/class="me e-overlap clean"/g) || []).length, 1);
  assert.match(svg, /<title>«Task a» e «Task b» toccano src\/cart\.js\.\n«Task a» e «Task b» litigheranno su 3 righe in src\/cart\.js\.<\/title>/);
  assert.match(svg, /«Task b» e «Task c» si uniscono senza conflitti\./);
  assert.match(svg, /<text class="eb"[^>]*>✕ 1<\/text>/);
  assert.match(run('taskMap(D)', proj([CONFLICT])), /conflitto previsto/, 'legenda');
  const plain = run('taskMapSvg(D)', proj([]));
  assert.strictEqual((plain.match(/class="me e-overlap"/g) || []).length, 2, 'senza prove: archi arancioni');
  assert.ok(!/conflitto previsto/.test(run('taskMap(D)', proj([]))));
});

test('riquadro dei conflitti: coppia che litiga, anteprima dei blocchi protetta, ordine con il perché; panoramica e Unioni', () => {
  const run = panel();
  const html = run('conflictsPanel(D, true)', proj([CONFLICT, { a: 'b', b: 'c', state: 'pending', files: [], lines: 0 }]));
  assert.match(html, /Conflitti visti in anticipo/);
  assert.match(html, /1 coppia litigherà/);
  assert.match(html, /«Task a» e «Task b» litigheranno su 3 righe in src\/cart\.js\./);
  assert.match(html, /righe 10–12 in «Task a» · righe 10–11 in «Task b»/);
  assert.match(html, /sconto &lt;A&gt;/, 'il codice è protetto');
  assert.ok(!html.includes('sconto <A>'));
  assert.match(html, /<details class="cprev" open>/, 'nella scheda Unioni la prima anteprima è aperta');
  assert.match(html, /Unione di prova di «Task b» e «Task c» in corso…/);
  assert.match(html, /Per avere meno conflitti, unisci in quest&#39;ordine/);
  assert.match(html, /1\. <a class="tlink" data-task="b">Task b<\/a>[\s\S]*3\. <a class="tlink" data-task="a">Task a<\/a>/);
  assert.match(html, /i conflitti li sistema solo «Task a»/);
  assert.ok(!/<details class="cprev" open>/.test(run('conflictsPanel(D, false)', proj([CONFLICT]))), 'panoramica: chiusa');
  assert.match(run('conflictsPanel(D, false)', proj([CONFLICT])), /data-goview="merge"/);
  assert.match(run('conflictsPanel(D, false)', proj([{ a: 'a', b: 'b', state: 'clean', files: [], lines: 0 }])), /Nessun conflitto previsto/);
  assert.strictEqual(run('conflictsPanel(D, false)', proj([])), '');
  // dove si vede
  assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', 'project.js'), 'utf8'), /\$\{conflictsPanel\(p, false\)\}/);
  assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', 'flow.js'), 'utf8'), /\$\{conflictsPanel\(p, true\)\}/);
});

test('«Da fare per te»: avviso prima che una delle due sia unita, con chi unire prima, che apre la scheda Unioni', () => {
  const run = panel();
  const p = proj([CONFLICT, { a: 'b', b: 'c', state: 'clean', files: [], lines: 0 }]);
  run('data = { projects: [D] }', p);
  const items = run('inboxItems().filter(x => x.kind === "conflict").map(x => ({ title: x.title, text: x.text, task: x.task, view: x.view, act: x.act }))', p);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(items)), [{ title: 'Task a ↔ Task b', text: 'Litigheranno su 3 righe in src/cart.js. Unisci prima «Task b»', task: 'b', view: 'merge', act: 'select' }]);
  const row = run('inboxRow(inboxItems().find(x => x.kind === "conflict"), false)', p);
  assert.match(row, /Conflitto/);
  assert.match(row, /data-act="select" data-id="b" data-view="merge"/);
});

test('scheda File: file dal più rischioso con il motivo, riepilogo in cima, conflitto della coppia accanto ai file in comune', () => {
  const run = panel();
  const files = [{ status: 'M', file: 'README.md', add: 1, del: 0 }, { status: 'M', file: 'src/cart.js', add: 4, del: 1 }, { status: 'A', file: 'db/migrations/7.sql', add: 9, del: 0 }, { status: 'P', file: 'src/later.js', planned: true }];
  const t = T('a', 'run', { files, adds: 14, dels: 1, worktree: '/r/negozio-a', base: 'main', commits: [] });
  t.risk = RK.assess(files, { allFiles: [] });
  const p = proj([CONFLICT], { tasks: [t, T('b', 'done'), T('c', 'run')] });
  run('data = { projects: [D] }', p);
  const html = run('filesTab(data.projects[0], data.projects[0].tasks[0])', p);
  const order = [...html.matchAll(/<span class="mono grow ell">([^<]+)<\/span>/g)].map(m => m[1]);
  assert.deepStrictEqual(order, ['db/migrations/7.sql', 'src/cart.js', 'README.md', 'src/later.js'], 'dal più rischioso; i previsti in fondo');
  assert.match(html, /Da guardare per primo: 1 file/);
  assert.match(html, /<span class="riskchip rk-migration hot"[^>]*>migrazione<\/span>/);
  assert.match(html, /<span class="riskchip rk-tests"[^>]*>senza test<\/span>/);
  assert.match(html, /Unione di prova: conflitto su 3 righe\./);
  // senza t.risk (modello vecchio): l'ordine di prima, nessun riepilogo
  const p2 = proj([], { tasks: [{ ...t, risk: undefined }, T('b', 'done'), T('c', 'run')] });
  run('data = { projects: [D] }', p2);
  const plain = run('filesTab(data.projects[0], data.projects[0].tasks[0])', p2);
  assert.deepStrictEqual([...plain.matchAll(/<span class="mono grow ell">([^<]+)<\/span>/g)].map(m => m[1]), files.map(f => f.file));
  assert.ok(!/riskhead/.test(plain));
});
