'use strict';
require('./lang-it');
// 0.21.0 — il Flusso dopo l'unione: le task unite restano visibili finché non sono in produzione, anche senza un comando
// di DEV (allora la corsia e il riquadro dicono di impostarlo); filtri «Da completare», «In lavorazione», «Da pubblicare
// su DEV», «Su DEV, per la produzione», «In produzione»; il riquadro della pubblicazione con i pulsanti per il ramo intero.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
function panel() {
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  const scripts = [...src.matchAll(/<script ([^>]*)src="\$\{u\('([^']+)'\)\}"><\/script>/g)].map(m => m[2]);
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any()), apply: () => any(), construct: () => any(), set: () => true });
  const ctx = vm.createContext({ document: any(), addEventListener: () => {}, requestAnimationFrame: () => 0, setTimeout, clearTimeout, console, CSS: { escape: s => String(s) } });
  ctx.window = vm.runInContext('globalThis', ctx);
  for (const s of scripts) vm.runInContext(fs.readFileSync(path.join(ROOT, 'media', s), 'utf8'), ctx, { filename: s });
  vm.runInContext("I18N.setLang('it')", ctx);
  return { ctx, run: c => vm.runInContext(c, ctx) };
}
const DAY = 86400000;
const merged = (id, o = {}) => ({ id, title: 'T ' + id, st: 'merged', mode: 'change', phase: ['done', 'done', 'done', 'done', 'done'], base: 'develop', mergedInto: 'develop', mergedAt: Date.now() - DAY, mergeCommit: 'c' + id, worktree: '/w/' + id, files: [], fixRounds: 0, ...o });
function project(tasks, deploy = { dev: '', prod: '' }, deployed = {}) {
  return { repo: '/r', name: 'r', base: 'develop', tasks, drafts: [], running: [], sim: {}, testSuites: [], deploy, deployed };
}
const lanesOf = h => [...h.matchAll(/<div class="lane after" data-task="([^"]+)"/g)].map(m => m[1]);
const chip = (h, k) => { const m = h.match(new RegExp(`data-flowf="${k}"[^>]*>[^<]*<span class="faint">(\\d+)</span>`)); return m ? Number(m[1]) : null; };
const flow = (P, p, f) => { P.ctx.__p = p; P.run(`flowFilter = ${JSON.stringify(f || 'todo')}`); return P.run('flowView(__p)'); };

test('F203-1 senza comando di DEV le unite non spariscono: corsia con «Imposta DEV…» e riquadro che spiega cosa manca', () => {
  const P = panel();
  const h = flow(P, project([merged('a'), merged('b')]));
  assert.deepStrictEqual(lanesOf(h).sort(), ['a', 'b'], 'le due unite sono nel Flusso');
  assert.match(h, /class="panel pubbox"/);
  assert.match(h, /DEV non è impostato: senza il suo comando Maat Studio non può pubblicare/);
  assert.match(h, /Unita in «develop»: da pubblicare su DEV \(comando di DEV non impostato\)/);
  assert.ok((h.match(/data-act="deploySetup" data-arg="dev"/g) || []).length >= 3, 'riquadro e corsie offrono «Imposta DEV…»');
  assert.ok(!/data-act="deploy" data-arg="dev"/.test(h), 'nessun «Pubblica su DEV» senza comando');
  assert.strictEqual(chip(h, 'todo'), 2); assert.strictEqual(chip(h, 'dev'), 2); assert.strictEqual(chip(h, 'prod'), 0); assert.strictEqual(chip(h, 'work'), 0);
  assert.ok(!/task già unit/.test(h), 'niente nel riquadro chiuso delle unite');
});

test('F203-2 i filtri: da pubblicare su DEV, su DEV per la produzione, in produzione', () => {
  const P = panel();
  const tasks = [merged('a'), merged('d', { inDev: true }), merged('p', { inDev: true, inProd: true })];
  const p = project(tasks, { dev: 'bash dev.sh', prod: 'bash prod.sh' });
  let h = flow(P, p, 'todo');
  assert.deepStrictEqual(lanesOf(h).sort(), ['a', 'd'], 'da completare: non quella già in produzione');
  assert.strictEqual(chip(h, 'todo'), 2); assert.strictEqual(chip(h, 'dev'), 1); assert.strictEqual(chip(h, 'prod'), 1); assert.strictEqual(chip(h, 'live'), 1);
  assert.match(h, /data-flowf="todo"[^>]*class|class="chip btnchip on" data-flowf="todo"/);
  assert.deepStrictEqual(lanesOf(flow(P, p, 'dev')), ['a']);
  assert.deepStrictEqual(lanesOf(flow(P, p, 'prod')), ['d']);
  h = flow(P, p, 'live');
  assert.deepStrictEqual(lanesOf(h), ['p']);
  assert.match(h, /In produzione\./);
  assert.ok(!/data-act="deployHide"/.test(h) && !/data-act="deploy" /.test(h), 'in produzione: niente da pubblicare né da nascondere');
  assert.ok(!/class="panel pubbox"/.test(h), 'niente riquadro di pubblicazione');
  h = flow(P, p, 'work');
  assert.deepStrictEqual(lanesOf(h), []);
  assert.match(h, /Nessuna task in «In lavorazione»/);
  assert.match(flow(P, p, 'sconosciuto'), /class="chip btnchip on" data-flowf="todo"/, 'filtro sconosciuto: si torna a «Da completare»');
});

