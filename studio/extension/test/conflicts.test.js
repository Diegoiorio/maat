'use strict';
require('./lang-it');
// Conflitti visti in anticipo (lib/conflicts.js): l'unione di prova di due task in repository veri, con merge-tree e con
// la strada per i git vecchi; la memoria per punte; l'ordine che riduce i conflitti. Niente rami né cartelle toccati.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const CF = require('../lib/conflicts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const LINES = n => Array.from({ length: n }, (_, i) => `riga ${i + 1}`);

// Un repository con main e due worktree (task a e b), ognuno sul suo ramo.
function setup() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-cf-')));
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo);
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'cart.js'), LINES(20).join('\n') + '\n');
  fs.writeFileSync(path.join(repo, 'price.js'), 'prezzo\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const wt = id => { const p = path.join(root, `wt-${id}`); sh(repo, 'worktree', 'add', '-q', '-b', `maat/${id}`, p); sh(p, 'config', 'user.email', 't@example.com'); sh(p, 'config', 'user.name', 'T'); return p; };
  return { root, repo, a: wt('a'), b: wt('b') };
}
const edit = (dir, file, fn) => { const p = path.join(dir, file); fs.writeFileSync(p, fn(fs.readFileSync(p, 'utf8').split('\n')).join('\n')); };
const refs = repo => sh(repo, 'for-each-ref', '--format=%(refname) %(objectname)');
const task = (id, wt, files) => ({ id, title: `Task ${id}`, st: 'run', worktree: wt, files: files.map(f => ({ status: 'M', file: f, planned: false })) });
const project = (repo, tasks) => ({ repo, tasks, order: tasks.map(t => t.id), links: [{ kind: 'overlap', a: tasks[0].id, b: tasks[1].id, files: ['cart.js'], real: ['cart.js'], planned: false }] });

test('versione di git: 2.38 o più usa merge-tree --write-tree', () => {
  assert.deepStrictEqual(CF.parseVersion('git version 2.43.0.windows.1'), [2, 43, 0]);
  assert.ok(CF.hasWriteTree([2, 38, 0]));
  assert.ok(CF.hasWriteTree([3, 0, 0]));
  assert.ok(!CF.hasWriteTree([2, 37, 9]));
  assert.ok(!CF.hasWriteTree(null), 'versione sconosciuta: la strada sicura');
});

test('blocchi in conflitto: righe dalla parte di A e di B, anche con la base (diff3)', () => {
  const text = ['uno', '<<<<<<< a', 'A1', 'A2', '=======', 'B1', '>>>>>>> b', 'due', '<<<<<<< a', '||||||| base', 'X', '=======', 'B2', 'B3', 'B4', '>>>>>>> b', 'tre'].join('\n');
  const h = CF.parseHunks(text);
  assert.strictEqual(h.length, 2);
  assert.deepStrictEqual([h[0].a, h[0].b, h[0].ours, h[0].theirs], [[2, 3], [2, 2], ['A1', 'A2'], ['B1']]);
  assert.deepStrictEqual([h[1].a, h[1].b, h[1].ours, h[1].theirs], [[5, 4], [4, 6], [], ['B2', 'B3', 'B4']], 'A ha tolto le righe: intervallo vuoto');
});

