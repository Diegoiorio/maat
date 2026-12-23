'use strict';
require('./lang-it');
// La mappa delle task e il mini-grafico dei token (media/panel/viz.js): funzioni pure, dati → SVG. E i 14 giorni dei
// token calcolati da lib/usage.js summarize; e i colori del pannello presi dal tema di VS Code.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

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
const T = (id, st, extra = {}) => ({ id, title: `Task ${id}`, st, at: 1, ...extra });

test('mappa: nodi per stato nell\'ordine di unione, frecce «parte da»/«aspetta», sovrapposizioni, clic sul nodo', () => {
  const run = panel();
  const p = {
    repo: '/r/negozio',
    order: ['b', 'a', 'c'],
    tasks: [T('a', 'run'), T('b', 'done'), T('c', 'block', { waitingFor: 'b', startedFrom: 'a' }), T('m', 'merged'), T('x', 'done', { altState: 'choose' })],
    links: [{ kind: 'overlap', a: 'a', b: 'b', files: ['src/cart.js', 'src/price.js'], planned: false }, { kind: 'dep', a: 'b', b: 'c' }],
  };
  const svg = run('taskMapSvg(D)', p);
  const nodes = [...svg.matchAll(/<g class="mn s-(\w+)( ov)?" data-task="(\w+)" data-project="([^"]+)">/g)].map(m => [m[3], m[1], !!m[2]]);
  assert.deepStrictEqual(nodes, [['b', 'done', true], ['a', 'run', true], ['c', 'block', false], ['x', 'choose', false]], 'unite escluse, ordine di unione prima, colore per stato');
  assert.ok(svg.includes('data-project="/r/negozio"'));
  // numeri dell'ordine di unione: 1, 2, 3; fuori ordine «·»
  assert.deepStrictEqual([...svg.matchAll(/<text class="mnum"[^>]*>([^<]+)<\/text>/g)].map(m => m[1]), ['1', '2', '3', '·']);
  assert.strictEqual((svg.match(/class="me e-from"/g) || []).length, 1);
  assert.strictEqual((svg.match(/class="me e-wait"/g) || []).length, 1);
  assert.strictEqual((svg.match(/class="me e-overlap"/g) || []).length, 1);
  assert.match(svg, /<title>«Task a» e «Task b» toccano src\/cart\.js, src\/price\.js\.<\/title>/);
  assert.match(svg, /<text class="eb"[^>]*>⚠ 2<\/text>/, 'quanti file in comune');
  assert.match(svg, /<title>«Task c» parte dal ramo di «Task a»\.<\/title>/);
  assert.match(svg, /<title>«Task c» parte da sola quando «Task b» è unita\.<\/title>/);
  assert.strictEqual((svg.match(/class="ah"/g) || []).length, 2, 'una punta per freccia, non per le sovrapposizioni');
  assert.match(svg, /role="img" aria-label="Mappa di 4 task: 2 collegamenti tra rami, 1 sovrapposizioni di file"/);
  // il pannello intero: titolo e legenda
  assert.match(run('taskMap(D)', p), /Mappa delle task[\s\S]*parte dal ramo di[\s\S]*ordine di unione/);
  // la panoramica del progetto la mostra
  assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', 'project.js'), 'utf8'), /\$\{taskMap\(p\)\}/);
});

test('mappa: meno di 2 task aperte → niente; titoli lunghi accorciati; testi con caratteri speciali al sicuro', () => {
  const run = panel();
  assert.strictEqual(run('taskMapSvg(D)', { repo: '/r', order: [], tasks: [T('a', 'run'), T('m', 'merged')], links: [] }), '');
  assert.strictEqual(run('taskMap(D)', { repo: '/r', order: [], tasks: [], links: [] }), '');
  const svg = run('taskMapSvg(D)', { repo: '/r', order: ['a', 'b'], tasks: [T('a', 'run', { title: 'Un titolo davvero molto lungo <b>' }), T('b', 'stop')], links: [] });
  assert.match(svg, /<text class="ml"[^>]*>Un titolo davvero…<\/text>/);
  assert.ok(!svg.includes('<b>'), 'il titolo è protetto');
  assert.match(svg, /&lt;b&gt;/);
});

test('mini-grafico dei token: 14 punti, valori in title/aria-label; niente se tutto zero', () => {
  const run = panel();
  const daily = Array.from({ length: 14 }, (_, i) => ({ day: `2026-12-${String(10 + i).padStart(2, '0')}`, n: i === 5 ? 120000 : i === 13 ? 4000 : 0 }));
  const svg = run('tokenSpark(D)', daily);
  const pts = /<polyline class="sl" points="([^"]+)"/.exec(svg)[1].split(' ');
  assert.strictEqual(pts.length, 14);
  const ys = pts.map(p => Number(p.split(',')[1]));
  assert.strictEqual(Math.min(...ys), ys[5], 'il giorno più alto è il punto più in alto');
  assert.match(svg, /aria-label="Token negli ultimi 14 giorni: massimo 120 k il 2026-12-15, oggi 4 k"/);
  assert.match(svg, /2026-12-10: 0\n2026-12-11: 0/);
  assert.match(svg, /<circle class="sd"/);
  assert.strictEqual(run('tokenSpark(D)', daily.map(d => ({ ...d, n: 0 }))), '');
  assert.strictEqual(run('tokenSpark(D)', undefined), '');
  assert.match(fs.readFileSync(path.join(ROOT, 'media', 'panel', 'project.js'), 'utf8'), /tokenSpark\(U\.daily\)/);
});

test('token: summarize dà gli ultimi 14 giorni (oggi compreso), dal più vecchio', () => {
  const US = require('../lib/usage');
  const now = new Date(2026, 11, 24, 12).getTime();
  const day = back => { const d = new Date(now); d.setDate(d.getDate() - back); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const data = { sessions: { s1: { key: 't:a', title: 'A', total: 1700, parts: { [`${day(0)}|m`]: 1000, [`${day(13)}|m`]: 500, [`${day(14)}|m`]: 200 } } } };
  const s = US.summarize(data, { now });
  assert.strictEqual(s.daily.length, 14);
  assert.strictEqual(s.daily[0].day, day(13));
  assert.strictEqual(s.daily[13].day, day(0));
  assert.strictEqual(s.daily[13].n, 1000);
  assert.strictEqual(s.daily[0].n, 500);
  assert.strictEqual(s.daily.reduce((n, d) => n + d.n, 0), 1500, 'il 15° giorno resta fuori');
  assert.strictEqual(s.total, 1700, 'i totali non cambiano');
});

test('tema: i colori di base del pannello vengono da VS Code, con le transizioni che rispettano «meno movimento»', () => {
  const css = fs.readFileSync(path.join(ROOT, 'media', 'panel.css'), 'utf8');
  const root = /:root \{([\s\S]*?)\n\}/.exec(css)[1];
  for (const v of ['--bg', '--bg2', '--line', '--text', '--muted', '--blue', '--green', '--amber', '--red']) assert.match(root, new RegExp(`${v}: var\\(--vscode-`), v);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^}]*transition-duration: 0s/);
  assert.match(css, /\.btn\.primary \{ background: var\(--vscode-button-background/);
  assert.ok(!/#ff8b84|#ff9b95|#2f3a4d;/.test(css.replace(/var\([^)]*\)/g, '')), 'niente rosa chiaro o selezione fissa fuori dai valori di riserva');
});
