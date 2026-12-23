'use strict';
// Test della parte git e del modello, su repository finti in una cartella temporanea.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const G = require('../lib/git');
const M = require('../lib/model');
const A = require('../lib/actions');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-test-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(path.join(repo, 'src', 'cart'), { recursive: true });
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 'test@example.com'); sh(repo, 'config', 'user.name', 'Test');
  fs.writeFileSync(path.join(repo, 'src', 'cart', 'total.ts'), 'export const total = (a) => a.reduce((s, x) => s + x, 0);\n// riga 2\n// riga 3\n');
  fs.writeFileSync(path.join(repo, 'src', 'orders.ts'), 'export const orders = [];\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  return { root, repo };
}

test('crea una task: ramo, worktree, stato iniziale, esclusione da git', async () => {
  const { repo } = fixture();
  const t = await A.createTask(repo, { request: 'Sconti con codice coupon nel carrello' });
  assert.strictEqual(t.branch, 'maat/sconti-con-codice-coupon-nel');
  assert.ok(fs.existsSync(t.worktree));
  assert.strictEqual(sh(t.worktree, 'branch', '--show-current'), t.branch);
  assert.strictEqual(M.readStatus(t.worktree).step, 'plan');
  assert.strictEqual(sh(t.worktree, 'status', '--porcelain'), '', 'status.json non deve comparire in git status');
  const p = await M.collectProject(repo, { alive: new Set([t.id]) });
  assert.strictEqual(p.tasks.length, 1);
  assert.deepStrictEqual(p.tasks[0].phase, ['run', 'todo', 'todo', 'todo', 'todo']);
});

test('fasi dallo stato di Maat, sessione chiusa, registro', async () => {
  const { repo } = fixture();
  const t = await A.createTask(repo, { request: 'Totale con IVA' });
  A.writeStatus(t.worktree, { step: 'review', state: 'running', note: 'Revisione indipendente in corso' });
  let p = await M.collectProject(repo, { alive: new Set([t.id]) });
  assert.deepStrictEqual(p.tasks[0].phase, ['done', 'done', 'run', 'todo', 'todo']);
  assert.strictEqual(p.tasks[0].state, 'Revisione indipendente in corso');
  p = await M.collectProject(repo, { alive: new Set() });
  assert.strictEqual(p.tasks[0].st, 'stop');
  assert.strictEqual(p.tasks[0].state, 'Sessione di Claude chiusa');
  A.writeStatus(t.worktree, { step: 'plan', state: 'waiting', question: 'Rimborsi?', options: ['Sì', 'No'] });
  p = await M.collectProject(repo, { alive: new Set([t.id]) });
  assert.strictEqual(p.tasks[0].st, 'you');
  fs.writeFileSync(path.join(t.worktree, '.maat', '2026-12-22-iva.md'), '# Registro\n');
  p = await M.collectProject(repo, { alive: new Set([t.id]) });
  assert.strictEqual(p.tasks[0].st, 'you', 'durante il piano un registro non chiude la task');
  A.writeStatus(t.worktree, { step: 'try', state: 'running' });
  p = await M.collectProject(repo, { alive: new Set([t.id]) });
  assert.strictEqual(p.tasks[0].st, 'done', 'dalla revisione in poi il registro basta');
});

test('file in comune: modificati e previsti dal piano', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Sconti coupon' });
  const b = await A.createTask(repo, { request: 'Totale con IVA' });
  const c = await A.createTask(repo, { request: 'Esporta ordini' });
  fs.appendFileSync(path.join(a.worktree, 'src', 'cart', 'total.ts'), '// coupon\n');
  fs.writeFileSync(path.join(a.worktree, 'src', 'cart', 'coupon.ts'), 'export {};\n');
  fs.appendFileSync(path.join(b.worktree, 'src', 'cart', 'total.ts'), '// iva\n');
  A.writeStatus(c.worktree, { step: 'plan', state: 'running', files: ['src/cart/coupon.ts'] });
  const p = await M.collectProject(repo, { alive: new Set([a.id, b.id, c.id]), simulateMerges: false });
  const ab = p.links.find(l => l.a === a.id && l.b === b.id);
  assert.deepStrictEqual(ab.files, ['src/cart/total.ts']);
  assert.strictEqual(ab.planned, false);
  const ac = p.links.find(l => l.a === a.id && l.b === c.id);
  assert.deepStrictEqual(ac.files, ['src/cart/coupon.ts']);
  assert.strictEqual(ac.planned, true);
  assert.ok(!p.links.some(l => l.a === b.id && l.b === c.id));
});