for (const legacy of [false, true]) {
  const how = legacy ? 'strada per git vecchi (read-tree + merge-file)' : 'merge-tree --write-tree';
  test(`unione di prova, ${how}: conflitto vero con file, righe e anteprima; nessun riferimento toccato`, async () => {
    const { repo, a, b } = setup();
    edit(a, 'cart.js', l => { l[4] = 'sconto A'; l[5] = 'sconto A bis'; return l; });
    sh(a, 'commit', '-qam', 'A');
    edit(b, 'cart.js', l => { l[4] = 'IVA B'; return l; });
    edit(b, 'price.js', () => ['prezzo B', '']); // solo B: nessun conflitto qui
    sh(b, 'commit', '-qam', 'B');
    const before = refs(repo), statusA = sh(a, 'status', '--porcelain'), headMain = sh(repo, 'rev-parse', 'HEAD');
    const r = await CF.pairMerge(repo, 'maat/a', 'maat/b', { legacy });
    assert.strictEqual(r.clean, false);
    assert.strictEqual(r.legacy, legacy);
    assert.deepStrictEqual(r.files.map(f => f.file), ['cart.js']);
    const f = r.files[0];
    assert.strictEqual(f.kind, 'content');
    assert.strictEqual(f.hunks.length, 1);
    assert.deepStrictEqual(f.hunks[0].a, [5, 6]);
    // il blocco copre le righe 5-6 della base: dalla parte di B c'è anche la riga 6 rimasta com'era
    assert.deepStrictEqual(f.hunks[0].b, [5, 6]);
    assert.deepStrictEqual(f.hunks[0].ours, ['sconto A', 'sconto A bis']);
    assert.deepStrictEqual(f.hunks[0].theirs, ['IVA B', 'riga 6']);
    assert.strictEqual(r.lines, 2, 'la parte più lunga del blocco, non la somma');
    assert.strictEqual(refs(repo), before, 'nessun riferimento scritto');
    assert.strictEqual(sh(a, 'status', '--porcelain'), statusA);
    assert.strictEqual(sh(repo, 'rev-parse', 'HEAD'), headMain);
    assert.strictEqual(sh(repo, 'status', '--porcelain'), '', 'la cartella principale resta pulita');
  });

  test(`unione di prova, ${how}: stesso file, righe lontane → pulita`, async () => {
    const { repo, a, b } = setup();
    edit(a, 'cart.js', l => { l[1] = 'A in alto'; return l; }); sh(a, 'commit', '-qam', 'A');
    edit(b, 'cart.js', l => { l[17] = 'B in basso'; return l; }); sh(b, 'commit', '-qam', 'B');
    const r = await CF.pairMerge(repo, 'maat/a', 'maat/b', { legacy });
    assert.strictEqual(r.clean, true);
    assert.deepStrictEqual(r.files, []);
  });
}

test('unione di prova: tolto da una parte, cambiato dall\'altra → conflitto sul file intero', async () => {
  for (const legacy of [false, true]) {
    const { repo, a, b } = setup();
    fs.unlinkSync(path.join(a, 'price.js')); sh(a, 'commit', '-qam', 'via');
    edit(b, 'price.js', () => ['prezzo nuovo', '']); sh(b, 'commit', '-qam', 'B');
    const r = await CF.pairMerge(repo, 'maat/a', 'maat/b', { legacy });
    assert.strictEqual(r.clean, false, `legacy ${legacy}`);
    assert.deepStrictEqual(r.files.map(f => [f.file, f.kind, f.hunks.length]), [['price.js', 'modify/delete', 0]], `legacy ${legacy}`);
  }
});

test('unione di prova: nomi con accenti, simboli e virgolette così come sono, con l\'anteprima delle righe', async () => {
  const names = ['café ü.js', 'sconto €.js', ...(process.platform === 'win32' ? [] : ['a "b".js'])];
  for (const legacy of [false, true]) {
    const { repo, a, b } = setup();
    for (const n of names) fs.writeFileSync(path.join(a, n), 'base\n');
    sh(a, 'add', '-A'); sh(a, 'commit', '-qm', 'base');
    sh(b, 'merge', '-q', '--ff-only', 'maat/a');
    for (const n of names) fs.writeFileSync(path.join(a, n), 'A\n');
    sh(a, 'commit', '-qam', 'A');
    for (const n of names) fs.writeFileSync(path.join(b, n), 'B\n');
    sh(b, 'commit', '-qam', 'B');
    fs.unlinkSync(path.join(a, 'price.js')); sh(a, 'commit', '-qam', 'via');
    edit(b, 'price.js', () => ['prezzo nuovo', '']); sh(b, 'commit', '-qam', 'B2');
    const r = await CF.pairMerge(repo, 'maat/a', 'maat/b', { legacy });
    const got = r.files.map(f => [f.file, f.kind, f.hunks.length]).sort((x, y) => x[0].localeCompare(y[0]));
    const want = [...names.map(n => [n, 'content', 1]), ['price.js', 'modify/delete', 0]].sort((x, y) => x[0].localeCompare(y[0]));
    assert.deepStrictEqual(got, want, `legacy ${legacy}`);
    assert.deepStrictEqual(r.files.find(f => f.file === names[0]).hunks[0].ours, ['A'], `legacy ${legacy}`);
  }
});

