'use strict';
require('./lang-it');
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
  assert.strictEqual(p.tasks[0].mergeCommit, r.commit, 'il commit d\'unione resta registrato');
  await A.removeTask(repo, a.id);
  assert.ok(!fs.existsSync(a.worktree));
  assert.strictEqual(sh(repo, 'branch', '--list', a.branch), '');
  p = await M.collectProject(repo, { simulateMerges: false });
  assert.deepStrictEqual(p.tasks.map(t => [t.st, t.worktree]), [['merged', null]], 'unita: resta in elenco, senza worktree, annullabile');
});

test('annullare l\'unione: commit che toglie le modifiche; rifiuti senza toccare niente', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Esporta ordini in CSV' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'export.ts'), 'export const csv = 1;\n');
  fs.writeFileSync(path.join(a.worktree, 'src', 'orders.ts'), 'export const orders = [1];\n');
  await A.mergeTask(repo, a.id);
  await A.removeTask(repo, a.id);
  // cartella sporca: rifiuto
  fs.writeFileSync(path.join(repo, 'src', 'orders.ts'), 'appunti\n');
  await assert.rejects(A.revertTask(repo, a.id), /modifiche non salvate/);
  sh(repo, 'checkout', '--', 'src/orders.ts');
  // conflitto: un lavoro successivo tocca le stesse righe → si ferma e lascia tutto com'era
  fs.writeFileSync(path.join(repo, 'src', 'orders.ts'), 'export const orders = [1, 2];\n');
  sh(repo, 'commit', '-q', '-am', 'lavoro dopo');
  const before = sh(repo, 'rev-parse', 'HEAD');
  await assert.rejects(A.revertTask(repo, a.id), /si intrecciano.*Non ho cambiato niente/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), before);
  assert.strictEqual(sh(repo, 'status', '--porcelain'), '', 'nessun revert a metà');
  sh(repo, 'reset', '-q', '--hard', 'HEAD~1');
  // riuscito
  const r = await A.revertTask(repo, a.id);
  assert.ok(!fs.existsSync(path.join(repo, 'src', 'export.ts')), 'il file aggiunto dalla task se ne va');
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), r.commit);
  assert.match(sh(repo, 'log', '-1', '--format=%s'), /^Revert "Maat: Esporta ordini in CSV"/);
  const p = await M.collectProject(repo, { simulateMerges: false });
  assert.strictEqual(p.tasks[0].reverted, true);
  await assert.rejects(A.revertTask(repo, a.id), /già stata annullata/);
});

test('annullare l\'unione: ramo sbagliato, operazione a metà, commit sparito o fuori dalla storia → rifiuto senza toccare niente', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Sconti' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'sconti.ts'), 'export const s = 1;\n');
  await A.mergeTask(repo, a.id);
  await A.removeTask(repo, a.id);
  const main = sh(repo, 'rev-parse', '--abbrev-ref', 'HEAD');
  const head = () => sh(repo, 'rev-parse', 'HEAD');
  const h0 = head();
  // ramo sbagliato
  sh(repo, 'checkout', '-q', '-b', 'altro');
  await assert.rejects(A.revertTask(repo, a.id), new RegExp(`sul ramo «altro».*unita in «${main}»`));
  assert.strictEqual(head(), h0);
  sh(repo, 'checkout', '-q', main);
  // operazione git a metà
  const mh = path.join(repo, '.git', 'MERGE_HEAD');
  fs.writeFileSync(mh, h0 + '\n');
  await assert.rejects(A.revertTask(repo, a.id), /operazione di git a metà \(MERGE_HEAD\)/);
  fs.unlinkSync(mh);
  assert.strictEqual(head(), h0);
  // storia riscritta: il commit d'unione non è più nella storia del ramo
  sh(repo, 'branch', '-q', 'salvataggio', h0);
  sh(repo, 'reset', '-q', '--hard', 'HEAD~1');
  const h1 = head();
  await assert.rejects(A.revertTask(repo, a.id), /non è nella storia/);
  assert.strictEqual(head(), h1);
  // commit sparito del tutto
  const M2 = require('../lib/model');
  const r = await M2.loadRegistry(repo);
  r.tasks.find(x => x.id === a.id).mergeCommit = 'f'.repeat(40);
  await M2.saveRegistry(repo, r);
  await assert.rejects(A.revertTask(repo, a.id), /non esiste più/);
  assert.strictEqual(head(), h1);
  assert.strictEqual(sh(repo, 'status', '--porcelain'), '');
});