test('simulazione in ordine: la prima pulita, la seconda in conflitto sulle stesse righe', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Coupon' });
  const b = await A.createTask(repo, { request: 'IVA' });
  const f = p => path.join(p, 'src', 'cart', 'total.ts');
  fs.writeFileSync(f(a.worktree), fs.readFileSync(f(a.worktree), 'utf8').replace('// riga 2', '// riga 2 coupon'));
  fs.writeFileSync(f(b.worktree), fs.readFileSync(f(b.worktree), 'utf8').replace('// riga 2', '// riga 2 iva'));
  fs.writeFileSync(path.join(a.worktree, '.maat', '2026-12-22-coupon.md'), 'fatto');
  const before = sh(repo, 'rev-parse', 'main');
  const p = await M.collectProject(repo, { alive: new Set([a.id, b.id]) });
  assert.deepStrictEqual(p.order, [a.id, b.id]);
  assert.strictEqual(p.sim[a.id].kind, 'ok');
  assert.strictEqual(p.sim[b.id].kind, 'ko');
  assert.deepStrictEqual(p.sim[b.id].files, ['src/cart/total.ts']);
  assert.strictEqual(sh(repo, 'rev-parse', 'main'), before, 'la simulazione non deve muovere main');
  assert.match(sh(a.worktree, 'status', '--porcelain'), /total\.ts/, 'né toccare le modifiche della task');
});

test('unione: commit delle modifiche, merge in main, poi rimozione', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Esporta ordini in CSV' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'export.ts'), 'export const csv = 1;\n');
  const r = await A.mergeTask(repo, a.id);
  assert.strictEqual(r.base, 'main');
  assert.ok(fs.existsSync(path.join(repo, 'src', 'export.ts')));
  assert.match(sh(repo, 'log', '-1', '--format=%s'), /^Maat: Esporta ordini in CSV/);
  let p = await M.collectProject(repo, { simulateMerges: false });
  assert.strictEqual(p.tasks[0].st, 'merged');
  await A.removeTask(repo, a.id);
  assert.ok(!fs.existsSync(a.worktree));
  assert.strictEqual(sh(repo, 'branch', '--list', a.branch), '');
  p = await M.collectProject(repo, { simulateMerges: false });
  assert.strictEqual(p.tasks.length, 0);
});

test('unione rifiutata: main sporco, conflitto', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'A' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'orders.ts'), 'export const orders = [1];\n');
  fs.writeFileSync(path.join(repo, 'src', 'orders.ts'), 'export const orders = [2];\n');
  await assert.rejects(A.mergeTask(repo, a.id), /modifiche non salvate/);
  sh(repo, 'commit', '-q', '-am', 'cambio su main');
  await assert.rejects(A.mergeTask(repo, a.id), /Conflitto in src\/orders\.ts/);
  assert.strictEqual(sh(repo, 'log', '-1', '--format=%s'), 'cambio su main');
});

test('rimozione rifiutata con modifiche non unite, salvo forzatura', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Prova' });
  fs.writeFileSync(path.join(a.worktree, 'nuovo.txt'), 'x');
  await assert.rejects(A.removeTask(repo, a.id), /modifiche non unite/);
  assert.ok(fs.existsSync(a.worktree));
  await A.removeTask(repo, a.id, { force: true });
  assert.ok(!fs.existsSync(a.worktree));
});

test('attesa: la task parte da sola quando l\'altra è unita; niente cicli', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Esporta ordini' });
  const b = await A.createTask(repo, { request: 'Storico ordini', waitForId: a.id });
  assert.strictEqual(b.worktree, null);
  let p = await M.collectProject(repo, { simulateMerges: false });
  assert.strictEqual(p.tasks.find(t => t.id === b.id).st, 'block');
  assert.ok(p.links.some(l => l.kind === 'dep' && l.a === a.id && l.b === b.id));
  await assert.rejects(A.setWaiting(repo, a.id, b.id), /a vicenda/);
  assert.deepStrictEqual(await A.startReady(repo), []);
  fs.writeFileSync(path.join(a.worktree, 'src', 'export.ts'), 'x\n');
  await A.mergeTask(repo, a.id);
  const started = await A.startReady(repo);
  assert.strictEqual(started.length, 1);
  assert.ok(fs.existsSync(path.join(started[0].worktree, 'src', 'export.ts')), 'parte da main dopo l\'unione');
});

test('parti dal ramo di un\'altra task', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Base' });
  fs.writeFileSync(path.join(a.worktree, 'base.txt'), 'x'); sh(a.worktree, 'add', '-A'); sh(a.worktree, 'commit', '-q', '-m', 'base');
  const b = await A.createTask(repo, { request: 'Sopra', fromTaskId: a.id });
  assert.ok(fs.existsSync(path.join(b.worktree, 'base.txt')));
});

test('previsione dei file in comune dalle parole della richiesta', () => {
  const tasks = [{ id: 'x', title: 'Sconti', st: 'run', state: 'in revisione', files: [{ file: 'src/cart/coupon.ts' }, { file: 'src/cart/Cart.vue' }] }];
  const hits = M.predictOverlap('Il codice coupon deve poter essere usato una sola volta', tasks);
  assert.deepStrictEqual(hits.map(h => h.file), ['src/cart/coupon.ts']);
  assert.deepStrictEqual(M.predictOverlap('Cambia il colore del pulsante', tasks), []);
});

test('slug e titolo', () => {
  assert.strictEqual(M.slug('Perché l\'IVA è sbagliata?'), 'perche-l-iva-e-sbagliata');
  assert.strictEqual(M.titleFrom('a'.repeat(80)).length <= 60, true);
});