test('in sottofondo: modifiche non committate, memoria per punte, si rifà solo quando una punta cambia', async () => {
  const { repo, a, b } = setup();
  edit(a, 'cart.js', l => { l[9] = 'A'; return l; }); // non committata
  edit(b, 'cart.js', l => { l[9] = 'B'; return l; });
  const fo = CF.createForesight({ minIntervalMs: 0 });
  const p = project(repo, [task('a', a, ['cart.js']), task('b', b, ['cart.js'])]);
  assert.deepStrictEqual(fo.view(p).pairs.map(x => x.state), ['pending'], 'prima del giro: in corso');
  let changes = 0;
  const before = refs(repo);
  assert.strictEqual(await fo.schedule(p, () => changes++), true);
  let v = fo.view(p);
  assert.strictEqual(v.pairs[0].state, 'conflict');
  assert.strictEqual(v.pairs[0].files[0].hunks[0].a[0], 10);
  assert.strictEqual(v.conflicts, 1);
  assert.strictEqual(changes, 1);
  assert.deepStrictEqual([fo.stats.merges, fo.stats.snapshots], [1, 2]);
  assert.strictEqual(refs(repo), before, 'le istantanee non lasciano riferimenti');
  // nulla è cambiato: niente istantanee né unioni nuove, nessun avviso
  assert.strictEqual(await fo.schedule(p, () => changes++), false);
  assert.deepStrictEqual([fo.stats.merges, fo.stats.snapshots, fo.stats.hits, changes], [1, 2, 1, 1]);
  // B cambia idea: la riga ora è uguale a quella di A → si rifà solo B, e la coppia è pulita
  await new Promise(r => setTimeout(r, 20));
  edit(b, 'cart.js', l => { l[9] = 'A'; return l; });
  assert.strictEqual(await fo.schedule(p, () => changes++), true);
  v = fo.view(p);
  assert.strictEqual(v.pairs[0].state, 'clean');
  assert.deepStrictEqual([fo.stats.merges, fo.stats.snapshots, changes], [2, 3, 2]);
  // B unita: la coppia sparisce e le punte escono dalla memoria
  assert.ok(fo._tips.has(b));
  assert.strictEqual(await fo.schedule({ ...p, tasks: [p.tasks[0], { ...p.tasks[1], st: 'merged' }] }, () => changes++), true);
  assert.ok(!fo._tips.has(b) && !fo._tips.has(a));
  assert.deepStrictEqual(fo._pairs.size, 0);
});

// Un orologio finto: il tempo avanza solo con advance (e i giri rimandati partono lì), mai da solo.
function fakeClock() {
  const c = { t: 1e6, timers: [] };
  c.now = () => c.t;
  c.setTimeout = (fn, ms) => { const x = { at: c.t + ms, fn }; c.timers.push(x); return x; };
  c.advance = ms => { c.t += ms; const due = c.timers.filter(x => x.at <= c.t); c.timers = c.timers.filter(x => x.at > c.t); for (const x of due) x.fn(); };
  return c;
}
const running = (fo, repo) => (fo._runs.get(repo) || {}).promise || null;

test('in sottofondo: un giro alla volta per progetto, intervallo minimo, coppie solo per sovrapposizioni vere', async () => {
  const { repo, a, b } = setup();
  edit(a, 'cart.js', l => { l[2] = 'A'; return l; }); edit(b, 'cart.js', l => { l[2] = 'B'; return l; });
  const clock = fakeClock();
  const fo = CF.createForesight({ minIntervalMs: 60000, clock });
  const p = project(repo, [task('a', a, ['cart.js']), task('b', b, ['cart.js'])]);
  const first = fo.schedule(p);
  assert.strictEqual(fo.schedule(p), first, 'mentre gira, la stessa promessa');
  await first;
  // la richiesta arrivata durante il giro aspetta l'intervallo minimo: nessun altro giro subito dopo
  assert.strictEqual(running(fo, repo), null, 'nessun giro subito dopo: l\'intervallo minimo vale anche per le richieste arrivate durante un giro');
  assert.strictEqual(clock.timers.length, 1, 'un giro rimandato');
  // troppo presto per un altro giro: anche se una punta è cambiata, non si rifà nulla
  edit(b, 'cart.js', l => { l[2] = 'B bis'; return l; });
  const n = fo.stats.snapshots;
  assert.strictEqual(await fo.schedule(p), false, 'troppo presto per un altro giro');
  assert.strictEqual(fo.stats.snapshots, n);
  assert.strictEqual(clock.timers.length, 1, 'sempre un solo giro rimandato');
  // alla fine dell'intervallo, un giro solo, con la punta cambiata
  clock.advance(59999);
  assert.strictEqual(running(fo, repo), null, 'non prima dell\'intervallo');
  clock.advance(1);
  const late = running(fo, repo);
  assert.ok(late, 'il giro rimandato parte alla fine dell\'intervallo');
  assert.strictEqual(await late, true, 'la punta cambiata si riprova');
  assert.strictEqual(fo.stats.snapshots, n + 1, 'solo la punta cambiata');
  assert.deepStrictEqual([running(fo, repo), clock.timers.length], [null, 0], 'nessun giro in più');
  // solo prevista dal piano, o una task già unita: nessuna coppia
  const planned = { ...p, links: [{ ...p.links[0], planned: true }] };
  assert.deepStrictEqual(fo.view(planned).pairs, []);
  const merged = { ...p, tasks: [p.tasks[0], { ...p.tasks[1], st: 'merged' }] };
  assert.deepStrictEqual(fo.view(merged).pairs, []);
});