test('F203-3 il riquadro pubblica il ramo intero: «Pubblica su DEV… (N)» e «Pubblica in produzione… (N)», bloccata col motivo', () => {
  const P = panel();
  const tasks = [merged('a'), merged('b'), merged('d', { inDev: true })];
  let p = project(tasks, { dev: 'bash dev.sh', prod: 'bash prod.sh' });
  let h = flow(P, p);
  const box = h.match(/<div class="panel pubbox"[\s\S]*?<\/div><\/div><\/div>/)[0];
  assert.match(box, /Unite in «develop»/); assert.match(box, /2 da pubblicare su DEV/); assert.match(box, /1 su DEV, da mettere in produzione/);
  assert.match(box, /data-act="deploy" data-arg="dev"[^>]*>Pubblica su DEV… \(2\)/);
  assert.match(box, /data-act="deploy" data-arg="prod"[^>]*>Pubblica in produzione… \(1\)/);
  assert.match(box, /Si pubblica il ramo intero/);
  // una pubblicazione in corso: pulsanti spenti
  p.deploying = { env: 'dev', at: Date.now() };
  assert.match(flow(P, p).match(/<div class="panel pubbox"[\s\S]*?<\/div><\/div><\/div>/)[0], /data-act="deploy" data-arg="dev" disabled/);
  // produzione bloccata dalle regole: nessun pulsante, il motivo
  p = project(tasks, { dev: 'bash dev.sh', prod: 'bash prod.sh' }, { prodBlock: 'file non in un commit', prodFix: 'commit' });
  h = flow(P, p).match(/<div class="panel pubbox"[\s\S]*?<\/div><\/div><\/div>/)[0];
  assert.ok(!/data-arg="prod"/.test(h)); assert.match(h, /file non in un commit/);
  // produzione non impostata: «Imposta produzione…»
  h = flow(P, project(tasks, { dev: 'bash dev.sh', prod: '' })).match(/<div class="panel pubbox"[\s\S]*?<\/div><\/div><\/div>/)[0];
  assert.match(h, /data-act="deploySetup" data-arg="prod"/);
});

test('F203-4 nascoste, annullate e più vecchie di 14 giorni restano fuori dal Flusso, fra le unite', () => {
  const P = panel();
  const tasks = [merged('h'), merged('r', { reverted: true }), merged('o', { mergedAt: Date.now() - 20 * DAY }), merged('v')];
  const h = flow(P, project(tasks, { dev: '', prod: '' }, { hidden: ['h'] }));
  assert.deepStrictEqual(lanesOf(h), ['v']);
  assert.match(h, /3 task già unite/);
});

test('F203-5 il filtro si sceglie con un clic sul chip e resta salvato nello stato del pannello', () => {
  const ev = fs.readFileSync(path.join(ROOT, 'media', 'panel', 'events.js'), 'utf8');
  const core = fs.readFileSync(path.join(ROOT, 'media', 'panel', 'core.js'), 'utf8');
  assert.match(ev, /closest\('\[data-flowf\]'\); if \(ffl\) \{ flowFilter = ffl\.dataset\.flowf; persist\(\); return render\(\); \}/);
  assert.match(core, /let flowFilter = saved\.flowFilter \|\| 'todo'/);
  assert.match(core, /tasksFilter, flowFilter, prefKind/);
});

test('F203-6 progetto senza task: la pagina vuota di sempre', () => {
  const P = panel();
  assert.match(flow(P, project([])), /Nessuna task in r/);
});

test('F203-7 tutto già in produzione e niente in lavorazione: la pagina vuota del progetto, le unite nel riquadro chiuso', () => {
  const P = panel();
  const h = flow(P, project([merged('p', { inDev: true, inProd: true })], { dev: 'bash dev.sh', prod: 'bash prod.sh' }), 'todo');
  assert.match(h, /Nessuna task in r/);
  assert.ok(!/data-flowf=/.test(h), 'niente filtri sulla pagina vuota');
  assert.match(h, /task già unit/);
});

test('F203-8 in inglese anche il chip «In produzione» è tradotto', () => {
  const P = panel();
  P.run("I18N.setLang('en')");
  const h = flow(P, project([merged('a'), merged('p', { inDev: true, inProd: true })], { dev: 'bash dev.sh', prod: '' }), 'live');
  assert.match(h, /data-flowf="live"[^>]*>In production <span/);
  assert.ok(!/In produzione/.test(h), 'nessun testo italiano rimasto');
});