test('annullare l\'unione: solo per le task unite dal pannello', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Vecchia' });
  const reg = await M.loadRegistry(repo); reg.tasks[0].merged = true; await M.saveRegistry(repo, reg);
  await assert.rejects(A.revertTask(repo, a.id), /non è stata unita dal pannello/);
});

test('Invia/Ricevi: ramo, remoto e commit da inviare e ricevere, senza rete', async () => {
  const { repo, root } = fixture();
  let s = await G.syncState(repo);
  assert.deepStrictEqual([s.branch, s.remote, s.upstream], ['main', null, null], 'nessun remoto');
  const bare = path.join(root, 'remoto.git');
  sh(root, 'init', '-q', '--bare', bare);
  sh(repo, 'remote', 'add', 'origin', bare);
  s = await G.syncState(repo);
  assert.deepStrictEqual([s.remote, s.upstream], ['origin', null], 'remoto senza ramo collegato');
  sh(repo, 'push', '-q', '-u', 'origin', 'main');
  fs.writeFileSync(path.join(repo, 'n.txt'), '1'); sh(repo, 'add', 'n.txt'); sh(repo, 'commit', '-q', '-m', 'n1');
  fs.writeFileSync(path.join(repo, 'n.txt'), '2'); sh(repo, 'commit', '-q', '-am', 'n2');
  s = await G.syncState(repo);
  assert.deepStrictEqual([s.upstream, s.ahead, s.behind], ['origin/main', 2, 0]);
  sh(repo, 'push', '-q'); sh(repo, 'reset', '-q', '--hard', 'HEAD~1');
  s = await G.syncState(repo);
  assert.deepStrictEqual([s.ahead, s.behind], [0, 1]);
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

// I nomi in conflitto così come sono: senza -z git li cita («"caf\303\251.js"»), e il messaggio (anche per l'agente)
// nominerebbe file che non esistono.
const HARD = ['prezzi/café ü.js', 'sconto €.js', ...(process.platform === 'win32' ? [] : ['a "b".js'])];
test('conflitti con accenti, simboli e virgolette nei nomi: mergeCheck e prova insieme li nominano come sono', async () => {
  const { repo } = fixture();
  fs.mkdirSync(path.join(repo, 'prezzi'));
  for (const f of HARD) fs.writeFileSync(path.join(repo, f), 'base\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'nomi');
  const a = await A.createTask(repo, { request: 'A' });
  for (const f of HARD) fs.writeFileSync(path.join(a.worktree, f), 'task\n');
  for (const f of HARD) fs.writeFileSync(path.join(repo, f), 'main\n');
  sh(repo, 'commit', '-q', '-am', 'main');
  const c = await A.mergeCheck(repo, a.id);
  assert.deepStrictEqual(c.conflicts.slice().sort(), HARD.slice().sort());
  assert.ok(c.problems.some(p => p.includes('prezzi/café ü.js')), c.problems.join(' '));
  const m = await require('../lib/combine').mergeSnapshots(repo, sh(repo, 'rev-parse', 'main'), [a]);
  assert.deepStrictEqual(m.conflicts.slice().sort(), HARD.slice().sort());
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

// La cartella della task tolta a mano (o una rimozione andata a metà): git la ricorda ancora, e il ramo risulta «in uso».
test('file tracciati con accenti e simboli nel nome: così come sono, e il rischio trova il loro test', async () => {
  const { repo } = fixture();
  fs.mkdirSync(path.join(repo, 'tests'));
  fs.writeFileSync(path.join(repo, 'src', 'café ü.js'), 'x\n');
  fs.writeFileSync(path.join(repo, 'tests', 'café ü.test.js'), 'x\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'nomi');
  const all = await G.trackedFiles(repo);
  assert.ok(all.includes('src/café ü.js') && all.includes('tests/café ü.test.js'), all.join(' | '));
  const r = require('../lib/risk').assess([{ file: 'src/café ü.js', status: 'M', add: 1, del: 1 }], { allFiles: all });
  assert.ok(!r.files[0].reasons.some(x => /nessun test corrispondente/i.test(x.why)), JSON.stringify(r.files[0].reasons));
});

test('file cambiati in un commit con accenti nel nome e una rinomina: elenco e righe con i nomi così come sono', async () => {
  const { repo } = fixture();
  fs.mkdirSync(path.join(repo, 'prezzi'));
  fs.writeFileSync(path.join(repo, 'prezzi', 'città.js'), 'a\n');
  fs.writeFileSync(path.join(repo, 'vecchio.js'), 'uno\ndue\ntre\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'nomi');
  const t = await A.createTask(repo, { request: 'Nomi' });
  fs.writeFileSync(path.join(t.worktree, 'prezzi', 'città.js'), 'b\nc\n');
  sh(t.worktree, 'mv', 'vecchio.js', 'nuovo café.js');
  sh(t.worktree, 'commit', '-q', '-am', 'rinomina e modifica');
  sh(t.worktree, '-c', 'diff.renames=true', 'diff', '--name-status', '-M', 'main', 'HEAD'); // git vede davvero una rinomina
  const files = await G.changedFiles(t.worktree, 'main');
  assert.deepStrictEqual(files.map(f => [f.status, f.file, f.uncommitted]), [['A', 'nuovo café.js', false], ['M', 'prezzi/città.js', false], ['D', 'vecchio.js', false]]);
  const st = await G.lineStats(t.worktree, 'main');
  assert.deepStrictEqual(st.get('prezzi/città.js'), { add: 2, del: 1 });
  assert.deepStrictEqual(st.get('nuovo café.js'), { add: 3, del: 0 });
});

test('rimozione con la cartella della task già sparita: via ramo e registrazione del worktree, anche dopo l\'unione', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Unita poi sparita' });
  fs.writeFileSync(path.join(a.worktree, 'nuovo.txt'), 'x\n');
  await A.mergeTask(repo, a.id);
  fs.rmSync(a.worktree, { recursive: true, force: true });
  await A.removeTask(repo, a.id); // unita: niente forzatura, e niente «il ramo non è unito»
  assert.strictEqual(sh(repo, 'branch', '--list', a.branch), '', 'ramo tolto');
  assert.ok(!sh(repo, 'worktree', 'list').includes(a.worktree), 'git non ricorda più la cartella');
  const b = await A.createTask(repo, { request: 'Scartata e sparita' });
  fs.writeFileSync(path.join(b.worktree, 'x.txt'), 'x\n');
  fs.rmSync(b.worktree, { recursive: true, force: true });
  await A.removeTask(repo, b.id, { force: true });
  assert.strictEqual(sh(repo, 'branch', '--list', b.branch), '', 'eliminata con forzatura: nessun ramo orfano');
  assert.ok(!(await M.loadRegistry(repo)).tasks.some(x => x.id === b.id));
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

// Correttive (mergeAfter): una correzione del codice di una task si unisce dopo di lei. Se quell'unione è stata annullata,
// il codice da correggere in main non c'è più: la correzione non deve entrare da sola (anche senza conflitti).
test('correttiva: catena di correttive in ordine; dopo l\'annullamento dell\'unione della task d\'origine non si unisce', async () => {
  const { repo } = fixture();
  const ref = t => [{ id: t.id, title: t.title }];
  const a = await A.createTask(repo, { request: 'Sconti' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'sconti.ts'), 'export const sconto = 0.1;\n');
  sh(a.worktree, 'add', '-A'); sh(a.worktree, 'commit', '-q', '-m', 'sconti');
  const f1 = await A.createTask(repo, { request: 'Correggi sconti', fromTaskId: a.id, mergeAfter: ref(a) });
  fs.writeFileSync(path.join(f1.worktree, 'src', 'sconti.ts'), 'export const sconto = 0.2;\n');
  sh(f1.worktree, 'add', '-A'); sh(f1.worktree, 'commit', '-q', '-m', 'f1');
  // una correttiva della correttiva: parte dal ramo di f1 (che contiene anche «Sconti»)
  const f2 = await A.createTask(repo, { request: 'Correggi ancora', fromTaskId: f1.id, mergeAfter: ref(f1) });
  fs.writeFileSync(path.join(f2.worktree, 'src', 'sconti.test.ts'), 'test\n');
  assert.match((await A.mergeCheck(repo, f2.id)).problems.join(' '), /Prima va unita «Correggi sconti»/);
  assert.match((await A.mergeCheck(repo, f1.id)).problems.join(' '), /Prima va unita «Sconti»/);
  await A.mergeTask(repo, a.id);
  await A.mergeTask(repo, f1.id);
  assert.deepStrictEqual(sh(repo, 'diff', '--name-only', 'HEAD^1', 'HEAD').split('\n'), ['src/sconti.ts'], 'f1 porta solo la sua correzione');
  await A.mergeTask(repo, f2.id);
  assert.deepStrictEqual(sh(repo, 'diff', '--name-only', 'HEAD^1', 'HEAD').split('\n'), ['src/sconti.test.ts'], 'f2 porta solo la sua');
  // la task d'origine unita e poi annullata: la sua correttiva (anche senza conflitti) non entra da sola in main
  const b = await A.createTask(repo, { request: 'Spedizioni' });
  fs.writeFileSync(path.join(b.worktree, 'src', 'spedizioni.ts'), 'export const costo = 5;\n');
  sh(b.worktree, 'add', '-A'); sh(b.worktree, 'commit', '-q', '-m', 'spedizioni');
  const fb = await A.createTask(repo, { request: 'Test spedizioni', fromTaskId: b.id, mergeAfter: ref(b) });
  fs.writeFileSync(path.join(fb.worktree, 'src', 'spedizioni.test.ts'), 'test\n');
  await A.mergeTask(repo, b.id);
  await A.revertTask(repo, b.id);
  const head = sh(repo, 'rev-parse', 'HEAD');
  const c = await A.mergeCheck(repo, fb.id);
  assert.ok(c.problems.some(p => /«Spedizioni» è stata unita e poi annullata/.test(p)), c.problems.join(' ') || 'nessun problema');
  await assert.rejects(A.mergeTask(repo, fb.id), /annullata/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), head, 'main non si tocca');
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

test('rollback: una task senza modifiche non registra un commit estraneo, e l\'annullamento non lo tocca', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Niente da cambiare' });
  // nel frattempo sul ramo principale arriva un lavoro che con la task non c'entra
  fs.writeFileSync(path.join(repo, 'src', 'estraneo.ts'), 'export const x = 1;\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'lavoro estraneo');
  const estraneo = sh(repo, 'rev-parse', 'HEAD');
  await A.mergeTask(repo, a.id);
  const M2 = require('../lib/model');
  const r = (await M2.loadRegistry(repo)).tasks.find(x => x.id === a.id);
  assert.strictEqual(r.merged, true);
  assert.notStrictEqual(r.mergeCommit, estraneo, 'il commit estraneo non diventa «il commit d\'unione»');
  assert.strictEqual(r.mergeCommit || null, null, 'nessun commit d\'unione: non c\'era niente da unire');
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), estraneo, 'git non ha creato commit');
  await assert.rejects(A.revertTask(repo, a.id), /nessuna modifica.*niente da annullare/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), estraneo);
  assert.ok(fs.existsSync(path.join(repo, 'src', 'estraneo.ts')), 'il lavoro estraneo resta');
});

test('rollback: registro vecchio con un commit che non è l\'unione della task → rifiuto senza toccare niente', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Vecchio registro' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'v.ts'), 'export const v = 1;\n');
  await A.mergeTask(repo, a.id);
  const M2 = require('../lib/model');
  // commit normale (un genitore) registrato per errore come unione, come facevano le versioni precedenti
  fs.writeFileSync(path.join(repo, 'src', 'dopo.ts'), 'export const d = 1;\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'lavoro dopo');
  const dopo = sh(repo, 'rev-parse', 'HEAD');
  let reg = await M2.loadRegistry(repo);
  let r = reg.tasks.find(x => x.id === a.id);
  r.mergeCommit = dopo; delete r.mergedTip; delete r.mergeBase;
  await M2.saveRegistry(repo, reg);
  await assert.rejects(A.revertTask(repo, a.id), /non è l'unione di «Vecchio registro»/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), dopo);
  // unione di un'altra task registrata al posto di questa (due genitori, ma messaggio e ramo diversi)
  const b = await A.createTask(repo, { request: 'Altra task' });
  fs.writeFileSync(path.join(b.worktree, 'src', 'b.ts'), 'export const b = 1;\n');
  await A.mergeTask(repo, b.id);
  const unioneB = sh(repo, 'rev-parse', 'HEAD');
  reg = await M2.loadRegistry(repo);
  r = reg.tasks.find(x => x.id === a.id);
  r.mergeCommit = unioneB; delete r.mergedTip; delete r.mergeBase;
  await M2.saveRegistry(repo, reg);
  await assert.rejects(A.revertTask(repo, a.id), /non è l'unione di «Vecchio registro»/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), unioneB);
  assert.ok(fs.existsSync(path.join(repo, 'src', 'b.ts')));
});

test('rollback: una task nata dal ramo di un\'altra, senza modifiche proprie, non si prende l\'unione dell\'altra', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Lavoro di base' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'base.ts'), 'export const base = 1;\n');
  sh(a.worktree, 'add', '-A'); sh(a.worktree, 'commit', '-q', '-m', 'base');
  const b = await A.createTask(repo, { request: 'Sopra la base', fromTaskId: a.id });
  await A.mergeTask(repo, a.id);
  const unioneA = sh(repo, 'rev-parse', 'HEAD');
  await A.mergeTask(repo, b.id);
  let reg = await M.loadRegistry(repo);
  const ra = reg.tasks.find(x => x.id === a.id), rb = reg.tasks.find(x => x.id === b.id);
  assert.strictEqual(ra.mergeCommit, unioneA);
  assert.strictEqual(rb.mergeCommit || null, null, 'B non registra l\'unione di A');
  assert.strictEqual(rb.emptyMerge, true);
  await assert.rejects(A.revertTask(repo, b.id), /nessuna modifica.*niente da annullare/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), unioneA, 'niente annullato');
  assert.ok(fs.existsSync(path.join(repo, 'src', 'base.ts')), 'il lavoro di A resta');
  // registro scritto da una versione precedente: B con lo stesso commit d'unione di A → rifiuto, niente toccato
  rb.mergeCommit = unioneA; rb.mergedTip = ra.mergedTip; rb.mergeBase = ra.mergeBase; rb.emptyMerge = false;
  await M.saveRegistry(repo, reg);
  await assert.rejects(A.revertTask(repo, b.id), /è l'unione di «Lavoro di base»/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), unioneA);
  assert.ok(fs.existsSync(path.join(repo, 'src', 'base.ts')));
  // l'annullamento di A, che è sua, funziona
  await A.revertTask(repo, a.id);
  assert.ok(!fs.existsSync(path.join(repo, 'src', 'base.ts')));
  reg = await M.loadRegistry(repo);
  assert.strictEqual(reg.tasks.find(x => x.id === a.id).reverted, true);
});

test('rollback: se si unisce prima la task nata dal ramo dell\'altra, l\'unione è sua e l\'altra non la registra due volte', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Primo lavoro' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'primo.ts'), 'export const p = 1;\n');
  sh(a.worktree, 'add', '-A'); sh(a.worktree, 'commit', '-q', '-m', 'primo');
  const b = await A.createTask(repo, { request: 'Secondo lavoro', fromTaskId: a.id });
  await A.mergeTask(repo, b.id);
  const unioneB = sh(repo, 'rev-parse', 'HEAD');
  await A.mergeTask(repo, a.id);
  const reg = await M.loadRegistry(repo);
  assert.strictEqual(reg.tasks.find(x => x.id === b.id).mergeCommit, unioneB);
  assert.strictEqual(reg.tasks.find(x => x.id === a.id).mergeCommit || null, null, 'A non registra l\'unione di B');
  await assert.rejects(A.revertTask(repo, a.id), /niente da annullare/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), unioneB);
});

test('rollback: unione dell\'altra task non registrata (registro vecchio) → la task nata dal suo ramo non se la prende', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Base vecchia' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'vecchia.ts'), 'export const v = 1;\n');
  sh(a.worktree, 'add', '-A'); sh(a.worktree, 'commit', '-q', '-m', 'vecchia');
  const b = await A.createTask(repo, { request: 'Figlia', fromTaskId: a.id });
  await A.mergeTask(repo, a.id);
  const unioneA = sh(repo, 'rev-parse', 'HEAD');
  const reg = await M.loadRegistry(repo);
  const ra = reg.tasks.find(x => x.id === a.id);
  delete ra.mergeCommit; delete ra.mergedTip; delete ra.mergeBase; delete ra.emptyMerge; // come le versioni precedenti
  await M.saveRegistry(repo, reg);
  await A.mergeTask(repo, b.id);
  assert.strictEqual((await M.loadRegistry(repo)).tasks.find(x => x.id === b.id).mergeCommit || null, null);
  await assert.rejects(A.revertTask(repo, b.id), /niente da annullare/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), unioneA);
});

test('unione: il commit porta l\'id della task; con due task dello stesso titolo il recupero prende solo la propria', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'Uno', title: 'Stesso titolo' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'uno.ts'), 'export const u = 1;\n');
  sh(a.worktree, 'add', '-A'); sh(a.worktree, 'commit', '-q', '-m', 'uno');
  const b = await A.createTask(repo, { request: 'Due', title: 'Stesso titolo', fromTaskId: a.id });
  assert.strictEqual(b.title, a.title);
  await A.mergeTask(repo, a.id);
  const unioneA = sh(repo, 'rev-parse', 'HEAD');
  assert.match(sh(repo, 'log', '-1', '--format=%B', unioneA), new RegExp(`^Maat-Task: ${a.id}$`, 'm'));
  // registro che non sa dell'unione di A (come se il salvataggio fosse mancato): B non se la prende, anche con lo stesso titolo
  let reg = await M.loadRegistry(repo);
  const ra = reg.tasks.find(x => x.id === a.id);
  ra.merged = false; delete ra.mergeCommit; delete ra.mergedTip; delete ra.mergeBase; delete ra.emptyMerge;
  await M.saveRegistry(repo, reg);
  await A.mergeTask(repo, b.id);
  assert.strictEqual((await M.loadRegistry(repo)).tasks.find(x => x.id === b.id).mergeCommit || null, null, 'B non prende l\'unione di A');
  await assert.rejects(A.revertTask(repo, b.id), /niente da annullare/);
  // A, riprovando, ritrova la propria unione grazie all'id, nonostante l'altra task con lo stesso titolo
  await A.mergeTask(repo, a.id);
  reg = await M.loadRegistry(repo);
  assert.strictEqual(reg.tasks.find(x => x.id === a.id).mergeCommit, unioneA);
  await A.revertTask(repo, a.id);
  assert.ok(!fs.existsSync(path.join(repo, 'src', 'uno.ts')));
});