test('in sottofondo: una richiesta arrivata troppo presto si fa da sola alla fine dell\'intervallo', async () => {
  const { repo, a, b } = setup();
  const clock = fakeClock();
  const fo = CF.createForesight({ minIntervalMs: 300, clock });
  const p = project(repo, [task('a', a, ['cart.js']), task('b', b, ['cart.js'])]);
  await fo.schedule(p); // nessuna modifica ancora: la coppia si unisce pulita
  assert.strictEqual(fo.view(p).pairs[0].state, 'clean');
  edit(a, 'cart.js', l => { l[7] = 'A'; return l; }); edit(b, 'cart.js', l => { l[7] = 'B'; return l; });
  let changed = 0;
  assert.strictEqual(await fo.schedule(p, () => changed++), false, 'troppo presto: rimandata');
  assert.strictEqual(running(fo, repo), null);
  clock.advance(300);
  assert.ok(running(fo, repo), 'il giro rimandato è partito');
  await running(fo, repo);
  assert.strictEqual(changed, 1, 'il giro rimandato è partito e ha avvisato');
  assert.strictEqual(fo.view(p).pairs[0].state, 'conflict');
});

test('in sottofondo: una richiesta arrivata durante un giro più lungo dell\'intervallo parte subito dopo, una volta', async () => {
  const { repo, a, b } = setup();
  const clock = fakeClock();
  const fo = CF.createForesight({ minIntervalMs: 100, clock });
  const p = project(repo, [task('a', a, ['cart.js']), task('b', b, ['cart.js'])]);
  const first = fo.schedule(p);
  fo.schedule(p); fo.schedule(p); // due richieste durante il giro: un solo giro dopo
  clock.t += 200; // il giro dura più dell'intervallo
  await first;
  const again = running(fo, repo);
  assert.ok(again, 'nessuna richiesta persa: il giro dopo parte subito');
  assert.notStrictEqual(again, first);
  const hits = fo.stats.hits;
  await again;
  assert.strictEqual(fo.stats.hits, hits + 1, 'un giro solo, dalla memoria (niente è cambiato)');
  assert.deepStrictEqual([running(fo, repo), clock.timers.length], [null, 0], 'nessun altro giro');
});

test('in sottofondo: un giro partito dopo l\'intervallo usa il progetto di adesso, non una richiesta vecchia rimasta in attesa', async () => {
  const { repo, a, b } = setup();
  const clock = fakeClock();
  const fo = CF.createForesight({ minIntervalMs: 1000, clock });
  const p = project(repo, [task('a', a, ['cart.js']), task('b', b, ['cart.js'])]);
  await fo.schedule(p);
  assert.strictEqual(fo._pairs.size, 1);
  assert.strictEqual(await fo.schedule(p), false, 'rimandata, con il progetto di allora');
  clock.t += 1000; // l'intervallo è passato, ma il timer non è ancora scattato: arriva prima una richiesta nuova
  const merged = { ...p, tasks: [p.tasks[0], { ...p.tasks[1], st: 'merged' }] };
  assert.strictEqual(await fo.schedule(merged), true, 'B unita: la coppia sparisce');
  if (running(fo, repo)) await running(fo, repo);
  clock.advance(0); // il timer di prima scatta adesso
  if (running(fo, repo)) await running(fo, repo);
  assert.strictEqual(fo._pairs.size, 0, 'la richiesta vecchia non rimette la coppia della task unita');
});

test('in sottofondo: al massimo N unioni insieme', async () => {
  const G = require('../lib/git');
  const orig = G.git;
  let now = 0, peak = 0;
  G.git = async (cwd, args, o) => { if (args[0] === 'merge-tree') { now++; peak = Math.max(peak, now); await new Promise(r => setTimeout(r, 30)); try { return await orig(cwd, args, o); } finally { now--; } } return orig(cwd, args, o); };
  try {
    const { root, repo, a, b } = setup();
    const c = path.join(root, 'wt-c'); sh(repo, 'worktree', 'add', '-q', '-b', 'maat/c', c);
    const d = path.join(root, 'wt-d'); sh(repo, 'worktree', 'add', '-q', '-b', 'maat/d', d);
    for (const [w, s] of [[a, 'A'], [b, 'B'], [c, 'C'], [d, 'D']]) edit(w, 'cart.js', l => { l[3] = s; return l; });
    const ts = [task('a', a, ['cart.js']), task('b', b, ['cart.js']), task('c', c, ['cart.js']), task('d', d, ['cart.js'])];
    const links = [];
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) links.push({ kind: 'overlap', a: ts[i].id, b: ts[j].id, files: ['cart.js'], real: ['cart.js'], planned: false });
    const fo = CF.createForesight({ minIntervalMs: 0, concurrency: 1 });
    // due progetti «diversi» sullo stesso repository, in parallelo: il limite vale per tutti
    await Promise.all([fo.schedule({ repo, tasks: ts, order: ts.map(t => t.id), links }), fo.schedule({ repo: repo + '/', tasks: ts, order: ts.map(t => t.id), links: links.slice(0, 3) })]);
    assert.strictEqual(peak, 1);
    assert.strictEqual(fo.view({ repo, tasks: ts, order: ts.map(t => t.id), links }).conflicts, 6);
  } finally { G.git = orig; }
});

test('ordine che riduce i conflitti: chi litiga con più task va per ultima; a parità, quella ancora al lavoro', () => {
  const T = (id, st = 'run', extra = {}) => ({ id, title: `T${id}`, st, ...extra });
  const C = (a, b) => ({ a, b, state: 'conflict' });
  // x litiga con y e z: per ultima x, così sistema tutto lei
  let s = CF.suggestOrder(['x', 'y', 'z', 'w'], [T('x', 'done'), T('y', 'done'), T('z', 'done'), T('w')], [C('x', 'y'), C('x', 'z'), { a: 'y', b: 'w', state: 'clean' }]);
  assert.deepStrictEqual(s.order, ['y', 'z', 'w', 'x']);
  assert.deepStrictEqual(s.resolvers, ['x']);
  assert.strictEqual(s.changed, true);
  assert.strictEqual(s.reason, 'Prima «Ty», «Tz», poi «Tx»: i conflitti li sistema solo «Tx», una volta sola.');
  // una coppia: va dopo quella ancora al lavoro, anche se nell'ordine di prima era prima
  s = CF.suggestOrder(['a', 'b'], [T('a', 'run'), T('b', 'done')], [C('a', 'b')]);
  assert.deepStrictEqual(s.order, ['b', 'a']);
  // già giusto: nessun cambio
  s = CF.suggestOrder(['b', 'a'], [T('a', 'run'), T('b', 'done')], [C('a', 'b')]);
  assert.strictEqual(s.changed, false);
  // nessun conflitto: l'ordine di prima, nessun perché
  s = CF.suggestOrder(['a', 'b'], [T('a'), T('b')], [{ a: 'a', b: 'b', state: 'clean' }]);
  assert.deepStrictEqual([s.order, s.changed, s.reason], [['a', 'b'], false, null]);
  // le dipendenze restano prima di chi le aspetta
  s = CF.suggestOrder(['a', 'b', 'c'], [T('a', 'done'), T('b', 'done'), T('c', 'block', { waitingFor: 'a' })], [C('a', 'b'), C('a', 'c')]);
  assert.ok(s.order.indexOf('a') < s.order.indexOf('c'), JSON.stringify(s.order));
  // due coppie separate: due task sistemano, su quattro coinvolte
  s = CF.suggestOrder(['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd'].map(id => T(id, 'done')), [C('a', 'b'), C('c', 'd')]);
  assert.deepStrictEqual(s.resolvers.length, 2);
  assert.match(s.reason, /in 2 task su 4 coinvolte/);
});