test('annullamento: commit che dice di essere di un\'altra task → rifiuto; commit vecchio senza id e titoli doppi → rifiuto', async () => {
  const { repo } = fixture();
  const a = await A.createTask(repo, { request: 'A', title: 'Titolo doppio' });
  fs.writeFileSync(path.join(a.worktree, 'src', 'a.ts'), 'export const a = 1;\n');
  await A.mergeTask(repo, a.id);
  const unioneA = sh(repo, 'rev-parse', 'HEAD');
  const b = await A.createTask(repo, { request: 'B', title: 'Altro' });
  let reg = await M.loadRegistry(repo);
  const ra = reg.tasks.find(x => x.id === a.id), rb = reg.tasks.find(x => x.id === b.id);
  // B registra (per errore) l'unione di A, e A non la registra più: decide l'id nel messaggio
  Object.assign(rb, { merged: true, mergeCommit: unioneA, mergedTip: ra.mergedTip, mergeBase: ra.mergeBase, mergedInto: ra.mergedInto, title: 'Titolo doppio' });
  ra.merged = false; delete ra.mergeCommit;
  await M.saveRegistry(repo, reg);
  await assert.rejects(A.revertTask(repo, b.id), /è l'unione di un'altra task/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), unioneA);

  // unione scritta da una versione precedente (senza «Maat-Task») e due task unite con lo stesso titolo
  const { repo: r2 } = fixture();
  const c = await A.createTask(r2, { request: 'C', title: 'Vecchio' });
  fs.writeFileSync(path.join(c.worktree, 'src', 'c.ts'), 'export const c = 1;\n');
  sh(c.worktree, 'add', '-A'); sh(c.worktree, 'commit', '-q', '-m', 'c');
  const before = sh(r2, 'rev-parse', 'HEAD'), tip = sh(r2, 'rev-parse', c.branch);
  sh(r2, 'merge', '-q', '--no-ff', '-m', 'Maat: Vecchio', c.branch);
  const vecchia = sh(r2, 'rev-parse', 'HEAD');
  const d = await A.createTask(r2, { request: 'D', title: 'Vecchio' });
  reg = await M.loadRegistry(r2);
  const rc = reg.tasks.find(x => x.id === c.id), rd = reg.tasks.find(x => x.id === d.id);
  Object.assign(rc, { merged: true, mergeCommit: vecchia, mergedTip: tip, mergeBase: before, mergedInto: 'main' });
  Object.assign(rd, { merged: true, emptyMerge: true, mergedInto: 'main' });
  await M.saveRegistry(r2, reg);
  await assert.rejects(A.revertTask(r2, c.id), /più task unite con il titolo «Vecchio»/);
  assert.strictEqual(sh(r2, 'rev-parse', 'HEAD'), vecchia);
  // senza l'altra task con lo stesso titolo, l'unione vecchia resta annullabile come prima
  reg = await M.loadRegistry(r2);
  reg.tasks.find(x => x.id === d.id).title = 'Diverso';
  await M.saveRegistry(r2, reg);
  await A.revertTask(r2, c.id);
  assert.ok(!fs.existsSync(path.join(r2, 'src', 'c.ts')));
});

test('recupero di un\'unione vecchia (senza id) con due task dello stesso titolo: ambigua, non la prende nessuna', async () => {
  const { repo } = fixture();
  const c = await A.createTask(repo, { request: 'C', title: 'Gemella' });
  fs.writeFileSync(path.join(c.worktree, 'src', 'g.ts'), 'export const g = 1;\n');
  sh(c.worktree, 'add', '-A'); sh(c.worktree, 'commit', '-q', '-m', 'g');
  await A.createTask(repo, { request: 'D', title: 'Gemella' });
  sh(repo, 'merge', '-q', '--no-ff', '-m', 'Maat: Gemella', c.branch); // unione di una versione precedente, mai annotata
  const vecchia = sh(repo, 'rev-parse', 'HEAD');
  await A.mergeTask(repo, c.id);
  assert.strictEqual((await M.loadRegistry(repo)).tasks.find(x => x.id === c.id).mergeCommit || null, null, 'non si attribuisce un\'unione ambigua');
  await assert.rejects(A.revertTask(repo, c.id), /niente da annullare/);
  assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), vecchia);
});
